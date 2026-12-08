// The action buttons as the person meets them in the pane: where each one is, the command it runs through the host's
// `run` closure, the copy through `copy`, the two inline confirmations, and the notice an action can end in.
import { stringsFor } from '@plan-relay/i18n';
import {
  ABANDONED_BLOCK,
  DONE_BLOCK,
  ideasView,
  pageKey,
  planView,
  screenPrompt,
  type PlanView,
  type StatusMessage,
  type TaskGroup,
} from '@plan-relay/panel/model';
import { largePlan } from '@plan-relay/panel/testing';
import type { CommandRunArgs, PromptSubmitArgs, Surface, UiCopyArgs, UiCopyResult } from '../mod-api';
import { fakeAgent } from '../testing/agent';
import { settle } from '../testing/clock';
import { byKey, byType, fakeElements, isInside, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { dropConfirmation } from './confirm';
import { clearActionState, DROPPED_GLYPH, SENT_GLYPH } from './action-state';
import { clearNotice } from './notice';
import { shell, type ShellActions } from './shell';
import { PaneStates } from './state';

const x = stringsFor('en');
const WHEN = new Date(2026, 10, 17, 9, 5);
const ROOT = '/home/dev/project/agent_plans';
const BIG = `${ROOT}/big`;

function status(runOpen: boolean): StatusMessage {
  const view = planView({ folder: `${ROOT}/big`, name: 'big', status: largePlan() }, WHEN, x);
  const big: PlanView = runOpen ? { ...view, runOpen: true, log: 'runs/run-1.md' } : { ...view, runOpen: false };
  const broken = planView({ folder: `${ROOT}/broken`, name: 'broken', error: { code: 'notJson', args: ['plan.json', 'x'] } }, WHEN, x);
  const ideas = ideasView(
    [
      { file: 'agent_plans/_ideas/a.md', slug: 'a', title: 'A', status: 'open', openQuestions: 1, plan: null },
      { file: 'agent_plans/_ideas/b.md', slug: 'b', title: 'B', status: 'ready', openQuestions: 0, plan: null },
      { file: 'agent_plans/_ideas/c.md', slug: 'c', title: 'C', status: 'refining', openQuestions: null, plan: null },
      { file: 'agent_plans/_ideas/d.md', slug: 'd', title: 'D', status: 'mapped', openQuestions: 0, plan: 'big' },
    ],
    [],
  );
  return { type: 'status', plans: [broken, big], updated: '09:05', ideas };
}

function setUp({
  runOpen = false,
  runFails,
  surface = 'terminal',
  submitFails,
  submitDrop,
}: { runOpen?: boolean; runFails?: Error; surface?: Surface; submitFails?: Error; submitDrop?: string } = {}) {
  // What a pane confirms and its notice live in the modules: each test starts with neither.
  dropConfirmation();
  clearNotice();
  clearActionState();
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.status(status(runOpen));
  const prompts: CommandRunArgs[] = [];
  const submits: PromptSubmitArgs[] = [];
  const copies: UiCopyArgs[] = [];
  let copied: UiCopyResult = { isCopied: true };
  const redraws = { count: 0 };
  const actions: ShellActions = {
    selectTab: (tab) => panes.selectTab('p', tab),
    refresh: () => undefined,
    act: (transition) => panes.change('p', transition),
    details: panes.details('p'),
    ideaDetails: panes.ideaDetails('p'),
    agent: {
      ...fakeAgent(),
      run: async (input) => {
        prompts.push(input);
        if (runFails) throw runFails;
        return {};
      },
      copy: async (args) => {
        copies.push(args);
        return copied;
      },
      redraw: () => redraws.count++,
      submit: async (input) => {
        submits.push(input);
        if (submitFails) throw submitFails;
        return submitDrop === undefined ? {} : { drop: submitDrop };
      },
      surface,
    },
  };
  const draw = () => nodeOf(shell(fakeElements(), panes.of('p'), x, actions));
  const big = panes.of('p').last?.plans.find((p) => p.name === 'big') as PlanView;
  const taskOf = (group: TaskGroup) => big.tasks.find((t) => t.group === group)?.id as string;
  /** Opens the detail of `id` below its line: the card open, its phase open, its page shown; the detail opened before closes. */
  let opened: string | undefined;
  const openTask = (id: string) => {
    const phase = big.tasks.find((t) => t.id === id)?.phase as string;
    panes.change('p', (st) => ({
      ...st,
      tab: 'plans',
      expanded: [big.id],
      openPhases: { [big.id]: [phase, DONE_BLOCK, ABANDONED_BLOCK] },
      pages: { ...st.pages, [pageKey(big.id, phase)]: big.tasks.length },
    }));
    const details = panes.details('p');
    if (opened !== undefined && details.has({ plan: big.id, id: opened })) details.toggle({ plan: big.id, id: opened });
    if (!details.has({ plan: big.id, id })) details.toggle({ plan: big.id, id });
    opened = id;
  };
  /** The key of the footer of the detail open. */
  const footer = () => `task-actions:${big.id}:${opened}`;
  const openIdea = (slug: string) => {
    panes.change('p', (st) => ({ ...st, tab: 'ideas' }));
    const id = `agent_plans/_ideas/${slug}.md`;
    if (!panes.ideaDetails('p').has(id)) panes.ideaDetails('p').toggle(id);
  };
  const notCopied = (reason: string) => {
    copied = { isCopied: false, reason };
  };
  return { panes, draw, prompts, submits, copies, redraws, big, taskOf, openTask, openIdea, notCopied, footer };
}

/** Each command run, as the person would type it. */
const texts = (prompts: readonly CommandRunArgs[]) => prompts.map((p) => (p.args ? `/${p.command} ${p.args}` : `/${p.command}`));
const isFocused = (tree: UiNode, key: string) => byKey(tree, key)?.props.autoFocus === true;

describe('the task detail', () => {
  it('a task that can run: Run and Copy command at the foot of the detail; Run runs the plan skill by name', () => {
    const pane = setUp();
    const id = pane.taskOf('available');
    pane.openTask(id);
    const tree = pane.draw();
    const footer = byKey(tree, pane.footer()) as UiNode;
    expect(textOf(footer)).toBe('RunCopy commandGive up');
    const detail = byKey(tree, `detail:${BIG}:${id}`) as UiNode;
    expect(detail.children.at(-1)).toBe(footer);
    press(tree, `run:${BIG}:${id}`);
    expect(pane.prompts).toEqual([{ command: 'plan-relay:plan', args: `big ${id}` }]);
  });

  it('a task in progress says Resume; a done one has no action', () => {
    const pane = setUp();
    pane.openTask(pane.taskOf('in-progress'));
    expect(textOf(byKey(pane.draw(), pane.footer()) as UiNode)).toContain('Resume');
    pane.openTask(pane.taskOf('done'));
    expect(byKey(pane.draw(), pane.footer())).toBeUndefined();
  });

  it('Copy command copies on the surface of the press and says so; not copied, the notice says why', async () => {
    const pane = setUp();
    const id = pane.taskOf('owner');
    pane.openTask(id);
    press(pane.draw(), `copy:${BIG}:${id}`, 'desktop');
    expect(pane.copies).toEqual([{ text: `/plan-relay:plan big ${id}`, surface: 'desktop' }]);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toBe('The command was copied.');
    pane.notCopied('no-clipboard');
    press(pane.draw(), `copy:${BIG}:${id}`);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toBe('The command was not copied: no-clipboard');
  });

  it('a command that fails leaves its line dropped with the reason, and no notice at the top', async () => {
    const pane = setUp({ runFails: new Error('no session') });
    const id = pane.taskOf('available');
    pane.openTask(id);
    press(pane.draw(), `run:${BIG}:${id}`);
    await settle();
    const tree = pane.draw();
    expect(textOf(byKey(tree, 'action-state-text') as UiNode)).toBe(`${DROPPED_GLYPH} Dropped: no session`);
    expect(byKey(tree, 'notice')).toBeUndefined();
    expect(pane.redraws.count).toBeGreaterThan(0);
  });
});

describe('the state of an action, on the line it was pressed from', () => {
  it('queued with a Progress with no value, then sent with a glyph and a word; Dismiss brings the buttons back, with the focus', async () => {
    const pane = setUp();
    const id = pane.taskOf('available');
    pane.openTask(id);
    press(pane.draw(), `run:${BIG}:${id}`);
    let tree = pane.draw();
    expect(byKey(tree, pane.footer())).toBeUndefined();
    expect(isInside(tree, `action-state:run:${BIG}:${id}`, `detail:${BIG}:${id}`)).toBe(true);
    const queued = byType(byKey(tree, `action-state:run:${BIG}:${id}`) as UiNode, 'Progress')[0] as UiNode;
    expect(queued.type).toBe('Progress');
    expect(queued.props).toEqual({ label: x.t('action.queued') });
    expect(byKey(tree, 'action-state-dismiss')?.props.plain).toBe(true);
    await settle();
    tree = pane.draw();
    expect(textOf(byKey(tree, 'action-state-text') as UiNode)).toBe(`${SENT_GLYPH} ${x.t('action.sent')}`);
    press(tree, 'action-state-dismiss');
    tree = pane.draw();
    expect(byKey(tree, 'action-state-text')).toBeUndefined();
    expect(textOf(byKey(tree, pane.footer()) as UiNode)).toContain('Run');
    expect(isFocused(tree, `run:${BIG}:${id}`)).toBe(true);
  });

  it('a refused command or a dropped prompt: dropped with the reason, by words and glyph, never by color alone', async () => {
    const refused = setUp({ runFails: new Error('no session') });
    const id = refused.taskOf('available');
    refused.openTask(id);
    press(refused.draw(), `run:${BIG}:${id}`);
    await settle();
    let line = byKey(refused.draw(), 'action-state-text') as UiNode;
    expect(textOf(line)).toBe(`${DROPPED_GLYPH} ${x.t('action.dropped', 'no session')}`);
    expect(line.props.color).toBe('error');
    const hooked = setUp({ surface: 'desktop', submitDrop: 'blocked by policy' });
    press(hooked.draw(), `menu:${hooked.big.id}`);
    press(hooked.draw(), `screen-graph:${hooked.big.id}`);
    await settle();
    line = byKey(hooked.draw(), 'action-state-text') as UiNode;
    expect(textOf(line)).toBe(`${DROPPED_GLYPH} ${x.t('action.dropped', 'blocked by policy')}`);
  });

  it('Dismiss while queued drops the line, and the answer that comes late does not bring it back', async () => {
    const pane = setUp();
    const id = pane.taskOf('available');
    pane.openTask(id);
    press(pane.draw(), `run:${BIG}:${id}`);
    press(pane.draw(), 'action-state-dismiss');
    await settle();
    expect(byKey(pane.draw(), 'action-state-text')).toBeUndefined();
    expect(byKey(pane.draw(), pane.footer())).toBeDefined();
  });

  it('shows on the row of the button that asked only: the plan card row, the idea footer and New idea', async () => {
    const pane = setUp({ surface: 'desktop' });
    press(pane.draw(), `menu:${pane.big.id}`);
    press(pane.draw(), `screen-run-summary:${pane.big.id}`);
    // Never submitted a second time: the row is the state, with no buttons to press again.
    expect(byKey(pane.draw(), `screen-graph:${pane.big.id}`)).toBeUndefined();
    expect(byKey(pane.draw(), `action-state:screen-run-summary:${pane.big.id}`)).toBeDefined();
    press(pane.draw(), 'tab-ideas');
    pane.openIdea('b');
    press(pane.draw(), 'map:agent_plans/_ideas/b.md');
    await settle();
    expect(byKey(pane.draw(), 'idea-actions')).toBeUndefined();
    expect(textOf(byKey(pane.draw(), 'action-state-text') as UiNode)).toBe(`${SENT_GLYPH} Sent`);
    pane.panes.change('p', (st) => ({ ...st, tab: 'ideas', detail: undefined }));
    press(pane.draw(), 'new-idea');
    expect(byKey(pane.draw(), 'new-idea')).toBeUndefined();
    expect(byKey(pane.draw(), 'action-state:new-idea')).toBeDefined();
  });

  it('the next action takes the place of the one shown; a tab change clears it', async () => {
    const pane = setUp();
    const id = pane.taskOf('available');
    pane.openTask(id);
    press(pane.draw(), `run:${BIG}:${id}`);
    await settle();
    pane.panes.change('p', (st) => ({ ...st, tab: 'ideas', detail: undefined }));
    press(pane.draw(), 'new-idea');
    expect(byKey(pane.draw(), 'action-state:new-idea')).toBeDefined();
    pane.openTask(id);
    expect(byKey(pane.draw(), pane.footer())).toBeDefined();
    press(pane.draw(), 'tab-now');
    expect(byKey(pane.draw(), 'action-state-text')).toBeUndefined();
  });

  it('Copy command keeps its notice at the top: a copy is not sent to the agent', async () => {
    const pane = setUp();
    const id = pane.taskOf('owner');
    pane.openTask(id);
    press(pane.draw(), `copy:${BIG}:${id}`);
    await settle();
    const tree = pane.draw();
    expect(byKey(tree, 'action-state-text')).toBeUndefined();
    expect(byKey(tree, 'notice')).toBeDefined();
  });
});

describe('the plan card', () => {
  it('Run plan on the third line, open or closed; «⋯» opens Copy run command and Delete plan under it; unreadable, Delete plan alone', () => {
    const pane = setUp();
    const { id } = pane.big;
    let tree = pane.draw();
    expect(isInside(tree, `run-plan:${id}`, `actions-line:${id}`)).toBe(true);
    expect(byKey(tree, `run-plan:${id}`)?.props.variant).toBe('primary');
    expect(byKey(tree, `plan-actions:${id}`)).toBeUndefined();
    press(tree, `menu:${id}`);
    tree = pane.draw();
    const card = byKey(tree, `plan:${id}`) as UiNode;
    const row = byKey(tree, `plan-actions:${id}`) as UiNode;
    expect(card.children.indexOf(row)).toBe(card.children.indexOf(byKey(tree, `actions-line:${id}`) as UiNode) + 1);
    expect(textOf(row)).toBe('Copy run commandDelete plan…');
    expect(byKey(tree, `run-plan:${ROOT}/broken`)).toBeUndefined();
    press(tree, `menu:${ROOT}/broken`);
    expect(textOf(byKey(pane.draw(), `plan-actions:${ROOT}/broken`) as UiNode)).toBe('Delete plan…');
  });

  it('with a run open, the primary says Resume run', () => {
    const pane = setUp({ runOpen: true });
    expect(byKey(pane.draw(), `run-plan:${pane.big.id}`)?.props.label).toBe(x.t('plans.resumeRun'));
  });

  it('Run plan with no run open sends the run skill at once; Copy run command copies it', () => {
    const pane = setUp();
    press(pane.draw(), `menu:${pane.big.id}`);
    press(pane.draw(), `copy-plan:${pane.big.id}`);
    press(pane.draw(), `run-plan:${pane.big.id}`);
    expect(texts(pane.prompts)).toEqual(['/plan-relay:run agent_plans/big']);
    expect(pane.copies.map((c) => c.text)).toEqual(['/plan-relay:run agent_plans/big']);
  });

  it('with a run open, Run plan confirms inline: «Go back» sends nothing and hands the focus back, the action sends once', () => {
    const pane = setUp({ runOpen: true });
    const key = `run-plan:${pane.big.id}`;
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), key);
    let tree = pane.draw();
    expect(pane.prompts).toEqual([]);
    // In the card, in place of its row of actions; the card's head and the tab's title stay.
    expect(isInside(tree, `confirm:${key}`, `plan:${pane.big.id}`)).toBe(true);
    expect(byKey(tree, `plan-actions:${pane.big.id}`)).toBeUndefined();
    expect(byKey(tree, `card:${pane.big.id}`)).toBeDefined();
    expect(byKey(tree, 'tab-title')).toBeDefined();
    expect(byKey(tree, `confirm:${key}`)?.props.borderColor).toBeUndefined();
    expect(textOf(byKey(tree, 'confirm-text') as UiNode)).toBe('There is an open run (runs/run-1.md); running the plan resumes it.');
    expect(textOf(byKey(tree, 'confirm-detail') as UiNode)).toContain('compete for the same tasks');
    expect(isFocused(tree, `confirm-back:${key}`)).toBe(true);
    press(tree, `confirm-back:${key}`);
    tree = pane.draw();
    expect(pane.prompts).toEqual([]);
    expect(isFocused(tree, key)).toBe(true);
    expect(isFocused(pane.draw(), key)).toBe(false);
    press(pane.draw(), key);
    press(pane.draw(), `confirm-ok:${key}`);
    expect(texts(pane.prompts)).toEqual(['/plan-relay:run agent_plans/big']);
    expect(byKey(pane.draw(), `confirm:${key}`)).toBeUndefined();
  });

  it('a run open with no log named still confirms', () => {
    const pane = setUp({ runOpen: true });
    pane.panes.change('p', (st) => ({
      ...st,
      last: st.last && { ...st.last, plans: st.last.plans.map(({ log: _log, ...p }) => p) },
    }));
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), `run-plan:${pane.big.id}`);
    expect(textOf(byKey(pane.draw(), 'confirm-text') as UiNode)).toBe('There is an open run (); running the plan resumes it.');
  });

  it('a tab change drops the confirmation without sending', () => {
    const pane = setUp({ runOpen: true });
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), `run-plan:${pane.big.id}`);
    press(pane.draw(), 'tab-ideas');
    press(pane.draw(), 'tab-plans');
    expect(byKey(pane.draw(), `confirm:run-plan:${pane.big.id}`)).toBeUndefined();
    expect(pane.prompts).toEqual([]);
  });

  it('closing the card keeps the confirmation, in place of the buttons, without sending; «⋯» is gone while it shows', () => {
    const pane = setUp({ runOpen: true });
    const key = `run-plan:${pane.big.id}`;
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), key);
    expect(byKey(pane.draw(), `menu:${pane.big.id}`)).toBeUndefined();
    press(pane.draw(), `card:${pane.big.id}`);
    expect(isInside(pane.draw(), `confirm:${key}`, `plan:${pane.big.id}`)).toBe(true);
    press(pane.draw(), `confirm-back:${key}`);
    expect(byKey(pane.draw(), `menu:${pane.big.id}`)).toBeDefined();
    expect(pane.prompts).toEqual([]);
  });
});

describe('the screen buttons of the plan card', () => {
  it('on the Desktop: View graph after Copy run command, and View run summary when the plan has a run log', () => {
    let pane = setUp({ surface: 'desktop', runOpen: true });
    press(pane.draw(), `menu:${pane.big.id}`);
    expect(textOf(byKey(pane.draw(), `plan-actions:${pane.big.id}`) as UiNode)).toBe(
      'Copy run commandView graphView run summaryDelete plan…',
    );
    // A plan with no run log (no notes/run-*.md): the status has no `run`, so the view has no `log`.
    pane = setUp({ surface: 'desktop' });
    pane.panes.change('p', (st) => ({
      ...st,
      last: st.last && { ...st.last, plans: st.last.plans.map(({ log: _log, runOpen: _open, ...p }) => p) },
    }));
    press(pane.draw(), `menu:${pane.big.id}`);
    const row = byKey(pane.draw(), `plan-actions:${pane.big.id}`) as UiNode;
    expect(textOf(row)).toBe('Copy run commandView graphDelete plan…');
    expect(byKey(row, `screen-run-summary:${pane.big.id}`)).toBeUndefined();
  });

  it.each(['terminal', 'vscode', 'mobile'] as const)('on %s: neither button', (surface) => {
    const pane = setUp({ surface, runOpen: true });
    press(pane.draw(), `menu:${pane.big.id}`);
    const tree = pane.draw();
    expect(byKey(tree, `screen-graph:${pane.big.id}`)).toBeUndefined();
    expect(byKey(tree, `screen-run-summary:${pane.big.id}`)).toBeUndefined();
  });

  it('an unreadable plan has no screen button, on the Desktop too', () => {
    const pane = setUp({ surface: 'desktop', runOpen: true });
    press(pane.draw(), `menu:${ROOT}/broken`);
    expect(textOf(byKey(pane.draw(), `plan-actions:${ROOT}/broken`) as UiNode)).toBe('Delete plan…');
  });

  it('a press submits the screen request with the plan name, runs no command, and says where the screen shows', async () => {
    const pane = setUp({ surface: 'desktop', runOpen: true });
    press(pane.draw(), `menu:${pane.big.id}`);
    press(pane.draw(), `screen-graph:${pane.big.id}`);
    await settle();
    press(pane.draw(), 'action-state-dismiss');
    press(pane.draw(), `screen-run-summary:${pane.big.id}`);
    expect(pane.submits).toEqual([{ text: screenPrompt('graph', 'big', 'en') }, { text: screenPrompt('run-summary', 'big', 'en') }]);
    expect(pane.prompts).toEqual([]);
    await settle();
    expect(byKey(pane.draw(), 'notice')).toBeUndefined();
  });

  it('a request that is not sent leaves its line dropped with why', async () => {
    const pane = setUp({ surface: 'desktop', submitFails: new Error('no session') });
    press(pane.draw(), `menu:${pane.big.id}`);
    press(pane.draw(), `screen-graph:${pane.big.id}`);
    await settle();
    expect(textOf(byKey(pane.draw(), 'action-state-text') as UiNode)).toBe(`${DROPPED_GLYPH} Dropped: no session`);
  });
});

describe('the Ideas tab', () => {
  it('New idea at the top of the list sends the idea skill', () => {
    const pane = setUp();
    press(pane.draw(), 'tab-ideas');
    const tree = pane.draw();
    const ideas = byKey(tree, 'ideas') as UiNode;
    expect(ideas.children[0]).toBe(byKey(tree, 'search-row'));
    expect((byKey(tree, 'search-row') as UiNode).children.at(-1)).toBe(byKey(tree, 'new-idea'));
    press(tree, 'new-idea');
    expect(texts(pane.prompts)).toEqual(['/plan-relay:idea']);
  });

  it('with no idea, New idea is there too', () => {
    const pane = setUp();
    pane.panes.change('p', (st) => ({ ...st, tab: 'ideas', last: st.last && { ...st.last, ideas: { items: [], actions: [] } } }));
    expect(byKey(pane.draw(), 'new-idea')).toBeDefined();
  });

  it('an open idea: Refine first, after the file; Refine sends the refine skill with the idea file', () => {
    const pane = setUp();
    pane.openIdea('a');
    const tree = pane.draw();
    const footer = byKey(tree, 'idea-actions') as UiNode;
    expect(textOf(footer)).toBe('RefineCreate tasks');
    expect((byKey(tree, 'idea-detail:agent_plans/_ideas/a.md') as UiNode).children.at(-1)).toBe(footer);
    // A detail just opened has the focus on its first action.
    expect(isFocused(tree, 'refine:agent_plans/_ideas/a.md')).toBe(true);
    expect(byKey(tree, 'refine:agent_plans/_ideas/a.md')?.props.variant).toBe('primary');
    press(tree, 'refine:agent_plans/_ideas/a.md');
    expect(texts(pane.prompts)).toEqual(['/plan-relay:refine agent_plans/_ideas/a.md']);
  });

  it('Create tasks with open questions confirms; «Go back» hands the focus back to it, the action sends the map skill once', async () => {
    const pane = setUp();
    const key = 'map:agent_plans/_ideas/a.md';
    pane.openIdea('a');
    press(pane.draw(), key);
    await settle();
    let tree = pane.draw();
    // In the idea's detail, in place of its footer.
    expect(isInside(tree, `confirm:${key}`, 'idea-detail:agent_plans/_ideas/a.md')).toBe(true);
    expect(byKey(tree, 'idea-actions')).toBeUndefined();
    expect(textOf(byKey(tree, 'confirm-text') as UiNode)).toBe('The idea "A" has 1 open questions.');
    expect(textOf(byKey(tree, 'confirm-detail') as UiNode)).toContain('refining the idea first');
    press(tree, `confirm-back:${key}`);
    tree = pane.draw();
    expect(isFocused(tree, key)).toBe(true);
    expect(pane.prompts).toEqual([]);
    press(tree, key);
    await settle();
    press(pane.draw(), `confirm-ok:${key}`);
    expect(texts(pane.prompts)).toEqual(['/plan-relay:map agent_plans/_ideas/a.md']);
    // The row of buttons is now the state of the action, which takes the focus.
    expect(byKey(pane.draw(), `action-state:${key}`)).toBeDefined();
    expect(isFocused(pane.draw(), 'action-state-dismiss')).toBe(true);
  });

  it('an unknown count of questions confirms too, in its own words', async () => {
    const pane = setUp();
    pane.openIdea('c');
    press(pane.draw(), 'map:agent_plans/_ideas/c.md');
    await settle();
    expect(textOf(byKey(pane.draw(), 'confirm-text') as UiNode)).toBe('It is not known how many open questions the idea "C" has.');
  });

  it('a ready idea: Create tasks first and main, with no confirmation', async () => {
    const pane = setUp();
    pane.openIdea('b');
    const tree = pane.draw();
    expect(textOf(byKey(tree, 'idea-actions') as UiNode)).toBe('Create tasksRefine');
    press(tree, 'map:agent_plans/_ideas/b.md');
    await settle();
    expect(texts(pane.prompts)).toEqual(['/plan-relay:map agent_plans/_ideas/b.md']);
  });

  it('a mapped idea has no action', () => {
    const pane = setUp();
    pane.openIdea('d');
    expect(byKey(pane.draw(), 'idea-actions')).toBeUndefined();
  });
});
