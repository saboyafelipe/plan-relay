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
  type ShareConflictView,
} from '../../../../core/panel/src/index.ts';
import {
  type ConversationLink,
  type DecisionMode,
  type Failure,
  type JournalTaskEntry,
  type ProgressSnapshot,
  type RunResultCode,
  type TaskStatus,
  type WorkspaceMode,
} from '../../../../core/reader/src/index.ts';
import { readPlanCommandSnapshot } from '../../../../core/reader/src/node.ts';
import { planLatestRunUri, planOverviewUri, planTaskUri } from './resources.ts';
import { inspectGitPendingState, type GitExec, type UnpushedCommitsInfo } from './run-review.ts';

const TASK_ID_RE = /F\d+-\d+(?:\.\d+)*/;

export interface RunSummaryWaitingItem {
  taskId: string;
  title: string;
  file: string | null;
  action: string;
  source: 'journal' | 'task' | 'closing';
  result: string | null;
  conversation: ConversationLink | null;
  resourceUri: string | null;
}

export interface RunSummaryExecutionItem {
  taskId: string;
  result: RunResultCode;
  tier: string | null;
  model: string | null;
  durationMinutes: number | null;
  escalated: boolean;
  escalationReason: string | null;
  timestamp: string | null;
  conversation: ConversationLink | null;
  commitsCount: number;
}

export interface RunSummaryPayload {
  [key: string]: unknown;
  kind: 'run-summary';
  plan: string;
  planName: string;
  planRelativePath: string;
  planResourceUri: string;
  latestRunResourceUri: string | null;
  language: string;
  locale: string;
  hasJournal: boolean;
  journalFile: string | null;
  journalOpen: boolean;
  journalDate: string | null;
  handoff: string | null;
  workspaceMode: WorkspaceMode;
  decisionMode: DecisionMode | null;
  parallelLimit: number | null;
  conductor: ConversationLink | null;
  progressBefore: ProgressSnapshot | null;
  progressAfter: ProgressSnapshot;
  progressCurrent: ProgressSnapshot;
  deltaDone: number;
  latestOutcomes: Record<RunResultCode, number>;
  executions: RunSummaryExecutionItem[];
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
}

export interface BuildRunSummaryOptions {
  planDir: string;
  workspaceDir: string;
  locale?: string | undefined;
  strings?: Strings | undefined;
  gitExec?: GitExec | undefined;
  gitTimeoutMs?: number | undefined;
}

function normalizeRelPath(workspaceDir: string, planDir: string): string {
  const rel = relative(workspaceDir, planDir).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') ? rel : planDir.replace(/\\/g, '/');
}

function isTaskTerminal(task: TaskStatus | undefined): boolean {
  return task !== undefined && (task.group === 'done' || task.group === 'cancelled' || task.group === 'abandoned');
}

function emptyOutcomes(): Record<RunResultCode, number> {
  return {
    COMPLETED: 0,
    INTERRUPTED: 0,
    BLOCKED: 0,
    'WAITING-ON-OWNER': 0,
    UNKNOWN: 0,
  };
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
      action,
      source: 'journal',
      result: entry.result,
      conversation: entry.conversation,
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
        action: line,
        source: 'closing',
        result: null,
        conversation: null,
        resourceUri: task ? planTaskUri(planName, taskId) : null,
      });
    } else {
      items.push({
        taskId: 'unknown',
        title: line,
        file: null,
        action: line,
        source: 'closing',
        result: null,
        conversation: null,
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
      source: 'task',
      result: null,
      conversation: null,
      resourceUri: planTaskUri(planName, task.id),
    });
  }

  return items;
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
  const ownerInbox = ownerInboxView(planDir, planName, inbox.items, strings);

  const progressCurrent: ProgressSnapshot = {
    done: status.progress.done,
    total: status.progress.total,
    pct: status.progress.pct,
  };
  const progressBefore = latestJournal?.closing?.progressBefore ?? latestJournal?.preflight.progressStart ?? null;
  const progressAfter = latestJournal?.closing?.progressAfter ?? progressCurrent;
  const deltaDone = progressBefore ? progressAfter.done - progressBefore.done : 0;

  const latestOutcomes = emptyOutcomes();
  const executions: RunSummaryExecutionItem[] = [];
  for (const entry of latestJournal?.entries ?? []) {
    latestOutcomes[entry.result] += 1;
    executions.push({
      taskId: entry.taskId,
      result: entry.result,
      tier: entry.tier,
      model: entry.model,
      durationMinutes: entry.durationMinutes,
      escalated: Boolean(entry.escalation?.escalated),
      escalationReason: entry.escalation?.reason ?? null,
      timestamp: entry.timestamp,
      conversation: entry.conversation,
      commitsCount: entry.commits.length,
    });
  }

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

  return {
    kind: 'run-summary',
    plan: planDir,
    planName,
    planRelativePath: normalizeRelPath(workspaceDir, planDir),
    planResourceUri: planOverviewUri(planName),
    latestRunResourceUri: review ? planLatestRunUri(planName) : null,
    language: status.language,
    locale,
    hasJournal: review !== null,
    journalFile: review?.file ?? null,
    journalOpen: review?.open ?? false,
    journalDate: review?.date ?? null,
    handoff: review?.handoff ?? null,
    workspaceMode: review?.workspaceMode ?? 'inherit',
    decisionMode: review?.decisionMode ?? null,
    parallelLimit: latestJournal?.preflight.parallel ?? null,
    conductor: latestJournal?.preflight.conductor ?? null,
    progressBefore,
    progressAfter,
    progressCurrent,
    deltaDone,
    latestOutcomes,
    executions,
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
  };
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
  lines.push(
    `Owner attention: ${payload.decisionCounts.total} [autopilot] decision(s) (${payload.decisionCounts.pending} pending), ${payload.waitingTasks.length} waiting task(s), ${payload.ownerInbox.total} inbox item(s), ${payload.shareConflicts.length} share conflict(s), ${payload.unpushedCommits.aheadCount} ahead commit(s).`,
  );
  return lines.join('\n');
}
