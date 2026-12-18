import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import {
  discover,
  discoverIdeas,
  environmentOf,
  errorMessage,
  generalChecks,
  readerError,
  readPlanTimelineFromFiles,
  readStatus,
  type DiscoveredIdea,
  type PlanStatus,
  type ReaderError,
  type TimelineEvent,
} from '../../../../core/reader/src/index.ts';
import { createIdea, nodeEnvironment, nodeFiles, readPlanInbox } from '../../../../core/reader/src/node.ts';
import {
  ideasView,
  ownerInboxView,
  planView,
  type IdeaAction,
  type IdeasView,
  type OwnerInboxView,
  type PlanView,
} from '../../../../core/panel/src/index.ts';
import {
  applyGiveUp,
  applyReopen,
  applyResolveDecision,
  applyUpdateHuman,
  previewGiveUp,
  previewReopen,
  type EditFailure,
} from './plan-edits.ts';
import { buildHumanTaskPayload, formatHumanTaskText, isHumanTaskRefusal } from './human-task.ts';
import { buildPlanGraphPayload, formatPlanGraphSummaryText } from './plan-graph.ts';
import { isInside, registerPlanRelayResources, type PlanRelayResourceRegistry } from './resources.ts';
import { applyAutopilotDecisionReview, readRunReview, type GitExec } from './run-review.ts';
import { buildRunSummaryPayload, formatRunSummaryText } from './run-summary.ts';
import { humanTaskBrief, planGraphBrief, runSummaryBrief, screenResult } from './screen-result.ts';
import { createPlanWatcher, type PlanWatcher } from './watcher.ts';

export { isInside };
// Hosts that build on this server import the MCP SDK and zod through here, so a single copy of each is bundled.
export { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
export { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
export { z };
export type { PlanWatcher };

const APP_URI = 'ui://plan-relay/panel.html';
const GRAPH_APP_URI = 'ui://plan-relay/graph.html';
const RUN_SUMMARY_APP_URI = 'ui://plan-relay/run-summary.html';
const HUMAN_TASK_APP_URI = 'ui://plan-relay/human-task.html';
const APP_MIME = 'text/html;profile=mcp-app';
const SUPPORTED_IDEA_ACTIONS: readonly IdeaAction[] = ['refine', 'map', 'open', 'new'];

interface LoadedPlanBase {
  workspaceFolder: string;
  name: string;
  folder: string;
}

/** The status of a plan with the events of its `notes/timeline.tsv` (empty when the file is missing or unreadable). */
export type LoadedStatus = PlanStatus & { timeline?: TimelineEvent[] };

export type LoadedPlan = (LoadedPlanBase & { status: LoadedStatus }) | (LoadedPlanBase & { error: ReaderError });

export interface WorkspaceStore {
  active?: string;
  recent: string[];
}

export interface McpAppServerOptions {
  dataDir?: string;
  defaultWorkspace?: string;
  /** Folder of the bundled screens when no HTML path is given; defaults to this module's folder. */
  defaultHtmlDir?: string;
  htmlPath?: string;
  graphHtmlPath?: string;
  runSummaryHtmlPath?: string;
  humanTaskHtmlPath?: string;
  lockWaitMs?: number;
  watchDebounceMs?: number;
  env?: NodeJS.ProcessEnv;
  gitExec?: GitExec;
  /**
   * `full` (the default) registers every shared tool, screen and resource. `screens` registers only the read-only screen
   * tools (`show_plan_graph`, `show_run_summary`, `show_human_task`) and their `ui://` screens, hidden until the client
   * announces the MCP Apps extension in `initialize`; it keeps no state on disk and watches no folder. The human task
   * screen exists only in this profile: a full-profile host shows a human task's steps in its own panel.
   */
  profile?: 'full' | 'screens';
}

/** The extension a client announces in its `initialize` capabilities when it can render MCP Apps screens. */
export const UI_EXTENSION_ID = 'io.modelcontextprotocol/ui';
const SCREEN_TOOLS: ReadonlySet<string> = new Set(['show_plan_graph', 'show_run_summary', 'show_human_task']);

type ToolError = { error: { isError: true; content: Array<{ type: 'text'; text: string }> } };

/** What the server lends to an extension once it exists. */
export interface ServerApi {
  server: McpServer;
  z: typeof z;
  watcher: PlanWatcher;
  dataDir: string;
  resolveWorkspaceFolders: (server: McpServer, explicit?: string) => Promise<{ folders: string[]; recent: string[] }>;
  authorizePlanDir: (
    server: McpServer,
    plan: string,
    workspaceDir?: string,
    allowPlanName?: boolean,
  ) => Promise<{ resolvedPlan: string; workspaceFolder: string } | ToolError>;
  loadPlans: (folders: string[]) => Promise<LoadedPlan[]>;
  readSnapshot: (
    server: McpServer,
    workspaceDir?: string,
    locale?: string,
    focusPlan?: string,
  ) => Promise<{ payload: SnapshotPayload; summary: string }>;
}

/** What the server tells an extension before it builds anything that reads the plans. */
export interface ExtensionContext {
  dataDir: string;
  watcher: PlanWatcher;
}

/** The hooks a host adds to the shared server. */
export interface ServerExtension {
  /** Extra keys of the snapshot, read alongside the plans. */
  snapshotExtras?(ctx: { folders: string[] }): Promise<Record<string, unknown>>;
  /** Extra lines of the snapshot's text summary, after the plans. */
  summaryLines?(extras: Record<string, unknown>): string[];
  /** Extra `_meta` entries of a shared tool that opens a screen (`open_plan_relay`, `show_plan_graph`, `show_run_summary`). */
  toolMeta?(tool: string): Record<string, unknown> | undefined;
  /** Registers the host's own tools. */
  registerTools?(api: ServerApi): void;
  /** Runs when the server closes, before the watcher stops. */
  close?(): Promise<void>;
}

export type ServerExtensionFactory = (ctx: ExtensionContext) => ServerExtension;

function parseArg(prefix: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

const scriptDir = dirname(fileURLToPath(import.meta.url));

function hourMinute(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function isPosixGenericLocale(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower.length === 0 || lower === 'c' || lower.startsWith('c.') || lower === 'posix' || lower.startsWith('posix.');
}

function defaultLanguage(env: NodeJS.ProcessEnv = process.env): string {
  for (const raw of [env.LC_ALL, env.LC_MESSAGES, env.LANG]) {
    if (typeof raw === 'string' && !isPosixGenericLocale(raw)) {
      return stringsFor(raw.replace(/_/g, '-')).language;
    }
  }
  return 'en';
}

function pickPreferredPlan(plans: readonly (LoadedPlanBase & { status: PlanStatus })[]): LoadedPlanBase & { status: PlanStatus } {
  return (
    plans.find((p) => p.status.run?.open) ??
    plans.find((p) => p.status.progress.in_progress > 0) ??
    plans.find((p) => p.status.progress.done < p.status.progress.total) ??
    plans[0]!
  );
}

function fileUriToPath(uri: string): string | undefined {
  if (!uri.startsWith('file://')) return undefined;
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

export async function readWorkspaceStore(workspaceStorePath: string): Promise<WorkspaceStore> {
  try {
    const raw = await readFile(workspaceStorePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceStore>;
    const recent = Array.isArray(parsed.recent) ? parsed.recent.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
    const active = typeof parsed.active === 'string' && parsed.active.length > 0 ? parsed.active : undefined;
    return active ? { active, recent } : { recent };
  } catch {
    return { recent: [] };
  }
}

export async function saveActiveWorkspace(dataDir: string, workspaceStorePath: string, dir: string): Promise<WorkspaceStore> {
  const normalized = resolve(dir);
  const store = await readWorkspaceStore(workspaceStorePath);
  const recent = [normalized, ...store.recent.filter((d) => d !== normalized)].slice(0, 10);
  const updated: WorkspaceStore = { active: normalized, recent };
  await mkdir(dataDir, { recursive: true });
  await writeFile(workspaceStorePath, JSON.stringify(updated, null, 2), 'utf8');
  return updated;
}

async function loadPlans(folders: string[]): Promise<LoadedPlan[]> {
  const discovered = await discover(nodeFiles, folders);
  return Promise.all(
    discovered.map(async (p): Promise<LoadedPlan> => {
      const base = { workspaceFolder: p.workspaceFolder, name: p.name, folder: p.folder };
      try {
        const result = 'error' in p ? p : await readStatus(nodeFiles, p.folder);
        if ('error' in result) return { ...base, error: result.error };
        return { ...base, status: { ...result, timeline: await readTimeline(p.folder) } };
      } catch (e) {
        return { ...base, error: readerError('exception', errorMessage(e)) };
      }
    }),
  );
}

/** The timeline of a plan; a file that cannot be read counts as no events, so it never hides the plan. */
async function readTimeline(folder: string): Promise<TimelineEvent[]> {
  try {
    return await readPlanTimelineFromFiles(nodeFiles, folder);
  } catch {
    return [];
  }
}

/** The snapshot of `open_plan_relay` and `pr_status`; an extension adds its own keys after `environment`. */
export interface SnapshotPayload {
  [key: string]: unknown;
  plans: PlanView[];
  ideas: IdeasView;
  ownerInboxes: OwnerInboxView[];
  updated: string;
  revision: number;
  language: string;
  workspaceFolders: string[];
  recentWorkspaces: string[];
  environment: ReturnType<typeof environmentOf>;
  focusPlan?: string;
  focusTaskId?: string;
  tab?: 'plans' | 'history' | 'ideas';
}

export function createMcpAppServer(options: McpAppServerOptions = {}, extensionFactory?: ServerExtensionFactory) {
  const dataDir = options.dataDir ?? parseArg('--data_dir=') ?? process.env.PLAN_RELAY_DATA_DIR ?? join(process.cwd(), '.plan-relay-data');
  const defaultWorkspace = options.defaultWorkspace ?? parseArg('--workspace=') ?? process.env.PLAN_RELAY_WORKSPACE;
  const htmlPath =
    options.htmlPath ?? parseArg('--html=') ?? process.env.PLAN_RELAY_APP_HTML ?? join(options.defaultHtmlDir ?? scriptDir, 'panel.html');
  const graphHtmlPath =
    options.graphHtmlPath ?? parseArg('--graph-html=') ?? process.env.PLAN_RELAY_GRAPH_HTML ?? join(dirname(htmlPath), 'graph.html');
  const runSummaryHtmlPath =
    options.runSummaryHtmlPath ??
    parseArg('--run-summary-html=') ??
    process.env.PLAN_RELAY_RUN_SUMMARY_HTML ??
    join(dirname(htmlPath), 'run-summary.html');
  const humanTaskHtmlPath =
    options.humanTaskHtmlPath ??
    parseArg('--human-task-html=') ??
    process.env.PLAN_RELAY_HUMAN_TASK_HTML ??
    join(dirname(htmlPath), 'human-task.html');
  const workspaceStorePath = join(dataDir, 'workspace.json');
  const watcher: PlanWatcher = createPlanWatcher({
    ...(options.watchDebounceMs !== undefined ? { debounceMs: options.watchDebounceMs } : {}),
  });
  const extension: ServerExtension = extensionFactory ? extensionFactory({ dataDir, watcher }) : {};
  const screensOnly = options.profile === 'screens';
  // The screens profile serves Claude, which hands the result `_meta` to the screen and keeps it out of
  // the model's tool-result limit: the screen data goes there and the model reads a brief. The full
  // profile serves hosts that may not pass `_meta` on, so the data stays in structuredContent.
  const screenDataInMeta = screensOnly;
  let lastResolvedFolders: string[] = [];

  function toolMeta(tool: string, base: Record<string, unknown>): Record<string, unknown> {
    const extra = extension.toolMeta?.(tool);
    return extra ? { ...base, ...extra } : base;
  }

  async function resolveWorkspaceFoldersRaw(server: McpServer, explicit?: string): Promise<{ folders: string[]; recent: string[] }> {
    // The screens profile remembers no workspace: one store shared by every project would point the next one at the last.
    const store: WorkspaceStore = screensOnly ? { recent: [] } : await readWorkspaceStore(workspaceStorePath);

    if (explicit && explicit.trim().length > 0) {
      const resolved = resolve(explicit.trim());
      if (!screensOnly && (await isDirectory(resolved))) {
        const updated = await saveActiveWorkspace(dataDir, workspaceStorePath, resolved);
        return { folders: [resolved], recent: updated.recent };
      }
      return { folders: [resolved], recent: store.recent };
    }

    try {
      const caps = server.server.getClientCapabilities();
      if (caps?.roots) {
        const { roots } = await server.server.listRoots();
        const paths = roots.map((r) => fileUriToPath(r.uri)).filter((p): p is string => Boolean(p));
        if (paths.length > 0) return { folders: paths, recent: store.recent };
      }
    } catch {
      // Fallback to persisted/configured workspace.
    }

    if (store.active && (await isDirectory(store.active))) {
      return { folders: [store.active], recent: store.recent };
    }

    if (defaultWorkspace && (await isDirectory(resolve(defaultWorkspace)))) {
      return { folders: [resolve(defaultWorkspace)], recent: store.recent };
    }

    return { folders: [process.cwd()], recent: store.recent };
  }

  async function resolveWorkspaceFolders(server: McpServer, explicit?: string): Promise<{ folders: string[]; recent: string[] }> {
    const resolved = await resolveWorkspaceFoldersRaw(server, explicit);
    lastResolvedFolders = resolved.folders;
    if (!screensOnly) watcher.syncWorkspaces(resolved.folders);
    return resolved;
  }

  async function currentWorkspaceRevision(server: McpServer, workspaceDir?: string): Promise<number> {
    const trimmed = workspaceDir?.trim();
    if (trimmed) {
      const resolved = resolve(trimmed);
      if (lastResolvedFolders.length === 0 || lastResolvedFolders[0] !== resolved) {
        await resolveWorkspaceFolders(server, trimmed);
      }
    } else if (lastResolvedFolders.length === 0) {
      await resolveWorkspaceFolders(server);
    }
    if (watcher.needsCheck) {
      await watcher.checkForChanges();
    }
    return watcher.revision;
  }

  function uiStringsFor(locale?: string) {
    const lang = locale && locale.trim().length > 0 ? locale : defaultLanguage(options.env ?? process.env);
    return stringsFor(lang);
  }

  function resolveSnapshotLanguage(params: {
    locale?: string | undefined;
    loadedPlans: readonly LoadedPlan[];
    focusPlan?: string | undefined;
  }) {
    const { locale, loadedPlans, focusPlan } = params;
    if (locale && locale.trim().length > 0) {
      return stringsFor(locale);
    }
    const valid = loadedPlans.filter((p): p is LoadedPlanBase & { status: PlanStatus } => 'status' in p);
    const trimmedFocus = focusPlan?.trim();
    if (trimmedFocus && valid.length > 0) {
      const resolvedFocus = resolve(trimmedFocus);
      const focused = valid.find((p) => p.name === trimmedFocus || resolve(p.folder) === resolvedFocus);
      if (focused) {
        return stringsFor(focused.status.language);
      }
    }
    if (valid.length > 0) {
      const normalized = valid.map((p) => stringsFor(p.status.language).language);
      if (new Set(normalized).size === 1) {
        return stringsFor(normalized[0]);
      }
      return stringsFor(pickPreferredPlan(valid).status.language);
    }
    return stringsFor(defaultLanguage(options.env ?? process.env));
  }

  async function authorizePlanDir(
    server: McpServer,
    plan: string,
    workspaceDir?: string,
    allowPlanName = false,
  ): Promise<
    { resolvedPlan: string; workspaceFolder: string } | { error: { isError: true; content: Array<{ type: 'text'; text: string }> } }
  > {
    const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
    const trimmed = plan.trim();
    const isBareName = allowPlanName && trimmed.length > 0 && !/[\\/]/.test(trimmed) && trimmed !== '.' && trimmed !== '..';
    const candidate = isBareName && folders[0] ? join(folders[0], 'agent_plans', trimmed) : trimmed;
    const resolvedPlan = resolve(candidate);
    const workspaceFolder = folders.find((folder) => isInside(join(folder, 'agent_plans'), resolvedPlan));
    if (!workspaceFolder) {
      return {
        error: {
          isError: true,
          content: [{ type: 'text', text: 'Refused: plan path is outside agent_plans/.' }],
        },
      };
    }
    return { resolvedPlan, workspaceFolder };
  }

  async function resolveTargetPlan(
    server: McpServer,
    plan?: string,
    workspaceDir?: string,
  ): Promise<
    { resolvedPlan: string; workspaceFolder: string } | { error: { isError: true; content: Array<{ type: 'text'; text: string }> } }
  > {
    if (plan && plan.trim().length > 0) {
      return authorizePlanDir(server, plan, workspaceDir, true);
    }
    const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
    const loaded = await loadPlans(folders);
    const valid = loaded.filter((p): p is LoadedPlanBase & { status: PlanStatus } => 'status' in p);
    if (valid.length === 0) {
      return {
        error: {
          isError: true,
          content: [{ type: 'text', text: 'No valid plan found in agent_plans/.' }],
        },
      };
    }
    const preferred = pickPreferredPlan(valid);
    return { resolvedPlan: preferred.folder, workspaceFolder: preferred.workspaceFolder };
  }

  function editErrorResult(failure: EditFailure) {
    return {
      isError: true as const,
      content: [{ type: 'text' as const, text: failure.error }],
      ...(failure.refusal ? { structuredContent: { refusal: failure.refusal, error: failure.error } } : {}),
    };
  }

  async function readSnapshot(
    server: McpServer,
    workspaceDir?: string,
    locale?: string,
    focusPlan?: string,
  ): Promise<{
    payload: SnapshotPayload;
    summary: string;
  }> {
    const { folders, recent } = await resolveWorkspaceFolders(server, workspaceDir);
    const revision = watcher.revision;
    const [loadedPlans, loadedIdeas, extras]: [LoadedPlan[], DiscoveredIdea[], Record<string, unknown>] = await Promise.all([
      loadPlans(folders),
      discoverIdeas(nodeFiles, folders),
      extension.snapshotExtras ? extension.snapshotExtras({ folders }) : Promise.resolve({}),
    ]);
    const strings = resolveSnapshotLanguage({ locale, loadedPlans, focusPlan });
    const now = new Date();
    const plans = loadedPlans.map((p) => planView(p, now, strings));
    const ideas = ideasView(loadedIdeas, SUPPORTED_IDEA_ACTIONS);
    const inboxResults = await Promise.all(
      loadedPlans.map(async (p): Promise<OwnerInboxView | undefined> => {
        if (!('status' in p)) return undefined;
        const inbox = await readPlanInbox(p.folder, p.status);
        if ('error' in inbox || inbox.items.length === 0) return undefined;
        return ownerInboxView(p.folder, p.name, inbox.items, strings);
      }),
    );
    const ownerInboxes = inboxResults.filter((x): x is OwnerInboxView => x !== undefined);
    const envChecks = generalChecks(nodeEnvironment());
    const environment = environmentOf(envChecks);
    const updated = hourMinute(now);

    const lines: string[] = [];
    lines.push(`Plan Relay (${folders.join(', ')}) — ${plans.length} plan(s), ${ideas.items.length} idea(s) at ${updated}.`);
    for (const plan of plans) {
      if (plan.error) {
        lines.push(`- ${plan.name}: error (${plan.error})`);
      } else {
        lines.push(`- ${plan.name}: ${plan.done}/${plan.total} done (${plan.pct}%)`);
      }
    }
    if (extension.summaryLines) {
      lines.push(...extension.summaryLines(extras));
    }

    await resourceRegistry.syncResourceList(folders, { plans: loadedPlans, ideas: loadedIdeas });

    return {
      payload: {
        plans,
        ideas,
        ownerInboxes,
        updated,
        revision,
        language: strings.language,
        workspaceFolders: folders,
        recentWorkspaces: recent,
        environment,
        ...extras,
      },
      summary: lines.join('\n'),
    };
  }

  const server = new McpServer({ name: 'plan-relay', version: '0.1.0' }, { capabilities: { resources: {}, tools: {} } });

  // The screens profile drops what is not a read-only screen, and hides the screens until the client shows it can draw
  // them: a client without MCP Apps would only spend context on tools it cannot render.
  const hiddenUntilUi: Array<{ enable(): void }> = [];
  function profiled<T extends { enable(): void; disable(): void; remove(): void }>(isScreen: boolean, registered: T): T {
    if (!screensOnly) return registered;
    if (!isScreen) {
      registered.remove();
    } else {
      registered.disable();
      hiddenUntilUi.push(registered);
    }
    return registered;
  }
  const registerTool: McpServer['registerTool'] = (name, config, cb) =>
    profiled(SCREEN_TOOLS.has(name), server.registerTool(name, config, cb));
  if (screensOnly) {
    server.server.oninitialized = () => {
      const capabilities = server.server.getClientCapabilities() as { extensions?: Record<string, unknown> } | undefined;
      if (capabilities?.extensions?.[UI_EXTENSION_ID] === undefined) return;
      for (const registered of hiddenUntilUi) registered.enable();
    };
  }

  function registerUiResource(name: string, uri: string, title: string, description: string, filePath: string, isScreen = true): void {
    const registered = server.registerResource(
      name,
      uri,
      {
        title,
        description,
        mimeType: APP_MIME,
        _meta: { ui: { prefersBorder: false } },
      },
      async () => {
        const html = await readFile(filePath, 'utf8');
        return {
          contents: [
            {
              uri,
              mimeType: APP_MIME,
              text: html,
            },
          ],
        };
      },
    );
    profiled(isScreen, registered);
  }

  registerUiResource('plan-relay-panel', APP_URI, 'Plan Relay Panel', 'Interactive Plan Relay control panel', htmlPath, false);
  registerUiResource(
    'plan-relay-graph',
    GRAPH_APP_URI,
    'Plan Relay Dependency Graph',
    'Inline interactive DAG of plan phases, dependencies, and critical path',
    graphHtmlPath,
  );
  registerUiResource(
    'plan-relay-run-summary',
    RUN_SUMMARY_APP_URI,
    'Plan Relay Run Summary',
    'Inline interactive autopilot closing summary and local telemetry',
    runSummaryHtmlPath,
  );
  if (screensOnly) {
    registerUiResource(
      'plan-relay-human-task',
      HUMAN_TASK_APP_URI,
      'Plan Relay Human Task',
      'Inline full steps and checklist of a human task waiting on the owner',
      humanTaskHtmlPath,
    );
  }

  const resourceRegistry: PlanRelayResourceRegistry = screensOnly
    ? { syncResourceList: () => Promise.resolve(false) }
    : registerPlanRelayResources(server, async () => (await resolveWorkspaceFolders(server)).folders);

  registerTool(
    'open_plan_relay',
    {
      title: 'Plan Relay',
      description:
        'Open the Plan Relay control panel showing all plans, phases, tasks, and ideas in the workspace. Pass workspaceDir with the active repository root path, and optional focusPlan, focusTaskId, or tab to focus the relevant view.',
      inputSchema: {
        workspaceDir: z.string().optional().describe('Workspace directory path containing agent_plans/.'),
        locale: z.string().optional().describe('Optional UI locale such as pt-BR or en.'),
        focusPlan: z.string().optional().describe('Optional plan name or folder path to expand and focus in the panel.'),
        focusTaskId: z.string().optional().describe('Optional task ID to reveal and focus in the panel.'),
        tab: z.enum(['plans', 'history', 'ideas']).optional().describe("Optional tab to activate ('plans', 'history' or 'ideas')."),
      },
      _meta: toolMeta('open_plan_relay', { ui: { resourceUri: APP_URI } }),
    },
    async ({ workspaceDir, locale, focusPlan, focusTaskId, tab }) => {
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale, focusPlan);
      const trimmedPlan = focusPlan?.trim();
      const trimmedTaskId = focusTaskId?.trim();
      const structuredContent: SnapshotPayload = {
        ...payload,
        ...(trimmedPlan ? { focusPlan: trimmedPlan } : {}),
        ...(trimmedTaskId ? { focusTaskId: trimmedTaskId } : {}),
        ...(tab ? { tab } : {}),
      };
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent,
      };
    },
  );

  registerTool(
    'pr_status',
    {
      title: 'Refresh Plan Relay status',
      description: 'App-only tool to re-read workspace plans and ideas.',
      inputSchema: {
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
        ifRevision: z.number().int().nonnegative().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ workspaceDir, locale, ifRevision }) => {
      if (ifRevision !== undefined) {
        const currentRevision = await currentWorkspaceRevision(server, workspaceDir);
        if (currentRevision === ifRevision) {
          return {
            content: [{ type: 'text', text: `unchanged (revision ${currentRevision})` }],
            structuredContent: {
              revision: currentRevision,
              unchanged: true,
            },
          };
        }
      }
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
      };
    },
  );

  registerTool(
    'pr_poll_revision',
    {
      title: 'Poll Plan Relay revision',
      description: 'App-only lightweight tool to check whether agent_plans/ changed since a known revision.',
      inputSchema: {
        workspaceDir: z.string().optional(),
        ifRevision: z.number().int().nonnegative().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ workspaceDir, ifRevision }) => {
      const revision = await currentWorkspaceRevision(server, workspaceDir);
      const unchanged = ifRevision !== undefined && revision === ifRevision;
      return {
        content: [{ type: 'text', text: unchanged ? `unchanged (${revision})` : `revision ${revision}` }],
        structuredContent: {
          revision,
          unchanged,
          changed: !unchanged,
        },
      };
    },
  );

  registerTool(
    'pr_set_workspace',
    {
      title: 'Set active workspace directory',
      description: 'App-only tool to switch and remember the active workspace directory.',
      inputSchema: {
        workspaceDir: z.string(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ workspaceDir, locale }) => {
      const resolved = resolve(workspaceDir.trim());
      if (!(await isDirectory(resolved))) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Directory not found: ${resolved}` }],
        };
      }
      await saveActiveWorkspace(dataDir, workspaceStorePath, resolved);
      const { payload, summary } = await readSnapshot(server, resolved, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
      };
    },
  );

  registerTool(
    'pr_load_state',
    {
      title: 'Load Plan Relay UI state',
      description: 'App-only tool to load saved UI state from plugin data directory.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      try {
        const raw = await readFile(join(dataDir, 'ui-state.json'), 'utf8');
        const parsed: unknown = JSON.parse(raw);
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { state: parsed },
        };
      } catch {
        return {
          content: [{ type: 'text', text: 'empty' }],
          structuredContent: { state: null },
        };
      }
    },
  );

  registerTool(
    'pr_save_state',
    {
      title: 'Save Plan Relay UI state',
      description: 'App-only tool to persist UI state to plugin data directory.',
      inputSchema: {
        state: z.unknown(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ state }) => {
      await mkdir(dataDir, { recursive: true });
      await writeFile(join(dataDir, 'ui-state.json'), JSON.stringify(state), 'utf8');
      return {
        content: [{ type: 'text', text: 'saved' }],
        structuredContent: { ok: true },
      };
    },
  );

  registerTool(
    'pr_resolve_file',
    {
      title: 'Resolve file URI',
      description: 'App-only tool to turn a plan-relative, workspace-relative, or idea path into a file:// URI.',
      inputSchema: {
        plan: z.string().optional(),
        file: z.string().optional(),
        idea: z.string().optional(),
        workspaceDir: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, file, idea, workspaceDir }) => {
      let target: string | undefined;
      if (idea) {
        target = resolve(idea);
      } else if (plan && file) {
        const candidate = resolve(plan, file);
        if (isInside(plan, candidate)) {
          target = candidate;
        }
      } else if (file) {
        const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
        for (const folder of folders) {
          const candidate = resolve(folder, file);
          if (isInside(folder, candidate)) {
            target = candidate;
            break;
          }
        }
      }
      if (!target) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Invalid file path' }],
          structuredContent: { uri: null },
        };
      }
      return {
        content: [{ type: 'text', text: target }],
        structuredContent: { uri: pathToFileURL(target).href },
      };
    },
  );

  registerTool(
    'pr_create_idea',
    {
      title: 'Create Plan Relay idea',
      description: 'App-only tool to create a new idea markdown file in agent_plans/_ideas/.',
      inputSchema: {
        title: z.string(),
        slug: z.string().optional(),
        summary: z.string().optional(),
        questions: z.array(z.string()).optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ title, slug, summary, questions, workspaceDir, locale }) => {
      const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
      const targetWorkspace = folders[0] ?? process.cwd();
      const loadedPlans = locale && locale.trim().length > 0 ? [] : await loadPlans([targetWorkspace]);
      const strings = resolveSnapshotLanguage({ locale, loadedPlans });
      const result = await createIdea({
        workspaceDir: targetWorkspace,
        title,
        ...(slug !== undefined ? { slug } : {}),
        ...(summary !== undefined ? { summary } : {}),
        ...(questions !== undefined ? { questions } : {}),
        language: strings.language,
      });
      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: result.error }],
          structuredContent: {
            code: result.code,
            error: result.error,
          },
        };
      }
      const { payload, summary: snapshotSummary } = await readSnapshot(server, targetWorkspace, locale);
      return {
        content: [{ type: 'text', text: snapshotSummary }],
        structuredContent: {
          ...payload,
          createdPath: result.relativePath,
          createdIdea: result.idea,
        },
      };
    },
  );

  registerTool(
    'pr_delete_plan',
    {
      title: 'Delete plan folder',
      description: 'App-only tool to delete a plan directory under agent_plans/.',
      inputSchema: {
        plan: z.string(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir);
      if ('error' in auth) return auth.error;
      await rm(auth.resolvedPlan, { recursive: true, force: true });
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
      };
    },
  );

  registerTool(
    'pr_give_up_preview',
    {
      title: 'Preview task give-up',
      description: 'App-only tool to compute the give-up closure and abandoned phases without modifying files.',
      inputSchema: {
        plan: z.string(),
        id: z.string(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, id, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const result = await previewGiveUp(auth.resolvedPlan, id, strings);
      if ('error' in result) return editErrorResult(result);
      return {
        content: [{ type: 'text', text: strings.t('task.giveupPreview', result.preview.root, result.preview.falls.length) }],
        structuredContent: { ...result },
      };
    },
  );

  registerTool(
    'pr_give_up_apply',
    {
      title: 'Apply task give-up',
      description: 'App-only tool to abandon a task and its dependent closure with a valid reason.',
      inputSchema: {
        plan: z.string(),
        id: z.string(),
        reason: z.string(),
        expectedIds: z.array(z.string()).optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, id, reason, expectedIds, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const result = await applyGiveUp(auth.resolvedPlan, id, reason, strings, {
        ...(expectedIds ? { expectedIds } : {}),
        ...(options.lockWaitMs !== undefined ? { lockWaitMs: options.lockWaitMs } : {}),
      });
      if ('error' in result) return editErrorResult(result);
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
      };
    },
  );

  registerTool(
    'pr_reopen_preview',
    {
      title: 'Preview task reopen',
      description: 'App-only tool to compute the tasks restored by reopening an abandoned root task.',
      inputSchema: {
        plan: z.string(),
        id: z.string(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, id, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const result = await previewReopen(auth.resolvedPlan, id, strings);
      if ('error' in result) return editErrorResult(result);
      return {
        content: [{ type: 'text', text: strings.t('reopen.detail') }],
        structuredContent: { ...result },
      };
    },
  );

  registerTool(
    'pr_reopen_apply',
    {
      title: 'Apply task reopen',
      description: 'App-only tool to reopen an abandoned root task and everything given up with it.',
      inputSchema: {
        plan: z.string(),
        id: z.string(),
        expectedIds: z.array(z.string()).optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, id, expectedIds, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const result = await applyReopen(auth.resolvedPlan, id, strings, {
        ...(expectedIds ? { expectedIds } : {}),
        ...(options.lockWaitMs !== undefined ? { lockWaitMs: options.lockWaitMs } : {}),
      });
      if ('error' in result) return editErrorResult(result);
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
      };
    },
  );

  registerTool(
    'pr_inbox_resolve_decision',
    {
      title: 'Resolve Owner Inbox decision task',
      description:
        'App-only tool to resolve an unlocked decision task in pure TypeScript: writes spec/decisions.md (or PLAN.md in lean plans), checks Done when, logs, and closes the task.',
      inputSchema: {
        plan: z.string(),
        id: z.string(),
        optionId: z.string().optional(),
        customChoice: z.string().optional(),
        choice: z.string().optional(),
        reason: z.string().optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, id, optionId, customChoice, choice, reason, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir, true);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const cleanOptionId = optionId?.trim() || undefined;
      const result = await applyResolveDecision(
        auth.resolvedPlan,
        id,
        {
          ...(cleanOptionId !== undefined ? { optionId: cleanOptionId } : {}),
          ...(customChoice !== undefined ? { customChoice } : {}),
          ...(choice !== undefined ? { choice } : {}),
          ...(reason !== undefined ? { reason } : {}),
        },
        strings,
        {
          ...(options.lockWaitMs !== undefined ? { lockWaitMs: options.lockWaitMs } : {}),
        },
      );
      if ('error' in result) return editErrorResult(result);
      watcher.invalidate(auth.workspaceFolder);
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          ...payload,
          resolvedTaskId: id,
          decisionId: result.decisionId,
          decisionFile: result.targetFile,
          choice: result.choice,
          reason: result.reason,
          finished: result.finished,
        },
      };
    },
  );

  registerTool(
    'pr_inbox_update_human',
    {
      title: 'Update or close Owner Inbox human checklist task',
      description:
        'App-only tool to update ## Done when checkboxes, append an evidence note, and close an unlocked human task in pure TypeScript.',
      inputSchema: {
        plan: z.string(),
        id: z.string(),
        checks: z.array(z.object({ index: z.number().int().nonnegative(), checked: z.boolean() })).optional(),
        note: z.string().optional(),
        close: z.boolean().optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, id, checks, note, close, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir, true);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const result = await applyUpdateHuman(
        auth.resolvedPlan,
        id,
        {
          ...(checks !== undefined ? { checks } : {}),
          ...(note !== undefined ? { note } : {}),
          ...(close !== undefined ? { close } : {}),
        },
        strings,
        {
          ...(options.lockWaitMs !== undefined ? { lockWaitMs: options.lockWaitMs } : {}),
        },
      );
      if ('error' in result) return editErrorResult(result);
      watcher.invalidate(auth.workspaceFolder);
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          ...payload,
          updatedTaskId: id,
          checkedCount: result.checkedCount,
          totalCount: result.totalCount,
          closed: result.closed,
          finished: result.finished,
        },
      };
    },
  );

  registerTool(
    'pr_run_review',
    {
      title: 'Read autopilot run review',
      description:
        'App-only tool to read [autopilot] decisions, share worktree conflicts, and pending git push commits from the latest notes/run-*.md journal.',
      inputSchema: {
        plan: z.string(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir, true);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const data = await readRunReview({
        planDir: auth.resolvedPlan,
        workspaceDir: auth.workspaceFolder,
        strings,
        gitExec: options.gitExec,
      });
      const summaryText = data.hasJournal
        ? `${data.planName}: ${data.autopilotDecisions.length} decision(s), ${data.shareConflicts.length} conflict(s), ${data.unpushedCommits.aheadCount} ahead commit(s)`
        : `${data.planName}: no autopilot run journal found`;
      return {
        content: [{ type: 'text', text: summaryText }],
        structuredContent: data,
      };
    },
  );

  registerTool(
    'pr_review_autopilot_decision',
    {
      title: 'Update autopilot decision review status',
      description: 'App-only tool to mark an [autopilot] decision as approved, needs-review, or pending in notes/run-*.md.',
      inputSchema: {
        plan: z.string(),
        decisionId: z.string().min(1),
        status: z.enum(['approved', 'needs-review', 'pending']),
        note: z.string().optional(),
        journalFile: z.string().optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, decisionId, status, note, journalFile, workspaceDir, locale }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir, true);
      if ('error' in auth) return auth.error;
      const strings = uiStringsFor(locale);
      const result = await applyAutopilotDecisionReview({
        planDir: auth.resolvedPlan,
        workspaceDir: auth.workspaceFolder,
        decisionId,
        status,
        note,
        journalFile,
        strings,
        gitExec: options.gitExec,
      });
      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: result.error }],
          structuredContent: {
            code: result.code,
            error: result.error,
          },
        };
      }
      watcher.invalidate(auth.workspaceFolder);
      return {
        content: [{ type: 'text', text: `${result.updatedDecision.id}: ${result.updatedDecision.reviewStatus}` }],
        structuredContent: {
          ...result.data,
          updatedDecision: result.updatedDecision,
        },
      };
    },
  );

  registerTool(
    'show_plan_graph',
    {
      title: 'Plan Dependency Graph',
      description:
        'Render an interactive inline DAG of a plan showing phases, Blocked by edges, task statuses, and the critical path, with click-to-inspect and attach-to-chat.',
      inputSchema: {
        plan: z.string().optional().describe('Plan name or folder path under agent_plans/. Omit if there is only one active plan.'),
        workspaceDir: z.string().optional().describe('Workspace directory path containing agent_plans/.'),
        locale: z.string().optional().describe('Optional UI locale such as pt-BR or en.'),
        filterPhase: z.string().optional().describe('Optional phase directory or prefix (e.g. phase-3) to focus.'),
        includeDone: z.boolean().optional().describe('Whether to include done tasks (defaults to true).'),
      },
      _meta: toolMeta('show_plan_graph', { ui: { resourceUri: GRAPH_APP_URI } }),
    },
    async ({ plan, workspaceDir, locale, filterPhase, includeDone }) => {
      const target = await resolveTargetPlan(server, plan, workspaceDir);
      if ('error' in target) return target.error;

      const statusResult = await readStatus(nodeFiles, target.resolvedPlan);
      if ('error' in statusResult) {
        return {
          isError: true,
          content: [{ type: 'text', text: errorMessage(statusResult.error) }],
        };
      }

      const cleanLocale = locale?.trim();
      const strings = uiStringsFor(cleanLocale || statusResult.language);
      const payload = buildPlanGraphPayload({
        status: statusResult,
        planDir: target.resolvedPlan,
        workspaceDir: target.workspaceFolder,
        locale: strings.language,
        ...(filterPhase !== undefined ? { filterPhase } : {}),
        ...(includeDone !== undefined ? { includeDone } : {}),
      });
      const text = formatPlanGraphSummaryText(payload);
      if (screenDataInMeta) return screenResult(text, planGraphBrief(payload), payload);
      return {
        content: [{ type: 'text', text }],
        structuredContent: payload,
      };
    },
  );

  registerTool(
    'show_run_summary',
    {
      title: 'Autopilot Run Summary',
      description:
        'Render an interactive inline closing summary of an autopilot run showing before/after progress, [autopilot] decisions, owner pending items, unpushed commits, and local telemetry (models, escalation rate, duration).',
      inputSchema: {
        plan: z.string().optional().describe('Plan name or folder path under agent_plans/. Omit if there is only one active plan.'),
        workspaceDir: z.string().optional().describe('Workspace directory path containing agent_plans/.'),
        locale: z.string().optional().describe('Optional UI locale such as pt-BR or en.'),
      },
      _meta: toolMeta('show_run_summary', { ui: { resourceUri: RUN_SUMMARY_APP_URI } }),
    },
    async ({ plan, workspaceDir, locale }) => {
      const target = await resolveTargetPlan(server, plan, workspaceDir);
      if ('error' in target) return target.error;

      const cleanLocale = locale?.trim();
      const result = await buildRunSummaryPayload({
        planDir: target.resolvedPlan,
        workspaceDir: target.workspaceFolder,
        ...(cleanLocale ? { locale: cleanLocale, strings: uiStringsFor(cleanLocale) } : {}),
        gitExec: options.gitExec,
        decisionReview: !screensOnly,
      });
      if ('error' in result) {
        return {
          isError: true,
          content: [{ type: 'text', text: errorMessage(result.error) }],
        };
      }
      const text = formatRunSummaryText(result);
      if (screenDataInMeta) return screenResult(text, runSummaryBrief(result), result);
      return {
        content: [{ type: 'text', text }],
        structuredContent: result,
      };
    },
  );

  if (screensOnly) {
    registerTool(
      'show_human_task',
      {
        title: 'Human Task Steps',
        description:
          'Render inline the full goal, steps and Done when checklist of a human task (Type: human) of a plan, with the action that marks it done.',
        inputSchema: {
          plan: z.string().describe('Plan name or folder path under agent_plans/.'),
          id: z.string().describe('The ID of the human task, as its file and MAP.md write it.'),
          workspaceDir: z.string().optional().describe('Workspace directory path containing agent_plans/.'),
          locale: z.string().optional().describe('Optional UI locale such as pt-BR or en.'),
        },
        _meta: toolMeta('show_human_task', { ui: { resourceUri: HUMAN_TASK_APP_URI } }),
      },
      async ({ plan, id, workspaceDir, locale }) => {
        const target = await resolveTargetPlan(server, plan, workspaceDir);
        if ('error' in target) return target.error;
        const statusResult = await readStatus(nodeFiles, target.resolvedPlan);
        if ('error' in statusResult) {
          return { isError: true, content: [{ type: 'text', text: errorMessage(statusResult.error) }] };
        }
        const task = statusResult.tasks.find((t) => t.id === id.trim());
        const text = task ? ((await nodeFiles.read(join(target.resolvedPlan, task.file))) ?? '') : '';
        const cleanLocale = locale?.trim();
        const payload = buildHumanTaskPayload({
          status: statusResult,
          planDir: target.resolvedPlan,
          workspaceDir: target.workspaceFolder,
          id,
          text,
          locale: uiStringsFor(cleanLocale || statusResult.language).language,
        });
        if (isHumanTaskRefusal(payload)) return { isError: true, content: [{ type: 'text', text: payload.error }] };
        return screenResult(formatHumanTaskText(payload), humanTaskBrief(payload), payload);
      },
    );
  }

  extension.registerTools?.({ server, z, watcher, dataDir, resolveWorkspaceFolders, authorizePlanDir, loadPlans, readSnapshot });

  const origClose = server.close.bind(server);
  server.close = async () => {
    await extension.close?.();
    await watcher.close();
    await origClose();
  };
  server.server.onclose = () => {
    void extension.close?.();
    void watcher.close();
  };

  return {
    server,
    dataDir,
    workspaceStorePath,
    htmlPath,
    readSnapshot,
    syncResourceList: async () => {
      const { folders } = await resolveWorkspaceFolders(server);
      return resourceRegistry.syncResourceList(folders);
    },
    watcher,
  };
}
