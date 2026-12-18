import { stringsFor } from '@plan-relay/i18n';
import { ideasView, type PhaseView, type PlanView, type TaskGroup, type TaskView } from '@plan-relay/panel/model';
import { PHASE_VIEW, TASK_VIEW } from '@plan-relay/panel/testing';
import { memoryFs, type MemoryFs } from '../testing/fs';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, nodeOf, press, textOf, walk, type UiNode } from '../testing/ui';
import { LINE_KEY_PREFIX, LIT_BACKGROUND } from './pieces';
import { shell } from './shell';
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
  duration: 150,
  nextStep: 'Wire <b>the</b> reader [x](http://e.com)',
  blockedBy: ['A2'],
  unblocks: ['A4'],
  pendingUnblocks: 1,
});

const ALPHA_TASKS = [
  FULL,
  task('A2', 'available'),
  task('A3', 'done'),
  task('A5', 'cancelled', { replacement: 'A6' }),
  task('A6', 'available', { nextStep: '—' }),
  task('A7', 'abandoned', { giveUpRoot: 'A8' }),
  task('A8', 'abandoned', { ownerGiveUp: true }),
  task('A9', 'abandoned'),
];

/** Two plans, open in Plans with their phase open; beta has an A1 of its own. */
function setUp(
  plans: PlanView[] = [planOf(ALPHA, ALPHA_TASKS), planOf(BETA, [task('A1', 'available'), task('B1', 'available')])],
  fs: MemoryFs = memoryFs({}),
) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status({ type: 'status', plans, updated: '09:05', ideas: ideasView([], []) });
  const ids = plans.map((p) => p.id);
  panes.change('p', (st) => ({ ...st, expanded: ids, openPhases: Object.fromEntries(ids.map((id) => [id, ['phase-1']])) }));
  const draw = (tab: 'plans' | 'now' | 'ideas' = 'plans') => {
    if (panes.of('p').tab !== tab) panes.selectTab('p', tab);
    return nodeOf(
      shell(fakeElements(), panes.of('p'), x, {
        selectTab: () => undefined,
        refresh: () => undefined,
        act: (t) => panes.change('p', t),
        agent: fakeAgent({ fs }),
        details: panes.details('p'),
      }),
    );
  };
  const reread = (next: PlanView[]) => panes.status({ type: 'status', plans: next, updated: '09:06', ideas: ideasView([], []) });
  return { panes, draw, reread };
}

const row = (id: string, plan = ALPHA) => `task:${plan}:${id}`;
const detail = (id: string, plan = ALPHA) => `detail:${plan}:${id}`;
const text = (tree: UiNode, key: string) => textOf(byKey(tree, key) ?? '');

/** The keys of the direct children of the Box keyed `key`. */
const childKeys = (tree: UiNode, key: string) =>
  (byKey(tree, key)?.children ?? []).map((c) => (typeof c === 'string' ? c : c.props.key)).filter((k) => k !== undefined);

describe('the detail of a task with Owns, Role or a pause', () => {
  it('the summary carries Owns, Role and the pause, only when the task has them', () => {
    const paused = task('P1', 'in-progress', { paused: true, pausedOn: ['P2'], owns: ['core/**', 'docs/a.md'], role: 'fix' });
    const s = setUp([planOf(ALPHA, [paused, task('P3', 'in-progress')])]);
    press(s.draw(), row('P1'));
    press(s.draw(), row('P3'));
    const tree = s.draw();
    const summary = text(tree, `detail-summary:${ALPHA}:P1`);
    expect(summary).toContain(`${x.t('detail.owns')} core/**, docs/a.md`);
    expect(summary).toContain(`${x.t('detail.role')} fix`);
    expect(summary).toContain(x.t('now.paused', 'P2'));
    const plain = text(tree, `detail-summary:${ALPHA}:P3`);
    expect(plain).not.toContain(x.t('detail.owns'));
    expect(plain).not.toContain(x.t('detail.role'));
    expect(plain).not.toContain(x.t('now.paused', ''));
  });
});

describe('the detail below its line', () => {
  it('a press opens the detail right below the line, inside the same phase, and a second press closes it', () => {
    const s = setUp();
    expect(byKey(s.draw(), detail('A3'))).toBeUndefined();
    press(s.draw(), row('A3'));
    const open = s.draw();
    const phase = childKeys(open, `sec:phase:${ALPHA}:phase-1`);
    expect(phase.indexOf(detail('A3'))).toBe(phase.indexOf(`${LINE_KEY_PREFIX}${row('A3')}`) + 1);
    expect(byKey(open, detail('A3'))?.props.backgroundColor).toBe(LIT_BACKGROUND);
    press(open, row('A3'));
    expect(byKey(s.draw(), detail('A3'))).toBeUndefined();
  });

  it('two open: opening a second line does not close the first, and each closes on its own', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    press(s.draw(), row('A3'));
    const both = s.draw();
    expect(byKey(both, detail('A1'))).toBeDefined();
    expect(byKey(both, detail('A3'))).toBeDefined();
    press(both, row('A1'));
    const one = s.draw();
    expect(byKey(one, detail('A1'))).toBeUndefined();
    expect(byKey(one, detail('A3'))).toBeDefined();
  });

  it('the same ID open in two plans: every key stays unique, the action buttons included', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    press(s.draw(), row('A1', BETA));
    const tree = s.draw();
    expect(byKey(tree, `run:${ALPHA}:A1`)).toBeDefined();
    expect(byKey(tree, `run:${BETA}:A1`)).toBeDefined();
    const keys = walk(tree)
      .map((w) => w.node.props.key)
      .filter((k): k is string => typeof k === 'string');
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it('no «Go back»: the line itself closes the detail', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    const tree = byKey(s.draw(), detail('A1')) as UiNode;
    expect(byType(tree, 'Button').map((b) => b.props.label)).not.toContain(x.t('giveup.back'));
  });
});

describe('the focus', () => {
  it('opening puts the focus on the first button of the detail, for that draw only', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    const open = s.draw();
    expect(byKey(open, `run:${ALPHA}:A1`)?.props.autoFocus).toBe(true);
    expect(byKey(open, `copy:${ALPHA}:A1`)?.props.autoFocus).toBeUndefined();
    expect(byKey(s.draw(), `run:${ALPHA}:A1`)?.props.autoFocus).toBeUndefined();
  });

  it('closing hands the focus back to the line, once', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    press(s.draw(), row('A1'));
    const closed = s.draw();
    expect(byKey(closed, row('A1'))?.props.autoFocus).toBe(true);
    expect(byKey(closed, row('A3'))?.props.autoFocus).toBeUndefined();
    expect(byKey(s.draw(), row('A1'))?.props.autoFocus).toBeUndefined();
  });

  it('a detail with only Give up focuses it', () => {
    const s = setUp([planOf(ALPHA, [task('G1', 'blocked', { waitingOn: ['X'] })])]);
    press(s.draw(), row('G1'));
    const keys = byType(byKey(s.draw(), detail('G1')) as UiNode, 'Button').filter((b) => b.props.autoFocus === true);
    expect(keys.map((b) => b.props.key)).toEqual([`giveup:${ALPHA}:G1`]);
  });
});

describe('what the detail says', () => {
  it('the state, type, track, tier and how many it unblocks; the whole next step; the actions', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    const tree = s.draw();
    const k = `${ALPHA}:A1`;
    expect(text(tree, `detail-summary:${k}`)).toBe(
      [
        x.t('detail.status-in-progress'),
        'code',
        `${x.t('detail.track')} panel`,
        `${x.t('detail.tier')} senior`,
        x.t('now.unblocks', '1'),
      ].join(' · '),
    );
    expect(text(tree, `detail-next:${k}`)).toBe(`${x.t('detail.nextStep')}: Wire <b>the</b> reader [x](http://e.com)`);
    expect(byKey(tree, `detail-next:${k}`)?.type).toBe('Text');
    expect(textOf(byKey(tree, `task-actions:${k}`) as UiNode)).toContain(x.t('panel.resume'));
  });

  it('a type or a track left empty is left out of the summary', () => {
    const s = setUp([planOf(ALPHA, [task('E1', 'available', { type: '', track: '', tier: 'mid' })])]);
    press(s.draw(), row('E1'));
    expect(text(s.draw(), `detail-summary:${ALPHA}:E1`)).toBe([x.t('detail.status-available'), `${x.t('detail.tier')} mid`].join(' · '));
  });

  it('a next step of a dash counts as none; a task that unblocks nothing does not say so', () => {
    const s = setUp();
    press(s.draw(), row('A6'));
    const tree = s.draw();
    expect(byKey(tree, `detail-next:${ALPHA}:A6`)).toBeUndefined();
    expect(text(tree, `detail-summary:${ALPHA}:A6`)).not.toContain(x.t('now.unblocks', '0'));
  });

  it('the replacement of a cancelled task, the root of an abandoned one, the owner’s give-up; nothing for an abandoned one with neither', () => {
    const s = setUp();
    for (const id of ['A5', 'A7', 'A8', 'A9']) press(s.draw(), row(id));
    const tree = s.draw();
    expect(text(tree, `detail-outcome:${ALPHA}:A5`)).toBe(x.t('panel.replacedBy', 'A6'));
    expect(text(tree, `detail-outcome:${ALPHA}:A7`)).toBe(x.t('panel.abandonedWith', 'A8'));
    expect(text(tree, `detail-outcome:${ALPHA}:A8`)).toBe(x.t('panel.ownerGiveUp'));
    expect(byKey(tree, `detail-outcome:${ALPHA}:A9`)).toBeUndefined();
  });
});

describe('Now', () => {
  it('a line of Now opens the same detail below it; the cut next step gives way to the whole one', () => {
    const s = setUp();
    const now = s.draw('now');
    expect(byKey(now, `now-next:${ALPHA}:A1`)).toBeDefined();
    press(now, `now-line:${ALPHA}:A1`);
    const open = s.draw('now');
    expect(childKeys(open, `now-task:${ALPHA}:A1`)).toEqual([`${LINE_KEY_PREFIX}now-line:${ALPHA}:A1`, detail('A1')]);
    expect(byKey(open, `run:${ALPHA}:A1`)?.props.autoFocus).toBe(true);
    press(open, `now-line:${ALPHA}:A1`);
    const closed = s.draw('now');
    expect(byKey(closed, detail('A1'))).toBeUndefined();
    expect(byKey(closed, `now-line:${ALPHA}:A1`)?.props.autoFocus).toBe(true);
  });
});

describe('the open set', () => {
  it('lives in the pane, not in the PanelState the VS Code panel shares', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    expect(s.panes.of('p').detail).toBeUndefined();
    expect(s.panes.details('p').size).toBe(1);
    expect(s.panes.details('other').size).toBe(0);
  });

  it('a task that leaves the reading leaves the set, and does not come back open', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    press(s.draw(), row('A3'));
    s.reread([
      planOf(
        ALPHA,
        ALPHA_TASKS.filter((t) => t.id !== 'A1'),
      ),
    ]);
    expect(s.panes.details('p').size).toBe(1);
    s.reread([planOf(ALPHA, ALPHA_TASKS)]);
    const tree = s.draw();
    expect(byKey(tree, detail('A1'))).toBeUndefined();
    expect(byKey(tree, detail('A3'))).toBeDefined();
  });

  it('a task that leaves the reading drops the focus it was to take', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    s.draw();
    press(s.draw(), row('A1'));
    s.reread([
      planOf(
        ALPHA,
        ALPHA_TASKS.filter((t) => t.id !== 'A1'),
      ),
    ]);
    s.reread([planOf(ALPHA, ALPHA_TASKS)]);
    expect(byKey(s.draw(), row('A1'))?.props.autoFocus).toBeUndefined();
  });

  it('Ideas never shows a task’s detail', () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    expect(byKey(s.draw('ideas'), detail('A1'))).toBeUndefined();
  });
});

describe('the goal in the detail', () => {
  const goalKey = (id: string) => `detail-goal:${ALPHA}:${id}`;
  const settle = () => new Promise<void>((r) => setTimeout(r, 0));

  const FILE = `${ALPHA}/phase-1/A1.md`;
  const withGoal = (text: string, failure?: Error) => {
    const fs = memoryFs({ [FILE]: text }, failure ? { failures: { [FILE]: failure } } : {});
    return { fs, s: setUp(undefined, fs) };
  };
  const GOAL = '# A1\n\n## Goal\n\nShow the goal.\n\n## Done when\n';

  it('shows the goal, uncut, between the summary and the next step, once the read settles', async () => {
    const { s, fs } = withGoal(GOAL);
    press(s.draw(), row('A1'));
    expect(byKey(s.draw(), goalKey('A1'))).toBeUndefined();
    await settle();
    const tree = s.draw();
    expect(fs.readPaths).toEqual([FILE]);
    expect(text(tree, goalKey('A1'))).toBe('Show the goal.');
    // No cut: the goal has no limit, and the panel shows it whole.
    expect(byKey(tree, goalKey('A1'))?.props.maxLines).toBeUndefined();
    expect(childKeys(tree, detail('A1')).slice(0, 3)).toEqual([`detail-summary:${ALPHA}:A1`, goalKey('A1'), `detail-next:${ALPHA}:A1`]);
  });

  it('reads once per opening: closing and opening again does not read the file again, a new reading does', async () => {
    const { s, fs } = withGoal(GOAL);
    press(s.draw(), row('A1'));
    await settle();
    press(s.draw(), row('A1'));
    press(s.draw(), row('A1'));
    await settle();
    expect(fs.readPaths).toHaveLength(1);
    expect(text(s.draw(), goalKey('A1'))).toBe('Show the goal.');
    s.reread([planOf(ALPHA, ALPHA_TASKS)]);
    await settle();
    expect(fs.readPaths).toHaveLength(2);
  });

  it('shows nothing when the file has no goal, and a failed read does not break the detail', async () => {
    for (const { s } of [withGoal('# A1\n\n## Done when\n'), withGoal(GOAL, new Error('boom'))]) {
      press(s.draw(), row('A1'));
      await settle();
      const tree = s.draw();
      expect(byKey(tree, goalKey('A1'))).toBeUndefined();
      expect(byKey(tree, detail('A1'))).toBeDefined();
    }
  });

  it('a task whose file is not there shows no goal', async () => {
    const s = setUp();
    press(s.draw(), row('A1'));
    await settle();
    expect(byKey(s.draw(), goalKey('A1'))).toBeUndefined();
  });

  it('a task view that carries its goal shows all of it at once, every paragraph, and its file is not read', async () => {
    const fs = memoryFs({ [FILE]: GOAL });
    const whole = 'The goal the reader gave.\n\nIts second paragraph.';
    const carried = ALPHA_TASKS.map((t) => (t.id === 'A1' ? { ...t, goal: whole } : t));
    const s = setUp([planOf(ALPHA, carried)], fs);
    press(s.draw(), row('A1'));
    expect(text(s.draw(), goalKey('A1'))).toBe(whole);
    expect(byKey(s.draw(), goalKey('A1'))?.props.maxLines).toBeUndefined();
    await settle();
    expect(text(s.draw(), goalKey('A1'))).toBe(whole);
    expect(fs.readPaths).toEqual([]);
  });

  it('a task whose detail closed before the read settled keeps no goal', async () => {
    const { s } = withGoal(GOAL);
    press(s.draw(), row('A1'));
    press(s.draw(), row('A1'));
    await settle();
    press(s.draw(), row('A1'));
    expect(byKey(s.draw(), goalKey('A1'))).toBeUndefined();
  });
});

describe('the tokens and the timeline in the detail', () => {
  const TIMELINE = [
    { time: '2026-11-13T15:00Z', kind: 'claim' as const, tasks: ['A1'], session: 's1', ref: null },
    { time: '2026-11-13T15:30Z', kind: 'claim' as const, tasks: ['A2'], session: 's2', ref: null },
    { time: '2026-11-13T16:00Z', kind: 'run-end' as const, tasks: ['A1', 'A2'], session: null, ref: 'notes/run-2026-11-13.md' },
  ];
  const withTimeline = (tasks: TaskView[], timeline = TIMELINE) => setUp([{ ...planOf(ALPHA, tasks), timeline }]);

  it('the tokens the task used, in the locale of the strings, after the summary', () => {
    const s = withTimeline(ALPHA_TASKS.map((t) => (t.id === 'A1' ? { ...t, tokens: 120000 } : t)));
    press(s.draw(), row('A1'));
    press(s.draw(), row('A2'));
    const tree = s.draw();
    expect(text(tree, `detail-tokens:${ALPHA}:A1`)).toBe(`${x.t('taskinfo.tokens')}: 120,000`);
    expect(byKey(tree, `detail-tokens:${ALPHA}:A2`)).toBeUndefined();
  });

  it('the events of the timeline that cite the task, in file order, as the panel writes them: date, kind and ref, no session', () => {
    const s = withTimeline(ALPHA_TASKS);
    press(s.draw(), row('A1'));
    const tree = s.draw();
    expect(text(tree, `detail-timeline-title:${ALPHA}:A1`)).toBe(x.t('taskinfo.timeline'));
    expect([0, 1].map((i) => text(tree, `detail-event:${i}:${ALPHA}:A1`))).toEqual([
      `2026-11-13 15:00 UTC · ${x.t('taskinfo.timeline-claim')}`,
      `2026-11-13 16:00 UTC · ${x.t('taskinfo.timeline-run-end')} · notes/run-2026-11-13.md`,
    ]);
    expect(byKey(tree, `detail-event:2:${ALPHA}:A1`)).toBeUndefined();
  });

  it('no timeline read, or no event of the task: no timeline section', () => {
    for (const s of [setUp(), withTimeline(ALPHA_TASKS, [])]) {
      press(s.draw(), row('A3'));
      expect(byKey(s.draw(), `detail-timeline-title:${ALPHA}:A3`)).toBeUndefined();
    }
  });
});
