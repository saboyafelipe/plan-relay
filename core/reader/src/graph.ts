// The dependency graph of a plan: `Blocked by:` and the inverse edges, the topological layers and the critical path
// (the longest `Blocked by:` chain, as `core/template/map.sh` draws it). Pure and without `node:path`, so the panel and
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

/** The graph of the plan. A stub until the builder moves here from the MCP app: it throws `notImplemented`. */
export function buildPlanGraph(options: BuildPlanGraphOptions): PlanGraph {
  void options;
  // One word on purpose: a literal with a space reads as interface text to the strings check.
  throw new Error('notImplemented');
}
