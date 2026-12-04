import { stringsFor } from '@plan-relay/i18n';
import { parseRunJournal } from '@plan-relay/reader';
import type { PanelState, PlanView } from '@plan-relay/panel/model';
import { runReview, type RunReview } from '../data/run';
import { actionProblems, colorless, themeProblems } from '../testing/a11y';
import { JOURNAL } from '../testing/journal';
import { byKey, fakeElements, nodeOf, press, textOf, walk, type UiNode } from '../testing/ui';
import { CLOSED_MARK, OPEN_MARK } from './glyphs';
import { runKey, runReviewRows } from './run-review';
import { PaneStates } from './state';
import type { Layout } from './width';

const x = stringsFor('en');
const PLAN = '/home/dev/project/agent_plans/alpha';
const plan: PlanView = { id: PLAN, name: 'alpha', pct: 0, done: 0, total: 0, phases: [], tasks: [], parallel: [] };

const review = (): RunReview => runReview(parseRunJournal(JOURNAL, 'notes/run-2026-12-03.md'), x);

function setUp(over: (r: RunReview) => RunReview = (r) => r) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  /** `null` draws a plan that has no review. */
  const draw = (layout: Layout, r: RunReview | null = over(review())) => {
    const s: PanelState = panes.of('p');
    const rows = runReviewRows({ el: fakeElements(), x, s, layout, act: (t) => panes.change('p', t) }, plan, r ?? undefined);
    return nodeOf({ type: 'Box', props: {}, children: rows });
  };
  return { draw };
}

const keys = (tree: UiNode, prefix: string) =>
  walk(tree)
    .map((w) => w.node.props.key)
    .filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));

describe('the Last run section', () => {
  it('a plan with no journal has nothing', () => {
    expect(setUp().draw('wide', null).children).toEqual([]);
  });

  it('wide: the heading and every list open, with their counts', () => {
    const tree = setUp().draw('wide');
    expect(textOf(byKey(tree, `run-head:${PLAN}`) ?? '')).toBe(`${x.t('run.title')} · 2026-12-03 · ${x.t('journal.closed')}`);
    expect(keys(tree, 'run-section:')).toEqual(
      ['tasks', 'decisions', 'escalations', 'conflicts', 'pushes'].map((id) => `run-section:${id}:${PLAN}`),
    );
    expect(textOf(byKey(tree, `run-title:tasks:${PLAN}`) ?? '')).toBe(x.t('run.tasks', 4));
    expect(textOf(byKey(tree, `run-title:decisions:${PLAN}`) ?? '')).toBe(x.t('run.decisions', 3));
    expect(textOf(byKey(tree, `run-title:escalations:${PLAN}`) ?? '')).toBe(x.t('run.escalations', 1));
    expect(textOf(byKey(tree, `run-title:conflicts:${PLAN}`) ?? '')).toBe(x.t('run.conflicts', 1));
    expect(textOf(byKey(tree, `run-title:pushes:${PLAN}`) ?? '')).toBe(x.t('run.pendingPush', 4));
    expect(keys(tree, 'run-toggle:')).toEqual([]);
  });

  it('the result of each task, with its tier and model', () => {
    const tree = setUp().draw('wide');
    expect(textOf(byKey(tree, `run-task:0:${PLAN}`) ?? '')).toBe(`F1-01 · ${x.t('run.result-COMPLETED')} · junior · flash_lite`);
    expect(textOf(byKey(tree, `run-task:1:${PLAN}`) ?? '')).toBe(`F1-02 · ${x.t('run.result-INTERRUPTED')} · mid · flash`);
    expect(textOf(byKey(tree, `run-task:3:${PLAN}`) ?? '')).toContain(x.t('run.result-BLOCKED'));
  });

  it('a task with no tier and no model says only its result', () => {
    const tree = setUp((r) => ({
      ...r,
      tasks: [{ taskId: 'F9-01', result: 'UNKNOWN', resultLabel: x.t('run.result-UNKNOWN'), tier: null, model: null }],
    })).draw('wide');
    expect(textOf(byKey(tree, `run-task:0:${PLAN}`) ?? '')).toBe(`F9-01 · ${x.t('run.result-UNKNOWN')}`);
  });

  it('the decisions with their review state, shown only; a note comes under the text', () => {
    const tree = setUp((r) => ({
      ...r,
      view: {
        ...r.view,
        decisions: r.view.decisions.map((d, i) => (i === 0 ? { ...d, reviewStatus: 'needs-review', reviewNote: 'check cost' } : d)),
      },
    })).draw('wide');
    const first = r0(tree);
    expect(textOf(first)).toContain(`F1-01 · ${x.t('run.review-needs-review')}`);
    expect(textOf(first)).toContain('check cost');
    const other = walk(tree).find((w) => String(w.node.props.key).startsWith('run-decision-head:') && textOf(w.node).includes('F1-02'));
    expect(textOf(other?.node ?? '')).toBe(`F1-02 · ${x.t('run.review-pending')}`);
    expect(keys(tree, 'run-decision-note:')).toHaveLength(1);
    // Nothing in the section is a button that changes the review.
    expect(keys(tree, 'run-decision').filter((k) => /approve|flag/.test(k))).toEqual([]);
  });

  it('an escalation, a conflict with its branch and the commits to push', () => {
    const tree = setUp().draw('wide');
    expect(textOf(byKey(tree, `run-escalation:0:${PLAN}`) ?? '')).toContain('F1-02 · ');
    expect(textOf(byKey(tree, `run-conflict:0:${PLAN}`) ?? '')).toContain(`F1-03 · ${x.t('run.branch', 'wf-f1-03')} — `);
    expect(textOf(byKey(tree, `run-push:0:${PLAN}`) ?? '')).toBe('a1b2c3d (F1-01)');
  });

  it('a conflict with no branch, and a commit with a message', () => {
    const tree = setUp((r) => ({
      ...r,
      view: {
        ...r.view,
        conflicts: [{ taskId: 'F2-01', branch: null, commits: [], files: [], detail: 'clash', timestamp: null, line: 1 }],
        pendingPush: { ...r.view.pendingPush, commits: [{ hash: 'abc1234', repo: null, message: 'Add it', raw: 'abc1234' }] },
      },
    })).draw('wide');
    expect(textOf(byKey(tree, `run-conflict:0:${PLAN}`) ?? '')).toBe('F2-01 — clash');
    expect(textOf(byKey(tree, `run-push:0:${PLAN}`) ?? '')).toBe('abc1234 — Add it');
  });

  it('a list with nothing in it is left out, and a journal with nothing at all keeps only its heading', () => {
    const empty = setUp((r) => ({
      ...r,
      tasks: [],
      escalations: [],
      view: { ...r.view, decisions: [], conflicts: [], pendingPush: { branch: null, count: 0, commits: [], rawLines: [] } },
    })).draw('wide');
    expect(keys(empty, 'run-section:')).toEqual([]);
    expect(byKey(empty, `run-head:${PLAN}`)).toBeDefined();
  });

  it('a journal with no date is named by its file, and an open run says so', () => {
    const tree = setUp((r) => ({ ...r, view: { ...r.view, date: null, open: true, statusLabel: x.t('journal.open') } })).draw('wide');
    expect(textOf(byKey(tree, `run-head:${PLAN}`) ?? '')).toBe(`${x.t('run.title')} · notes/run-2026-12-03.md · ${x.t('journal.open')}`);
  });

  it('narrow: every list collapsed behind a Button with its count; pressing one opens it, pressing again closes it', () => {
    const s = setUp();
    const closed = s.draw('narrow');
    expect(keys(closed, 'run-title:')).toEqual([]);
    expect(byKey(closed, `run-toggle:tasks:${PLAN}`)?.props.label).toBe(`${CLOSED_MARK} ${x.t('run.tasks', 4)}`);
    expect(keys(closed, 'run-task:')).toEqual([]);
    press(closed, `run-toggle:tasks:${PLAN}`);
    const opened = s.draw('narrow');
    expect(byKey(opened, `run-toggle:tasks:${PLAN}`)?.props.label).toBe(`${OPEN_MARK} ${x.t('run.tasks', 4)}`);
    expect(keys(opened, 'run-task:')).toHaveLength(4);
    expect(keys(opened, 'run-decision-head:')).toEqual([]);
    press(opened, `run-toggle:tasks:${PLAN}`);
    expect(keys(s.draw('narrow'), 'run-task:')).toEqual([]);
  });

  it('the lists open under a key of their own, so the plan phases and groups are untouched', () => {
    expect(runKey(PLAN)).not.toBe(PLAN);
    const s = setUp();
    press(s.draw('narrow'), `run-toggle:decisions:${PLAN}`);
    expect(keys(s.draw('narrow'), 'run-decision-head:').length).toBeGreaterThan(0);
  });

  it('passes the accessibility checks in both layouts: no color alone, every button named and focusable', () => {
    for (const layout of ['wide', 'narrow'] as const) {
      const tree = setUp().draw(layout);
      expect(actionProblems(tree)).toEqual([]);
      expect(themeProblems(tree)).toEqual([]);
      expect(textOf(colorless(tree))).toContain(x.t('run.title'));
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
