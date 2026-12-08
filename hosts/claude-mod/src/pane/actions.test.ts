// The action buttons as the person meets them in the pane: where each one is, the command it runs through the host's
// `run` closure, the copy through `copy`, the two inline confirmations, and the notice an action can end in.
import { stringsFor } from '@plan-relay/i18n';
import { ideasView, planView, screenPrompt, type PlanView, type StatusMessage, type TaskGroup } from '@plan-relay/panel/model';
import { largePlan } from '@plan-relay/panel/testing';
import type { CommandRunArgs, PromptSubmitArgs, Surface, UiCopyArgs, UiCopyResult } from '../mod-api';
import { fakeAgent } from '../testing/agent';
import { settle } from '../testing/clock';
import { byKey, fakeElements, isInside, nodeOf, press, textOf, type UiNode } from '../testing/ui';
import { dropConfirmation } from './confirm';
import { clearNotice } from './notice';
import { shell, type ShellActions } from './shell';
import { PaneStates } from './state';

const x = stringsFor('en');
const WHEN = new Date(2026, 10, 17, 9, 5);
const ROOT = '/home/dev/project/agent_plans';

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
}: { runOpen?: boolean; runFails?: Error; surface?: Surface; submitFails?: Error } = {}) {
  // What a pane confirms and its notice live in the modules: each test starts with neither.
  dropConfirmation();
  clearNotice();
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
        return {};
      },
      surface,
    },
  };
  const draw = () => nodeOf(shell(fakeElements(), panes.of('p'), 'wide', x, actions));
  const big = panes.of('p').last?.plans.find((p) => p.name === 'big') as PlanView;
  const taskOf = (group: TaskGroup) => big.tasks.find((t) => t.group === group)?.id as string;
  const openTask = (id: string) => panes.change('p', (st) => ({ ...st, tab: 'plans', detail: { plan: big.id, id } }));
  const openIdea = (slug: string) =>
    panes.change('p', (st) => ({ ...st, tab: 'ideas', detail: { idea: `agent_plans/_ideas/${slug}.md` } }));
  const notCopied = (reason: string) => {
    copied = { isCopied: false, reason };
  };
  return { panes, draw, prompts, submits, copies, redraws, big, taskOf, openTask, openIdea, notCopied };
}

/** Each command run, as the person would type it. */
const texts = (prompts: readonly CommandRunArgs[]) => prompts.map((p) => (p.args ? `/${p.command} ${p.args}` : `/${p.command}`));
const isFocused = (tree: UiNode, key: string) => byKey(tree, key)?.props.autoFocus === true;

describe('the task detail', () => {
  it('a task that can run: Run and Copy command in the footer, after «Unblocks»; Run runs the plan skill by name', () => {
    const pane = setUp();
    const id = pane.taskOf('available');
    pane.openTask(id);
    const tree = pane.draw();
    const footer = byKey(tree, 'task-actions') as UiNode;
    expect(textOf(footer)).toBe('RunCopy commandGive up');
    const detail = byKey(tree, 'task-detail') as UiNode;
    expect(detail.children.at(-1)).toBe(footer);
    press(tree, `run:${id}`);
    expect(pane.prompts).toEqual([{ command: 'plan-relay:plan', args: `big ${id}` }]);
  });

  it('a task in progress says Resume; a done one has no action', () => {
    const pane = setUp();
    pane.openTask(pane.taskOf('in-progress'));
    expect(textOf(byKey(pane.draw(), 'task-actions') as UiNode)).toContain('Resume');
    pane.openTask(pane.taskOf('done'));
    expect(byKey(pane.draw(), 'task-actions')).toBeUndefined();
  });

  it('Copy command copies on the surface of the press and says so; not copied, the notice says why', async () => {
    const pane = setUp();
    const id = pane.taskOf('owner');
    pane.openTask(id);
    press(pane.draw(), `copy:${id}`, 'desktop');
    expect(pane.copies).toEqual([{ text: `/plan-relay:plan big ${id}`, surface: 'desktop' }]);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toBe('The command was copied.');
    pane.notCopied('no-clipboard');
    press(pane.draw(), `copy:${id}`);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toBe('The command was not copied: no-clipboard');
  });

  it('a command that fails leaves a notice; the next action clears it, and so does a tab change', async () => {
    const pane = setUp({ runFails: new Error('no session') });
    const id = pane.taskOf('available');
    pane.openTask(id);
    press(pane.draw(), `run:${id}`);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toContain('could not be run: no session');
    expect(pane.redraws.count).toBeGreaterThan(0);
    press(pane.draw(), 'tab-now');
    expect(byKey(pane.draw(), 'notice')).toBeUndefined();
  });
});

describe('the plan card', () => {
  it('open: Run plan, Copy run command and Delete plan on a row under the header; unreadable, Delete plan alone; closed, none', () => {
    const pane = setUp();
    const { id } = pane.big;
    expect(byKey(pane.draw(), `plan-actions:${id}`)).toBeUndefined();
    press(pane.draw(), `card:${id}`);
    const tree = pane.draw();
    const card = byKey(tree, `plan:${id}`) as UiNode;
    const row = byKey(tree, `plan-actions:${id}`) as UiNode;
    expect(card.children.indexOf(row)).toBe(card.children.indexOf(byKey(tree, `head:${id}`) as UiNode) + 1);
    expect(textOf(row)).toBe('Run planCopy run commandDelete plan…');
    expect(byKey(tree, `plan-actions:${ROOT}/broken`)).toBeUndefined();
    press(tree, `card:${ROOT}/broken`);
    expect(textOf(byKey(pane.draw(), `plan-actions:${ROOT}/broken`) as UiNode)).toBe('Delete plan…');
  });

  it('Run plan with no run open sends the run skill at once; Copy run command copies it', () => {
    const pane = setUp();
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), `run-plan:${pane.big.id}`);
    press(pane.draw(), `copy-plan:${pane.big.id}`);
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

  it('closing the card drops the confirmation without sending: it does not come back when the card opens again', () => {
    const pane = setUp({ runOpen: true });
    const key = `run-plan:${pane.big.id}`;
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), key);
    press(pane.draw(), `card:${pane.big.id}`);
    expect(byKey(pane.draw(), `confirm:${key}`)).toBeUndefined();
    press(pane.draw(), `card:${pane.big.id}`);
    const tree = pane.draw();
    expect(byKey(tree, `confirm:${key}`)).toBeUndefined();
    expect(byKey(tree, `plan-actions:${pane.big.id}`)).toBeDefined();
    expect(pane.prompts).toEqual([]);
  });
});

describe('the screen buttons of the plan card', () => {
  it('on the Desktop: View graph after Copy run command, and View run summary when the plan has a run log', () => {
    let pane = setUp({ surface: 'desktop', runOpen: true });
    press(pane.draw(), `card:${pane.big.id}`);
    expect(textOf(byKey(pane.draw(), `plan-actions:${pane.big.id}`) as UiNode)).toBe(
      'Run planCopy run commandView graphView run summaryDelete plan…',
    );
    // A plan with no run log (no notes/run-*.md): the status has no `run`, so the view has no `log`.
    pane = setUp({ surface: 'desktop' });
    pane.panes.change('p', (st) => ({
      ...st,
      last: st.last && { ...st.last, plans: st.last.plans.map(({ log: _log, runOpen: _open, ...p }) => p) },
    }));
    press(pane.draw(), `card:${pane.big.id}`);
    const row = byKey(pane.draw(), `plan-actions:${pane.big.id}`) as UiNode;
    expect(textOf(row)).toBe('Run planCopy run commandView graphDelete plan…');
    expect(byKey(row, `screen-run-summary:${pane.big.id}`)).toBeUndefined();
  });

  it.each(['terminal', 'vscode', 'mobile'] as const)('on %s: neither button', (surface) => {
    const pane = setUp({ surface, runOpen: true });
    press(pane.draw(), `card:${pane.big.id}`);
    const tree = pane.draw();
    expect(byKey(tree, `screen-graph:${pane.big.id}`)).toBeUndefined();
    expect(byKey(tree, `screen-run-summary:${pane.big.id}`)).toBeUndefined();
  });

  it('an unreadable plan has no screen button, on the Desktop too', () => {
    const pane = setUp({ surface: 'desktop', runOpen: true });
    press(pane.draw(), `card:${ROOT}/broken`);
    expect(textOf(byKey(pane.draw(), `plan-actions:${ROOT}/broken`) as UiNode)).toBe('Delete plan…');
  });

  it('a press submits the screen request with the plan name, runs no command, and says where the screen shows', async () => {
    const pane = setUp({ surface: 'desktop', runOpen: true });
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), `screen-graph:${pane.big.id}`);
    press(pane.draw(), `screen-run-summary:${pane.big.id}`);
    expect(pane.submits).toEqual([{ text: screenPrompt('graph', 'big', 'en') }, { text: screenPrompt('run-summary', 'big', 'en') }]);
    expect(pane.prompts).toEqual([]);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toBe(x.t('mod.screenSent'));
  });

  it('a request that is not sent leaves a notice with the request and why', async () => {
    const pane = setUp({ surface: 'desktop', submitFails: new Error('no session') });
    press(pane.draw(), `card:${pane.big.id}`);
    press(pane.draw(), `screen-graph:${pane.big.id}`);
    await settle();
    expect(textOf(byKey(pane.draw(), 'notice') as UiNode)).toBe(
      `The request "${screenPrompt('graph', 'big', 'en')}" was not sent: no session`,
    );
  });
});

describe('the Ideas tab', () => {
  it('New idea at the top of the list sends the idea skill', () => {
    const pane = setUp();
    press(pane.draw(), 'tab-ideas');
    const tree = pane.draw();
    const ideas = byKey(tree, 'ideas') as UiNode;
    expect(ideas.children[0]).toBe(byKey(tree, 'new-idea'));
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
    expect((byKey(tree, 'idea-detail') as UiNode).children.at(-1)).toBe(footer);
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
    expect(isInside(tree, `confirm:${key}`, 'idea-detail')).toBe(true);
    expect(byKey(tree, 'idea-actions')).toBeUndefined();
    expect(textOf(byKey(tree, 'confirm-text') as UiNode)).toBe('The idea "A" has 1 open questions.');
    expect(textOf(byKey(tree, 'confirm-detail') as UiNode)).toContain('refining the idea first');
    press(tree, `confirm-back:${key}`);
    tree = pane.draw();
    expect(isFocused(tree, key)).toBe(true);
    expect(isFocused(tree, 'back')).toBe(false);
    expect(pane.prompts).toEqual([]);
    press(tree, key);
    await settle();
    press(pane.draw(), `confirm-ok:${key}`);
    expect(texts(pane.prompts)).toEqual(['/plan-relay:map agent_plans/_ideas/a.md']);
    expect(isFocused(pane.draw(), key)).toBe(true);
    expect(isFocused(pane.draw(), 'back')).toBe(true);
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
