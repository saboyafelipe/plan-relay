import { stringsFor } from '@plan-relay/i18n';
import { ideasView, planView, TABS, tabCounters, type StatusMessage } from '@plan-relay/panel/model';
import { largePlan } from '@plan-relay/panel/testing';
import { parseOwnerTask } from '@plan-relay/reader';
import { inboxMessage, type InboxMessage } from '../data/inbox';
import { fakeAgent } from '../testing/agent';
import { byKey, byText, byType, fakeElements, nodeOf, press, textOf } from '../testing/ui';
import { shell, type ShellActions } from './shell';
import { PaneStates } from './state';

const x = stringsFor('en');
const WHEN = new Date(2026, 10, 17, 9, 5);

function status(): StatusMessage {
  const big = planView({ folder: '/home/dev/project/agent_plans/big', name: 'big', status: largePlan() }, WHEN, x);
  const broken = planView(
    { folder: '/home/dev/project/agent_plans/broken', name: 'broken', error: { code: 'notJson', args: ['plan.json', 'Unexpected token'] } },
    WHEN,
    x,
  );
  const ideas = ideasView(
    [
      { file: 'a.md', slug: 'a', title: 'A', status: 'open', openQuestions: 1, plan: null },
      { file: 'b.md', slug: 'b', title: 'B', status: 'refining', openQuestions: 0, plan: null },
      { file: 'c.md', slug: 'c', title: 'C', status: 'mapped', openQuestions: 0, plan: 'big' },
    ],
    [],
  );
  return { type: 'status', plans: [broken, big], updated: '09:05', ideas };
}

function inbox(): InboxMessage {
  const decision = parseOwnerTask('Status: ready\nType: decision\n\n# F0-01 - Pick\n', { id: 'F0-01', file: 'phase-0/F0-01-pick.md' });
  return inboxMessage([{ name: 'big', folder: '/home/dev/project/agent_plans/big', items: [decision] }], x);
}

function setUp() {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  const refreshed: number[] = [];
  const actions: ShellActions = {
    selectTab: (tab) => panes.selectTab('p', tab),
    refresh: () => refreshed.push(1),
    act: (transition) => panes.change('p', transition),
    agent: fakeAgent(),
  };
  const draw = (layout: 'narrow' | 'wide' = 'wide') => nodeOf(shell(fakeElements(), panes.of('p'), layout, x, actions, panes.inboxOf('p')));
  return { panes, refreshed, draw };
}

describe('shell', () => {
  it('three tabs as Buttons, Plans active by default and marked in text', () => {
    const s = setUp();
    const tree = s.draw();
    expect(['tab-now', 'tab-plans', 'tab-ideas'].map((k) => byKey(tree, k)?.type)).toEqual(['Button', 'Button', 'Button']);
    expect(byKey(tree, 'tab-plans')?.props.label).toBe('▸ Plans (0)');
    expect(byKey(tree, 'tab-now')?.props.label).toBe('Now (0)');
    expect(textOf(byKey(tree, 'tab-title') ?? '')).toBe('Plans');
  });

  it("the counters are the VS Code panel's for the same reading, with the tasks waiting on you in words", () => {
    const s = setUp();
    const message = status();
    s.panes.status(message);
    const { counters, ofOwner } = tabCounters(message.plans, message.ideas);
    expect(ofOwner).toBeGreaterThan(0);
    const tree = s.draw();
    expect(byKey(tree, 'tab-now')?.props.label).toBe(`Now (${counters.now}) · ${ofOwner} waiting on you`);
    expect(byKey(tree, 'tab-plans')?.props.label).toBe('▸ Plans (2)');
    expect(byKey(tree, 'tab-ideas')?.props.label).toBe('Ideas (2)');
  });

  it('the Now tab draws the Now body under its title', () => {
    const s = setUp();
    s.panes.status(status());
    press(s.draw(), 'tab-now');
    const tree = s.draw();
    expect(textOf(byKey(tree, 'tab-title') ?? '')).toBe('Now');
    expect(byKey(tree, 'search')?.type).toBe('Input');
    expect(byKey(tree, 'plan-filter')?.type).toBe('Select');
  });

  it('pressing a tab selects it; the body shows its title', () => {
    const s = setUp();
    press(s.draw(), 'tab-ideas');
    const tree = s.draw();
    expect(byKey(tree, 'tab-ideas')?.props.label).toBe('▸ Ideas (0)');
    expect(textOf(byKey(tree, 'tab-title') ?? '')).toBe('Ideas');
    expect(byText(tree, 'big')).toEqual([]);
  });

  it('«Refresh» asks for a read; while one runs it says so in words and does nothing', () => {
    const s = setUp();
    press(s.draw(), 'refresh');
    expect(s.refreshed).toHaveLength(1);
    s.panes.setLoading(true, true);
    const tree = s.draw();
    expect(byKey(tree, 'refresh')?.props.label).toBe('Refreshing…');
    press(tree, 'refresh');
    expect(s.refreshed).toHaveLength(1);
  });

  it('the time of the last read, once there is one', () => {
    const s = setUp();
    expect(byKey(s.draw(), 'updated')).toBeUndefined();
    s.panes.status(status());
    expect(textOf(byKey(s.draw(), 'updated') ?? '')).toBe('Updated at 09:05');
  });

  it("the Plans tab draws a card per plan, a plan that could not be read with the reader's text", () => {
    const s = setUp();
    s.panes.status(status());
    const tree = s.draw();
    expect(byKey(tree, 'search')?.type).toBe('Input');
    expect(byKey(tree, 'card:/home/dev/project/agent_plans/big')?.props.label).toBe('▸ big');
    const card = byKey(tree, 'plan:/home/dev/project/agent_plans/broken');
    expect(card?.props.borderColor).toBe('error');
    expect(textOf(card ?? '')).toContain(`⚠ ${x.t('reader.notJson', 'plan.json', 'Unexpected token')}`);
  });

  it('the Inbox tab comes first, with the count of what waits on you; the panel keeps its own tab list', () => {
    const s = setUp();
    const tree = s.draw();
    const keys = byType(byKey(tree, 'tabs')!, 'Button').map((b) => b.props.key);
    expect(keys).toEqual(['tab-inbox', 'tab-now', 'tab-plans', 'tab-ideas']);
    expect(TABS).toEqual(['now', 'plans', 'ideas']);
    expect(byKey(tree, 'tab-inbox')?.props.label).toBe('Inbox (0)');
    s.panes.status(status(), inbox());
    expect(byKey(s.draw(), 'tab-inbox')?.props.label).toBe('Inbox (1)');
  });

  it('pressing Inbox draws the inbox under its title; a panel tab goes back to the panel', () => {
    const s = setUp();
    s.panes.status(status(), inbox());
    press(s.draw(), 'tab-inbox');
    let tree = s.draw();
    expect(byKey(tree, 'tab-inbox')?.props.label).toBe('▸ Inbox (1)');
    expect(byKey(tree, 'tab-plans')?.props.label).toBe('Plans (2)');
    expect(textOf(byKey(tree, 'tab-title') ?? '')).toBe('Inbox');
    expect(textOf(byKey(tree, 'inbox-summary') ?? '')).toBe(x.t('inbox.summary', 1, 1, 0));
    expect(byKey(tree, 'inbox-card:/home/dev/project/agent_plans/big:F0-01')).toBeDefined();
    press(tree, 'tab-plans');
    tree = s.draw();
    expect(textOf(byKey(tree, 'tab-title') ?? '')).toBe('Plans');
    expect(byKey(tree, 'inbox')).toBeUndefined();
  });

  it('narrow stacks the tabs over the actions, wide puts them on one row', () => {
    const s = setUp();
    expect(byKey(s.draw('narrow'), 'top')?.props.flexDirection).toBe('column');
    expect(byKey(s.draw('wide'), 'top')?.props.flexDirection).toBe('row');
    expect(byType(s.draw('narrow'), 'Button')).toHaveLength(5);
  });
});
