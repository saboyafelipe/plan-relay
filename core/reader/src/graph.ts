// The dependency graph of a plan: `Blocked by:` and the inverse edges, the topological layers and the critical path
// (the longest `Blocked by:` chain, as `core/template/map.sh` draws it). Pure and without the Node path module, so the panel and
// every host build the same graph; the caller passes the plan name and its path already worked out.
import type { Group, Tier } from './contract';

/** A phase of the graph, with its progress. */
export interface GraphPhaseGroup {
  dir: string;
  title: string;
  done: number;
  total: number;
  pct: number;
}

/** A task of the graph: what a node draws and the edges on both sides. */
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

/** The graph of a plan, ready to draw. */
export interface PlanGraph {
  /** The plan folder, as the caller names it. */
  plan: string;
  planName: string;
  /** The plan folder relative to the workspace, with `/`. */
  planRelativePath: string;
  progress: { done: number; total: number; pct: number };
  phases: GraphPhaseGroup[];
  nodes: GraphNode[];
  /** The IDs of the longest `Blocked by:` chain, from its first task to its last. */
  criticalPath: string[];
  /** The IDs of the tasks in a blocker cycle, which the layers leave out. */
  cycleTasks: string[];
  /** How many `cancelled` or `abandoned` tasks were left out. */
  excludedCount: number;
  filterPhase?: string;
  includeDone: boolean;
  parallel: string[];
}

/**
 * What the graph is built from: the keys of a `status --json` object (contract 1) that it uses. Structural, so the
 * reader's `PlanStatus` and the panel's `StatusInput` are both accepted as they are.
 */
export interface PlanGraphSource {
  progress: { done: number; total: number; pct: number };
  phases: readonly { dir: string; title: string; done: number; total: number }[];
  tasks: readonly {
    id: string;
    title: string;
    file: string;
    group: Group;
    type: string;
    track: string;
    tier: Tier;
    blocked_by: readonly string[];
    next_step: string | null;
  }[];
  parallel: readonly string[];
}

export interface BuildPlanGraphOptions {
  status: PlanGraphSource;
  plan: string;
  planName: string;
  planRelativePath: string;
  /** A phase `dir`, or the start of one; without it, every phase. */
  filterPhase?: string | undefined;
  /** Keep the `done` tasks (default: yes). */
  includeDone?: boolean | undefined;
}

type SourceTask = PlanGraphSource['tasks'][number];

function isExcludedGroup(group: Group): boolean {
  return group === 'cancelled' || group === 'abandoned';
}

function slashes(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * The plan folder relative to the workspace folder, with `/`, worked out on the strings alone (no Node path module). A plan
 * folder outside the workspace, or the workspace itself, comes back as it is, with `/`.
 */
export function planRelativePath(workspaceDir: string, planDir: string): string {
  const workspace = slashes(workspaceDir);
  const plan = slashes(planDir);
  const rel = workspace && plan.startsWith(`${workspace}/`) ? plan.slice(workspace.length + 1) : '';
  return rel || plan;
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

/** The longest `Blocked by:` chain over the active tasks (`map.sh` semantics), and the tasks found in a cycle. */
function longestChain(activeTasks: readonly SourceTask[], byId: ReadonlyMap<string, SourceTask>) {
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
  const seen = new Set<string>();
  let cursor: string | undefined = lastCriticalId || undefined;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    criticalPath.unshift(cursor);
    cursor = parent.get(cursor);
  }
  return { criticalPath, cycleTasks: [...cycleSet] };
}

/**
 * The graph of the plan: the dependency DAG over the tasks that are neither `cancelled` nor `abandoned`, the inverse
 * edges, and the longest `Blocked by:` chain (the critical path, as `core/template/map.sh` computes it). The filters
 * narrow the nodes only: the critical path and the edges are always those of the whole plan.
 */
export function buildPlanGraph(options: BuildPlanGraphOptions): PlanGraph {
  const { status } = options;
  const includeDone = options.includeDone ?? true;

  const activeTasks: SourceTask[] = [];
  const byId = new Map<string, SourceTask>();
  for (const task of status.tasks) {
    if (isExcludedGroup(task.group)) continue;
    activeTasks.push(task);
    if (!byId.has(task.id)) byId.set(task.id, task);
  }
  const excludedCount = status.tasks.length - activeTasks.length;
  const { criticalPath, cycleTasks } = longestChain(activeTasks, byId);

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
    plan: options.plan,
    planName: options.planName,
    planRelativePath: options.planRelativePath,
    progress: { done: status.progress.done, total: status.progress.total, pct: status.progress.pct },
    phases,
    nodes,
    criticalPath,
    cycleTasks,
    excludedCount,
    ...(filterPhase ? { filterPhase } : {}),
    includeDone,
    parallel: [...status.parallel],
  };
}
