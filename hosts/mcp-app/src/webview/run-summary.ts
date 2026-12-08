// Lightweight interactive inline card component for `show_run_summary` (closing summary & local telemetry).
import type {
  AutopilotDecisionView,
  OwnerInboxView,
  RunEntryTokensView,
  RunTelemetryView,
  RunTokensView,
  ShareConflictView,
} from '../../../../core/panel/src/index.ts';
import type { DecisionReviewStatus, ProgressSnapshot, RunResultCode, Tier, WorkspaceMode } from '../../../../core/reader/src/index.ts';
import type barEn from './i18n/en.json';
import { planResourceUri, taskResourceUri, type ModelContextContentBlock, type ModelContextResourceLinkBlock } from './model-context.ts';
import { createPromptButton, openPlanText, runTaskPrompt, type SendPrompt } from './prompt-buttons.ts';
import type { UnpushedCommitsView } from './run-review.ts';

export type SummaryStrings = typeof barEn;
export type RunSummaryTab = 'overview' | 'decisions' | 'owner';

/**
 * The fields `show_run_summary` sends and this screen reads, and nothing else: the result counts
 * against the client's tool-result limit and the model reads it whole. payload-contract.test.ts
 * holds the server to these lists; the payload types below are checked against them. The nested
 * views from the panel model (decisions, inbox, conflicts, telemetry, commits) go as they are.
 */
export const RUN_SUMMARY_FIELDS = {
  payload: [
    'kind',
    'plan',
    'planName',
    'planRelativePath',
    'language',
    'locale',
    'hasJournal',
    'journalFile',
    'journalOpen',
    'workspaceMode',
    'progressBefore',
    'progressAfter',
    'deltaDone',
    'autopilotDecisions',
    'decisionCounts',
    'waitingTasks',
    'ownerInbox',
    'shareConflicts',
    'unpushedCommits',
    'surprises',
    'telemetry',
    'tokens',
    'totals',
    'phases',
  ],
  decisionCounts: ['total', 'pending', 'approved', 'needsReview'],
  waitingTask: ['taskId', 'title', 'file', 'action', 'resourceUri'],
  tokens: ['entries', 'total'],
  tokenEntry: ['taskId', 'line', 'tokens'],
  totals: ['tasks', 'seconds', 'escalations', 'tokens'],
  phase: ['dir', 'title', 'seconds', 'tasks'],
  phaseTask: ['id', 'title', 'result', 'tier', 'model', 'seconds', 'tokens', 'escalated'],
} as const;

/** The header of the latest run; a time or a token total the journal does not give is null. */
export interface RunSummaryTotalsData {
  tasks: number;
  seconds: number | null;
  escalations: number;
  tokens: number | null;
}

/** One task of the latest run, its journal entries folded into one row. */
export interface RunSummaryTaskRowData {
  id: string;
  title: string;
  result: RunResultCode;
  tier: Tier | null;
  model: string | null;
  seconds: number | null;
  tokens: number | null;
  escalated: boolean;
}

/** A phase of the plan with the run's tasks in it; `dir` and `title` are null for the tasks no phase holds. */
export interface RunSummaryPhaseData {
  dir: string | null;
  title: string | null;
  seconds: number | null;
  tasks: RunSummaryTaskRowData[];
}

export interface RunSummaryWaitingItemData {
  taskId: string;
  title: string;
  file: string | null;
  action: string;
  /** Null when the task is not in the plan: the screen then offers no "attach" button. */
  resourceUri: string | null;
}

export interface RunSummaryViewData {
  kind: 'run-summary';
  plan: string;
  planName: string;
  planRelativePath: string;
  language: string;
  locale: string;
  hasJournal: boolean;
  journalFile: string | null;
  journalOpen: boolean;
  workspaceMode: WorkspaceMode;
  progressBefore: ProgressSnapshot | null;
  progressAfter: ProgressSnapshot;
  deltaDone: number;
  autopilotDecisions: AutopilotDecisionView[];
  decisionCounts: {
    total: number;
    pending: number;
    approved: number;
    needsReview: number;
  };
  waitingTasks: RunSummaryWaitingItemData[];
  ownerInbox: OwnerInboxView;
  shareConflicts: ShareConflictView[];
  unpushedCommits: UnpushedCommitsView;
  surprises: string[];
  telemetry: RunTelemetryView;
  tokens: RunTokensView;
  totals: RunSummaryTotalsData;
  phases: RunSummaryPhaseData[];
}

type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Compile-time check: each payload type has exactly the fields of its list in `RUN_SUMMARY_FIELDS`. */
export type RunSummaryFieldsCheck = [
  Assert<SameKeys<keyof RunSummaryViewData, (typeof RUN_SUMMARY_FIELDS.payload)[number]>>,
  Assert<SameKeys<keyof RunSummaryViewData['decisionCounts'], (typeof RUN_SUMMARY_FIELDS.decisionCounts)[number]>>,
  Assert<SameKeys<keyof RunSummaryWaitingItemData, (typeof RUN_SUMMARY_FIELDS.waitingTask)[number]>>,
  Assert<SameKeys<keyof RunTokensView, (typeof RUN_SUMMARY_FIELDS.tokens)[number]>>,
  Assert<SameKeys<keyof RunEntryTokensView, (typeof RUN_SUMMARY_FIELDS.tokenEntry)[number]>>,
  Assert<SameKeys<keyof RunSummaryTotalsData, (typeof RUN_SUMMARY_FIELDS.totals)[number]>>,
  Assert<SameKeys<keyof RunSummaryPhaseData, (typeof RUN_SUMMARY_FIELDS.phase)[number]>>,
  Assert<SameKeys<keyof RunSummaryTaskRowData, (typeof RUN_SUMMARY_FIELDS.phaseTask)[number]>>,
];

/** A token count as the payload sends it: a whole number, or `null` where the journal has none. */
const isTokenCount = (value: unknown): boolean =>
  value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
const isCount = (value: unknown): boolean => value !== null && isTokenCount(value);
const isSeconds = (value: unknown): boolean => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === 'string';

/** The header of the run: counts, and a time and a token total that may be unknown. */
function isRunTotals(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const t = raw as Partial<Record<keyof RunSummaryTotalsData, unknown>>;
  return isCount(t.tasks) && isSeconds(t.seconds) && isCount(t.escalations) && isTokenCount(t.tokens);
}

/** A task row: text, the result code, and a time and tokens that may be unknown. */
function isRunTaskRow(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Partial<Record<keyof RunSummaryTaskRowData, unknown>>;
  return (
    typeof r.id === 'string' &&
    typeof r.title === 'string' &&
    typeof r.result === 'string' &&
    isTextOrNull(r.tier) &&
    isTextOrNull(r.model) &&
    isSeconds(r.seconds) &&
    isTokenCount(r.tokens) &&
    typeof r.escalated === 'boolean'
  );
}

/** The phases of the run, each with its rows. */
function isRunPhases(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  return raw.every((phase: unknown) => {
    if (!phase || typeof phase !== 'object') return false;
    const p = phase as Partial<Record<keyof RunSummaryPhaseData, unknown>>;
    return isTextOrNull(p.dir) && isTextOrNull(p.title) && isSeconds(p.seconds) && Array.isArray(p.tasks) && p.tasks.every(isRunTaskRow);
  });
}

/** The `tokens` block holds per-entry counts and their total; anything else is not a run summary. */
function isRunTokens(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const tokens = raw as Partial<Record<keyof RunTokensView, unknown>>;
  if (!isTokenCount(tokens.total) || !Array.isArray(tokens.entries)) return false;
  return tokens.entries.every((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return false;
    const e = entry as Partial<Record<keyof RunEntryTokensView, unknown>>;
    return typeof e.taskId === 'string' && typeof e.line === 'number' && isTokenCount(e.tokens);
  });
}

export interface RunSummaryViewOptions {
  root: HTMLElement;
  getStrings: (locale?: string) => SummaryStrings;
  canUpdateModelContext: () => boolean;
  updateModelContext: (params: { content: ModelContextContentBlock[] }) => Promise<unknown>;
  /** True when «Attach» sends the `resource_link` after the text; text alone otherwise. */
  resourceLinks?: boolean;
  canCallTools: () => boolean;
  onReviewDecision?: (params: {
    plan: string;
    decisionId: string;
    status: DecisionReviewStatus;
    journalFile?: string | null;
  }) => Promise<{ decisions: AutopilotDecisionView[] } | undefined>;
  onOpenFile?: (planDir: string, file: string) => Promise<void>;
  onRefresh?: (planName: string) => Promise<RunSummaryViewData | undefined>;
  /** True when the host advertised `message` and the host entry brings no prompt buttons of its own. */
  canSendMessage?: () => boolean;
  /** Puts a prompt in the host's message box (`app.sendMessage`). */
  sendMessage?: SendPrompt;
  doc?: Document;
}

export interface RunSummaryController {
  setData(data: RunSummaryViewData): void;
  setLoading(text?: string): void;
  setError(message: string): void;
  setTab(tab: RunSummaryTab): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Validates and narrows an unknown `show_run_summary` tool structuredContent payload. */
export function asRunSummaryPayload(raw: unknown): RunSummaryViewData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== 'run-summary') return undefined;
  if (typeof obj.plan !== 'string' || typeof obj.planName !== 'string' || typeof obj.hasJournal !== 'boolean') return undefined;
  if (!obj.telemetry || typeof obj.telemetry !== 'object' || !Array.isArray(obj.autopilotDecisions)) return undefined;
  if (!isRunTokens(obj.tokens) || !isRunTotals(obj.totals) || !isRunPhases(obj.phases)) return undefined;
  return obj as unknown as RunSummaryViewData;
}

/** Builds a `plan-relay://` `resource_link` for the latest autopilot journal or plan overview. */
export function buildRunLogResourceLink(data: RunSummaryViewData): ModelContextResourceLinkBlock {
  const basePath = data.planRelativePath.endsWith('/') ? data.planRelativePath.slice(0, -1) : data.planRelativePath;
  if (data.hasJournal && data.journalFile) {
    return {
      type: 'resource_link',
      uri: `plan-relay://plan/${encodeURIComponent(data.planName)}/run/latest`,
      name: `${data.planName} — ${data.journalFile}`,
      description: `Latest autopilot journal for ${data.planName}: ${basePath}/${data.journalFile}`,
      mimeType: 'text/markdown',
    };
  }
  return {
    type: 'resource_link',
    uri: planResourceUri(data.planName),
    name: `${data.planName} — PLAN.md`,
    description: `Plan ${data.planName} overview: ${basePath}/PLAN.md`,
    mimeType: 'text/markdown',
  };
}

/** Builds a `plan-relay://` `resource_link` for a task referenced in the run summary. */
export function buildSummaryTaskResourceLink(
  data: RunSummaryViewData,
  taskId: string,
  title: string,
  file: string | null,
): ModelContextResourceLinkBlock {
  const basePath = data.planRelativePath.endsWith('/') ? data.planRelativePath.slice(0, -1) : data.planRelativePath;
  const pathText = file ? `${basePath}/${file}` : basePath;
  return {
    type: 'resource_link',
    uri: taskResourceUri(data.planName, taskId),
    name: `${taskId} — ${title}`,
    description: `Task ${taskId} in plan ${data.planName}: ${pathText}`,
    mimeType: 'text/markdown',
  };
}

function decisionStatusLabel(status: DecisionReviewStatus, strings: SummaryStrings): string {
  if (status === 'approved') return strings['summary.statusApproved'];
  if (status === 'needs-review') return strings['summary.statusNeedsReview'];
  return strings['summary.statusPending'];
}

function createStackedSvgBar(
  doc: Document,
  segments: ReadonlyArray<{ ratio: number; cls: string; title: string }>,
  height = 8,
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ag-sum-bar-svg');
  svg.setAttribute('viewBox', `0 0 100 ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const track = doc.createElementNS(SVG_NS, 'rect');
  track.setAttribute('x', '0');
  track.setAttribute('y', '0');
  track.setAttribute('width', '100');
  track.setAttribute('height', String(height));
  track.setAttribute('rx', String(height / 2));
  track.setAttribute('class', 'ag-sum-bar-track');
  svg.appendChild(track);

  let x = 0;
  for (const seg of segments) {
    if (seg.ratio <= 0) continue;
    const w = Math.min(100 - x, Math.max(0.5, seg.ratio * 100));
    const rect = doc.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', x.toFixed(2));
    rect.setAttribute('y', '0');
    rect.setAttribute('width', w.toFixed(2));
    rect.setAttribute('height', String(height));
    rect.setAttribute('class', seg.cls);
    const title = doc.createElementNS(SVG_NS, 'title');
    title.textContent = seg.title;
    rect.appendChild(title);
    svg.appendChild(rect);
    x += w;
  }

  return svg;
}

/** Creates and mounts the interactive inline Run Summary view inside `options.root`. */
export function createRunSummaryView(options: RunSummaryViewOptions): RunSummaryController {
  const doc = options.doc ?? options.root.ownerDocument;
  let currentData: RunSummaryViewData | undefined;
  let activeTab: RunSummaryTab = 'overview';
  let loadingText: string | undefined;
  let loadError: string | undefined;
  let actionError: string | undefined;
  let attachedLabel: string | undefined;
  let busy = false;
  let pendingDecisionId: string | undefined;
  let promptNotice: string | undefined;

  const getStrings = (): SummaryStrings => options.getStrings(currentData?.locale ?? currentData?.language);

  const canPrompt = (): boolean => Boolean(options.sendMessage && options.canSendMessage?.());

  const promptButton = (action: string, label: string, text: string, taskId?: string): HTMLButtonElement =>
    createPromptButton({
      doc,
      action,
      label,
      text,
      strings: getStrings(),
      send: (params) => (options.sendMessage ? options.sendMessage(params) : Promise.resolve(undefined)),
      onDone: (result) => {
        if ('error' in result) {
          actionError = result.error;
          promptNotice = undefined;
        } else {
          actionError = undefined;
          promptNotice = result.notice;
        }
        render();
      },
      ...(taskId ? { taskId } : {}),
    });

  const ownerPendingTotal = (data: RunSummaryViewData): number => {
    const commits = data.unpushedCommits.aheadCount > 0 ? data.unpushedCommits.aheadCount : data.unpushedCommits.journalCommits.length;
    return data.waitingTasks.length + data.ownerInbox.total + data.shareConflicts.length + commits;
  };

  const attachContext = async (label: string, text: string, link: ModelContextResourceLinkBlock): Promise<void> => {
    if (busy || !options.canUpdateModelContext()) return;
    busy = true;
    actionError = undefined;
    try {
      await options.updateModelContext({ content: options.resourceLinks ? [{ type: 'text', text }, link] : [{ type: 'text', text }] });
      attachedLabel = label;
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['context.errorFallback'];
    } finally {
      busy = false;
      render();
    }
  };

  const clearContext = async (): Promise<void> => {
    if (busy || !options.canUpdateModelContext()) return;
    busy = true;
    actionError = undefined;
    try {
      await options.updateModelContext({ content: [] });
      attachedLabel = undefined;
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['context.errorFallback'];
    } finally {
      busy = false;
      render();
    }
  };

  const reviewDecision = async (data: RunSummaryViewData, decisionId: string, status: DecisionReviewStatus): Promise<void> => {
    if (pendingDecisionId || !options.onReviewDecision) return;
    pendingDecisionId = decisionId;
    actionError = undefined;
    render();
    try {
      const updated = await options.onReviewDecision({
        plan: data.plan,
        decisionId,
        status,
        journalFile: data.journalFile,
      });
      if (updated && currentData) {
        const nextDecisions = updated.decisions;
        currentData = {
          ...currentData,
          autopilotDecisions: nextDecisions,
          decisionCounts: {
            total: nextDecisions.length,
            pending: nextDecisions.filter((d) => d.reviewStatus === 'pending').length,
            approved: nextDecisions.filter((d) => d.reviewStatus === 'approved').length,
            needsReview: nextDecisions.filter((d) => d.reviewStatus === 'needs-review').length,
          },
        };
      }
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['summary.errorFallback'];
    } finally {
      pendingDecisionId = undefined;
      render();
    }
  };

  const handleRefresh = async (): Promise<void> => {
    if (busy || !currentData || !options.onRefresh) return;
    busy = true;
    actionError = undefined;
    render();
    try {
      const refreshed = await options.onRefresh(currentData.planName);
      if (refreshed) currentData = refreshed;
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['summary.errorFallback'];
    } finally {
      busy = false;
      render();
    }
  };

  const renderProgressSection = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const sec = doc.createElement('section');
    sec.className = 'ag-sum-progress';

    const row = doc.createElement('div');
    row.className = 'ag-sum-progress-head';

    const label = doc.createElement('strong');
    label.textContent = strings['summary.progressTitle'];

    const numbers = doc.createElement('span');
    numbers.className = 'ag-sum-progress-nums';
    if (data.progressBefore) {
      numbers.textContent = strings['summary.progressBeforeAfter']
        .replace('{0}', String(data.progressBefore.done))
        .replace('{1}', String(data.progressBefore.total))
        .replace('{2}', String(data.progressBefore.pct))
        .replace('{3}', String(data.progressAfter.done))
        .replace('{4}', String(data.progressAfter.total))
        .replace('{5}', String(data.progressAfter.pct));
    } else {
      numbers.textContent = strings['summary.progressSingle']
        .replace('{0}', String(data.progressAfter.done))
        .replace('{1}', String(data.progressAfter.total))
        .replace('{2}', String(data.progressAfter.pct));
    }

    row.append(label, numbers);
    if (data.deltaDone > 0) {
      const delta = doc.createElement('span');
      delta.className = 'ag-inline-pill ag-pill-available';
      delta.textContent = strings['summary.progressDelta'].replace('{0}', String(data.deltaDone));
      row.appendChild(delta);
    }
    sec.appendChild(row);

    const total = Math.max(1, data.progressAfter.total);
    const beforeDone = data.progressBefore ? Math.min(data.progressBefore.done, data.progressAfter.done) : data.progressAfter.done;
    const gained = Math.max(0, data.progressAfter.done - beforeDone);
    sec.appendChild(
      createStackedSvgBar(doc, [
        { ratio: beforeDone / total, cls: 'ag-seg-done', title: `${beforeDone}/${total}` },
        { ratio: gained / total, cls: 'ag-seg-gained', title: `+${gained}` },
      ]),
    );

    return sec;
  };

  const renderTelemetrySection = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const sec = doc.createElement('section');
    sec.className = 'ag-sum-telemetry';

    const grid = doc.createElement('div');
    grid.className = 'ag-sum-kpi-grid';

    // Card 1: Models distribution, colored by tier (junior / mid / senior)
    const modelCard = doc.createElement('div');
    modelCard.className = 'ag-sum-kpi';
    const modelTitle = doc.createElement('div');
    modelTitle.className = 'ag-sum-kpi-label';
    modelTitle.textContent = strings['summary.modelsTitle'];
    modelCard.appendChild(modelTitle);

    const execTotal = Math.max(1, data.telemetry.totalExecutions);
    const modelClasses: Record<string, string> = {
      flash_lite: 'ag-seg-lite',
      flash: 'ag-seg-flash',
      pro: 'ag-seg-pro',
      haiku: 'ag-seg-lite',
      sonnet: 'ag-seg-flash',
      opus: 'ag-seg-pro',
      other: 'ag-seg-other',
    };
    modelCard.appendChild(
      createStackedSvgBar(
        doc,
        data.telemetry.models.map((m) => ({
          ratio: m.count / execTotal,
          cls: modelClasses[m.model] ?? 'ag-seg-other',
          title: `${m.label}: ${m.count} (${m.pct}%)`,
        })),
        7,
      ),
    );

    const modelLegend = doc.createElement('div');
    modelLegend.className = 'ag-sum-model-legend';
    for (const row of data.telemetry.models) {
      if (row.model === 'other' && row.count === 0) continue;
      const item = doc.createElement('span');
      item.className = `ag-sum-model-chip ag-model-${row.model}`;
      const labelText = row.model === 'other' ? strings['summary.modelOther'] : row.model;
      item.textContent = `${labelText}: ${row.count}`;
      modelLegend.appendChild(item);
    }
    modelCard.appendChild(modelLegend);

    // Card 2: Escalations
    const escCard = doc.createElement('div');
    escCard.className = 'ag-sum-kpi';
    const escTitle = doc.createElement('div');
    escTitle.className = 'ag-sum-kpi-label';
    escTitle.textContent = strings['summary.escalationsTitle'];
    const escVal = doc.createElement('div');
    escVal.className = 'ag-sum-kpi-val';
    escVal.textContent = data.telemetry.escalationRateLabel;
    const escSub = doc.createElement('div');
    escSub.className = 'ag-sum-kpi-sub';
    escSub.textContent = strings['summary.escalationsDetail']
      .replace('{0}', String(data.telemetry.escalationCount))
      .replace('{1}', String(data.telemetry.totalExecutions))
      .replace('{2}', String(data.telemetry.tasksEscalated));
    escCard.append(escTitle, escVal, escSub);

    // Card 3: Duration & runs
    const durCard = doc.createElement('div');
    durCard.className = 'ag-sum-kpi';
    const durTitle = doc.createElement('div');
    durTitle.className = 'ag-sum-kpi-label';
    durTitle.textContent = strings['summary.durationTitle'];
    const durVal = doc.createElement('div');
    durVal.className = 'ag-sum-kpi-val';
    durVal.textContent = data.telemetry.averageTaskDurationLabel;
    const durSub = doc.createElement('div');
    durSub.className = 'ag-sum-kpi-sub';
    durSub.textContent = `${strings['summary.avgWave'].replace('{0}', data.telemetry.averageWaveDurationLabel)} · ${strings[
      'summary.runsCount'
    ]
      .replace('{0}', String(data.telemetry.totalRuns))
      .replace('{1}', String(data.telemetry.totalExecutions))}`;
    durCard.append(durTitle, durVal, durSub);

    grid.append(modelCard, escCard, durCard);
    sec.appendChild(grid);
    return sec;
  };

  const renderDecisionRow = (data: RunSummaryViewData, d: AutopilotDecisionView, strings: SummaryStrings): HTMLLIElement => {
    const li = doc.createElement('li');
    li.className = 'ag-sum-row';
    li.dataset.decisionId = d.id;

    const main = doc.createElement('div');
    main.className = 'ag-sum-row-main';

    const idCode = doc.createElement('code');
    idCode.className = 'ag-inline-id';
    idCode.textContent = d.id;

    const st = doc.createElement('span');
    st.className = `ag-inline-pill ag-decision-${d.reviewStatus}`;
    st.textContent = decisionStatusLabel(d.reviewStatus, strings);

    // A decision the worker wrote with "; " reads as paragraphs of the same row, not as one wall of text.
    const text = doc.createElement('div');
    text.className = 'ag-sum-row-text';
    for (const part of d.text.split(/;\s+/)) {
      const piece = part.trim();
      if (!piece) continue;
      const paragraph = doc.createElement('p');
      paragraph.className = 'ag-sum-paragraph';
      paragraph.textContent = piece;
      text.appendChild(paragraph);
    }

    main.append(idCode, st, text);

    const actions = doc.createElement('div');
    actions.className = 'ag-sum-row-actions';
    if (options.canCallTools() && options.onReviewDecision) {
      const approveBtn = doc.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'ag-btn ag-btn-sm';
      approveBtn.dataset.agAction = 'approve-decision';
      approveBtn.dataset.decisionId = d.id;
      approveBtn.disabled = Boolean(pendingDecisionId) || d.reviewStatus === 'approved';
      approveBtn.textContent = strings['summary.approve'];
      approveBtn.addEventListener('click', () => void reviewDecision(data, d.id, 'approved'));

      const flagBtn = doc.createElement('button');
      flagBtn.type = 'button';
      flagBtn.className = 'ag-btn ag-btn-sm';
      flagBtn.dataset.agAction = 'flag-decision';
      flagBtn.dataset.decisionId = d.id;
      flagBtn.disabled = Boolean(pendingDecisionId) || d.reviewStatus === 'needs-review';
      flagBtn.textContent = strings['summary.flagReview'];
      flagBtn.addEventListener('click', () => void reviewDecision(data, d.id, 'needs-review'));

      actions.append(approveBtn, flagBtn);
    }

    if (options.canUpdateModelContext()) {
      const attachBtn = doc.createElement('button');
      attachBtn.type = 'button';
      attachBtn.className = 'ag-btn ag-btn-sm';
      attachBtn.dataset.agAction = 'attach-decision-task';
      attachBtn.dataset.taskId = d.taskId;
      attachBtn.textContent = strings['summary.attachTask'];
      attachBtn.title = strings['context.attachHint'];
      attachBtn.addEventListener('click', () => {
        void attachContext(
          d.id,
          `[autopilot] decision ${d.id} (${d.reviewStatus}): ${d.text}`,
          buildSummaryTaskResourceLink(data, d.taskId, d.id, null),
        );
      });
      actions.appendChild(attachBtn);
    }

    li.append(main, actions);
    return li;
  };

  const renderOverviewTab = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const wrap = doc.createElement('div');
    wrap.className = 'ag-sum-overview';

    // Decisions preview
    const decBox = doc.createElement('div');
    decBox.className = 'ag-sum-box';
    const decHead = doc.createElement('div');
    decHead.className = 'ag-sum-box-head';
    const decTitle = doc.createElement('strong');
    decTitle.textContent = strings['summary.decisionsHeading'];
    const decStats = doc.createElement('span');
    decStats.className = 'ag-inline-muted';
    decStats.textContent = strings['summary.decisionStats']
      .replace('{0}', String(data.decisionCounts.pending))
      .replace('{1}', String(data.decisionCounts.approved))
      .replace('{2}', String(data.decisionCounts.needsReview));
    decHead.append(decTitle, decStats);
    decBox.appendChild(decHead);

    if (data.autopilotDecisions.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'ag-inline-muted';
      empty.textContent = strings['summary.decisionsEmpty'];
      decBox.appendChild(empty);
    } else {
      const list = doc.createElement('ul');
      list.className = 'ag-sum-list';
      for (const d of data.autopilotDecisions.slice(0, 2)) {
        list.appendChild(renderDecisionRow(data, d, strings));
      }
      decBox.appendChild(list);
      if (data.autopilotDecisions.length > 2) {
        const moreBtn = doc.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'ag-link-btn';
        moreBtn.textContent = strings['summary.seeAllDecisions'].replace('{0}', String(data.decisionCounts.total));
        moreBtn.addEventListener('click', () => {
          activeTab = 'decisions';
          render();
        });
        decBox.appendChild(moreBtn);
      }
    }

    // Owner pending preview
    const ownerBox = doc.createElement('div');
    ownerBox.className = 'ag-sum-box';
    const ownerHead = doc.createElement('div');
    ownerHead.className = 'ag-sum-box-head';
    const ownerTitle = doc.createElement('strong');
    ownerTitle.textContent = strings['summary.ownerHeading'];
    const pendingCount = ownerPendingTotal(data);
    const ownerBadge = doc.createElement('span');
    ownerBadge.className = 'ag-inline-pill';
    ownerBadge.textContent = String(pendingCount);
    ownerHead.append(ownerTitle, ownerBadge);
    ownerBox.appendChild(ownerHead);

    if (pendingCount === 0) {
      const empty = doc.createElement('p');
      empty.className = 'ag-inline-muted';
      empty.textContent = strings['summary.ownerEmpty'];
      ownerBox.appendChild(empty);
    } else {
      const previewLines: string[] = [];
      for (const w of data.waitingTasks.slice(0, 2)) {
        previewLines.push(`${w.taskId}: ${w.action}`);
      }
      for (const item of data.ownerInbox.items.slice(0, Math.max(0, 2 - previewLines.length))) {
        previewLines.push(`${item.id}: ${item.title}`);
      }
      for (const c of data.shareConflicts.slice(0, Math.max(0, 2 - previewLines.length))) {
        previewLines.push(`${c.taskId}: ${c.detail}`);
      }
      const git = data.unpushedCommits;
      const commits = git.aheadCount > 0 ? git.aheadCount : git.journalCommits.length;
      if (commits > 0 && previewLines.length < 2) {
        // Same three cases as the text line the model reads: git state unknown, no upstream, ahead of upstream.
        let line: string;
        if (!git.gitAvailable || !git.isGitRepo) {
          line = strings['summary.unpushedGitUnknown'].replace('{0}', String(commits));
        } else if (!git.hasUpstream) {
          line = strings['summary.unpushedNoUpstream'].replace('{0}', String(commits));
        } else {
          line = strings['summary.unpushedAhead'].replace('{0}', String(commits)).replace('{1}', git.upstream ?? 'upstream');
        }
        previewLines.push(line);
      }

      const ul = doc.createElement('ul');
      ul.className = 'ag-sum-list';
      for (const line of previewLines) {
        const li = doc.createElement('li');
        li.className = 'ag-sum-row-text';
        li.textContent = line;
        ul.appendChild(li);
      }
      ownerBox.appendChild(ul);

      const moreBtn = doc.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'ag-link-btn';
      moreBtn.textContent = strings['summary.seeAllOwner'].replace('{0}', String(pendingCount));
      moreBtn.addEventListener('click', () => {
        activeTab = 'owner';
        render();
      });
      ownerBox.appendChild(moreBtn);
    }

    wrap.append(decBox, ownerBox);
    return wrap;
  };

  const renderDecisionsTab = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const box = doc.createElement('div');
    box.className = 'ag-sum-scroll-box';
    const stats = doc.createElement('p');
    stats.className = 'ag-inline-muted';
    stats.textContent = strings['summary.decisionStats']
      .replace('{0}', String(data.decisionCounts.pending))
      .replace('{1}', String(data.decisionCounts.approved))
      .replace('{2}', String(data.decisionCounts.needsReview));
    box.appendChild(stats);
    if (data.autopilotDecisions.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'ag-inline-muted';
      empty.textContent = strings['summary.decisionsEmpty'];
      box.appendChild(empty);
      return box;
    }
    const list = doc.createElement('ul');
    list.className = 'ag-sum-list';
    for (const d of data.autopilotDecisions) {
      list.appendChild(renderDecisionRow(data, d, strings));
    }
    box.appendChild(list);
    return box;
  };

  const renderOwnerTab = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const box = doc.createElement('div');
    box.className = 'ag-sum-scroll-box';

    if (ownerPendingTotal(data) === 0 && data.surprises.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'ag-inline-muted';
      empty.textContent = strings['summary.ownerEmpty'];
      box.appendChild(empty);
      return box;
    }

    if (data.waitingTasks.length > 0) {
      const h = doc.createElement('h3');
      h.className = 'ag-sum-subheading';
      h.textContent = strings['summary.waitingHeading'];
      box.appendChild(h);
      const list = doc.createElement('ul');
      list.className = 'ag-sum-list';
      for (const w of data.waitingTasks) {
        const li = doc.createElement('li');
        li.className = 'ag-sum-row';
        const main = doc.createElement('div');
        main.className = 'ag-sum-row-main';
        const code = doc.createElement('code');
        code.className = 'ag-inline-id';
        code.textContent = w.taskId;
        const txt = doc.createElement('span');
        txt.className = 'ag-sum-row-text';
        txt.textContent = w.action;
        main.append(code, txt);

        const acts = doc.createElement('div');
        acts.className = 'ag-sum-row-actions';
        // A waiting task is in progress, waiting on the owner: the plan skill resumes it. A task the plan no longer
        // has (no resource URI) gets no button.
        if (canPrompt() && w.resourceUri) {
          acts.appendChild(
            promptButton(
              'prompt-resume-waiting',
              strings['prompt.resumeTask'],
              runTaskPrompt(data.planName, w.taskId, data.language),
              w.taskId,
            ),
          );
        }
        if (w.file && options.canCallTools() && options.onOpenFile) {
          const filePath = w.file;
          const openBtn = doc.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'ag-btn ag-btn-sm';
          openBtn.dataset.agAction = 'open-waiting';
          openBtn.dataset.taskId = w.taskId;
          openBtn.textContent = strings['summary.openTask'];
          openBtn.addEventListener('click', () => void options.onOpenFile?.(data.plan, filePath));
          acts.appendChild(openBtn);
        }
        if (options.canUpdateModelContext() && w.resourceUri) {
          const attachBtn = doc.createElement('button');
          attachBtn.type = 'button';
          attachBtn.className = 'ag-btn ag-btn-sm';
          attachBtn.dataset.agAction = 'attach-waiting';
          attachBtn.dataset.taskId = w.taskId;
          attachBtn.textContent = strings['summary.attachTask'];
          attachBtn.title = strings['context.attachHint'];
          attachBtn.addEventListener('click', () => {
            void attachContext(
              w.taskId,
              `Waiting task ${w.taskId} (${w.title}): ${w.action}`,
              buildSummaryTaskResourceLink(data, w.taskId, w.title, w.file),
            );
          });
          acts.appendChild(attachBtn);
        }
        li.append(main, acts);
        list.appendChild(li);
      }
      box.appendChild(list);
    }

    if (data.ownerInbox.items.length > 0) {
      const h = doc.createElement('h3');
      h.className = 'ag-sum-subheading';
      h.textContent = strings['summary.inboxHeading'];
      box.appendChild(h);
      const list = doc.createElement('ul');
      list.className = 'ag-sum-list';
      for (const item of data.ownerInbox.items) {
        const li = doc.createElement('li');
        li.className = 'ag-sum-row';
        const main = doc.createElement('div');
        main.className = 'ag-sum-row-main';
        const code = doc.createElement('code');
        code.className = 'ag-inline-id';
        code.textContent = item.id;
        const txt = doc.createElement('span');
        txt.className = 'ag-sum-row-text';
        txt.textContent = `${item.title} (${item.kind})`;
        main.append(code, txt);
        const acts = doc.createElement('div');
        acts.className = 'ag-sum-row-actions';
        if (options.canUpdateModelContext()) {
          const attachBtn = doc.createElement('button');
          attachBtn.type = 'button';
          attachBtn.className = 'ag-btn ag-btn-sm';
          attachBtn.textContent = strings['summary.attachTask'];
          attachBtn.title = strings['context.attachHint'];
          attachBtn.addEventListener('click', () => {
            void attachContext(
              item.id,
              `Owner Inbox ${item.id} (${item.kind}): ${item.title}`,
              buildSummaryTaskResourceLink(data, item.id, item.title, item.file),
            );
          });
          acts.appendChild(attachBtn);
        }
        li.append(main, acts);
        list.appendChild(li);
      }
      box.appendChild(list);
    }

    if (data.shareConflicts.length > 0) {
      const h = doc.createElement('h3');
      h.className = 'ag-sum-subheading';
      h.textContent = strings['summary.conflictsHeading'];
      box.appendChild(h);
      const list = doc.createElement('ul');
      list.className = 'ag-sum-list';
      for (const c of data.shareConflicts) {
        const li = doc.createElement('li');
        li.className = 'ag-sum-row-text';
        li.textContent = `${c.taskId}${c.branch ? ` (${c.branch})` : ''}: ${c.detail}`;
        list.appendChild(li);
      }
      box.appendChild(list);
    }

    const commits =
      data.unpushedCommits.aheadCommits.length > 0
        ? data.unpushedCommits.aheadCommits.map((c) => `${c.hash} — ${c.message}`)
        : data.unpushedCommits.journalCommits.map((c) => `${c.hash}${c.message ? ` — ${c.message}` : ''}`);
    if (commits.length > 0 || data.unpushedCommits.aheadCount > 0) {
      const h = doc.createElement('h3');
      h.className = 'ag-sum-subheading';
      h.textContent = strings['summary.unpushedHeading'];
      box.appendChild(h);
      const sub = doc.createElement('p');
      sub.className = 'ag-inline-muted';
      if (data.unpushedCommits.upstream) {
        sub.textContent = strings['summary.unpushedAhead']
          .replace('{0}', String(data.unpushedCommits.aheadCount))
          .replace('{1}', data.unpushedCommits.upstream);
      } else if (data.unpushedCommits.gitBranch) {
        sub.textContent = strings['summary.unpushedBranch'].replace('{0}', data.unpushedCommits.gitBranch);
      } else {
        sub.textContent = strings['summary.unpushedJournal'].replace('{0}', String(commits.length));
      }
      box.appendChild(sub);
      if (commits.length > 0) {
        const ul = doc.createElement('ul');
        ul.className = 'ag-sum-list';
        for (const c of commits.slice(0, 5)) {
          const li = doc.createElement('li');
          li.className = 'ag-sum-row-text ag-mono';
          li.textContent = c;
          ul.appendChild(li);
        }
        box.appendChild(ul);
      }
    }

    if (data.surprises.length > 0) {
      const h = doc.createElement('h3');
      h.className = 'ag-sum-subheading';
      h.textContent = strings['summary.surprisesHeading'];
      box.appendChild(h);
      const ul = doc.createElement('ul');
      ul.className = 'ag-sum-list';
      for (const s of data.surprises) {
        const li = doc.createElement('li');
        li.className = 'ag-sum-row-text';
        li.textContent = s;
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }

    return box;
  };

  const render = (): void => {
    const strings = getStrings();
    if (loadingText && !currentData) {
      const p = doc.createElement('p');
      p.className = 'ag-inline-empty';
      p.textContent = loadingText;
      options.root.replaceChildren(p);
      return;
    }
    if (loadError && !currentData) {
      const p = doc.createElement('p');
      p.className = 'ag-inline-error';
      p.setAttribute('role', 'alert');
      p.textContent = loadError;
      options.root.replaceChildren(p);
      return;
    }
    if (!currentData) return;

    const data = currentData;
    const container = doc.createElement('div');
    container.className = 'ag-inline-card ag-summary-card';

    // Header
    const head = doc.createElement('header');
    head.className = 'ag-inline-head';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-inline-title-wrap';
    const title = doc.createElement('strong');
    title.className = 'ag-inline-title';
    title.textContent = `${data.planName} · ${strings['summary.title']}`;
    titleWrap.appendChild(title);

    const statusPill = doc.createElement('span');
    statusPill.className = 'ag-inline-pill';
    if (data.hasJournal && data.journalFile) {
      const stWord = data.journalOpen ? strings['summary.journalOpen'] : strings['summary.journalClosed'];
      statusPill.textContent = `${data.journalFile} · ${stWord} · ${data.workspaceMode}`;
    } else {
      statusPill.textContent = strings['summary.noJournal'];
    }
    titleWrap.appendChild(statusPill);

    const actions = doc.createElement('div');
    actions.className = 'ag-inline-actions';
    if (canPrompt()) {
      actions.appendChild(promptButton('prompt-open-plan', strings['prompt.openPlan'], openPlanText(data.planName, data.language)));
    }
    if (options.canUpdateModelContext()) {
      const attachBtn = doc.createElement('button');
      attachBtn.type = 'button';
      attachBtn.className = 'ag-btn ag-btn-sm';
      attachBtn.dataset.agAction = 'attach-run';
      attachBtn.disabled = busy;
      attachBtn.textContent = strings['summary.attachRunLog'];
      attachBtn.title = strings['context.attachHint'];
      attachBtn.addEventListener('click', () => {
        void attachContext(
          data.journalFile ?? data.planName,
          `Run summary for ${data.planName}: ${data.progressAfter.done}/${data.progressAfter.total} (${data.progressAfter.pct}%). ${data.telemetry.summaryLabel}`,
          buildRunLogResourceLink(data),
        );
      });
      actions.appendChild(attachBtn);
    }
    if (options.canCallTools() && options.onRefresh) {
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'ag-btn ag-btn-sm';
      refreshBtn.dataset.agAction = 'refresh-summary';
      refreshBtn.disabled = busy;
      refreshBtn.textContent = strings['summary.refresh'];
      refreshBtn.addEventListener('click', () => void handleRefresh());
      actions.appendChild(refreshBtn);
    }

    head.append(titleWrap, actions);
    container.appendChild(head);

    if (actionError) {
      const errEl = doc.createElement('p');
      errEl.className = 'ag-inline-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = actionError;
      container.appendChild(errEl);
    } else if (attachedLabel && options.canUpdateModelContext()) {
      const bar = doc.createElement('div');
      bar.className = 'ag-attached-banner';
      bar.setAttribute('role', 'status');
      const txt = doc.createElement('span');
      txt.textContent = strings['summary.attachedBanner'].replace('{0}', attachedLabel);
      const clr = doc.createElement('button');
      clr.type = 'button';
      clr.className = 'ag-btn ag-btn-sm';
      clr.dataset.agAction = 'clear-context';
      clr.textContent = strings['summary.clearContext'];
      clr.addEventListener('click', () => void clearContext());
      bar.append(txt, clr);
      container.appendChild(bar);
    }

    if (promptNotice && !actionError) {
      const note = doc.createElement('p');
      note.className = 'ag-inline-muted ag-prompt-notice';
      note.setAttribute('role', 'status');
      note.textContent = promptNotice;
      container.appendChild(note);
    }

    container.appendChild(renderProgressSection(data, strings));
    container.appendChild(renderTelemetrySection(data, strings));

    // Segmented tabs
    const tabs = doc.createElement('div');
    tabs.className = 'ag-sum-tabs';
    tabs.setAttribute('role', 'tablist');
    const pendingCount = ownerPendingTotal(data);
    for (const [id, label] of [
      ['overview', strings['summary.tabOverview']],
      ['decisions', strings['summary.tabDecisions'].replace('{0}', String(data.decisionCounts.total))],
      ['owner', strings['summary.tabOwner'].replace('{0}', String(pendingCount))],
    ] as const) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-sum-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(activeTab === id));
      btn.dataset.agTab = id;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        activeTab = id;
        render();
      });
      tabs.appendChild(btn);
    }
    container.appendChild(tabs);

    const tabBody =
      activeTab === 'decisions'
        ? renderDecisionsTab(data, strings)
        : activeTab === 'owner'
          ? renderOwnerTab(data, strings)
          : renderOverviewTab(data, strings);
    container.appendChild(tabBody);

    options.root.replaceChildren(container);
  };

  return {
    setData(data: RunSummaryViewData) {
      currentData = data;
      loadingText = undefined;
      loadError = undefined;
      render();
    },
    setLoading(text?: string) {
      loadingText = text ?? getStrings()['summary.loading'];
      loadError = undefined;
      render();
    },
    setError(message: string) {
      loadError = message;
      loadingText = undefined;
      render();
    },
    setTab(tab: RunSummaryTab) {
      activeTab = tab;
      render();
    },
    dispose() {
      options.root.replaceChildren();
    },
  };
}
