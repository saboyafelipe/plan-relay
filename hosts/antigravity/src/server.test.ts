import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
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
  conversationService?: {
    available: boolean;
    reason?: string;
    hasAddress: boolean;
    hasToken: boolean;
    hasProjectId: boolean;
    active: Array<{ id: string; plan: string; taskId?: string; kind: string; runState: string }>;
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
});
