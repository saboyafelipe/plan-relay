export type AntigravityModelAlias = 'flash_lite' | 'flash' | 'pro';

export interface LiveConversation {
  id: string;
  plan: string;
  taskId?: string;
  kind: 'task' | 'run';
  runState: string;
  title?: string;
  summary?: string;
  updateTime?: string;
  projectId?: string;
  pinned?: boolean;
  archived?: boolean;
  conversationGroupId?: string;
}

export interface ConversationAnnotations {
  title?: string | undefined;
  archived?: boolean | undefined;
  pinned?: boolean | undefined;
  starred?: boolean | undefined;
  tags?: string[] | undefined;
  conversationGroupId?: string | undefined;
}

export interface ConversationDetails {
  id: string;
  plan?: string;
  taskId?: string;
  kind?: 'task' | 'run';
  runState: string;
  title?: string;
  summary?: string;
  updateTime?: string;
  createTime?: string;
  projectId?: string;
  parentConversationId?: string;
  rootConversationId?: string;
  tags: string[];
  pinned?: boolean;
  archived?: boolean;
  starred?: boolean;
  conversationGroupId?: string;
}

export type ConversationFailureReason = 'missing_env' | 'unreachable' | 'http_error';

export interface ConversationServiceStatus {
  available: boolean;
  reason?: ConversationFailureReason;
  hasAddress: boolean;
  hasToken: boolean;
  hasProjectId: boolean;
  active: LiveConversation[];
  recent: LiveConversation[];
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

export type GetConversationResult =
  | {
      ok: true;
      conversation: ConversationDetails;
    }
  | {
      ok: false;
      reason: ConversationFailureReason;
      error: string;
    };

export type UpdateConversationResult =
  | {
      ok: true;
      conversation: ConversationDetails;
    }
  | {
      ok: false;
      reason: ConversationFailureReason;
      error: string;
    };

export interface ConversationServiceClient {
  listActive(workspaceDir?: string): Promise<ConversationServiceStatus>;
  createConversation(input: CreateConversationInput): Promise<CreateConversationResult>;
  getConversation(conversationId: string, workspaceDir?: string): Promise<GetConversationResult>;
  updateConversation(
    conversationId: string,
    annotations: ConversationAnnotations,
    workspaceDir?: string,
  ): Promise<UpdateConversationResult>;
}

export type ConversationServiceConfigSource = ConversationServiceConfig | ((workspaceDir?: string) => ConversationServiceConfig);

const PLAN_RELAY_TAG = 'plan-relay';
const RUN_TAG = 'run';
const PLAN_GROUP_PREFIX = 'plan-relay:';
const DEFAULT_LIST_TIMEOUT_MS = 2500;
const DEFAULT_CREATE_TIMEOUT_MS = 5000;
const MISSING_ENV_ERROR = 'ConversationService environment variables are not available in this process.';

interface RawConversation {
  id?: unknown;
  metadata?: {
    createTime?: unknown;
    projectId?: unknown;
    parentConversationId?: unknown;
    rootConversationId?: unknown;
    tags?: unknown;
  };
  annotations?: {
    title?: unknown;
    tags?: unknown;
    archived?: unknown;
    pinned?: unknown;
    starred?: unknown;
    conversationGroupId?: unknown;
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

/** Builds the deterministic ConversationService group ID for a plan. */
export function conversationGroupIdFor(planName: string): string {
  return `${PLAN_GROUP_PREFIX}${planName.trim()}`;
}

/** Builds the standardized display title for a task or pilot run conversation. */
export function conversationTitleFor(planName: string, task?: { id: string; title: string }): string {
  const cleanPlan = planName.trim();
  if (task) {
    return `${task.id.trim()} — ${task.title.trim()} (${cleanPlan})`;
  }
  return `Run ${cleanPlan}`;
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

function isLiveRunState(runState: string): boolean {
  return runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING';
}

function extractConversationPayload(data: Record<string, unknown>): RawConversation {
  if (data.conversation && typeof data.conversation === 'object') {
    return data.conversation;
  }
  return data;
}

function buildConversationDetails(raw: RawConversation): ConversationDetails | undefined {
  const id = cleanString(raw.id);
  if (!id) return undefined;

  const metadataTags = cleanStringArray(raw.metadata?.tags) ?? [];
  const annotationTags = cleanStringArray(raw.annotations?.tags) ?? [];
  const parsed = parsePlanRelayTags(metadataTags) ?? parsePlanRelayTags(annotationTags);
  const combinedTags = annotationTags.length > 0 ? annotationTags : metadataTags;
  const runState = cleanString(raw.state?.runState) ?? 'RUN_STATE_IDLE';
  const summary = cleanString(raw.state?.summary);
  const title = cleanString(raw.annotations?.title) ?? summary;
  const updateTime = cleanString(raw.state?.updateTime);
  const createTime = cleanString(raw.metadata?.createTime);
  const projectId = cleanString(raw.metadata?.projectId);
  const parentConversationId = cleanString(raw.metadata?.parentConversationId);
  const rootConversationId = cleanString(raw.metadata?.rootConversationId);
  const conversationGroupId = cleanString(raw.annotations?.conversationGroupId);

  return {
    id,
    ...(parsed ? { plan: parsed.plan, kind: parsed.kind } : {}),
    ...(parsed?.taskId ? { taskId: parsed.taskId } : {}),
    runState,
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(updateTime ? { updateTime } : {}),
    ...(createTime ? { createTime } : {}),
    ...(projectId ? { projectId } : {}),
    ...(parentConversationId ? { parentConversationId } : {}),
    ...(rootConversationId ? { rootConversationId } : {}),
    tags: combinedTags,
    ...(typeof raw.annotations?.pinned === 'boolean' ? { pinned: raw.annotations.pinned } : {}),
    ...(typeof raw.annotations?.archived === 'boolean' ? { archived: raw.annotations.archived } : {}),
    ...(typeof raw.annotations?.starred === 'boolean' ? { starred: raw.annotations.starred } : {}),
    ...(conversationGroupId ? { conversationGroupId } : {}),
  };
}

function buildLiveConversation(raw: RawConversation): LiveConversation | undefined {
  const id = cleanString(raw.id);
  if (!id) return undefined;
  if (raw.annotations?.archived === true) return undefined;

  const metadataTags = cleanStringArray(raw.metadata?.tags);
  const annotationTags = cleanStringArray(raw.annotations?.tags);
  const parsed = parsePlanRelayTags(metadataTags) ?? parsePlanRelayTags(annotationTags);
  if (!parsed) return undefined;

  const runState = cleanString(raw.state?.runState) ?? 'RUN_STATE_IDLE';
  const summary = cleanString(raw.state?.summary);
  const title = cleanString(raw.annotations?.title) ?? summary;
  const updateTime = cleanString(raw.state?.updateTime);
  const projectId = cleanString(raw.metadata?.projectId);
  const conversationGroupId = cleanString(raw.annotations?.conversationGroupId);

  return {
    id,
    plan: parsed.plan,
    ...(parsed.taskId ? { taskId: parsed.taskId } : {}),
    kind: parsed.kind,
    runState,
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(updateTime ? { updateTime } : {}),
    ...(projectId ? { projectId } : {}),
    ...(typeof raw.annotations?.pinned === 'boolean' ? { pinned: raw.annotations.pinned } : {}),
    ...(typeof raw.annotations?.archived === 'boolean' ? { archived: raw.annotations.archived } : {}),
    ...(conversationGroupId ? { conversationGroupId } : {}),
  };
}

function buildAnnotationsPayload(annotations: ConversationAnnotations): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  const title = cleanString(annotations.title);
  if (title !== undefined) payload.title = title;
  if (typeof annotations.archived === 'boolean') payload.archived = annotations.archived;
  if (typeof annotations.pinned === 'boolean') payload.pinned = annotations.pinned;
  if (typeof annotations.starred === 'boolean') payload.starred = annotations.starred;
  const tags = cleanStringArray(annotations.tags);
  if (tags) payload.tags = tags;
  if (typeof annotations.conversationGroupId === 'string') {
    payload.conversationGroupId = annotations.conversationGroupId.trim();
  }
  return payload;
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
    method: 'ListConversations' | 'CreateConversation' | 'GetConversation' | 'UpdateConversation',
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
          recent: [],
        };
      }

      // Omit `tags` filter so conversations annotated post-hoc via UpdateConversation (`annotations.tags`) are included too.
      const res = await postConnect(
        cfg.address,
        cfg.token,
        'ListConversations',
        {
          pageSize: 100,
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
          recent: [],
          error: res.error,
        };
      }

      const rawList = Array.isArray(res.data.conversations) ? (res.data.conversations as RawConversation[]) : [];
      const active: LiveConversation[] = [];
      const recent: LiveConversation[] = [];

      for (const conv of rawList) {
        const entry = buildLiveConversation(conv);
        if (!entry) continue;
        if (isLiveRunState(entry.runState)) {
          active.push(entry);
        } else {
          recent.push(entry);
        }
      }

      return {
        available: true,
        hasAddress,
        hasToken,
        hasProjectId,
        active,
        recent,
      };
    },

    async createConversation(input: CreateConversationInput): Promise<CreateConversationResult> {
      const cfg = resolveConfig(input.workspaceDir);
      if (!cfg.address || !cfg.token) {
        return {
          ok: false,
          reason: 'missing_env',
          error: MISSING_ENV_ERROR,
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

      const conv = extractConversationPayload(res.data);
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

    async getConversation(conversationId: string, workspaceDir?: string): Promise<GetConversationResult> {
      const cleanId = cleanString(conversationId);
      if (!cleanId) {
        return {
          ok: false,
          reason: 'http_error',
          error: 'conversationId is required.',
        };
      }

      const cfg = resolveConfig(workspaceDir);
      if (!cfg.address || !cfg.token) {
        return {
          ok: false,
          reason: 'missing_env',
          error: MISSING_ENV_ERROR,
        };
      }

      const res = await postConnect(
        cfg.address,
        cfg.token,
        'GetConversation',
        { conversationId: cleanId },
        cfg.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS,
        cfg.fetchFn,
      );

      if (!res.ok) {
        return {
          ok: false,
          reason: res.reason,
          error: res.error,
        };
      }

      const details = buildConversationDetails(extractConversationPayload(res.data));
      if (!details) {
        return {
          ok: false,
          reason: 'http_error',
          error: 'GetConversation response did not include conversation.id.',
        };
      }
      return { ok: true, conversation: details };
    },

    async updateConversation(
      conversationId: string,
      annotations: ConversationAnnotations,
      workspaceDir?: string,
    ): Promise<UpdateConversationResult> {
      const cleanId = cleanString(conversationId);
      if (!cleanId) {
        return {
          ok: false,
          reason: 'http_error',
          error: 'conversationId is required.',
        };
      }

      const annotationsPayload = buildAnnotationsPayload(annotations);
      if (Object.keys(annotationsPayload).length === 0) {
        return {
          ok: false,
          reason: 'http_error',
          error: 'At least one annotation field must be provided.',
        };
      }

      const cfg = resolveConfig(workspaceDir);
      if (!cfg.address || !cfg.token) {
        return {
          ok: false,
          reason: 'missing_env',
          error: MISSING_ENV_ERROR,
        };
      }

      const res = await postConnect(
        cfg.address,
        cfg.token,
        'UpdateConversation',
        {
          conversationId: cleanId,
          annotations: annotationsPayload,
        },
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

      const raw = extractConversationPayload(res.data);
      const details = buildConversationDetails({ ...raw, id: cleanString(raw.id) ?? cleanId });
      if (!details) {
        return {
          ok: false,
          reason: 'http_error',
          error: 'UpdateConversation response did not include conversation.id.',
        };
      }
      return { ok: true, conversation: details };
    },
  };
}
