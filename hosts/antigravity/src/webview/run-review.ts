import type { AutopilotDecisionView, JournalCommitView, PlanView, ShareConflictView } from '../../../../core/panel/src/index.ts';
import type { DecisionReviewStatus, WorkspaceMode } from '../../../../core/reader/src/index.ts';
import type barEn from './i18n/en.json';

export type ReviewStrings = typeof barEn;

export interface GitAheadCommitView {
  hash: string;
  message: string;
}

export interface UnpushedCommitsView {
  branch: string | null;
  journalCommits: JournalCommitView[];
  journalRawLines: string[];
  gitAvailable: boolean;
  isGitRepo: boolean;
  hasUpstream: boolean;
  upstream: string | null;
  gitBranch: string | null;
  aheadCount: number;
  aheadCommits: GitAheadCommitView[];
  unmergedFiles: string[];
  dirtyCount: number;
}

export interface RunReviewViewData {
  plan: string;
  planName: string;
  hasJournal: boolean;
  journalFile: string | null;
  journalOpen: boolean;
  journalDate: string | null;
  handoff: string | null;
  workspaceMode: WorkspaceMode;
  autopilotDecisions: AutopilotDecisionView[];
  shareConflicts: ShareConflictView[];
  unpushedCommits: UnpushedCommitsView;
}

export interface RunReviewSnapshot {
  plans: readonly PlanView[];
  revision?: number;
  language?: string;
  focusPlan?: string;
}

export interface RunReviewManagerOptions {
  panelRoot: HTMLElement;
  reviewBar: HTMLElement | null;
  getSnapshot: () => RunReviewSnapshot | undefined;
  getStrings: () => ReviewStrings;
  loadRunReview: (planId: string) => Promise<RunReviewViewData>;
  reviewDecision: (params: {
    plan: string;
    decisionId: string;
    status: DecisionReviewStatus;
    journalFile?: string | null;
  }) => Promise<RunReviewViewData>;
  onOpenPlanFile: (planId: string, file: string) => Promise<void>;
  onOpenWorkspaceFile: (file: string) => Promise<void>;
  onOpenChatPrompt: (planId: string, prompt: string) => Promise<void>;
  onNotice?: (message: string) => void;
  doc?: Document;
}

export interface RunReviewManager {
  sync(): void;
  openForPlan(planId: string): void;
  dispose(): void;
}

/** Validates and narrows an unknown `pr_run_review` / `pr_review_autopilot_decision` payload. */
export function asRunReviewData(raw: unknown): RunReviewViewData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.plan !== 'string' || typeof obj.planName !== 'string' || typeof obj.hasJournal !== 'boolean') {
    return undefined;
  }
  if (!Array.isArray(obj.autopilotDecisions) || !Array.isArray(obj.shareConflicts)) return undefined;
  if (!obj.unpushedCommits || typeof obj.unpushedCommits !== 'object') return undefined;
  return obj as unknown as RunReviewViewData;
}

/** Counts pending decisions, share conflicts, and unpushed commits requiring owner attention. */
export function attentionCount(data: RunReviewViewData): number {
  const pendingDecisions = data.autopilotDecisions.filter((d) => d.reviewStatus !== 'approved').length;
  const conflicts = data.shareConflicts.length + data.unpushedCommits.unmergedFiles.length;
  const unpushed = data.unpushedCommits.aheadCount > 0 ? data.unpushedCommits.aheadCount : data.unpushedCommits.journalCommits.length;
  return pendingDecisions + conflicts + unpushed;
}

/** Returns true when the latest journal or git repository has items awaiting review or push. */
export function hasAttentionItems(data: RunReviewViewData): boolean {
  return attentionCount(data) > 0;
}

/** Builds a contextual chat prompt to inspect or revert an `[autopilot]` decision. */
export function buildDecisionChatPrompt(data: RunReviewViewData, decision: AutopilotDecisionView): string {
  const journalRef = data.journalFile ?? 'notes/run-*.md';
  const lines = [
    `Review or revert [autopilot] decision ${decision.id} in plan ${data.planName} (${journalRef}):`,
    `- Task: ${decision.taskId}`,
    `- Status: ${decision.reviewStatus}`,
    `- Decision: ${decision.text}`,
  ];
  if (decision.reviewNote) lines.push(`- Note: ${decision.reviewNote}`);
  lines.push('Inspect the affected files and revert or adjust this decision if needed.');
  return lines.join('\n');
}

/** Builds a contextual chat prompt to resolve a `share` worktree conflict. */
export function buildConflictChatPrompt(data: RunReviewViewData, conflict: ShareConflictView): string {
  const lines = [`Resolve share worktree conflict for task ${conflict.taskId} in plan ${data.planName}:`];
  if (conflict.branch) lines.push(`- Branch: ${conflict.branch}`);
  if (conflict.commits.length > 0) lines.push(`- Commits: ${conflict.commits.join(', ')}`);
  if (conflict.files.length > 0) lines.push(`- Files: ${conflict.files.join(', ')}`);
  lines.push(`- Detail: ${conflict.detail}`);
  return lines.join('\n');
}

function makePill(doc: Document, label: string, tone: 'ok' | 'warn' | 'danger' | 'neutral'): HTMLSpanElement {
  const span = doc.createElement('span');
  span.className = `pill ag-review-pill ag-review-pill-${tone}`;
  span.textContent = label;
  return span;
}

function decisionStatusLabel(status: DecisionReviewStatus, strings: ReviewStrings): string {
  switch (status) {
    case 'approved':
      return strings['review.statusApproved'];
    case 'needs-review':
      return strings['review.statusNeedsReview'];
    default:
      return strings['review.statusPending'];
  }
}

function decisionStatusTone(status: DecisionReviewStatus): 'ok' | 'warn' | 'neutral' {
  if (status === 'approved') return 'ok';
  if (status === 'needs-review') return 'warn';
  return 'neutral';
}

function mergedCommitsToShow(unpushed: UnpushedCommitsView): Array<{ hash: string; message: string | null }> {
  const seen = new Set<string>();
  const out: Array<{ hash: string; message: string | null }> = [];
  for (const c of unpushed.aheadCommits) {
    if (!seen.has(c.hash)) {
      seen.add(c.hash);
      out.push({ hash: c.hash, message: c.message || null });
    }
  }
  for (const jc of unpushed.journalCommits) {
    if (!seen.has(jc.hash)) {
      seen.add(jc.hash);
      out.push({ hash: jc.hash, message: jc.message ?? null });
    }
  }
  return out;
}

/**
 * Enhances the Antigravity panel with a dedicated Run Review section for `[autopilot]`
 * decisions, `share` conflicts, and local commits awaiting `git push`, plus per-plan buttons.
 */
export function createRunReviewManager(options: RunReviewManagerOptions): RunReviewManager {
  const doc = options.doc ?? options.panelRoot.ownerDocument;
  const cacheByPlan = new Map<string, RunReviewViewData>();
  const revisionByPlan = new Map<string, number | undefined>();
  let selectedPlanId: string | undefined;
  let explicitlyOpened = false;
  let dismissed = false;
  let expanded = true;
  let loading = false;
  let barError: string | undefined;
  let pendingDecisionId: string | undefined;
  let pendingAction: DecisionReviewStatus | undefined;
  let loadSeq = 0;
  let syncingDom = false;

  const validPlans = (): PlanView[] => (options.getSnapshot()?.plans ?? []).filter((p) => p.error === undefined);

  const resolveSelectedPlan = (): PlanView | undefined => {
    const plans = validPlans();
    if (plans.length === 0) return undefined;
    if (selectedPlanId) {
      const existing = plans.find((p) => p.id === selectedPlanId);
      if (existing) return existing;
    }
    const focusPlan = options.getSnapshot()?.focusPlan;
    if (focusPlan) {
      const focused = plans.find((p) => p.id === focusPlan || p.name === focusPlan);
      if (focused) return focused;
    }
    return plans[0];
  };

  const syncPlanCardButtons = () => {
    if (syncingDom) return;
    syncingDom = true;
    try {
      const strings = options.getStrings();
      const plans = validPlans();
      const planMap = new Map(plans.map((p) => [p.id, p]));
      const cards = options.panelRoot.querySelectorAll<HTMLElement>('article.plan');
      for (const card of cards) {
        const pact = card.querySelector<HTMLElement>('.pact');
        const planId =
          card.querySelector<HTMLElement>('.header[data-plan]')?.dataset.plan ??
          card.querySelector<HTMLElement>('.pact [data-plan]')?.dataset.plan;
        if (!pact || !planId || !planMap.has(planId)) continue;

        const data = cacheByPlan.get(planId);
        const count = data ? attentionCount(data) : 0;
        const label = count > 0 ? strings['review.planButtonCount'].replace('{0}', String(count)) : strings['review.planButton'];

        let btn = pact.querySelector<HTMLButtonElement>('[data-ag-action="open-run-review"]');
        if (!btn) {
          btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'btn ag-review-card-btn';
          btn.dataset.agAction = 'open-run-review';
          btn.dataset.plan = planId;
          btn.title = strings['review.planButtonTitle'];
          btn.addEventListener('click', () => {
            openForPlan(planId);
          });
          const endGroup = pact.querySelector('.pact-end');
          if (endGroup) pact.insertBefore(btn, endGroup);
          else pact.appendChild(btn);
        } else {
          btn.dataset.plan = planId;
          btn.title = strings['review.planButtonTitle'];
        }
        if (btn.textContent !== label) btn.textContent = label;
        btn.classList.toggle('ag-review-card-btn-alert', count > 0);
      }
    } finally {
      observer.takeRecords();
      syncingDom = false;
    }
  };

  const handleDecisionAction = async (data: RunReviewViewData, decisionId: string, status: DecisionReviewStatus) => {
    if (pendingDecisionId) return;
    const strings = options.getStrings();
    barError = undefined;
    pendingDecisionId = decisionId;
    pendingAction = status;
    renderReviewBar();
    try {
      const updated = await options.reviewDecision({
        plan: data.plan,
        decisionId,
        status,
        journalFile: data.journalFile,
      });
      cacheByPlan.set(data.plan, updated);
      const noticeKey = status === 'approved' ? 'review.approvedNotice' : 'review.flaggedNotice';
      options.onNotice?.(strings[noticeKey].replace('{0}', decisionId));
    } catch (err) {
      barError = err instanceof Error && err.message.trim().length > 0 ? err.message : strings['review.saveErrorFallback'];
    } finally {
      pendingDecisionId = undefined;
      pendingAction = undefined;
      renderReviewBar();
      syncPlanCardButtons();
    }
  };

  const renderDecisionsSection = (data: RunReviewViewData, plan: PlanView | undefined, strings: ReviewStrings): HTMLElement => {
    const section = doc.createElement('section');
    section.className = 'ag-review-section';

    const heading = doc.createElement('h3');
    heading.className = 'ag-review-heading';
    heading.textContent = strings['review.decisionsTitle'];
    section.appendChild(heading);

    if (data.autopilotDecisions.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'ag-review-empty';
      empty.textContent = strings['review.decisionsEmpty'];
      section.appendChild(empty);
      return section;
    }

    const list = doc.createElement('ul');
    list.className = 'ag-review-list';

    for (const d of data.autopilotDecisions) {
      const li = doc.createElement('li');
      li.className = `ag-review-item ag-review-decision-${d.reviewStatus}`;
      li.dataset.decisionId = d.id;

      const meta = doc.createElement('div');
      meta.className = 'ag-review-item-meta';

      const idSpan = doc.createElement('code');
      idSpan.className = 'ag-review-id';
      idSpan.textContent = d.id;
      meta.appendChild(idSpan);

      const taskObj = plan?.tasks.find((t) => t.id === d.taskId);
      const taskBtn = doc.createElement('button');
      taskBtn.type = 'button';
      taskBtn.className = 'btn sm ag-review-link-btn';
      taskBtn.dataset.agAction = 'open-decision-task';
      taskBtn.dataset.taskId = d.taskId;
      taskBtn.textContent = d.taskId;
      taskBtn.title = strings['review.openTask'].replace('{0}', d.taskId);
      taskBtn.addEventListener('click', () => {
        if (taskObj) void options.onOpenPlanFile(data.plan, taskObj.file);
        else if (data.journalFile) void options.onOpenPlanFile(data.plan, data.journalFile);
      });
      meta.appendChild(taskBtn);

      if (d.timestamp) {
        const timeSpan = doc.createElement('span');
        timeSpan.className = 'ag-review-time';
        timeSpan.textContent = d.timestamp;
        meta.appendChild(timeSpan);
      }

      meta.appendChild(makePill(doc, decisionStatusLabel(d.reviewStatus, strings), decisionStatusTone(d.reviewStatus)));

      const textEl = doc.createElement('p');
      textEl.className = 'ag-review-text';
      textEl.textContent = d.text;

      li.append(meta, textEl);

      if (d.reviewNote) {
        const noteEl = doc.createElement('p');
        noteEl.className = 'ag-review-note';
        noteEl.textContent = d.reviewNote;
        li.appendChild(noteEl);
      }

      const actions = doc.createElement('div');
      actions.className = 'ag-review-actions';

      const busy = Boolean(pendingDecisionId);
      const isApprovingThis = pendingDecisionId === d.id && pendingAction === 'approved';
      const isFlaggingThis = pendingDecisionId === d.id && pendingAction === 'needs-review';

      const approveBtn = doc.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = d.reviewStatus === 'approved' ? 'btn sm' : 'btn sm pri';
      approveBtn.dataset.agAction = 'approve-decision';
      approveBtn.dataset.decisionId = d.id;
      approveBtn.disabled = busy || d.reviewStatus === 'approved';
      approveBtn.textContent = isApprovingThis ? strings['review.approving'] : strings['review.approve'];
      approveBtn.addEventListener('click', () => {
        void handleDecisionAction(data, d.id, 'approved');
      });

      const flagBtn = doc.createElement('button');
      flagBtn.type = 'button';
      flagBtn.className = 'btn sm';
      flagBtn.dataset.agAction = 'flag-decision';
      flagBtn.dataset.decisionId = d.id;
      flagBtn.disabled = busy || d.reviewStatus === 'needs-review';
      flagBtn.textContent = isFlaggingThis ? strings['review.flagging'] : strings['review.flagReview'];
      flagBtn.addEventListener('click', () => {
        void handleDecisionAction(data, d.id, 'needs-review');
      });

      const chatBtn = doc.createElement('button');
      chatBtn.type = 'button';
      chatBtn.className = 'btn sm';
      chatBtn.dataset.agAction = 'chat-decision';
      chatBtn.dataset.decisionId = d.id;
      chatBtn.textContent = strings['review.reviewInChat'];
      chatBtn.addEventListener('click', () => {
        void options.onOpenChatPrompt(data.plan, buildDecisionChatPrompt(data, d));
      });

      actions.append(approveBtn, flagBtn, chatBtn);
      li.appendChild(actions);
      list.appendChild(li);
    }

    section.appendChild(list);
    return section;
  };

  const renderConflictsSection = (data: RunReviewViewData, strings: ReviewStrings): HTMLElement | null => {
    if (data.shareConflicts.length === 0) return null;

    const section = doc.createElement('section');
    section.className = 'ag-review-section';

    const heading = doc.createElement('h3');
    heading.className = 'ag-review-heading';
    heading.textContent = strings['review.conflictsTitle'];
    section.appendChild(heading);

    const list = doc.createElement('ul');
    list.className = 'ag-review-list';

    for (const conflict of data.shareConflicts) {
      const li = doc.createElement('li');
      li.className = 'ag-review-item ag-review-conflict';

      const meta = doc.createElement('div');
      meta.className = 'ag-review-item-meta';

      const taskTag = doc.createElement('code');
      taskTag.className = 'ag-review-id';
      taskTag.textContent = conflict.taskId;
      meta.appendChild(taskTag);

      if (conflict.branch) {
        meta.appendChild(makePill(doc, strings['review.branchLabel'].replace('{0}', conflict.branch), 'danger'));
      }
      for (const sha of conflict.commits) {
        const shaEl = doc.createElement('code');
        shaEl.className = 'ag-review-sha';
        shaEl.textContent = sha;
        meta.appendChild(shaEl);
      }

      const detail = doc.createElement('p');
      detail.className = 'ag-review-text';
      detail.textContent = conflict.detail;
      li.append(meta, detail);

      const actions = doc.createElement('div');
      actions.className = 'ag-review-actions';

      for (const file of conflict.files) {
        const fileBtn = doc.createElement('button');
        fileBtn.type = 'button';
        fileBtn.className = 'btn sm ag-review-link-btn';
        fileBtn.dataset.agAction = 'open-conflict-file';
        fileBtn.dataset.file = file;
        fileBtn.textContent = file;
        fileBtn.title = strings['review.openFile'].replace('{0}', file);
        fileBtn.addEventListener('click', () => {
          void options.onOpenWorkspaceFile(file);
        });
        actions.appendChild(fileBtn);
      }

      const chatBtn = doc.createElement('button');
      chatBtn.type = 'button';
      chatBtn.className = 'btn sm';
      chatBtn.dataset.agAction = 'chat-conflict';
      chatBtn.textContent = strings['review.resolveInChat'];
      chatBtn.addEventListener('click', () => {
        void options.onOpenChatPrompt(data.plan, buildConflictChatPrompt(data, conflict));
      });
      actions.appendChild(chatBtn);

      li.appendChild(actions);
      list.appendChild(li);
    }

    section.appendChild(list);
    return section;
  };

  const renderUnpushedSection = (data: RunReviewViewData, strings: ReviewStrings): HTMLElement | null => {
    const { unpushedCommits } = data;
    const commits = mergedCommitsToShow(unpushedCommits);
    if (commits.length === 0 && unpushedCommits.unmergedFiles.length === 0 && !unpushedCommits.isGitRepo) {
      return null;
    }

    const section = doc.createElement('section');
    section.className = 'ag-review-section';

    const heading = doc.createElement('h3');
    heading.className = 'ag-review-heading';
    heading.textContent = strings['review.unpushedTitle'];
    section.appendChild(heading);

    const summary = doc.createElement('p');
    summary.className = 'ag-review-sub';
    if (unpushedCommits.isGitRepo && unpushedCommits.hasUpstream && unpushedCommits.upstream) {
      summary.textContent = strings['review.unpushedAhead']
        .replace('{0}', String(unpushedCommits.aheadCount))
        .replace('{1}', unpushedCommits.upstream);
    } else if (unpushedCommits.isGitRepo && !unpushedCommits.hasUpstream && unpushedCommits.gitBranch) {
      summary.textContent = strings['review.unpushedNoUpstream'].replace('{0}', unpushedCommits.gitBranch);
    } else if (commits.length > 0) {
      summary.textContent = strings['review.unpushedJournal'].replace('{0}', String(commits.length));
    } else {
      summary.textContent = strings['review.unpushedEmpty'];
    }
    section.appendChild(summary);

    if (commits.length > 0) {
      const list = doc.createElement('ul');
      list.className = 'ag-review-commits';
      for (const c of commits) {
        const li = doc.createElement('li');
        li.className = 'ag-review-commit';
        const sha = doc.createElement('code');
        sha.className = 'ag-review-sha';
        sha.textContent = c.hash;
        li.appendChild(sha);
        if (c.message) {
          li.appendChild(doc.createTextNode(` — ${c.message}`));
        }
        list.appendChild(li);
      }
      section.appendChild(list);
    }

    if (unpushedCommits.unmergedFiles.length > 0) {
      const label = doc.createElement('p');
      label.className = 'ag-review-sub ag-review-unmerged-label';
      label.textContent = strings['review.unmergedFiles'];
      section.appendChild(label);

      const filesWrap = doc.createElement('div');
      filesWrap.className = 'ag-review-actions';
      for (const file of unpushedCommits.unmergedFiles) {
        const fileBtn = doc.createElement('button');
        fileBtn.type = 'button';
        fileBtn.className = 'btn sm ag-review-link-btn';
        fileBtn.dataset.agAction = 'open-unmerged-file';
        fileBtn.dataset.file = file;
        fileBtn.textContent = file;
        fileBtn.title = strings['review.openFile'].replace('{0}', file);
        fileBtn.addEventListener('click', () => {
          void options.onOpenWorkspaceFile(file);
        });
        filesWrap.appendChild(fileBtn);
      }
      section.appendChild(filesWrap);
    }

    return section;
  };

  const renderReviewBar = () => {
    const { reviewBar } = options;
    if (!reviewBar) return;

    const plans = validPlans();
    const targetPlan = resolveSelectedPlan();
    if (!targetPlan) {
      reviewBar.hidden = true;
      reviewBar.replaceChildren();
      return;
    }

    const strings = options.getStrings();
    const data = cacheByPlan.get(targetPlan.id);
    const shouldShow =
      !dismissed &&
      (explicitlyOpened || Boolean(barError) || (data !== undefined && (hasAttentionItems(data) || data.autopilotDecisions.length > 0)));

    if (!shouldShow) {
      reviewBar.hidden = true;
      reviewBar.replaceChildren();
      return;
    }

    reviewBar.hidden = false;
    reviewBar.setAttribute('role', 'region');
    reviewBar.setAttribute('aria-label', strings['review.title']);

    const children: Node[] = [];

    // Header bar.
    const header = doc.createElement('div');
    header.className = 'ag-review-head';

    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-review-title-wrap';

    const title = doc.createElement('strong');
    title.className = 'ag-review-title';
    title.textContent = strings['review.title'];
    titleWrap.appendChild(title);

    if (plans.length > 1) {
      const select = doc.createElement('select');
      select.className = 'ag-review-plan-select';
      select.setAttribute('aria-label', strings['review.selectPlan']);
      for (const p of plans) {
        const opt = doc.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        opt.selected = p.id === targetPlan.id;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        openForPlan(select.value);
      });
      titleWrap.appendChild(select);
    } else {
      const planTag = doc.createElement('span');
      planTag.className = 'ag-review-plan-name';
      planTag.textContent = targetPlan.name;
      titleWrap.appendChild(planTag);
    }

    if (data) {
      const pending = data.autopilotDecisions.filter((d) => d.reviewStatus === 'pending').length;
      const flagged = data.autopilotDecisions.filter((d) => d.reviewStatus === 'needs-review').length;
      const approved = data.autopilotDecisions.filter((d) => d.reviewStatus === 'approved').length;
      const conflicts = data.shareConflicts.length + data.unpushedCommits.unmergedFiles.length;
      const unpushed = data.unpushedCommits.aheadCount > 0 ? data.unpushedCommits.aheadCount : data.unpushedCommits.journalCommits.length;

      if (pending > 0) titleWrap.appendChild(makePill(doc, strings['review.badgePending'].replace('{0}', String(pending)), 'warn'));
      if (flagged > 0) titleWrap.appendChild(makePill(doc, strings['review.badgeNeedsReview'].replace('{0}', String(flagged)), 'warn'));
      if (approved > 0) titleWrap.appendChild(makePill(doc, strings['review.badgeApproved'].replace('{0}', String(approved)), 'ok'));
      if (conflicts > 0) titleWrap.appendChild(makePill(doc, strings['review.badgeConflicts'].replace('{0}', String(conflicts)), 'danger'));
      if (unpushed > 0) titleWrap.appendChild(makePill(doc, strings['review.badgeUnpushed'].replace('{0}', String(unpushed)), 'neutral'));
    }

    const headActions = doc.createElement('div');
    headActions.className = 'ag-review-head-actions';

    if (data?.journalFile) {
      const journalFile = data.journalFile;
      const openBtn = doc.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn sm';
      openBtn.dataset.agAction = 'open-review-journal';
      openBtn.textContent = strings['review.openJournal'];
      openBtn.addEventListener('click', () => {
        void options.onOpenPlanFile(data.plan, journalFile);
      });
      headActions.appendChild(openBtn);
    }

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn sm';
    refreshBtn.dataset.agAction = 'refresh-run-review';
    refreshBtn.disabled = loading;
    refreshBtn.textContent = strings['review.refresh'];
    refreshBtn.addEventListener('click', () => {
      void fetchForPlan(targetPlan.id, true);
    });
    headActions.appendChild(refreshBtn);

    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn sm';
    toggleBtn.dataset.agAction = 'toggle-run-review';
    toggleBtn.setAttribute('aria-expanded', String(expanded));
    toggleBtn.textContent = expanded ? strings['review.collapse'] : strings['review.expand'];
    toggleBtn.addEventListener('click', () => {
      expanded = !expanded;
      renderReviewBar();
    });
    headActions.appendChild(toggleBtn);

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn sm';
    closeBtn.dataset.agAction = 'close-run-review';
    closeBtn.textContent = strings['review.close'];
    closeBtn.addEventListener('click', () => {
      dismissed = true;
      explicitlyOpened = false;
      renderReviewBar();
    });
    headActions.appendChild(closeBtn);

    header.append(titleWrap, headActions);
    children.push(header);

    if (barError) {
      const errEl = doc.createElement('p');
      errEl.className = 'ag-review-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = barError;
      children.push(errEl);
    }

    if (expanded) {
      const body = doc.createElement('div');
      body.className = 'ag-review-body';

      if (loading && !data) {
        const loadingEl = doc.createElement('p');
        loadingEl.className = 'ag-review-empty';
        loadingEl.textContent = strings['review.loading'];
        body.appendChild(loadingEl);
      } else if (data) {
        if (!data.hasJournal) {
          const emptyJournal = doc.createElement('p');
          emptyJournal.className = 'ag-review-empty';
          emptyJournal.textContent = strings['review.emptyJournal'];
          body.appendChild(emptyJournal);
        } else {
          const journalMeta = doc.createElement('p');
          journalMeta.className = 'ag-review-sub';
          const statusWord = data.journalOpen ? strings['review.journalStatusOpen'] : strings['review.journalStatusClosed'];
          journalMeta.textContent = `${data.journalFile ?? ''} (${statusWord} · ${data.workspaceMode})`;
          body.appendChild(journalMeta);
          body.appendChild(renderDecisionsSection(data, targetPlan, strings));
        }

        const conflictsEl = renderConflictsSection(data, strings);
        if (conflictsEl) body.appendChild(conflictsEl);

        const unpushedEl = renderUnpushedSection(data, strings);
        if (unpushedEl) body.appendChild(unpushedEl);
      }

      children.push(body);
    }

    reviewBar.replaceChildren(...children);
  };

  const fetchForPlan = async (planId: string, force = false): Promise<void> => {
    const rev = options.getSnapshot()?.revision;
    if (!force && cacheByPlan.has(planId) && revisionByPlan.get(planId) === rev) {
      renderReviewBar();
      syncPlanCardButtons();
      return;
    }

    const seq = ++loadSeq;
    loading = true;
    barError = undefined;
    renderReviewBar();

    try {
      const data = await options.loadRunReview(planId);
      if (seq !== loadSeq) return;
      cacheByPlan.set(planId, data);
      revisionByPlan.set(planId, rev);
    } catch (err) {
      if (seq !== loadSeq) return;
      const strings = options.getStrings();
      barError = err instanceof Error && err.message.trim().length > 0 ? err.message : strings['review.errorFallback'];
    } finally {
      if (seq === loadSeq) {
        loading = false;
        renderReviewBar();
        syncPlanCardButtons();
      }
    }
  };

  const openForPlan = (planId: string) => {
    selectedPlanId = planId;
    explicitlyOpened = true;
    dismissed = false;
    expanded = true;
    renderReviewBar();
    void fetchForPlan(planId, true);
  };

  const sync = () => {
    const targetPlan = resolveSelectedPlan();
    if (!targetPlan) {
      selectedPlanId = undefined;
      renderReviewBar();
      syncPlanCardButtons();
      return;
    }
    selectedPlanId = targetPlan.id;
    syncPlanCardButtons();
    void fetchForPlan(targetPlan.id);
  };

  const observer = new MutationObserver(() => {
    syncPlanCardButtons();
  });
  observer.observe(options.panelRoot, { childList: true, subtree: true });

  sync();

  return {
    sync,
    openForPlan,
    dispose() {
      observer.disconnect();
    },
  };
}
