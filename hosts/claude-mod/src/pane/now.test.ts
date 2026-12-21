import { stringsFor } from '@plan-relay/i18n';
import { ideasView, PER_PAGE, shortDuration, type PlanView, type TaskGroup, type TaskView } from '@plan-relay/panel/model';
import { PHASE_VIEW, TASK_VIEW } from '@plan-relay/panel/testing';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { CLOSED_MARK, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import { nowBody } from './now';
import { PaneStates } from './state';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';
const BETA = '/home/dev/project/agent_plans/beta';
const DONE = '/home/dev/project/agent_plans/finished';

function task(id: string, group: TaskGroup, extra: Partial<TaskView> = {}): TaskView {
  return { ...TASK_VIEW, id, title: `Title of ${id}`, file: `phase-1/${id}.md`, group, phase: 'phase-1', ...extra };
}

function plan(id: string, name: string, tasks: TaskView[], extra: Partial<PlanView> = {}): PlanView {
  const phases = [{ ...PHASE_VIEW, dir: 'phase-1', title: 'Skeleton' }];
  return { id, name, pct: 0, done: 0, total: tasks.length, phases, tasks, parallel: [], ...extra };
}

const ALPHA_TASKS = [
  task('A1', 'in-progress', { duration: 72, nextStep: 'Wire the reader' }),
  task('A2', 'owner', { pendingUnblocks: 1 }),
  task('A3', 'available', { pendingUnblocks: 1 }),
  task('A4', 'blocked', { waitingOn: ['A1', 'A2'] }),
  task('A5', 'done'),
  task('A6', 'blocked', { waitingOn: ['A4'] }),
  task('A7', 'available'),
];

function plans(): PlanView[] {
  return [
    plan(DONE, 'finished', [task('D1', 'done')]),
    plan(BETA, 'beta', [task('B1', 'available', { pendingUnblocks: 3 }), task('B2', 'in-progress')]),
    plan(ALPHA, 'alpha', ALPHA_TASKS, { badge: 'owner' }),
  ];
}

function setUp(list: PlanView[] = plans()) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status({ type: 'status', plans: list, updated: '09:05', ideas: ideasView([], []) });
  panes.selectTab('p', 'now');
  const draw = () => nodeOf(nowBody(fakeElements(), panes.of('p'), x, (t) => panes.change('p', t), fakeAgent(), panes.details('p')));
  return { panes, draw };
}

const lineKey = (planId: string, id: string) => `now-line:${planId}:${id}`;
const ids = (tree: UiNode, ofCard: string) =>
  byType(tree, 'Button')
    .map((b) => String(b.props.key))
    .filter((k) => k.startsWith('now-line:'))
    .filter((k) => byKey(byKey(tree, ofCard) ?? tree, k) !== undefined)
    .map((k) => k.split(':').at(-1));
const rightOf = (tree: UiNode, planId: string, id: string) => {
  const row = byKey(tree, `line:${lineKey(planId, id)}`);
  return textOf(row ?? '');
};

describe('the cards', () => {
  it('«In progress» and «Unblock next» are one card each, over every plan', () => {
    const tree = setUp().draw();
    expect(byKey(tree, 'now-card:in-progress')).toBeDefined();
    expect(byKey(tree, 'now-card:blocked')).toBeDefined();
    expect(byKey(tree, 'section:in-progress')?.props.label).toBe(`${OPEN_MARK} ${x.t('now.inProgress')}`);
    expect(byKey(tree, 'section:blocked')?.props.label).toBe(`${OPEN_MARK} ${x.t('now.next')}`);
  });

  it('in progress joins the tasks of both plans; owner and done tasks are not here', () => {
    const tree = setUp().draw();
    expect(ids(tree, 'now-card:in-progress').sort()).toEqual(['A1', 'B2']);
    expect(byKey(tree, lineKey(ALPHA, 'A2'))).toBeUndefined();
    expect(byKey(tree, lineKey(ALPHA, 'A5'))).toBeUndefined();
  });

  it('a running task has its glyph in suggestion, its ID and title, and the age at the right', () => {
    const tree = setUp().draw();
    const row = rightOf(tree, ALPHA, 'A1');
    expect(row).toContain(`${TASK_GLYPHS['in-progress']} A1 Title of A1`);
    expect(row).toContain(`alpha · ${shortDuration(72, x)}`);
    expect(byType(byKey(tree, `line:${lineKey(ALPHA, 'A1')}`) ?? tree, 'Text').some((t) => t.props.color === 'suggestion')).toBe(true);
  });

  it('the next step sits under the line in a caption cut at two lines', () => {
    const tree = setUp().draw();
    const next = byKey(tree, `now-next:${ALPHA}:A1`);
    expect(next?.props.maxLines).toBe(2);
    expect(next?.props.size).toBe('caption');
    expect(textOf(next ?? '')).toBe(`${x.t('detail.nextStep')}: Wire the reader`);
    expect(byKey(tree, `now-next:${BETA}:B2`)).toBeUndefined();
  });

  it('with several plans the right column starts with the plan; with one it does not', () => {
    expect(rightOf(setUp().draw(), BETA, 'B2')).toContain('beta');
    const one = setUp([plan(ALPHA, 'alpha', ALPHA_TASKS)]).draw();
    expect(rightOf(one, ALPHA, 'A1')).toContain(shortDuration(72, x));
    expect(rightOf(one, ALPHA, 'A1')).not.toContain('alpha');
  });

  it('a paused task stays in progress and says at the right what it waits on', () => {
    const tree = setUp([
      plan(ALPHA, 'alpha', [task('P1', 'in-progress', { duration: 72, paused: true, pausedOn: ['P2', 'P3'] }), task('P4', 'in-progress')]),
    ]).draw();
    expect(rightOf(tree, ALPHA, 'P1')).toContain(`${shortDuration(72, x)} · ${x.t('now.paused', 'P2, P3')}`);
    expect(ids(tree, 'now-card:in-progress').sort()).toEqual(['P1', 'P4']);
    expect(rightOf(tree, ALPHA, 'P4')).not.toContain(x.t('now.paused', ''));
  });

  it('a running task with no duration has nothing at the right', () => {
    const tree = setUp([plan(ALPHA, 'alpha', [task('P1', 'in-progress')])]).draw();
    expect(rightOf(tree, ALPHA, 'P1')).toBe(`${TASK_GLYPHS['in-progress']} P1 Title of P1`);
  });
});

describe('unblock next', () => {
  it('the free tasks lead, the ones that unblock most first, then the ones waiting', () => {
    expect(ids(setUp().draw(), 'now-card:blocked')).toEqual(['B1', 'A3', 'A7', 'A6', 'A4']);
  });

  it('a free task says «free» and how many it unblocks, or only «free» with none', () => {
    const tree = setUp().draw();
    expect(rightOf(tree, BETA, 'B1')).toContain(`beta · ${x.t('now.freeTag')} · ${x.t('now.unblocks', '3')}`);
    expect(rightOf(tree, ALPHA, 'A7').endsWith(`alpha · ${x.t('now.freeTag')}`)).toBe(true);
  });

  it('a waiting task says what it waits on; one with nothing named says nothing', () => {
    const tree = setUp().draw();
    expect(rightOf(tree, ALPHA, 'A4')).toContain(`alpha · ${x.t('panel.waits', 'A1, A2')}`);
    const bare = setUp([plan(ALPHA, 'alpha', [task('W1', 'blocked')])]).draw();
    expect(rightOf(bare, ALPHA, 'W1')).toBe(`${TASK_GLYPHS.blocked} W1 Title of W1`);
  });

  it('shows a page of the list and «show more» adds the next', () => {
    const many = Array.from({ length: PER_PAGE + 3 }, (_, i) => task(`F${String(i).padStart(2, '0')}`, 'available'));
    const s = setUp([plan(ALPHA, 'alpha', many)]);
    const first = s.draw();
    expect(ids(first, 'now-card:blocked').length).toBe(PER_PAGE);
    expect(byKey(first, 'more:blocked')?.props.label).toBe(x.t('panel.showMore', 3, 3));
    press(first, 'more:blocked');
    const all = s.draw();
    expect(ids(all, 'now-card:blocked').length).toBe(PER_PAGE + 3);
    expect(byKey(all, 'more:blocked')).toBeUndefined();
  });
});

describe('the sections', () => {
  it('the count at the right of the row is the number of tasks', () => {
    const tree = setUp().draw();
    expect(textOf(byKey(tree, 'line:section:in-progress') ?? '')).toContain('2');
    expect(textOf(byKey(tree, 'line:section:blocked') ?? '')).toContain('5');
  });

  it('a section collapses by its row and opens again; closed, only the row is left', () => {
    const s = setUp();
    press(s.draw(), 'section:in-progress');
    const closed = s.draw();
    expect(byKey(closed, 'section:in-progress')?.props.label).toBe(`${CLOSED_MARK} ${x.t('now.inProgress')}`);
    expect(byKey(closed, lineKey(ALPHA, 'A1'))).toBeUndefined();
    expect(byKey(closed, lineKey(ALPHA, 'A3'))).toBeDefined();
    press(closed, 'section:in-progress');
    expect(byKey(s.draw(), lineKey(ALPHA, 'A1'))).toBeDefined();
  });

  it('a closed section and the pages shown stay as they were when a new reading arrives', () => {
    const s = setUp();
    press(s.draw(), 'section:in-progress');
    s.panes.status({ type: 'status', plans: plans(), updated: '09:06', ideas: ideasView([], []) });
    expect(byKey(s.draw(), 'section:in-progress')?.props.label).toBe(`${CLOSED_MARK} ${x.t('now.inProgress')}`);
    const many = Array.from({ length: PER_PAGE + 3 }, (_, i) => task(`F${String(i).padStart(2, '0')}`, 'available'));
    const t = setUp([plan(ALPHA, 'alpha', many)]);
    press(t.draw(), 'more:blocked');
    t.panes.status({ type: 'status', plans: [plan(ALPHA, 'alpha', many)], updated: '09:06', ideas: ideasView([], []) });
    expect(byKey(t.draw(), 'more:blocked')).toBeUndefined();
  });

  it('pressing a line opens the task’s detail below it, and pressing it again closes it', () => {
    const s = setUp();
    press(s.draw(), lineKey(ALPHA, 'A3'));
    const open = s.draw();
    expect(byKey(open, `detail:${ALPHA}:A3`)).toBeDefined();
    expect(byKey(byKey(open, `now-task:${ALPHA}:A3`) as UiNode, `detail:${ALPHA}:A3`)).toBeDefined();
    expect(s.panes.of('p').detail).toBeUndefined();
    press(open, lineKey(ALPHA, 'A3'));
    expect(byKey(s.draw(), `detail:${ALPHA}:A3`)).toBeUndefined();
  });

  it('a section with no task has no card', () => {
    const tree = setUp([plan(ALPHA, 'alpha', [task('A3', 'available')])]).draw();
    expect(byKey(tree, 'now-card:in-progress')).toBeUndefined();
    expect(byKey(tree, 'now-card:blocked')).toBeDefined();
  });
});

describe('no filters', () => {
  it('Now draws no search field, plan selector, chips or «clear»', () => {
    const tree = setUp().draw();
    expect(byType(tree, 'Input')).toEqual([]);
    expect(byType(tree, 'Select')).toEqual([]);
    expect(byKey(tree, 'clear')).toBeUndefined();
    expect(byKey(tree, 'chip-owner')).toBeUndefined();
  });

  it('a filter saved by an earlier version is ignored: every task shows', () => {
    const s = setUp();
    s.panes.change('p', (st) => ({
      ...st,
      filters: { ...st.filters, now: { q: 'zzz', groups: ['owner'], plan: BETA, track: '', tier: '' } },
    }));
    const tree = s.draw();
    expect(ids(tree, 'now-card:in-progress').sort()).toEqual(['A1', 'B2']);
    expect(ids(tree, 'now-card:blocked').length).toBe(5);
  });
});

describe('nothing to show', () => {
  it('without a reading, nothing', () => {
    const tree = setUp([]).draw();
    expect(byType(tree, 'Button')).toEqual([]);
  });

  it('before the first reading arrives, the same', () => {
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    const tree = nodeOf(nowBody(fakeElements(), panes.of('p'), x, () => undefined, fakeAgent()));
    expect(byType(tree, 'Button')).toEqual([]);
  });

  it('everything done: says so, with no card', () => {
    const tree = setUp([plan(DONE, 'finished', [task('D1', 'done')])]).draw();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('now.allDone'));
    expect(byType(tree, 'Button')).toEqual([]);
  });

  it('a plan whose state still says active with every task done: says so too', () => {
    const tree = setUp([plan(DONE, 'finished', [task('D1', 'done')], { state: 'active' })]).draw();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('now.allDone'));
  });

  it('a done plan is left out: with one active plan left, the lines do not start with its name', () => {
    const tree = setUp([
      plan(DONE, 'finished', [task('D1', 'done')]),
      plan(BETA, 'beta', [task('B2', 'in-progress', { duration: 5 })]),
    ]).draw();
    expect(rightOf(tree, BETA, 'B2')).not.toContain('beta');
  });

  it('only waiting tasks: says nothing is free and still lists them', () => {
    const tree = setUp([plan(ALPHA, 'alpha', [task('W1', 'blocked', { waitingOn: ['W0'] })])]).draw();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('now.nothingFree'));
    expect(byKey(tree, lineKey(ALPHA, 'W1'))).toBeDefined();
  });

  it('with something to do there is no notice', () => {
    expect(byKey(setUp().draw(), 'notice')).toBeUndefined();
  });
});
