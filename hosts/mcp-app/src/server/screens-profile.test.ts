import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSamplePlan, exists } from './generic-server.suite.ts';
import { createMcpAppServer, type McpAppServerOptions } from './index.ts';
import { SCREEN_DATA_META_KEY } from './screen-result.ts';
import { Client, InMemoryTransport } from './testing.ts';

const UI_EXTENSION = 'io.modelcontextprotocol/ui';

const noGit = async (): Promise<never> => {
  throw new Error('not a git repo');
};

async function connect(options: McpAppServerOptions, announceUi: boolean) {
  const { server } = createMcpAppServer({ ...options, profile: 'screens' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'test-client', version: '0.1.0' },
    announceUi ? { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: ['text/html;profile=mcp-app'] } } } } : {},
  );
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

describe('screens profile', () => {
  let tempRoot: string;
  let workspaceDir: string;
  let dataDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-mcp-screens-'));
    workspaceDir = join(tempRoot, 'workspace');
    dataDir = join(tempRoot, 'data');
    await createSamplePlan(workspaceDir, 'screens-plan');
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('exposes only the screen tools and their screens to a client that announces the MCP Apps extension', async () => {
    const conn = await connect({ dataDir, defaultWorkspace: workspaceDir }, true);
    try {
      const { tools } = await conn.client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(['show_human_task', 'show_plan_graph', 'show_run_summary']);
      const { resources } = await conn.client.listResources();
      expect(resources.map((r) => r.uri).sort()).toEqual([
        'ui://plan-relay/graph.html',
        'ui://plan-relay/human-task.html',
        'ui://plan-relay/run-summary.html',
      ]);
      const { resourceTemplates } = await conn.client.listResourceTemplates();
      expect(resourceTemplates).toEqual([]);

      const res = await conn.client.callTool({ name: 'show_plan_graph', arguments: { workspaceDir, plan: 'screens-plan' } });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toBeDefined();
      // An explicit workspace is not remembered: the server keeps no state between calls.
      expect(await exists(dataDir)).toBe(false);
    } finally {
      await conn.close();
    }
  });

  it('sends the screen data in the result _meta and a brief for the model in structuredContent', async () => {
    const conn = await connect({ dataDir, defaultWorkspace: workspaceDir, gitExec: noGit }, true);
    try {
      const graph = await conn.client.callTool({ name: 'show_plan_graph', arguments: { workspaceDir, plan: 'screens-plan' } });
      expect(graph.isError).toBeFalsy();
      expect(graph.structuredContent).toMatchObject({ kind: 'plan-graph-brief', planName: 'screens-plan' });
      expect(graph._meta?.[SCREEN_DATA_META_KEY]).toMatchObject({ kind: 'plan-graph', planName: 'screens-plan' });

      const run = await conn.client.callTool({ name: 'show_run_summary', arguments: { workspaceDir, plan: 'screens-plan' } });
      expect(run.isError).toBeFalsy();
      expect(run.structuredContent).toMatchObject({ kind: 'run-summary-brief', planName: 'screens-plan' });
      expect(run._meta?.[SCREEN_DATA_META_KEY]).toMatchObject({ kind: 'run-summary', planName: 'screens-plan' });
    } finally {
      await conn.close();
    }
  });

  it('tells the run summary screen it cannot review decisions, since the profile drops that tool', async () => {
    const conn = await connect({ dataDir, defaultWorkspace: workspaceDir, gitExec: noGit }, true);
    try {
      const run = await conn.client.callTool({ name: 'show_run_summary', arguments: { workspaceDir, plan: 'screens-plan' } });
      expect(run._meta?.[SCREEN_DATA_META_KEY]).toMatchObject({ decisionReview: false });
    } finally {
      await conn.close();
    }
  });

  it('tells the run summary screen of the full profile it can review decisions', async () => {
    const { server } = createMcpAppServer({ dataDir, defaultWorkspace: workspaceDir, gitExec: noGit });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' }, {});
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const run = await client.callTool({ name: 'show_run_summary', arguments: { workspaceDir, plan: 'screens-plan' } });
      expect(run.structuredContent).toMatchObject({ kind: 'run-summary', decisionReview: true });
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('shows a human task: the steps and the checklist in _meta, a brief and a short text for the model', async () => {
    await writeFile(
      join(workspaceDir, 'agent_plans', 'screens-plan', 'phase-0-setup', 'F0-03-phone.md'),
      [
        'Status: ready',
        'Type: human',
        '',
        '# F0-03 - Check on a phone',
        '',
        '## Steps',
        '',
        '1. Open the site.',
        '2. Scroll to the end.',
        '',
        '## Done when',
        '',
        '- [ ] It loads.',
        '',
      ].join('\n'),
      'utf8',
    );
    const conn = await connect({ dataDir, defaultWorkspace: workspaceDir }, true);
    try {
      const res = await conn.client.callTool({ name: 'show_human_task', arguments: { workspaceDir, plan: 'screens-plan', id: 'F0-03' } });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({ kind: 'human-task-brief', id: 'F0-03', steps: 2, totalCount: 1 });
      expect(res._meta?.[SCREEN_DATA_META_KEY]).toMatchObject({
        kind: 'human-task',
        planName: 'screens-plan',
        steps: ['Open the site.', 'Scroll to the end.'],
        checklist: [{ index: 0, text: 'It loads.', checked: false }],
      });
      expect((res.content as Array<{ text: string }>)[0]!.text).toContain('F0-03 Check on a phone');

      const code = await conn.client.callTool({ name: 'show_human_task', arguments: { workspaceDir, plan: 'screens-plan', id: 'F0-02' } });
      expect(code.isError).toBe(true);
      expect((code.content as Array<{ text: string }>)[0]!.text).toBe('Task F0-02 is not a human task (type code).');
      const missing = await conn.client.callTool({
        name: 'show_human_task',
        arguments: { workspaceDir, plan: 'screens-plan', id: 'F9-99' },
      });
      expect(missing.isError).toBe(true);
    } finally {
      await conn.close();
    }
  });

  it('keeps the human task screen out of the full profile, whose host shows the steps in its own panel', async () => {
    const { server } = createMcpAppServer({ dataDir, defaultWorkspace: workspaceDir });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' }, {});
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).not.toContain('show_human_task');
      const { resources } = await client.listResources();
      expect(resources.map((r) => r.uri)).not.toContain('ui://plan-relay/human-task.html');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('exposes no tool and no resource to a client without the MCP Apps extension', async () => {
    const conn = await connect({ dataDir, defaultWorkspace: workspaceDir }, false);
    try {
      const { tools } = await conn.client.listTools();
      expect(tools).toEqual([]);
      const { resources } = await conn.client.listResources();
      expect(resources).toEqual([]);
      const call = await conn.client.callTool({ name: 'show_plan_graph', arguments: { workspaceDir } }).catch((error: unknown) => error);
      expect(call instanceof Error || (call as { isError?: boolean }).isError === true).toBe(true);
    } finally {
      await conn.close();
    }
  });
});
