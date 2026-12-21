import type { PlanView, WebviewMessage } from '../../../../core/panel/src/index.ts';
import type barEn from '../../../mcp-app/src/webview/i18n/en.json';
import { fill } from '../../../mcp-app/src/webview/fill.ts';

export type LiveStrings = typeof barEn;

export interface LiveSessionInfo {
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

export interface LiveConversationServiceSnapshot {
  available: boolean;
  reason?: string;
  hasAddress?: boolean;
  hasToken?: boolean;
  hasProjectId?: boolean;
  active: LiveSessionInfo[];
  recent?: LiveSessionInfo[];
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
  isGlobalView?: () => boolean;
  now?: () => Date;
  onArchiveConversation?: (conversationId: string) => Promise<void>;
  onArchiveCompleted?: () => Promise<void>;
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
  callStartConversation: (args: { plan: string; taskId?: string; prompt: string; title?: string; workspaceDir?: string }) => Promise<{
    started?: boolean;
    conversationId?: string;
    model?: string;
  }>;
  writeClipboard: (text: string) => Promise<void>;
  emitNotice: (notice: string) => void;
  onStarted: () => void;
}

function isLiveRunState(runState: string): boolean {
  return runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING';
}

function isCancellingOnly(sessions: readonly LiveSessionInfo[]): boolean {
  return sessions.length > 0 && sessions.every((s) => s.runState === 'RUN_STATE_CANCELLING');
}

function makeLivePill(doc: Document, kind: 'task' | 'plan' | 'detail', text: string, title: string, cancelling = false): HTMLSpanElement {
  const pill = doc.createElement('span');
  const baseClass = kind === 'task' ? 'ag-live-pill ag-live-task-pill' : 'pill ag-live-pill';
  pill.className = cancelling ? `${baseClass} ag-live-pill-cancelling` : baseClass;
  pill.dataset.agLive = kind;
  if (cancelling) pill.dataset.agState = 'cancelling';
  else delete pill.dataset.agState;
  pill.title = title;

  const dot = doc.createElement('i');
  dot.className = cancelling ? 'ag-live-dot ag-live-dot-cancelling' : 'ag-live-dot';
  dot.setAttribute('aria-hidden', 'true');

  const label = doc.createElement('span');
  label.textContent = text;

  pill.append(dot, label);
  return pill;
}

function updatePill(pill: HTMLElement, kind: 'task' | 'plan' | 'detail', text: string, title: string, cancelling: boolean): void {
  pill.title = title;
  const baseClass = kind === 'task' ? 'ag-live-pill ag-live-task-pill' : 'pill ag-live-pill';
  pill.className = cancelling ? `${baseClass} ag-live-pill-cancelling` : baseClass;
  if (cancelling) pill.dataset.agState = 'cancelling';
  else delete pill.dataset.agState;
  const dot = pill.querySelector('i');
  if (dot) dot.className = cancelling ? 'ag-live-dot ag-live-dot-cancelling' : 'ag-live-dot';
  const span = pill.querySelector('span');
  if (span && span.textContent !== text) {
    span.textContent = text;
  }
}

function formatRelativeUpdateTime(updateTime: string | undefined, now: Date, strings: LiveStrings): string | undefined {
  if (!updateTime) return undefined;
  const parsedMs = Date.parse(updateTime);
  if (Number.isNaN(parsedMs)) return undefined;
  const diffMs = Math.max(0, now.getTime() - parsedMs);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return strings['live.timeJustNow'];
  if (minutes < 60) return strings['live.timeMinutesAgo'].replace('{0}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return strings['live.timeHoursAgo'].replace('{0}', String(hours));
  const days = Math.floor(hours / 24);
  return strings['live.timeDaysAgo'].replace('{0}', String(days));
}

function truncateSummary(summary: string | undefined, maxLength = 88): string | undefined {
  if (!summary) return undefined;
  const singleLine = summary.replace(/\s+/g, ' ').trim();
  if (!singleLine) return undefined;
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength - 1).trimEnd()}…`;
}

function sessionPrimaryLabel(item: LiveSessionInfo, strings: LiveStrings): string {
  return item.taskId ? `${item.taskId} (${item.plan})` : `${item.plan} (${strings['live.runKind']})`;
}

function sessionTooltip(sessions: readonly LiveSessionInfo[], now: Date, strings: LiveStrings, isTask: boolean): string {
  const cancelling = isCancellingOnly(sessions);
  const base = isTask
    ? cancelling
      ? strings['live.cancellingTaskTitle']
      : strings['live.taskTitle']
    : fill(strings, 'live.planTitle', sessions.length);
  const first = sessions[0];
  if (!first) return base;
  const parts = [base];
  const rel = formatRelativeUpdateTime(first.updateTime, now, strings);
  if (rel) parts.push(rel);
  const shortSum = truncateSummary(first.summary ?? first.title);
  if (shortSum) parts.push(shortSum);
  return parts.join(' — ');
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

  if (options.conversationServiceAvailable && (message.type === 'execute' || message.type === 'run' || message.type === 'archive')) {
    try {
      const started = await options.callStartConversation({
        plan: message.plan,
        ...(message.type === 'execute' ? { taskId: message.id } : {}),
        prompt: promptText,
        // The server titles a conversation without a task "Run <plan>": an archive says what it is.
        ...(message.type === 'archive' ? { title: promptText } : {}),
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
 * Enhances the Antigravity panel with live (`RUN_STATE_RUNNING` / `RUN_STATE_CANCELLING`) and recent
 * session indicators on task rows, plan cards, detail dialogs, and the host live bar without editing `core/panel/`.
 */
export function createLiveSessionsManager(options: LiveSessionsManagerOptions): LiveSessionsManager {
  const doc = options.doc ?? options.panelRoot.ownerDocument;
  const nowFn = options.now ?? (() => new Date());
  let syncing = false;
  let archivingId: string | undefined;
  let archivingBatch = false;
  let barError: string | undefined;

  const indexSessions = () => {
    const snap = options.getSnapshot();
    const plans = snap?.plans ?? [];
    const planNameById = new Map<string, string>();
    const knownNames = new Set<string>();
    const doneTaskKeys = new Set<string>();
    for (const plan of plans) {
      planNameById.set(plan.id, plan.name);
      knownNames.add(plan.name);
      for (const task of plan.tasks) {
        if (task.group === 'done') {
          doneTaskKeys.add(`${plan.name}\u0000${task.id}`);
        }
      }
    }

    const matched: LiveSessionInfo[] = [];
    const matchedIds = new Set<string>();
    const byPlan = new Map<string, LiveSessionInfo[]>();
    const byTask = new Map<string, LiveSessionInfo[]>();

    for (const session of snap?.conversationService?.active ?? []) {
      if (!isLiveRunState(session.runState)) continue;
      if (!knownNames.has(session.plan)) continue;
      matched.push(session);
      matchedIds.add(session.id);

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

    const recentMatched: LiveSessionInfo[] = [];
    const completedIds: string[] = [];
    for (const session of snap?.conversationService?.recent ?? []) {
      if (session.archived || isLiveRunState(session.runState)) continue;
      if (!knownNames.has(session.plan) || matchedIds.has(session.id)) continue;
      recentMatched.push(session);
      if (session.kind === 'task' && session.taskId && doneTaskKeys.has(`${session.plan}\u0000${session.taskId}`)) {
        completedIds.push(session.id);
      }
    }

    return {
      planNameById,
      matched,
      recentMatched,
      completedIds,
      doneTaskKeys,
      byPlan,
      byTask,
    };
  };

  const makeTagBadge = (text: string, extraClass?: string): HTMLSpanElement => {
    const badge = doc.createElement('span');
    badge.className = extraClass ? `pill ag-session-tag ${extraClass}` : 'pill ag-session-tag';
    badge.textContent = text;
    return badge;
  };

  const renderSessionRow = (
    item: LiveSessionInfo,
    opts: { isRecent: boolean; isDone: boolean; now: Date; strings: LiveStrings },
  ): HTMLLIElement => {
    const { isRecent, isDone, now, strings } = opts;
    const li = doc.createElement('li');
    li.className = 'ag-live-item';
    li.dataset.conversationId = item.id;

    const main = doc.createElement('div');
    main.className = 'ag-live-item-main';

    const titleSpan = doc.createElement('span');
    titleSpan.className = 'ag-live-item-name';
    titleSpan.textContent = sessionPrimaryLabel(item, strings);
    main.appendChild(titleSpan);

    if (item.runState === 'RUN_STATE_CANCELLING') {
      const cancellingTag = makeTagBadge(strings['live.cancellingBadge'], 'ag-session-tag-cancelling');
      cancellingTag.dataset.agState = 'cancelling';
      main.appendChild(cancellingTag);
    }
    if (item.pinned) {
      main.appendChild(makeTagBadge(strings['live.pinnedBadge'], 'ag-session-tag-pinned'));
    }
    if (isDone) {
      main.appendChild(makeTagBadge(strings['live.doneBadge'], 'ag-session-tag-done'));
    }

    const relTime = formatRelativeUpdateTime(item.updateTime, now, strings);
    if (relTime) {
      const timeSpan = doc.createElement('span');
      timeSpan.className = 'ag-live-time';
      timeSpan.textContent = relTime;
      if (item.updateTime) timeSpan.title = item.updateTime;
      main.appendChild(timeSpan);
    }

    const summaryText = truncateSummary(item.summary ?? item.title);
    if (summaryText && summaryText !== titleSpan.textContent) {
      const sumSpan = doc.createElement('span');
      sumSpan.className = 'ag-live-summary';
      sumSpan.textContent = summaryText;
      sumSpan.title = item.summary ?? item.title ?? summaryText;
      main.appendChild(sumSpan);
    }

    const actions = doc.createElement('div');
    actions.className = 'ag-live-item-actions';

    const openLink = doc.createElement('a');
    openLink.className = 'btn sm ag-live-open';
    openLink.href = `conversation://${encodeURIComponent(item.id)}`;
    openLink.dataset.agAction = 'open-conversation';
    openLink.dataset.conversationId = item.id;
    openLink.title = strings['live.openSessionTitle'].replace('{0}', item.id.slice(0, 8));
    openLink.textContent = strings['live.openSession'];
    actions.appendChild(openLink);

    if (isRecent) {
      const archiveBtn = doc.createElement('button');
      archiveBtn.type = 'button';
      archiveBtn.className = 'btn sm ag-live-archive';
      archiveBtn.dataset.agAction = 'archive-conversation';
      archiveBtn.dataset.conversationId = item.id;
      const busy = archivingBatch || archivingId === item.id;
      archiveBtn.disabled = busy || !options.onArchiveConversation;
      archiveBtn.textContent = archivingId === item.id ? strings['live.archivingSession'] : strings['live.archiveSession'];
      archiveBtn.addEventListener('click', () => {
        if (!options.onArchiveConversation || archivingBatch || archivingId) return;
        barError = undefined;
        archivingId = item.id;
        renderLiveBar();
        void options
          .onArchiveConversation(item.id)
          .catch((err) => {
            barError = err instanceof Error && err.message.trim().length > 0 ? err.message : strings['live.archiveError'];
          })
          .finally(() => {
            archivingId = undefined;
            renderLiveBar();
          });
      });
      actions.appendChild(archiveBtn);
    }

    li.append(main, actions);
    return li;
  };

  const resolveGlobalBridgeNotice = (
    snap: LiveSessionsSnapshot | undefined,
    strings: LiveStrings,
  ): { tone: 'waiting' | 'warn'; text: string } | undefined => {
    if (!options.isGlobalView?.()) return undefined;
    const cs = snap?.conversationService;
    if (!cs) return undefined;
    if (!cs.available) {
      if (cs.reason === 'missing_env') {
        return { tone: 'waiting', text: strings['live.globalBridgeWaiting'] };
      }
      return { tone: 'warn', text: strings['live.globalBridgeUnreachable'] };
    }
    if (cs.hasProjectId === false) {
      return { tone: 'waiting', text: strings['live.globalProjectPending'] };
    }
    return undefined;
  };

  const renderLiveBar = () => {
    const { liveBar } = options;
    if (!liveBar) return;

    const snap = options.getSnapshot();
    const strings = options.getStrings();
    const now = nowFn();
    const { matched, recentMatched, completedIds, doneTaskKeys } = indexSessions();
    const bridgeNotice = resolveGlobalBridgeNotice(snap, strings);

    if (matched.length === 0 && recentMatched.length === 0 && !bridgeNotice && !barError) {
      liveBar.hidden = true;
      liveBar.replaceChildren();
      return;
    }

    liveBar.hidden = false;
    liveBar.setAttribute('role', 'status');
    liveBar.setAttribute('aria-live', 'polite');

    const children: Node[] = [];

    if (bridgeNotice) {
      const noticeEl = doc.createElement('div');
      noticeEl.className = `ag-bridge-notice ag-bridge-notice-${bridgeNotice.tone}`;
      noticeEl.dataset.agBridgeNotice = bridgeNotice.tone;
      noticeEl.textContent = bridgeNotice.text;
      children.push(noticeEl);
    }

    if (matched.length > 0) {
      const section = doc.createElement('div');
      section.className = 'ag-live-section';

      const header = doc.createElement('div');
      header.className = 'ag-live-section-head';

      const dot = doc.createElement('i');
      dot.className = isCancellingOnly(matched) ? 'ag-live-dot ag-live-dot-cancelling' : 'ag-live-dot';
      dot.setAttribute('aria-hidden', 'true');

      const label = doc.createElement('strong');
      label.className = 'ag-live-bar-label';
      label.textContent = strings['live.barLabel'].replace('{0}', String(matched.length));

      header.append(dot, label);

      const list = doc.createElement('ul');
      list.className = 'ag-live-list';
      for (const item of matched) {
        list.appendChild(renderSessionRow(item, { isRecent: false, isDone: false, now, strings }));
      }

      section.append(header, list);
      children.push(section);
    }

    if (recentMatched.length > 0) {
      const section = doc.createElement('div');
      section.className = 'ag-live-section ag-recent-section';

      const header = doc.createElement('div');
      header.className = 'ag-live-section-head';

      const label = doc.createElement('strong');
      label.className = 'ag-live-bar-label';
      label.textContent = strings['live.recentLabel'].replace('{0}', String(recentMatched.length));
      header.appendChild(label);

      if (completedIds.length > 0) {
        const archiveAllBtn = doc.createElement('button');
        archiveAllBtn.type = 'button';
        archiveAllBtn.className = 'btn sm ag-archive-completed';
        archiveAllBtn.dataset.agAction = 'archive-completed';
        archiveAllBtn.disabled = archivingBatch || Boolean(archivingId) || !options.onArchiveCompleted;
        archiveAllBtn.textContent = archivingBatch
          ? strings['live.archivingSession']
          : strings['live.archiveCompletedCount'].replace('{0}', String(completedIds.length));
        archiveAllBtn.addEventListener('click', () => {
          if (!options.onArchiveCompleted || archivingBatch || archivingId) return;
          barError = undefined;
          archivingBatch = true;
          renderLiveBar();
          void options
            .onArchiveCompleted()
            .catch((err) => {
              barError = err instanceof Error && err.message.trim().length > 0 ? err.message : strings['live.archiveError'];
            })
            .finally(() => {
              archivingBatch = false;
              renderLiveBar();
            });
        });
        header.appendChild(archiveAllBtn);
      }

      const list = doc.createElement('ul');
      list.className = 'ag-live-list ag-recent-list';
      for (const item of recentMatched) {
        const isDone = Boolean(item.kind === 'task' && item.taskId && doneTaskKeys.has(`${item.plan}\u0000${item.taskId}`));
        list.appendChild(renderSessionRow(item, { isRecent: true, isDone, now, strings }));
      }

      section.append(header, list);
      children.push(section);
    }

    if (barError) {
      const errEl = doc.createElement('p');
      errEl.className = 'ag-live-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = barError;
      children.push(errEl);
    }

    liveBar.replaceChildren(...children);
  };

  const syncRows = (planNameById: ReadonlyMap<string, string>, byTask: ReadonlyMap<string, LiveSessionInfo[]>) => {
    const strings = options.getStrings();
    const now = nowFn();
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

      const cancelling = isCancellingOnly(live);
      const text = cancelling ? strings['live.cancellingBadge'] : strings['live.badge'];
      const title = sessionTooltip(live, now, strings, true);
      if (existing) {
        updatePill(existing, 'task', text, title, cancelling);
      } else {
        acts.prepend(makeLivePill(doc, 'task', text, title, cancelling));
      }
    }
  };

  const syncCards = (planNameById: ReadonlyMap<string, string>, byPlan: ReadonlyMap<string, LiveSessionInfo[]>) => {
    const strings = options.getStrings();
    const now = nowFn();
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

      const cancelling = isCancellingOnly(live);
      const text =
        live.length > 1
          ? strings['live.planCount'].replace('{0}', String(live.length))
          : cancelling
            ? strings['live.cancellingBadge']
            : strings['live.badge'];
      const title = sessionTooltip(live, now, strings, false);
      if (existing) {
        updatePill(existing, 'plan', text, title, cancelling);
      } else {
        marks.prepend(makeLivePill(doc, 'plan', text, title, cancelling));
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
    const now = nowFn();
    const cancelling = isCancellingOnly(live);
    const text = cancelling ? strings['live.cancellingBadge'] : strings['live.badge'];
    const title = sessionTooltip(live, now, strings, true);
    if (existing) {
      updatePill(existing, 'detail', text, title, cancelling);
    } else {
      const pill = makeLivePill(doc, 'detail', text, title, cancelling);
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
    renderLiveBar();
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
