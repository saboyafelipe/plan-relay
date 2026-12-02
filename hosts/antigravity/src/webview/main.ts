import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod/v4';
import { stringsFor, type Strings as CoreStrings } from '../../../../core/i18n/src/index.ts';
import {
  bindPanel,
  type EnvironmentInput,
  type HostChannel,
  type HostMessage,
  type IdeasView,
  type PlanView,
  type Saved,
  type WebviewMessage,
} from '../../../../core/panel/src/index.ts';
import type { GiveUpPreview } from '../../../../core/reader/src/index.ts';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import {
  createLiveSessionsManager,
  dispatchActionPrompt,
  type LiveConversationServiceSnapshot,
  type LiveSessionsManager,
} from './live-sessions.ts';
import { confirmDeletePlan, confirmGiveUp, confirmReopen, showRefusalDialog, type ReopenTaskItem } from './modal.ts';
import { createModelContextManager, hasModelContextCapability, type ModelContextManager } from './model-context.ts';

interface Snapshot {
  plans: PlanView[];
  ideas?: IdeasView;
  updated: string;
  language?: string;
  workspaceFolders?: string[];
  recentWorkspaces?: string[];
  environment?: EnvironmentInput;
  conversationService?: LiveConversationServiceSnapshot;
}

type BarStrings = typeof barEn;
const BAR_TABLES = { 'pt-BR': barPtBR, en: barEn } as const;
const CUSTOM_WORKSPACE_VALUE = '__custom__';

const ToggleAuxPaneResult = z.object({ isError: z.boolean().optional() }).loose();

const app = new App({ name: 'Plan Relay', version: '0.1.0' }, {});

let latestSnapshot: Snapshot | undefined;
let activeWorkspaceDir: string | undefined;
let cachedSaved: unknown = undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let inFlightRefresh = false;
let modalActionPending = false;
let manualWorkspaceMode = false;
let lastRefreshAt = 0;
let canUpdateModelContext = false;
let modelContextManager: ModelContextManager | undefined;
let liveSessionsManager: LiveSessionsManager | undefined;
const listeners = new Set<(message: unknown) => void>();

function emit(message: HostMessage): void {
  for (const listener of listeners) listener(message);
}

function applyTheme(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function asSnapshot(raw: unknown): Snapshot | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.plans) || typeof obj.updated !== 'string') return undefined;
  return obj as unknown as Snapshot;
}

function barStringsFor(lang: string): BarStrings {
  return lang.toLowerCase().startsWith('pt') ? BAR_TABLES['pt-BR'] : BAR_TABLES.en;
}

function applyBarLabels(lang: string): void {
  const labels = barStringsFor(lang);
  const select = document.getElementById('ag-workspace-select');
  if (select) select.setAttribute('aria-label', labels['workspace.selectLabel']);
  const editBtn = document.getElementById('ag-workspace-edit');
  if (editBtn) {
    editBtn.setAttribute('title', labels['workspace.editTitle']);
    editBtn.setAttribute('aria-label', labels['workspace.editTitle']);
  }
  const input = document.getElementById('ag-workspace-input');
  if (input) input.setAttribute('aria-label', labels['workspace.pathLabel']);
  const openBtn = document.getElementById('ag-workspace-btn');
  if (openBtn) openBtn.textContent = labels['workspace.open'];
  const cancelBtn = document.getElementById('ag-workspace-cancel');
  if (cancelBtn) cancelBtn.textContent = labels['workspace.cancel'];
  const newSessionWrap = document.getElementById('ag-new-session-wrap');
  if (newSessionWrap) newSessionWrap.setAttribute('title', labels['workspace.newSessionTitle']);
  const newSessionLabel = document.getElementById('ag-new-session-label');
  if (newSessionLabel) newSessionLabel.textContent = labels['workspace.newSession'];
  const loadingEl = document.getElementById('ag-loading');
  if (loadingEl) loadingEl.textContent = labels['workspace.loading'];
}

function workspaceLabel(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  const base = parts.pop() ?? dir;
  return base === dir ? dir : `${base} — ${dir}`;
}

function setWorkspaceMode(manual: boolean, focusInput = false): void {
  manualWorkspaceMode = manual;
  const select = document.getElementById('ag-workspace-select') as HTMLSelectElement | null;
  const editBtn = document.getElementById('ag-workspace-edit') as HTMLButtonElement | null;
  const input = document.getElementById('ag-workspace-input') as HTMLInputElement | null;
  const openBtn = document.getElementById('ag-workspace-btn') as HTMLButtonElement | null;
  const cancelBtn = document.getElementById('ag-workspace-cancel') as HTMLButtonElement | null;
  if (!select || !editBtn || !input || !openBtn || !cancelBtn) return;

  const hasOptions = select.options.length > 1 || (select.options.length === 1 && select.options[0]?.value !== CUSTOM_WORKSPACE_VALUE);
  const showManual = manual || !hasOptions;
  select.hidden = showManual;
  editBtn.hidden = showManual;
  input.hidden = !showManual;
  openBtn.hidden = !showManual;
  cancelBtn.hidden = !showManual || !hasOptions;

  if (showManual && focusInput) {
    if (activeWorkspaceDir) input.value = activeWorkspaceDir;
    input.focus();
    input.select();
  }
}

function syncWorkspaceBar(snap: Snapshot, forceSelectSync = false): void {
  const labels = barStringsFor(snap.language ?? currentLocale());
  const current = snap.workspaceFolders?.[0];
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const dir of [...(current ? [current] : []), ...(snap.recentWorkspaces ?? [])]) {
    if (dir && !seen.has(dir)) {
      seen.add(dir);
      entries.push(dir);
    }
  }

  const select = document.getElementById('ag-workspace-select') as HTMLSelectElement | null;
  if (select && (forceSelectSync || document.activeElement !== select)) {
    const opts = entries.map((dir) => {
      const opt = document.createElement('option');
      opt.value = dir;
      opt.textContent = workspaceLabel(dir);
      opt.title = dir;
      return opt;
    });
    const customOpt = document.createElement('option');
    customOpt.value = CUSTOM_WORKSPACE_VALUE;
    customOpt.textContent = labels['workspace.other'];
    opts.push(customOpt);
    select.replaceChildren(...opts);
    if (current) {
      select.value = current;
      select.title = current;
    }
  }

  const input = document.getElementById('ag-workspace-input') as HTMLInputElement | null;
  if (input && current && document.activeElement !== input) {
    input.value = current;
  }

  const datalist = document.getElementById('ag-workspace-recent');
  if (datalist) {
    datalist.replaceChildren(
      ...entries.map((dir) => {
        const opt = document.createElement('option');
        opt.value = dir;
        return opt;
      }),
    );
  }

  if (!manualWorkspaceMode) {
    setWorkspaceMode(entries.length === 0);
  }
}

function pushSnapshot(snap: Snapshot, forceSelectSync = false): void {
  latestSnapshot = snap;
  if (snap.workspaceFolders && snap.workspaceFolders.length > 0) {
    activeWorkspaceDir = snap.workspaceFolders[0];
  }
  applyBarLabels(snap.language ?? currentLocale());
  syncWorkspaceBar(snap, forceSelectSync);
  emit({
    type: 'status',
    plans: snap.plans,
    updated: snap.updated,
    ...(snap.ideas ? { ideas: snap.ideas } : {}),
  });
  if (snap.environment) {
    emit({ type: 'environment', environment: snap.environment });
  }
  modelContextManager?.sync();
  liveSessionsManager?.sync();
}

function currentLocale(): string {
  const hostLocale = app.getHostContext()?.locale;
  if (hostLocale && hostLocale.trim().length > 0) return hostLocale;
  return navigator.language || 'pt-BR';
}

function planNameOf(planFolder: string): string {
  const found = latestSnapshot?.plans.find((p) => p.id === planFolder);
  return found?.name ?? planFolder.split('/').filter(Boolean).pop() ?? planFolder;
}

function relativeToWorkspace(targetPath: string): string {
  if (!activeWorkspaceDir) return targetPath;
  const prefix = activeWorkspaceDir.endsWith('/') ? activeWorkspaceDir : `${activeWorkspaceDir}/`;
  return targetPath.startsWith(prefix) ? targetPath.slice(prefix.length) : targetPath;
}

function promptFor(message: WebviewMessage): string | undefined {
  switch (message.type) {
    case 'execute': {
      const name = planNameOf(message.plan);
      return `/plan-relay:plan ${name} ${message.id}`;
    }
    case 'run': {
      const name = planNameOf(message.plan);
      return `/plan-relay:run ${name}`;
    }
    case 'ideaRefine':
      return `/plan-relay:refine ${relativeToWorkspace(message.idea)}`;
    case 'ideaMap':
      return `/plan-relay:map ${relativeToWorkspace(message.idea)}`;
    case 'ideaNew':
      return `/plan-relay:idea`;
    case 'copy': {
      const name = planNameOf(message.plan);
      return message.id ? `/plan-relay:plan ${name} ${message.id}` : `/plan-relay:run ${name}`;
    }
    default:
      return undefined;
  }
}

async function sendPromptToConversation(message: WebviewMessage, text: string): Promise<void> {
  const labels = barStringsFor(latestSnapshot?.language ?? currentLocale());
  const caps = app.getHostCapabilities();
  const newSession = (document.getElementById('ag-new-session') as HTMLInputElement | null)?.checked === true;
  await dispatchActionPrompt({
    message,
    promptText: text,
    hasMessageCap: Boolean(caps?.message),
    newSessionChecked: newSession,
    conversationServiceAvailable: Boolean(latestSnapshot?.conversationService?.available),
    ...(activeWorkspaceDir ? { activeWorkspaceDir } : {}),
    strings: labels,
    sendMessage: (params) => app.sendMessage(params),
    callStartConversation: async (args) => {
      const res = await app.callServerTool({
        name: 'pr_start_conversation',
        arguments: args,
      });
      const sc = res.structuredContent;
      if (!sc || typeof sc !== 'object') return {};
      const out: { started?: boolean; conversationId?: string; model?: string } = {};
      if ('started' in sc && typeof sc.started === 'boolean') out.started = sc.started;
      if ('conversationId' in sc && typeof sc.conversationId === 'string') out.conversationId = sc.conversationId;
      if ('model' in sc && typeof sc.model === 'string') out.model = sc.model;
      return out;
    },
    writeClipboard: async (value) => {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
    },
    emitNotice: (notice) => emit({ type: 'notices', notices: [notice] }),
    onStarted: () => {
      void refreshStatus(false);
    },
  });
}

async function openFileInAuxPane(params: { plan?: string; file?: string; idea?: string }): Promise<void> {
  try {
    const resolved = await app.callServerTool({
      name: 'pr_resolve_file',
      arguments: params,
    });
    const uri = (resolved.structuredContent as { uri?: string } | undefined)?.uri;
    if (!uri) return;
    const result = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      } as unknown as Parameters<typeof app.request>[0],
      ToggleAuxPaneResult,
    );
    if (result.isError) {
      emit({
        type: 'notices',
        notices: [`File path: ${uri.replace(/^file:\/\//, '')}`],
      });
    }
  } catch {
    // Host does not support toggle-aux-pane on this surface.
  }
}

async function refreshStatus(showLoading: boolean, useActive = false, forceSelectSync = false): Promise<void> {
  if (inFlightRefresh) return;
  inFlightRefresh = true;
  lastRefreshAt = Date.now();
  if (showLoading) emit({ type: 'loading', active: true });
  try {
    const result = await app.callServerTool({
      name: 'pr_status',
      arguments: {
        ...(useActive && activeWorkspaceDir ? { workspaceDir: activeWorkspaceDir } : {}),
        locale: currentLocale(),
      },
    });
    const snap = asSnapshot(result.structuredContent);
    if (snap) pushSnapshot(snap, forceSelectSync);
  } finally {
    inFlightRefresh = false;
    if (showLoading) emit({ type: 'loading', active: false });
  }
}

function extractToolError(
  result: { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown },
  fallback: string,
): { message: string; refusalKey?: string } {
  const first = result.content?.[0];
  const message = first && first.type === 'text' && first.text ? first.text : fallback;
  const structured = result.structuredContent as { refusal?: { key?: string } } | undefined;
  const refusalKey = structured?.refusal?.key;
  return refusalKey ? { message, refusalKey } : { message };
}

function doneNotice(coreStrings: CoreStrings, kind: 'giveup' | 'reopen', id: string, total: number): string {
  const more = total - 1;
  if (kind === 'giveup') {
    if (more === 0) return coreStrings.t('giveup.doneOnly', id);
    return more === 1 ? coreStrings.t('giveup.doneWithOneMore', id) : coreStrings.t('giveup.doneWithMore', id, more);
  }
  if (more === 0) return coreStrings.t('reopen.doneOnly', id);
  return more === 1 ? coreStrings.t('reopen.doneOne', id) : coreStrings.t('reopen.done', id, more);
}

async function runTaskPreviewAction<T>(options: {
  planId: string;
  taskId: string;
  action: 'giveUp' | 'reopen';
  previewTool: string;
  refusedTitleKey: 'giveup.refusedTitle' | 'reopen.refusedTitle';
  previewErrorKey: 'giveup.previewError' | 'reopen.previewError';
  extract: (structured: unknown) => T | undefined;
  onPreview: (data: T, ctx: { labels: BarStrings; coreStrings: CoreStrings }) => Promise<void>;
}): Promise<void> {
  if (modalActionPending) return;
  modalActionPending = true;
  const lang = latestSnapshot?.language ?? currentLocale();
  const labels = barStringsFor(lang);
  const coreStrings = stringsFor(lang);
  try {
    let previewResult;
    try {
      previewResult = await app.callServerTool({
        name: options.previewTool,
        arguments: {
          plan: options.planId,
          id: options.taskId,
          ...(activeWorkspaceDir ? { workspaceDir: activeWorkspaceDir } : {}),
          locale: currentLocale(),
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await showRefusalDialog({
        planId: options.planId,
        taskId: options.taskId,
        action: options.action,
        title: labels[options.refusedTitleKey].replace('{0}', options.taskId),
        message,
        strings: labels,
      });
      return;
    }

    const data = options.extract(previewResult.structuredContent);
    if (previewResult.isError || !data) {
      void refreshStatus(false);
      await showRefusalDialog({
        planId: options.planId,
        taskId: options.taskId,
        action: options.action,
        title: labels[options.refusedTitleKey].replace('{0}', options.taskId),
        message: extractToolError(previewResult, labels[options.previewErrorKey]).message,
        strings: labels,
      });
      return;
    }

    await options.onPreview(data, { labels, coreStrings });
  } finally {
    modalActionPending = false;
  }
}

async function handleGiveUp(planId: string, taskId: string): Promise<void> {
  await runTaskPreviewAction({
    planId,
    taskId,
    action: 'giveUp',
    previewTool: 'pr_give_up_preview',
    refusedTitleKey: 'giveup.refusedTitle',
    previewErrorKey: 'giveup.previewError',
    extract: (raw) => {
      const structured = raw as { preview?: GiveUpPreview; phases?: Record<string, string> } | undefined;
      return structured?.preview ? { preview: structured.preview, phases: structured.phases ?? {} } : undefined;
    },
    onPreview: async ({ preview, phases }, { labels, coreStrings }) => {
      await confirmGiveUp({
        planId,
        taskId,
        preview,
        phases,
        coreStrings,
        strings: labels,
        onGiveUp: async (reason) => {
          const applyResult = await app.callServerTool({
            name: 'pr_give_up_apply',
            arguments: {
              plan: planId,
              id: taskId,
              reason,
              expectedIds: preview.falls.map((q) => q.id),
              ...(activeWorkspaceDir ? { workspaceDir: activeWorkspaceDir } : {}),
              locale: currentLocale(),
            },
          });
          if (applyResult.isError) {
            const { message, refusalKey } = extractToolError(applyResult, labels['giveup.errorFallback']);
            return { error: message, isReasonError: refusalKey === 'task.invalidReason' };
          }
          const snap = asSnapshot(applyResult.structuredContent);
          if (snap) pushSnapshot(snap);
          emit({ type: 'notices', notices: [doneNotice(coreStrings, 'giveup', taskId, preview.falls.length)] });
          return undefined;
        },
      });
    },
  });
}

async function handleReopen(planId: string, taskId: string): Promise<void> {
  await runTaskPreviewAction({
    planId,
    taskId,
    action: 'reopen',
    previewTool: 'pr_reopen_preview',
    refusedTitleKey: 'reopen.refusedTitle',
    previewErrorKey: 'reopen.previewError',
    extract: (raw) => {
      const structured = raw as { tasks?: ReopenTaskItem[]; phases?: Record<string, string> } | undefined;
      return structured?.tasks ? { tasks: structured.tasks, phases: structured.phases ?? {} } : undefined;
    },
    onPreview: async ({ tasks, phases }, { labels, coreStrings }) => {
      await confirmReopen({
        planId,
        taskId,
        tasks,
        phases,
        coreStrings,
        strings: labels,
        onReopen: async () => {
          const applyResult = await app.callServerTool({
            name: 'pr_reopen_apply',
            arguments: {
              plan: planId,
              id: taskId,
              expectedIds: tasks.map((t) => t.id),
              ...(activeWorkspaceDir ? { workspaceDir: activeWorkspaceDir } : {}),
              locale: currentLocale(),
            },
          });
          if (applyResult.isError) {
            return extractToolError(applyResult, labels['reopen.errorFallback']).message;
          }
          const snap = asSnapshot(applyResult.structuredContent);
          if (snap) pushSnapshot(snap);
          emit({ type: 'notices', notices: [doneNotice(coreStrings, 'reopen', taskId, tasks.length)] });
          return undefined;
        },
      });
    },
  });
}

async function handleWebviewMessage(message: WebviewMessage): Promise<void> {
  switch (message.type) {
    case 'ready': {
      emit({ type: 'plugin', plugin: { state: 'active-user', scope: 'user' } });
      emit({ type: 'notices', notices: [] });
      if (latestSnapshot) {
        pushSnapshot(latestSnapshot);
      } else {
        await refreshStatus(true, true);
      }
      return;
    }
    case 'refresh':
      await refreshStatus(true);
      return;
    case 'open':
      await openFileInAuxPane({ plan: message.plan, file: message.file });
      return;
    case 'ideaOpen':
      await openFileInAuxPane({ idea: message.idea });
      return;
    case 'delete': {
      const labels = barStringsFor(latestSnapshot?.language ?? currentLocale());
      await confirmDeletePlan({
        planId: message.plan,
        planName: planNameOf(message.plan),
        planPath: relativeToWorkspace(message.plan),
        strings: labels,
        onDelete: async () => {
          const result = await app.callServerTool({
            name: 'pr_delete_plan',
            arguments: {
              plan: message.plan,
              ...(activeWorkspaceDir ? { workspaceDir: activeWorkspaceDir } : {}),
              locale: currentLocale(),
            },
          });
          if (result.isError) {
            const first = result.content?.[0];
            return first && first.type === 'text' ? first.text : labels['delete.errorFallback'];
          }
          const snap = asSnapshot(result.structuredContent);
          if (snap) pushSnapshot(snap);
        },
      });
      return;
    }
    case 'copy': {
      const text = promptFor(message);
      if (text) {
        try {
          await navigator.clipboard?.writeText(text);
          emit({ type: 'notices', notices: [`Copied: ${text}`] });
        } catch {
          emit({ type: 'notices', notices: [text] });
        }
      }
      return;
    }
    case 'giveUp':
      await handleGiveUp(message.plan, message.id);
      return;
    case 'reopen':
      await handleReopen(message.plan, message.id);
      return;
    case 'execute':
    case 'run':
    case 'ideaRefine':
    case 'ideaMap':
    case 'ideaNew': {
      const text = promptFor(message);
      if (text) await sendPromptToConversation(message, text);
      return;
    }
    case 'install':
    case 'ideaFolder':
    case 'tab':
      return;
  }
}

// Register handlers BEFORE connect() so no initial notification is missed.
app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args.workspaceDir === 'string' && args.workspaceDir.length > 0) {
    activeWorkspaceDir = args.workspaceDir;
  }
};

app.ontoolresult = (result) => {
  const snap = asSnapshot(result.structuredContent);
  if (snap) pushSnapshot(snap);
};

app.onhostcontextchanged = (ctx) => {
  applyTheme(ctx);
};

async function switchWorkspace(dir: string): Promise<void> {
  const trimmed = dir.trim();
  if (!trimmed) return;
  emit({ type: 'loading', active: true });
  try {
    const result = await app.callServerTool({
      name: 'pr_set_workspace',
      arguments: { workspaceDir: trimmed, locale: currentLocale() },
    });
    if (result.isError) {
      const msg = result.content?.[0]?.type === 'text' ? result.content[0].text : `Cannot open ${trimmed}`;
      emit({ type: 'notices', notices: [msg] });
      const select = document.getElementById('ag-workspace-select') as HTMLSelectElement | null;
      if (select && activeWorkspaceDir) select.value = activeWorkspaceDir;
      return;
    }
    emit({ type: 'notices', notices: [] });
    setWorkspaceMode(false);
    const snap = asSnapshot(result.structuredContent);
    if (snap) pushSnapshot(snap, true);
  } finally {
    emit({ type: 'loading', active: false });
  }
}

function wireWorkspaceBar(): void {
  const select = document.getElementById('ag-workspace-select') as HTMLSelectElement | null;
  const editBtn = document.getElementById('ag-workspace-edit');
  const input = document.getElementById('ag-workspace-input') as HTMLInputElement | null;
  const openBtn = document.getElementById('ag-workspace-btn');
  const cancelBtn = document.getElementById('ag-workspace-cancel');

  if (select) {
    select.addEventListener('change', () => {
      if (select.value === CUSTOM_WORKSPACE_VALUE) {
        if (activeWorkspaceDir) select.value = activeWorkspaceDir;
        setWorkspaceMode(true, true);
        return;
      }
      void switchWorkspace(select.value);
    });
  }

  if (editBtn) {
    editBtn.addEventListener('click', () => setWorkspaceMode(true, true));
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => setWorkspaceMode(false));
  }

  if (input && openBtn) {
    const apply = () => void switchWorkspace(input.value);
    openBtn.addEventListener('click', apply);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        apply();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setWorkspaceMode(false);
      }
    });
  }
}

function sanitizeSaved(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return undefined;
  const copy = { ...(raw as Record<string, unknown>) };
  const plugin = copy.plugin as Record<string, unknown> | undefined;
  if (plugin && typeof plugin === 'object') {
    if ((plugin.state === 'active-user' || plugin.state === 'active-project') && typeof plugin.scope !== 'string') {
      copy.plugin = { ...plugin, scope: plugin.state === 'active-project' ? 'project' : 'user' };
    }
  }
  return copy;
}

async function boot(): Promise<void> {
  applyBarLabels(currentLocale());
  wireWorkspaceBar();
  await app.connect();
  canUpdateModelContext = hasModelContextCapability(app.getHostCapabilities());
  const ctx = app.getHostContext();
  applyTheme(ctx);

  try {
    const loaded = await app.callServerTool({ name: 'pr_load_state', arguments: {} });
    cachedSaved = sanitizeSaved((loaded.structuredContent as { state?: unknown } | undefined)?.state);
  } catch {
    cachedSaved = undefined;
  }

  const lang = latestSnapshot?.language ?? currentLocale();
  document.documentElement.lang = lang;
  applyBarLabels(lang);
  const strings = stringsFor(lang);

  const channel: HostChannel = {
    send(message: WebviewMessage): void {
      void handleWebviewMessage(message);
    },
    onReceive(handle: (message: unknown) => void): () => void {
      listeners.add(handle);
      return () => listeners.delete(handle);
    },
    readSaved(): unknown {
      return cachedSaved;
    },
    save(status: Saved): void {
      cachedSaved = status;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        void app.callServerTool({
          name: 'pr_save_state',
          arguments: { state: status },
        });
      }, 300);
    },
  };

  const root = document.getElementById('panel');
  if (root) {
    try {
      bindPanel(root, channel, strings, { actionsInRow: true });
    } catch {
      cachedSaved = undefined;
      bindPanel(root, channel, strings, { actionsInRow: true });
    }
    const contextBar = document.getElementById('ag-context-bar');
    if (contextBar) {
      modelContextManager = createModelContextManager({
        panelRoot: root,
        contextBar,
        getSnapshot: () => latestSnapshot,
        isSupported: () => canUpdateModelContext,
        updateModelContext: (params) => app.updateModelContext(params),
        getStrings: () => barStringsFor(latestSnapshot?.language ?? currentLocale()),
        relativeToWorkspace,
      });
    }
    const liveBar = document.getElementById('ag-live-bar');
    liveSessionsManager = createLiveSessionsManager({
      panelRoot: root,
      liveBar,
      getSnapshot: () => latestSnapshot,
      getStrings: () => barStringsFor(latestSnapshot?.language ?? currentLocale()),
    });
  }

  // Re-sync workspace and plan state when the panel regains focus or visibility.
  const syncOnFocus = () => {
    if (Date.now() - lastRefreshAt < 1000) return;
    void refreshStatus(false, false, true);
  };
  window.addEventListener('focus', syncOnFocus);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncOnFocus();
    }
  });

  // Gentle background refresh while visible so agent updates appear in the panel.
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      void refreshStatus(false);
    }
  }, 15_000);
}

void boot().catch((err) => {
  const root = document.getElementById('panel');
  if (root) {
    const msg = err instanceof Error ? err.message : String(err);
    root.textContent = `Plan Relay error: ${msg}`;
  }
});
