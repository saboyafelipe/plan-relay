// Lightweight interactive inline card component for `show_run_summary` (closing summary & local telemetry).
import type {
  AutopilotDecisionView,
  OwnerInboxView,
  RunEntryTokensView,
  RunTelemetryView,
  RunTokensView,
  ShareConflictView,
} from '../../../../core/panel/src/index.ts';
import type {
  DecisionMode,
  DecisionReviewStatus,
  ProgressSnapshot,
  RunMode,
  RunResultCode,
  Tier,
  WorkspaceMode,
} from '../../../../core/reader/src/index.ts';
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
    'parallel',
    'decisionMode',
    'runMode',
    'decisionReview',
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
  parallel: number | null;
  decisionMode: DecisionMode | null;
  runMode: RunMode | null;
  /** False when the server cannot review a decision: the list shows no Approve or Flag. */
  decisionReview: boolean;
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
const isOneOfOrNull = (value: unknown, allowed: readonly string[]): boolean =>
  value === null || (typeof value === 'string' && allowed.includes(value));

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
  if (
    typeof obj.decisionReview !== 'boolean' ||
    !isTokenCount(obj.parallel) ||
    !isOneOfOrNull(obj.decisionMode, ['prepare', 'decide']) ||
    !isOneOfOrNull(obj.runMode, ['workflow', 'subagents'])
  ) {
    return undefined;
  }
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

const SEPARATOR = ' · ';
const DASH = '—';
const OPEN_MARK = '▾';
const CLOSED_MARK = '▸';
const ESCALATED_MARK = '↑';

/** The task group whose glyph and color a run result borrows, as the pane's «Last run» draws it. */
const RESULT_GROUP = {
  COMPLETED: 'done',
  INTERRUPTED: 'in-progress',
  BLOCKED: 'blocked',
  'WAITING-ON-OWNER': 'owner',
  UNKNOWN: 'available',
} as const satisfies Record<RunResultCode, string>;

/** The pane's glyph of each group a run result uses. */
const GROUP_GLYPH = { done: '●', 'in-progress': '◐', blocked: '⊘', owner: '◆', available: '○' } as const;

const RESULT_ORDER: readonly RunResultCode[] = ['COMPLETED', 'WAITING-ON-OWNER', 'INTERRUPTED', 'BLOCKED', 'UNKNOWN'];

/** A run time in whole minutes: «25 min», «1 h», «1 h 16 min». */
export function formatRunDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

function formatNumber(value: number, locale: string, digits: number): string {
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  } catch {
    return value.toFixed(digits);
  }
}

/** A token count in the screen's language: «950», «1.2 k», «140 k», «1.4 M». */
export function formatTokenCount(tokens: number, locale: string): string {
  if (tokens < 1000) return formatNumber(tokens, locale, 0);
  if (tokens < 1_000_000) return `${formatNumber(tokens / 1000, locale, tokens < 10_000 ? 1 : 0)} k`;
  return `${formatNumber(tokens / 1_000_000, locale, 1)} M`;
}

/** The day of a journal named `run-YYYY-MM-DD…`, short, in the screen's language; null when the name has no date. */
function runDate(file: string | null, locale: string): string | null {
  if (!file) return null;
  const base = file.slice(file.lastIndexOf('/') + 1);
  if (!base.startsWith('run-')) return null;
  const parts = base.slice(4, 14).split('-');
  const [year, month, day] = parts.map(Number);
  if (parts.length !== 3 || !year || !month || !day) return null;
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(year, month - 1, day)),
    );
  } catch {
    return base.slice(4, 14);
  }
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
  /** In the pane look, the sections the person opened or closed; the rest keep their default. */
  const sectionOpen = new Map<string, boolean>();

  const paneLook = (): boolean => doc.documentElement.dataset.look === 'pane';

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
    if (data.decisionReview && options.canCallTools() && options.onReviewDecision) {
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
      // Same three cases as the text line the model reads: git state unknown, no upstream, ahead of upstream.
      const line = unpushedLine(data, strings);
      if (line !== undefined && previewLines.length < 2) previewLines.push(line);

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

  const renderConflictList = (data: RunSummaryViewData): HTMLElement => {
    const list = doc.createElement('ul');
    list.className = 'ag-sum-list';
    for (const c of data.shareConflicts) {
      const li = doc.createElement('li');
      li.className = 'ag-sum-row-text';
      li.textContent = `${c.taskId}${c.branch ? ` (${c.branch})` : ''}: ${c.detail}`;
      list.appendChild(li);
    }
    return list;
  };

  const commitLines = (data: RunSummaryViewData): string[] =>
    data.unpushedCommits.aheadCommits.length > 0
      ? data.unpushedCommits.aheadCommits.map((c) => `${c.hash} — ${c.message}`)
      : data.unpushedCommits.journalCommits.map((c) => `${c.hash}${c.message ? ` — ${c.message}` : ''}`);

  const hasCommitsToShow = (data: RunSummaryViewData): boolean => commitLines(data).length > 0 || data.unpushedCommits.aheadCount > 0;

  /** The git state line and the first commits waiting for a push. */
  const renderCommitsBlock = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement[] => {
    const commits = commitLines(data);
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
    const out: HTMLElement[] = [sub];
    if (commits.length > 0) {
      const ul = doc.createElement('ul');
      ul.className = 'ag-sum-list';
      for (const c of commits.slice(0, 5)) {
        const li = doc.createElement('li');
        li.className = 'ag-sum-row-text ag-mono';
        li.textContent = c;
        ul.appendChild(li);
      }
      out.push(ul);
    }
    return out;
  };

  /** The one line that says how many commits wait for a push: git state unknown, no upstream, or ahead of the upstream. */
  const unpushedLine = (data: RunSummaryViewData, strings: SummaryStrings): string | undefined => {
    const git = data.unpushedCommits;
    const commits = git.aheadCount > 0 ? git.aheadCount : git.journalCommits.length;
    if (commits === 0) return undefined;
    if (!git.gitAvailable || !git.isGitRepo) return strings['summary.unpushedGitUnknown'].replace('{0}', String(commits));
    if (!git.hasUpstream) return strings['summary.unpushedNoUpstream'].replace('{0}', String(commits));
    return strings['summary.unpushedAhead'].replace('{0}', String(commits)).replace('{1}', git.upstream ?? 'upstream');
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
      box.appendChild(renderConflictList(data));
    }

    if (hasCommitsToShow(data)) {
      const h = doc.createElement('h3');
      h.className = 'ag-sum-subheading';
      h.textContent = strings['summary.unpushedHeading'];
      box.appendChild(h);
      box.append(...renderCommitsBlock(data, strings));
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
    if (paneLook()) {
      options.root.replaceChildren(renderPane(data, strings));
      return;
    }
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

    head.append(titleWrap, renderHeadActions(data, strings));
    container.appendChild(head);
    appendNotices(container, strings);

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

  /** Open plan, Attach run log and Refresh, each where the host can do it. */
  const renderHeadActions = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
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

    return actions;
  };

  /** The action error, the attached banner and the prompt notice, under the head. */
  const appendNotices = (container: HTMLElement, strings: SummaryStrings): void => {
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
  };

  // The pane look (the MCP server's screens only): the shape of the Desktop's workflow screen. The Antigravity panel boots
  // the same view without the look and keeps the tabs above.

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** A section row that opens and closes its body, as the pane's: the mark, the title and a count at the right. */
  const paneSection = (
    key: string,
    title: string,
    right: string | undefined,
    defaultOpen: boolean,
    body: () => HTMLElement[],
  ): HTMLElement => {
    const open = sectionOpen.get(key) ?? defaultOpen;
    const wrap = el('div', 'pl-run-section');
    const row = el('div', 'pl-section');
    const press = el('button', 'pl-row-main');
    press.type = 'button';
    press.dataset.agSection = key;
    press.setAttribute('aria-expanded', String(open));
    press.append(el('span', 'pl-mark', open ? OPEN_MARK : CLOSED_MARK), el('span', 'pl-row-title', title));
    press.addEventListener('click', () => {
      sectionOpen.set(key, !open);
      render();
    });
    row.appendChild(press);
    if (right !== undefined && right !== '') row.appendChild(el('span', 'pl-right', right));
    wrap.appendChild(row);
    if (open) {
      const content = el('div', 'pl-run-section-body');
      content.append(...body());
      wrap.appendChild(content);
    }
    return wrap;
  };

  const kpiBox = (name: string, label: string, value: string, caption: string): HTMLElement => {
    const box = el('div', 'pl-kpi');
    box.dataset.kpi = name;
    box.append(el('div', 'pl-kpi-label', label), el('div', 'pl-kpi-value', value), el('div', 'pl-kpi-caption', caption));
    return box;
  };

  // «autopilot · 2 in parallel · decisions prepared for you · Workflow»: each piece only when the journal has it.
  const paneModeCaption = (data: RunSummaryViewData, strings: SummaryStrings): string => {
    const pieces = [strings['summary.paneMode']];
    if (data.parallel !== null) pieces.push(strings['summary.paneParallel'].replace('{0}', String(data.parallel)));
    if (data.decisionMode === 'prepare') pieces.push(strings['summary.paneDecisionPrepare']);
    else if (data.decisionMode === 'decide') pieces.push(strings['summary.paneDecisionDecide']);
    if (data.runMode === 'workflow') pieces.push(strings['summary.paneRunWorkflow']);
    else if (data.runMode === 'subagents') pieces.push(strings['summary.paneRunSubagents']);
    if (data.workspaceMode === 'share') pieces.push(strings['summary.paneShared']);
    return pieces.join(SEPARATOR);
  };

  const renderPaneHead = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const head = el('header', 'ag-inline-head pl-run-head');
    const text = el('div', 'ag-inline-title-wrap pl-head-text');
    const date = runDate(data.journalFile, data.locale || data.language);
    const what = data.hasJournal && date ? strings['summary.paneRunOf'].replace('{0}', date) : strings['summary.paneNoRun'];
    text.appendChild(el('strong', 'ag-inline-title pl-title', `${data.planName}${SEPARATOR}${what}`));
    const caption = data.hasJournal && data.journalFile ? paneModeCaption(data, strings) : strings['summary.noJournal'];
    text.appendChild(el('span', 'pl-caption pl-dim', caption));
    head.appendChild(text);
    if (data.hasJournal) {
      const group = data.journalOpen ? 'in-progress' : 'done';
      const word = data.journalOpen ? strings['summary.paneOpen'] : strings['summary.paneClosed'];
      head.appendChild(el('span', `pl-run-badge pl-state pl-state-${group}`, `${GROUP_GLYPH[group]} ${word}`));
    }
    return head;
  };

  const renderKpis = (data: RunSummaryViewData, strings: SummaryStrings, rows: RunSummaryTaskRowData[]): HTMLElement => {
    const grid = el('div', 'pl-kpis');
    const before = data.progressBefore;
    grid.appendChild(
      kpiBox(
        'progress',
        strings['summary.progressTitle'],
        before ? `${before.done} → ${data.progressAfter.done}` : String(data.progressAfter.done),
        strings['summary.paneOf'].replace('{0}', String(data.progressAfter.total)),
      ),
    );

    const byResult = RESULT_ORDER.map((code) => [code, rows.filter((r) => r.result === code).length] as const)
      .filter(([, n]) => n > 0)
      .map(([code, n]) => strings[`summary.paneCount-${code}`].replace('{0}', String(n)));
    grid.appendChild(kpiBox('tasks', strings['summary.paneTasksRun'], String(data.totals.tasks), byResult.join(SEPARATOR)));

    const untimed = rows.filter((r) => r.seconds === null).length;
    grid.appendChild(
      kpiBox(
        'time',
        strings['summary.paneTime'],
        data.totals.seconds === null ? DASH : formatRunDuration(data.totals.seconds),
        untimed > 0 ? strings['summary.paneNoTime'].replace('{0}', String(untimed)) : '',
      ),
    );

    const escalatedRows = rows.filter((r) => r.escalated);
    grid.appendChild(
      kpiBox(
        'escalations',
        strings['summary.escalationsTitle'],
        String(data.totals.escalations),
        escalatedRows.map((r) => `${r.id} → ${r.tier ?? DASH}`).join(', '),
      ),
    );

    const uncounted = rows.filter((r) => r.tokens === null).length;
    const tokensCaption =
      data.totals.tokens === null
        ? strings['summary.paneTokensNone']
        : uncounted > 0
          ? strings['summary.paneNoTokens'].replace('{0}', String(uncounted))
          : '';
    grid.appendChild(
      kpiBox(
        'tokens',
        strings['summary.paneTokens'],
        data.totals.tokens === null ? DASH : formatTokenCount(data.totals.tokens, data.locale || data.language),
        tokensCaption,
      ),
    );
    return grid;
  };

  /** A line of «For you»: the state glyph when the line waits on the owner, the task ID, the text, the buttons. */
  const forYouItem = (
    text: string,
    opts: { taskId?: string; owner?: boolean; actions?: HTMLElement[]; cut?: boolean } = {},
  ): HTMLLIElement => {
    // A line that only points at a longer list (the decisions, the surprises) cuts on one line; the list is further down.
    const li = el('li', opts.cut ? 'pl-for-you-cut' : undefined);
    if (opts.cut) li.title = text;
    if (opts.owner) li.append(el('span', 'pl-state pl-state-owner', GROUP_GLYPH.owner), ' ');
    if (opts.taskId) li.append(el('span', 'pl-id', opts.taskId), ' ');
    li.append(text);
    if (opts.actions && opts.actions.length > 0) {
      const acts = el('span', 'ag-sum-row-actions pl-for-you-actions');
      acts.append(...opts.actions);
      li.appendChild(acts);
    }
    return li;
  };

  const forYouItems = (data: RunSummaryViewData, strings: SummaryStrings): HTMLLIElement[] => {
    const items: HTMLLIElement[] = [];
    const toReview = data.autopilotDecisions.filter((d) => d.reviewStatus !== 'approved');
    if (toReview.length > 0) {
      const first = toReview[0]!;
      const count = strings['summary.paneToReview'].replace('{0}', String(toReview.length));
      items.push(forYouItem(`${count} — ${first.taskId}: ${first.text}`, { owner: true, cut: true }));
    }
    for (const w of data.waitingTasks) {
      const actions: HTMLElement[] = [];
      if (canPrompt() && w.resourceUri) {
        actions.push(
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
        const openBtn = el('button', 'ag-btn ag-btn-sm', strings['summary.openTask']);
        openBtn.type = 'button';
        openBtn.dataset.agAction = 'open-waiting';
        openBtn.dataset.taskId = w.taskId;
        openBtn.addEventListener('click', () => void options.onOpenFile?.(data.plan, filePath));
        actions.push(openBtn);
      }
      if (options.canUpdateModelContext() && w.resourceUri) {
        const attachBtn = el('button', 'ag-btn ag-btn-sm', strings['summary.attachTask']);
        attachBtn.type = 'button';
        attachBtn.dataset.agAction = 'attach-waiting';
        attachBtn.dataset.taskId = w.taskId;
        attachBtn.title = strings['context.attachHint'];
        attachBtn.addEventListener('click', () => {
          void attachContext(
            w.taskId,
            `Waiting task ${w.taskId} (${w.title}): ${w.action}`,
            buildSummaryTaskResourceLink(data, w.taskId, w.title, w.file),
          );
        });
        actions.push(attachBtn);
      }
      items.push(forYouItem(strings['summary.paneWaits'].replace('{0}', w.action), { taskId: w.taskId, owner: true, actions }));
    }
    for (const item of data.ownerInbox.items) {
      const actions: HTMLElement[] = [];
      if (options.canUpdateModelContext()) {
        const attachBtn = el('button', 'ag-btn ag-btn-sm', strings['summary.attachTask']);
        attachBtn.type = 'button';
        attachBtn.title = strings['context.attachHint'];
        attachBtn.addEventListener('click', () => {
          void attachContext(
            item.id,
            `Owner Inbox ${item.id} (${item.kind}): ${item.title}`,
            buildSummaryTaskResourceLink(data, item.id, item.title, item.file),
          );
        });
        actions.push(attachBtn);
      }
      items.push(forYouItem(strings['summary.paneInbox'].replace('{0}', item.title), { taskId: item.id, owner: true, actions }));
    }
    const push = unpushedLine(data, strings);
    if (push !== undefined) items.push(forYouItem(push));
    const surprise = data.surprises[0];
    if (surprise !== undefined) {
      const text = strings['summary.paneSurprise'].replace('{0}', String(data.surprises.length)).replace('{1}', surprise);
      items.push(forYouItem(text, { cut: true }));
    }
    return items;
  };

  const renderTaskRow = (row: RunSummaryTaskRowData, strings: SummaryStrings, locale: string): HTMLTableRowElement => {
    const tr = el('tr');
    tr.dataset.taskId = row.id;
    const task = el('td', 'pl-col-task');
    task.title = `${row.id} ${row.title}`;
    task.append(el('span', 'pl-id pl-dim', row.id), ' ', el('span', 'pl-run-task-title', row.title));
    const group = RESULT_GROUP[row.result];
    const result = el('td', 'pl-col-result');
    result.appendChild(el('span', `pl-state pl-state-${group}`, `${GROUP_GLYPH[group]} ${strings[`summary.paneResult-${row.result}`]}`));
    const tier = el('td', 'pl-col-tier pl-dim', `${row.tier ?? DASH}${SEPARATOR}${row.model ?? DASH}`);
    const time = el(
      'td',
      `pl-col-time pl-num${row.seconds === null ? ' pl-dim' : ''}`,
      row.seconds === null ? DASH : formatRunDuration(row.seconds),
    );
    const tokens = el(
      'td',
      `pl-col-tokens pl-num${row.tokens === null ? ' pl-dim' : ''}`,
      row.tokens === null ? DASH : formatTokenCount(row.tokens, locale),
    );
    const esc = el('td', 'pl-col-esc');
    if (row.escalated) {
      const mark = el('span', 'pl-run-escalated', ESCALATED_MARK);
      mark.title = strings['summary.paneEscalated'];
      mark.setAttribute('aria-label', strings['summary.paneEscalated']);
      esc.appendChild(mark);
    }
    tr.append(task, result, tier, time, tokens, esc);
    return tr;
  };

  const renderPhaseTable = (phase: RunSummaryPhaseData, strings: SummaryStrings, locale: string): HTMLElement => {
    const table = el('table', 'pl-run-table');
    const head = el('tr');
    head.append(
      el('th', 'pl-col-task', strings['summary.paneColTask']),
      el('th', 'pl-col-result', strings['summary.paneColResult']),
      el('th', 'pl-col-tier', strings['summary.paneColTier']),
      el('th', 'pl-col-time pl-num', strings['summary.paneColTime']),
      el('th', 'pl-col-tokens pl-num', strings['summary.paneColTokens']),
      el('th', 'pl-col-esc'),
    );
    const thead = el('thead');
    thead.appendChild(head);
    const tbody = el('tbody');
    for (const row of phase.tasks) tbody.appendChild(renderTaskRow(row, strings, locale));
    table.append(thead, tbody);
    return table;
  };

  const phaseRight = (phase: RunSummaryPhaseData, strings: SummaryStrings, locale: string): string => {
    const parts = [strings['summary.panePhaseRight'].replace('{0}', String(phase.tasks.length))];
    if (phase.seconds !== null) parts.push(formatRunDuration(phase.seconds));
    const counted = phase.tasks.filter((t) => t.tokens !== null);
    if (counted.length > 0)
      parts.push(
        formatTokenCount(
          counted.reduce((sum, t) => sum + (t.tokens ?? 0), 0),
          locale,
        ),
      );
    return parts.join(SEPARATOR);
  };

  const renderPane = (data: RunSummaryViewData, strings: SummaryStrings): HTMLElement => {
    const locale = data.locale || data.language;
    const container = el('div', 'ag-inline-card ag-summary-card pl-screen');
    container.appendChild(renderPaneHead(data, strings));
    appendNotices(container, strings);

    const rows = data.phases.flatMap((p) => p.tasks);
    container.appendChild(renderKpis(data, strings, rows));

    const items = forYouItems(data, strings);
    const forYou = el('div', 'pl-card pl-run-card');
    forYou.appendChild(
      paneSection('for-you', strings['summary.paneForYou'], String(items.length), true, () => {
        if (items.length === 0) return [el('p', 'pl-dim', strings['summary.ownerEmpty'])];
        const list = el('ul', 'pl-for-you');
        list.append(...items);
        return [list];
      }),
    );
    container.appendChild(forYou);

    const phases = el('div', 'pl-card pl-run-card pl-run-phases');
    if (data.phases.length === 0) phases.appendChild(el('p', 'pl-dim pl-run-empty', strings['summary.paneNoTasks']));
    for (const phase of data.phases) {
      phases.appendChild(
        paneSection(
          `phase:${phase.dir ?? ''}`,
          phase.title ?? strings['summary.paneNoPhase'],
          phaseRight(phase, strings, locale),
          true,
          () => [renderPhaseTable(phase, strings, locale)],
        ),
      );
    }
    container.appendChild(phases);

    // What the workflow screen does not have and this one kept: the decisions to approve, the conflicts, the git state and
    // the telemetry by model, closed until pressed.
    const extras = el('div', 'pl-card pl-run-card pl-run-extras');
    if (data.autopilotDecisions.length > 0) {
      const stats = strings['summary.decisionStats']
        .replace('{0}', String(data.decisionCounts.pending))
        .replace('{1}', String(data.decisionCounts.approved))
        .replace('{2}', String(data.decisionCounts.needsReview));
      extras.appendChild(
        paneSection('decisions', strings['summary.decisionsHeading'], stats, false, () => {
          const list = el('ul', 'ag-sum-list');
          for (const d of data.autopilotDecisions) list.appendChild(renderDecisionRow(data, d, strings));
          return [list];
        }),
      );
    }
    if (data.surprises.length > 0) {
      extras.appendChild(
        paneSection('surprises', strings['summary.paneSurprises'], String(data.surprises.length), false, () => {
          const list = el('ul', 'ag-sum-list');
          for (const s of data.surprises) list.appendChild(el('li', 'ag-sum-row-text', s));
          return [list];
        }),
      );
    }
    if (data.shareConflicts.length > 0) {
      extras.appendChild(
        paneSection('conflicts', strings['summary.conflictsHeading'], String(data.shareConflicts.length), false, () => [
          renderConflictList(data),
        ]),
      );
    }
    if (hasCommitsToShow(data)) {
      const count = data.unpushedCommits.aheadCount > 0 ? data.unpushedCommits.aheadCount : commitLines(data).length;
      extras.appendChild(
        paneSection('git', strings['summary.unpushedHeading'], String(count), false, () => renderCommitsBlock(data, strings)),
      );
    }
    extras.appendChild(
      paneSection('telemetry', strings['summary.telemetryTitle'], data.telemetry.summaryLabel, false, () => [
        renderTelemetrySection(data, strings),
      ]),
    );
    container.appendChild(extras);

    const foot = el('div', 'pl-run-foot');
    foot.append(renderHeadActions(data, strings), el('span', 'pl-caption pl-dim', strings['summary.paneTimeNote']));
    container.appendChild(foot);
    return container;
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
