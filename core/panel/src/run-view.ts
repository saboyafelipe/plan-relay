// Pure, browser-safe view models and formatters for autopilot journal review and local telemetry.
import { stringsFor, type Strings } from '@plan-relay/i18n';
import type {
  DecisionMode,
  DecisionReviewStatus,
  OwnerInboxItem,
  ParsedRunJournal,
  RunResultCode,
  RunTelemetry,
  WorkspaceMode,
} from '@plan-relay/reader';
import { shortDuration } from './duration';
import { ownerInboxView, type OwnerInboxView } from './inbox';

export interface AutopilotDecisionView {
  id: string;
  taskId: string;
  text: string;
  rationale: string | null;
  reviewStatus: DecisionReviewStatus;
  reviewNote: string | null;
  timestamp: string | null;
  line: number;
}

export interface ShareConflictView {
  taskId: string;
  branch: string | null;
  commits: string[];
  files: string[];
  detail: string;
  timestamp: string | null;
  line: number;
}

export interface JournalCommitView {
  hash: string;
  repo: string | null;
  message: string | null;
  raw: string;
}

export interface PendingPushView {
  branch: string | null;
  count: number;
  commits: JournalCommitView[];
  rawLines: string[];
}

/** The tokens of one task entry of the journal, `null` when the entry has no `- Tokens:` line. */
export interface RunEntryTokensView {
  taskId: string;
  line: number;
  tokens: number | null;
}

export interface RunTokensView {
  /** One per task entry, in journal order: a relaunched task has one per run. */
  entries: RunEntryTokensView[];
  /** The sum of the entries that have the line, `null` when none has. */
  total: number | null;
}

export interface RunJournalReviewView {
  file: string;
  date: string | null;
  open: boolean;
  statusLabel: string;
  handoff: string | null;
  workspaceMode: WorkspaceMode;
  decisionMode: DecisionMode | null;
  decisions: AutopilotDecisionView[];
  pendingDecisionsCount: number;
  approvedDecisionsCount: number;
  needsReviewDecisionsCount: number;
  conflicts: ShareConflictView[];
  pendingPush: PendingPushView;
  tokens: RunTokensView;
}

/** A model a host's run journals name, as the reader normalizes it. */
export type TelemetryModel = 'flash_lite' | 'flash' | 'pro' | 'haiku' | 'sonnet' | 'opus';

export interface TelemetryModelRow {
  model: TelemetryModel | 'other';
  label: string;
  count: number;
  pct: number;
}

export interface RunTelemetryView {
  totalRuns: number;
  openRuns: number;
  totalExecutions: number;
  uniqueTasks: number;
  outcomes: Record<RunResultCode, number>;
  models: TelemetryModelRow[];
  byModel: Record<string, number>;
  escalationCount: number;
  tasksEscalated: number;
  escalationRatePct: number;
  taskEscalationRatePct: number;
  escalationRateLabel: string;
  averageTaskMinutes: number | null;
  averageWaveMinutes: number | null;
  averageTaskDurationLabel: string;
  averageWaveDurationLabel: string;
  totalTaskMinutes: number;
  summaryLabel: string;
}

export interface PlanCommandCenterView {
  planId: string;
  planName: string;
  inbox: OwnerInboxView;
  latestRun: RunJournalReviewView | null;
  telemetry: RunTelemetryView;
}

/** Formats a ratio in `[0, 1]` as a clean percentage string (e.g. `25%` or `33.3%`). */
export function formatEscalationRate(rate: number): string {
  const pct = Math.round(rate * 1000) / 10;
  return `${pct}%`;
}

function formatAverageDuration(minutes: number | null, strings: Strings): string {
  if (minutes === null) return '—';
  return shortDuration(Math.round(minutes), strings);
}

function runTokensView(journal: ParsedRunJournal): RunTokensView {
  const entries = journal.entries.map((e) => ({ taskId: e.taskId, line: e.line, tokens: e.tokens ?? null }));
  let total: number | null = null;
  for (const e of entries) {
    if (e.tokens !== null) total = (total ?? 0) + e.tokens;
  }
  return { entries, total };
}

/** Builds a panel review view model from a parsed `notes/run-*.md` journal. */
export function runJournalReviewView(journal: ParsedRunJournal | null, strings: Strings = stringsFor()): RunJournalReviewView | null {
  if (journal === null) return null;
  const decisions = journal.decisions.map((d) => ({ ...d }));
  const pendingDecisionsCount = decisions.filter((d) => d.reviewStatus === 'pending').length;
  const approvedDecisionsCount = decisions.filter((d) => d.reviewStatus === 'approved').length;
  const needsReviewDecisionsCount = decisions.filter((d) => d.reviewStatus === 'needs-review').length;

  return {
    file: journal.file,
    date: journal.date,
    open: journal.open,
    statusLabel: strings.t(journal.open ? 'journal.open' : 'journal.closed'),
    handoff: journal.handoff,
    workspaceMode: journal.preflight.workspaceMode,
    decisionMode: journal.preflight.decisionMode,
    decisions,
    pendingDecisionsCount,
    approvedDecisionsCount,
    needsReviewDecisionsCount,
    conflicts: journal.conflicts.map((c) => ({ ...c, commits: [...c.commits], files: [...c.files] })),
    pendingPush: {
      branch: journal.pendingPush.branch,
      count: journal.pendingPush.commits.length,
      commits: journal.pendingPush.commits.map((c) => ({ ...c })),
      rawLines: [...journal.pendingPush.rawLines],
    },
    tokens: runTokensView(journal),
  };
}

/** Known models in tier order (junior, mid, senior), the `flash_lite` family before the `haiku` family within a tier. */
const TELEMETRY_MODELS: readonly TelemetryModel[] = ['flash_lite', 'haiku', 'flash', 'sonnet', 'pro', 'opus'];
const ANTIGRAVITY_MODELS: ReadonlySet<TelemetryModel> = new Set(['flash_lite', 'flash', 'pro']);

/**
 * One row per known model the journals used, in tier order, then `other` for the rest.
 * The Antigravity rows also show at zero unless only `haiku` / `sonnet` / `opus` ran, keeping the
 * fixed `flash_lite` / `flash` / `pro` layout the Antigravity panel has always shown.
 */
function telemetryModelRows(
  byModel: Readonly<Record<string, number>>,
  pctOf: (n: number) => number,
  strings: Strings,
): TelemetryModelRow[] {
  const countOf = (model: string): number => byModel[model] ?? 0;
  const used = TELEMETRY_MODELS.filter((m) => countOf(m) > 0);
  const noAntigravityModel = used.length > 0 && used.every((m) => !ANTIGRAVITY_MODELS.has(m));
  const rows: TelemetryModelRow[] = [];
  for (const model of TELEMETRY_MODELS) {
    const count = countOf(model);
    const keepAtZero = ANTIGRAVITY_MODELS.has(model) && !noAntigravityModel;
    if (count === 0 && !keepAtZero) continue;
    rows.push({ model, label: model, count, pct: pctOf(count) });
  }
  const known = new Set<string>(TELEMETRY_MODELS);
  const other = Object.entries(byModel).reduce((sum, [model, n]) => (known.has(model) ? sum : sum + n), 0);
  rows.push({ model: 'other', label: strings.t('telemetry.modelOther'), count: other, pct: pctOf(other) });
  return rows;
}

/** Builds a localized telemetry view model from aggregated `RunTelemetry` metrics. */
export function runTelemetryView(telemetry: RunTelemetry, strings: Strings = stringsFor()): RunTelemetryView {
  const totalExec = telemetry.totalExecutions;
  const pctOf = (n: number) => (totalExec > 0 ? Math.round((n / totalExec) * 100) : 0);
  const models = telemetryModelRows(telemetry.byModel, pctOf, strings);

  const escalationRatePct = Math.round(telemetry.escalations.rate * 1000) / 10;
  const taskEscalationRatePct = Math.round(telemetry.escalations.taskRate * 1000) / 10;
  const escalationRateLabel = formatEscalationRate(telemetry.escalations.rate);
  const averageTaskDurationLabel = formatAverageDuration(telemetry.averageTaskMinutes, strings);
  const averageWaveDurationLabel = formatAverageDuration(telemetry.averageWaveMinutes, strings);

  const summaryLabel =
    telemetry.totalRuns === 0
      ? strings.t('telemetry.noRuns')
      : strings.t('telemetry.summary', telemetry.totalRuns, totalExec, escalationRateLabel, averageTaskDurationLabel);

  return {
    totalRuns: telemetry.totalRuns,
    openRuns: telemetry.openRuns,
    totalExecutions: totalExec,
    uniqueTasks: telemetry.uniqueTasks,
    outcomes: { ...telemetry.outcomes },
    models,
    byModel: { ...telemetry.byModel },
    escalationCount: telemetry.escalations.count,
    tasksEscalated: telemetry.escalations.tasksEscalated,
    escalationRatePct,
    taskEscalationRatePct,
    escalationRateLabel,
    averageTaskMinutes: telemetry.averageTaskMinutes,
    averageWaveMinutes: telemetry.averageWaveMinutes,
    averageTaskDurationLabel,
    averageWaveDurationLabel,
    totalTaskMinutes: telemetry.totalTaskMinutes,
    summaryLabel,
  };
}

/** Builds a combined Owner Command Center view model (inbox, latest run review, and telemetry). */
export function planCommandCenterView(
  input: {
    planId: string;
    planName: string;
    inbox: readonly OwnerInboxItem[];
    latestJournal: ParsedRunJournal | null;
    telemetry: RunTelemetry;
  },
  strings: Strings = stringsFor(),
): PlanCommandCenterView {
  return {
    planId: input.planId,
    planName: input.planName,
    inbox: ownerInboxView(input.planId, input.planName, input.inbox, strings),
    latestRun: runJournalReviewView(input.latestJournal, strings),
    telemetry: runTelemetryView(input.telemetry, strings),
  };
}
