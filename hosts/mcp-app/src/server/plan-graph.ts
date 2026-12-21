// The `show_plan_graph` payload: the plan graph that core/reader builds (the DAG and the critical path), plus what only
// this server knows (the screen kind, the plan language and the locale). The payload carries only what the graph screen
// draws: the result counts against the client's tool-result limit, and the model reads it whole. The screen derives
// the rest (each node's phase and phase title, the critical flag, the edges) from these fields.
import { basename } from 'node:path';
import { buildPlanGraph, planRelativePath } from '../../../../core/reader/src/graph.ts';
import type { GraphNode, GraphPhaseGroup } from '../../../../core/reader/src/graph.ts';
import type { PlanStatus } from '../../../../core/reader/src/index.ts';

export type { GraphNode, GraphPhaseGroup };

export interface PlanGraphPayload {
  [key: string]: unknown;
  kind: 'plan-graph';
  plan: string;
  planName: string;
  planRelativePath: string;
  language: string;
  locale: string;
  progress: {
    done: number;
    total: number;
    pct: number;
  };
  phases: GraphPhaseGroup[];
  nodes: GraphNode[];
  criticalPath: string[];
  cycleTasks: string[];
  excludedCount: number;
  filterPhase?: string;
  includeDone: boolean;
  parallel: string[];
}

export interface BuildPlanGraphOptions {
  status: PlanStatus;
  planDir: string;
  workspaceDir: string;
  locale: string;
  filterPhase?: string | undefined;
  includeDone?: boolean | undefined;
}

/**
 * The graph payload of a plan: the DAG and the longest `Blocked by:` chain (critical path matching
 * `core/template/map.sh`) from core/reader, with the plan name and path worked out from the folders.
 */
export function buildPlanGraphPayload(options: BuildPlanGraphOptions): PlanGraphPayload {
  const { status, planDir, workspaceDir, locale } = options;
  const graph = buildPlanGraph({
    status,
    plan: planDir,
    planName: basename(planDir),
    planRelativePath: planRelativePath(workspaceDir, planDir),
    filterPhase: options.filterPhase,
    includeDone: options.includeDone,
  });
  // The keys in the order the payload always had, so the serialized result stays byte for byte the same.
  return {
    kind: 'plan-graph',
    plan: graph.plan,
    planName: graph.planName,
    planRelativePath: graph.planRelativePath,
    language: status.language,
    locale,
    progress: graph.progress,
    phases: graph.phases,
    nodes: graph.nodes,
    criticalPath: graph.criticalPath,
    cycleTasks: graph.cycleTasks,
    excludedCount: graph.excludedCount,
    ...(graph.filterPhase ? { filterPhase: graph.filterPhase } : {}),
    includeDone: graph.includeDone,
    parallel: graph.parallel,
  };
}

/** Formats a concise textual overview of the plan DAG for the model tool result. */
export function formatPlanGraphSummaryText(payload: PlanGraphPayload): string {
  const lines: string[] = [];
  const visibleIds = new Set(payload.nodes.map((n) => n.id));
  const edgeCount = payload.nodes.reduce((sum, n) => sum + n.blockedBy.filter((id) => visibleIds.has(id)).length, 0);
  lines.push(
    `Plan graph for ${payload.planName}: ${payload.progress.done}/${payload.progress.total} done (${payload.progress.pct}%), ${payload.nodes.length} node(s), ${edgeCount} edge(s).`,
  );
  if (payload.criticalPath.length > 0) {
    lines.push(`Critical path (${payload.criticalPath.length}): ${payload.criticalPath.join(' → ')}`);
  } else {
    lines.push('Critical path: none');
  }
  const inProgress = payload.nodes.filter((n) => n.group === 'in-progress').map((n) => n.id);
  const owner = payload.nodes.filter((n) => n.group === 'owner').map((n) => n.id);
  if (inProgress.length > 0) lines.push(`In progress: ${inProgress.join(', ')}`);
  if (payload.parallel.length > 0) lines.push(`Ready in parallel: ${payload.parallel.join(', ')}`);
  if (owner.length > 0) lines.push(`Waiting on owner: ${owner.join(', ')}`);
  if (payload.cycleTasks.length > 0) lines.push(`Blocker cycle detected involving: ${payload.cycleTasks.join(', ')}`);
  return lines.join('\n');
}
