import type { PlanView, WebviewMessage } from '../../../../core/panel/src/index.ts';
import type barEn from './i18n/en.json';

export type LiveStrings = typeof barEn;

export interface LiveSessionInfo {
  id: string;
  plan: string;
  taskId?: string;
  kind: 'task' | 'run';
  runState: string;
  title?: string;
  updateTime?: string;
}

export interface LiveConversationServiceSnapshot {
  available: boolean;
  reason?: string;
  hasAddress?: boolean;
  hasToken?: boolean;
  hasProjectId?: boolean;
  active: LiveSessionInfo[];
  error?: string;
}

export interface LiveSessionsSnapshot {
  plans: readonly PlanView[];
  conversationService?: LiveConversationServiceSnapshot;
  language?: string;
}

export interface LiveSessionsManagerOptions {
  panelRoot: HTMLElement;
  liveBar?: HTMLElement | null;
  getSnapshot: () => LiveSessionsSnapshot | undefined;
  getStrings: () => LiveStrings;
  doc?: Document;
}

export interface LiveSessionsManager {
  sync(): void;
  dispose(): void;
}

export interface DispatchActionPromptOptions {
  message: WebviewMessage;
  promptText: string;
  hasMessageCap: boolean;
  newSessionChecked: boolean;
  conversationServiceAvailable: boolean;
  activeWorkspaceDir?: string;
  strings: LiveStrings;
  sendMessage: (params: {
    role: 'user';
    content: Array<{ type: 'text'; text: string }>;
    _meta?: Record<string, unknown>;
  }) => Promise<unknown>;
  callStartConversation: (args: { plan: string; taskId?: string; prompt: string; workspaceDir?: string }) => Promise<{
    started?: boolean;
    conversationId?: string;
    model?: string;
  }>;
  writeClipboard: (text: string) => Promise<void>;
  emitNotice: (notice: string) => void;
  onStarted: () => void;
}

function makeLivePill(doc: Document, kind: 'task' | 'plan' | 'detail', text: string, title: string): HTMLSpanElement {
  const pill = doc.createElement('span');
  pill.className = kind === 'task' ? 'ag-live-pill ag-live-task-pill' : 'pill ag-live-pill';
  pill.dataset.agLive = kind;
  pill.title = title;

  const dot = doc.createElement('i');
  dot.className = 'ag-live-dot';
  dot.setAttribute('aria-hidden', 'true');

  const label = doc.createElement('span');
  label.textContent = text;

  pill.append(dot, label);
  return pill;
}

function updatePill(pill: HTMLElement, text: string, title: string): void {
  pill.title = title;
  const span = pill.querySelector('span');
  if (span && span.textContent !== text) {
    span.textContent = text;
  }
}

/**
 * Dispatches a user action prompt using `app.sendMessage` in conversation views,
 * `ConversationService` (`pr_start_conversation`) in global view when available,
 * and clipboard copy as a non-blocking fallback.
 */
export async function dispatchActionPrompt(
  options: DispatchActionPromptOptions,
): Promise<'message' | 'conversation_service' | 'clipboard'> {
  const { message, promptText, strings } = options;

  if (options.hasMessageCap) {
    const params = {
      role: 'user' as const,
      content: [{ type: 'text' as const, text: promptText }],
      ...(options.newSessionChecked ? { _meta: { 'com.google.antigravity/message': { target: 'new' } } } : {}),
    };
    const res = await options.sendMessage(params);
    if (options.newSessionChecked) {
      const meta = (res as { _meta?: Record<string, { conversationId?: string }> } | undefined)?._meta;
      const cid = meta?.['com.google.antigravity/message']?.conversationId;
      const msg = cid
        ? strings['notice.newSessionWithId'].replace('{0}', cid.slice(0, 8)).replace('{1}', promptText)
        : strings['notice.newSession'].replace('{0}', promptText);
      options.emitNotice(msg);
    }
    return 'message';
  }

  if (options.conversationServiceAvailable && (message.type === 'execute' || message.type === 'run')) {
    try {
      const started = await options.callStartConversation({
        plan: message.plan,
        ...(message.type === 'execute' ? { taskId: message.id } : {}),
        prompt: promptText,
        ...(options.activeWorkspaceDir ? { workspaceDir: options.activeWorkspaceDir } : {}),
      });
      if (started.started && started.conversationId) {
        const shortId = started.conversationId.slice(0, 8);
        const notice = started.model
          ? strings['live.startedWithModel'].replace('{0}', started.model).replace('{1}', shortId).replace('{2}', promptText)
          : strings['notice.newSessionWithId'].replace('{0}', shortId).replace('{1}', promptText);
        options.emitNotice(notice);
        options.onStarted();
        return 'conversation_service';
      }
    } catch {
      // Fall through to clipboard fallback when ConversationService fails.
    }
  }

  try {
    await options.writeClipboard(promptText);
    options.emitNotice(strings['notice.globalCopied']);
  } catch {
    options.emitNotice(strings['notice.globalOpenFromChat'].replace('{0}', promptText));
  }
  return 'clipboard';
}

/**
 * Enhances the Antigravity panel with live `RUN_STATE_RUNNING` session indicators on task rows,
 * plan cards, detail dialogs, and an optional host live bar without editing `core/panel/`.
 */
export function createLiveSessionsManager(options: LiveSessionsManagerOptions): LiveSessionsManager {
  const doc = options.doc ?? options.panelRoot.ownerDocument;
  let syncing = false;

  const indexSessions = () => {
    const snap = options.getSnapshot();
    const plans = snap?.plans ?? [];
    const planNameById = new Map<string, string>();
    const knownNames = new Set<string>();
    for (const plan of plans) {
      planNameById.set(plan.id, plan.name);
      knownNames.add(plan.name);
    }

    const matched: LiveSessionInfo[] = [];
    const byPlan = new Map<string, LiveSessionInfo[]>();
    const byTask = new Map<string, LiveSessionInfo[]>();

    for (const session of snap?.conversationService?.active ?? []) {
      if (session.runState !== 'RUN_STATE_RUNNING') continue;
      if (!knownNames.has(session.plan)) continue;
      matched.push(session);

      const planList = byPlan.get(session.plan);
      if (planList) planList.push(session);
      else byPlan.set(session.plan, [session]);

      if (session.taskId) {
        const key = `${session.plan}\u0000${session.taskId}`;
        const taskList = byTask.get(key);
        if (taskList) taskList.push(session);
        else byTask.set(key, [session]);
      }
    }

    return { planNameById, matched, byPlan, byTask };
  };

  const renderLiveBar = (matched: readonly LiveSessionInfo[]) => {
    const { liveBar } = options;
    if (!liveBar) return;
    if (matched.length === 0) {
      liveBar.hidden = true;
      liveBar.replaceChildren();
      return;
    }

    const strings = options.getStrings();
    liveBar.hidden = false;
    liveBar.setAttribute('role', 'status');
    liveBar.setAttribute('aria-live', 'polite');

    const dot = doc.createElement('i');
    dot.className = 'ag-live-dot';
    dot.setAttribute('aria-hidden', 'true');

    const label = doc.createElement('strong');
    label.className = 'ag-live-bar-label';
    label.textContent = strings['live.barLabel'].replace('{0}', String(matched.length));

    const summary = doc.createElement('span');
    summary.className = 'ag-live-bar-items';
    summary.textContent = matched
      .map((item) => (item.taskId ? `${item.taskId} (${item.plan})` : `${item.plan} (${strings['live.runKind']})`))
      .join(', ');

    liveBar.replaceChildren(dot, label, summary);
  };

  const syncRows = (planNameById: ReadonlyMap<string, string>, byTask: ReadonlyMap<string, LiveSessionInfo[]>) => {
    const strings = options.getStrings();
    const rows = options.panelRoot.querySelectorAll<HTMLElement>('li.ln');
    for (const row of rows) {
      const existing = row.querySelector<HTMLElement>('[data-ag-live="task"]');
      const bodyBtn = row.querySelector<HTMLElement>('button[data-action="detail"][data-plan][data-id]');
      const acts = row.querySelector<HTMLElement>('.acts');
      const planId = bodyBtn?.dataset.plan;
      const taskId = bodyBtn?.dataset.id;
      const planName = planId ? planNameById.get(planId) : undefined;
      const live = planName && taskId ? byTask.get(`${planName}\u0000${taskId}`) : undefined;

      if (!acts || !live || live.length === 0) {
        existing?.remove();
        continue;
      }

      const text = strings['live.badge'];
      const title = strings['live.taskTitle'];
      if (existing) {
        updatePill(existing, text, title);
      } else {
        acts.prepend(makeLivePill(doc, 'task', text, title));
      }
    }
  };

  const syncCards = (planNameById: ReadonlyMap<string, string>, byPlan: ReadonlyMap<string, LiveSessionInfo[]>) => {
    const strings = options.getStrings();
    const cards = options.panelRoot.querySelectorAll<HTMLElement>('article.plan');
    for (const card of cards) {
      const existing = card.querySelector<HTMLElement>('[data-ag-live="plan"]');
      const planId =
        card.querySelector<HTMLElement>('.header[data-plan]')?.dataset.plan ??
        card.querySelector<HTMLElement>('.pact [data-plan]')?.dataset.plan;
      const marks = card.querySelector<HTMLElement>('.header .marks');
      const planName = planId ? planNameById.get(planId) : undefined;
      const live = planName ? byPlan.get(planName) : undefined;

      if (!marks || !live || live.length === 0) {
        existing?.remove();
        continue;
      }

      const text = live.length > 1 ? strings['live.planCount'].replace('{0}', String(live.length)) : strings['live.badge'];
      const title = strings['live.planTitle'].replace('{0}', String(live.length));
      if (existing) {
        updatePill(existing, text, title);
      } else {
        marks.prepend(makeLivePill(doc, 'plan', text, title));
      }
    }
  };

  const syncDialog = (planNameById: ReadonlyMap<string, string>, byTask: ReadonlyMap<string, LiveSessionInfo[]>) => {
    const dialog = options.panelRoot.querySelector<HTMLDialogElement>('dialog.dlg');
    if (!dialog) return;

    const existing = dialog.querySelector<HTMLElement>('[data-ag-live="detail"]');
    const openBtn = dialog.querySelector<HTMLElement>('.df [data-action="open"][data-plan][data-file]');
    const planId = openBtn?.dataset.plan;
    const taskId = dialog.querySelector('.dh .id')?.textContent?.trim();
    const dhBody = dialog.querySelector<HTMLElement>('.dh .dh-body');
    const planName = planId ? planNameById.get(planId) : undefined;
    const live = planName && taskId ? byTask.get(`${planName}\u0000${taskId}`) : undefined;

    if (!dhBody || !live || live.length === 0) {
      existing?.remove();
      return;
    }

    const strings = options.getStrings();
    const text = strings['live.badge'];
    const title = strings['live.taskTitle'];
    if (existing) {
      updatePill(existing, text, title);
    } else {
      const pill = makeLivePill(doc, 'detail', text, title);
      const statusPill = dhBody.querySelector('.pill');
      if (statusPill?.nextSibling) {
        dhBody.insertBefore(pill, statusPill.nextSibling);
      } else {
        const heading = dhBody.querySelector('h2');
        if (heading) dhBody.insertBefore(pill, heading);
        else dhBody.appendChild(pill);
      }
    }
  };

  const syncPanelDom = () => {
    if (syncing) return;
    syncing = true;
    try {
      const { planNameById, byPlan, byTask } = indexSessions();
      syncCards(planNameById, byPlan);
      syncRows(planNameById, byTask);
      syncDialog(planNameById, byTask);
    } finally {
      observer.takeRecords();
      syncing = false;
    }
  };

  const syncAll = () => {
    const { matched } = indexSessions();
    renderLiveBar(matched);
    syncPanelDom();
  };

  const observer = new MutationObserver(() => {
    syncPanelDom();
  });
  observer.observe(options.panelRoot, { childList: true, subtree: true });

  syncAll();

  return {
    sync: syncAll,
    dispose() {
      observer.disconnect();
    },
  };
}
