// The result of a screen tool for a client that hands the result `_meta` to the screen: the screen's
// data goes in `_meta`, which the client neither counts against its tool-result limit nor shows the
// model, and `structuredContent` (what the model reads in place of the text) carries a short brief.
import type { HumanTaskPayload } from './human-task.ts';
import type { PlanGraphPayload } from './plan-graph.ts';
import type { RunSummaryPayload } from './run-summary.ts';

/** The `_meta` key of the screen's data. The screens read the same key (`webview/tool-result.ts`). */
export const SCREEN_DATA_META_KEY = 'plan-relay/screen-data';

interface Progress {
  done: number;
  total: number;
  pct: number;
}

/** What the model reads of `show_plan_graph`: enough to talk about the plan without the screen. */
export interface PlanGraphBrief {
  [key: string]: unknown;
  kind: 'plan-graph-brief';
  planName: string;
  planRelativePath: string;
  progress: Progress;
  phases: Array<{ title: string; done: number; total: number }>;
  counts: { nodes: number; edges: number; excluded: number; byGroup: Record<string, number> };
  criticalPath: string[];
  inProgress: string[];
  parallel: string[];
  waitingOnOwner: string[];
  cycleTasks: string[];
  filterPhase?: string;
  includeDone: boolean;
}

/** What the model reads of `show_run_summary`: before and after, and the owner's pending items by ID. */
export interface RunSummaryBrief {
  [key: string]: unknown;
  kind: 'run-summary-brief';
  planName: string;
  planRelativePath: string;
  journal: { file: string; open: boolean; workspaceMode: string } | null;
  progressBefore: Progress | null;
  progressAfter: Progress;
  deltaDone: number;
  decisionCounts: RunSummaryPayload['decisionCounts'];
  pendingDecisions: string[];
  waitingTasks: string[];
  ownerInbox: string[];
  shareConflicts: string[];
  unpushedCommits: {
    branch: string | null;
    hasUpstream: boolean;
    upstream: string | null;
    ahead: number;
    journalCommits: number;
  };
  surprises: number;
  telemetry: { runs: number; executions: number; escalation: string };
  /** The latest run's totals and a line per phase; the rows of each task stay in the screen's data. */
  run: RunSummaryPayload['totals'] & { phases: Array<{ title: string | null; tasks: number; seconds: number | null }> };
}

/** What the model reads of `show_human_task`: the task and the counts, not the steps. */
export interface HumanTaskBrief {
  [key: string]: unknown;
  kind: 'human-task-brief';
  planName: string;
  planRelativePath: string;
  id: string;
  title: string;
  status: string;
  steps: number;
  checkedCount: number;
  totalCount: number;
  readyToClose: boolean;
  /** True when a text was cut or a step or item left out of the screen's data. */
  cut: boolean;
}

export function humanTaskBrief(payload: HumanTaskPayload): HumanTaskBrief {
  const { cut } = payload;
  return {
    kind: 'human-task-brief',
    planName: payload.planName,
    planRelativePath: payload.planRelativePath,
    id: payload.task.id,
    title: payload.task.title,
    status: payload.task.status,
    steps: payload.steps.length + cut.omittedSteps,
    checkedCount: payload.checkedCount,
    totalCount: payload.totalCount,
    readyToClose: payload.readyToClose,
    cut: cut.items + cut.omittedSteps + cut.omittedChecks > 0,
  };
}

export function planGraphBrief(payload: PlanGraphPayload): PlanGraphBrief {
  const visible = new Set(payload.nodes.map((n) => n.id));
  const byGroup: Record<string, number> = {};
  let edges = 0;
  for (const node of payload.nodes) {
    byGroup[node.group] = (byGroup[node.group] ?? 0) + 1;
    edges += node.blockedBy.filter((id) => visible.has(id)).length;
  }
  const idsIn = (group: string): string[] => payload.nodes.filter((n) => n.group === group).map((n) => n.id);
  return {
    kind: 'plan-graph-brief',
    planName: payload.planName,
    planRelativePath: payload.planRelativePath,
    progress: { ...payload.progress },
    phases: payload.phases.map((p) => ({ title: p.title, done: p.done, total: p.total })),
    counts: { nodes: payload.nodes.length, edges, excluded: payload.excludedCount, byGroup },
    criticalPath: [...payload.criticalPath],
    inProgress: idsIn('in-progress'),
    parallel: [...payload.parallel],
    waitingOnOwner: idsIn('owner'),
    cycleTasks: [...payload.cycleTasks],
    ...(payload.filterPhase ? { filterPhase: payload.filterPhase } : {}),
    includeDone: payload.includeDone,
  };
}

export function runSummaryBrief(payload: RunSummaryPayload): RunSummaryBrief {
  return {
    kind: 'run-summary-brief',
    planName: payload.planName,
    planRelativePath: payload.planRelativePath,
    journal:
      payload.hasJournal && payload.journalFile
        ? { file: payload.journalFile, open: payload.journalOpen, workspaceMode: payload.workspaceMode }
        : null,
    progressBefore: payload.progressBefore ? { ...payload.progressBefore } : null,
    progressAfter: { ...payload.progressAfter },
    deltaDone: payload.deltaDone,
    decisionCounts: { ...payload.decisionCounts },
    pendingDecisions: payload.autopilotDecisions.filter((d) => d.reviewStatus === 'pending').map((d) => d.id),
    waitingTasks: payload.waitingTasks.map((t) => t.taskId),
    ownerInbox: payload.ownerInbox.items.map((i) => i.id),
    shareConflicts: payload.shareConflicts.map((c) => c.taskId),
    unpushedCommits: {
      branch: payload.unpushedCommits.branch,
      hasUpstream: payload.unpushedCommits.hasUpstream,
      upstream: payload.unpushedCommits.upstream,
      ahead: payload.unpushedCommits.aheadCount,
      journalCommits: payload.unpushedCommits.journalCommits.length,
    },
    surprises: payload.surprises.length,
    telemetry: {
      runs: payload.telemetry.totalRuns,
      executions: payload.telemetry.totalExecutions,
      escalation: payload.telemetry.escalationRateLabel,
    },
    run: {
      ...payload.totals,
      phases: payload.phases.map((p) => ({ title: p.title, tasks: p.tasks.length, seconds: p.seconds })),
    },
  };
}

/** A screen tool result: the text and the brief for the model, the screen's data in `_meta`. */
export function screenResult<B extends Record<string, unknown>, D extends Record<string, unknown>>(
  text: string,
  brief: B,
  data: D,
): { content: Array<{ type: 'text'; text: string }>; structuredContent: B; _meta: { [SCREEN_DATA_META_KEY]: D } } {
  return {
    content: [{ type: 'text', text }],
    structuredContent: brief,
    _meta: { [SCREEN_DATA_META_KEY]: data },
  };
}
