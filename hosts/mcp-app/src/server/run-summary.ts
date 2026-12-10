// Server-side payload builder for `show_run_summary`, combining before/after progress,
// [autopilot] decisions, owner pending items, git ahead state, and local telemetry.
import { basename, relative } from 'node:path';
import { stringsFor, type Strings } from '../../../../core/i18n/src/index.ts';
import {
  ownerInboxView,
  runJournalReviewView,
  runTelemetryView,
  type AutopilotDecisionView,
  type OwnerInboxView,
  type RunTelemetryView,
  type RunTokensView,
  type ShareConflictView,
} from '../../../../core/panel/src/index.ts';
import {
  minutesBetweenIsoUtc,
  type DecisionMode,
  type Failure,
  type JournalTaskEntry,
  type PhaseStatus,
  type ProgressSnapshot,
  type RunMode,
  type RunResultCode,
  type TaskStatus,
  type Tier,
  type WorkspaceMode,
} from '../../../../core/reader/src/index.ts';
import { readPlanCommandSnapshot } from '../../../../core/reader/src/node.ts';
import { planTaskUri } from './resources.ts';
import { inspectGitPendingState, type GitExec, type UnpushedCommitsInfo } from './run-review.ts';

const TASK_ID_RE = /F\d+-\d+(?:\.\d+)*/;

/** The action without the task ID (and the dash or colon after it) that the journal line repeats at its start. */
function stripLeadingTaskId(action: string, taskId: string): string {
  const trimmed = action.trim();
  if (!trimmed.startsWith(taskId)) return action;
  const rest = trimmed.slice(taskId.length).replace(/^[\s:\u2014\u2013-]+/, '');
  return rest || action;
}

export interface RunSummaryWaitingItem {
  taskId: string;
  title: string;
  file: string | null;
  action: string;
  resourceUri: string | null;
}

/** One task of the latest run: its entries in the journal folded into one row. */
export interface RunSummaryTaskRow {
  id: string;
  /** The task's title in the plan; its ID when no phase holds it. */
  title: string;
  /** The result of the task's last entry. */
  result: RunResultCode;
  /** The tier and model of the last entry: a relaunch runs on the model it was relaunched on. */
  tier: Tier | null;
  model: string | null;
  /** Launch to entry, summed over the entries that have it; else `Started:` to `Finished:`; else null. */
  seconds: number | null;
  /** The tokens of the entries that have them; null when none has. */
  tokens: number | null;
  /** True when any entry of the task was escalated. */
  escalated: boolean;
}

/** A phase of the plan with the tasks the run went through, in the order the journal first names them. */
export interface RunSummaryPhase {
  /** The phase folder; null for the group of the tasks no phase holds, which goes last. */
  dir: string | null;
  title: string | null;
  /** The sum of the tasks' known times; null when no task has one. */
  seconds: number | null;
  tasks: RunSummaryTaskRow[];
}

/** The header of the run: tasks run, summed time, escalated tasks and the tokens of the entries that have them. */
export interface RunSummaryTotals {
  tasks: number;
  seconds: number | null;
  escalations: number;
  tokens: number | null;
}

// The payload carries only what the run summary screen draws: the result counts against the
// client's tool-result limit, and the model reads it whole.
export interface RunSummaryPayload {
  [key: string]: unknown;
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
  /** The preflight's parallelism, `null` without a journal or without the number. */
  parallel: number | null;
  /** Who settles the `decision` tasks of the run, from the preflight. */
  decisionMode: DecisionMode | null;
  /** How the run launches workers, from the preflight's `Mode:` line. */
  runMode: RunMode | null;
  /** False when the server has no `pr_review_autopilot_decision` (the screens profile): the screen draws no Approve or Flag. */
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
  waitingTasks: RunSummaryWaitingItem[];
  ownerInbox: OwnerInboxView;
  shareConflicts: ShareConflictView[];
  unpushedCommits: UnpushedCommitsInfo;
  surprises: string[];
  telemetry: RunTelemetryView;
  /** The tokens of each entry of the latest journal and their total; no journal, no entries. */
  tokens: RunTokensView;
  /** The latest run's header; the progress before and after are `progressBefore` and `progressAfter`. */
  totals: RunSummaryTotals;
  /** The latest run's tasks by plan phase, in the plan's order; no journal, no phases. */
  phases: RunSummaryPhase[];
}

export interface BuildRunSummaryOptions {
  planDir: string;
  workspaceDir: string;
  locale?: string | undefined;
  strings?: Strings | undefined;
  gitExec?: GitExec | undefined;
  gitTimeoutMs?: number | undefined;
  /** Whether the server can review a decision; defaults to true. */
  decisionReview?: boolean | undefined;
}

function normalizeRelPath(workspaceDir: string, planDir: string): string {
  const rel = relative(workspaceDir, planDir).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') ? rel : planDir.replace(/\\/g, '/');
}

function isTaskTerminal(task: TaskStatus | undefined): boolean {
  return task !== undefined && (task.group === 'done' || task.group === 'cancelled' || task.group === 'abandoned');
}

function collectWaitingItems(
  planName: string,
  tasks: readonly TaskStatus[],
  entries: readonly JournalTaskEntry[],
  closingWaiting: readonly string[],
): RunSummaryWaitingItem[] {
  const taskById = new Map<string, TaskStatus>(tasks.map((t) => [t.id, t]));
  const latestEntryByTask = new Map<string, JournalTaskEntry>();
  for (const entry of entries) {
    latestEntryByTask.set(entry.taskId, entry);
  }

  const items: RunSummaryWaitingItem[] = [];
  const addedIds = new Set<string>();

  for (const [taskId, entry] of latestEntryByTask.entries()) {
    const task = taskById.get(taskId);
    if (isTaskTerminal(task)) continue;
    const isWaitingOutcome = entry.result === 'WAITING-ON-OWNER' || entry.result === 'BLOCKED' || Boolean(entry.waitingOnOwner);
    if (!isWaitingOutcome) continue;
    const action = entry.waitingOnOwner ?? task?.next_step ?? entry.result;
    addedIds.add(taskId);
    items.push({
      taskId,
      title: task?.title ?? taskId,
      file: task?.file ?? null,
      action: stripLeadingTaskId(action, taskId),
      resourceUri: task ? planTaskUri(planName, taskId) : null,
    });
  }

  for (const line of closingWaiting) {
    const match = TASK_ID_RE.exec(line);
    const taskId = match?.[0] ?? null;
    if (taskId) {
      if (addedIds.has(taskId)) continue;
      const task = taskById.get(taskId);
      if (isTaskTerminal(task)) continue;
      addedIds.add(taskId);
      items.push({
        taskId,
        title: task?.title ?? taskId,
        file: task?.file ?? null,
        action: stripLeadingTaskId(line, taskId),
        resourceUri: task ? planTaskUri(planName, taskId) : null,
      });
    } else {
      items.push({
        taskId: 'unknown',
        title: line,
        file: null,
        action: line,
        resourceUri: null,
      });
    }
  }

  for (const task of tasks) {
    if (addedIds.has(task.id) || task.group !== 'in-progress' || !task.next_step) continue;
    if (!/^Waiting on owner:/i.test(task.next_step)) continue;
    addedIds.add(task.id);
    const trimmedAction = task.next_step.replace(/^Waiting on owner:\s*/i, '').trim() || task.next_step;
    items.push({
      taskId: task.id,
      title: task.title,
      file: task.file,
      action: trimmedAction,
      resourceUri: planTaskUri(planName, task.id),
    });
  }

  return items;
}

const sumKnown = (values: ReadonlyArray<number | null>): number | null =>
  values.reduce<number | null>((sum, v) => (v === null ? sum : (sum ?? 0) + v), null);

/** One row per task of the journal, in the order the journal first names it. */
function taskRows(tasks: readonly TaskStatus[], entries: readonly JournalTaskEntry[]): RunSummaryTaskRow[] {
  const taskById = new Map<string, TaskStatus>(tasks.map((t) => [t.id, t]));
  const entriesByTask = new Map<string, JournalTaskEntry[]>();
  for (const entry of entries) {
    const list = entriesByTask.get(entry.taskId);
    if (list) list.push(entry);
    else entriesByTask.set(entry.taskId, [entry]);
  }
  const rows: RunSummaryTaskRow[] = [];
  for (const [id, list] of entriesByTask) {
    const task = taskById.get(id);
    const last = list[list.length - 1]!;
    const entryMinutes = sumKnown(list.map((e) => e.durationMinutes));
    const minutes = entryMinutes ?? minutesBetweenIsoUtc(task?.started ?? null, task?.finished ?? null);
    // The entry's `Tier:` is the task's own tier; the tier it was relaunched in is the target of its last escalation,
    // the same one the pane shows ("mid → senior").
    const lastEscalation = [...list].reverse().find((e) => e.escalation?.escalated === true)?.escalation;
    rows.push({
      id,
      title: task?.title ?? id,
      result: last.result,
      tier: lastEscalation?.toTier ?? last.tier,
      model: last.model,
      seconds: minutes === null ? null : minutes * 60,
      tokens: sumKnown(list.map((e) => e.tokens ?? null)),
      escalated: list.some((e) => e.escalation?.escalated === true),
    });
  }
  return rows;
}

/** The rows by plan phase, in the plan's order; the rows of tasks no phase holds go last, in a group with no phase. */
function groupByPhase(phases: readonly PhaseStatus[], tasks: readonly TaskStatus[], rows: readonly RunSummaryTaskRow[]): RunSummaryPhase[] {
  const phaseDirOf = new Map<string, string>();
  for (const t of tasks) {
    const dir = t.file.split('/')[0];
    if (dir !== undefined && phases.some((p) => p.dir === dir)) phaseDirOf.set(t.id, dir);
  }
  const group = (dir: string | null, title: string | null, inGroup: RunSummaryTaskRow[]): RunSummaryPhase => ({
    dir,
    title,
    seconds: sumKnown(inGroup.map((r) => r.seconds)),
    tasks: inGroup,
  });
  const out: RunSummaryPhase[] = [];
  for (const p of phases) {
    const inPhase = rows.filter((r) => phaseDirOf.get(r.id) === p.dir);
    if (inPhase.length > 0) out.push(group(p.dir, p.title, inPhase));
  }
  const orphans = rows.filter((r) => !phaseDirOf.has(r.id));
  if (orphans.length > 0) out.push(group(null, null, orphans));
  return out;
}

function runTotals(phases: readonly RunSummaryPhase[], entries: readonly JournalTaskEntry[]): RunSummaryTotals {
  const rows = phases.flatMap((p) => p.tasks);
  return {
    tasks: rows.length,
    seconds: sumKnown(phases.map((p) => p.seconds)),
    escalations: rows.filter((r) => r.escalated).length,
    tokens: sumKnown(entries.map((e) => e.tokens ?? null)),
  };
}

/** Builds the complete run closing summary + local telemetry payload for `show_run_summary`. */
export async function buildRunSummaryPayload(options: BuildRunSummaryOptions): Promise<RunSummaryPayload | Failure> {
  const { planDir, workspaceDir, gitExec, gitTimeoutMs } = options;
  const [snapshot, gitState] = await Promise.all([
    readPlanCommandSnapshot(planDir),
    inspectGitPendingState(workspaceDir, { gitExec, timeoutMs: gitTimeoutMs }),
  ]);

  if ('error' in snapshot) return snapshot;

  const { status, inbox, latestJournal, telemetry } = snapshot;
  const resolvedLocale = options.locale?.trim() || status.language;
  const strings = options.strings ?? stringsFor(resolvedLocale);
  const locale = strings.language;
  const planName = basename(planDir);
  const review = runJournalReviewView(latestJournal, strings);
  const telemetryView = runTelemetryView(telemetry, strings);

  const progressCurrent: ProgressSnapshot = {
    done: status.progress.done,
    total: status.progress.total,
    pct: status.progress.pct,
  };
  const progressBefore = latestJournal?.closing?.progressBefore ?? latestJournal?.preflight.progressStart ?? null;
  const progressAfter = latestJournal?.closing?.progressAfter ?? progressCurrent;
  const deltaDone = progressBefore ? progressAfter.done - progressBefore.done : 0;

  const autopilotDecisions = review?.decisions ?? [];
  const pending = autopilotDecisions.filter((d) => d.reviewStatus === 'pending').length;
  const approved = autopilotDecisions.filter((d) => d.reviewStatus === 'approved').length;
  const needsReview = autopilotDecisions.filter((d) => d.reviewStatus === 'needs-review').length;

  const waitingTasks = collectWaitingItems(
    planName,
    status.tasks,
    latestJournal?.entries ?? [],
    latestJournal?.closing?.waitingTasks ?? [],
  );

  // A task waiting on the owner is one pending item: the journal's action wins over its inbox entry.
  const waitingIds = new Set(waitingTasks.map((w) => w.taskId));
  const ownerInbox = ownerInboxView(
    planDir,
    planName,
    inbox.items.filter((item) => !waitingIds.has(item.id)),
    strings,
  );

  const surprisesSet = new Set<string>();
  for (const s of latestJournal?.closing?.surprises ?? []) {
    if (s.trim()) surprisesSet.add(s.trim());
  }
  for (const entry of latestJournal?.entries ?? []) {
    if (entry.surprises && entry.surprises.trim()) {
      surprisesSet.add(`${entry.taskId}: ${entry.surprises.trim()}`);
    }
  }

  const branch = gitState.gitBranch ?? review?.pendingPush.branch ?? null;

  const runEntries = latestJournal?.entries ?? [];
  const phases = groupByPhase(status.phases, status.tasks, taskRows(status.tasks, runEntries));

  return {
    kind: 'run-summary',
    plan: planDir,
    planName,
    planRelativePath: normalizeRelPath(workspaceDir, planDir),
    language: status.language,
    locale,
    hasJournal: review !== null,
    journalFile: review?.file ?? null,
    journalOpen: review?.open ?? false,
    workspaceMode: review?.workspaceMode ?? 'inherit',
    parallel: latestJournal?.preflight.parallel ?? null,
    decisionMode: latestJournal?.preflight.decisionMode ?? null,
    runMode: latestJournal?.preflight.runMode ?? null,
    decisionReview: options.decisionReview ?? true,
    progressBefore,
    progressAfter,
    deltaDone,
    autopilotDecisions,
    decisionCounts: {
      total: autopilotDecisions.length,
      pending,
      approved,
      needsReview,
    },
    waitingTasks,
    ownerInbox,
    shareConflicts: review?.conflicts ?? [],
    unpushedCommits: {
      ...gitState,
      branch,
      journalCommits: review?.pendingPush.commits ?? [],
      journalRawLines: review?.pendingPush.rawLines ?? [],
    },
    surprises: [...surprisesSet],
    telemetry: telemetryView,
    tokens: review?.tokens ?? { entries: [], total: null },
    totals: runTotals(phases, runEntries),
    phases,
  };
}

/** Says what the unpushed state means: a zero ahead count is not the same as a branch with no remote. */
export function describeUnpushed(info: UnpushedCommitsInfo): string {
  if (!info.gitAvailable || !info.isGitRepo) {
    return `git state unknown, ${info.journalCommits.length} commit(s) listed in the journal`;
  }
  if (!info.hasUpstream) {
    const name = info.gitBranch ?? info.branch;
    return `branch${name ? ` ${name}` : ''} has no upstream (never pushed), ${info.journalCommits.length} commit(s) listed in the journal as not pushed`;
  }
  return `${info.aheadCount} ahead commit(s) of ${info.upstream ?? 'its upstream'}`;
}

/** A duration for the model: `45m`, `2h 20m`. */
function formatSeconds(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** Formats a concise textual closing summary for the model tool result. */
export function formatRunSummaryText(payload: RunSummaryPayload): string {
  const lines: string[] = [];
  const progText = payload.progressBefore
    ? `${payload.progressBefore.done}/${payload.progressBefore.total} (${payload.progressBefore.pct}%) -> ${payload.progressAfter.done}/${payload.progressAfter.total} (${payload.progressAfter.pct}%)`
    : `${payload.progressAfter.done}/${payload.progressAfter.total} (${payload.progressAfter.pct}%)`;
  lines.push(`Run summary for ${payload.planName}: progress ${progText}.`);
  if (payload.hasJournal && payload.journalFile) {
    lines.push(`Journal: ${payload.journalFile} (${payload.journalOpen ? 'open' : 'closed'}, workspace=${payload.workspaceMode}).`);
  } else {
    lines.push('Journal: none recorded yet.');
  }
  const modelParts = payload.telemetry.models.map((m) => `${m.model}=${m.count}`).join(', ');
  lines.push(
    `Telemetry: ${payload.telemetry.totalRuns} run(s), ${payload.telemetry.totalExecutions} execution(s), models [${modelParts}], escalation ${payload.telemetry.escalationRateLabel}, avg task ${payload.telemetry.averageTaskDurationLabel}.`,
  );
  const t = payload.totals;
  lines.push(
    `Run: ${t.tasks} task(s), ${t.seconds === null ? 'time unknown' : `time ${formatSeconds(t.seconds)}`}, ${t.escalations} escalation(s), ${t.tokens === null ? 'tokens unknown' : `${t.tokens} token(s)`}.`,
  );
  for (const p of payload.phases) {
    lines.push(`- ${p.title ?? 'No phase'}: ${p.tasks.length} task(s), ${p.seconds === null ? 'time unknown' : formatSeconds(p.seconds)}.`);
  }
  lines.push(
    `Owner attention: ${payload.decisionCounts.total} [autopilot] decision(s) (${payload.decisionCounts.pending} pending), ${payload.waitingTasks.length} waiting task(s), ${payload.ownerInbox.total} inbox item(s), ${payload.shareConflicts.length} share conflict(s), ${describeUnpushed(payload.unpushedCommits)}.`,
  );
  return lines.join('\n');
}
