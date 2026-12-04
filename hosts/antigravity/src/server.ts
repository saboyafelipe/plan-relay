import { realpathSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { stringsFor } from '../../../core/i18n/src/index.ts';
import {
  discover,
  discoverIdeas,
  environmentOf,
  errorMessage,
  generalChecks,
  readerError,
  readStatus,
  type DiscoveredIdea,
  type PlanStatus,
  type ReaderError,
} from '../../../core/reader/src/index.ts';
import { createIdea, nodeEnvironment, nodeFiles, readPlanInbox } from '../../../core/reader/src/node.ts';
import {
  ideasView,
  ownerInboxView,
  planView,
  type IdeaAction,
  type IdeasView,
  type OwnerInboxView,
  type PlanView,
} from '../../../core/panel/src/index.ts';
import { createConversationBridge, type ConversationBridge } from './bridge.ts';
import {
  conversationGroupIdFor,
  conversationTagsFor,
  conversationTitleFor,
  createConversationServiceClient,
  readConversationConfigFromEnv,
  type ConversationAnnotations,
  type ConversationServiceConfig,
  type ConversationServiceStatus,
} from './conversation-service.ts';
import { collectDiagnostics, formatDiagnosticsSummary, type ExecProbe } from './diagnostics.ts';
import {
  applyGiveUp,
  applyReopen,
  applyResolveDecision,
  applyUpdateHuman,
  previewGiveUp,
  previewReopen,
  type EditFailure,
} from './plan-edits.ts';
import { buildPlanGraphPayload, formatPlanGraphSummaryText } from './plan-graph.ts';
import { isInside, registerPlanRelayResources } from './resources.ts';
import { applyAutopilotDecisionReview, readRunReview, type GitExec } from './run-review.ts';
import { buildRunSummaryPayload, formatRunSummaryText } from './run-summary.ts';
import { readPlanRelaySidecars, type SidecarsSnapshot } from './sidecars.ts';
import { createPlanWatcher, type PlanWatcher } from './watcher.ts';

export { isInside };

const APP_URI = 'ui://plan-relay/panel.html';
const GRAPH_APP_URI = 'ui://plan-relay/graph.html';
const RUN_SUMMARY_APP_URI = 'ui://plan-relay/run-summary.html';
const APP_MIME = 'text/html;profile=mcp-app';
const SUPPORTED_IDEA_ACTIONS: readonly IdeaAction[] = ['refine', 'map', 'open', 'new'];

interface LoadedPlanBase {
  workspaceFolder: string;
  name: string;
  folder: string;
}

type LoadedPlan = (LoadedPlanBase & { status: PlanStatus }) | (LoadedPlanBase & { error: ReaderError });

export interface WorkspaceStore {
  active?: string;
  recent: string[];
}

export interface ServerOptions {
  dataDir?: string;
  defaultWorkspace?: string;
  htmlPath?: string;
  graphHtmlPath?: string;
  runSummaryHtmlPath?: string;
  lockWaitMs?: number;
  conversationService?: ConversationServiceConfig;
  bridgeDir?: string;
  disableBridge?: boolean;
  watchDebounceMs?: number;
  env?: NodeJS.ProcessEnv;
  diagnosticsEnv?: NodeJS.ProcessEnv;
  diagnosticsPlatform?: NodeJS.Platform;
  diagnosticsProbe?: ExecProbe;
  gitExec?: GitExec;
  pluginVersion?: string;
  pluginManifestPath?: string;
  configDir?: string;
  sidecarsDir?: string;
  userConfigPath?: string;
}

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
        return 'error' in result ? { ...base, error: result.error } : { ...base, status: result };
      } catch (e) {
        return { ...base, error: readerError('exception', errorMessage(e)) };
      }
    }),
  );
}

interface SnapshotPayload {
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
  conversationService: ConversationServiceStatus;
  automations: SidecarsSnapshot;
  focusPlan?: string;
  focusTaskId?: string;
  tab?: 'plans' | 'ideas';
}

export function createPlanRelayServer(options: ServerOptions = {}) {
  const dataDir = options.dataDir ?? parseArg('--data_dir=') ?? process.env.PLAN_RELAY_DATA_DIR ?? join(process.cwd(), '.plan-relay-data');
  const defaultWorkspace = options.defaultWorkspace ?? parseArg('--workspace=') ?? process.env.PLAN_RELAY_WORKSPACE;
  const htmlPath = options.htmlPath ?? parseArg('--html=') ?? process.env.PLAN_RELAY_APP_HTML ?? join(scriptDir, 'panel.html');
  const graphHtmlPath =
    options.graphHtmlPath ?? parseArg('--graph-html=') ?? process.env.PLAN_RELAY_GRAPH_HTML ?? join(dirname(htmlPath), 'graph.html');
  const runSummaryHtmlPath =
    options.runSummaryHtmlPath ??
    parseArg('--run-summary-html=') ??
    process.env.PLAN_RELAY_RUN_SUMMARY_HTML ??
    join(dirname(htmlPath), 'run-summary.html');
  const workspaceStorePath = join(dataDir, 'workspace.json');
  const projectsStorePath = join(dataDir, 'projects.json');
  const useStaticConfig = options.conversationService !== undefined && options.bridgeDir === undefined;
  const bridge: ConversationBridge | undefined =
    useStaticConfig || options.disableBridge
      ? undefined
      : createConversationBridge({ ...(options.bridgeDir ? { bridgeDir: options.bridgeDir } : {}), projectsStorePath });
  const watcher: PlanWatcher = createPlanWatcher({
    ...(options.watchDebounceMs !== undefined ? { debounceMs: options.watchDebounceMs } : {}),
  });
  bridge?.onRefresh((workspaceDir) => {
    watcher.invalidate(workspaceDir);
  });
  let lastResolvedFolders: string[] = [];
  const convClient = useStaticConfig
    ? createConversationServiceClient(options.conversationService)
    : createConversationServiceClient((targetWorkspaceDir) => {
        const envCfg = readConversationConfigFromEnv(options.env ?? process.env);
        const bridgeCfg = bridge?.getCredentials(targetWorkspaceDir) ?? {};
        return {
          address: bridgeCfg.address ?? envCfg.address,
          token: bridgeCfg.token ?? envCfg.token,
          projectId: bridgeCfg.projectId ?? envCfg.projectId,
          timeoutMs: options.conversationService?.timeoutMs,
          fetchImpl: options.conversationService?.fetchImpl,
        };
      });

  async function resolveWorkspaceFoldersRaw(server: McpServer, explicit?: string): Promise<{ folders: string[]; recent: string[] }> {
    const store = await readWorkspaceStore(workspaceStorePath);

    if (explicit && explicit.trim().length > 0) {
      const resolved = resolve(explicit.trim());
      if (await isDirectory(resolved)) {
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
    watcher.syncWorkspaces(resolved.folders);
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

  function loadSidecars(): Promise<SidecarsSnapshot> {
    return readPlanRelaySidecars({
      configDir: options.configDir,
      sidecarsDir: options.sidecarsDir,
      userConfigPath: options.userConfigPath,
      env: options.env ?? process.env,
    });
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
    const [loadedPlans, loadedIdeas, conversationService, automations]: [
      LoadedPlan[],
      DiscoveredIdea[],
      ConversationServiceStatus,
      SidecarsSnapshot,
    ] = await Promise.all([loadPlans(folders), discoverIdeas(nodeFiles, folders), convClient.listActive(folders[0]), loadSidecars()]);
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
    if (conversationService.available) {
      lines.push(
        `ConversationService: available (${conversationService.active.length} active, ${conversationService.recent.length} recent, projectId=${conversationService.hasProjectId ? 'yes' : 'no'})`,
      );
    } else {
      lines.push(
        `ConversationService: unavailable (${conversationService.reason ?? 'unknown'}, address=${conversationService.hasAddress ? 'yes' : 'no'}, token=${conversationService.hasToken ? 'yes' : 'no'}, projectId=${conversationService.hasProjectId ? 'yes' : 'no'})`,
      );
    }

    if (automations.items.length > 0) {
      lines.push(`Automations: ${automations.items.length} Plan Relay sidecar(s)`);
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
        conversationService,
        automations,
      },
      summary: lines.join('\n'),
    };
  }

  const server = new McpServer({ name: 'plan-relay', version: '0.1.0' }, { capabilities: { resources: {}, tools: {} } });

  function registerUiResource(name: string, uri: string, title: string, description: string, filePath: string): void {
    server.registerResource(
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
  }

  registerUiResource('plan-relay-panel', APP_URI, 'Plan Relay Panel', 'Interactive Plan Relay control panel', htmlPath);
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

  const resourceRegistry = registerPlanRelayResources(server, async () => (await resolveWorkspaceFolders(server)).folders);

  server.registerTool(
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
        tab: z.enum(['plans', 'ideas']).optional().describe("Optional tab to activate ('plans' or 'ideas')."),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Plan Relay' },
            { type: 'global', title: 'Plan Relay' },
          ],
        },
      },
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
    'pr_diagnostics',
    {
      title: 'Read Plan Relay diagnostics',
      description: 'App-only tool to inspect bridge status, local CLI dependencies, plugin version, and customization link.',
      inputSchema: {
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ workspaceDir }) => {
      const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
      const conversationService = await convClient.listActive(folders[0]);
      const diagnostics = await collectDiagnostics({
        scriptDir,
        env: options.diagnosticsEnv ?? process.env,
        platform: options.diagnosticsPlatform,
        bridgeListening: Boolean(bridge?.listening),
        bridgePipePath: bridge?.pipePath,
        conversationService,
        pluginVersion: options.pluginVersion,
        pluginManifestPath: options.pluginManifestPath,
        execProbe: options.diagnosticsProbe,
      });
      return {
        content: [{ type: 'text', text: formatDiagnosticsSummary(diagnostics) }],
        structuredContent: diagnostics,
      };
    },
  );

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
    'pr_conversations_status',
    {
      title: 'Read live ConversationService status',
      description: 'App-only tool to list active Plan Relay sessions from Antigravity ConversationService.',
      inputSchema: {
        workspaceDir: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ workspaceDir }) => {
      const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
      const status = await convClient.listActive(folders[0]);
      const text = status.available
        ? `ConversationService active (${status.active.length} running, ${status.recent.length} recent)`
        : `ConversationService unavailable (${status.reason ?? 'unknown'})`;
      return {
        content: [{ type: 'text', text }],
        structuredContent: { ...status },
      };
    },
  );

  server.registerTool(
    'pr_sidecars_status',
    {
      title: 'Read Plan Relay scheduled automations',
      description: 'App-only tool to inspect Plan Relay scheduled sidecars from ~/.gemini/config/sidecars/ in read-only mode.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      const sidecars = await loadSidecars();
      const text = sidecars.available ? `Plan Relay sidecars: ${sidecars.items.length} found` : 'Plan Relay sidecars directory not found';
      return {
        content: [{ type: 'text', text }],
        structuredContent: sidecars,
      };
    },
  );

  server.registerTool(
    'pr_annotate_conversation',
    {
      title: 'Annotate Plan Relay conversation',
      description:
        'Label, tag, group by plan, and optionally pin an Antigravity conversation in ConversationService after claiming a task or starting a pilot run.',
      inputSchema: {
        plan: z.string().describe('Plan name or folder path under agent_plans/.'),
        taskId: z.string().optional().describe('Claimed task ID. Omit for a /plan-relay:run conductor conversation.'),
        conversationId: z.string().optional().describe('Conversation ID (from session context or ANTIGRAVITY_CONVERSATION_ID).'),
        pinned: z.boolean().optional().describe('Whether to pin the conversation. Defaults to true when taskId is omitted (pilot run).'),
        workspaceDir: z.string().optional().describe('Workspace directory containing agent_plans/.'),
      },
    },
    async ({ plan, taskId, conversationId, pinned, workspaceDir }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir, true);
      if ('error' in auth) return auth.error;

      const statusResult = await readStatus(nodeFiles, auth.resolvedPlan);
      if ('error' in statusResult) {
        return {
          isError: true,
          content: [{ type: 'text', text: errorMessage(statusResult.error) }],
        };
      }

      const planName = basename(auth.resolvedPlan);
      const cleanTaskId = taskId?.trim();
      let matchedTask: { id: string; title: string } | undefined;
      if (cleanTaskId) {
        const task = statusResult.tasks.find((t) => t.id === cleanTaskId);
        if (!task) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Task not found: ${cleanTaskId}` }],
          };
        }
        matchedTask = { id: task.id, title: task.title };
      }

      const title = conversationTitleFor(planName, matchedTask);
      const tags = conversationTagsFor(planName, matchedTask?.id);
      const conversationGroupId = conversationGroupIdFor(planName);
      const resolvedPinned = pinned !== undefined ? pinned : matchedTask ? undefined : true;

      const rawEnvConv = (options.env ?? process.env).ANTIGRAVITY_CONVERSATION_ID;
      const cleanEnvConv =
        typeof rawEnvConv === 'string' && rawEnvConv.trim().length > 0 && !/^\$\{[A-Z0-9_]+\}$/.test(rawEnvConv.trim())
          ? rawEnvConv.trim()
          : undefined;
      const targetConversationId = (conversationId?.trim() || undefined) ?? cleanEnvConv;

      if (!targetConversationId) {
        return {
          content: [{ type: 'text', text: 'Skipped conversation annotation: missing conversationId.' }],
          structuredContent: {
            updated: false,
            reason: 'missing_conversation_id',
            plan: planName,
            ...(matchedTask ? { taskId: matchedTask.id } : {}),
            title,
            tags,
            conversationGroupId,
          },
        };
      }

      const annotations: ConversationAnnotations = {
        title,
        tags,
        conversationGroupId,
        ...(resolvedPinned !== undefined ? { pinned: resolvedPinned } : {}),
      };
      const updated = await convClient.updateConversation(targetConversationId, annotations, auth.workspaceFolder);
      if (!updated.ok) {
        return {
          content: [{ type: 'text', text: `ConversationService annotation skipped (${updated.error})` }],
          structuredContent: {
            updated: false,
            reason: updated.reason,
            error: updated.error,
            conversationId: targetConversationId,
            plan: planName,
            ...(matchedTask ? { taskId: matchedTask.id } : {}),
          },
        };
      }

      return {
        content: [{ type: 'text', text: `Annotated conversation ${updated.conversation.id}: ${title}` }],
        structuredContent: {
          updated: true,
          conversationId: updated.conversation.id,
          plan: planName,
          ...(matchedTask ? { taskId: matchedTask.id } : {}),
          title,
          tags,
          conversationGroupId,
          ...(resolvedPinned !== undefined ? { pinned: resolvedPinned } : {}),
        },
      };
    },
  );

  server.registerTool(
    'pr_archive_conversation',
    {
      title: 'Archive Antigravity conversation',
      description: 'App-only tool to archive a single Antigravity conversation on explicit user action.',
      inputSchema: {
        conversationId: z.string().min(1),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ conversationId, workspaceDir, locale }) => {
      const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
      const updated = await convClient.updateConversation(conversationId, { archived: true }, folders[0]);
      if (!updated.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: updated.error }],
          structuredContent: {
            archived: false,
            reason: updated.reason,
            error: updated.error,
          },
        };
      }
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          ...payload,
          archivedConversationId: updated.conversation.id,
        },
      };
    },
  );

  server.registerTool(
    'pr_archive_completed_conversations',
    {
      title: 'Archive completed Plan Relay conversations',
      description: 'App-only tool to archive idle Antigravity conversations belonging to done tasks on explicit user action.',
      inputSchema: {
        plan: z.string().optional(),
        workspaceDir: z.string().optional(),
        locale: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, workspaceDir, locale }) => {
      let targetPlanName: string | undefined;
      let resolvedWorkspace = workspaceDir;
      if (plan && plan.trim().length > 0) {
        const auth = await authorizePlanDir(server, plan, workspaceDir, true);
        if ('error' in auth) return auth.error;
        targetPlanName = basename(auth.resolvedPlan);
        resolvedWorkspace = auth.workspaceFolder;
      }

      const { folders } = await resolveWorkspaceFolders(server, resolvedWorkspace);
      const [loadedPlans, status] = await Promise.all([loadPlans(folders), convClient.listActive(folders[0])]);
      if (!status.available) {
        return {
          isError: true,
          content: [{ type: 'text', text: status.error ?? `ConversationService unavailable (${status.reason ?? 'unknown'})` }],
          structuredContent: {
            archivedIds: [],
            reason: status.reason,
            error: status.error,
          },
        };
      }

      const doneKeys = new Set<string>();
      for (const loaded of loadedPlans) {
        if (!('status' in loaded)) continue;
        if (targetPlanName && loaded.name !== targetPlanName) continue;
        for (const task of loaded.status.tasks) {
          if (task.group === 'done') {
            doneKeys.add(`${loaded.name}\u0000${task.id}`);
          }
        }
      }

      const candidates = status.recent.filter(
        (session) =>
          session.kind === 'task' &&
          Boolean(session.taskId) &&
          !session.archived &&
          session.runState !== 'RUN_STATE_RUNNING' &&
          session.runState !== 'RUN_STATE_CANCELLING' &&
          (!targetPlanName || session.plan === targetPlanName) &&
          doneKeys.has(`${session.plan}\u0000${session.taskId}`),
      );

      const archivedIds: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      for (const session of candidates) {
        const res = await convClient.updateConversation(session.id, { archived: true }, folders[0]);
        if (res.ok) archivedIds.push(session.id);
        else failed.push({ id: session.id, error: res.error });
      }

      if (archivedIds.length === 0 && failed.length > 0) {
        return {
          isError: true,
          content: [{ type: 'text', text: failed[0]!.error }],
          structuredContent: {
            archivedIds,
            failed,
          },
        };
      }

      const { payload, summary } = await readSnapshot(server, resolvedWorkspace, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          ...payload,
          archivedIds,
          failed,
        },
      };
    },
  );

  server.registerTool(
    'pr_start_conversation',
    {
      title: 'Start background Antigravity conversation',
      description: 'App-only tool to launch a plan or task in a new Antigravity conversation with tier-mapped model and tags.',
      inputSchema: {
        plan: z.string(),
        taskId: z.string().optional(),
        prompt: z.string().min(1),
        title: z.string().optional(),
        workspaceDir: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ plan, taskId, prompt, title, workspaceDir }) => {
      const auth = await authorizePlanDir(server, plan, workspaceDir);
      if ('error' in auth) return auth.error;

      const statusResult = await readStatus(nodeFiles, auth.resolvedPlan);
      if ('error' in statusResult) {
        return {
          isError: true,
          content: [{ type: 'text', text: errorMessage(statusResult.error) }],
        };
      }

      const planName = basename(auth.resolvedPlan);
      let tier: string | undefined;
      let resolvedTitle = title?.trim();
      if (taskId) {
        const task = statusResult.tasks.find((t) => t.id === taskId);
        if (!task) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Task not found: ${taskId}` }],
          };
        }
        tier = task.tier;
        if (!resolvedTitle) resolvedTitle = `${task.id} — ${task.title} (${planName})`;
      } else {
        tier = 'senior';
        if (!resolvedTitle) resolvedTitle = `Run ${planName}`;
      }

      const created = await convClient.createConversation({
        planName,
        ...(taskId ? { taskId } : {}),
        tier,
        prompt,
        title: resolvedTitle,
        workspaceDir: auth.workspaceFolder,
      });

      if (!created.ok) {
        return {
          content: [{ type: 'text', text: created.error }],
          structuredContent: {
            started: false,
            fallback: 'clipboard',
            reason: created.reason,
            error: created.error,
          },
        };
      }

      return {
        content: [{ type: 'text', text: `Started ${created.model} session ${created.conversationId}` }],
        structuredContent: {
          started: true,
          conversationId: created.conversationId,
          model: created.model,
          tags: created.tags,
          runState: created.runState,
          plan: planName,
          ...(taskId ? { taskId } : {}),
        },
      };
    },
  );

  server.registerTool(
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

  server.registerTool(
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

  server.registerTool(
    'show_plan_graph',
    {
      title: 'Plan Dependency Graph',
      description:
        'Render an interactive inline DAG of a plan showing phases, Blocked by edges, task statuses, and the critical path, with click-to-inspect and attach-to-chat via resource_link.',
      inputSchema: {
        plan: z.string().optional().describe('Plan name or folder path under agent_plans/. Omit if there is only one active plan.'),
        workspaceDir: z.string().optional().describe('Workspace directory path containing agent_plans/.'),
        locale: z.string().optional().describe('Optional UI locale such as pt-BR or en.'),
        filterPhase: z.string().optional().describe('Optional phase directory or prefix (e.g. phase-3) to focus.'),
        includeDone: z.boolean().optional().describe('Whether to include done tasks (defaults to true).'),
      },
      _meta: {
        ui: { resourceUri: GRAPH_APP_URI },
      },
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
      return {
        content: [{ type: 'text', text: formatPlanGraphSummaryText(payload) }],
        structuredContent: payload,
      };
    },
  );

  server.registerTool(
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
      _meta: {
        ui: { resourceUri: RUN_SUMMARY_APP_URI },
      },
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
      });
      if ('error' in result) {
        return {
          isError: true,
          content: [{ type: 'text', text: errorMessage(result.error) }],
        };
      }
      return {
        content: [{ type: 'text', text: formatRunSummaryText(result) }],
        structuredContent: result,
      };
    },
  );

  const origClose = server.close.bind(server);
  server.close = async () => {
    await bridge?.close();
    await watcher.close();
    await origClose();
  };
  server.server.onclose = () => {
    void bridge?.close();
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
    bridge,
    watcher,
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(entry) === resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  const { server } = createPlanRelayServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
