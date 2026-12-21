import { graphLayout, graphModel, NODE_H, NODE_W, truncateLabel } from './graph-layout';

const node = (id: string, file: string, blockedBy: string[] = []) => ({ id, file, blockedBy, title: `Title ${id}` });
const PHASES = [
  { dir: 'phase-1', title: 'Phase 1', done: 1, total: 2 },
  { dir: 'phase-2', title: 'Phase 2', done: 0, total: 1 },
];

describe('graphModel', () => {
  it('derives the phase, its title and the critical flag, and the critical edges of consecutive path tasks', () => {
    const m = graphModel(
      [node('A', 'phase-1/A.md'), node('B', 'phase-1/B.md', ['A']), node('C', 'phase-2/C.md', ['A', 'B', 'Z'])],
      PHASES,
      ['A', 'B', 'C'],
    );
    expect(m.nodes.map((n) => [n.id, n.phase, n.phaseTitle, n.onCriticalPath])).toEqual([
      ['A', 'phase-1', 'Phase 1', true],
      ['B', 'phase-1', 'Phase 1', true],
      ['C', 'phase-2', 'Phase 2', true],
    ]);
    // Z is not visible: no edge; A -> C skips a step of the path: not critical.
    expect(m.edges).toEqual([
      { from: 'A', to: 'B', critical: true },
      { from: 'A', to: 'C', critical: false },
      { from: 'B', to: 'C', critical: true },
    ]);
  });

  it('keeps the folder as the title of a phase the plan does not list', () => {
    expect(graphModel([node('X', 'loose/X.md')], PHASES, []).nodes[0]).toMatchObject({
      phase: 'loose',
      phaseTitle: 'loose',
      onCriticalPath: false,
    });
  });
});

describe('graphLayout', () => {
  it('gives an empty graph a small canvas', () => {
    expect(graphLayout([], [], PHASES)).toEqual({ width: 320, height: 96, phaseBands: [], nodes: [], edges: [] });
  });

  it('places a phase per band, left to right, and a blocker in the column before its task', () => {
    const m = graphModel([node('A', 'phase-1/A.md'), node('B', 'phase-1/B.md', ['A']), node('C', 'phase-2/C.md', ['B'])], PHASES, [
      'A',
      'B',
      'C',
    ]);
    const l = graphLayout(m.nodes, m.edges, PHASES);
    expect(l.phaseBands.map((b) => [b.dir, b.x])).toEqual([
      ['phase-1', 12],
      ['phase-2', 12 + 2 * NODE_W + 38 + 38 + 16],
    ]);
    expect(l.nodes.map((n) => [n.node.id, n.col, n.row])).toEqual([
      ['A', 0, 0],
      ['B', 1, 0],
      ['C', 2, 0],
    ]);
    expect(l.nodes[0]).toMatchObject({ x: 12, y: 36, width: NODE_W, height: NODE_H });
    expect(l.edges[0]?.path).toBe(
      `M ${12 + NODE_W} ${36 + NODE_H / 2} C ${12 + NODE_W + 24} 60, ${12 + NODE_W + 38 - 24} 60, ${12 + NODE_W + 38} 60`,
    );
  });

  it('survives a blocker cycle inside a phase', () => {
    const m = graphModel([node('A', 'phase-1/A.md', ['B']), node('B', 'phase-1/B.md', ['A'])], PHASES, []);
    expect(graphLayout(m.nodes, m.edges, PHASES).nodes).toHaveLength(2);
  });
});

describe('truncateLabel', () => {
  it('cuts a long label with an ellipsis and keeps a short one', () => {
    expect(truncateLabel('short', 10)).toBe('short');
    expect(truncateLabel('a long title here', 8)).toBe('a long…');
  });
});
