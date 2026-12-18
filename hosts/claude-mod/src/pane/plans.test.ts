import { stringsFor } from '@plan-relay/i18n';
import {
  badgeLabel,
  ideasView,
  minutesText,
  PER_PAGE,
  planView,
  type PhaseView,
  type PlanView,
  type TaskGroup,
  type TaskView,
} from '@plan-relay/panel/model';
import { largePlan, PHASE_VIEW, TASK_VIEW } from '@plan-relay/panel/testing';
import { parseRunJournal } from '@plan-relay/reader';
import { runReview } from '../data/run';
import { fakeAgent } from '../testing/agent';
import { JOURNAL } from '../testing/journal';
import { byKey, byType, fakeElements, nodeOf, press, terminalElements, textOf, walk, type UiNode } from '../testing/ui';
import { ACTIVE_MARK, CLOSED_MARK, ERROR_GLYPH, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import { OpenTasks } from './detail';
import { ID_COLUMN, LINE_KEY_PREFIX } from './pieces';
import { BADGE_BACKGROUND } from './plan-card';
import { phaseGlyph, plansBody, progressText } from './plans';
import { RING_SIZE } from './progress';
import { PaneStates } from './state';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';
const BETA = '/home/dev/project/agent_plans/beta';
const BROKEN = '/home/dev/project/agent_plans/broken';

function task(id: string, group: TaskGroup, phase: string, extra: Partial<TaskView> = {}): TaskView {
  return { ...TASK_VIEW, id, title: `Title of ${id}`, file: `${phase}/${id}.md`, group, phase, ...extra };
}

/** A phase whose counters are its tasks'. */
function phase(dir: string, title: string, tasks: TaskView[], abandoned = false): PhaseView {
  const counts: Partial<Record<TaskGroup, number>> = {};
  for (const t of tasks) counts[t.group] = (counts[t.group] ?? 0) + 1;
  const counted = tasks.filter((t) => t.group !== 'cancelled' && t.group !== 'abandoned');
  const done = counted.filter((t) => t.group === 'done').length;
  return {
    ...PHASE_VIEW,
    dir,
    title,
    tasks,
    counts,
    total: counted.length,
    done,
    inProgress: counts['in-progress'] ?? 0,
    abandoned,
  };
}

const DRAFTS = Array.from({ length: PER_PAGE + 2 }, (_, i) => task(`D${i + 1}`, 'draft', 'phase-3', { track: 'docs' }));

function alpha(extra: Partial<PlanView> = {}): PlanView {
  const phases = [
    phase('phase-1', 'Skeleton', [task('A1', 'done', 'phase-1'), task('A2', 'cancelled', 'phase-1', { replacement: 'A9' })]),
    phase('phase-2', 'Reading', [
      task('A3', 'in-progress', 'phase-2', { duration: 90, nextStep: 'Wire the reader' }),
      task('A4', 'blocked', 'phase-2', { waitingOn: ['A3'] }),
      task('A4.1', 'available', 'phase-2', { depth: 1, tier: 'senior' }),
      task('A5', 'owner', 'phase-2'),
    ]),
    phase('phase-3', 'Actions', DRAFTS),
    phase(
      'phase-4',
      'Dropped',
      [task('Z1', 'abandoned', 'phase-4', { giveUpRoot: 'Z2' }), task('Z2', 'abandoned', 'phase-4', { ownerGiveUp: true })],
      true,
    ),
  ];
  const tasks = phases.flatMap((f) => f.tasks);
  return { id: ALPHA, name: 'alpha', pct: 6, done: 1, total: 16, phases, tasks, parallel: [], badge: 'in-progress', ...extra };
}

function beta(): PlanView {
  const tasks = [task('B1', 'available', 'phase-1', { title: 'Other work', track: 'host' })];
  return { id: BETA, name: 'beta', pct: 0, done: 0, total: 1, phases: [phase('phase-1', 'Start', tasks)], tasks, parallel: [] };
}

function broken(): PlanView {
  return { id: BROKEN, name: 'broken', pct: 0, done: 0, total: 0, phases: [], tasks: [], parallel: [], error: 'plan.json is not JSON' };
}

function setUp(list: PlanView[] | null = [alpha(), beta(), broken()]) {
  let redraws = 0;
  const panes = new PaneStates({ invalidate: () => (redraws += 1), persist: () => undefined });
  if (list) panes.status({ type: 'status', plans: list, updated: '09:05', ideas: ideasView([], []) });
  panes.selectTab('p', 'plans');
  redraws = 0;
  const draw = () => nodeOf(plansBody(fakeElements(), panes.of('p'), x, (t) => panes.change('p', t), fakeAgent()));
  const type = (tree: UiNode, text: string) => (byKey(tree, 'search')?.props.onInput as (v: string) => void)(text);
  const pick = (tree: UiNode, key: string, value: string) => (byKey(tree, key)?.props.onSelect as (v: string) => void)(value);
  /** Draws with the card of alpha open. */
  const open = (id = ALPHA) => {
    press(draw(), `card:${id}`);
    return draw();
  };
  return { panes, draw, type, pick, open, redraws: () => redraws };
}

const label = (tree: UiNode, key: string) => byKey(tree, key)?.props.label;
const phaseKey = (dir: string, planId = ALPHA) => `phase:${planId}:${dir}`;
const rowKey = (id: string, planId = ALPHA) => `task:${planId}:${id}`;
/** The text at the right edge of the line keyed `key` (a section or a task): the line's last child. */
const rightOf = (tree: UiNode, key: string) => {
  const line = byKey(tree, `${LINE_KEY_PREFIX}${key}`);
  const last = line?.children.at(-1);
  return last === undefined ? '' : textOf(last);
};
const keysOf = (tree: UiNode, prefix: string) =>
  walk(tree)
    .map((w) => w.node.props.key)
    .filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));

describe('only the active plans', () => {
  it('a done plan, by its state or by its tasks, leaves Plans for History; a plan in error stays', () => {
    const done = [task('C1', 'done', 'phase-1')];
    const finished = { ...beta(), id: `${BETA}-done`, name: 'finished', tasks: done, phases: [phase('phase-1', 'One', done)] };
    const archived: PlanView = { ...beta(), id: `${BETA}-archived`, name: 'archived', state: 'archived' };
    const tree = setUp([alpha(), finished, archived, broken()]).draw();
    expect(keysOf(tree, 'card:')).toEqual([`card:${ALPHA}`, `card:${BROKEN}`]);
  });

  it('with no active plan, the line that says there is none', () => {
    const done = [task('C1', 'done', 'phase-1')];
    const tree = setUp([{ ...beta(), tasks: done, phases: [phase('phase-1', 'One', done)] }]).draw();
    expect(textOf(byKey(tree, 'empty') as UiNode)).toBe(x.t('panel.empty', 'agent_plans/'));
  });
});

describe('the Last run section of a card', () => {
  const runs = new Map([[ALPHA, runReview(parseRunJournal(JOURNAL, 'notes/run-2026-12-03.md'), x)]]);
  const drawWith = (s: ReturnType<typeof setUp>) =>
    nodeOf(plansBody(fakeElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent(), runs));

  it('only an open card has it, as the card’s last row, after the phases and their blocks; a plan with no journal has none', () => {
    const s = setUp();
    expect(byKey(drawWith(s), `run-toggle:${ALPHA}`)).toBeUndefined();
    press(s.draw(), `card:${ALPHA}`);
    press(s.draw(), `card:${BETA}`);
    const tree = drawWith(s);
    const card = byKey(tree, `plan:${ALPHA}`);
    const keys = (card?.children ?? []).map((c) => (typeof c === 'string' ? '' : String(c.props.key)));
    expect(keys.at(-1)).toBe(`run:${ALPHA}`);
    // The dependencies come right before the last run, closed.
    expect(keys.at(-2)).toBe(`graph:${ALPHA}`);
    expect(byKey(tree, `graph-body:${ALPHA}`)).toBeUndefined();
    expect(keys).toContain(`sec:${phaseKey('@done')}`);
    expect(keys).toContain(`sec:${phaseKey('phase-2')}`);
    expect(byKey(tree, `run-toggle:${BETA}`)).toBeUndefined();
  });

  it('starts collapsed behind one section row', () => {
    const s = setUp();
    press(s.draw(), `card:${ALPHA}`);
    const tree = drawWith(s);
    expect(byKey(tree, `run-toggle:${ALPHA}`)).toBeDefined();
    expect(byKey(tree, `run-task:0:${ALPHA}`)).toBeUndefined();
  });
});

describe('before and without plans', () => {
  it('before the first read, nothing; with no plan, the empty line', () => {
    expect(setUp(null).draw().children).toEqual([]);
    expect(textOf(setUp([]).draw())).toBe(x.t('panel.empty', 'agent_plans/'));
  });
});

describe('the cards', () => {
  it('one card per plan, closed by default; pressing the name opens and closes it, and the mark says which', () => {
    const s = setUp();
    const tree = s.draw();
    expect(keysOf(tree, 'plan:')).toEqual([`plan:${ALPHA}`, `plan:${BETA}`, `plan:${BROKEN}`]);
    const name = byKey(tree, `card:${ALPHA}`) as UiNode;
    expect(name.props.plain).toBe(true);
    expect(textOf(name)).toBe(`${CLOSED_MARK} alpha`);
    expect(byType(name, 'Text').some((t) => t.props.size === 'heading' && t.props.wrap === 'truncate-end')).toBe(true);
    expect(byKey(tree, phaseKey('phase-2'))).toBeUndefined();
    const opened = s.open();
    expect(textOf(byKey(opened, `card:${ALPHA}`) as UiNode)).toBe(`${OPEN_MARK} alpha`);
    expect(byKey(opened, phaseKey('phase-2'))).toBeDefined();
    press(opened, `card:${ALPHA}`);
    expect(byKey(s.draw(), phaseKey('phase-2'))).toBeUndefined();
  });

  it('the card is the piece card: round border and the card background', () => {
    const card = byKey(setUp().draw(), `plan:${ALPHA}`);
    expect(card?.props.borderStyle).toBe('round');
    expect(card?.props.backgroundColor).toBeDefined();
  });

  it('the badge is text in a theme color, with its glyph and its word, at the right of the name; one badge only', () => {
    const tree = setUp([
      alpha({ badge: 'owner', runOpen: true }),
      { ...beta(), badge: 'run-open', runOpen: true },
      { ...beta(), id: BROKEN, badge: 'done' },
    ]).draw();
    const badge = (id: string) => byKey(tree, `badge:${id}`) as UiNode;
    expect(textOf(badge(ALPHA))).toBe(`${TASK_GLYPHS.owner} ${badgeLabel('owner', x)}`);
    expect(badge(ALPHA).props.color).toBe('warning');
    expect(textOf(badge(BETA))).toBe(`${TASK_GLYPHS['in-progress']} ${badgeLabel('run-open', x)}`);
    expect(textOf(badge(BROKEN))).toBe(`${TASK_GLYPHS.done} ${badgeLabel('done', x)}`);
    expect(badge(BROKEN).props.color).toBe('success');
    expect(textOf(byKey(tree, `head:${ALPHA}`) as UiNode)).not.toContain(x.t('panel.runOpen'));
  });

  it('on a graphical surface, the badge is a pill of the text’s height: a fill behind the text, with no border', () => {
    const tree = setUp([alpha({ badge: 'owner' }), { ...beta(), badge: 'idle' }]).draw();
    const pill = (id: string) =>
      walk(tree).find((w) => w.node.children.some((c) => typeof c !== 'string' && c.props.key === `badge:${id}`))?.node;
    expect(pill(ALPHA)?.props).toMatchObject({ backgroundColor: BADGE_BACKGROUND, paddingX: 'xs', flexShrink: 0 });
    // The Desktop drew the bordered Box about three times as tall as the text.
    for (const id of [ALPHA, BETA]) {
      expect(pill(id)?.props.borderStyle).toBeUndefined();
      expect(pill(id)?.props.padding).toBeUndefined();
    }
    // The text keeps its color, or its dim with no color: the state never rests on the fill.
    expect(byKey(tree, `badge:${ALPHA}`)?.props.color).toBe('warning');
    expect(byKey(tree, `badge:${BETA}`)?.props.dimColor).toBe(true);
  });

  it('on the terminal, the badge stays text with no border: a bordered Box takes three lines there', () => {
    const s = setUp([alpha({ badge: 'owner' })]);
    const tree = nodeOf(plansBody(terminalElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent()));
    expect(walk(tree).some((w) => w.node.props.borderStyle !== undefined && w.node.props.key !== `plan:${ALPHA}`)).toBe(false);
    expect(textOf(byKey(tree, `badge:${ALPHA}`) as UiNode)).toBe(`${TASK_GLYPHS.owner} ${badgeLabel('owner', x)}`);
  });

  it('the second line is the progress bar; its text where there is no Svg', () => {
    const s = setUp();
    const bar = byKey(s.draw(), `progress:${ALPHA}`) as UiNode;
    expect(byType(bar, 'Svg')).toHaveLength(1);
    expect(textOf(bar)).toBe('1/16');
    const { Svg: _, ...terminal } = fakeElements();
    const text = nodeOf(plansBody(terminal, s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent()));
    expect(textOf(byKey(text, `progress:${ALPHA}`) as UiNode)).toBe(progressText(alpha(), x));
  });

  it('the third line: what asks for attention with its glyphs, the primary and «⋯», even with the card closed', () => {
    const tree = setUp().draw();
    expect(textOf(byKey(tree, `attention:${ALPHA}`) as UiNode)).toBe(
      `${TASK_GLYPHS.owner}1 on you·${TASK_GLYPHS['in-progress']}1 in progress·${TASK_GLYPHS.available}1 free·${TASK_GLYPHS.blocked}1 waiting`,
    );
    // The glyph keeps a cell from its count, as «◆ 1 on you» in the mockup.
    const parts = byKey(tree, `attention:${ALPHA}`)?.children.filter((n): n is UiNode => typeof n !== 'string' && n.type === 'Box');
    expect(parts?.map((p) => p.props.columnGap)).toEqual([1, 1, 1, 1]);
    expect(label(tree, `run-plan:${ALPHA}`)).toBe(x.t('panel.runPlan'));
    expect(byKey(tree, `run-plan:${ALPHA}`)?.props.variant).toBe('primary');
    const more = byKey(tree, `menu:${ALPHA}`);
    expect(more?.props.plain).toBe(true);
    // A graphical surface draws «⋯» alone; the words are its accessible name.
    expect(more?.props.label).toBe(x.t('panel.moreActions'));
    expect(more?.children).toEqual(['⋯']);
    expect(byKey(tree, `plan-actions:${ALPHA}`)).toBeUndefined();
  });

  it('on the terminal, «⋯» keeps its words beside it: the label is what the terminal draws', () => {
    const s = setUp();
    const tree = nodeOf(plansBody(terminalElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent()));
    const more = byKey(tree, `menu:${ALPHA}`);
    expect(more?.props.label).toBe(`⋯ ${x.t('panel.moreActions')}`);
    expect(more?.children).toEqual([]);
  });

  it('a long attention wraps inside its own space and the buttons stay at the right; wrapped in a narrow pane, they wrap to the right', () => {
    const tree = setUp().draw();
    const line = byKey(tree, `actions-line:${ALPHA}`) as UiNode;
    const [space, buttons] = line.children.filter((n): n is UiNode => typeof n !== 'string');
    // A zero basis that grows: the attention never pushes the buttons to the next row, it wraps in what is left.
    expect(byKey(space as UiNode, `attention:${ALPHA}`)).toBeDefined();
    expect([space?.props.width, space?.props.flexGrow, space?.props.minWidth]).toEqual([0, 1, 0]);
    expect(buttons?.props.flexShrink).toBe(0);
    expect(byKey(buttons as UiNode, `menu:${ALPHA}`)).toBeDefined();
    // The buttons wrap only when they alone are wider than the pane, and then to the right edge.
    expect([line.props.flexWrap, line.props.justifyContent]).toEqual(['wrap', 'flex-end']);
  });

  it('the primary: Resume run with a run open, none on a completed plan, whose line says all is done', () => {
    const done = [task('C1', 'done', 'phase-1')];
    // Every task done, but the plan's state still says active (a status read before the plan was worked out as done).
    const tree = setUp([
      alpha({ runOpen: true }),
      {
        ...beta(),
        id: BROKEN,
        name: 'gamma',
        done: 1,
        total: 1,
        pct: 100,
        tasks: done,
        phases: [phase('phase-1', 'One', done)],
        state: 'active',
      },
    ]).draw();
    expect(label(tree, `run-plan:${ALPHA}`)).toBe(x.t('plans.resumeRun'));
    expect(byKey(tree, `run-plan:${BROKEN}`)).toBeUndefined();
    expect(textOf(byKey(tree, `attention:${BROKEN}`) as UiNode)).toBe(x.t('plans.allDone'));
    expect(byKey(tree, `menu:${BROKEN}`)).toBeDefined();
  });

  it('«⋯» opens the secondary actions under the third line, inside the card, and closes them again', () => {
    const s = setUp();
    press(s.draw(), `menu:${ALPHA}`);
    const tree = s.draw();
    const row = byKey(tree, `plan-actions:${ALPHA}`) as UiNode;
    expect(textOf(row)).toBe(`${x.t('panel.menuCopy')}${x.t('panel.menuDelete')}`);
    const card = byKey(tree, `plan:${ALPHA}`) as UiNode;
    const keys = card.children.map((c) => (typeof c === 'string' ? '' : String(c.props.key)));
    expect(keys.indexOf(`actions-line:${ALPHA}`)).toBeLessThan(keys.indexOf(`plan-actions:${ALPHA}`));
    expect(byKey(tree, `plan-actions:${BETA}`)).toBeUndefined();
    press(tree, `menu:${ALPHA}`);
    expect(byKey(s.draw(), `plan-actions:${ALPHA}`)).toBeUndefined();
  });

  it('the progress in text: percent, done of total and the count of each state present', () => {
    const text = progressText(alpha(), x);
    expect(text).toBe(
      [
        '6% · 1/16',
        `${TASK_GLYPHS.done} 1 done`,
        `${TASK_GLYPHS['in-progress']} 1 in progress`,
        `${TASK_GLYPHS.owner} 1 on you`,
        `${TASK_GLYPHS.blocked} 1 waiting`,
        `${TASK_GLYPHS.draft} ${PER_PAGE + 2} draft`,
        `${TASK_GLYPHS.available} 1 free`,
      ].join(' · '),
    );
  });

  it('a plan that could not be read: the error badge and its text, marked in words, in place of the progress', () => {
    const tree = setUp().draw();
    const card = byKey(tree, `plan:${BROKEN}`);
    expect(card?.props.borderColor).toBe('error');
    expect(textOf(byKey(tree, `badge:${BROKEN}`) ?? '')).toBe(`${ERROR_GLYPH} ${badgeLabel('error', x)}`);
    expect(byKey(tree, `run-plan:${BROKEN}`)).toBeUndefined();
    expect(textOf(byKey(tree, `error-text:${BROKEN}`) ?? '')).toBe(`${ERROR_GLYPH} plan.json is not JSON`);
    expect(byKey(tree, `progress:${BROKEN}`)).toBeUndefined();
  });
});

describe('by phase', () => {
  it('on a graphical surface, the ID column of a phase is as wide as its longest ID, the least width when all are short', () => {
    const long = [task('F1-01', 'available', 'phase-2'), task('F1-01.1.1', 'available', 'phase-2', { depth: 2 })];
    const s = setUp([{ ...beta(), id: ALPHA, phases: [phase('phase-2', 'Two', long)], tasks: long }]);
    const tree = s.open();
    const idColumn = (id: string) =>
      byType(byKey(tree, rowKey(id)) as UiNode, 'Box').find((b) => b.props.minWidth !== undefined && b.props.minWidth !== 0);
    expect([idColumn('F1-01')?.props.minWidth, idColumn('F1-01.1.1')?.props.minWidth]).toEqual([9, 9]);
    const short = setUp().open();
    const shortColumn = byType(byKey(short, rowKey('A3')) as UiNode, 'Box').find(
      (b) => b.props.minWidth !== undefined && b.props.minWidth !== 0,
    );
    expect(shortColumn?.props.minWidth).toBe(ID_COLUMN);
  });

  it('the phases to do, the running one open by default; each a section row: the ring, the title, done/total at the right', () => {
    const tree = setUp().open();
    expect(label(tree, phaseKey('phase-2'))).toBe(`${OPEN_MARK} Reading`);
    expect(rightOf(tree, phaseKey('phase-2'))).toBe('0/4');
    // Between the mark and the title, inside the Button, as the mockup.
    const [ring] = byType(byKey(tree, phaseKey('phase-2')) as UiNode, 'Svg');
    expect(ring?.type).toBe('Svg');
    expect(ring?.props.width).toBe(RING_SIZE);
    expect(ring?.props.alt).toBe(x.t('progress.ringAlt', 0, 4));
    expect(byKey(tree, rowKey('A3'))).toBeDefined();
    expect(byKey(tree, rowKey('D1'))).toBeUndefined();
  });

  it('only the active phase opens by default: the first with a task running, free or on the owner; the others stay closed', () => {
    const two = [
      phase('phase-1', 'One', [task('P1', 'blocked', 'phase-1', { waitingOn: ['P2'] })]),
      phase('phase-2', 'Two', [task('P2', 'available', 'phase-2')]),
      phase('phase-3', 'Three', [task('P3', 'in-progress', 'phase-3', { duration: 5 })]),
      phase('phase-4', 'Four', [task('P4', 'in-progress', 'phase-4', { duration: 5 })]),
    ];
    const tasks = two.flatMap((f) => f.tasks);
    const s = setUp([{ ...beta(), id: ALPHA, phases: two, tasks }]);
    const tree = s.open();
    expect(label(tree, phaseKey('phase-2'))).toBe(`${OPEN_MARK} Two`);
    for (const [dir, title] of [
      ['phase-1', 'One'],
      ['phase-3', 'Three'],
      ['phase-4', 'Four'],
    ])
      expect(label(tree, phaseKey(dir as string))).toBe(`${CLOSED_MARK} ${title}`);
    expect(keysOf(tree, `task:${ALPHA}:`)).toEqual([rowKey('P2')]);
    // Opening another phase adds it to what was open, and opens nothing else.
    press(tree, phaseKey('phase-1'));
    expect(keysOf(s.draw(), `task:${ALPHA}:`)).toEqual([rowKey('P1'), rowKey('P2')]);
  });

  it('a completed plan opens its completed block, and what the person opened stays open', () => {
    const done = [phase('phase-1', 'One', [task('C1', 'done', 'phase-1')])];
    const s = setUp([{ ...beta(), id: ALPHA, phases: done, tasks: done.flatMap((f) => f.tasks), state: 'active' }]);
    expect(label(s.open(), phaseKey('@done'))).toBe(`${OPEN_MARK} Completed phases`);
    const t = setUp();
    press(t.open(), phaseKey('phase-3'));
    const tree = t.draw();
    expect([label(tree, phaseKey('phase-2')), label(tree, phaseKey('phase-3'))]).toEqual([`${OPEN_MARK} Reading`, `${OPEN_MARK} Actions`]);
  });

  it('a phase of drafts only: the title dim and «◌ n draft» at the right', () => {
    const tree = setUp().open();
    expect(label(tree, phaseKey('phase-3'))).toBe(`${CLOSED_MARK} Actions`);
    const title = (dir: string) => byType(byKey(tree, phaseKey(dir)) as UiNode, 'Text').at(-1);
    expect(title('phase-3')?.props.dimColor).toBe(true);
    expect(rightOf(tree, phaseKey('phase-3'))).toBe(`${TASK_GLYPHS.draft} ${PER_PAGE + 2} ${x.t('detail.status-draft')}`);
    expect(title('phase-2')?.props.dimColor).toBeUndefined();
  });

  it('without Svg the ring is the phase glyph of today', () => {
    const s = setUp();
    s.open();
    const { Svg: _, ...terminal } = fakeElements();
    const tree = nodeOf(plansBody(terminal, s.panes.of('p'), x, () => undefined, fakeAgent()));
    const [ring] = byKey(tree, `${LINE_KEY_PREFIX}${phaseKey('phase-2')}`)?.children as UiNode[];
    expect(ring?.type).toBe('Text');
    expect(textOf(ring as UiNode)).toBe(TASK_GLYPHS['in-progress']);
  });

  it('the completed and the abandoned phases in their own blocks, closed, dim, with the count of tasks at the right', () => {
    const tree = setUp().open();
    expect(byKey(tree, phaseKey('phase-1'))).toBeUndefined();
    expect(label(tree, phaseKey('@done'))).toBe(`${CLOSED_MARK} Completed phases`);
    expect(byKey(tree, phaseKey('@done'))?.props.dimColor).toBe(true);
    expect(rightOf(tree, phaseKey('@done'))).toBe(x.t('panel.nTasks', 1));
    expect(label(tree, phaseKey('@abandoned'))).toBe(`${CLOSED_MARK} Abandoned phases`);
    expect(rightOf(tree, phaseKey('@abandoned'))).toBe(x.t('panel.nTasks', 2));
  });

  it('a block opens to its phases; the abandoned phase says so in place of done/total', () => {
    const s = setUp();
    press(s.open(), phaseKey('@done'));
    press(s.draw(), phaseKey('@abandoned'));
    const tree = s.draw();
    expect(label(tree, phaseKey('phase-1'))).toBe(`${CLOSED_MARK} Skeleton`);
    expect(rightOf(tree, phaseKey('phase-1'))).toBe('1/1');
    expect(rightOf(tree, phaseKey('phase-4'))).toBe(x.t('panel.abandonedPhase'));
  });

  it('a phase collapses and opens by its Button', () => {
    const s = setUp();
    press(s.open(), phaseKey('phase-2'));
    expect(byKey(s.draw(), rowKey('A3'))).toBeUndefined();
    press(s.draw(), phaseKey('phase-3'));
    expect(byKey(s.draw(), rowKey('D1'))).toBeDefined();
  });

  it('the glyph of a phase: done, abandoned, running, only drafts, or not running yet', () => {
    const [p1, p2, p3, p4] = alpha().phases as [PhaseView, PhaseView, PhaseView, PhaseView];
    expect([p1, p4, p2, p3].map(phaseGlyph)).toEqual([
      TASK_GLYPHS.done,
      TASK_GLYPHS.abandoned,
      TASK_GLYPHS['in-progress'],
      TASK_GLYPHS.draft,
    ]);
    expect(phaseGlyph(phase('x', 'X', [task('X1', 'available', 'x')]))).toBe(TASK_GLYPHS.available);
  });
});

describe('the task rows', () => {
  it('a row is a task line: the glyph, the ID and the title in the Button; a subtask is indented by its depth', () => {
    const tree = setUp().open();
    expect(textOf(byKey(tree, rowKey('A5')) as UiNode)).toBe(`${TASK_GLYPHS.owner} A5 Title of A5`);
    expect(byKey(tree, rowKey('A5'))?.props.plain).toBe(true);
    expect(byKey(tree, `${LINE_KEY_PREFIX}${rowKey('A4.1')}`)?.props.paddingLeft).toBe(2);
    expect(byKey(tree, `${LINE_KEY_PREFIX}${rowKey('A5')}`)?.props.paddingLeft).toBeUndefined();
  });

  it('at the right edge: the time of the running one, what the blocked one waits on, the state of the rest', () => {
    const tree = setUp().open();
    expect(rightOf(tree, rowKey('A3'))).toBe(minutesText(90, x));
    expect(rightOf(tree, rowKey('A4'))).toBe(x.t('panel.waits', 'A3'));
    expect(rightOf(tree, rowKey('A4.1'))).toBe(x.t('detail.status-available'));
    expect(rightOf(tree, rowKey('A5'))).toBe(x.t('detail.status-owner'));
    expect(textOf(tree)).not.toContain('Wire the reader');
  });

  it('at the right edge of the cancelled and the abandoned ones: the replacement, the give-up root, the owner', () => {
    const s = setUp();
    press(s.open(), phaseKey('@done'));
    press(s.draw(), phaseKey('phase-1'));
    press(s.draw(), phaseKey('@abandoned'));
    press(s.draw(), phaseKey('phase-4'));
    const tree = s.draw();
    expect(rightOf(tree, rowKey('A2'))).toBe('→ A9');
    expect(rightOf(tree, rowKey('Z1'))).toBe(x.t('panel.abandonedWith', 'Z2'));
    expect(rightOf(tree, rowKey('Z2'))).toBe(x.t('panel.ownerGiveUp'));
  });

  it('an abandoned task with neither give-up root nor owner says its state', () => {
    const tasks = [task('Z3', 'abandoned', 'phase-9')];
    const s = setUp([{ ...beta(), id: ALPHA, phases: [phase('phase-9', 'Gone', tasks, true)], tasks, state: 'active' }]);
    press(s.open(), phaseKey('@abandoned'));
    press(s.draw(), phaseKey('phase-9'));
    expect(rightOf(s.draw(), rowKey('Z3'))).toBe(x.t('detail.status-abandoned'));
  });

  it('pressing a row opens its detail below it, and the PanelState keeps no detail', () => {
    const s = setUp();
    const details = new OpenTasks();
    const draw = () =>
      nodeOf(plansBody(fakeElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent(), undefined, details));
    s.open();
    press(draw(), rowKey('A5'));
    expect(byKey(draw(), `detail:${ALPHA}:A5`)).toBeDefined();
    expect(s.panes.of('p').detail).toBeUndefined();
  });

  it(`${PER_PAGE} rows per list and «show more» while some remain`, () => {
    const s = setUp();
    press(s.open(), phaseKey('phase-3'));
    const first = s.draw();
    expect(keysOf(first, `task:${ALPHA}:D`)).toHaveLength(PER_PAGE);
    expect(label(first, `more:${ALPHA}:phase-3`)).toBe(x.t('panel.showMore', 2, 2));
    press(first, `more:${ALPHA}:phase-3`);
    const all = s.draw();
    expect(keysOf(all, `task:${ALPHA}:D`)).toHaveLength(PER_PAGE + 2);
    expect(byKey(all, `more:${ALPHA}:phase-3`)).toBeUndefined();
  });
});

describe('by state', () => {
  const byState = () => {
    const s = setUp();
    press(s.draw(), 'advanced');
    press(s.draw(), 'view-status');
    press(s.draw(), `card:${ALPHA}`);
    return s;
  };

  it('one group per state with a task, in work-queue order; those that ask for no action closed', () => {
    const tree = byState().draw();
    expect(keysOf(tree, `group:${ALPHA}:`)).toEqual(
      ['in-progress', 'owner', 'available', 'blocked', 'draft', 'done', 'cancelled', 'abandoned'].map((g) => `group:${ALPHA}:${g}`),
    );
    expect(label(tree, `group:${ALPHA}:owner`)).toBe(`${OPEN_MARK} ${TASK_GLYPHS.owner} on you`);
    expect(rightOf(tree, `group:${ALPHA}:owner`)).toBe('1');
    expect(label(tree, `group:${ALPHA}:done`)).toBe(`${CLOSED_MARK} ${TASK_GLYPHS.done} done`);
  });

  it('the rows carry neither glyph nor indentation: the group says the state', () => {
    const tree = byState().draw();
    expect(textOf(byKey(tree, rowKey('A5')) as UiNode)).toBe('A5 Title of A5');
    expect(byKey(tree, `${LINE_KEY_PREFIX}${rowKey('A4.1')}`)?.props.paddingLeft).toBeUndefined();
  });

  it('a group opens and closes by its Button, and pages by its own list', () => {
    const s = byState();
    press(s.draw(), `group:${ALPHA}:done`);
    expect(byKey(s.draw(), rowKey('A1'))).toBeDefined();
    press(s.draw(), `group:${ALPHA}:owner`);
    expect(byKey(s.draw(), rowKey('A5'))).toBeUndefined();
    expect(byKey(s.draw(), `more:${ALPHA}:@draft`)).toBeDefined();
  });
});

describe('the toolbar', () => {
  it('the short search placeholder fits the Desktop field in both languages; the terminal keeps the long one', () => {
    for (const lang of ['en', 'pt-BR'] as const) expect(stringsFor(lang).t('filter.searchTasksShort').length).toBeLessThanOrEqual(20);
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    panes.status({ type: 'status', plans: [alpha()], updated: '09:05', ideas: ideasView([], []) });
    panes.selectTab('p', 'plans');
    const tree = nodeOf(plansBody(terminalElements(), panes.of('p'), x, (t) => panes.change('p', t), fakeAgent()));
    expect(byKey(tree, 'search')?.props.placeholder).toBe(x.t('filter.search'));
  });

  it('one row that wraps: the search, a growing space, the state Select and «Filters» with the f key', () => {
    const tree = setUp().draw();
    const row = byKey(tree, 'search-row') as UiNode;
    expect(row.props.flexDirection).toBe('row');
    expect(row.props.flexWrap).toBe('wrap');
    expect(byKey(row, 'search')?.type).toBe('Input');
    // A graphical surface gives the Input a fixed width: the placeholder is the short one.
    expect(byKey(row, 'search')?.props.placeholder).toBe(x.t('filter.searchTasksShort'));
    expect(byKey(row, 'filter-state')?.type).toBe('Select');
    const filters = byKey(row, 'advanced') as UiNode;
    expect(filters.props.label).toBe(x.t('plans.filters'));
    expect(filters.props.hotkey).toBe('f');
    expect(row.children.some((c) => typeof c !== 'string' && c.props.flexGrow === 1)).toBe(true);
  });

  it('the state Select: All, Active and Completed, All by default; picking one applies its chips', () => {
    const s = setUp();
    const select = byKey(s.draw(), 'filter-state') as UiNode;
    expect(select.props.options).toEqual([
      { value: 'all', label: x.t('plans.showAll') },
      { value: 'active', label: x.t('plans.showActive') },
      { value: 'done', label: x.t('plans.showDone') },
    ]);
    expect(select.props.value).toBe('all');
    s.pick(s.draw(), 'filter-state', 'done');
    expect(s.panes.of('p').filters.plans.groups).toEqual(['done']);
    s.pick(s.draw(), 'filter-state', 'active');
    expect([...s.panes.of('p').filters.plans.groups].sort()).toEqual(
      ['available', 'blocked', 'draft', 'in-progress', 'invalid', 'owner'].sort(),
    );
    expect(byKey(s.draw(), 'filter-state')?.props.value).toBe('active');
    s.pick(s.draw(), 'filter-state', 'all');
    expect(s.panes.of('p').filters.plans.groups).toEqual([]);
  });

  it('chips that match no option show as Custom, and count on «Filters» with track, tier and the grouping', () => {
    const s = setUp();
    press(s.draw(), 'advanced');
    press(s.draw(), 'chip-owner');
    let tree = s.draw();
    expect(byKey(tree, 'filter-state')?.props.value).toBe('custom');
    expect((byKey(tree, 'filter-state')?.props.options as { value: string }[]).at(-1)?.value).toBe('custom');
    expect(label(tree, 'advanced')).toBe(x.t('plans.filtersOn', 1));
    // Custom names what the chips already make: picking it changes nothing.
    s.pick(tree, 'filter-state', 'custom');
    expect(s.panes.of('p').filters.plans.groups).toEqual(['owner']);
    s.pick(tree, 'filter-track', 'host');
    press(s.draw(), 'view-status');
    tree = s.draw();
    expect(label(tree, 'advanced')).toBe(x.t('plans.filtersOn', 3));
    s.pick(tree, 'filter-state', 'done');
    expect(label(s.draw(), 'advanced')).toBe(x.t('plans.filtersOn', 2));
  });

  it('typing draws again once per key', () => {
    const s = setUp();
    s.type(s.draw(), 'r');
    s.type(s.draw(), 're');
    expect(s.redraws()).toBe(2);
    const search = byKey(s.draw(), 'search');
    expect(search?.props.value).toBe('re');
    // Enter changes nothing: the list already follows the typing.
    (search?.props.onSubmit as (v: string) => void)('re');
    expect(s.redraws()).toBe(2);
  });

  it('the result line: plans and tasks shown of all, and «collapse all» plain at its right', () => {
    const s = setUp();
    expect(textOf(byKey(s.draw(), 'n-of-m') as UiNode)).toBe(x.t('plans.result', 3, 19, 19));
    expect(byKey(s.draw(), 'collapse-all')?.props.plain).toBe(true);
    expect(label(s.draw(), 'collapse-all')).toBe(x.t('panel.collapseAll'));
    s.pick(s.draw(), 'filter-state', 'done');
    expect(textOf(byKey(s.draw(), 'n-of-m') as UiNode)).toBe(x.t('plans.resultOne', 1, 19));
    expect(x.t('plans.resultOne', 1, 19)).toBe('1 plan · 1 of 19 tasks');
  });
});

describe('the filter panel', () => {
  const opened = () => {
    const s = setUp();
    press(s.draw(), 'advanced');
    return s;
  };

  it('closed by default; «Filters» and «Done» open and close it, in a card under the toolbar', () => {
    const s = setUp();
    expect(byKey(s.draw(), 'filter-panel')).toBeUndefined();
    expect(byKey(s.draw(), 'chip-owner')).toBeUndefined();
    press(s.draw(), 'advanced');
    const tree = s.draw();
    expect(byKey(tree, 'filter-panel')?.props.borderStyle).toBe('round');
    press(tree, 'filters-done');
    expect(byKey(s.draw(), 'filter-panel')).toBeUndefined();
  });

  it('a chip per state with tasks: glyph, word and count, the one off plain and dim, counted by the search', () => {
    const s = opened();
    const tree = s.draw();
    const chip = byKey(tree, 'chip-available') as UiNode;
    expect(chip.props.label).toBe(`${TASK_GLYPHS.available} free 2`);
    expect(chip.props.plain).toBe(true);
    expect(chip.props.dimColor).toBe(true);
    expect(byKey(tree, 'chip-invalid')).toBeUndefined();
    s.type(tree, 'other');
    const searched = s.draw();
    expect(label(searched, 'chip-available')).toBe(`${TASK_GLYPHS.available} free 1`);
    expect(byKey(searched, 'chip-draft')).toBeUndefined();
  });

  it('a chip on: drawn as a Button and marked; only the plans with a result, all open, only the phases with one, no blocks', () => {
    const s = opened();
    press(s.draw(), 'chip-owner');
    const tree = s.draw();
    const chip = byKey(tree, 'chip-owner') as UiNode;
    expect(chip.props.label).toBe(`${ACTIVE_MARK} ${TASK_GLYPHS.owner} on you 1`);
    expect(chip.props.plain).toBeUndefined();
    expect(chip.props.dimColor).toBeUndefined();
    expect(keysOf(tree, 'plan:')).toEqual([`plan:${ALPHA}`]);
    expect(keysOf(tree, `phase:${ALPHA}:`)).toEqual([phaseKey('phase-2')]);
    expect(keysOf(tree, `task:${ALPHA}:`)).toEqual([rowKey('A5')]);
    expect(textOf(byKey(tree, 'n-of-m') as UiNode)).toBe(x.t('plans.resultOne', 1, 19));
  });

  it('«clear» is plain and empties the filters; what the person had opened comes back', () => {
    const s = opened();
    press(s.draw(), 'chip-owner');
    expect(byKey(s.draw(), 'clear')?.props.plain).toBe(true);
    press(s.draw(), 'clear');
    const cleared = s.draw();
    expect(s.panes.of('p').filters.plans.groups).toEqual([]);
    expect(textOf(byKey(cleared, `card:${ALPHA}`) as UiNode)).toBe(`${CLOSED_MARK} alpha`);
  });

  it('a chip stays while chosen even when the search leaves it empty; nothing found says so', () => {
    const s = opened();
    press(s.draw(), 'chip-owner');
    s.type(s.draw(), 'zzz');
    const tree = s.draw();
    expect(label(tree, 'chip-owner')).toBe(`${ACTIVE_MARK} ${TASK_GLYPHS.owner} on you 0`);
    expect(textOf(byKey(tree, 'no-result') ?? '')).toBe(x.t('filter.noResult'));
  });

  it('track, tier and the grouping as two Buttons side by side; a track or tier in effect narrows the plans', () => {
    const s = opened();
    const tree = s.draw();
    expect(byKey(tree, 'filter-track')?.props.options).toEqual([
      { value: '*', label: x.t('filter.allTracks') },
      { value: 'docs', label: 'docs' },
      { value: 'host', label: 'host' },
      { value: 'panel', label: 'panel' },
    ]);
    expect((byKey(tree, 'filter-tier')?.props.options as { value: string }[]).map((o) => o.value)).toEqual(['*', 'mid', 'senior']);
    expect(label(tree, 'view-phase')).toBe(`${ACTIVE_MARK} ${x.t('filter.byPhase')}`);
    expect(label(tree, 'view-status')).toBe(x.t('filter.byState'));
    s.pick(tree, 'filter-track', 'host');
    const tracked = s.draw();
    expect(byKey(tracked, 'filter-track')?.props.value).toBe('host');
    expect(keysOf(tracked, 'plan:')).toEqual([`plan:${BETA}`]);
    s.pick(tracked, 'filter-tier', 'senior');
    expect(keysOf(s.draw(), 'plan:')).toEqual([]);
    s.pick(s.draw(), 'filter-track', '*');
    expect(keysOf(s.draw(), 'task:')).toEqual([rowKey('A4.1')]);
  });

  it('a saved track that disappeared stays selectable', () => {
    const s = setUp();
    s.panes.change('p', (st) => ({ ...st, advanced: true, filters: { ...st.filters, plans: { ...st.filters.plans, track: 'gone' } } }));
    const options = byKey(s.draw(), 'filter-track')?.props.options as { value: string }[];
    expect(options.at(-1)).toEqual({ value: 'gone', label: 'gone' });
  });

  it('«collapse all» closes every phase', () => {
    const s = setUp();
    press(s.open(), 'collapse-all');
    const tree = s.draw();
    expect(label(tree, phaseKey('phase-2'))).toBe(`${CLOSED_MARK} Reading`);
    expect(byKey(tree, rowKey('A3'))).toBeUndefined();
  });
});

describe('focus across redraws', () => {
  const WHEN = new Date(2026, 10, 17, 9, 5);
  const read = () => planView({ folder: ALPHA, name: 'alpha', status: largePlan() }, WHEN, x);
  const buttonKeys = (tree: UiNode) => byType(tree, 'Button').map((b) => b.props.key);

  it('every row keeps its key between two readings of the same plan, so the focus stays on it', () => {
    const s = setUp([read()]);
    const before = buttonKeys(s.open());
    s.panes.status({ type: 'status', plans: [read()], updated: '09:06', ideas: ideasView([], []) });
    expect(buttonKeys(s.draw())).toEqual(before);
    expect(before.length).toBeGreaterThan(PER_PAGE);
  });

  it('collapsing a phase keeps its Button and its key', () => {
    const s = setUp();
    const before = byKey(s.open(), phaseKey('phase-2'));
    press(s.draw(), phaseKey('phase-2'));
    const after = byKey(s.draw(), phaseKey('phase-2'));
    expect(after?.type).toBe('Button');
    expect(after?.props.key).toBe(before?.props.key);
  });
});
