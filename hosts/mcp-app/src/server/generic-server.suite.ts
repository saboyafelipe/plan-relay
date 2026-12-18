// The contract every host built on this server keeps: the snapshot of open_plan_relay and pr_status, the ui:// screens
// and the plan-relay:// resources. The shared server runs it bare; a host runs it on the server its extension composes.
import { access, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { createMcpAppServer, McpAppServerOptions } from './index.ts';
import { Client, InMemoryTransport, ResourceListChangedNotificationSchema } from './testing.ts';

/** Builds the server under test from the shared options; a host adds its own. */
export type ServerFactory = (
  options: McpAppServerOptions,
) => Pick<ReturnType<typeof createMcpAppServer>, 'server' | 'syncResourceList' | 'watcher'>;

export interface ToolStructuredPlan {
  name: string;
  done: number;
  total: number;
  pct: number;
  error?: string;
  tasks?: Array<{ id: string; group: string; status: string }>;
  phases?: Array<{ dir: string; abandoned?: boolean }>;
}

export interface SnapshotStructuredContent {
  plans: ToolStructuredPlan[];
  ideas: { items: Array<{ id: string; title: string; status: string }> };
  language: string;
  workspaceFolders: string[];
  recentWorkspaces: string[];
  focusPlan?: string;
  focusTaskId?: string;
  tab?: 'plans' | 'history' | 'ideas';
}

export interface GiveUpPreviewContent {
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

export interface ReopenPreviewContent {
  plan: string;
  planName: string;
  root: string;
  tasks: Array<{ id: string; title: string; status: string; phase: string; file: string }>;
  phases: Record<string, string>;
}

export interface RefusalStructuredContent {
  refusal?: { key: string; args: string[] };
  error?: string;
}

export async function createSamplePlan(workspaceDir: string, planName = 'demo-plan'): Promise<string> {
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

export async function createSampleIdea(workspaceDir: string, slug = 'cool-idea'): Promise<string> {
  const ideasDir = join(workspaceDir, 'agent_plans', '_ideas');
  await mkdir(ideasDir, { recursive: true });
  const ideaPath = join(ideasDir, `${slug}.md`);
  await writeFile(ideaPath, ['Status: raw', '', '# Cool idea', '', 'Notes.', ''].join('\n'), 'utf8');
  return ideaPath;
}

export async function createCascadePlan(workspaceDir: string, planName = 'cascade-plan', language: 'en' | 'pt-BR' = 'en'): Promise<string> {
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

export async function readPlanTaskFiles(planDir: string): Promise<Record<string, string>> {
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

export async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

/** Connects an in-memory client to a server the factory builds. */
export function connectWith(factory: ServerFactory) {
  return async (options: McpAppServerOptions) => {
    const { server } = factory(options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return {
      client,
      close: async () => {
        await Promise.all([client.close(), server.close()]);
      },
    };
  };
}

export function describeGenericServer(label: string, factory: ServerFactory): void {
  describe(`${label}: shared MCP App server contract`, () => {
    const connectTestClient = connectWith(factory);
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

      const historyResult = await conn.client.callTool({
        name: 'open_plan_relay',
        arguments: { workspaceDir, tab: 'history' },
      });
      expect(historyResult.isError).toBeFalsy();
      const historyPayload = historyResult.structuredContent as SnapshotStructuredContent;
      expect(historyPayload.tab).toBe('history');

      const invalidTab = await conn.client.callTool({
        name: 'open_plan_relay',
        arguments: { workspaceDir, tab: 'now' },
      });
      expect(invalidTab.isError).toBe(true);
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

    it('lists and reads plan-relay:// MCP resources for plans, tasks, ideas, and latest run logs', async () => {
      const planDir = await createSamplePlan(workspaceDir, 'alpha plan');
      await writeFile(join(planDir, 'PLAN.md'), '# Alpha Plan\n\nOverview content.\n', 'utf8');
      await writeFile(join(planDir, 'MAP.md'), '# Map\n\n| ID | Title |\n', 'utf8');
      await writeFile(
        join(planDir, 'phase-0-setup', 'F0-02.1-subtask.md'),
        [
          'Status: ready',
          'Type: code',
          'Blocked by: F0-02',
          '',
          '# F0-02.1 - Subtask detail',
          '',
          '## Done when',
          '- [ ] Verified',
          '',
        ].join('\n'),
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
      const instance = factory({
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
}
