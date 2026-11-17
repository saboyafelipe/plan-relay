import { stringsFor } from '@plan-relay/i18n';
import { badgeLabel, ideasView, minutesText, PER_PAGE, type PlanView, type TaskGroup, type TaskView } from '@plan-relay/panel/model';
import { PHASE_VIEW, TASK_VIEW } from '@plan-relay/panel/testing';
import { byKey, byText, byType, fakeElements, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { ACTIVE_MARK, CLOSED_MARK, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import { ALL_PLANS, nowBody } from './now';
import { PaneStates } from './state';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';
const BETA = '/home/dev/project/agent_plans/beta';
const DONE = '/home/dev/project/agent_plans/finished';

function task(id: string, group: TaskGroup, extra: Partial<TaskView> = {}): TaskView {
  return { ...TASK_VIEW, id, title: `Title of ${id}`, file: `phase-1/${id}.md`, group, phase: 'phase-1', ...extra };
}

function plan(id: string, name: string, tasks: TaskView[], extra: Partial<PlanView> = {}): PlanView {
  const phases = [
    { ...PHASE_VIEW, dir: 'phase-1', title: 'Skeleton' },
    { ...PHASE_VIEW, dir: 'phase-2', title: 'Reading' },
  ];
  return { id, name, pct: 0, done: 0, total: tasks.length, phases, tasks, parallel: [], ...extra };
}

const ALPHA_TASKS = [
  task('A1', 'in-progress', { duration: 90, nextStep: 'Wire the reader', pendingUnblocks: 2 }),
  task('A2', 'owner', { pendingUnblocks: 1 }),
  task('A3', 'available', { phase: 'phase-2' }),
  task('A4', 'blocked', { phase: 'phase-2', waitingOn: ['A1', 'A2'] }),
  task('A5', 'done'),
];

function plans(): PlanView[] {
  return [
    plan(DONE, 'finished', [task('D1', 'done')]),
    plan(BETA, 'beta', [task('B1', 'available', { title: 'Other work', phase: 'elsewhere' })]),
    plan(ALPHA, 'alpha', ALPHA_TASKS, { parallel: ['A3'], badge: 'owner' }),
  ];
}

function setUp(list: PlanView[] = plans()) {
  let redraws = 0;
  const panes = new PaneStates({ invalidate: () => (redraws += 1), persist: () => undefined });
  panes.status({ type: 'status', plans: list, updated: '09:05', ideas: ideasView([], []) });
  panes.selectTab('p', 'now');
  redraws = 0;
  const draw = (layout: 'narrow' | 'wide' = 'wide') =>
    nodeOf(nowBody(fakeElements(), panes.of('p'), layout, x, (t) => panes.change('p', t)));
  const type = (tree: UiNode, text: string) => (byKey(tree, 'search')?.props.onInput as (v: string) => void)(text);
  const pick = (tree: UiNode, value: string) => (byKey(tree, 'plan-filter')?.props.onSelect as (v: string) => void)(value);
  return { panes, draw, type, pick, redraws: () => redraws };
}

const sectionKey = (planId: string, group: TaskGroup) => `section:${planId}:${group}`;
const rowKey = (planId: string, id: string) => `task:${planId}:${id}`;
const sub = (tree: UiNode, planId: string, id: string) => textOf(byKey(tree, `sub:${planId}:${id}`) ?? '');
const cards = (tree: UiNode) =>
  byType(tree, 'Box')
    .map((b) => b.props.key)
    .filter((k) => typeof k === 'string' && k.startsWith('card:'));

describe('the cards', () => {
  it('one card per plan with something to do, the owner’s first; a plan with nothing to do has none', () => {
    expect(cards(setUp().draw())).toEqual([`card:${ALPHA}`, `card:${BETA}`]);
  });

  it('the card’s head has the plan name and its badge', () => {
    const head = textOf(byKey(setUp().draw(), `head:${ALPHA}`) ?? '');
    expect(head).toContain('alpha');
    expect(head).toContain(badgeLabel('owner', x));
  });

  it('the head carries the open run beside a badge that does not say it already', () => {
    const list = plans();
    list[2] = plan(ALPHA, 'alpha', ALPHA_TASKS, { badge: 'in-progress', runOpen: true });
    list[1] = plan(BETA, 'beta', [task('B1', 'available')], { badge: 'run-open', runOpen: true });
    const tree = setUp(list).draw();
    expect(textOf(byKey(tree, `head:${ALPHA}`) ?? '')).toContain(x.t('panel.runOpen'));
    expect(textOf(byKey(tree, `head:${BETA}`) ?? '').split(x.t('panel.runOpen')).length).toBe(2);
  });

  it('a plan with neither badge nor run has only its name in the head', () => {
    const tree = setUp([plan(ALPHA, 'alpha', ALPHA_TASKS)]).draw();
    expect(textOf(byKey(tree, `head:${ALPHA}`) ?? '')).toBe('alpha');
  });
});

describe('the sections', () => {
  it('in progress, waiting on you, free and unblock next, with the count, only those with tasks', () => {
    const tree = setUp().draw();
    const label = (planId: string, g: TaskGroup) => byKey(tree, sectionKey(planId, g))?.props.label;
    expect(label(ALPHA, 'in-progress')).toBe(`${OPEN_MARK} ${TASK_GLYPHS['in-progress']} In progress (1)`);
    expect(label(ALPHA, 'owner')).toBe(`${OPEN_MARK} ${TASK_GLYPHS.owner} Waiting on you (1)`);
    expect(label(ALPHA, 'available')).toBe(`${OPEN_MARK} ${TASK_GLYPHS.available} Free (1)`);
    expect(label(ALPHA, 'blocked')).toBe(`${OPEN_MARK} ${TASK_GLYPHS.blocked} Unblock next (1)`);
    expect(byKey(tree, sectionKey(BETA, 'owner'))).toBeUndefined();
    expect(label(BETA, 'available')).toContain('Free (1)');
  });

  it('a task has the glyph of its group, its ID and its title; done tasks are not here', () => {
    const tree = setUp().draw();
    expect(textOf(byKey(tree, rowKey(ALPHA, 'A2')) ?? '')).toContain(`${TASK_GLYPHS.owner} A2 Title of A2`);
    expect(byKey(tree, rowKey(ALPHA, 'A5'))).toBeUndefined();
  });

  it('the section collapses by its Button and opens again; the mark says which', () => {
    const s = setUp();
    press(s.draw(), sectionKey(ALPHA, 'owner'));
    const closed = s.draw();
    expect(byKey(closed, sectionKey(ALPHA, 'owner'))?.props.label).toBe(`${CLOSED_MARK} ${TASK_GLYPHS.owner} Waiting on you (1)`);
    expect(byKey(closed, rowKey(ALPHA, 'A2'))).toBeUndefined();
    expect(byKey(closed, rowKey(ALPHA, 'A1'))).toBeDefined();
    press(closed, sectionKey(ALPHA, 'owner'));
    expect(byKey(s.draw(), rowKey(ALPHA, 'A2'))).toBeDefined();
  });

  it('with a filter in effect every section is open, whatever was closed', () => {
    const s = setUp();
    press(s.draw(), sectionKey(ALPHA, 'owner'));
    s.type(s.draw(), 'A2');
    expect(byKey(s.draw(), rowKey(ALPHA, 'A2'))).toBeDefined();
  });

  it('shows a page of the list and «show more» adds the next', () => {
    const many = Array.from({ length: PER_PAGE + 3 }, (_, i) => task(`F${String(i).padStart(2, '0')}`, 'available'));
    const s = setUp([plan(ALPHA, 'alpha', many)]);
    const shown = (tree: UiNode) => byType(tree, 'Button').filter((t) => /^○ F\d\d/.test(textOf(t))).length;
    const first = s.draw();
    expect(shown(first)).toBe(PER_PAGE);
    expect(byKey(first, `more:${ALPHA}:available`)?.props.label).toBe(x.t('panel.showMore', 3, 3));
    press(first, `more:${ALPHA}:available`);
    const all = s.draw();
    expect(shown(all)).toBe(PER_PAGE + 3);
    expect(byKey(all, `more:${ALPHA}:available`)).toBeUndefined();
  });
});

describe('the subline', () => {
  it('in progress: how many it unblocks, the duration, the next step and the phase', () => {
    expect(sub(setUp().draw(), ALPHA, 'A1')).toBe(
      [x.t('now.unblocks', '2'), minutesText(90, x), 'Wire the reader', 'Skeleton'].join(' · '),
    );
  });

  it('waiting on you: how many it unblocks and the phase', () => {
    expect(sub(setUp().draw(), ALPHA, 'A2')).toBe([x.t('now.unblocks', '1'), 'Skeleton'].join(' · '));
  });

  it('free and in parallel: the phase and that it can run in another session', () => {
    expect(sub(setUp().draw(), ALPHA, 'A3')).toBe(['Reading', x.t('now.parallel')].join(' · '));
  });

  it('waiting: what it waits on, then the phase', () => {
    expect(sub(setUp().draw(), ALPHA, 'A4')).toBe([x.t('panel.waits', 'A1, A2'), 'Reading'].join(' · '));
  });

  it('a phase the plan does not name says its folder; a task with no phase says none', () => {
    expect(sub(setUp().draw(), BETA, 'B1')).toBe('elsewhere');
    const bare = setUp([plan(ALPHA, 'alpha', [task('N1', 'available', { phase: '' })])]).draw();
    expect(byKey(bare, `sub:${ALPHA}:N1`)).toBeUndefined();
  });

  it('an in-progress task without a duration or a next step shows neither', () => {
    const tree = setUp([plan(ALPHA, 'alpha', [task('P1', 'in-progress')])]).draw();
    expect(sub(tree, ALPHA, 'P1')).toBe('Skeleton');
  });

  it('a blocked task with nothing it waits on has no «waits»', () => {
    const tree = setUp([plan(ALPHA, 'alpha', [task('P1', 'blocked')])]).draw();
    expect(sub(tree, ALPHA, 'P1')).toBe('Skeleton');
  });
});

describe('the filter bar', () => {
  it('chips for the groups with tasks, each with its name and count, none chosen', () => {
    const tree = setUp().draw();
    const label = (g: TaskGroup) => byKey(tree, `chip-${g}`)?.props.label;
    expect(label('in-progress')).toBe('in progress (1)');
    expect(label('available')).toBe('free (2)');
    expect(label('owner')).toBe('on you (1)');
    expect(label('blocked')).toBe('waiting (1)');
    expect(byKey(tree, 'chip-in-progress')?.props.variant).toBeUndefined();
  });

  it('a group without tasks has no chip unless chosen', () => {
    const s = setUp([plan(BETA, 'beta', [task('B1', 'available')])]);
    expect(byKey(s.draw(), 'chip-owner')).toBeUndefined();
    s.panes.change('p', (st) => ({ ...st, filters: { ...st.filters, now: { ...st.filters.now, groups: ['owner'] } } }));
    expect(byKey(s.draw(), 'chip-owner')?.props.label).toBe(`${ACTIVE_MARK} on you (0)`);
  });

  it('a chip chosen is marked in text and filters the sections to its group', () => {
    const s = setUp();
    press(s.draw(), 'chip-owner');
    const tree = s.draw();
    expect(byKey(tree, 'chip-owner')?.props.label).toBe(`${ACTIVE_MARK} on you (1)`);
    expect(byKey(tree, 'chip-owner')?.props.variant).toBe('primary');
    expect(byKey(tree, rowKey(ALPHA, 'A2'))).toBeDefined();
    expect(byKey(tree, rowKey(ALPHA, 'A1'))).toBeUndefined();
    expect(byKey(tree, `card:${BETA}`)).toBeUndefined();
  });

  it('the chips count by the search and the plan, not by their own group', () => {
    const s = setUp();
    s.type(s.draw(), 'A3');
    const tree = s.draw();
    expect(byKey(tree, 'chip-available')?.props.label).toBe('free (1)');
    expect(byKey(tree, 'chip-owner')).toBeUndefined();
    s.type(s.draw(), '');
    s.pick(s.draw(), BETA);
    expect(byKey(s.draw(), 'chip-available')?.props.label).toBe('free (1)');
    expect(byKey(s.draw(), 'chip-blocked')).toBeUndefined();
  });

  it('the search is an Input with the placeholder and the text held; each key draws once and keeps the text', () => {
    const s = setUp();
    const field = byKey(s.draw(), 'search');
    expect(field?.type).toBe('Input');
    expect(field?.props.placeholder).toBe(x.t('filter.searchNow'));
    expect(field?.props.value).toBe('');
    s.type(s.draw(), 'o');
    expect(s.redraws()).toBe(1);
    s.type(s.draw(), 'ot');
    expect(s.redraws()).toBe(2);
    expect(byKey(s.draw(), 'search')?.props.value).toBe('ot');
    (byKey(s.draw(), 'search')?.props.onSubmit as (v: string) => void)('ot');
    expect(s.redraws()).toBe(2);
  });

  it('the search narrows the tasks by ID and title, with «n of m», and the sections it empties go', () => {
    const s = setUp();
    s.type(s.draw(), 'A3');
    const tree = s.draw();
    expect(byKey(tree, rowKey(ALPHA, 'A3'))).toBeDefined();
    expect(byKey(tree, rowKey(ALPHA, 'A2'))).toBeUndefined();
    expect(byKey(tree, sectionKey(ALPHA, 'owner'))).toBeUndefined();
    expect(textOf(byKey(tree, 'n-of-m') ?? '')).toBe(x.t('filter.nOfM', 1, 5));
  });

  it('with a filter in effect and nothing found, it says nothing matches', () => {
    const s = setUp();
    s.type(s.draw(), 'zzz');
    const tree = s.draw();
    expect(byText(tree, x.t('filter.noResultNow')).length).toBe(1);
    expect(cards(tree)).toEqual([]);
  });

  it('a search of only spaces is no filter', () => {
    const s = setUp();
    s.type(s.draw(), '   ');
    expect(byKey(s.draw(), 'clear')).toBeUndefined();
    expect(byKey(s.draw(), 'n-of-m')).toBeUndefined();
  });

  it('the plan selector exists with more than one plan: all plans and each by name', () => {
    const select = byKey(setUp().draw(), 'plan-filter');
    expect(select?.type).toBe('Select');
    expect(select?.props.label).toBe(x.t('filter.plan'));
    expect(select?.props.options).toEqual([
      { value: ALL_PLANS, label: x.t('filter.allPlans') },
      { value: DONE, label: 'finished' },
      { value: BETA, label: 'beta' },
      { value: ALPHA, label: 'alpha' },
    ]);
    expect(select?.props.value).toBe(ALL_PLANS);
  });

  it('no plan selector with one plan', () => {
    expect(byKey(setUp([plan(ALPHA, 'alpha', ALPHA_TASKS)]).draw(), 'plan-filter')).toBeUndefined();
  });

  it('picking a plan shows only its card; picking all plans goes back', () => {
    const s = setUp();
    s.pick(s.draw(), BETA);
    const tree = s.draw();
    expect(cards(tree)).toEqual([`card:${BETA}`]);
    expect(byKey(tree, 'plan-filter')?.props.value).toBe(BETA);
    s.pick(tree, ALL_PLANS);
    expect(cards(s.draw())).toEqual([`card:${ALPHA}`, `card:${BETA}`]);
  });

  it('a saved plan that vanished stays selectable', () => {
    const s = setUp();
    const gone = '/home/dev/project/agent_plans/gone';
    s.pick(s.draw(), gone);
    const options = byKey(s.draw(), 'plan-filter')?.props.options as { value: string; label: string }[];
    expect(options.at(-1)).toEqual({ value: gone, label: gone });
    expect(byText(s.draw(), x.t('filter.noResultNow')).length).toBe(1);
  });

  it('«Clear filters» appears with a filter in effect and empties search, chips and plan', () => {
    const s = setUp();
    expect(byKey(s.draw(), 'clear')).toBeUndefined();
    s.type(s.draw(), 'A');
    press(s.draw(), 'chip-owner');
    s.pick(s.draw(), ALPHA);
    const tree = s.draw();
    expect(byKey(tree, 'clear')?.props.label).toBe(x.t('filter.clearLabel'));
    press(tree, 'clear');
    const cleared = s.draw();
    expect(byKey(cleared, 'search')?.props.value).toBe('');
    expect(byKey(cleared, 'plan-filter')?.props.value).toBe(ALL_PLANS);
    expect(byKey(cleared, 'chip-owner')?.props.label).toBe('on you (1)');
    expect(byKey(cleared, 'clear')).toBeUndefined();
  });

  it('wide puts the search and the plan on one row; narrow stacks them', () => {
    const s = setUp();
    expect(byKey(s.draw('wide'), 'search-row')?.props.flexDirection).toBe('row');
    expect(byKey(s.draw('narrow'), 'search-row')?.props.flexDirection).toBe('column');
  });
});

describe('nothing to show', () => {
  it('without a reading, nothing: no bar and no card', () => {
    const tree = setUp([]).draw();
    expect(byKey(tree, 'search')).toBeUndefined();
    expect(byType(tree, 'Button')).toEqual([]);
  });

  it('before the first reading arrives, the same', () => {
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    const tree = nodeOf(nowBody(fakeElements(), panes.of('p'), 'wide', x, () => undefined));
    expect(byType(tree, 'Button')).toEqual([]);
    expect(byKey(tree, 'search')).toBeUndefined();
  });

  it('everything done: says so', () => {
    const tree = setUp([plan(DONE, 'finished', [task('D1', 'done')])]).draw();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('now.allDone'));
  });

  it('only waiting tasks: says nothing is free', () => {
    const tree = setUp([plan(ALPHA, 'alpha', [task('W1', 'blocked', { waitingOn: ['W0'] })])]).draw();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('now.nothingFree'));
    expect(byKey(tree, rowKey(ALPHA, 'W1'))).toBeDefined();
  });

  it('with something to do there is no notice; with a filter in effect neither', () => {
    expect(byKey(setUp().draw(), 'notice')).toBeUndefined();
    const done = setUp([plan(DONE, 'finished', [task('D1', 'done')])]);
    done.type(done.draw(), 'D1');
    expect(byKey(done.draw(), 'notice')).toBeUndefined();
  });
});
