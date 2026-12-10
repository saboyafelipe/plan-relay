import { stringsFor } from '@plan-relay/i18n';
import { parseRunJournal } from '@plan-relay/reader';
import type { PanelState, PlanView } from '@plan-relay/panel/model';
import { runReview, type RunReview } from '../data/run';
import { actionProblems, colorless, themeProblems } from '../testing/a11y';
import { fakeAgent } from '../testing/agent';
import { JOURNAL } from '../testing/journal';
import { byKey, fakeElements, nodeOf, press, textOf, walk, type UiNode } from '../testing/ui';
import { clearActionState } from './action-state';
import { drawn, returnFocusTo } from './confirm';
import { CLOSED_MARK, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import { LINE_KEY_PREFIX } from './pieces';
import { runKey, runReviewRows } from './run-review';
import { PaneStates } from './state';

const x = stringsFor('en');
const PLAN = '/home/dev/project/agent_plans/alpha';
const plan: PlanView = { id: PLAN, name: 'alpha', pct: 0, done: 0, total: 0, phases: [], tasks: [], parallel: [] };

const review = (): RunReview => runReview(parseRunJournal(JOURNAL, 'notes/run-2026-12-03.md'), x);

function setUp(over: (r: RunReview) => RunReview = (r) => r, surface: 'desktop' | 'terminal' = 'terminal') {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  const submitted: string[] = [];
  const agent = fakeAgent({
    surface,
    submit: async (p) => {
      submitted.push(p.text);
      return {};
    },
  });
  /** `null` draws a plan that has no review. */
  const draw = (r: RunReview | null = over(review())) => {
    const s: PanelState = panes.of('p');
    const rows = runReviewRows({ el: fakeElements(), x, s, act: (t) => panes.change('p', t), agent }, plan, r ?? undefined);
    return nodeOf({ type: 'Box', props: {}, children: rows });
  };
  /** Draws with the section open, as a person who pressed its row would see it. */
  const drawOpen = () => {
    panes.change('p', (s) => ({ ...s, openPhases: { ...s.openPhases, [runKey(PLAN)]: ['run'] } }));
    return draw();
  };
  return { draw, drawOpen, submitted };
}

const keys = (tree: UiNode, prefix: string) =>
  walk(tree)
    .map((w) => w.node.props.key)
    .filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));

const toggle = `run-toggle:${PLAN}`;
const settle = () => new Promise((done) => setTimeout(done, 0));

describe('the Last run section', () => {
  beforeEach(() => clearActionState());

  it('a plan with no journal has nothing', () => {
    expect(setUp().draw(null).children).toEqual([]);
  });

  it('closed, it is one section row: the date and state in the title, what the run gained at the right', () => {
    const tree = setUp().draw();
    const row = byKey(tree, toggle);
    expect(row?.props.label).toBe(`${CLOSED_MARK} ${x.t('run.section', '2026-12-03', x.t('journal.closed'))}`);
    expect(textOf(byKey(tree, `${LINE_KEY_PREFIX}${toggle}`) ?? '')).toContain(
      [x.t('run.gained', 2), x.t('run.toReview', 3), x.t('run.escalated', 1)].join(' · '),
    );
    expect(keys(tree, 'run-task:')).toEqual([]);
    expect(byKey(tree, `run-body:${PLAN}`)).toBeUndefined();
  });

  it('a run that gained nothing has no text at the right', () => {
    const tree = setUp((r) => ({
      ...r,
      tasks: [],
      escalations: [],
      view: { ...r.view, pendingDecisionsCount: 0, needsReviewDecisionsCount: 0 },
    })).draw();
    expect(textOf(byKey(tree, `${LINE_KEY_PREFIX}${toggle}`) ?? '')).toBe(
      `${CLOSED_MARK} ${x.t('run.section', '2026-12-03', x.t('journal.closed'))}`,
    );
  });

  it('open, the summary line says the tasks run, the escalations and the commits to push', () => {
    const tree = setUp().drawOpen();
    expect(byKey(tree, toggle)?.props.label).toBe(`${OPEN_MARK} ${x.t('run.section', '2026-12-03', x.t('journal.closed'))}`);
    // Four journal entries, but F1-02 was relaunched: three tasks ran.
    expect(textOf(byKey(tree, `run-recap:${PLAN}`) ?? '')).toBe(
      [x.t('run.ran', 3), x.t('run.escalated', 1), x.t('run.toPush', 4)].join(' · '),
    );
    expect(x.t('run.ran', 3)).toBe('3 tasks run');
  });

  it('a relaunched task, twice in the journal, counts once in the tasks run and in what the run gained', () => {
    const relaunched = setUp((r) => ({ ...r, tasks: [...r.tasks, ...r.tasks.slice(0, 1)] }));
    const closed = relaunched.draw();
    expect(textOf(byKey(closed, `${LINE_KEY_PREFIX}${toggle}`) ?? '')).toContain(x.t('run.gained', 2));
    const open = relaunched.drawOpen();
    expect(keys(open, 'run-task:')).toHaveLength(5);
    expect(textOf(byKey(open, `run-recap:${PLAN}`) ?? '')).toBe(
      [x.t('run.ran', 3), x.t('run.escalated', 1), x.t('run.toPush', 4)].join(' · '),
    );
  });

  it('the result of each task is a line with its glyph, ID, tier and model, and the result at the right', () => {
    const tree = setUp().drawOpen();
    const first = textOf(byKey(tree, `${LINE_KEY_PREFIX}run-task:0:${PLAN}`) ?? '');
    expect(first).toContain(`${TASK_GLYPHS.done} F1-01 junior · flash_lite`);
    expect(first).toContain(x.t('run.result-COMPLETED'));
    expect(textOf(byKey(tree, `${LINE_KEY_PREFIX}run-task:1:${PLAN}`) ?? '')).toContain(`${TASK_GLYPHS['in-progress']} F1-02 mid · flash`);
    expect(textOf(byKey(tree, `${LINE_KEY_PREFIX}run-task:3:${PLAN}`) ?? '')).toContain(x.t('run.result-BLOCKED'));
    expect(keys(tree, 'run-task:')).toHaveLength(4);
  });

  it('pressing a task line changes nothing: the section is read only', () => {
    const s = setUp();
    const before = JSON.stringify(textOf(s.drawOpen()));
    press(s.drawOpen(), `run-task:0:${PLAN}`);
    expect(JSON.stringify(textOf(s.draw()))).toBe(before);
  });

  it('a task with no tier and no model says only its ID and its result', () => {
    const tree = setUp((r) => ({
      ...r,
      tasks: [{ taskId: 'F9-01', result: 'UNKNOWN', resultLabel: x.t('run.result-UNKNOWN'), tier: null, model: null }],
    })).drawOpen();
    const line = textOf(byKey(tree, `${LINE_KEY_PREFIX}run-task:0:${PLAN}`) ?? '');
    expect(line).toContain('F9-01');
    expect(line).toContain(x.t('run.result-UNKNOWN'));
    expect(line).not.toContain(' · ');
  });

  it('the decisions carry their review state at the right, shown only; a note comes under the text', () => {
    const tree = setUp((r) => ({
      ...r,
      view: {
        ...r.view,
        decisions: r.view.decisions.map((d, i) => (i === 0 ? { ...d, reviewStatus: 'needs-review', reviewNote: 'check cost' } : d)),
      },
    })).drawOpen();
    const first = r0(tree);
    expect(textOf(first)).toContain('F1-01 — ');
    expect(textOf(first)).toContain(x.t('run.review-needs-review'));
    expect(textOf(first)).toContain('check cost');
    const other = walk(tree).find((w) => String(w.node.props.key).startsWith('run-decision-head:') && textOf(w.node).includes('F1-02'));
    expect(textOf(other?.node ?? '')).toContain(x.t('run.review-pending'));
    expect(keys(tree, 'run-decision-note:')).toHaveLength(1);
    // Nothing in the section is a button that changes the review.
    expect(keys(tree, 'run-decision').filter((k) => /approve|flag/.test(k))).toEqual([]);
  });

  it('an escalation, a conflict with its branch and the commits to push', () => {
    const tree = setUp().drawOpen();
    expect(textOf(byKey(tree, `run-escalation:0:${PLAN}`) ?? '')).toContain('F1-02 · ');
    expect(textOf(byKey(tree, `run-conflict:0:${PLAN}`) ?? '')).toContain(`F1-03 · ${x.t('run.branch', 'wf-f1-03')} — `);
    expect(textOf(byKey(tree, `run-push:0:${PLAN}`) ?? '')).toBe('a1b2c3d (F1-01)');
    expect(textOf(byKey(tree, `run-title:conflicts:${PLAN}`) ?? '')).toBe(x.t('run.conflicts', 1));
  });

  it('a conflict with no branch, and a commit with a message', () => {
    const tree = setUp((r) => ({
      ...r,
      view: {
        ...r.view,
        conflicts: [{ taskId: 'F2-01', branch: null, commits: [], files: [], detail: 'clash', timestamp: null, line: 1 }],
        pendingPush: { ...r.view.pendingPush, commits: [{ hash: 'abc1234', repo: null, message: 'Add it', raw: 'abc1234' }] },
      },
    })).drawOpen();
    expect(textOf(byKey(tree, `run-conflict:0:${PLAN}`) ?? '')).toBe('F2-01 — clash');
    expect(textOf(byKey(tree, `run-push:0:${PLAN}`) ?? '')).toBe('abc1234 — Add it');
  });

  it('two commits to push: one line each, hash and message', () => {
    const commits = [
      { hash: 'd4e5f6a', repo: null, message: 'Add style tokens and base layout', raw: 'd4e5f6a Add style tokens and base layout' },
      { hash: '7f8e9d0', repo: null, message: 'Render the recipe page skeleton', raw: '7f8e9d0 Render the recipe page skeleton' },
    ];
    const tree = setUp((r) => ({ ...r, view: { ...r.view, pendingPush: { ...r.view.pendingPush, commits } } })).drawOpen();
    expect(textOf(byKey(tree, `run-push:0:${PLAN}`) ?? '')).toBe('d4e5f6a — Add style tokens and base layout');
    expect(textOf(byKey(tree, `run-push:1:${PLAN}`) ?? '')).toBe('7f8e9d0 — Render the recipe page skeleton');
  });

  it('a list with nothing in it is left out, and a journal with nothing at all keeps only its row', () => {
    const empty = setUp((r) => ({
      ...r,
      tasks: [],
      escalations: [],
      view: { ...r.view, decisions: [], conflicts: [], pendingPush: { branch: null, count: 0, commits: [], rawLines: [] } },
    })).drawOpen();
    expect(keys(empty, 'run-title:')).toEqual([]);
    expect(byKey(empty, `run-recap:${PLAN}`)).toBeUndefined();
    expect(byKey(empty, toggle)).toBeDefined();
  });

  it('a journal with no date is named by its file, and an open run says so', () => {
    const tree = setUp((r) => ({ ...r, view: { ...r.view, date: null, open: true, statusLabel: x.t('journal.open') } })).draw();
    expect(byKey(tree, toggle)?.props.label).toBe(`${CLOSED_MARK} ${x.t('run.section', 'notes/run-2026-12-03.md', x.t('journal.open'))}`);
  });

  it('starts closed on every width; pressing the row opens it and pressing again closes it', () => {
    const s = setUp();
    const closed = s.draw();
    expect(byKey(closed, toggle)?.props.label?.toString().startsWith(CLOSED_MARK)).toBe(true);
    press(closed, toggle);
    const opened = s.draw();
    expect(byKey(opened, toggle)?.props.label?.toString().startsWith(OPEN_MARK)).toBe(true);
    expect(keys(opened, 'run-task:')).toHaveLength(4);
    press(opened, toggle);
    expect(keys(s.draw(), 'run-task:')).toEqual([]);
  });

  it('opens under a key of its own, so the plan phases and groups are untouched', () => {
    expect(runKey(PLAN)).not.toBe(PLAN);
  });

  it('the graph and run summary buttons exist on the Desktop only', () => {
    expect(keys(setUp().drawOpen(), 'run-graph:')).toEqual([]);
    expect(keys(setUp().drawOpen(), 'run-summary:')).toEqual([]);
    const tree = setUp(undefined, 'desktop').drawOpen();
    expect(byKey(tree, `run-graph:${PLAN}`)?.props.label).toBe(x.t('mod.screenGraph'));
    expect(byKey(tree, `run-summary:${PLAN}`)?.props.label).toBe(x.t('mod.screenRunSummary'));
  });

  it('pressing a button asks the agent for that screen, and its state takes the place of the buttons', async () => {
    const s = setUp(undefined, 'desktop');
    press(s.drawOpen(), `run-graph:${PLAN}`, 'desktop');
    await settle();
    expect(s.submitted).toHaveLength(1);
    expect(s.submitted[0]).toContain('alpha');
    const after = s.draw();
    expect(byKey(after, `run-graph:${PLAN}`)).toBeUndefined();
    expect(byKey(after, `action-state:run-graph:${PLAN}`)).toBeDefined();
    expect(textOf(byKey(after, 'action-state-text') ?? '')).toContain(x.t('action.sent'));
  });

  it('dismissing the state of a button hands the focus back to it, once', () => {
    returnFocusTo(`run-summary:${PLAN}`);
    const tree = setUp(undefined, 'desktop').drawOpen();
    drawn();
    expect(byKey(tree, `run-summary:${PLAN}`)?.props.autoFocus).toBe(true);
    expect(byKey(tree, `run-graph:${PLAN}`)?.props.autoFocus).toBeUndefined();
  });

  it('passes the accessibility checks closed and open: no color alone, every button named and focusable', () => {
    for (const drawn of [() => setUp().draw(), () => setUp().drawOpen(), () => setUp(undefined, 'desktop').drawOpen()]) {
      const tree = drawn();
      expect(actionProblems(tree)).toEqual([]);
      expect(themeProblems(tree)).toEqual([]);
      expect(textOf(colorless(tree))).toContain(x.t('run.section', '2026-12-03', x.t('journal.closed')));
    }
  });
});

/** The decision of the first heading in the tree. */
function r0(tree: UiNode): UiNode {
  const head = walk(tree).find((w) => String(w.node.props.key).startsWith('run-decision-head:'));
  const box = head?.ancestors.at(-1);
  if (box === undefined) throw new Error('no decision drawn');
  return box;
}
