import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorMessage, readStatus } from '../../../core/reader/src/index.ts';
import { nodeFiles } from '../../../core/reader/src/node.ts';
import type { HistoryInput } from '../../../core/panel/src/index.ts';
import {
  createMcpAppServer,
  StdioServerTransport,
  type McpAppServerOptions,
  type ServerApi,
  type ServerExtension,
} from '../../mcp-app/src/server/index.ts';
import { createConversationBridge, type ConversationBridge } from './bridge.ts';
import {
  conversationGroupIdFor,
  conversationTagsFor,
  conversationTitleFor,
  createConversationServiceClient,
  readConversationConfigFromEnv,
  type ConversationAnnotations,
  type ConversationServiceClient,
  type ConversationServiceConfig,
  type ConversationServiceStatus,
} from './conversation-service.ts';
import { collectDiagnostics, formatDiagnosticsSummary, type ExecProbe } from './diagnostics.ts';
import { loadHistory } from './history.ts';
import { readPlanRelaySidecars, type SidecarsSnapshot } from './sidecars.ts';

export { isInside, readWorkspaceStore, saveActiveWorkspace, type WorkspaceStore } from '../../mcp-app/src/server/index.ts';

export interface ServerOptions extends McpAppServerOptions {
  conversationService?: ConversationServiceConfig;
  bridgeDir?: string;
  disableBridge?: boolean;
  diagnosticsEnv?: NodeJS.ProcessEnv;
  diagnosticsPlatform?: NodeJS.Platform;
  diagnosticsProbe?: ExecProbe;
  pluginVersion?: string;
  pluginManifestPath?: string;
  configDir?: string;
  sidecarsDir?: string;
  userConfigPath?: string;
}

const scriptDir = dirname(fileURLToPath(import.meta.url));

/** The Antigravity part of the server: the ConversationService bridge and client, the sidecars, and the Google-only tools. */
function antigravityExtension(
  options: ServerOptions,
  bridge: ConversationBridge | undefined,
  convClient: ConversationServiceClient,
): ServerExtension {
  function loadSidecars(): Promise<SidecarsSnapshot> {
    return readPlanRelaySidecars({
      configDir: options.configDir,
      sidecarsDir: options.sidecarsDir,
      userConfigPath: options.userConfigPath,
      env: options.env ?? process.env,
    });
  }

  return {
    async snapshotExtras({ folders }) {
      const [conversationService, automations, history]: [ConversationServiceStatus, SidecarsSnapshot, HistoryInput[]] = await Promise.all([
        convClient.listActive(folders[0]),
        loadSidecars(),
        loadHistory(folders),
      ]);
      return { conversationService, automations, history };
    },

    summaryLines(extras) {
      const conversationService = extras.conversationService as ConversationServiceStatus;
      const automations = extras.automations as SidecarsSnapshot;
      const lines: string[] = [];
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
      return lines;
    },

    toolMeta(tool) {
      if (tool !== 'open_plan_relay') return undefined;
      return {
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Plan Relay' },
            { type: 'global', title: 'Plan Relay' },
          ],
        },
      };
    },

    async close() {
      await bridge?.close();
    },

    registerTools(api: ServerApi) {
      const { server, z, resolveWorkspaceFolders, authorizePlanDir, loadPlans, readSnapshot } = api;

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
          const text = sidecars.available
            ? `Plan Relay sidecars: ${sidecars.items.length} found`
            : 'Plan Relay sidecars directory not found';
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
            pinned: z
              .boolean()
              .optional()
              .describe('Whether to pin the conversation. Defaults to true when taskId is omitted (pilot run).'),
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
    },
  };
}

export function createPlanRelayServer(options: ServerOptions = {}) {
  let bridge: ConversationBridge | undefined;
  const instance = createMcpAppServer({ defaultHtmlDir: scriptDir, ...options }, ({ dataDir, watcher }) => {
    const projectsStorePath = join(dataDir, 'projects.json');
    const useStaticConfig = options.conversationService !== undefined && options.bridgeDir === undefined;
    bridge =
      useStaticConfig || options.disableBridge
        ? undefined
        : createConversationBridge({ ...(options.bridgeDir ? { bridgeDir: options.bridgeDir } : {}), projectsStorePath });
    bridge?.onRefresh((workspaceDir) => {
      watcher.invalidate(workspaceDir);
    });
    const liveBridge = bridge;
    const convClient = useStaticConfig
      ? createConversationServiceClient(options.conversationService)
      : createConversationServiceClient((targetWorkspaceDir) => {
          const envCfg = readConversationConfigFromEnv(options.env ?? process.env);
          const bridgeCfg = liveBridge?.getCredentials(targetWorkspaceDir) ?? {};
          return {
            address: bridgeCfg.address ?? envCfg.address,
            token: bridgeCfg.token ?? envCfg.token,
            projectId: bridgeCfg.projectId ?? envCfg.projectId,
            timeoutMs: options.conversationService?.timeoutMs,
            fetchImpl: options.conversationService?.fetchImpl,
          };
        });
    return antigravityExtension(options, liveBridge, convClient);
  });
  return { ...instance, bridge };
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
