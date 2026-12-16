import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  connectWith,
  createCascadePlan,
  createSampleIdea,
  createSamplePlan,
  describeGenericServer,
  exists,
  readPlanTaskFiles,
  type GiveUpPreviewContent,
  type RefusalStructuredContent,
  type ReopenPreviewContent,
  type SnapshotStructuredContent,
} from './generic-server.suite.ts';
import { createMcpAppServer, isInside, readWorkspaceStore, saveActiveWorkspace } from './index.ts';
import { Client, InMemoryTransport } from './testing.ts';

describeGenericServer('mcp-app (no extension)', (options) => createMcpAppServer(options));

const connectTestClient = connectWith((options) => createMcpAppServer(options));

describe('mcp-app server without an extension', () => {
  it('adds no host keys to the snapshot and no host entries to the screen tools', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-mcp-bare-'));
    try {
      const workspaceDir = join(tempRoot, 'workspace');
      await createSamplePlan(workspaceDir, 'bare-plan');
      const conn = await connectTestClient({ dataDir: join(tempRoot, 'data'), defaultWorkspace: workspaceDir });
      try {
        const listed = await conn.client.listTools();
        const open = listed.tools.find((t) => t.name === 'open_plan_relay');
        expect(open?._meta).toEqual({ ui: { resourceUri: 'ui://plan-relay/panel.html' } });
        const res = await conn.client.callTool({ name: 'open_plan_relay', arguments: { workspaceDir, locale: 'en' } });
        expect(Object.keys(res.structuredContent ?? {}).sort()).toEqual(
          [
            'environment',
            'ideas',
            'language',
            'ownerInboxes',
            'plans',
            'recentWorkspaces',
            'revision',
            'updated',
            'workspaceFolders',
          ].sort(),
        );
        const text = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
        expect(text).not.toContain('ConversationService');
      } finally {
        await conn.close();
      }
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});

describe('mcp-app server helpers', () => {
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

describe('mcp-app server tools', () => {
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

  it('tracks agent_plans/ revision reactively, returns unchanged: true on pr_status ifRevision match, and stops the watcher on close', async () => {
    const planDir = await createSamplePlan(workspaceDir, 'reactive-plan');
    const instance = createMcpAppServer({
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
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
});
