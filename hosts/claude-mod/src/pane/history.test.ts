import { stringsFor } from '@plan-relay/i18n';
import {
  historyView,
  ideasView,
  minutesText,
  shortDuration,
  summaryScreenView,
  type HistoryCardView,
  type HistoryInput,
  type HistoryView,
  type PlanView,
  type SummaryScreenView,
} from '@plan-relay/panel/model';
import type { CommandRunArgs } from '../mod-api';
import { fakeAgent } from '../testing/agent';
import { byKey, fakeElements, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { clearActionState } from './action-state';
import { archiveKey, historyBody, type HistoryModel } from './history';
import { PaneStates } from './state';

const x = stringsFor('en');
const DONE = '/home/dev/project/agent_plans/finished';
const GAMMA = '/home/dev/project/agent_plans/_archive/gamma';
const DELTA = '/home/dev/project/agent_plans/_archive/delta';

const finished: PlanView = { id: DONE, name: 'finished', pct: 100, done: 1, total: 1, phases: [], tasks: [], parallel: [], state: 'done' };

const CARD: HistoryCardView = {
  id: GAMMA,
  name: 'gamma',
  started: '2026-11-01T10:00Z',
  finished: '2026-11-20T18:00Z',
  archived: '2026-11-21T09:00Z',
  duration: 90,
  tasksDone: 9,
  tasksCancelled: 1,
  tasksAbandoned: 2,
  subtasks: 3,
  escalations: 1,
  runs: 4,
  tokens: 120000,
  pr: 'https://example.com/pull/7',
  phases: [{ phase: 0, started: '2026-11-01T10:00Z', finished: '2026-11-10T12:00Z' }],
};

const BARE: HistoryCardView = {
  ...CARD,
  id: DELTA,
  name: 'delta',
  started: null,
  finished: null,
  archived: null,
  duration: null,
  tasksCancelled: 0,
  tasksAbandoned: 0,
  subtasks: 0,
  escalations: 0,
  runs: 0,
  tokens: 0,
  pr: null,
  phases: [],
};

const HISTORY: HistoryInput[] = [
  { folder: GAMMA, name: 'gamma', summary: null, narrative: 'The store landed.' },
  { folder: DELTA, name: 'delta', summary: null, narrative: '' },
];

/** A model that gives the view and the screens the test sets, and records what it was asked. */
function fakeModel(view: HistoryView, screens: Record<string, SummaryScreenView> = {}) {
  const asked: { plans: readonly PlanView[]; history: readonly HistoryInput[] }[] = [];
  const model: HistoryModel = {
    historyView: (plans, history) => {
      asked.push({ plans, history });
      return view;
    },
    summaryScreenView: (_history, folder) => screens[folder],
  };
  return { model, asked };
}

/** `history` null: a reading with no `history` at all, as a host that does not read the archive sends. */
function setUp(model: HistoryModel, plans: PlanView[] = [finished], history: HistoryInput[] | null = HISTORY) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status({ type: 'status', plans, updated: '09:05', ideas: ideasView([], []), ...(history ? { history } : {}) });
  panes.selectTab('p', 'history');
  const runs: CommandRunArgs[] = [];
  let redraws = 0;
  const agent = fakeAgent({
    run: async (a) => {
      runs.push(a);
      return {};
    },
    redraw: () => (redraws += 1),
  });
  const draw = () => nodeOf(historyBody(fakeElements(), panes.of('p'), x, (t) => panes.change('p', t), agent, model));
  return { panes, draw, runs, redraws: () => redraws };
}

const text = (tree: UiNode, key: string) => textOf(byKey(tree, key) ?? '');
const settle = () => new Promise((done) => setTimeout(done, 0));

describe('the History list', () => {
  beforeEach(() => clearActionState());

  it('before the first read, nothing', () => {
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    const tree = nodeOf(
      historyBody(fakeElements(), panes.of('p'), x, () => undefined, fakeAgent(), fakeModel({ toArchive: [], archived: [] }).model),
    );
    expect(tree.children).toEqual([]);
  });

  it('draws from the panel model, with the plans and the archived plans of the reading', () => {
    const { model, asked } = fakeModel({ toArchive: [], archived: [] });
    setUp(model).draw();
    expect(asked).toEqual([{ plans: [finished], history: HISTORY }]);
  });

  it('a reading with no archive asks the model with an empty history', () => {
    const { model, asked } = fakeModel({ toArchive: [], archived: [] });
    setUp(model, [finished], null).draw();
    expect(asked[0]?.history).toEqual([]);
  });

  it('nothing to archive and nothing archived: one line that says so', () => {
    const tree = setUp(fakeModel({ toArchive: [], archived: [] }).model).draw();
    expect(text(tree, 'history-empty')).toBe(x.t('history.empty'));
    expect(byKey(tree, 'history-card:to-archive')).toBeUndefined();
  });

  it('the done plans to archive lead, in a card of their own, each with «Archive» named for its plan', () => {
    const tree = setUp(fakeModel({ toArchive: [finished], archived: [CARD] }).model).draw();
    const list = byKey(tree, 'history') as UiNode;
    expect(list.children.map((c) => (typeof c === 'string' ? c : c.props.key))).toEqual([
      'history-card:to-archive',
      'history-card:archived',
    ]);
    expect(text(tree, 'history-title:to-archive')).toBe(x.t('history.toArchive', 1));
    expect(text(tree, `to-archive-name:${DONE}`)).toContain('finished');
    const button = byKey(tree, archiveKey(DONE));
    expect(button?.props.label).toBe(x.t('history.archiveLabel', 'finished'));
    expect(textOf(button as UiNode)).toBe(x.t('history.archiveLabel', 'finished'));
  });

  it('«Archive» runs the archive skill with the plan, and its state takes the button’s place', async () => {
    const s = setUp(fakeModel({ toArchive: [finished], archived: [] }).model);
    press(s.draw(), archiveKey(DONE));
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]?.command).toMatch(/archive$/);
    expect(s.runs[0]?.args).toBe('finished');
    expect(byKey(s.draw(), archiveKey(DONE))).toBeUndefined();
    await settle();
    expect(s.redraws()).toBeGreaterThan(0);
    expect(byKey(s.draw(), 'history-card:archived')).toBeUndefined();
  });

  it('an archived plan is a line with the day it was archived and the tasks done; one with no date says only the tasks', () => {
    const tree = setUp(fakeModel({ toArchive: [], archived: [CARD, BARE] }).model).draw();
    expect(text(tree, 'history-title:archived')).toBe(x.t('history.archivedSection', 2));
    expect(byKey(tree, 'history-card:to-archive')).toBeUndefined();
    expect(text(tree, `line:history-line:${GAMMA}`)).toContain(`${x.t('history.archivedOn', '2026-11-21')} · ${x.t('history.tasks', 9)}`);
    expect(text(tree, `line:history-line:${DELTA}`)).toContain(x.t('history.tasks', 9));
    expect(text(tree, `line:history-line:${DELTA}`)).not.toContain(x.t('history.archivedOn', ''));
  });

  it('below an archived plan’s line, its duration, its tokens and the link of its pull request; a bare one has none', () => {
    const tree = setUp(fakeModel({ toArchive: [], archived: [CARD, BARE] }).model).draw();
    expect(text(tree, `history-facts:${GAMMA}`)).toBe(
      `${x.t('history.duration')}: ${shortDuration(90, x)} · ${x.t('history.tokens', '120,000')}`,
    );
    expect(byKey(tree, `history-pr:${GAMMA}`)?.props.text).toBe(`[${x.t('history.pr')}](https://example.com/pull/7)`);
    expect(byKey(tree, `history-facts:${DELTA}`)).toBeUndefined();
    expect(byKey(tree, `history-pr:${DELTA}`)).toBeUndefined();
  });

  it('pressing an archived plan opens its summary screen in place of the list', () => {
    const screens = { [GAMMA]: { card: CARD, narrative: 'The store landed.' } };
    const s = setUp(fakeModel({ toArchive: [], archived: [CARD] }, screens).model);
    press(s.draw(), `history-line:${GAMMA}`);
    expect(s.panes.of('p').summary).toBe(GAMMA);
    const tree = s.draw();
    expect(byKey(tree, 'history')).toBeUndefined();
    expect(byKey(tree, 'summary')).toBeDefined();
  });

  it('a summary the model no longer has gives the list back', () => {
    const s = setUp(fakeModel({ toArchive: [], archived: [CARD] }).model);
    press(s.draw(), `history-line:${GAMMA}`);
    expect(byKey(s.draw(), 'history')).toBeDefined();
  });
});

describe('the summary screen', () => {
  const open = (screen: SummaryScreenView) => {
    const s = setUp(fakeModel({ toArchive: [], archived: [screen.card] }, { [screen.card.id]: screen }).model);
    press(s.draw(), `history-line:${screen.card.id}`);
    return s;
  };

  it('«Back to History» takes the focus and closes it back to the list', () => {
    const s = open({ card: CARD, narrative: 'The store landed.' });
    const back = byKey(s.draw(), 'summary-back');
    expect(back?.props.autoFocus).toBe(true);
    expect(back?.props.label).toBe(`‹ ${x.t('history.summaryBack')}`);
    press(s.draw(), 'summary-back');
    expect(s.panes.of('p').summary).toBeUndefined();
    expect(byKey(s.draw(), 'history')).toBeDefined();
  });

  it('closing it hands the focus back to the line of the plan it showed, on the next draw only', () => {
    const s = open({ card: CARD, narrative: 'The store landed.' });
    expect(byKey(s.draw(), `history-line:${GAMMA}`)).toBeUndefined();
    press(s.draw(), 'summary-back');
    expect(byKey(s.draw(), `history-line:${GAMMA}`)?.props.autoFocus).toBe(true);
    expect(byKey(s.draw(), `history-line:${GAMMA}`)?.props.autoFocus).toBeUndefined();
  });

  it('says the dates, the duration, the counts, the tokens, the pull request, the phases and the narrative', () => {
    const tree = open({ card: CARD, narrative: 'The store **landed**.' }).draw();
    expect(text(tree, 'summary-title')).toBe(x.t('history.summaryTitle', 'gamma'));
    // The dates as the panel writes them, and the duration with no «ago»: it is a length, not a time before now.
    expect(text(tree, 'summary-archived')).toBe(x.t('history.archivedOn', '2026-11-21 09:00 UTC'));
    expect(text(tree, 'summary-fact:started')).toBe(`${x.t('history.started')}2026-11-01 10:00 UTC`);
    expect(text(tree, 'summary-fact:finished')).toBe(`${x.t('history.finished')}2026-11-20 18:00 UTC`);
    expect(text(tree, 'summary-fact:duration')).toBe(`${x.t('history.duration')}${shortDuration(90, x)}`);
    expect(text(tree, 'summary-fact:duration')).not.toContain(minutesText(90, x));
    expect(text(tree, 'summary-counts')).toBe(
      [
        x.t('history.tasks', 9),
        x.t('history.cancelled', 1),
        x.t('history.abandoned', 2),
        x.t('history.subtasks', 3),
        x.t('history.escalations', 1),
        x.t('history.runs', 4),
      ].join(' · '),
    );
    expect(text(tree, 'summary-tokens')).toBe(x.t('history.tokens', '120,000'));
    expect(byKey(tree, 'summary-pr')?.props.text).toBe(`[${x.t('history.pr')}](https://example.com/pull/7)`);
    expect(text(tree, 'summary-title:phases')).toBe(x.t('history.phases'));
    expect(text(tree, 'summary-phase:0')).toBe(x.t('history.phase', 0, '2026-11-01 10:00 UTC', '2026-11-10 12:00 UTC'));
    expect(text(tree, 'summary-title:narrative')).toBe(x.t('history.summaryNarrative'));
    expect(byKey(tree, 'summary-narrative')?.props.text).toBe('The store **landed**.');
  });

  it('a bare summary leaves out what it lacks, and an empty narrative says the summary has no text yet', () => {
    const tree = open({ card: BARE, narrative: '' }).draw();
    for (const key of [
      'summary-archived',
      'summary-fact:started',
      'summary-fact:finished',
      'summary-fact:duration',
      'summary-tokens',
      'summary-pr',
      'summary-title:phases',
    ])
      expect(byKey(tree, key)).toBeUndefined();
    expect(text(tree, 'summary-counts')).toBe(x.t('history.tasks', 9));
    expect(text(tree, 'summary-empty')).toBe(x.t('history.summaryEmpty'));
    expect(byKey(tree, 'summary-narrative')).toBeUndefined();
  });
});

describe('the panel model behind the tab', () => {
  it('the model the shell gives the tab is the panel’s own', () => {
    const view = historyView([finished], HISTORY);
    const tree = setUp({ historyView, summaryScreenView }).draw();
    // Whatever the panel model puts in History, the tab draws it: the cards it gives, or the line of an empty History.
    if (view.toArchive.length === 0 && view.archived.length === 0) expect(text(tree, 'history-empty')).toBe(x.t('history.empty'));
    else expect(byKey(tree, 'history')?.children.length).toBeGreaterThan(0);
  });
});
