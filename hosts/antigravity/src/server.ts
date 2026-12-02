import { realpathSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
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
import { nodeEnvironment, nodeFiles } from '../../../core/reader/src/node.ts';
import { ideasView, planView, type IdeaAction, type IdeasView, type PlanView } from '../../../core/panel/src/index.ts';
import { createConversationBridge, type ConversationBridge } from './bridge.ts';
import {
  createConversationServiceClient,
  readConversationConfigFromEnv,
  type ConversationServiceConfig,
  type ConversationServiceStatus,
} from './conversation-service.ts';
import { applyGiveUp, applyReopen, previewGiveUp, previewReopen, type EditFailure } from './plan-edits.ts';

const APP_URI = 'ui://plan-relay/panel.html';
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
  lockWaitMs?: number;
  conversationService?: ConversationServiceConfig;
  bridgeDir?: string;
  disableBridge?: boolean;
  env?: NodeJS.ProcessEnv;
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

function defaultLanguage(): string {
  const envLang = process.env.LC_ALL ?? process.env.LANG ?? 'en';
  return envLang.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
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
  updated: string;
  language: string;
  workspaceFolders: string[];
  recentWorkspaces: string[];
  environment: ReturnType<typeof environmentOf>;
  conversationService: ConversationServiceStatus;
}

export function isInside(parent: string, target: string): boolean {
  const rel = relative(resolve(parent), resolve(target));
  return rel !== '' && !rel.startsWith('..') && !rel.includes('..\\');
}

export function createPlanRelayServer(options: ServerOptions = {}) {
  const dataDir = options.dataDir ?? parseArg('--data_dir=') ?? process.env.PLAN_RELAY_DATA_DIR ?? join(process.cwd(), '.plan-relay-data');
  const defaultWorkspace = options.defaultWorkspace ?? parseArg('--workspace=') ?? process.env.PLAN_RELAY_WORKSPACE;
  const htmlPath = options.htmlPath ?? parseArg('--html=') ?? process.env.PLAN_RELAY_APP_HTML ?? join(scriptDir, 'panel.html');
  const workspaceStorePath = join(dataDir, 'workspace.json');
  const projectsStorePath = join(dataDir, 'projects.json');
  const useStaticConfig = options.conversationService !== undefined && options.bridgeDir === undefined;
  const bridge: ConversationBridge | undefined =
    useStaticConfig || options.disableBridge
      ? undefined
      : createConversationBridge({ ...(options.bridgeDir ? { bridgeDir: options.bridgeDir } : {}), projectsStorePath });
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

  async function resolveWorkspaceFolders(server: McpServer, explicit?: string): Promise<{ folders: string[]; recent: string[] }> {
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

  function uiStringsFor(locale?: string) {
    const lang = locale && locale.trim().length > 0 ? locale : defaultLanguage();
    return stringsFor(lang);
  }

  async function authorizePlanDir(
    server: McpServer,
    plan: string,
    workspaceDir?: string,
  ): Promise<
    { resolvedPlan: string; workspaceFolder: string } | { error: { isError: true; content: Array<{ type: 'text'; text: string }> } }
  > {
    const { folders } = await resolveWorkspaceFolders(server, workspaceDir);
    const resolvedPlan = resolve(plan);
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
  ): Promise<{
    payload: SnapshotPayload;
    summary: string;
  }> {
    const strings = uiStringsFor(locale);
    const { folders, recent } = await resolveWorkspaceFolders(server, workspaceDir);
    const [loadedPlans, loadedIdeas, conversationService]: [LoadedPlan[], DiscoveredIdea[], ConversationServiceStatus] = await Promise.all([
      loadPlans(folders),
      discoverIdeas(nodeFiles, folders),
      convClient.listActive(folders[0]),
    ]);
    const now = new Date();
    const plans = loadedPlans.map((p) => planView(p, now, strings));
    const ideas = ideasView(loadedIdeas, SUPPORTED_IDEA_ACTIONS);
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
        `ConversationService: available (${conversationService.active.length} active, projectId=${conversationService.hasProjectId ? 'yes' : 'no'})`,
      );
    } else {
      lines.push(
        `ConversationService: unavailable (${conversationService.reason ?? 'unknown'}, address=${conversationService.hasAddress ? 'yes' : 'no'}, token=${conversationService.hasToken ? 'yes' : 'no'}, projectId=${conversationService.hasProjectId ? 'yes' : 'no'})`,
      );
    }

    return {
      payload: {
        plans,
        ideas,
        updated,
        language: strings.language,
        workspaceFolders: folders,
        recentWorkspaces: recent,
        environment,
        conversationService,
      },
      summary: lines.join('\n'),
    };
  }

  const server = new McpServer({ name: 'plan-relay', version: '0.1.0' }, { capabilities: { resources: {}, tools: {} } });

  server.registerResource(
    'plan-relay-panel',
    APP_URI,
    {
      title: 'Plan Relay Panel',
      description: 'Interactive Plan Relay control panel',
      mimeType: APP_MIME,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => {
      const html = await readFile(htmlPath, 'utf8');
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: APP_MIME,
            text: html,
          },
        ],
      };
    },
  );

  server.registerTool(
    'open_plan_relay',
    {
      title: 'Plan Relay',
      description:
        'Open the Plan Relay control panel showing all plans, phases, tasks, and ideas in the workspace. Pass workspaceDir with the active repository root path.',
      inputSchema: {
        workspaceDir: z.string().optional().describe('Workspace directory path containing agent_plans/.'),
        locale: z.string().optional().describe('Optional UI locale such as pt-BR or en.'),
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
    async ({ workspaceDir, locale }) => {
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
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
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ workspaceDir, locale }) => {
      const { payload, summary } = await readSnapshot(server, workspaceDir, locale);
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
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
      description: 'App-only tool to turn a plan-relative file or idea path into a file:// URI.',
      inputSchema: {
        plan: z.string().optional(),
        file: z.string().optional(),
        idea: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    ({ plan, file, idea }) => {
      let target: string | undefined;
      if (idea) {
        target = resolve(idea);
      } else if (plan && file) {
        const candidate = resolve(plan, file);
        if (isInside(plan, candidate)) {
          target = candidate;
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
        ? `ConversationService active (${status.active.length} running)`
        : `ConversationService unavailable (${status.reason ?? 'unknown'})`;
      return {
        content: [{ type: 'text', text }],
        structuredContent: { ...status },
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

  const origClose = server.close.bind(server);
  server.close = async () => {
    await bridge?.close();
    await origClose();
  };
  server.server.onclose = () => {
    void bridge?.close();
  };

  return { server, dataDir, workspaceStorePath, htmlPath, readSnapshot, bridge };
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
