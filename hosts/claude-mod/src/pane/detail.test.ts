import { stringsFor } from '@plan-relay/i18n';
import { ideasView, shortDuration, type PhaseView, type PlanView, type TaskGroup, type TaskView } from '@plan-relay/panel/model';
import { PHASE_VIEW, TASK_VIEW } from '@plan-relay/panel/testing';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { shell } from './shell';
import { TASK_GLYPHS } from './glyphs';
import { PaneStates } from './state';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';
const BETA = '/home/dev/project/agent_plans/beta';

function task(id: string, group: TaskGroup, extra: Partial<TaskView> = {}): TaskView {
  return { ...TASK_VIEW, id, title: `Title of ${id}`, file: `phase-1/${id}.md`, group, phase: 'phase-1', ...extra };
}

function phaseOf(tasks: TaskView[]): PhaseView {
  return { ...PHASE_VIEW, dir: 'phase-1', title: 'Skeleton', tasks, total: tasks.length };
}

function planOf(id: string, tasks: TaskView[]): PlanView {
  return {
    id,
    name: id.slice(id.lastIndexOf('/') + 1),
    pct: 0,
    done: 0,
    total: tasks.length,
    phases: [phaseOf(tasks)],
    tasks,
    parallel: [],
  };
}

const FULL = task('A1', 'in-progress', {
  type: 'code',
  track: 'panel',
  tier: 'senior',
  repos: ['web', 'api'],
  started: '2026-11-17T10:15Z',
  finished: '2026-11-17T12:45Z',
  duration: 150,
  nextStep: 'Wire <b>the</b> reader [x](http://e.com)',
  blockedBy: ['A2', 'A3', 'GHOST'],
  waitingOn: ['A2'],
  unblocks: ['A4'],
});

const ALPHA_TASKS = [
  FULL,
  task('A2', 'blocked'),
  task('A3', 'done'),
  task('A4', 'blocked', { blockedBy: ['A1'], waitingOn: ['A1'] }),
  task('A5', 'cancelled', { replacement: 'A6' }),
  task('A6', 'available'),
  task('A7', 'abandoned', { giveUpRoot: 'A8' }),
  task('A8', 'abandoned', { ownerGiveUp: true }),
  task('A9', 'abandoned'),
  task('B', 'draft', { track: '', started: 'garbage', file: 'phase-1/B.md' }),
];

function setUp(plans: PlanView[] = [planOf(ALPHA, ALPHA_TASKS), planOf(BETA, [task('B1', 'available')])]) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status({ type: 'status', plans, updated: '09:05', ideas: ideasView([], []) });
  const draw = (tab: 'plans' | 'now' = 'plans') => {
    panes.selectTab('p', tab);
    return nodeOf(
      shell(fakeElements(), panes.of('p'), 'wide', x, {
        selectTab: () => undefined,
        refresh: () => undefined,
        act: (t) => panes.change('p', t),
        agent: fakeAgent(),
      }),
    );
  };
  const open = (id: string, plan = ALPHA) => panes.change('p', (s) => ({ ...s, detail: { plan, id } }));
  return { panes, draw, open };
}

const text = (tree: UiNode, key: string) => textOf(byKey(tree, key) ?? '');

describe('the fields', () => {
  it('shows the ID, title, state as text and glyph, next step, fields, with Back focused', () => {
    const s = setUp();
    s.open('A1');
    const tree = s.draw();
    expect(text(tree, 'task-head')).toBe(`${TASK_GLYPHS['in-progress']} A1 · ${x.t('detail.status-in-progress')}`);
    expect(text(tree, 'task-title')).toBe('Title of A1');
    expect(text(tree, 'task-next-step')).toBe('Wire <b>the</b> reader [x](http://e.com)');
    expect(byKey(tree, 'task-next-step')?.type).toBe('Text');
    expect(text(tree, 'label-next-step')).toBe(x.t('detail.nextStep'));
    expect(text(tree, 'field:phase')).toBe(`${x.t('detail.phase')}: Skeleton`);
    expect(text(tree, 'field:type')).toBe(`${x.t('detail.type')}: code`);
    expect(text(tree, 'field:track')).toBe(`${x.t('detail.track')}: panel`);
    expect(text(tree, 'field:tier')).toBe(`${x.t('detail.tier')}: senior`);
    expect(text(tree, 'field:repos')).toBe(`${x.t('detail.repos')}: web, api`);
    expect(text(tree, 'field:started')).toBe(`${x.t('detail.started')}: 2026-11-17 10:15 UTC`);
    expect(text(tree, 'field:finished')).toBe(`${x.t('detail.finished')}: 2026-11-17 12:45 UTC`);
    expect(text(tree, 'field:duration')).toBe(`${x.t('detail.duration')}: ${shortDuration(150, x)}`);
    expect(text(tree, 'field:file')).toBe(`${x.t('detail.file')}: phase-1/A1.md`);
    expect(byKey(tree, 'back:A1')?.props.autoFocus).toBe(true);
    expect(byKey(tree, 'back:A1')?.props.label).toBe(x.t('giveup.back'));
    expect(byType(tree, 'Button').some((b) => String(b.props.key).startsWith('action'))).toBe(false);
  });

  it('without a next step, nothing for it; a dash fields that are empty, unreadable or unset', () => {
    const s = setUp();
    s.open('B');
    const tree = s.draw();
    expect(byKey(tree, 'task-next-step')).toBeUndefined();
    expect(byKey(tree, 'label-next-step')).toBeUndefined();
    const dashed = {
      track: x.t('detail.track'),
      repos: x.t('detail.repos'),
      started: x.t('detail.started'),
      finished: x.t('detail.finished'),
      duration: x.t('detail.duration'),
    };
    for (const [f, name] of Object.entries(dashed)) expect(text(tree, `field:${f}`)).toBe(`${name}: —`);
    expect(text(tree, 'field:phase')).toContain('Skeleton');
  });

  it('a phase that is not in the plan shows its folder name', () => {
    const lone = task('L1', 'available', { phase: 'phase-9' });
    const s = setUp([planOf(ALPHA, [lone])]);
    s.open('L1');
    expect(text(s.draw(), 'field:phase')).toBe(`${x.t('detail.phase')}: phase-9`);
  });

  it('a next step of a dash counts as none', () => {
    const s = setUp([planOf(ALPHA, [task('D1', 'available', { nextStep: '—' })])]);
    s.open('D1');
    expect(byKey(s.draw(), 'task-next-step')).toBeUndefined();
  });
});

describe('the branches', () => {
  it('a cancelled task shows its replacement as a Button that opens it', () => {
    const s = setUp();
    s.open('A5');
    const tree = s.draw();
    expect(text(tree, 'label-link')).toBe(x.t('detail.replacedBy'));
    expect(byKey(tree, 'link:A6')?.type).toBe('Button');
    press(tree, 'link:A6');
    expect(s.panes.of('p').detail).toEqual({ plan: ALPHA, id: 'A6' });
  });

  it('an abandoned task shows the root it fell with; the root shows that the owner gave up', () => {
    const s = setUp();
    s.open('A7');
    const tree = s.draw();
    expect(text(tree, 'label-link')).toBe(x.t('detail.abandonedWith'));
    press(tree, 'link:A8');
    const root = s.draw();
    expect(text(root, 'owner-give-up')).toBe(x.t('panel.ownerGiveUp'));
    expect(byKey(root, 'label-link')).toBeUndefined();
  });

  it('an abandoned task with neither shows no extra line; a cancelled one with no replacement neither', () => {
    const s = setUp([planOf(ALPHA, [task('A9', 'abandoned'), task('A5', 'cancelled')])]);
    s.open('A9');
    expect(byKey(s.draw(), 'label-link')).toBeUndefined();
    expect(byKey(s.draw(), 'owner-give-up')).toBeUndefined();
    s.open('A5');
    expect(byKey(s.draw(), 'label-link')).toBeUndefined();
  });

  it('a replacement that is not in the plan stays as text', () => {
    const s = setUp([planOf(ALPHA, [task('A5', 'cancelled', { replacement: 'NOPE' })])]);
    s.open('A5');
    const tree = s.draw();
    expect(byKey(tree, 'link:NOPE')).toBeUndefined();
    expect(text(tree, 'gone:link:NOPE')).toBe(`NOPE (${x.t('detail.notInPlan')})`);
  });

  it('Depends on says what is missing in text, Unblocks lists its tasks, and an ID out of the plan is plain text', () => {
    const s = setUp();
    s.open('A1');
    const tree = s.draw();
    expect(text(tree, 'label-depends')).toBe(`${x.t('detail.dependsOn', 3)}${x.t('detail.countMissing', 1)}`);
    expect(byKey(tree, 'dep:A2')?.props.label).toBe(`${TASK_GLYPHS.blocked} A2 (${x.t('detail.missing')})`);
    expect(byKey(tree, 'dep:A3')?.props.label).toBe(`${TASK_GLYPHS.done} A3`);
    expect(byKey(tree, 'dep:GHOST')).toBeUndefined();
    expect(text(tree, 'gone:dep:GHOST')).toBe(`GHOST (${x.t('detail.notInPlan')})`);
    expect(text(tree, 'label-unblocks')).toBe(x.t('detail.unblocks', 1));
    expect(byKey(tree, 'unblock:A4')?.props.label).toBe(`${TASK_GLYPHS.blocked} A4`);
  });

  it('with nothing either way, «none» twice and no missing count', () => {
    const s = setUp();
    s.open('A6');
    const tree = s.draw();
    expect(text(tree, 'label-depends')).toBe(x.t('detail.dependsOn', 0));
    expect(text(tree, 'none:dep')).toBe(x.t('detail.none'));
    expect(text(tree, 'none:unblock')).toBe(x.t('detail.none'));
  });
});

describe('navigation', () => {
  it('a dependency opens its detail, with Back returning through the ones seen, then to the row of origin', () => {
    const s = setUp();
    s.open('A1');
    press(s.draw(), 'dep:A3');
    expect(s.panes.of('p').detail).toEqual({ plan: ALPHA, id: 'A3' });
    press(s.draw(), 'back:A3');
    expect(s.panes.of('p').detail).toEqual({ plan: ALPHA, id: 'A1' });
    press(s.draw(), 'unblock:A4');
    press(s.draw(), 'dep:A1');
    press(s.draw(), 'back:A1');
    expect(s.panes.of('p').detail).toEqual({ plan: ALPHA, id: 'A4' });
    press(s.draw(), 'back:A4');
    press(s.draw(), 'back:A1');
    expect(s.panes.of('p').detail).toBeUndefined();
  });

  it('Back from a row of Plans hands the focus to that row once, and the list is back', () => {
    const s = setUp();
    s.panes.change('p', (st) => ({ ...st, expanded: [ALPHA], openPhases: { [ALPHA]: ['phase-1'] } }));
    press(s.draw(), `task:${ALPHA}:A3`);
    expect(byKey(s.draw(), `task:${ALPHA}:A3`)).toBeUndefined();
    press(s.draw(), 'back:A3');
    const list = s.draw();
    expect(byKey(list, `task:${ALPHA}:A3`)?.props.autoFocus).toBe(true);
    expect(byKey(list, `task:${ALPHA}:A2`)?.props.autoFocus).toBeUndefined();
    expect(byKey(s.draw(), `task:${ALPHA}:A3`)?.props.autoFocus).toBeUndefined();
  });

  it('a row of Now opens the detail, and Back hands the focus to it', () => {
    const s = setUp();
    const now = s.draw('now');
    const row = byType(now, 'Button').find((b) => String(b.props.key).startsWith(`title:${ALPHA}:A6`));
    expect(row?.props.label).toContain('A6 Title of A6');
    press(now, `title:${ALPHA}:A6`);
    expect(s.panes.of('p').detail).toEqual({ plan: ALPHA, id: 'A6' });
    const detail = s.draw('now');
    expect(byKey(detail, 'task-head')).toBeDefined();
    press(detail, 'back:A6');
    expect(byKey(s.draw('now'), `title:${ALPHA}:A6`)?.props.autoFocus).toBe(true);
  });

  it('a detail left by another path does not send Back through stale steps', () => {
    const s = setUp();
    s.open('A1');
    press(s.draw(), 'dep:A3');
    s.draw();
    s.open('B1', BETA);
    s.draw();
    s.open('A6');
    press(s.draw(), 'back:A6');
    expect(s.panes.of('p').detail).toBeUndefined();
  });

  it('the dependencies of a task are looked up in its own plan', () => {
    const s = setUp([planOf(ALPHA, [task('X', 'available', { blockedBy: ['B1'] })]), planOf(BETA, [task('B1', 'done')])]);
    s.open('X');
    const tree = s.draw();
    expect(byKey(tree, 'dep:B1')).toBeUndefined();
    expect(text(tree, 'gone:dep:B1')).toContain('B1');
  });

  it('a task that vanished leaves the list, not a detail; Ideas never shows it', () => {
    const s = setUp();
    s.open('GONE');
    expect(byKey(s.draw(), 'task-head')).toBeUndefined();
    expect(byKey(s.draw(), `card:${ALPHA}`)).toBeDefined();
    s.open('GONE', '/nowhere');
    expect(byKey(s.draw(), 'task-head')).toBeUndefined();
    s.open('A1');
    expect(byKey(s.draw('plans'), 'task-head')).toBeDefined();
    s.panes.selectTab('p', 'ideas');
    const ideas = nodeOf(
      shell(fakeElements(), s.panes.of('p'), 'wide', x, {
        selectTab: () => undefined,
        refresh: () => undefined,
        act: () => undefined,
        agent: fakeAgent(),
      }),
    );
    expect(byKey(ideas, 'task-head')).toBeUndefined();
  });
});
