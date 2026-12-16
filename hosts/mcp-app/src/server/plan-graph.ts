// Pure server-side DAG builder and critical-path analyzer for `show_plan_graph`.
// The payload carries only what the graph screen draws: the result counts against the client's
// tool-result limit, and the model reads it whole. The screen derives the rest (each node's phase
// and phase title, the critical flag, the edges) from these fields.
import { basename, relative } from 'node:path';
import type { Group, PlanStatus, TaskStatus, Tier } from '../../../../core/reader/src/index.ts';

export interface GraphPhaseGroup {
  dir: string;
  title: string;
  done: number;
  total: number;
  pct: number;
}

export interface GraphNode {
  id: string;
  title: string;
  file: string;
  group: Group;
  type: string;
  track: string;
  tier: Tier;
  blockedBy: string[];
  unblocks: string[];
  nextStep: string | null;
}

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

function isExcludedGroup(group: Group): boolean {
  return group === 'cancelled' || group === 'abandoned';
}

function normalizeRelPath(workspaceDir: string, planDir: string): string {
  const rel = relative(workspaceDir, planDir).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') ? rel : planDir.replace(/\\/g, '/');
}

function resolveFilterPhase(phases: readonly { dir: string }[], rawFilter?: string): string | undefined {
  const trimmed = rawFilter?.trim();
  if (!trimmed) return undefined;
  const exact = phases.find((p) => p.dir === trimmed);
  if (exact) return exact.dir;
  const lower = trimmed.toLowerCase();
  const prefix = phases.find((p) => p.dir.toLowerCase().startsWith(lower));
  return prefix ? prefix.dir : trimmed;
}

/**
 * Computes the dependency DAG, topological layers, and longest `Blocked by:` chain
 * (critical path matching `core/template/map.sh`) for a plan.
 */
export function buildPlanGraphPayload(options: BuildPlanGraphOptions): PlanGraphPayload {
  const { status, planDir, workspaceDir, locale } = options;
  const includeDone = options.includeDone ?? true;
  const planName = basename(planDir);

  const activeTasks: TaskStatus[] = [];
  const byId = new Map<string, TaskStatus>();
  for (const task of status.tasks) {
    if (isExcludedGroup(task.group)) continue;
    activeTasks.push(task);
    if (!byId.has(task.id)) byId.set(task.id, task);
  }
  const excludedCount = status.tasks.length - activeTasks.length;

  // Compute longest chain (`map.sh` semantics) and cycle guards over active tasks.
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const parent = new Map<string, string>();
  const cycleSet = new Set<string>();

  const depthOf = (id: string): number => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) {
      cycleSet.add(id);
      return 0;
    }
    visiting.add(id);
    let best = 0;
    let bestParent = '';
    const task = byId.get(id);
    if (task) {
      for (const blockerId of task.blocked_by) {
        if (!byId.has(blockerId)) continue;
        const d = depthOf(blockerId);
        if (d > best) {
          best = d;
          bestParent = blockerId;
        }
      }
    }
    visiting.delete(id);
    if (bestParent) parent.set(id, bestParent);
    const val = best + 1;
    memo.set(id, val);
    return val;
  };

  let lastCriticalId = '';
  let longestDepth = 0;
  for (const task of activeTasks) {
    const d = depthOf(task.id);
    if (d > longestDepth) {
      longestDepth = d;
      lastCriticalId = task.id;
    }
  }

  const criticalPath: string[] = [];
  const criticalWalkSeen = new Set<string>();
  let cursor: string | undefined = lastCriticalId || undefined;
  while (cursor && !criticalWalkSeen.has(cursor)) {
    criticalWalkSeen.add(cursor);
    criticalPath.unshift(cursor);
    cursor = parent.get(cursor);
  }

  const unblocksMap = new Map<string, string[]>();
  for (const task of activeTasks) {
    for (const blockerId of task.blocked_by) {
      const list = unblocksMap.get(blockerId);
      if (list) list.push(task.id);
      else unblocksMap.set(blockerId, [task.id]);
    }
  }

  const filterPhase = resolveFilterPhase(status.phases, options.filterPhase);

  const visibleTasks = activeTasks.filter((task) => {
    const phaseDir = task.file.split('/')[0] ?? '';
    if (filterPhase && phaseDir !== filterPhase) return false;
    if (!includeDone && task.group === 'done') return false;
    return true;
  });

  const nodes: GraphNode[] = visibleTasks.map((task) => ({
    id: task.id,
    title: task.title,
    file: task.file,
    group: task.group,
    type: task.type,
    track: task.track,
    tier: task.tier,
    blockedBy: [...task.blocked_by],
    unblocks: unblocksMap.get(task.id) ?? [],
    nextStep: task.next_step,
  }));

  const phases: GraphPhaseGroup[] = status.phases.map((p) => ({
    dir: p.dir,
    title: p.title,
    done: p.done,
    total: p.total,
    pct: p.total > 0 ? Math.round((p.done / p.total) * 100) : 0,
  }));

  return {
    kind: 'plan-graph',
    plan: planDir,
    planName,
    planRelativePath: normalizeRelPath(workspaceDir, planDir),
    language: status.language,
    locale,
    progress: {
      done: status.progress.done,
      total: status.progress.total,
      pct: status.progress.pct,
    },
    phases,
    nodes,
    criticalPath,
    cycleTasks: [...cycleSet],
    excludedCount,
    ...(filterPhase ? { filterPhase } : {}),
    includeDone,
    parallel: [...status.parallel],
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
