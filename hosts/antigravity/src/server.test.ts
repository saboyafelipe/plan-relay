import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSamplePlan,
  describeGenericServer,
  type SnapshotStructuredContent as SharedSnapshot,
} from '../../mcp-app/src/server/generic-server.suite.ts';
import { Client, InMemoryTransport } from '../../mcp-app/src/server/testing.ts';
import { createPlanRelayServer, type ServerOptions } from './server.ts';

/** The snapshot as the composed server returns it: the shared keys plus the ConversationService status. */
interface SnapshotStructuredContent extends SharedSnapshot {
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

describeGenericServer('antigravity (composed server)', (options) => createPlanRelayServer({ conversationService: {}, ...options }));

describe('antigravity MCP server tools', () => {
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

    // The Archive action starts a conversation with the archive skill prompt, titled by the caller.
    const startArchive = await conn.client.callTool({
      name: 'pr_start_conversation',
      arguments: {
        plan: planDir,
        prompt: '/plan-relay:archive tiered-plan',
        title: '/plan-relay:archive tiered-plan',
        workspaceDir,
      },
    });
    expect(startArchive.isError).toBeFalsy();
    expect(startArchive.structuredContent).toMatchObject({ started: true, plan: 'tiered-plan', model: 'pro' });
    expect(recordedCalls[3]?.body.title).toBe('/plan-relay:archive tiered-plan');
    expect(recordedCalls[3]?.body.prompt).toEqual([{ text: '/plan-relay:archive tiered-plan' }]);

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

  it('loads the timeline of each plan and the archived plans for the History tab, and opens on tab "history"', async () => {
    const alphaDir = await createSamplePlan(workspaceDir, 'alpha-plan');
    await mkdir(join(alphaDir, 'notes'), { recursive: true });
    await writeFile(join(alphaDir, 'notes', 'timeline.tsv'), '2026-12-16T21:10Z\tclaim\tF0-02\ts1\t-\n', 'utf8');
    const oldDir = await createSamplePlan(workspaceDir, '_archive/old-plan');
    await writeFile(
      join(oldDir, 'SUMMARY.md'),
      'Plan: old-plan\nArchived: 2027-01-09T10:05Z\nTasks done: 2\n\n# old-plan — summary\n\nIt shipped.\n',
      'utf8',
    );
    await createSamplePlan(workspaceDir, '_archive/bare-plan');
    const bad = await createSamplePlan(workspaceDir, '_archive/bad-plan');
    await mkdir(join(bad, 'SUMMARY.md'));

    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);

    const res = await conn.client.callTool({ name: 'open_plan_relay', arguments: { workspaceDir, locale: 'en', tab: 'history' } });
    expect(res.isError).toBeFalsy();
    const payload = res.structuredContent as SnapshotStructuredContent & {
      plans: Array<{ name: string; timeline?: Array<{ kind: string; tasks: string[] }> }>;
      history: Array<{ name: string; summary: { plan: string; tasksDone: number } | null; narrative: string }>;
    };
    expect(payload.tab).toBe('history');
    expect(payload.plans.map((p) => p.name)).toEqual(['alpha-plan']);
    expect(payload.plans[0]?.timeline).toMatchObject([{ kind: 'claim', tasks: ['F0-02'] }]);
    expect(payload.history.map((h) => h.name)).toEqual(['bad-plan', 'bare-plan', 'old-plan']);
    expect(payload.history[0]).toMatchObject({ summary: null, narrative: '' });
    expect(payload.history[1]).toMatchObject({ summary: null, narrative: '' });
    expect(payload.history[2]).toMatchObject({ summary: { plan: 'old-plan', tasksDone: 2 }, narrative: 'It shipped.' });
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

  it('adds the Antigravity entrypoints to open_plan_relay only, through the toolMeta hook', async () => {
    const conn = await connectTestClient({ dataDir, htmlPath, defaultWorkspace: workspaceDir });
    cleanupFns.push(conn.close);
    const listed = await conn.client.listTools();
    const meta = (name: string) => listed.tools.find((t) => t.name === name)?._meta;
    expect(meta('open_plan_relay')).toEqual({
      ui: { resourceUri: 'ui://plan-relay/panel.html' },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Plan Relay' },
          { type: 'global', title: 'Plan Relay' },
        ],
      },
    });
    expect(meta('show_plan_graph')).toEqual({ ui: { resourceUri: 'ui://plan-relay/graph.html' } });
    expect(meta('show_run_summary')).toEqual({ ui: { resourceUri: 'ui://plan-relay/run-summary.html' } });
  });

  it('bumps the revision when the bridge receives an IPC refresh', async () => {
    await createSamplePlan(workspaceDir, 'reactive-plan');
    const instance = createPlanRelayServer({
      conversationService: {},
      dataDir,
      htmlPath,
      defaultWorkspace: workspaceDir,
      bridgeDir: join(tempRoot, 'bridge-runtime'),
      watchDebounceMs: 40,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.1.0' });
    await Promise.all([instance.server.connect(serverTransport), client.connect(clientTransport)]);
    cleanupFns.push(async () => {
      await Promise.all([client.close(), instance.server.close()]);
    });

    const initial = await client.callTool({ name: 'pr_status', arguments: { workspaceDir, locale: 'en' } });
    const rev = (initial.structuredContent as SnapshotStructuredContent & { revision: number }).revision;

    expect(instance.bridge?.applyMessage({ type: 'refresh', workspace: workspaceDir })).toBe(true);
    const afterIpc = await client.callTool({ name: 'pr_poll_revision', arguments: { workspaceDir, ifRevision: rev } });
    expect(afterIpc.structuredContent).toEqual({ revision: rev + 1, unchanged: false, changed: true });

    // Closing the server closes the bridge through the close hook, then the watcher.
    await Promise.all([client.close(), instance.server.close()]);
    expect(instance.watcher.watching).toEqual([]);
  });
});
