// What a drawing of the plan graph needs beyond the graph itself: each node's phase and phase title, the critical flag,
// the edges between visible nodes, and the left-to-right layout grouped by phase. Pure and without imports, so the panel
// and the MCP app graph screen (which bundles it from source) draw the same picture.

/** A node as the graph builder gives it: only the fields the drawing reads. */
export interface GraphModelInput {
  id: string;
  file: string;
  blockedBy: readonly string[];
}

/** The node plus what the drawing derives: the phase folder (first segment of `file`), its title and the critical flag. */
export type GraphModelNode<N extends GraphModelInput> = N & { phase: string; phaseTitle: string; onCriticalPath: boolean };

/** An edge between two visible nodes; critical when it joins two consecutive tasks of the critical path. */
export interface GraphModelEdge {
  from: string;
  to: string;
  critical: boolean;
}

/**
 * Each node's phase and phase title, whether it is on the critical path, and the edges between visible nodes, critical
 * when they join two consecutive tasks of the path.
 */
export function graphModel<N extends GraphModelInput>(
  nodes: readonly N[],
  phases: readonly { dir: string; title: string }[],
  criticalPath: readonly string[],
): { nodes: GraphModelNode<N>[]; edges: GraphModelEdge[] } {
  const phaseTitles = new Map(phases.map((p) => [p.dir, p.title]));
  const critical = new Set(criticalPath);
  const criticalSteps = new Set(criticalPath.slice(1).map((id, i) => `${criticalPath[i]}\u0000${id}`));
  const visible = new Set(nodes.map((n) => n.id));

  const out: GraphModelNode<N>[] = [];
  const edges: GraphModelEdge[] = [];
  for (const node of nodes) {
    const phase = node.file.split('/')[0] ?? '';
    out.push({ ...node, phase, phaseTitle: phaseTitles.get(phase) ?? phase, onCriticalPath: critical.has(node.id) });
    for (const blocker of node.blockedBy) {
      if (visible.has(blocker)) edges.push({ from: blocker, to: node.id, critical: criticalSteps.has(`${blocker}\u0000${node.id}`) });
    }
  }
  return { nodes: out, edges };
}

/** A node the layout places: the phase it sits in and its blockers. */
export interface LayoutNodeInput {
  id: string;
  phase: string;
  phaseTitle: string;
  blockedBy: readonly string[];
}

export interface LayoutPhaseInput {
  dir: string;
  title: string;
  done: number;
  total: number;
}

export interface GraphLayoutPhaseBand {
  dir: string;
  title: string;
  done: number;
  total: number;
  x: number;
  width: number;
}

/** A placed node, with `node` (the input one), its column and row, and its box. */
export type GraphLayoutNode<N> = Record<'node', N> & {
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export interface GraphLayoutEdge<E> {
  edge: E;
  path: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface GraphLayout<N, E> {
  width: number;
  height: number;
  phaseBands: GraphLayoutPhaseBand[];
  nodes: GraphLayoutNode<N>[];
  edges: GraphLayoutEdge<E>[];
}

export const NODE_W = 164;
export const NODE_H = 48;
const COL_GAP = 38;
const ROW_GAP = 10;
const PHASE_GAP = 16;
const SIDE_PAD = 12;
const TOP_PAD = 36;
const BOTTOM_PAD = 12;

/** An SVG cubic Bézier path, `M x y C x1 y1, x2 y2, x y` (built from pieces: the strings check reads letters apart). */
function curve(start: Point, c1: Point, c2: Point, end: Point): string {
  const pt = (p: Point): string => `${p[0]} ${p[1]}`;
  return ['M', pt(start), 'C', `${pt(c1)},`, `${pt(c2)},`, pt(end)].join(' ');
}

type Point = readonly [number, number];

function edgePath(
  fromNode: GraphLayoutNode<unknown>,
  toNode: GraphLayoutNode<unknown>,
): { path: string; fromX: number; fromY: number; toX: number; toY: number } {
  const fromX = fromNode.x + fromNode.width;
  const fromY = fromNode.y + fromNode.height / 2;
  const toX = toNode.x;
  const toY = toNode.y + toNode.height / 2;

  if (toX > fromX + 8) {
    const dx = Math.max(24, (toX - fromX) * 0.48);
    const path = curve([fromX, fromY], [fromX + dx, fromY], [toX - dx, toY], [toX, toY]);
    return { path, fromX, fromY, toX, toY };
  }

  // Fallback arc for intra-column or backward cross-phase edges.
  const startX = fromNode.x + fromNode.width / 2;
  const startY = fromNode.y;
  const endX = toNode.x + toNode.width / 2;
  const endY = toNode.y;
  const lift = Math.min(startY, endY) - 22;
  const path = curve([startX, startY], [startX, lift], [endX, lift], [endX, endY]);
  return { path, fromX: startX, fromY: startY, toX: endX, toY: endY };
}

/**
 * Left-to-right, phase-grouped topological coordinates for an SVG drawing of the graph. Keeps columns readable at 1:1
 * scale and routes edges with cubic Bézier curves.
 */
export function graphLayout<N extends LayoutNodeInput, E extends { from: string; to: string }>(
  nodes: readonly N[],
  edges: readonly E[],
  phases: readonly LayoutPhaseInput[],
): GraphLayout<N, E> {
  if (nodes.length === 0) {
    return { width: 320, height: 96, phaseBands: [], nodes: [], edges: [] };
  }

  const nodeById = new Map<string, N>(nodes.map((n) => [n.id, n]));
  const phaseOrder: LayoutPhaseInput[] = [];
  const seenPhase = new Set<string>();
  for (const p of phases) {
    if (nodes.some((n) => n.phase === p.dir)) {
      phaseOrder.push(p);
      seenPhase.add(p.dir);
    }
  }
  for (const n of nodes) {
    if (!seenPhase.has(n.phase)) {
      seenPhase.add(n.phase);
      phaseOrder.push({ dir: n.phase, title: n.phaseTitle || n.phase, done: 0, total: 0 });
    }
  }

  const layoutNodes: GraphLayoutNode<N>[] = [];
  const phaseBands: GraphLayoutPhaseBand[] = [];
  let cursorX = SIDE_PAD;
  let globalColOffset = 0;
  let maxRows = 1;

  for (const [phaseIdx, phase] of phaseOrder.entries()) {
    const phaseNodes = nodes.filter((n) => n.phase === phase.dir);
    const phaseIdSet = new Set(phaseNodes.map((n) => n.id));
    const subColMemo = new Map<string, number>();
    const visiting = new Set<string>();

    const subColOf = (id: string): number => {
      const cached = subColMemo.get(id);
      if (cached !== undefined) return cached;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const item = nodeById.get(id);
      let best = 0;
      if (item) {
        for (const blockerId of item.blockedBy) {
          if (!phaseIdSet.has(blockerId)) continue;
          best = Math.max(best, subColOf(blockerId) + 1);
        }
      }
      visiting.delete(id);
      subColMemo.set(id, best);
      return best;
    };

    const bySubCol = new Map<number, N[]>();
    let maxSubCol = 0;
    for (const item of phaseNodes) {
      const sc = subColOf(item.id);
      if (sc > maxSubCol) maxSubCol = sc;
      const bucket = bySubCol.get(sc);
      if (bucket) bucket.push(item);
      else bySubCol.set(sc, [item]);
    }

    const colCount = maxSubCol + 1;
    const bandWidth = colCount * NODE_W + (colCount - 1) * COL_GAP;
    if (phaseIdx > 0) cursorX += PHASE_GAP;

    phaseBands.push({ dir: phase.dir, title: phase.title, done: phase.done, total: phase.total, x: cursorX, width: bandWidth });

    for (let sc = 0; sc < colCount; sc += 1) {
      const colNodes = bySubCol.get(sc) ?? [];
      if (colNodes.length > maxRows) maxRows = colNodes.length;
      const colX = cursorX + sc * (NODE_W + COL_GAP);
      for (let row = 0; row < colNodes.length; row += 1) {
        const node = colNodes[row]!;
        layoutNodes.push({
          node,
          col: globalColOffset + sc,
          row,
          x: colX,
          y: TOP_PAD + row * (NODE_H + ROW_GAP),
          width: NODE_W,
          height: NODE_H,
        });
      }
    }

    cursorX += bandWidth + COL_GAP;
    globalColOffset += colCount;
  }

  const width = Math.max(320, cursorX - COL_GAP + SIDE_PAD);
  const height = TOP_PAD + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP + BOTTOM_PAD;

  const layoutById = new Map(layoutNodes.map((ln) => [ln.node.id, ln]));
  const layoutEdges: GraphLayoutEdge<E>[] = [];
  for (const edge of edges) {
    const fromNode = layoutById.get(edge.from);
    const toNode = layoutById.get(edge.to);
    if (!fromNode || !toNode) continue;
    layoutEdges.push({ edge, ...edgePath(fromNode, toNode) });
  }

  return { width, height, phaseBands, nodes: layoutNodes, edges: layoutEdges };
}

/** The text cut to `maxChars`, with an ellipsis when it was longer. */
export function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}\u2026`;
}
