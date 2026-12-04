// Pure server-side DAG builder and critical-path analyzer for `show_plan_graph`.
import { basename, relative } from 'node:path';
import type { Group, PlanStatus, TaskStatus, Tier } from '../../../../core/reader/src/index.ts';
import { planOverviewUri, planTaskUri } from './resources.ts';

export interface GraphEdge {
  from: string;
  to: string;
  critical: boolean;
}

export interface GraphPhaseGroup {
  dir: string;
  title: string;
  done: number;
  total: number;
  pct: number;
  abandoned: boolean;
  taskCount: number;
  visibleCount: number;
}

export interface GraphNode {
  id: string;
  title: string;
  file: string;
  group: Group;
  status: string;
  type: string;
  track: string;
  tier: Tier;
  phase: string;
  phaseTitle: string;
  blockedBy: string[];
  waitingOn: string[];
  unblocks: string[];
  pendingUnblocks: number;
  nextStep: string | null;
  started: string | null;
  finished: string | null;
  onCriticalPath: boolean;
  criticalDepth: number;
  layer: number;
  resourceUri: string;
}

export interface PlanGraphPayload {
  [key: string]: unknown;
  kind: 'plan-graph';
  plan: string;
  planName: string;
  planRelativePath: string;
  planResourceUri: string;
  language: string;
  locale: string;
  progress: {
    done: number;
    total: number;
    pct: number;
    inProgress: number;
    draft: number;
  };
  phases: GraphPhaseGroup[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  criticalPath: string[];
  criticalEdges: Array<{ from: string; to: string }>;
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

  const criticalSet = new Set<string>(criticalPath);
  const criticalEdges: Array<{ from: string; to: string }> = [];
  const criticalEdgeKeys = new Set<string>();
  for (let i = 0; i < criticalPath.length - 1; i += 1) {
    const from = criticalPath[i]!;
    const to = criticalPath[i + 1]!;
    criticalEdges.push({ from, to });
    criticalEdgeKeys.add(`${from}\u0000${to}`);
  }

  const unblocksMap = new Map<string, string[]>();
  for (const task of activeTasks) {
    for (const blockerId of task.blocked_by) {
      const list = unblocksMap.get(blockerId);
      if (list) list.push(task.id);
      else unblocksMap.set(blockerId, [task.id]);
    }
  }

  const phaseTitleByDir = new Map<string, string>(status.phases.map((p) => [p.dir, p.title]));
  const filterPhase = resolveFilterPhase(status.phases, options.filterPhase);

  const visibleTasks = activeTasks.filter((task) => {
    const phaseDir = task.file.split('/')[0] ?? '';
    if (filterPhase && phaseDir !== filterPhase) return false;
    if (!includeDone && task.group === 'done') return false;
    return true;
  });

  const visibleIds = new Set(visibleTasks.map((t) => t.id));
  const nodes: GraphNode[] = visibleTasks.map((task) => {
    const phase = task.file.split('/')[0] ?? '';
    const depth = memo.get(task.id) ?? 1;
    return {
      id: task.id,
      title: task.title,
      file: task.file,
      group: task.group,
      status: task.status,
      type: task.type,
      track: task.track,
      tier: task.tier,
      phase,
      phaseTitle: phaseTitleByDir.get(phase) ?? phase,
      blockedBy: [...task.blocked_by],
      waitingOn: [...task.waiting_on],
      unblocks: unblocksMap.get(task.id) ?? [],
      pendingUnblocks: task.unblocks,
      nextStep: task.next_step,
      started: task.started,
      finished: task.finished,
      onCriticalPath: criticalSet.has(task.id),
      criticalDepth: depth,
      layer: Math.max(0, depth - 1),
      resourceUri: planTaskUri(planName, task.id),
    };
  });

  const edges: GraphEdge[] = [];
  for (const task of visibleTasks) {
    for (const blockerId of task.blocked_by) {
      if (!visibleIds.has(blockerId)) continue;
      edges.push({
        from: blockerId,
        to: task.id,
        critical: criticalEdgeKeys.has(`${blockerId}\u0000${task.id}`),
      });
    }
  }

  const totalByPhase = new Map<string, number>();
  const visibleByPhase = new Map<string, number>();
  for (const t of activeTasks) {
    const ph = t.file.split('/')[0] ?? '';
    totalByPhase.set(ph, (totalByPhase.get(ph) ?? 0) + 1);
  }
  for (const n of nodes) {
    visibleByPhase.set(n.phase, (visibleByPhase.get(n.phase) ?? 0) + 1);
  }

  const phases: GraphPhaseGroup[] = status.phases.map((p) => ({
    dir: p.dir,
    title: p.title,
    done: p.done,
    total: p.total,
    pct: p.total > 0 ? Math.round((p.done / p.total) * 100) : 0,
    abandoned: p.abandoned === true,
    taskCount: totalByPhase.get(p.dir) ?? p.total,
    visibleCount: visibleByPhase.get(p.dir) ?? 0,
  }));

  return {
    kind: 'plan-graph',
    plan: planDir,
    planName,
    planRelativePath: normalizeRelPath(workspaceDir, planDir),
    planResourceUri: planOverviewUri(planName),
    language: status.language,
    locale,
    progress: {
      done: status.progress.done,
      total: status.progress.total,
      pct: status.progress.pct,
      inProgress: status.progress.in_progress,
      draft: status.progress.draft,
    },
    phases,
    nodes,
    edges,
    criticalPath,
    criticalEdges,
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
  lines.push(
    `Plan graph for ${payload.planName}: ${payload.progress.done}/${payload.progress.total} done (${payload.progress.pct}%), ${payload.nodes.length} node(s), ${payload.edges.length} edge(s).`,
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
