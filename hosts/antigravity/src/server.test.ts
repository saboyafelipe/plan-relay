import { access, chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ResourceListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPlanRelayServer, isInside, readWorkspaceStore, saveActiveWorkspace, type ServerOptions } from './server.ts';

interface ToolStructuredPlan {
  name: string;
  done: number;
  total: number;
  pct: number;
  error?: string;
  tasks?: Array<{ id: string; group: string; status: string }>;
  phases?: Array<{ dir: string; abandoned?: boolean }>;
}

interface SnapshotStructuredContent {
  plans: ToolStructuredPlan[];
  ideas: { items: Array<{ id: string; title: string; status: string }> };
  language: string;
  workspaceFolders: string[];
  recentWorkspaces: string[];
  focusPlan?: string;
  focusTaskId?: string;
  tab?: 'plans' | 'ideas';
  conversationService?: {
    available: boolean;
    reason?: string;
    hasAddress: boolean;
    hasToken: boolean;
    hasProjectId: boolean;
    active: Array<{ id: string; plan: string; taskId?: string; kind: string; runState: string; summary?: string }>;
    recent?: Array<{ id: string; plan: string; taskId?: string; kind: string; runState: string; summary?: string }>;
  };
}

interface GiveUpPreviewContent {
  plan: string;
  planName: string;
  preview: {
    root: string;
    falls: Array<{
      id: string;
      title: string;
      status: string;
      phase: string;
      parent: string | null;
      depth: number;
      also_depends_on: string[];
    }>;
    abandoned_phases: string[];
  };
  phases: Record<string, string>;
}

interface ReopenPreviewContent {
  plan: string;
  planName: string;
  root: string;
  tasks: Array<{ id: string; title: string; status: string; phase: string; file: string }>;
  phases: Record<string, string>;
}

interface RefusalStructuredContent {
  refusal?: { key: string; args: string[] };
  error?: string;
}

async function createSamplePlan(workspaceDir: string, planName = 'demo-plan'): Promise<string> {
  const planDir = join(workspaceDir, 'agent_plans', planName);
  const phaseDir = join(planDir, 'phase-0-setup');
  await mkdir(phaseDir, { recursive: true });
  await writeFile(
    join(planDir, 'plan.json'),
    JSON.stringify({ contract: 1, name: planName, source: null, language: 'en', created: '2026-12-01T10:00Z' }),
    'utf8',
  );
  await writeFile(
    join(phaseDir, 'F0-01-init.md'),
    ['Status: done', 'Type: code', '', '# F0-01 - Init', '', '## Done when', '- [x] Initialized', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(phaseDir, 'F0-02-next.md'),
    ['Status: ready', 'Type: code', 'Blocked by: F0-01', '', '# F0-02 - Next', '', '## Done when', '- [ ] Pending', ''].join('\n'),
    'utf8',
  );
  return planDir;
}

async function createSampleIdea(workspaceDir: string, slug = 'cool-idea'): Promise<string> {
  const ideasDir = join(workspaceDir, 'agent_plans', '_ideas');
  await mkdir(ideasDir, { recursive: true });
  const ideaPath = join(ideasDir, `${slug}.md`);
  await writeFile(ideaPath, ['Status: raw', '', '# Cool idea', '', 'Notes.', ''].join('\n'), 'utf8');
  return ideaPath;
}

async function createCascadePlan(workspaceDir: string, planName = 'cascade-plan', language: 'en' | 'pt-BR' = 'en'): Promise<string> {
  const planDir = join(workspaceDir, 'agent_plans', planName);
  const p1 = join(planDir, 'phase-1-core');
  const p2 = join(planDir, 'phase-2-win');
  await mkdir(p1, { recursive: true });
  await mkdir(p2, { recursive: true });
  await writeFile(
    join(planDir, 'plan.json'),
    JSON.stringify({ contract: 1, name: planName, source: null, language, created: '2026-12-01T10:00Z' }),
    'utf8',
  );
  await writeFile(join(p1, 'PHASE.md'), '# Phase 1 - Core\n', 'utf8');
  await writeFile(join(p2, 'PHASE.md'), '# Phase 2 - Windows\n', 'utf8');
  await writeFile(
    join(p1, 'F1-01-base.md'),
    ['Status: done', 'Type: code', '', '# F1-01 - Base', '', '## Done when', '- [x] Done', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(p1, 'F1-02-root.md'),
    [
      'Status: ready',
      'Type: code',
      'Blocked by: F1-01',
      '',
      '# F1-02 - Windows probe',
      '',
      '## Done when',
      '- [ ] Done',
      '',
      '## Log',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(p1, 'F1-03-other.md'),
    ['Status: in-progress', 'Type: code', '', '# F1-03 - Other branch', '', '## Done when', '- [ ] Done', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(p2, 'F2-01-installer.md'),
    ['Status: ready', 'Type: code', 'Blocked by: F1-02', '', '# F2-01 - Installer', '', '## Done when', '- [ ] Done', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(p2, 'F2-02-signed.md'),
    [
      'Status: draft',
      'Type: code',
      'Blocked by: F2-01, F1-03',
      '',
      '# F2-02 - Signed installer',
      '',
      '## Done when',
      '- [ ] Done',
      '',
    ].join('\r\n'),
    'utf8',
  );
  return planDir;
}

async function readPlanTaskFiles(planDir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(planDir)) {
    if (!entry.startsWith('phase-')) continue;
    const phasePath = join(planDir, entry);
    for (const file of await readdir(phasePath)) {
      if (file.endsWith('.md')) {
        result[`${entry}/${file}`] = await readFile(join(phasePath, file), 'utf8');
      }
    }
  }
  return result;
}

async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function connectTestClient(options: ServerOptions) {
  const { server } = createPlanRelayServer({
    conversationService: {},
    ...options,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

describe('antigravity MCP server helpers', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-ag-helpers-'));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('checks containment strictly with isInside', () => {
    const parent = join(tempRoot, 'agent_plans', 'demo');
    expect(isInside(parent, join(parent, 'README.md'))).toBe(true);
    expect(isInside(parent, join(parent, 'phase-0', 'F0-01.md'))).toBe(true);
    expect(isInside(parent, parent)).toBe(false);
    expect(isInside(parent, join(parent, '..', 'other'))).toBe(false);
    expect(isInside(parent, join(tempRoot, 'agent_plans', 'demo-extra', 'file.md'))).toBe(false);
    expect(isInside(parent, `${parent}\\..\\secret`)).toBe(false);
  });

  it('reads an empty workspace store when missing or corrupt and saves recent history capped at 10', async () => {
    const dataDir = join(tempRoot, 'data');
    const storePath = join(dataDir, 'workspace.json');

    expect(await readWorkspaceStore(storePath)).toEqual({ recent: [] });

    await mkdir(dataDir, { recursive: true });
    await writeFile(storePath, '{not valid json', 'utf8');
    expect(await readWorkspaceStore(storePath)).toEqual({ recent: [] });

    for (let i = 1; i <= 12; i += 1) {
      await saveActiveWorkspace(dataDir, storePath, join(tempRoot, `ws-${i}`));
    }
    const afterCap = await saveActiveWorkspace(dataDir, storePath, join(tempRoot, 'ws-5'));
    expect(afterCap.active).toBe(resolve(tempRoot, 'ws-5'));
    expect(afterCap.recent).toHaveLength(10);
    expect(afterCap.recent[0]).toBe(resolve(tempRoot, 'ws-5'));
    expect(new Set(afterCap.recent).size).toBe(10);
  });
});

describe('antigravity MCP server tools and resources', () => {
  let tempRoot: string;
  let dataDir: string;
  let htmlPath: string;
  let workspaceDir: string;
  let cleanupFns: Array<() => Promise<void>>;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-ag-server-'));
    dataDir = join(tempRoot, 'data');
    workspaceDir = join(tempRoot, 'workspace');
    htmlPath = join(tempRoot, 'panel.html');
    await mkdir(workspaceDir, { recursive: true });
    await writeFile(htmlPath, '<!DOCTYPE html><html><body>Plan Relay</body></html>', 'utf8');
    cleanupFns = [];
  });

  afterEach(async () => {
    for (const fn of cleanupFns.reverse()) {
      await fn();
    }
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('discovers plans and ideas via open_plan_relay and pr_status', async () => {
    await createSamplePlan(workspaceDir, 'alpha-plan');
    const ideaPath = await createSampleIdea(workspaceDir, 'fresh-idea');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const openResult = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir, locale: 'en' },
    });
    expect(openResult.isError).toBeFalsy();

    const payload = openResult.structuredContent as SnapshotStructuredContent;
    expect(payload.language).toBe('en');
    expect(payload.workspaceFolders).toEqual([resolve(workspaceDir)]);
    expect(payload.plans).toHaveLength(1);
    expect(payload.plans[0]?.name).toBe('alpha-plan');
    expect(payload.plans[0]?.error).toBeUndefined();
    expect(payload.plans[0]?.done).toBe(1);
    expect(payload.plans[0]?.total).toBe(2);
    expect(payload.plans[0]?.pct).toBe(50);
    expect(payload.ideas.items.map((item) => item.id)).toContain(resolve(ideaPath));

    const statusResult = await conn.client.callTool({
      name: 'pr_status',
      arguments: { locale: 'pt-BR' },
    });
    const statusPayload = statusResult.structuredContent as SnapshotStructuredContent;
    expect(statusPayload.language).toBe('pt-BR');
    expect(statusPayload.plans).toHaveLength(1);
  });

  it('forwards optional focusPlan, focusTaskId, and tab in open_plan_relay and omits them when absent', async () => {
    await createSamplePlan(workspaceDir, 'alpha-plan');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const plainResult = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir, locale: 'en' },
    });
    expect(plainResult.isError).toBeFalsy();
    const plainPayload = plainResult.structuredContent as SnapshotStructuredContent;
    expect('focusPlan' in plainPayload).toBe(false);
    expect('focusTaskId' in plainPayload).toBe(false);
    expect('tab' in plainPayload).toBe(false);

    const focusedResult = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: {
        workspaceDir,
        locale: 'en',
        focusPlan: '  alpha-plan  ',
        focusTaskId: ' F0-02 ',
        tab: 'plans',
      },
    });
    expect(focusedResult.isError).toBeFalsy();
    const focusedPayload = focusedResult.structuredContent as SnapshotStructuredContent;
    expect(focusedPayload.focusPlan).toBe('alpha-plan');
    expect(focusedPayload.focusTaskId).toBe('F0-02');
    expect(focusedPayload.tab).toBe('plans');

    const ideasResult = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: {
        workspaceDir,
        focusPlan: '   ',
        tab: 'ideas',
      },
    });
    expect(ideasResult.isError).toBeFalsy();
    const ideasPayload = ideasResult.structuredContent as SnapshotStructuredContent;
    expect('focusPlan' in ideasPayload).toBe(false);
    expect(ideasPayload.tab).toBe('ideas');

    const invalidTab = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir, tab: 'now' },
    });
    expect(invalidTab.isError).toBe(true);
  });

  it('switches active workspace with pr_set_workspace and rejects missing directories', async () => {
    const secondWorkspace = join(tempRoot, 'workspace-two');
    await createSamplePlan(secondWorkspace, 'beta-plan');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const missingResult = await conn.client.callTool({
      name: 'pr_set_workspace',
      arguments: { workspaceDir: join(tempRoot, 'does-not-exist') },
    });
    expect(missingResult.isError).toBe(true);
    expect(JSON.stringify(missingResult.content)).toContain('Directory not found:');

    const okResult = await conn.client.callTool({
      name: 'pr_set_workspace',
      arguments: { workspaceDir: secondWorkspace, locale: 'en' },
    });
    expect(okResult.isError).toBeFalsy();

    const payload = okResult.structuredContent as SnapshotStructuredContent;
    expect(payload.workspaceFolders).toEqual([resolve(secondWorkspace)]);
    expect(payload.recentWorkspaces[0]).toBe(resolve(secondWorkspace));
    expect(payload.plans[0]?.name).toBe('beta-plan');

    const persisted = await readWorkspaceStore(join(dataDir, 'workspace.json'));
    expect(persisted.active).toBe(resolve(secondWorkspace));
  });

  it('refuses path traversal in pr_resolve_file and resolves valid plan or idea paths', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'safe-plan');
    const ideaPath = await createSampleIdea(workspaceDir, 'safe-idea');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const validFile = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { plan: planDir, file: 'phase-0-setup/F0-01-init.md' },
    });
    expect(validFile.isError).toBeFalsy();
    expect(validFile.structuredContent).toEqual({
      uri: pathToFileURL(join(planDir, 'phase-0-setup', 'F0-01-init.md')).href,
    });

    const traversal = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { plan: planDir, file: '../outside.md' },
    });
    expect(traversal.isError).toBe(true);
    expect(traversal.structuredContent).toEqual({ uri: null });

    const deepTraversal = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { plan: planDir, file: '../../secret.txt' },
    });
    expect(deepTraversal.isError).toBe(true);
    expect(deepTraversal.structuredContent).toEqual({ uri: null });

    const sameDir = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { plan: planDir, file: '.' },
    });
    expect(sameDir.isError).toBe(true);

    const missingArgs = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: {},
    });
    expect(missingArgs.isError).toBe(true);

    const validIdea = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { idea: ideaPath },
    });
    expect(validIdea.isError).toBeFalsy();
    expect(validIdea.structuredContent).toEqual({ uri: pathToFileURL(resolve(ideaPath)).href });
  });

  it('refuses pr_delete_plan outside agent_plans/ and deletes valid plans inside agent_plans/', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'removable-plan');
    const outsideDir = join(tempRoot, 'outside-dir');
    await mkdir(outsideDir, { recursive: true });
    await writeFile(join(outsideDir, 'keep.txt'), 'keep', 'utf8');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const outsideAttempt = await conn.client.callTool({
      name: 'pr_delete_plan',
      arguments: { plan: outsideDir, workspaceDir },
    });
    expect(outsideAttempt.isError).toBe(true);
    expect(JSON.stringify(outsideAttempt.content)).toContain('Refused: plan path is outside agent_plans/.');
    expect(await exists(outsideDir)).toBe(true);

    const traversalAttempt = await conn.client.callTool({
      name: 'pr_delete_plan',
      arguments: { plan: join(workspaceDir, 'agent_plans', '..', '..', 'outside-dir'), workspaceDir },
    });
    expect(traversalAttempt.isError).toBe(true);
    expect(await exists(outsideDir)).toBe(true);

    const rootAttempt = await conn.client.callTool({
      name: 'pr_delete_plan',
      arguments: { plan: join(workspaceDir, 'agent_plans'), workspaceDir },
    });
    expect(rootAttempt.isError).toBe(true);
    expect(await exists(join(workspaceDir, 'agent_plans'))).toBe(true);

    const deleted = await conn.client.callTool({
      name: 'pr_delete_plan',
      arguments: { plan: planDir, workspaceDir, locale: 'en' },
    });
    expect(deleted.isError).toBeFalsy();
    expect(await exists(planDir)).toBe(false);

    const payload = deleted.structuredContent as SnapshotStructuredContent;
    expect(payload.plans).toHaveLength(0);
  });

  it('saves and loads UI state in temporary dataDir via pr_save_state and pr_load_state', async () => {
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const initial = await conn.client.callTool({ name: 'pr_load_state', arguments: {} });
    expect(initial.isError).toBeFalsy();
    expect(initial.structuredContent).toEqual({ state: null });

    const sampleState = { selectedPlan: 'alpha', filters: { status: 'ready' }, version: 1 };
    const saved = await conn.client.callTool({
      name: 'pr_save_state',
      arguments: { state: sampleState },
    });
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent).toEqual({ ok: true });

    const rawFile = await readFile(join(dataDir, 'ui-state.json'), 'utf8');
    expect(JSON.parse(rawFile)).toEqual(sampleState);

    const loaded = await conn.client.callTool({ name: 'pr_load_state', arguments: {} });
    expect(loaded.isError).toBeFalsy();
    expect(loaded.structuredContent).toEqual({ state: sampleState });
  });

  it('serves the panel HTML resource from htmlPath', async () => {
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const res = await conn.client.readResource({ uri: 'ui://plan-relay/panel.html' });
    expect(res.contents).toHaveLength(1);
    const firstContent = res.contents[0];
    expect(firstContent?.mimeType).toBe('text/html;profile=mcp-app');
    expect(firstContent && 'text' in firstContent ? firstContent.text : '').toContain('Plan Relay');
  });

  it('computes give-up closure and abandoned phases via pr_give_up_preview without modifying files', async () => {
    const planDir = await createCascadePlan(workspaceDir, 'win-plan', 'pt-BR');
    const beforeFiles = await readPlanTaskFiles(planDir);

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const previewResult = await conn.client.callTool({
      name: 'pr_give_up_preview',
      arguments: { plan: planDir, id: 'F1-02', workspaceDir, locale: 'en' },
    });
    expect(previewResult.isError).toBeFalsy();
    const body = previewResult.structuredContent as GiveUpPreviewContent;
    expect(body.preview.root).toBe('F1-02');
    expect(body.preview.falls).toEqual([
      {
        id: 'F1-02',
        title: 'Windows probe',
        status: 'ready',
        phase: 'phase-1-core',
        parent: null,
        depth: 0,
        also_depends_on: [],
      },
      {
        id: 'F2-01',
        title: 'Installer',
        status: 'ready',
        phase: 'phase-2-win',
        parent: 'F1-02',
        depth: 1,
        also_depends_on: [],
      },
      {
        id: 'F2-02',
        title: 'Signed installer',
        status: 'draft',
        phase: 'phase-2-win',
        parent: 'F2-01',
        depth: 2,
        also_depends_on: ['F1-03'],
      },
    ]);
    expect(body.preview.abandoned_phases).toEqual(['phase-2-win']);
    expect(body.phases).toEqual({
      'phase-1-core': 'Phase 1 - Core',
      'phase-2-win': 'Phase 2 - Windows',
    });
    expect(await readPlanTaskFiles(planDir)).toEqual(beforeFiles);
  });

  it('refuses pr_give_up_preview for invalid roots, in-progress dependents, and paths outside agent_plans/', async () => {
    const planDir = await createCascadePlan(workspaceDir, 'stuck-plan');
    const beforeFiles = await readPlanTaskFiles(planDir);

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const outsideResult = await conn.client.callTool({
      name: 'pr_give_up_preview',
      arguments: { plan: join(tempRoot, 'outside'), id: 'F1-02', workspaceDir, locale: 'en' },
    });
    expect(outsideResult.isError).toBe(true);
    expect(JSON.stringify(outsideResult.content)).toContain('outside agent_plans/');

    const inProgressRoot = await conn.client.callTool({
      name: 'pr_give_up_preview',
      arguments: { plan: planDir, id: 'F1-03', workspaceDir, locale: 'en' },
    });
    expect(inProgressRoot.isError).toBe(true);
    const rootRefusal = inProgressRoot.structuredContent as RefusalStructuredContent;
    expect(rootRefusal.refusal?.key).toBe('task.giveupOnlyReadyOrDraft');

    // Make F2-01 in-progress so giving up F1-02 is refused because F2-01 would fall.
    const f21Path = join(planDir, 'phase-2-win', 'F2-01-installer.md');
    await writeFile(f21Path, (await readFile(f21Path, 'utf8')).replace('Status: ready', 'Status: in-progress'), 'utf8');

    const stuckResult = await conn.client.callTool({
      name: 'pr_give_up_preview',
      arguments: { plan: planDir, id: 'F1-02', workspaceDir, locale: 'en' },
    });
    expect(stuckResult.isError).toBe(true);
    const stuckRefusal = stuckResult.structuredContent as RefusalStructuredContent;
    expect(stuckRefusal.refusal?.key).toBe('task.giveupStuck');
    expect(JSON.stringify(stuckResult.content)).toContain('F2-01 (in-progress)');

    // Restore F2-01 and confirm nothing else changed.
    await writeFile(f21Path, beforeFiles['phase-2-win/F2-01-installer.md']!, 'utf8');
    expect(await readPlanTaskFiles(planDir)).toEqual(beforeFiles);
  });

  it('refuses invalid reasons in pr_give_up_apply and applies valid give-up + reopen cleanly with locks and plan-language logs', async () => {
    const planDir = await createCascadePlan(workspaceDir, 'edit-plan', 'pt-BR');
    const beforeFiles = await readPlanTaskFiles(planDir);

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir, lockWaitMs: 150 });
    cleanupFns.push(conn.close);

    for (const badReason of ['', '   ', '---', 'aaa bbb 111']) {
      const invalid = await conn.client.callTool({
        name: 'pr_give_up_apply',
        arguments: { plan: planDir, id: 'F1-02', reason: badReason, workspaceDir, locale: 'en' },
      });
      expect(invalid.isError).toBe(true);
      const refusal = invalid.structuredContent as RefusalStructuredContent;
      expect(refusal.refusal?.key).toBe('task.invalidReason');
      expect(await readPlanTaskFiles(planDir)).toEqual(beforeFiles);
    }

    // Stale expectedIds check refuses without writing.
    const stale = await conn.client.callTool({
      name: 'pr_give_up_apply',
      arguments: {
        plan: planDir,
        id: 'F1-02',
        reason: 'Dropped Windows support',
        expectedIds: ['F1-02', 'F2-01'],
        workspaceDir,
        locale: 'en',
      },
    });
    expect(stale.isError).toBe(true);
    expect(await readPlanTaskFiles(planDir)).toEqual(beforeFiles);

    // Apply give-up with valid reason and matching expectedIds.
    const applied = await conn.client.callTool({
      name: 'pr_give_up_apply',
      arguments: {
        plan: planDir,
        id: 'F1-02',
        reason: '  Dropped   Windows support  ',
        expectedIds: ['F1-02', 'F2-01', 'F2-02'],
        workspaceDir,
        locale: 'en',
      },
    });
    expect(applied.isError).toBeFalsy();

    const snapAfterGiveUp = applied.structuredContent as SnapshotStructuredContent;
    expect(snapAfterGiveUp.plans[0]?.done).toBe(1);
    expect(snapAfterGiveUp.plans[0]?.total).toBe(2);
    expect(snapAfterGiveUp.plans[0]?.phases?.find((p) => p.dir === 'phase-2-win')?.abandoned).toBe(true);

    const f12 = await readFile(join(planDir, 'phase-1-core', 'F1-02-root.md'), 'utf8');
    expect(f12).toContain('Status: abandoned\nGiven up by: owner\n');
    expect(f12).toContain('- Abandonada pelo dono. Motivo: Dropped Windows support\n');

    const f21 = await readFile(join(planDir, 'phase-2-win', 'F2-01-installer.md'), 'utf8');
    expect(f21).toContain('Status: abandoned\nGiven up with: F1-02\n');
    expect(f21).toContain('## Log\n\n- Abandonada junto com F1-02.\n');

    const f22 = await readFile(join(planDir, 'phase-2-win', 'F2-02-signed.md'), 'utf8');
    expect(f22).toContain('Status: abandoned\r\nGiven up with: F1-02\r\nPrevious status: draft\r\n');
    expect(f22).toContain('- Abandonada junto com F1-02.\r\n');

    // Locks must be cleaned up.
    expect((await readdir(planDir)).filter((name) => name.startsWith('.lock-'))).toEqual([]);

    // Reopen preview on child refuses; on root succeeds without touching files.
    const childPreview = await conn.client.callTool({
      name: 'pr_reopen_preview',
      arguments: { plan: planDir, id: 'F2-01', workspaceDir, locale: 'en' },
    });
    expect(childPreview.isError).toBe(true);
    expect((childPreview.structuredContent as RefusalStructuredContent).refusal?.key).toBe('task.reopenAtRoot');

    const rootPreview = await conn.client.callTool({
      name: 'pr_reopen_preview',
      arguments: { plan: planDir, id: 'F1-02', workspaceDir, locale: 'en' },
    });
    expect(rootPreview.isError).toBeFalsy();
    const reopenPreview = rootPreview.structuredContent as ReopenPreviewContent;
    expect(reopenPreview.root).toBe('F1-02');
    expect(reopenPreview.tasks.map((t) => t.id)).toEqual(['F1-02', 'F2-01', 'F2-02']);

    // Reopen apply restores ready / draft and logs in plan language.
    const reopened = await conn.client.callTool({
      name: 'pr_reopen_apply',
      arguments: { plan: planDir, id: 'F1-02', expectedIds: ['F1-02', 'F2-01', 'F2-02'], workspaceDir, locale: 'en' },
    });
    expect(reopened.isError).toBeFalsy();
    const snapAfterReopen = reopened.structuredContent as SnapshotStructuredContent;
    expect(snapAfterReopen.plans[0]?.total).toBe(5);
    expect(snapAfterReopen.plans[0]?.phases?.find((p) => p.dir === 'phase-2-win')?.abandoned).toBe(false);

    // Concurrent in-progress task in closure refuses pr_give_up_apply without modifying files.
    const f21Path = join(planDir, 'phase-2-win', 'F2-01-installer.md');
    const f21Before = await readFile(f21Path, 'utf8');
    await writeFile(f21Path, f21Before.replace('Status: ready', 'Status: in-progress'), 'utf8');
    const stuckApply = await conn.client.callTool({
      name: 'pr_give_up_apply',
      arguments: { plan: planDir, id: 'F1-02', reason: 'Too late now', workspaceDir, locale: 'en' },
    });
    expect(stuckApply.isError).toBe(true);
    expect((stuckApply.structuredContent as RefusalStructuredContent).refusal?.key).toBe('task.giveupStuck');
    expect((await readFile(join(planDir, 'phase-1-core', 'F1-02-root.md'), 'utf8')).startsWith('Status: ready\n')).toBe(true);
    await writeFile(f21Path, f21Before, 'utf8');

    const f12Reopened = await readFile(join(planDir, 'phase-1-core', 'F1-02-root.md'), 'utf8');
    expect(f12Reopened.startsWith('Status: ready\n')).toBe(true);
    expect(f12Reopened).not.toContain('Given up by:');
    expect(f12Reopened).toContain('- Retomada.\n');

    const f22Reopened = await readFile(join(planDir, 'phase-2-win', 'F2-02-signed.md'), 'utf8');
    expect(f22Reopened.startsWith('Status: draft\r\n')).toBe(true);
    expect(f22Reopened).not.toContain('Previous status:');
    expect(f22Reopened).toContain('- Retomada junto com F1-02.\r\n');
    expect((await readdir(planDir)).filter((name) => name.startsWith('.lock-'))).toEqual([]);
  });

  it('refuses pr_give_up_apply when another active writer holds a task lock', async () => {
    const planDir = await createCascadePlan(workspaceDir, 'locked-plan');
    const lockDir = join(planDir, '.lock-F2-01');
    await mkdir(lockDir);
    const nowStamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    await writeFile(join(lockDir, 'owner'), `${hostname()} ${process.pid} ${nowStamp}\n`, 'utf8');
    const beforeFiles = await readPlanTaskFiles(planDir);

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir, lockWaitMs: 150 });
    cleanupFns.push(conn.close);

    const lockedResult = await conn.client.callTool({
      name: 'pr_give_up_apply',
      arguments: { plan: planDir, id: 'F1-02', reason: 'Valid reason', workspaceDir, locale: 'en' },
    });
    expect(lockedResult.isError).toBe(true);
    expect(JSON.stringify(lockedResult.content)).toContain('.lock-F2-01');
    expect(await readPlanTaskFiles(planDir)).toEqual(beforeFiles);
  });

  it('degrades ConversationService gracefully in snapshot, pr_conversations_status, and pr_start_conversation when env is missing', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'demo-plan');
    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      conversationService: {},
    });
    cleanupFns.push(conn.close);

    const statusResult = await conn.client.callTool({
      name: 'pr_status',
      arguments: { workspaceDir, locale: 'en' },
    });
    expect(statusResult.isError).toBeFalsy();
    const snap = statusResult.structuredContent as SnapshotStructuredContent;
    expect(snap.conversationService).toEqual({
      available: false,
      reason: 'missing_env',
      hasAddress: false,
      hasToken: false,
      hasProjectId: false,
      active: [],
      recent: [],
    });

    const liveResult = await conn.client.callTool({
      name: 'pr_conversations_status',
      arguments: {},
    });
    expect(liveResult.isError).toBeFalsy();
    expect(liveResult.structuredContent).toEqual({
      available: false,
      reason: 'missing_env',
      hasAddress: false,
      hasToken: false,
      hasProjectId: false,
      active: [],
      recent: [],
    });

    const startResult = await conn.client.callTool({
      name: 'pr_start_conversation',
      arguments: {
        plan: planDir,
        taskId: 'F0-02',
        prompt: '/plan-relay:plan demo-plan F0-02',
        workspaceDir,
      },
    });
    expect(startResult.isError).toBeFalsy();
    expect(startResult.structuredContent).toMatchObject({
      started: false,
      fallback: 'clipboard',
      reason: 'missing_env',
    });
  });

  it('integrates ConversationService via mock HTTP transport for live tasks and tier-mapped CreateConversation', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'tiered-plan');
    await writeFile(
      join(planDir, 'phase-0-setup', 'F0-02-next.md'),
      [
        'Status: ready',
        'Type: code',
        'Tier: junior',
        'Blocked by: F0-01',
        '',
        '# F0-02 - Next',
        '',
        '## Done when',
        '- [ ] Pending',
        '',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(planDir, 'phase-0-setup', 'F0-03-senior.md'),
      [
        'Status: ready',
        'Type: design',
        'Tier: senior',
        'Blocked by: F0-01',
        '',
        '# F0-03 - Senior task',
        '',
        '## Done when',
        '- [ ] Pending',
        '',
      ].join('\n'),
      'utf8',
    );

    const recordedCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const rawHeaders = new Headers(init?.headers);
      const headers: Record<string, string> = {};
      rawHeaders.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      recordedCalls.push({ url, headers, body });

      if (url.endsWith('/ListConversations')) {
        return new Response(
          JSON.stringify({
            conversations: [
              {
                id: 'live-f0-02',
                metadata: { projectId: 'proj-xyz', tags: ['plan-relay', 'tiered-plan', 'F0-02'] },
                annotations: { title: 'F0-02 live' },
                state: { runState: 'RUN_STATE_RUNNING', updateTime: '2026-12-02T15:30:00Z' },
              },
              {
                id: 'idle-f0-01',
                metadata: { projectId: 'proj-xyz', tags: ['plan-relay', 'tiered-plan', 'F0-01'] },
                state: { runState: 'RUN_STATE_IDLE' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/CreateConversation')) {
        return new Response(
          JSON.stringify({
            conversation: {
              id: `created-${recordedCalls.length}`,
              metadata: { projectId: 'proj-xyz', tags: body.tags },
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('not found', { status: 404 });
    };

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      conversationService: {
        address: '127.0.0.1:52961',
        token: 'csrf-secret',
        projectId: 'proj-xyz',
        fetchImpl: mockFetch,
      },
    });
    cleanupFns.push(conn.close);

    const openResult = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir, locale: 'en' },
    });
    const openSnap = openResult.structuredContent as SnapshotStructuredContent;
    expect(openSnap.conversationService?.available).toBe(true);
    expect(openSnap.conversationService?.active).toEqual([
      {
        id: 'live-f0-02',
        plan: 'tiered-plan',
        taskId: 'F0-02',
        kind: 'task',
        runState: 'RUN_STATE_RUNNING',
        title: 'F0-02 live',
        updateTime: '2026-12-02T15:30:00Z',
        projectId: 'proj-xyz',
      },
    ]);

    const startJunior = await conn.client.callTool({
      name: 'pr_start_conversation',
      arguments: {
        plan: planDir,
        taskId: 'F0-02',
        prompt: '/plan-relay:plan tiered-plan F0-02',
        workspaceDir,
      },
    });
    expect(startJunior.isError).toBeFalsy();
    expect(startJunior.structuredContent).toEqual({
      started: true,
      conversationId: 'created-2',
      model: 'flash_lite',
      tags: ['plan-relay', 'tiered-plan', 'F0-02'],
      runState: 'RUN_STATE_RUNNING',
      plan: 'tiered-plan',
      taskId: 'F0-02',
    });

    const startRun = await conn.client.callTool({
      name: 'pr_start_conversation',
      arguments: {
        plan: planDir,
        prompt: '/plan-relay:run tiered-plan',
        workspaceDir,
      },
    });
    expect(startRun.isError).toBeFalsy();
    expect(startRun.structuredContent).toEqual({
      started: true,
      conversationId: 'created-3',
      model: 'pro',
      tags: ['plan-relay', 'tiered-plan', 'run'],
      runState: 'RUN_STATE_RUNNING',
      plan: 'tiered-plan',
    });

    expect(recordedCalls[1]?.headers['x-antigravity-csrf-token']).toBe('csrf-secret');
    expect(recordedCalls[1]?.headers['connect-protocol-version']).toBe('1');
    expect(recordedCalls[1]?.body.model).toBe('flash_lite');
    expect(recordedCalls[2]?.body.model).toBe('pro');

    // Rejects paths outside agent_plans/ and nonexistent task IDs.
    const outsideAttempt = await conn.client.callTool({
      name: 'pr_start_conversation',
      arguments: {
        plan: join(tempRoot, 'outside'),
        prompt: '/plan-relay:run outside',
        workspaceDir,
      },
    });
    expect(outsideAttempt.isError).toBe(true);

    const unknownTask = await conn.client.callTool({
      name: 'pr_start_conversation',
      arguments: {
        plan: planDir,
        taskId: 'F9-99',
        prompt: '/plan-relay:plan tiered-plan F9-99',
        workspaceDir,
      },
    });
    expect(unknownTask.isError).toBe(true);
  });

  it('activates ConversationService via in-memory FIFO bridge, scopes projectId by workspace, and never writes tokens to disk', async () => {
    const bridgeDir = join(tempRoot, 'bridge');
    const wsAlpha = join(tempRoot, 'ws-alpha');
    const wsBeta = join(tempRoot, 'ws-beta');
    const planAlpha = await createSamplePlan(wsAlpha, 'alpha-plan');
    const planBeta = await createSamplePlan(wsBeta, 'beta-plan');

    const recordedCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const rawHeaders = new Headers(init?.headers);
      const headers: Record<string, string> = {};
      rawHeaders.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      recordedCalls.push({ url, headers, body });

      if (url.endsWith('/ListConversations')) {
        return new Response(
          JSON.stringify({
            conversations: [
              {
                id: 'live-alpha-1',
                metadata: { projectId: 'proj-ws-a', tags: ['plan-relay', 'alpha-plan', 'F0-02'] },
                state: { runState: 'RUN_STATE_RUNNING' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/CreateConversation')) {
        return new Response(
          JSON.stringify({
            conversation: {
              id: `created-${recordedCalls.length}`,
              metadata: { projectId: body.projectId ?? 'outside-of-project', tags: body.tags },
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('not found', { status: 404 });
    };

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: wsAlpha,
      bridgeDir,
      env: {},
      conversationService: { fetchImpl: mockFetch },
    });

    try {
      const initialSnap = (
        await conn.client.callTool({
          name: 'open_plan_relay',
          arguments: { workspaceDir: wsAlpha, locale: 'en' },
        })
      ).structuredContent as SnapshotStructuredContent;
      expect(initialSnap.conversationService?.available).toBe(false);
      expect(initialSnap.conversationService?.reason).toBe('missing_env');

      const pipeFiles = (await readdir(bridgeDir)).filter((f) => f.endsWith('.pipe'));
      expect(pipeFiles).toHaveLength(1);

      const hereDir = dirname(fileURLToPath(import.meta.url));
      const registerScript = resolve(hereDir, '..', '..', '..', 'agents', 'antigravity', 'agent-scripts', 'bridge-register.mjs');
      const { execFileSync } = await import('node:child_process');
      execFileSync(process.execPath, [registerScript, '--workspace', wsAlpha], {
        env: {
          ...process.env,
          PLAN_RELAY_BRIDGE_DIR: bridgeDir,
          ANTIGRAVITY_LS_ADDRESS: 'localhost:52961',
          ANTIGRAVITY_CSRF_TOKEN: 'ram-only-csrf',
          ANTIGRAVITY_PROJECT_ID: 'proj-ws-a',
        },
        stdio: 'ignore',
      });

      // Poll briefly for the FIFO data event on the server loop.
      let liveSnap: SnapshotStructuredContent | undefined;
      for (let i = 0; i < 40; i += 1) {
        const res = await conn.client.callTool({
          name: 'pr_status',
          arguments: { workspaceDir: wsAlpha, locale: 'en' },
        });
        liveSnap = res.structuredContent as SnapshotStructuredContent;
        if (liveSnap.conversationService?.available) break;
        await new Promise((r) => setTimeout(r, 15));
      }

      expect(liveSnap?.conversationService?.available).toBe(true);
      expect(liveSnap?.conversationService?.hasProjectId).toBe(true);
      expect(liveSnap?.conversationService?.active).toHaveLength(1);

      const startAlpha = await conn.client.callTool({
        name: 'pr_start_conversation',
        arguments: {
          plan: planAlpha,
          taskId: 'F0-02',
          prompt: '/plan-relay:plan alpha-plan F0-02',
          workspaceDir: wsAlpha,
        },
      });
      expect(startAlpha.structuredContent).toMatchObject({
        started: true,
        plan: 'alpha-plan',
        taskId: 'F0-02',
      });
      const alphaCreateCall = recordedCalls.find(
        (c) => c.url.endsWith('/CreateConversation') && (c.body.tags as string[] | undefined)?.includes('alpha-plan'),
      );
      expect(alphaCreateCall?.body.projectId).toBe('proj-ws-a');

      // Unmapped workspace wsBeta must not borrow proj-ws-a.
      const betaStatus = (
        await conn.client.callTool({
          name: 'pr_status',
          arguments: { workspaceDir: wsBeta, locale: 'en' },
        })
      ).structuredContent as SnapshotStructuredContent;
      expect(betaStatus.conversationService?.available).toBe(true);
      expect(betaStatus.conversationService?.hasProjectId).toBe(false);

      const startBeta = await conn.client.callTool({
        name: 'pr_start_conversation',
        arguments: {
          plan: planBeta,
          taskId: 'F0-02',
          prompt: '/plan-relay:plan beta-plan F0-02',
          workspaceDir: wsBeta,
        },
      });
      expect(startBeta.structuredContent).toMatchObject({
        started: true,
        plan: 'beta-plan',
        taskId: 'F0-02',
      });
      const betaCreateCall = recordedCalls.find(
        (c) => c.url.endsWith('/CreateConversation') && (c.body.tags as string[] | undefined)?.includes('beta-plan'),
      );
      expect(betaCreateCall?.body.projectId).toBeUndefined();

      // Ensure tokens and LS address are never persisted to disk under dataDir.
      const dataEntries = await readdir(dataDir);
      for (const entry of dataEntries) {
        const content = await readFile(join(dataDir, entry), 'utf8');
        expect(content).not.toContain('ram-only-csrf');
        expect(content).not.toContain('localhost:52961');
      }
    } finally {
      await conn.close();
    }

    expect((await readdir(bridgeDir)).filter((f) => f.endsWith('.pipe'))).toHaveLength(0);
  });

  it('returns healthy diagnostics via pr_diagnostics when bridge and dependencies are present', async () => {
    const fakeBin = join(tempRoot, 'bin');
    await mkdir(fakeBin, { recursive: true });
    for (const tool of ['jq', 'git', 'python3']) {
      const binPath = join(fakeBin, tool);
      await writeFile(binPath, '#!/bin/sh\nexit 0\n', 'utf8');
      await chmod(binPath, 0o755);
    }
    const manifestPath = join(tempRoot, 'plugin.json');
    await writeFile(manifestPath, JSON.stringify({ name: 'plan-relay', version: '1.2.3' }), 'utf8');

    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ conversations: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      disableBridge: true,
      conversationService: {
        address: 'http://127.0.0.1:4000',
        token: 'tok',
        projectId: 'proj-1',
        fetchImpl: mockFetch,
      },
      diagnosticsEnv: { PATH: fakeBin },
      diagnosticsPlatform: 'darwin',
      pluginManifestPath: manifestPath,
      diagnosticsProbe: async (binPath) => {
        if (binPath.endsWith('jq')) return { stdout: 'jq-1.7.1\n', stderr: '' };
        if (binPath.endsWith('git')) return { stdout: 'git version 2.44.0\n', stderr: '' };
        if (binPath.endsWith('python3')) return { stdout: 'Python 3.12.2\n', stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });
    cleanupFns.push(conn.close);

    const res = await conn.client.callTool({
      name: 'pr_diagnostics',
      arguments: { workspaceDir, locale: 'en' },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({
      ok: true,
      bridgeConnected: true,
      pluginVersion: '1.2.3',
      customizationUri: 'customization://plan-relay',
      platform: 'darwin',
      bridge: {
        connected: true,
        state: 'connected',
        hasAddress: true,
        hasToken: true,
        hasProjectId: true,
      },
      dependencies: {
        jq: { id: 'jq', available: true, status: 'ok', version: '1.7.1' },
        git: { id: 'git', available: true, status: 'ok', version: '2.44.0' },
        python3: { id: 'python3', available: true, status: 'ok', version: '3.12.2', minVersion: '3.10', meetsMinVersion: true },
      },
    });
  });

  it('reports missing jq, outdated python3 (< 3.10), and waiting bridge in pr_diagnostics', async () => {
    const fakeBin = join(tempRoot, 'bin-partial');
    await mkdir(fakeBin, { recursive: true });
    for (const tool of ['git', 'python3']) {
      const binPath = join(fakeBin, tool);
      await writeFile(binPath, '#!/bin/sh\nexit 0\n', 'utf8');
      await chmod(binPath, 0o755);
    }

    const bridgeDir = join(tempRoot, 'diag-bridge');
    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      bridgeDir,
      env: {},
      diagnosticsEnv: { PATH: fakeBin },
      diagnosticsPlatform: 'linux',
      diagnosticsProbe: async (binPath) => {
        if (binPath.endsWith('git')) return { stdout: 'git version 2.40.1\n', stderr: '' };
        if (binPath.endsWith('python3')) return { stdout: 'Python 3.9.6\n', stderr: '' };
        throw new Error('unexpected probe');
      },
    });
    cleanupFns.push(conn.close);

    const res = await conn.client.callTool({
      name: 'pr_diagnostics',
      arguments: { workspaceDir, locale: 'pt-BR' },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({
      ok: false,
      bridgeConnected: false,
      customizationUri: 'customization://plan-relay',
      platform: 'linux',
      bridge: {
        connected: false,
        listening: true,
        state: 'waiting',
      },
      dependencies: {
        jq: { id: 'jq', available: false, status: 'missing', required: true },
        git: { id: 'git', available: true, status: 'ok', version: '2.40.1' },
        python3: {
          id: 'python3',
          available: true,
          status: 'outdated',
          version: '3.9.6',
          minVersion: '3.10',
          meetsMinVersion: false,
        },
      },
    });
  });

  it('reports unreachable bridge when ConversationService returns an error', async () => {
    const mockFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      disableBridge: true,
      conversationService: {
        address: 'http://127.0.0.1:49999',
        token: 'tok',
        fetchImpl: mockFetch,
      },
      diagnosticsEnv: { PATH: '' },
    });
    cleanupFns.push(conn.close);

    const res = await conn.client.callTool({
      name: 'pr_diagnostics',
      arguments: { workspaceDir },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({
      ok: false,
      bridgeConnected: false,
      bridge: {
        connected: false,
        listening: false,
        state: 'unreachable',
        reason: 'unreachable',
      },
      dependencies: {
        jq: { id: 'jq', available: false, status: 'missing' },
        git: { id: 'git', available: false, status: 'missing' },
        python3: { id: 'python3', available: false, status: 'missing', meetsMinVersion: false },
      },
    });
  });

  it('creates an idea via app-only pr_create_idea, updates snapshot, and refuses invalid slugs or collisions', async () => {
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const listed = await conn.client.listTools();
    const createTool = listed.tools.find((t) => t.name === 'pr_create_idea');
    expect(createTool).toBeDefined();
    expect((createTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);

    const createdPt = await conn.client.callTool({
      name: 'pr_create_idea',
      arguments: {
        title: 'Captura rápida no painel',
        summary: 'Criar ideia direto da barra global.',
        questions: ['Usar modal nativo?', 'Sugerir slug do título?'],
        workspaceDir,
        locale: 'pt-BR',
      },
    });
    expect(createdPt.isError).toBeFalsy();
    const ptPayload = createdPt.structuredContent as SnapshotStructuredContent & {
      createdPath?: string;
      createdIdea?: { slug: string; status: string; openQuestions: number };
    };
    expect(ptPayload.createdPath).toBe('agent_plans/_ideas/captura-rapida-no-painel.md');
    expect(ptPayload.createdIdea).toMatchObject({
      slug: 'captura-rapida-no-painel',
      status: 'open',
      openQuestions: 2,
    });
    expect(ptPayload.ideas.items.map((i) => i.title)).toContain('Captura rápida no painel');

    const ptFile = await readFile(join(workspaceDir, 'agent_plans', '_ideas', 'captura-rapida-no-painel.md'), 'utf8');
    expect(ptFile).toContain('## Decisões');
    expect(ptFile).toContain('## Perguntas em aberto');
    expect(ptFile).toContain('<!-- open-questions -->');
    expect(ptFile).toContain('- Usar modal nativo?');

    const createdEn = await conn.client.callTool({
      name: 'pr_create_idea',
      arguments: {
        title: 'Export CSV',
        slug: 'export-csv',
        workspaceDir,
        locale: 'en',
      },
    });
    expect(createdEn.isError).toBeFalsy();
    const enFile = await readFile(join(workspaceDir, 'agent_plans', '_ideas', 'export-csv.md'), 'utf8');
    expect(enFile).toContain('## Decisions');
    expect(enFile).toContain('## Open questions');
    expect(enFile).toContain('Open questions: 0');

    const collision = await conn.client.callTool({
      name: 'pr_create_idea',
      arguments: {
        title: 'Duplicate',
        slug: 'export-csv',
        workspaceDir,
        locale: 'en',
      },
    });
    expect(collision.isError).toBe(true);
    expect((collision.structuredContent as { code?: string } | undefined)?.code).toBe('already_exists');
    expect(await readFile(join(workspaceDir, 'agent_plans', '_ideas', 'export-csv.md'), 'utf8')).toBe(enFile);

    const traversal = await conn.client.callTool({
      name: 'pr_create_idea',
      arguments: {
        title: 'Evil',
        slug: '../outside',
        workspaceDir,
        locale: 'en',
      },
    });
    expect(traversal.isError).toBe(true);
    expect((traversal.structuredContent as { code?: string } | undefined)?.code).toBe('invalid_slug');
  });

  it('lists and reads plan-relay:// MCP resources for plans, tasks, ideas, and latest run logs', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'alpha plan');
    await writeFile(join(planDir, 'PLAN.md'), '# Alpha Plan\n\nOverview content.\n', 'utf8');
    await writeFile(join(planDir, 'MAP.md'), '# Map\n\n| ID | Title |\n', 'utf8');
    await writeFile(
      join(planDir, 'phase-0-setup', 'F0-02.1-subtask.md'),
      ['Status: ready', 'Type: code', 'Blocked by: F0-02', '', '# F0-02.1 - Subtask detail', '', '## Done when', '- [ ] Verified', ''].join(
        '\n',
      ),
      'utf8',
    );
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(join(planDir, 'notes', 'run-2026-12-01.md'), '# Older run\n', 'utf8');
    await writeFile(join(planDir, 'notes', 'run-2026-12-03.md'), '# Latest base run\n', 'utf8');
    await writeFile(join(planDir, 'notes', 'run-2026-12-03-2.md'), '# Latest suffix 2 run\n', 'utf8');
    await createSampleIdea(workspaceDir, 'fresh-idea');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const templatesResult = await conn.client.listResourceTemplates();
    const templateUris = templatesResult.resourceTemplates.map((t) => t.uriTemplate);
    expect(templateUris).toEqual(
      expect.arrayContaining([
        'plan-relay://plan/{name}/plan.md',
        'plan-relay://plan/{name}/MAP.md',
        'plan-relay://plan/{name}/task/{id}',
        'plan-relay://plan/{name}/run/latest',
        'plan-relay://idea/{slug}',
      ]),
    );

    const listed = await conn.client.listResources();
    const uris = listed.resources.map((r) => r.uri);
    expect(uris).toContain('ui://plan-relay/panel.html');
    expect(uris).toContain('plan-relay://plan/alpha%20plan/plan.md');
    expect(uris).toContain('plan-relay://plan/alpha%20plan/MAP.md');
    expect(uris).toContain('plan-relay://plan/alpha%20plan/task/F0-01');
    expect(uris).toContain('plan-relay://plan/alpha%20plan/task/F0-02');
    expect(uris).toContain('plan-relay://plan/alpha%20plan/task/F0-02.1');
    expect(uris).toContain('plan-relay://plan/alpha%20plan/run/latest');
    expect(uris).toContain('plan-relay://idea/fresh-idea');

    const planDoc = await conn.client.readResource({ uri: 'plan-relay://plan/alpha%20plan/plan.md' });
    expect(planDoc.contents[0]).toMatchObject({
      uri: 'plan-relay://plan/alpha%20plan/plan.md',
      mimeType: 'text/markdown',
      text: '# Alpha Plan\n\nOverview content.\n',
    });

    const mapDoc = await conn.client.readResource({ uri: 'plan-relay://plan/alpha%20plan/MAP.md' });
    expect(mapDoc.contents[0]).toMatchObject({
      uri: 'plan-relay://plan/alpha%20plan/MAP.md',
      mimeType: 'text/markdown',
      text: '# Map\n\n| ID | Title |\n',
    });

    const subtaskDoc = await conn.client.readResource({ uri: 'plan-relay://plan/alpha%20plan/task/F0-02.1' });
    expect(subtaskDoc.contents[0]?.mimeType).toBe('text/markdown');
    expect(subtaskDoc.contents[0] && 'text' in subtaskDoc.contents[0] ? subtaskDoc.contents[0].text : '').toContain(
      '# F0-02.1 - Subtask detail',
    );

    const latestRunDoc = await conn.client.readResource({ uri: 'plan-relay://plan/alpha%20plan/run/latest' });
    expect(latestRunDoc.contents[0]).toMatchObject({
      uri: 'plan-relay://plan/alpha%20plan/run/latest',
      mimeType: 'text/markdown',
      text: '# Latest suffix 2 run\n',
    });

    const ideaDoc = await conn.client.readResource({ uri: 'plan-relay://idea/fresh-idea' });
    expect(ideaDoc.contents[0]).toMatchObject({
      uri: 'plan-relay://idea/fresh-idea',
      mimeType: 'text/markdown',
      text: expect.stringContaining('# Cool idea') as string,
    });

    const planCompletion = await conn.client.complete({
      ref: { type: 'ref/resource', uri: 'plan-relay://plan/{name}/task/{id}' },
      argument: { name: 'name', value: 'alpha' },
    });
    expect(planCompletion.completion.values).toEqual(['alpha plan']);

    const taskCompletion = await conn.client.complete({
      ref: { type: 'ref/resource', uri: 'plan-relay://plan/{name}/task/{id}' },
      argument: { name: 'id', value: 'F0-02' },
      context: { arguments: { name: 'alpha plan' } },
    });
    expect(taskCompletion.completion.values).toEqual(['F0-02', 'F0-02.1']);
  });

  it('refuses path traversal, symlinks escaping agent_plans/, and returns not found for missing resources', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'safe-plan');
    const secretFile = join(tempRoot, 'secret.md');
    await writeFile(secretFile, 'TOP SECRET\n', 'utf8');

    const outsidePlanDir = join(tempRoot, 'outside-plan');
    await mkdir(outsidePlanDir, { recursive: true });
    await writeFile(
      join(outsidePlanDir, 'plan.json'),
      JSON.stringify({ contract: 1, name: 'outside', source: null, language: 'en', created: '2026-12-01T10:00Z' }),
      'utf8',
    );
    await writeFile(join(outsidePlanDir, 'PLAN.md'), 'SECRET OUTSIDE PLAN\n', 'utf8');

    await symlink(secretFile, join(planDir, 'PLAN.md'));
    await symlink(outsidePlanDir, join(workspaceDir, 'agent_plans', 'linked-plan'));
    await mkdir(join(workspaceDir, 'agent_plans', 'not-a-plan'), { recursive: true });
    await writeFile(join(workspaceDir, 'agent_plans', 'not-a-plan', 'PLAN.md'), 'Not a plan\n', 'utf8');
    await mkdir(join(workspaceDir, 'agent_plans', '_ideas'), { recursive: true });
    await symlink(secretFile, join(workspaceDir, 'agent_plans', '_ideas', 'linked-idea.md'));

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const refusedUris = [
      'plan-relay://plan/..%2F..%2Foutside-plan/plan.md',
      'plan-relay://plan/safe-plan/task/..%2F..%2Fsecret',
      'plan-relay://plan/_ideas/plan.md',
      'plan-relay://plan/.hidden/plan.md',
      'plan-relay://idea/..%2Fsecret',
      'plan-relay://idea/..%5Cplan.json',
      'plan-relay://plan/safe-plan/plan.md',
      'plan-relay://plan/linked-plan/plan.md',
      'plan-relay://idea/linked-idea',
    ];
    for (const uri of refusedUris) {
      await expect(conn.client.readResource({ uri })).rejects.toThrow(/Refused:/);
    }

    const missingUris = [
      'plan-relay://plan/%2e%2e/plan.md',
      'plan-relay://plan/safe-plan/MAP.md',
      'plan-relay://plan/safe-plan/task/F9-99',
      'plan-relay://plan/safe-plan/run/latest',
      'plan-relay://plan/not-a-plan/plan.md',
      'plan-relay://plan/does-not-exist/plan.md',
      'plan-relay://idea/does-not-exist',
      'plan-relay://plan/safe-plan/unknown',
    ];
    for (const uri of missingUris) {
      await expect(conn.client.readResource({ uri })).rejects.toThrow(/not found/i);
    }
  });

  it('emits notifications/resources/list_changed when plans, tasks, ideas, or run logs change', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'live-plan');
    const secondWorkspace = join(tempRoot, 'workspace-resources-two');
    await createSamplePlan(secondWorkspace, 'second-plan');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    let listChangedCount = 0;
    conn.client.setNotificationHandler(ResourceListChangedNotificationSchema, () => {
      listChangedCount += 1;
    });

    await conn.client.listResources();
    expect(listChangedCount).toBe(0);

    // Unchanged status poll must not spam list_changed.
    await conn.client.callTool({ name: 'pr_status', arguments: { workspaceDir, locale: 'en' } });
    expect(listChangedCount).toBe(0);

    // Creating an idea triggers list_changed.
    await conn.client.callTool({
      name: 'pr_create_idea',
      arguments: { title: 'New resource idea', slug: 'new-resource-idea', workspaceDir, locale: 'en' },
    });
    expect(listChangedCount).toBe(1);

    // Adding a task file on disk + status refresh triggers list_changed.
    await writeFile(
      join(planDir, 'phase-0-setup', 'F0-03-extra.md'),
      ['Status: ready', 'Type: code', '', '# F0-03 - Extra', '', '## Done when', '- [ ] Done', ''].join('\n'),
      'utf8',
    );
    await conn.client.callTool({ name: 'pr_status', arguments: { workspaceDir, locale: 'en' } });
    expect(listChangedCount).toBe(2);

    // Switching workspace triggers list_changed.
    await conn.client.callTool({
      name: 'pr_set_workspace',
      arguments: { workspaceDir: secondWorkspace, locale: 'en' },
    });
    expect(listChangedCount).toBe(3);

    // Deleting a plan triggers list_changed.
    await conn.client.callTool({
      name: 'pr_delete_plan',
      arguments: { plan: join(secondWorkspace, 'agent_plans', 'second-plan'), workspaceDir: secondWorkspace, locale: 'en' },
    });
    expect(listChangedCount).toBe(4);
  });

  it('supports direct syncResourceList() notifications when disk changes occur outside tool calls', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'watched-plan');
    const instance = createPlanRelayServer({
      conversationService: {},
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' });
    await Promise.all([instance.server.connect(serverTransport), client.connect(clientTransport)]);
    cleanupFns.push(async () => {
      await Promise.all([client.close(), instance.server.close()]);
    });

    let listChangedCount = 0;
    client.setNotificationHandler(ResourceListChangedNotificationSchema, () => {
      listChangedCount += 1;
    });

    await client.listResources();
    expect(await instance.syncResourceList()).toBe(false);
    expect(listChangedCount).toBe(0);

    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(join(planDir, 'notes', 'run-2026-12-03.md'), '# Run 1\n', 'utf8');
    expect(await instance.syncResourceList()).toBe(true);
    expect(listChangedCount).toBe(1);
    expect(await instance.syncResourceList()).toBe(false);
    expect(listChangedCount).toBe(1);
  });

  it('annotates task and pinned conductor conversations via pr_annotate_conversation without failing when bridge env is absent', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'alpha-plan');

    // Graceful degradation when ConversationService env or conversationId is missing.
    const offlineConn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      env: {},
      conversationService: {},
    });
    cleanupFns.push(offlineConn.close);

    const listedOffline = await offlineConn.client.listTools();
    const annotateTool = listedOffline.tools.find((t) => t.name === 'pr_annotate_conversation');
    expect(annotateTool).toBeDefined();
    expect((annotateTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toBeUndefined();

    const missingConvId = await offlineConn.client.callTool({
      name: 'pr_annotate_conversation',
      arguments: { plan: 'alpha-plan', taskId: 'F0-02', workspaceDir },
    });
    expect(missingConvId.isError).toBeFalsy();
    expect(missingConvId.structuredContent).toMatchObject({
      updated: false,
      reason: 'missing_conversation_id',
      plan: 'alpha-plan',
      taskId: 'F0-02',
    });

    const missingEnv = await offlineConn.client.callTool({
      name: 'pr_annotate_conversation',
      arguments: { plan: 'alpha-plan', taskId: 'F0-02', conversationId: 'conv-1', workspaceDir },
    });
    expect(missingEnv.isError).toBeFalsy();
    expect(missingEnv.structuredContent).toMatchObject({
      updated: false,
      reason: 'missing_env',
      conversationId: 'conv-1',
    });

    const updates: Array<{ conversationId: string; annotations: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (url.endsWith('/UpdateConversation')) {
        updates.push({
          conversationId: String(body.conversationId),
          annotations: (body.annotations ?? {}) as Record<string, unknown>,
        });
        return new Response(
          JSON.stringify({
            conversation: {
              id: body.conversationId,
              annotations: body.annotations,
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ conversations: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      env: { ANTIGRAVITY_CONVERSATION_ID: 'env-conv-fallback' },
      conversationService: {
        address: '127.0.0.1:52961',
        token: 'csrf-ann',
        fetchImpl: mockFetch,
      },
    });
    cleanupFns.push(conn.close);

    // Annotate claimed task by bare plan name and explicit conversationId.
    const taskRes = await conn.client.callTool({
      name: 'pr_annotate_conversation',
      arguments: {
        plan: 'alpha-plan',
        taskId: 'F0-02',
        conversationId: 'conv-f0-02',
        workspaceDir,
      },
    });
    expect(taskRes.isError).toBeFalsy();
    expect(taskRes.structuredContent).toEqual({
      updated: true,
      conversationId: 'conv-f0-02',
      plan: 'alpha-plan',
      taskId: 'F0-02',
      title: 'F0-02 — Next (alpha-plan)',
      tags: ['plan-relay', 'alpha-plan', 'F0-02'],
      conversationGroupId: 'plan-relay:alpha-plan',
    });

    // Annotate /plan-relay:run conductor using fallback env conversationId and default pinned: true.
    const runRes = await conn.client.callTool({
      name: 'pr_annotate_conversation',
      arguments: {
        plan: planDir,
        workspaceDir,
      },
    });
    expect(runRes.isError).toBeFalsy();
    expect(runRes.structuredContent).toEqual({
      updated: true,
      conversationId: 'env-conv-fallback',
      plan: 'alpha-plan',
      title: 'Run alpha-plan',
      tags: ['plan-relay', 'alpha-plan', 'run'],
      conversationGroupId: 'plan-relay:alpha-plan',
      pinned: true,
    });

    expect(updates).toEqual([
      {
        conversationId: 'conv-f0-02',
        annotations: {
          title: 'F0-02 — Next (alpha-plan)',
          tags: ['plan-relay', 'alpha-plan', 'F0-02'],
          conversationGroupId: 'plan-relay:alpha-plan',
        },
      },
      {
        conversationId: 'env-conv-fallback',
        annotations: {
          title: 'Run alpha-plan',
          tags: ['plan-relay', 'alpha-plan', 'run'],
          conversationGroupId: 'plan-relay:alpha-plan',
          pinned: true,
        },
      },
    ]);

    // Refuses paths outside agent_plans/ and nonexistent tasks.
    const outsideRes = await conn.client.callTool({
      name: 'pr_annotate_conversation',
      arguments: { plan: '../outside', conversationId: 'conv-1', workspaceDir },
    });
    expect(outsideRes.isError).toBe(true);

    const unknownTaskRes = await conn.client.callTool({
      name: 'pr_annotate_conversation',
      arguments: { plan: 'alpha-plan', taskId: 'F9-99', conversationId: 'conv-1', workspaceDir },
    });
    expect(unknownTaskRes.isError).toBe(true);
  });

  it('archives conversations only on explicit app-only calls (pr_archive_conversation and pr_archive_completed_conversations)', async () => {
    const alphaDir = await createSamplePlan(workspaceDir, 'alpha-plan');
    await writeFile(
      join(alphaDir, 'phase-0-setup', 'F0-02-next.md'),
      ['Status: in-progress', 'Type: code', 'Blocked by: F0-01', '', '# F0-02 - Next', '', '## Done when', '- [ ] Pending', ''].join('\n'),
      'utf8',
    );
    await createSamplePlan(workspaceDir, 'beta-plan');

    const archivedSet = new Set<string>();
    const updateCalls: Array<{ conversationId: string; annotations: Record<string, unknown> }> = [];
    const conversations = [
      {
        id: 'conv-alpha-done',
        metadata: { tags: ['plan-relay', 'alpha-plan', 'F0-01'] },
        annotations: { title: 'F0-01 — Init (alpha-plan)' },
        state: { runState: 'RUN_STATE_IDLE', summary: 'Init complete', updateTime: '2026-12-03T01:00:00Z' },
      },
      {
        id: 'conv-alpha-running',
        metadata: { tags: ['plan-relay', 'alpha-plan', 'F0-02'] },
        state: { runState: 'RUN_STATE_RUNNING', summary: 'Working on F0-02', updateTime: '2026-12-03T02:00:00Z' },
      },
      {
        id: 'conv-alpha-run',
        metadata: { tags: ['plan-relay', 'alpha-plan', 'run'] },
        annotations: { pinned: true },
        state: { runState: 'RUN_STATE_IDLE', summary: 'Conductor idle', updateTime: '2026-12-03T02:05:00Z' },
      },
      {
        id: 'conv-beta-done',
        metadata: { tags: ['plan-relay', 'beta-plan', 'F0-01'] },
        state: { runState: 'RUN_STATE_IDLE', summary: 'Beta init done', updateTime: '2026-12-03T01:10:00Z' },
      },
      {
        id: 'conv-cancelling',
        metadata: { tags: ['plan-relay', 'beta-plan', 'F0-02'] },
        state: { runState: 'RUN_STATE_CANCELLING', summary: 'Cancelling turn', updateTime: '2026-12-03T02:10:00Z' },
      },
    ];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (url.endsWith('/ListConversations')) {
        return new Response(
          JSON.stringify({
            conversations: conversations.filter((c) => !archivedSet.has(c.id)),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/UpdateConversation')) {
        const cid = String(body.conversationId);
        const annotations = (body.annotations ?? {}) as Record<string, unknown>;
        updateCalls.push({ conversationId: cid, annotations });
        if (annotations.archived === true) archivedSet.add(cid);
        return new Response(
          JSON.stringify({
            conversation: { id: cid, annotations, state: { runState: 'RUN_STATE_IDLE' } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      conversationService: {
        address: '127.0.0.1:52961',
        token: 'csrf-arch',
        fetchImpl: mockFetch,
      },
    });
    cleanupFns.push(conn.close);

    const listed = await conn.client.listTools();
    const archOneTool = listed.tools.find((t) => t.name === 'pr_archive_conversation');
    const archDoneTool = listed.tools.find((t) => t.name === 'pr_archive_completed_conversations');
    expect((archOneTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);
    expect((archDoneTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);

    // Snapshot reads must never archive anything automatically (D05), and must expose RUN_STATE_CANCELLING and recent.
    const initialSnap = (await conn.client.callTool({ name: 'open_plan_relay', arguments: { workspaceDir, locale: 'en' } }))
      .structuredContent as SnapshotStructuredContent;
    expect(updateCalls).toHaveLength(0);
    expect(initialSnap.conversationService?.active.map((s) => `${s.id}:${s.runState}`)).toEqual([
      'conv-alpha-running:RUN_STATE_RUNNING',
      'conv-cancelling:RUN_STATE_CANCELLING',
    ]);
    expect(initialSnap.conversationService?.recent?.map((s) => s.id)).toEqual(['conv-alpha-done', 'conv-alpha-run', 'conv-beta-done']);

    // Explicit archive completed scoped to alpha-plan archives only conv-alpha-done.
    const batchAlpha = await conn.client.callTool({
      name: 'pr_archive_completed_conversations',
      arguments: { plan: 'alpha-plan', workspaceDir, locale: 'en' },
    });
    expect(batchAlpha.isError).toBeFalsy();
    const batchAlphaSnap = batchAlpha.structuredContent as SnapshotStructuredContent & { archivedIds?: string[] };
    expect(batchAlphaSnap.archivedIds).toEqual(['conv-alpha-done']);
    expect(batchAlphaSnap.conversationService?.recent?.map((s) => s.id)).toEqual(['conv-alpha-run', 'conv-beta-done']);

    // Explicit single archive archives conv-alpha-run.
    const singleArchive = await conn.client.callTool({
      name: 'pr_archive_conversation',
      arguments: { conversationId: 'conv-alpha-run', workspaceDir, locale: 'en' },
    });
    expect(singleArchive.isError).toBeFalsy();
    const singleSnap = singleArchive.structuredContent as SnapshotStructuredContent & { archivedConversationId?: string };
    expect(singleSnap.archivedConversationId).toBe('conv-alpha-run');
    expect(singleSnap.conversationService?.recent?.map((s) => s.id)).toEqual(['conv-beta-done']);

    expect(updateCalls).toEqual([
      { conversationId: 'conv-alpha-done', annotations: { archived: true } },
      { conversationId: 'conv-alpha-run', annotations: { archived: true } },
    ]);
  });

  it('tracks agent_plans/ revision reactively, returns unchanged: true on pr_status ifRevision match, and handles bridge IPC refresh', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'reactive-plan');
    const bridgeDir = join(tempRoot, 'bridge-runtime');
    const instance = createPlanRelayServer({
      conversationService: {},
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      bridgeDir,
      watchDebounceMs: 40,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' });
    await Promise.all([instance.server.connect(serverTransport), client.connect(clientTransport)]);
    cleanupFns.push(async () => {
      await Promise.all([client.close(), instance.server.close()]);
    });

    const initial = await client.callTool({
      name: 'pr_status',
      arguments: { workspaceDir, locale: 'en' },
    });
    const initialSnap = initial.structuredContent as SnapshotStructuredContent & { revision?: number };
    expect(typeof initialSnap.revision).toBe('number');
    const rev1 = initialSnap.revision!;

    // Matching ifRevision returns lightweight unchanged response without full snapshot.
    const unchanged = await client.callTool({
      name: 'pr_status',
      arguments: { workspaceDir, locale: 'en', ifRevision: rev1 },
    });
    expect(unchanged.structuredContent).toEqual({
      revision: rev1,
      unchanged: true,
    });

    const pollSame = await client.callTool({
      name: 'pr_poll_revision',
      arguments: { workspaceDir, ifRevision: rev1 },
    });
    expect(pollSame.structuredContent).toEqual({
      revision: rev1,
      unchanged: true,
      changed: false,
    });

    // Mutate a task file on disk and wait for debounced fs.watch bump.
    await writeFile(
      join(planDir, 'phase-0-setup', 'F0-02-next.md'),
      ['Status: done', 'Type: code', 'Blocked by: F0-01', '', '# F0-02 - Next', '', '## Done when', '- [x] Done', ''].join('\n'),
      'utf8',
    );
    const startWait = Date.now();
    let rev2 = rev1;
    while (Date.now() - startWait < 2000) {
      const poll = await client.callTool({
        name: 'pr_poll_revision',
        arguments: { workspaceDir, ifRevision: rev1 },
      });
      const sc = poll.structuredContent as { revision: number; changed: boolean };
      if (sc.changed) {
        rev2 = sc.revision;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(rev2).toBeGreaterThan(rev1);

    // Calling pr_status with stale ifRevision returns the full updated snapshot.
    const updated = await client.callTool({
      name: 'pr_status',
      arguments: { workspaceDir, locale: 'en', ifRevision: rev1 },
    });
    const updatedSnap = updated.structuredContent as SnapshotStructuredContent & { revision?: number };
    expect(updatedSnap.revision).toBe(rev2);
    expect(updatedSnap.plans[0]?.done).toBe(2);

    // IPC refresh signal on the bridge bumps revision immediately.
    expect(instance.bridge?.applyMessage({ type: 'refresh', workspace: workspaceDir })).toBe(true);
    const afterIpc = await client.callTool({
      name: 'pr_poll_revision',
      arguments: { workspaceDir, ifRevision: rev2 },
    });
    expect(afterIpc.structuredContent).toEqual({
      revision: rev2 + 1,
      unchanged: false,
      changed: true,
    });

    // Closing the server shuts down the watcher cleanly.
    await Promise.all([client.close(), instance.server.close()]);
    expect(instance.watcher.watching).toEqual([]);
  });

  it('resolves workspace-relative files in pr_resolve_file while refusing traversal outside workspace', async () => {
    await createSamplePlan(workspaceDir, 'ws-file-plan');
    const srcFile = join(workspaceDir, 'src', 'app.ts');
    await mkdir(dirname(srcFile), { recursive: true });
    await writeFile(srcFile, 'export const ok = true;\n', 'utf8');

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const validWorkspaceFile = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { workspaceDir, file: 'src/app.ts' },
    });
    expect(validWorkspaceFile.isError).toBeFalsy();
    expect(validWorkspaceFile.structuredContent).toEqual({
      uri: pathToFileURL(resolve(srcFile)).href,
    });

    const escapeWorkspace = await conn.client.callTool({
      name: 'pr_resolve_file',
      arguments: { workspaceDir, file: '../secret.txt' },
    });
    expect(escapeWorkspace.isError).toBe(true);
    expect(escapeWorkspace.structuredContent).toEqual({ uri: null });
  });

  it('exposes app-only pr_run_review and pr_review_autopilot_decision tools for journals and missing journals', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'review-plan');
    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      gitExec: async (args) => {
        const cmd = args.join(' ');
        if (cmd === 'rev-parse --is-inside-work-tree') return { stdout: 'true\n', stderr: '' };
        if (cmd === 'rev-parse --abbrev-ref HEAD') return { stdout: 'feat/review\n', stderr: '' };
        if (cmd === 'status --porcelain=v1') return { stdout: 'UU src/server.ts\n', stderr: '' };
        if (cmd === 'rev-parse --abbrev-ref --symbolic-full-name @{u}') return { stdout: 'origin/main\n', stderr: '' };
        if (cmd === 'rev-list --count @{u}..HEAD') return { stdout: '1\n', stderr: '' };
        if (cmd.startsWith('rev-list --oneline')) return { stdout: '1234abc Add review tool\n', stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });
    cleanupFns.push(conn.close);

    const tools = await conn.client.listTools();
    const reviewTool = tools.tools.find((t) => t.name === 'pr_run_review');
    const markTool = tools.tools.find((t) => t.name === 'pr_review_autopilot_decision');
    expect((reviewTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);
    expect((markTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);

    // Plan without journal yet returns empty decisions/conflicts cleanly while surfacing git ahead info.
    const noJournal = await conn.client.callTool({
      name: 'pr_run_review',
      arguments: { plan: 'review-plan', workspaceDir, locale: 'en' },
    });
    expect(noJournal.isError).toBeFalsy();
    const emptyContent = noJournal.structuredContent as {
      hasJournal: boolean;
      autopilotDecisions: unknown[];
      shareConflicts: unknown[];
      unpushedCommits: { aheadCount: number; unmergedFiles: string[] };
    };
    expect(emptyContent.hasJournal).toBe(false);
    expect(emptyContent.autopilotDecisions).toEqual([]);
    expect(emptyContent.shareConflicts).toEqual([]);
    expect(emptyContent.unpushedCommits.aheadCount).toBe(1);
    expect(emptyContent.unpushedCommits.unmergedFiles).toEqual(['src/server.ts']);

    // Add a journal with [autopilot] decisions, a share conflict, and pending push commits.
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-03.md'),
      [
        '# Autopilot — review-plan — 2026-12-03',
        '',
        '## Preflight',
        '- Parallelism: 2 · Workspace: share · Decisions: decide',
        '',
        '## Tasks',
        '### 10:00 F0-01 - COMPLETED',
        '- Tier: mid (flash)',
        '- Decisions [autopilot]: Keep parser pure — avoids Node deps',
        '- Commits: 1234abc',
        '',
        '### 10:15 F0-02 - BLOCKED',
        '- Tier: senior (pro)',
        '- Waiting on owner: integrate branch:wf-f0-02',
        '- Surprises: merge conflict in src/server.ts (pending: wf-f0-02)',
        '',
        '## Closing',
        '- Progress: 1 of 2 (50 %)',
        '**Commits waiting push**',
        '- 1234abc (F0-01)',
        '',
      ].join('\n'),
      'utf8',
    );

    const loaded = await conn.client.callTool({
      name: 'pr_run_review',
      arguments: { plan: planDir, workspaceDir, locale: 'en' },
    });
    expect(loaded.isError).toBeFalsy();
    const reviewData = loaded.structuredContent as {
      hasJournal: boolean;
      journalFile: string;
      autopilotDecisions: Array<{ id: string; reviewStatus: string; reviewNote: string | null }>;
      shareConflicts: Array<{ taskId: string; branch: string | null; files: string[] }>;
      unpushedCommits: { aheadCount: number; journalCommits: Array<{ hash: string }> };
    };
    expect(reviewData.hasJournal).toBe(true);
    expect(reviewData.journalFile).toBe('notes/run-2026-12-03.md');
    expect(reviewData.autopilotDecisions).toHaveLength(1);
    expect(reviewData.autopilotDecisions[0]?.id).toBe('F0-01#1');
    expect(reviewData.autopilotDecisions[0]?.reviewStatus).toBe('pending');
    expect(reviewData.shareConflicts[0]).toMatchObject({
      taskId: 'F0-02',
      branch: 'wf-f0-02',
      files: ['src/server.ts'],
    });
    expect(reviewData.unpushedCommits.journalCommits.map((c) => c.hash)).toEqual(['1234abc']);

    // Mark decision as approved and then needs-review with a note.
    const approved = await conn.client.callTool({
      name: 'pr_review_autopilot_decision',
      arguments: { plan: 'review-plan', decisionId: 'F0-01#1', status: 'approved', workspaceDir, locale: 'en' },
    });
    expect(approved.isError).toBeFalsy();
    expect((approved.structuredContent as { updatedDecision: { reviewStatus: string } }).updatedDecision.reviewStatus).toBe('approved');

    const flagged = await conn.client.callTool({
      name: 'pr_review_autopilot_decision',
      arguments: {
        plan: 'review-plan',
        decisionId: 'F0-01#1',
        status: 'needs-review',
        note: 'recheck error path',
        workspaceDir,
        locale: 'en',
      },
    });
    expect(flagged.isError).toBeFalsy();
    expect((flagged.structuredContent as { updatedDecision: { reviewStatus: string; reviewNote: string } }).updatedDecision).toMatchObject({
      reviewStatus: 'needs-review',
      reviewNote: 'recheck error path',
    });

    const missingDecision = await conn.client.callTool({
      name: 'pr_review_autopilot_decision',
      arguments: { plan: 'review-plan', decisionId: 'F9-99#1', status: 'approved', workspaceDir },
    });
    expect(missingDecision.isError).toBe(true);
  });

  it('serves inline ui:// resources and registers show_plan_graph + show_run_summary without aux_pane entrypoints', async () => {
    const planDir = await createCascadePlan(workspaceDir, 'inline-plan', 'en');
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-03.md'),
      [
        '# Autopilot — inline-plan — 2026-12-03',
        '',
        '## Preflight',
        '- Parallelism: 2 · Workspace: inherit · Decisions: decide',
        '- Starting progress: 1 of 5 (20 %)',
        '',
        '## Tasks',
        '### 10:00 F1-01 - COMPLETED',
        '- Tier: junior (flash_lite)',
        '- Duration: 4 min',
        '- Decisions [autopilot]: Use SVG graph — lightweight inline card',
        '',
        '## Closing',
        '- Progress: 1 of 5 (20 %) → 2 of 5 (40 %)',
      ].join('\n'),
      'utf8',
    );

    const graphHtmlPath = join(tempRoot, 'graph.html');
    const runSummaryHtmlPath = join(tempRoot, 'run-summary.html');
    await writeFile(graphHtmlPath, '<!DOCTYPE html><html><body>Graph App</body></html>', 'utf8');
    await writeFile(runSummaryHtmlPath, '<!DOCTYPE html><html><body>Run Summary App</body></html>', 'utf8');

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      graphHtmlPath,
      runSummaryHtmlPath,
      defaultWorkspace: workspaceDir,
      gitExec: async () => ({ stdout: 'false\n', stderr: '' }),
    });
    cleanupFns.push(conn.close);

    const listedResources = await conn.client.listResources();
    const resourceUris = listedResources.resources.map((r) => r.uri);
    expect(resourceUris).toContain('ui://plan-relay/graph.html');
    expect(resourceUris).toContain('ui://plan-relay/run-summary.html');

    const graphRes = await conn.client.readResource({ uri: 'ui://plan-relay/graph.html' });
    expect(graphRes.contents[0]).toMatchObject({
      uri: 'ui://plan-relay/graph.html',
      mimeType: 'text/html;profile=mcp-app',
      text: expect.stringContaining('Graph App') as string,
    });

    const summaryRes = await conn.client.readResource({ uri: 'ui://plan-relay/run-summary.html' });
    expect(summaryRes.contents[0]).toMatchObject({
      uri: 'ui://plan-relay/run-summary.html',
      mimeType: 'text/html;profile=mcp-app',
      text: expect.stringContaining('Run Summary App') as string,
    });

    const listedTools = await conn.client.listTools();
    const graphTool = listedTools.tools.find((t) => t.name === 'show_plan_graph');
    const summaryTool = listedTools.tools.find((t) => t.name === 'show_run_summary');
    expect(graphTool).toBeDefined();
    expect(summaryTool).toBeDefined();
    expect(graphTool?._meta).toEqual({ ui: { resourceUri: 'ui://plan-relay/graph.html' } });
    expect(summaryTool?._meta).toEqual({ ui: { resourceUri: 'ui://plan-relay/run-summary.html' } });

    // Calling without plan auto-selects the single workspace plan.
    const graphResult = await conn.client.callTool({
      name: 'show_plan_graph',
      arguments: { workspaceDir },
    });
    expect(graphResult.isError).toBeFalsy();
    expect(graphResult.structuredContent).toMatchObject({
      kind: 'plan-graph',
      planName: 'inline-plan',
      criticalPath: ['F1-01', 'F1-02', 'F2-01', 'F2-02'],
    });

    const summaryResult = await conn.client.callTool({
      name: 'show_run_summary',
      arguments: { plan: 'inline-plan', workspaceDir },
    });
    expect(summaryResult.isError).toBeFalsy();
    expect(summaryResult.structuredContent).toMatchObject({
      kind: 'run-summary',
      planName: 'inline-plan',
      hasJournal: true,
      progressBefore: { done: 1, total: 5, pct: 20 },
      progressAfter: { done: 2, total: 5, pct: 40 },
      deltaDone: 1,
      decisionCounts: { total: 1, pending: 1, approved: 0, needsReview: 0 },
    });

    // Traversal attempts are refused.
    const badGraph = await conn.client.callTool({
      name: 'show_plan_graph',
      arguments: { plan: '../outside', workspaceDir },
    });
    expect(badGraph.isError).toBe(true);

    const badSummary = await conn.client.callTool({
      name: 'show_run_summary',
      arguments: { plan: '../outside', workspaceDir },
    });
    expect(badSummary.isError).toBe(true);
  });

  it('reads Plan Relay sidecars safely in read-only mode via snapshot and app-only pr_sidecars_status', async () => {
    await createSamplePlan(workspaceDir, 'demo-plan');
    const configDir = join(tempRoot, 'gemini-config');
    const sidecarsDir = join(configDir, 'sidecars');
    await mkdir(join(sidecarsDir, 'plan-relay-digest'), { recursive: true });
    await mkdir(join(sidecarsDir, 'other-sidecar'), { recursive: true });

    await writeFile(
      join(sidecarsDir, 'plan-relay-digest', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        args: ['CRON_TZ=America/New_York 0 9 * * *', 'agentapi', 'new-conversation', '--', 'Check agent_plans/demo-plan status.'],
        restart_policy: 'always',
        display_name: 'Plan Relay: Daily Digest',
        description: 'Daily plan digest',
        agent_permissions: {
          workspace_uris: [`file://${workspaceDir}`],
          access_grants: ['command(sh agent_plans/demo-plan/status.sh --json)'],
        },
      }),
      'utf8',
    );
    await writeFile(
      join(sidecarsDir, 'other-sidecar', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        args: ['CRON_TZ=UTC 0 8 * * *', 'agentapi', 'new-conversation', '--', 'Summarize inbox.'],
        restart_policy: 'always',
        display_name: 'Inbox Check',
      }),
      'utf8',
    );
    const userConfigRaw = JSON.stringify({
      sidecars: {
        'plan-relay-digest': { enabled: true },
      },
    });
    await writeFile(join(configDir, 'user_config.json'), userConfigRaw, 'utf8');

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      configDir,
    });
    cleanupFns.push(conn.close);

    const tools = await conn.client.listTools();
    const sidecarsTool = tools.tools.find((t) => t.name === 'pr_sidecars_status');
    expect((sidecarsTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility).toEqual(['app']);

    const openRes = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir, locale: 'en' },
    });
    expect(openRes.isError).toBeFalsy();
    const openSnap = openRes.structuredContent as {
      automations?: {
        dashboardUri: string;
        available: boolean;
        items: Array<{ id: string; displayName: string; preset: string; cron?: string; timezone?: string; state: string }>;
      };
    };
    expect(openSnap.automations).toMatchObject({
      dashboardUri: 'sidecar://dashboard',
      available: true,
    });
    expect(openSnap.automations?.items).toHaveLength(1);
    expect(openSnap.automations?.items[0]).toMatchObject({
      id: 'plan-relay-digest',
      displayName: 'Plan Relay: Daily Digest',
      preset: 'digest',
      cron: '0 9 * * *',
      timezone: 'America/New_York',
      state: 'enabled',
      grantCount: 1,
    });

    const sidecarsRes = await conn.client.callTool({
      name: 'pr_sidecars_status',
      arguments: {},
    });
    expect(sidecarsRes.isError).toBeFalsy();
    expect(sidecarsRes.structuredContent).toMatchObject({
      dashboardUri: 'sidecar://dashboard',
      available: true,
      userConfigFound: true,
    });
    expect(await readFile(join(configDir, 'user_config.json'), 'utf8')).toBe(userConfigRaw);

    // Missing sidecars directory is tolerated without error.
    const missingConn = await connectTestClient({
      dataDir: join(tempRoot, 'data-missing'),
      htmlPath,
      defaultWorkspace: workspaceDir,
      configDir: join(tempRoot, 'missing-gemini-config'),
    });
    cleanupFns.push(missingConn.close);
    const missingRes = await missingConn.client.callTool({ name: 'pr_sidecars_status', arguments: {} });
    expect(missingRes.isError).toBeFalsy();
    expect(missingRes.structuredContent).toMatchObject({
      dashboardUri: 'sidecar://dashboard',
      available: false,
      userConfigFound: false,
      items: [],
    });
  });

  it('detects snapshot and idea language dynamically from focusPlan, workspace plans, and locale env when locale is omitted', async () => {
    const mixedWs = join(tempRoot, 'mixed-lang-ws');
    await createCascadePlan(mixedWs, 'pt-plan', 'pt-BR');
    await createCascadePlan(mixedWs, 'en-plan', 'en');

    const ptOnlyWs = join(tempRoot, 'pt-only-ws');
    await createCascadePlan(ptOnlyWs, 'br-plan', 'pt-BR');

    const emptyWs = join(tempRoot, 'empty-lang-ws');
    await mkdir(emptyWs, { recursive: true });

    const conn = await connectTestClient({
      dataDir,
      htmlPath,
      defaultWorkspace: ptOnlyWs,
      env: { LC_ALL: 'C.UTF-8', LANG: 'en_US.UTF-8' },
    });
    cleanupFns.push(conn.close);

    // 1. Single pt-BR plan overrides English OS LANG when locale is omitted.
    const ptAuto = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir: ptOnlyWs },
    });
    expect((ptAuto.structuredContent as SnapshotStructuredContent).language).toBe('pt-BR');

    // 2. Explicit locale overrides workspace plan language.
    const ptForcedEn = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir: ptOnlyWs, locale: 'en' },
    });
    expect((ptForcedEn.structuredContent as SnapshotStructuredContent).language).toBe('en');

    // 3. pr_create_idea without locale inherits workspace plan language (pt-BR).
    const createdIdea = await conn.client.callTool({
      name: 'pr_create_idea',
      arguments: { title: 'Ideia herdada', slug: 'ideia-herdada', workspaceDir: ptOnlyWs },
    });
    expect(createdIdea.isError).toBeFalsy();
    const ideaText = await readFile(join(ptOnlyWs, 'agent_plans', '_ideas', 'ideia-herdada.md'), 'utf8');
    expect(ideaText).toContain('## Decisões');
    expect(ideaText).toContain('## Perguntas em aberto');

    // 4. focusPlan selects that specific plan language in a mixed-language workspace.
    const focusEn = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir: mixedWs, focusPlan: 'en-plan' },
    });
    expect((focusEn.structuredContent as SnapshotStructuredContent).language).toBe('en');

    const focusPt = await conn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir: mixedWs, focusPlan: 'pt-plan' },
    });
    expect((focusPt.structuredContent as SnapshotStructuredContent).language).toBe('pt-BR');

    // 5. Empty workspace ignores C.UTF-8 in LC_ALL and falls back to LANG (pt_BR.UTF-8 -> pt-BR).
    const ptEnvConn = await connectTestClient({
      dataDir: join(tempRoot, 'data-pt-env'),
      htmlPath,
      defaultWorkspace: emptyWs,
      env: { LC_ALL: 'C.UTF-8', LANG: 'pt_BR.UTF-8' },
    });
    cleanupFns.push(ptEnvConn.close);
    const envRes = await ptEnvConn.client.callTool({
      name: 'open_plan_relay',
      arguments: { workspaceDir: emptyWs },
    });
    expect((envRes.structuredContent as SnapshotStructuredContent).language).toBe('pt-BR');
  });
});
