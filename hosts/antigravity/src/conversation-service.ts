export type AntigravityModelAlias = 'flash_lite' | 'flash' | 'pro';

export interface LiveConversation {
  id: string;
  plan: string;
  taskId?: string;
  kind: 'task' | 'run';
  runState: string;
  title?: string;
  updateTime?: string;
  projectId?: string;
}

export type ConversationFailureReason = 'missing_env' | 'unreachable' | 'http_error';

export interface ConversationServiceStatus {
  available: boolean;
  reason?: ConversationFailureReason;
  hasAddress: boolean;
  hasToken: boolean;
  hasProjectId: boolean;
  active: LiveConversation[];
  error?: string;
}

export interface ConversationServiceConfig {
  address?: string | undefined;
  token?: string | undefined;
  projectId?: string | undefined;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}

export interface CreateConversationInput {
  planName: string;
  taskId?: string | undefined;
  tier?: string | undefined;
  prompt: string;
  title?: string | undefined;
  projectId?: string | undefined;
  workspaceDir?: string | undefined;
}

export type CreateConversationResult =
  | {
      ok: true;
      conversationId: string;
      model: AntigravityModelAlias;
      tags: string[];
      runState: string;
      projectId?: string;
    }
  | {
      ok: false;
      reason: ConversationFailureReason;
      error: string;
    };

export interface ConversationServiceClient {
  listActive(workspaceDir?: string): Promise<ConversationServiceStatus>;
  createConversation(input: CreateConversationInput): Promise<CreateConversationResult>;
}

export type ConversationServiceConfigSource = ConversationServiceConfig | ((workspaceDir?: string) => ConversationServiceConfig);

const PLAN_RELAY_TAG = 'plan-relay';
const RUN_TAG = 'run';
const DEFAULT_LIST_TIMEOUT_MS = 2500;
const DEFAULT_CREATE_TIMEOUT_MS = 5000;

interface RawConversation {
  id?: unknown;
  metadata?: {
    projectId?: unknown;
    tags?: unknown;
  };
  annotations?: {
    title?: unknown;
    tags?: unknown;
  };
  state?: {
    summary?: unknown;
    runState?: unknown;
    updateTime?: unknown;
  };
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || /^\$\{[A-Z0-9_]+\}$/.test(trimmed)) return undefined;
  return trimmed;
}

function cleanStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map((item) => cleanString(item)).filter((item): item is string => Boolean(item));
  return out.length > 0 ? out : undefined;
}

/** Maps a plan-relay task `Tier:` to an Antigravity model alias. */
export function tierToModel(tier?: string): AntigravityModelAlias {
  const normalized = tier?.trim().toLowerCase();
  if (normalized === 'junior') return 'flash_lite';
  if (normalized === 'mid') return 'flash';
  return 'pro';
}

/** Builds ConversationService tags for a task or plan pilot run. */
export function conversationTagsFor(planName: string, taskId?: string): string[] {
  const cleanTask = cleanString(taskId);
  return cleanTask ? [PLAN_RELAY_TAG, planName, cleanTask] : [PLAN_RELAY_TAG, planName, RUN_TAG];
}

/** Extracts plan name and optional task ID from ConversationService tags. */
export function parsePlanRelayTags(
  tags: readonly string[] | undefined,
): { plan: string; taskId?: string; kind: 'task' | 'run' } | undefined {
  if (!tags || tags.length < 2) return undefined;
  const markerIndex = tags.indexOf(PLAN_RELAY_TAG);
  if (markerIndex < 0) return undefined;
  const rest = tags.slice(markerIndex + 1);
  const plan = cleanString(rest[0]);
  if (!plan) return undefined;
  const third = cleanString(rest[1]);
  if (!third || third === RUN_TAG) {
    return { plan, kind: 'run' };
  }
  return { plan, taskId: third, kind: 'task' };
}

function normalizeBaseUrl(address: string): string {
  const trimmed = address.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

/** Reads ConversationService connection settings from environment variables. */
export function readConversationConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ConversationServiceConfig {
  return {
    address: cleanString(env.ANTIGRAVITY_LS_ADDRESS),
    token: cleanString(env.ANTIGRAVITY_CSRF_TOKEN),
    projectId: cleanString(env.ANTIGRAVITY_PROJECT_ID),
  };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Creates a Connect HTTP+JSON client for Antigravity's local ConversationService with graceful fallbacks. */
export function createConversationServiceClient(overrides?: ConversationServiceConfigSource): ConversationServiceClient {
  const resolveConfig = (
    workspaceDir?: string,
  ): {
    address?: string | undefined;
    token?: string | undefined;
    projectId?: string | undefined;
    timeoutMs?: number | undefined;
    fetchFn: typeof fetch;
  } => {
    const base =
      typeof overrides === 'function' ? overrides(workspaceDir) : overrides !== undefined ? overrides : readConversationConfigFromEnv();
    return {
      address: cleanString(base.address),
      token: cleanString(base.token),
      projectId: cleanString(base.projectId),
      timeoutMs: base.timeoutMs,
      fetchFn: base.fetchImpl ?? fetch,
    };
  };

  async function postConnect(
    address: string,
    token: string,
    method: 'ListConversations' | 'CreateConversation',
    body: Record<string, unknown>,
    timeoutMs: number,
    fetchFn: typeof fetch,
  ): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; reason: 'unreachable' | 'http_error'; error: string }> {
    const url = `${normalizeBaseUrl(address)}/product.v1.ConversationService/${method}`;
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, reason: 'unreachable', error: errorText(err) };
    }

    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).trim();
      } catch {
        // Ignore body read failures on error responses.
      }
      return {
        ok: false,
        reason: 'http_error',
        error: detail ? `HTTP ${response.status}: ${detail.slice(0, 160)}` : `HTTP ${response.status}`,
      };
    }

    try {
      const parsed = await response.json();
      return {
        ok: true,
        data: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
      };
    } catch (err) {
      return { ok: false, reason: 'http_error', error: `Invalid JSON response: ${errorText(err)}` };
    }
  }

  return {
    async listActive(workspaceDir?: string): Promise<ConversationServiceStatus> {
      const cfg = resolveConfig(workspaceDir);
      const hasAddress = Boolean(cfg.address);
      const hasToken = Boolean(cfg.token);
      const hasProjectId = Boolean(cfg.projectId);

      if (!cfg.address || !cfg.token) {
        return {
          available: false,
          reason: 'missing_env',
          hasAddress,
          hasToken,
          hasProjectId,
          active: [],
        };
      }

      const res = await postConnect(
        cfg.address,
        cfg.token,
        'ListConversations',
        {
          pageSize: 100,
          tags: [PLAN_RELAY_TAG],
          includeArchived: false,
        },
        cfg.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS,
        cfg.fetchFn,
      );

      if (!res.ok) {
        return {
          available: false,
          reason: res.reason,
          hasAddress,
          hasToken,
          hasProjectId,
          active: [],
          error: res.error,
        };
      }

      const rawList = Array.isArray(res.data.conversations) ? (res.data.conversations as RawConversation[]) : [];
      const active: LiveConversation[] = [];

      for (const conv of rawList) {
        const id = cleanString(conv.id);
        const runState = cleanString(conv.state?.runState);
        if (!id || runState !== 'RUN_STATE_RUNNING') continue;
        const tags = cleanStringArray(conv.metadata?.tags) ?? cleanStringArray(conv.annotations?.tags);
        const parsed = parsePlanRelayTags(tags);
        if (!parsed) continue;
        const title = cleanString(conv.annotations?.title) ?? cleanString(conv.state?.summary);
        const updateTime = cleanString(conv.state?.updateTime);
        const projectId = cleanString(conv.metadata?.projectId);
        active.push({
          id,
          plan: parsed.plan,
          ...(parsed.taskId ? { taskId: parsed.taskId } : {}),
          kind: parsed.kind,
          runState,
          ...(title ? { title } : {}),
          ...(updateTime ? { updateTime } : {}),
          ...(projectId ? { projectId } : {}),
        });
      }

      return {
        available: true,
        hasAddress,
        hasToken,
        hasProjectId,
        active,
      };
    },

    async createConversation(input: CreateConversationInput): Promise<CreateConversationResult> {
      const cfg = resolveConfig(input.workspaceDir);
      if (!cfg.address || !cfg.token) {
        return {
          ok: false,
          reason: 'missing_env',
          error: 'ConversationService environment variables are not available in this process.',
        };
      }

      const model = tierToModel(input.tier);
      const tags = conversationTagsFor(input.planName, input.taskId);
      const projectId = cleanString(input.projectId) ?? cfg.projectId;
      const title = cleanString(input.title);

      const body: Record<string, unknown> = {
        ...(projectId ? { projectId } : {}),
        ...(title ? { title } : {}),
        model,
        tags,
        prompt: [{ text: input.prompt }],
      };

      const res = await postConnect(
        cfg.address,
        cfg.token,
        'CreateConversation',
        body,
        cfg.timeoutMs ?? DEFAULT_CREATE_TIMEOUT_MS,
        cfg.fetchFn,
      );

      if (!res.ok) {
        return {
          ok: false,
          reason: res.reason,
          error: res.error,
        };
      }

      const conv = (
        res.data.conversation && typeof res.data.conversation === 'object' ? res.data.conversation : res.data
      ) as RawConversation;
      const conversationId = cleanString(conv.id);
      if (!conversationId) {
        return {
          ok: false,
          reason: 'http_error',
          error: 'CreateConversation response did not include conversation.id.',
        };
      }

      const convProjectId = cleanString(conv.metadata?.projectId);
      return {
        ok: true,
        conversationId,
        model,
        tags,
        runState: cleanString(conv.state?.runState) ?? 'RUN_STATE_IDLE',
        ...(convProjectId ? { projectId: convProjectId } : {}),
      };
    },
  };
}
