import { describe, expect, it } from 'vitest';
import {
  conversationGroupIdFor,
  conversationTagsFor,
  conversationTitleFor,
  createConversationServiceClient,
  parsePlanRelayTags,
  tierToModel,
} from './conversation-service.ts';

interface RecordedHttpCall {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
  hasAbortSignal: boolean;
}

function createMockHttpFetch(handler: (call: RecordedHttpCall) => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: RecordedHttpCall[];
} {
  const calls: RecordedHttpCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawHeaders = new Headers(init?.headers);
    const headers: Record<string, string> = {};
    rawHeaders.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    let body: unknown = null;
    if (typeof init?.body === 'string' && init.body.length > 0) {
      body = JSON.parse(init.body);
    }
    const call: RecordedHttpCall = {
      url,
      method: init?.method,
      headers,
      body,
      hasAbortSignal: init?.signal instanceof AbortSignal,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetchImpl, calls };
}

describe('tierToModel and tag helpers', () => {
  it('maps task tiers to Antigravity model aliases', () => {
    expect(tierToModel('junior')).toBe('flash_lite');
    expect(tierToModel('mid')).toBe('flash');
    expect(tierToModel('senior')).toBe('pro');
    expect(tierToModel(undefined)).toBe('pro');
    expect(tierToModel('unknown')).toBe('pro');
  });

  it('builds and parses plan-relay tags for tasks and pilot runs', () => {
    const taskTags = conversationTagsFor('antigravity-host', 'F2-01');
    expect(taskTags).toEqual(['plan-relay', 'antigravity-host', 'F2-01']);
    expect(parsePlanRelayTags(taskTags)).toEqual({
      plan: 'antigravity-host',
      taskId: 'F2-01',
      kind: 'task',
    });

    const runTags = conversationTagsFor('antigravity-host');
    expect(runTags).toEqual(['plan-relay', 'antigravity-host', 'run']);
    expect(parsePlanRelayTags(runTags)).toEqual({
      plan: 'antigravity-host',
      kind: 'run',
    });

    expect(parsePlanRelayTags(['other-tag'])).toBeUndefined();
    expect(parsePlanRelayTags(['plan-relay'])).toBeUndefined();
  });

  it('formats standardized conversation group IDs and titles for tasks and runs', () => {
    expect(conversationGroupIdFor('antigravity-nativo')).toBe('plan-relay:antigravity-nativo');
    expect(conversationTitleFor('antigravity-nativo', { id: 'F2-03', title: 'ConversationService completo' })).toBe(
      'F2-03 — ConversationService completo (antigravity-nativo)',
    );
    expect(conversationTitleFor('antigravity-nativo')).toBe('Run antigravity-nativo');
  });
});

describe('createConversationServiceClient', () => {
  it('degrades gracefully without throwing when env variables are absent or unexpanded placeholders', async () => {
    const client = createConversationServiceClient({});
    expect(await client.listActive()).toEqual({
      available: false,
      reason: 'missing_env',
      hasAddress: false,
      hasToken: false,
      hasProjectId: false,
      active: [],
      recent: [],
    });

    const placeholderClient = createConversationServiceClient({
      address: '${ANTIGRAVITY_LS_ADDRESS}',
      token: '${ANTIGRAVITY_CSRF_TOKEN}',
      projectId: '${ANTIGRAVITY_PROJECT_ID}',
    });
    expect(await placeholderClient.listActive()).toEqual({
      available: false,
      reason: 'missing_env',
      hasAddress: false,
      hasToken: false,
      hasProjectId: false,
      active: [],
      recent: [],
    });

    const created = await client.createConversation({
      planName: 'demo',
      taskId: 'F1-01',
      tier: 'junior',
      prompt: '/plan-relay:plan demo F1-01',
    });
    expect(created.ok).toBe(false);
    if (!created.ok) {
      expect(created.reason).toBe('missing_env');
    }

    const got = await client.getConversation('conv-1');
    expect(got).toEqual({
      ok: false,
      reason: 'missing_env',
      error: 'ConversationService environment variables are not available in this process.',
    });

    const updated = await client.updateConversation('conv-1', { title: 'Updated' });
    expect(updated).toEqual({
      ok: false,
      reason: 'missing_env',
      error: 'ConversationService environment variables are not available in this process.',
    });
  });

  it('calls ListConversations and separates active (RUNNING/CANCELLING) from recent IDLE plan-relay sessions', async () => {
    const mock = createMockHttpFetch((call) => {
      if (!call.url.endsWith('/product.v1.ConversationService/ListConversations')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          conversations: [
            {
              id: 'conv-running-task',
              metadata: {
                projectId: 'proj-1',
                tags: ['plan-relay', 'antigravity-host', 'F2-01'],
              },
              annotations: { title: 'F2-01 worker', conversationGroupId: 'plan-relay:antigravity-host' },
              state: {
                runState: 'RUN_STATE_RUNNING',
                summary: 'Implementing MCP resources',
                updateTime: '2026-12-02T15:20:00Z',
              },
            },
            {
              id: 'conv-cancelling-task',
              metadata: {
                projectId: 'proj-1',
                tags: ['other'],
              },
              annotations: {
                title: 'F2-03 — ConversationService',
                tags: ['plan-relay', 'antigravity-host', 'F2-03'],
                conversationGroupId: 'plan-relay:antigravity-host',
                pinned: false,
              },
              state: {
                runState: 'RUN_STATE_CANCELLING',
                summary: 'Stopping worker gracefully',
                updateTime: '2026-12-02T15:22:00Z',
              },
            },
            {
              id: 'conv-idle-task',
              metadata: {
                projectId: 'proj-1',
                tags: ['plan-relay', 'antigravity-host', 'F1-04'],
              },
              annotations: {
                title: 'F1-04 — Panel diagnostics (antigravity-host)',
                pinned: true,
                archived: false,
                conversationGroupId: 'plan-relay:antigravity-host',
              },
              state: {
                runState: 'RUN_STATE_IDLE',
                summary: 'Added pr_diagnostics',
                updateTime: '2026-12-02T15:10:00Z',
              },
            },
            {
              id: 'conv-archived-task',
              metadata: {
                projectId: 'proj-1',
                tags: ['plan-relay', 'antigravity-host', 'F1-01'],
              },
              annotations: { archived: true },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-02T14:00:00Z' },
            },
            {
              id: 'conv-running-run',
              metadata: {
                projectId: 'proj-1',
                tags: ['plan-relay', 'demo-plan', 'run'],
              },
              state: { runState: 'RUN_STATE_RUNNING', summary: 'Running demo-plan' },
            },
            {
              id: 'conv-unrelated',
              metadata: {
                tags: ['automation'],
              },
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = createConversationServiceClient({
      address: '127.0.0.1:52961',
      token: 'secret-csrf',
      projectId: 'proj-1',
      fetchImpl: mock.fetchImpl,
    });

    const status = await client.listActive();
    expect(status.available).toBe(true);
    expect(status.hasAddress).toBe(true);
    expect(status.hasToken).toBe(true);
    expect(status.hasProjectId).toBe(true);
    expect(status.active).toEqual([
      {
        id: 'conv-running-task',
        plan: 'antigravity-host',
        taskId: 'F2-01',
        kind: 'task',
        runState: 'RUN_STATE_RUNNING',
        title: 'F2-01 worker',
        summary: 'Implementing MCP resources',
        updateTime: '2026-12-02T15:20:00Z',
        projectId: 'proj-1',
        conversationGroupId: 'plan-relay:antigravity-host',
      },
      {
        id: 'conv-cancelling-task',
        plan: 'antigravity-host',
        taskId: 'F2-03',
        kind: 'task',
        runState: 'RUN_STATE_CANCELLING',
        title: 'F2-03 — ConversationService',
        summary: 'Stopping worker gracefully',
        updateTime: '2026-12-02T15:22:00Z',
        projectId: 'proj-1',
        pinned: false,
        conversationGroupId: 'plan-relay:antigravity-host',
      },
      {
        id: 'conv-running-run',
        plan: 'demo-plan',
        kind: 'run',
        runState: 'RUN_STATE_RUNNING',
        title: 'Running demo-plan',
        summary: 'Running demo-plan',
        projectId: 'proj-1',
      },
    ]);
    expect(status.recent).toEqual([
      {
        id: 'conv-idle-task',
        plan: 'antigravity-host',
        taskId: 'F1-04',
        kind: 'task',
        runState: 'RUN_STATE_IDLE',
        title: 'F1-04 — Panel diagnostics (antigravity-host)',
        summary: 'Added pr_diagnostics',
        updateTime: '2026-12-02T15:10:00Z',
        projectId: 'proj-1',
        pinned: true,
        archived: false,
        conversationGroupId: 'plan-relay:antigravity-host',
      },
    ]);

    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.url).toBe('http://127.0.0.1:52961/product.v1.ConversationService/ListConversations');
    expect(mock.calls[0]?.method).toBe('POST');
    expect(mock.calls[0]?.hasAbortSignal).toBe(true);
    expect(mock.calls[0]?.headers['connect-protocol-version']).toBe('1');
    expect(mock.calls[0]?.headers['x-antigravity-csrf-token']).toBe('secret-csrf');
    expect(mock.calls[0]?.headers['content-type']).toBe('application/json');
    expect(mock.calls[0]?.body).toEqual({
      pageSize: 100,
      includeArchived: false,
    });
  });

  it('calls CreateConversation with mapped model, tags, prompt, and optional projectId', async () => {
    const mock = createMockHttpFetch((call) => {
      if (!call.url.endsWith('/product.v1.ConversationService/CreateConversation')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          conversation: {
            id: 'new-conv-1234',
            metadata: {
              projectId: 'proj-9',
              tags: ['plan-relay', 'alpha', 'F0-01'],
            },
            state: { runState: 'RUN_STATE_RUNNING' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = createConversationServiceClient({
      address: 'localhost:52961',
      token: 'csrf-99',
      projectId: 'proj-9',
      fetchImpl: mock.fetchImpl,
    });

    const result = await client.createConversation({
      planName: 'alpha',
      taskId: 'F0-01',
      tier: 'junior',
      title: 'F0-01 — Setup',
      prompt: '/plan-relay:plan alpha F0-01',
    });

    expect(result).toEqual({
      ok: true,
      conversationId: 'new-conv-1234',
      model: 'flash_lite',
      tags: ['plan-relay', 'alpha', 'F0-01'],
      runState: 'RUN_STATE_RUNNING',
      projectId: 'proj-9',
    });
    expect(mock.calls[0]?.url).toBe('http://localhost:52961/product.v1.ConversationService/CreateConversation');
    expect(mock.calls[0]?.body).toEqual({
      projectId: 'proj-9',
      title: 'F0-01 — Setup',
      model: 'flash_lite',
      tags: ['plan-relay', 'alpha', 'F0-01'],
      prompt: [{ text: '/plan-relay:plan alpha F0-01' }],
    });
  });

  it('returns non-fatal errors when server responds with HTTP error or is unreachable', async () => {
    const errMock = createMockHttpFetch(() => new Response('invalid csrf', { status: 403 }));
    const errClient = createConversationServiceClient({
      address: '127.0.0.1:52961',
      token: 'bad-token',
      fetchImpl: errMock.fetchImpl,
    });
    const httpStatus = await errClient.listActive();
    expect(httpStatus.available).toBe(false);
    expect(httpStatus.reason).toBe('http_error');
    expect(httpStatus.error).toContain('HTTP 403');
    expect(httpStatus.active).toEqual([]);
    expect(httpStatus.recent).toEqual([]);

    const createErr = await errClient.createConversation({
      planName: 'alpha',
      tier: 'mid',
      prompt: '/plan-relay:run alpha',
    });
    expect(createErr.ok).toBe(false);
    if (!createErr.ok) {
      expect(createErr.reason).toBe('http_error');
    }

    const deadMock = createMockHttpFetch(() => {
      throw new TypeError('fetch failed');
    });
    const deadClient = createConversationServiceClient({
      address: '127.0.0.1:59999',
      token: 'tok',
      timeoutMs: 1000,
      fetchImpl: deadMock.fetchImpl,
    });
    const deadStatus = await deadClient.listActive();
    expect(deadStatus.available).toBe(false);
    expect(deadStatus.reason).toBe('unreachable');
    expect(deadStatus.error).toContain('fetch failed');
    expect(deadStatus.active).toEqual([]);
    expect(deadStatus.recent).toEqual([]);
  });

  it('supports a dynamic config resolver scoped by workspaceDir', async () => {
    const mock = createMockHttpFetch((call) => {
      if (call.url.endsWith('/ListConversations')) {
        return new Response(JSON.stringify({ conversations: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          conversation: {
            id: 'dyn-conv-1',
            metadata: {
              projectId: (call.body as { projectId?: string } | null)?.projectId ?? 'outside-of-project',
              tags: ['plan-relay', 'dyn', 'F1-01'],
            },
            state: { runState: 'RUN_STATE_RUNNING' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    let currentCreds: { address?: string; token?: string; projects: Record<string, string> } = {
      projects: {},
    };
    const client = createConversationServiceClient((workspaceDir) => ({
      address: currentCreds.address,
      token: currentCreds.token,
      projectId: workspaceDir ? currentCreds.projects[workspaceDir] : undefined,
      fetchImpl: mock.fetchImpl,
    }));

    expect((await client.listActive('/ws-a')).available).toBe(false);

    currentCreds = {
      address: '127.0.0.1:52961',
      token: 'live-bridge-token',
      projects: { '/ws-a': 'proj-a' },
    };

    const statusA = await client.listActive('/ws-a');
    expect(statusA.available).toBe(true);
    expect(statusA.hasProjectId).toBe(true);

    const statusB = await client.listActive('/ws-b');
    expect(statusB.available).toBe(true);
    expect(statusB.hasProjectId).toBe(false);

    const createdA = await client.createConversation({
      planName: 'dyn',
      taskId: 'F1-01',
      tier: 'mid',
      prompt: '/plan-relay:plan dyn F1-01',
      workspaceDir: '/ws-a',
    });
    expect(createdA).toEqual({
      ok: true,
      conversationId: 'dyn-conv-1',
      model: 'flash',
      tags: ['plan-relay', 'dyn', 'F1-01'],
      runState: 'RUN_STATE_RUNNING',
      projectId: 'proj-a',
    });
    expect((mock.calls[2]?.body as { projectId?: string }).projectId).toBe('proj-a');
  });

  it('calls GetConversation and parses metadata, annotations, and state (including RUN_STATE_CANCELLING and summary)', async () => {
    const mock = createMockHttpFetch((call) => {
      if (!call.url.endsWith('/product.v1.ConversationService/GetConversation')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          id: 'conv-get-1',
          metadata: {
            createTime: '2026-12-03T01:00:00Z',
            projectId: 'proj-get',
            parentConversationId: 'conv-parent',
            rootConversationId: 'conv-root',
            tags: ['plan-relay', 'alpha', 'F2-03'],
          },
          annotations: {
            title: 'F2-03 — ConversationService (alpha)',
            tags: ['plan-relay', 'alpha', 'F2-03'],
            pinned: true,
            archived: false,
            starred: true,
            conversationGroupId: 'plan-relay:alpha',
          },
          state: {
            summary: 'Wrapping up tests',
            runState: 'RUN_STATE_CANCELLING',
            updateTime: '2026-12-03T02:30:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = createConversationServiceClient({
      address: '127.0.0.1:52961',
      token: 'csrf-get',
      fetchImpl: mock.fetchImpl,
    });

    const missingId = await client.getConversation('   ');
    expect(missingId.ok).toBe(false);

    const res = await client.getConversation('conv-get-1');
    expect(res).toEqual({
      ok: true,
      conversation: {
        id: 'conv-get-1',
        plan: 'alpha',
        taskId: 'F2-03',
        kind: 'task',
        runState: 'RUN_STATE_CANCELLING',
        title: 'F2-03 — ConversationService (alpha)',
        summary: 'Wrapping up tests',
        updateTime: '2026-12-03T02:30:00Z',
        createTime: '2026-12-03T01:00:00Z',
        projectId: 'proj-get',
        parentConversationId: 'conv-parent',
        rootConversationId: 'conv-root',
        tags: ['plan-relay', 'alpha', 'F2-03'],
        pinned: true,
        archived: false,
        starred: true,
        conversationGroupId: 'plan-relay:alpha',
      },
    });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.body).toEqual({ conversationId: 'conv-get-1' });
  });

  it('calls UpdateConversation with partial annotations (title, tags, conversationGroupId, pinned, archived)', async () => {
    const mock = createMockHttpFetch((call) => {
      if (!call.url.endsWith('/product.v1.ConversationService/UpdateConversation')) {
        return new Response('not found', { status: 404 });
      }
      const body = call.body as { conversationId?: string; annotations?: Record<string, unknown> };
      return new Response(
        JSON.stringify({
          conversation: {
            id: body.conversationId,
            annotations: body.annotations,
            state: {
              runState: 'RUN_STATE_IDLE',
              summary: 'Conductor summary',
              updateTime: '2026-12-03T02:45:00Z',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = createConversationServiceClient({
      address: '127.0.0.1:52961',
      token: 'csrf-upd',
      fetchImpl: mock.fetchImpl,
    });

    const emptyUpdate = await client.updateConversation('conv-1', {});
    expect(emptyUpdate.ok).toBe(false);

    const conductorRes = await client.updateConversation('conv-run', {
      title: 'Run antigravity-nativo',
      tags: ['plan-relay', 'antigravity-nativo', 'run'],
      conversationGroupId: 'plan-relay:antigravity-nativo',
      pinned: true,
    });
    expect(conductorRes).toEqual({
      ok: true,
      conversation: {
        id: 'conv-run',
        plan: 'antigravity-nativo',
        kind: 'run',
        runState: 'RUN_STATE_IDLE',
        title: 'Run antigravity-nativo',
        summary: 'Conductor summary',
        updateTime: '2026-12-03T02:45:00Z',
        tags: ['plan-relay', 'antigravity-nativo', 'run'],
        pinned: true,
        conversationGroupId: 'plan-relay:antigravity-nativo',
      },
    });
    expect(mock.calls[0]?.body).toEqual({
      conversationId: 'conv-run',
      annotations: {
        title: 'Run antigravity-nativo',
        tags: ['plan-relay', 'antigravity-nativo', 'run'],
        conversationGroupId: 'plan-relay:antigravity-nativo',
        pinned: true,
      },
    });

    const archiveAndClearGroup = await client.updateConversation('conv-done', {
      archived: true,
      conversationGroupId: '',
    });
    expect(archiveAndClearGroup.ok).toBe(true);
    expect(mock.calls[1]?.body).toEqual({
      conversationId: 'conv-done',
      annotations: {
        archived: true,
        conversationGroupId: '',
      },
    });
  });
});
