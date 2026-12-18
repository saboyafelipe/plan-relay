import { stringsFor } from '@plan-relay/i18n';
import { PER_PAGE, type GraphView, type PanelState, type PlanView } from '@plan-relay/panel/model';
import { TASK_VIEW } from '@plan-relay/panel/testing';
import { byKey, fakeElements, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { CLOSED_MARK, OPEN_MARK } from './glyphs';
import { graphKey, graphRows } from './graph';
import { PaneStates } from './state';

const x = stringsFor('en');
const PLAN = '/home/dev/project/agent_plans/alpha';
const plan: PlanView = {
  id: PLAN,
  name: 'alpha',
  pct: 0,
  done: 0,
  total: 1,
  phases: [],
  tasks: [{ ...TASK_VIEW, id: 'F0-01' }],
  parallel: [],
};

type Node = GraphView['nodes'][number];
const node = (id: string, blockedBy: string[], unblocks: string[]): Node => ({
  id,
  title: `Title of ${id}`,
  file: `phase-0/${id}.md`,
  group: 'available',
  type: 'code',
  track: 'base',
  tier: 'junior',
  blockedBy,
  unblocks,
  nextStep: null,
});

function graph(over: Partial<GraphView> = {}): GraphView {
  return {
    plan: PLAN,
    planName: 'alpha',
    planRelativePath: PLAN,
    progress: { done: 0, total: 3, pct: 0 },
    phases: [],
    nodes: [node('F0-01', [], ['F0-02']), node('F0-02', ['F0-01'], ['F0-03']), node('F0-03', ['F0-02'], []), node('F0-04', [], [])],
    criticalPath: ['F0-01', 'F0-02', 'F0-03'],
    cycleTasks: [],
    excludedCount: 0,
    includeDone: false,
    parallel: [],
    ...over,
  };
}

function setUp(g: GraphView = graph(), p: PlanView = plan) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  const built: PlanView[] = [];
  const build = (v: PlanView) => {
    built.push(v);
    return g;
  };
  const draw = () => {
    const s: PanelState = panes.of('p');
    return nodeOf({
      type: 'Box',
      props: {},
      children: graphRows({ el: fakeElements(), x, s, act: (t) => panes.change('p', t) }, p, build),
    });
  };
  return { draw, built, panes };
}

const toggle = `graph-toggle:${PLAN}`;
const text = (tree: UiNode, key: string) => textOf(byKey(tree, key) ?? '');

describe('the Dependencies section', () => {
  it('a plan with no task has none', () => {
    expect(setUp(graph(), { ...plan, tasks: [] }).draw().children).toEqual([]);
  });

  it('closed, one section row, and the graph is not built', () => {
    const s = setUp();
    const tree = s.draw();
    expect(byKey(tree, toggle)?.props.label).toBe(`${CLOSED_MARK} ${x.t('graph.title')}`);
    expect(byKey(tree, `graph-body:${PLAN}`)).toBeUndefined();
    expect(s.built).toEqual([]);
  });

  it('pressed, it opens under the plan graph key: the critical path, then a line per task with an edge', () => {
    const s = setUp();
    press(s.draw(), toggle);
    expect(s.panes.of('p').openPhases[graphKey(PLAN)]).toEqual(['graph']);
    const tree = s.draw();
    expect(byKey(tree, toggle)?.props.label).toBe(`${OPEN_MARK} ${x.t('graph.title')}`);
    expect(s.built).toEqual([plan]);
    expect(text(tree, `graph-critical:${PLAN}`)).toBe(x.t('graph.criticalPath', 'F0-01 → F0-02 → F0-03'));
    expect(text(tree, `graph-node:F0-01:${PLAN}`)).toBe(x.t('graph.textAlternative', 'F0-01', x.t('graph.none'), 'F0-02'));
    expect(text(tree, `graph-node:F0-02:${PLAN}`)).toBe(x.t('graph.textAlternative', 'F0-02', 'F0-01', 'F0-03'));
    expect(text(tree, `graph-node:F0-03:${PLAN}`)).toBe(x.t('graph.textAlternative', 'F0-03', 'F0-02', x.t('graph.none')));
    // A task with no edge says nothing the critical path does not.
    expect(byKey(tree, `graph-node:F0-04:${PLAN}`)).toBeUndefined();
    expect(byKey(tree, `graph-cycle:${PLAN}`)).toBeUndefined();
  });

  it('a blocker cycle shows in the error color; no critical path, no line', () => {
    const s = setUp(graph({ criticalPath: [], cycleTasks: ['F0-02', 'F0-03'] }));
    press(s.draw(), toggle);
    const tree = s.draw();
    expect(byKey(tree, `graph-critical:${PLAN}`)).toBeUndefined();
    expect(byKey(tree, `graph-cycle:${PLAN}`)?.props.color).toBe('error');
    expect(text(tree, `graph-cycle:${PLAN}`)).toBe(x.t('graph.cycle', 'F0-02, F0-03'));
  });

  it('the task lines come a page at a time, with «show more» for the rest', () => {
    const many = Array.from({ length: PER_PAGE + 3 }, (_, i) => node(`T${i}`, ['F0-01'], []));
    const s = setUp(graph({ nodes: many }));
    press(s.draw(), toggle);
    const more = `more:${PLAN}:@graph`;
    expect(byKey(s.draw(), more)?.props.label).toBe(x.t('panel.showMore', 3, 3));
    expect(byKey(s.draw(), `graph-node:T${PER_PAGE}:${PLAN}`)).toBeUndefined();
    press(s.draw(), more);
    const tree = s.draw();
    expect(byKey(tree, `graph-node:T${PER_PAGE + 2}:${PLAN}`)).toBeDefined();
    expect(byKey(tree, more)).toBeUndefined();
  });
});
