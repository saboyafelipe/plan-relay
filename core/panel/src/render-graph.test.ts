// @vitest-environment happy-dom
import axe from 'axe-core';
import { stringsFor } from '@plan-relay/i18n';
import { graphSection } from './render-graph';
import type { GraphView } from './view';

const x = stringsFor('en');

const node = (id: string, file: string, blockedBy: string[], unblocks: string[], extra: Partial<GraphView['nodes'][number]> = {}) => ({
  id,
  title: `Title ${id}`,
  file,
  group: 'available' as const,
  type: 'code',
  track: 'panel',
  tier: 'mid' as const,
  blockedBy,
  unblocks,
  nextStep: null,
  ...extra,
});

const GRAPH: GraphView = {
  plan: '/ws/agent_plans/demo',
  planName: 'demo',
  planRelativePath: 'agent_plans/demo',
  progress: { done: 1, total: 4, pct: 25 },
  phases: [
    { dir: 'phase-1', title: 'Phase 1 - Core', done: 1, total: 3, pct: 33 },
    { dir: 'phase-2', title: 'Phase 2 - UI', done: 0, total: 1, pct: 0 },
  ],
  nodes: [
    node('F1-01', 'phase-1/F1-01.md', [], ['F1-02', 'F1-03'], { group: 'done' }),
    node('F1-02', 'phase-1/F1-02.md', ['F1-01'], ['F2-01'], { title: 'Wire <b>&</b> "quote"' }),
    node('F1-03', 'phase-1/F1-03.md', ['F1-01'], []),
    node('F2-01', 'phase-2/F2-01.md', ['F1-02'], [], { group: 'blocked' }),
  ],
  criticalPath: ['F1-01', 'F1-02', 'F2-01'],
  cycleTasks: [],
  excludedCount: 0,
  includeDone: true,
  parallel: ['F1-03'],
};

/** The section parsed, to read what it draws as a page would. */
function parse(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('graphSection', () => {
  it('draws a box per node, colored by its group, and the edges between them', () => {
    const root = parse(graphSection(GRAPH, x));
    const boxes = [...root.querySelectorAll('g.graph-node')];
    expect(boxes.map((g) => g.getAttribute('data-task'))).toEqual(['F1-01', 'F1-02', 'F1-03', 'F2-01']);
    expect(boxes[0]?.classList.contains('status-done')).toBe(true);
    expect(boxes[3]?.classList.contains('status-blocked')).toBe(true);
    expect(root.querySelectorAll('path.graph-edge')).toHaveLength(3);
    expect(root.querySelector('svg')?.getAttribute('role')).toBe('img');
    expect(root.querySelector('svg')?.getAttribute('aria-label')).toBe('demo — Dependencies');
    expect([...root.querySelectorAll('.graph-band-title')].map((t) => t.textContent)).toEqual([
      'Phase 1 - Core (1/3)',
      'Phase 2 - UI (0/1)',
    ]);
  });

  it('marks the critical path: its nodes, the edges between consecutive tasks, and a star beside the ID', () => {
    const root = parse(graphSection(GRAPH, x));
    const critical = [...root.querySelectorAll('g.graph-node.critical')].map((g) => g.getAttribute('data-task'));
    expect(critical).toEqual(['F1-01', 'F1-02', 'F2-01']);
    expect(root.querySelectorAll('path.graph-edge.critical')).toHaveLength(2);
    expect(root.querySelector('g[data-task="F1-02"] .graph-node-id')?.textContent).toBe('F1-02 ★');
    expect(root.querySelector('g[data-task="F1-03"] .graph-node-id')?.textContent).toBe('F1-03');
    expect(root.querySelector('.graph-critical')?.textContent).toBe('Critical path: F1-01 → F1-02 → F2-01');
  });

  it('gives the screen reader a text alternative: the critical path in order, then what blocks and unblocks each task', () => {
    const root = parse(graphSection(GRAPH, x));
    expect([...root.querySelectorAll('ol.graph-path li')].map((li) => li.textContent)).toEqual([
      'F1-01 — Title F1-01',
      'F1-02 — Wire <b>&</b> "quote"',
      'F2-01 — Title F2-01',
    ]);
    expect([...root.querySelectorAll('ul.graph-list li')].map((li) => li.textContent)).toEqual([
      'F1-01: blocked by none; unblocks F1-02, F1-03',
      'F1-02: blocked by F1-01; unblocks F2-01',
      'F1-03: blocked by F1-01; unblocks none',
      'F2-01: blocked by F1-02; unblocks none',
    ]);
  });

  it('escapes the text from the plans', () => {
    const html = graphSection(GRAPH, x);
    expect(html).not.toContain('<b>');
    expect(html).toContain('Wire &lt;b&gt;&amp;&lt;/b&gt; &quot;quote&quot;');
  });

  it('marks the focused task', () => {
    const root = parse(graphSection(GRAPH, x, 'F1-03'));
    expect([...root.querySelectorAll('g.graph-node.focused')].map((g) => g.getAttribute('data-task'))).toEqual(['F1-03']);
  });

  it('says there is no critical path and draws nothing for a graph without nodes, and names a cycle', () => {
    const empty = parse(graphSection({ ...GRAPH, nodes: [], criticalPath: [], cycleTasks: ['F1-01'] }, stringsFor('pt-BR')));
    expect(empty.querySelector('svg')).toBeNull();
    expect(empty.querySelector('.graph-critical')?.textContent).toBe('Caminho crítico: nenhuma');
    expect(empty.querySelector('.graph-cycle')?.textContent).toBe('Ciclo de bloqueio: F1-01');
    expect(empty.querySelector('.graph-list')).toBeNull();
  });

  it('breaks no WCAG A/AA rule of axe-core, inside a page', async () => {
    document.documentElement.lang = 'en';
    document.title = 'Plan Relay';
    document.body.innerHTML = `<main>${graphSection(GRAPH, x, 'F1-02')}</main>`;
    const result = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
  });
});
