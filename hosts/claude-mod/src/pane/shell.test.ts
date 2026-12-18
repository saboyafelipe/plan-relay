import { stringsFor } from '@plan-relay/i18n';
import { ideasView, planView, tabCounters, type StatusMessage } from '@plan-relay/panel/model';
import { largePlan } from '@plan-relay/panel/testing';
import { parseOwnerTask } from '@plan-relay/reader';
import { inboxMessage, type InboxMessage } from '../data/inbox';
import { fakeAgent } from '../testing/agent';
import type { Elements } from '../mod-api';
import { byKey, byText, byType, fakeElements, isInside, nodeOf, press, terminalElements, textOf, type UiNode } from '../testing/ui';
import { CARD_BACKGROUND } from './pieces';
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

function setUp(elements: () => Elements = terminalElements) {
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  const refreshed: number[] = [];
  const actions: ShellActions = {
    selectTab: (tab) => panes.selectTab('p', tab),
    refresh: () => refreshed.push(1),
    act: (transition) => panes.change('p', transition),
    agent: fakeAgent(),
  };
  const draw = () => nodeOf(shell(elements(), panes.of('p'), x, actions, panes.inboxRead()));
  return { panes, refreshed, draw };
}

describe('shell on a graphical surface', () => {
  it('the tabs are a segmented control: a track across the pane, each tab a quarter of it, the active one a pill', () => {
    const tree = setUp(fakeElements).draw();
    const track = byKey(tree, 'tabs') as UiNode;
    expect(track.props).toMatchObject({ flexDirection: 'row', backgroundColor: CARD_BACKGROUND, padding: 'xs' });
    expect(track.props.flexWrap).toBeUndefined();
    const quarters = track.children.filter((c): c is UiNode => typeof c !== 'string');
    expect(quarters).toHaveLength(4);
    for (const quarter of quarters) expect(quarter.props).toMatchObject({ flexGrow: 1, width: 0, justifyContent: 'center' });
    const [now, plans, history, ideas] = ['now', 'plans', 'history', 'ideas'].map((t) => byKey(tree, `tab-${t}`) as UiNode);
    // The active one is the pill: a Button with chrome, not the primary; the others are text, dim at rest.
    expect([plans?.props.plain, plans?.props.variant, plans?.props.autoFocus]).toEqual([undefined, undefined, true]);
    for (const other of [now, history, ideas]) expect(other?.props).toMatchObject({ plain: true, dimColor: true });
    // The pill says which is active with no mark: the shape, not the color, tells them apart.
    expect([now, plans, history, ideas].map((b) => textOf(b ?? ''))).toEqual(['Now 0', 'Plans 0', 'History 0', 'Ideas 0']);
    expect([now, plans, history, ideas].map((b) => b?.props.hotkey)).toEqual(['1', '2', '3', '4']);
  });

  it('«Refresh» is the glyph alone, its words the accessible name', () => {
    const s = setUp(fakeElements);
    const refresh = byKey(s.draw(), 'refresh');
    expect(refresh?.props).toMatchObject({ plain: true, label: 'Refresh' });
    expect(refresh?.children).toEqual(['↻']);
    s.panes.setLoading(true, true);
    const loading = byKey(s.draw(), 'refresh');
    expect(loading?.props).toMatchObject({ label: 'Refreshing…', dimColor: true });
    expect(loading?.children).toEqual(['↻']);
  });
});

describe('shell', () => {
  it('the title and the refresh glyph share the first row, the four tabs the second, both wrapping where they do not fit', () => {
    const tree = setUp().draw();
    const top = byKey(tree, 'top');
    expect(top?.props.flexWrap).toBe('wrap');
    expect(textOf(byKey(tree, 'title') ?? '')).toBe('Plan Relay');
    expect(byType(top!, 'Button').map((b) => b.props.key)).toEqual(['refresh']);
    const tabs = byKey(tree, 'tabs');
    expect([tabs?.props.flexDirection, tabs?.props.flexWrap]).toEqual(['row', 'wrap']);
    expect(byType(tabs!, 'Button').map((b) => b.props.key)).toEqual(['tab-now', 'tab-plans', 'tab-history', 'tab-ideas']);
  });

  it('four tabs as Buttons keyed 1, 2, 3 and 4, Plans active by default: primary, focused and marked in text', () => {
    const s = setUp();
    const tree = s.draw();
    const buttons = ['now', 'plans', 'history', 'ideas'].map((t) => byKey(tree, `tab-${t}`));
    expect(buttons.map((b) => [b?.type, b?.props.hotkey])).toEqual([
      ['Button', '1'],
      ['Button', '2'],
      ['Button', '3'],
      ['Button', '4'],
    ]);
    expect(buttons.map((b) => b?.props.variant)).toEqual([undefined, 'primary', undefined, undefined]);
    expect(buttons.map((b) => b?.props.autoFocus)).toEqual([undefined, true, undefined, undefined]);
    expect(buttons.map((b) => textOf(b ?? ''))).toEqual(['Now 0', '▸ Plans 0', 'History 0', 'Ideas 0']);
    expect(byKey(tree, 'tab-title')).toBeUndefined();
  });

  it('the active tab yields the focus to what the body asks it for: closing a summary focuses the plan’s line, not the tab', () => {
    const s = setUp();
    const folder = '/home/dev/project/agent_plans/_archive/old';
    s.panes.status({ ...status(), history: [{ folder, name: 'old', summary: null, narrative: '' }] });
    s.panes.selectTab('p', 'history');
    // An ordinary draw: nothing in the body asks for the focus, so the active tab keeps it.
    expect(byKey(s.draw(), 'tab-history')?.props.autoFocus).toBe(true);
    press(s.draw(), `history-line:${folder}`);
    press(s.draw(), 'summary-back');
    const tree = s.draw();
    expect(byKey(tree, `history-line:${folder}`)?.props.autoFocus).toBe(true);
    expect(byKey(tree, 'tab-history')?.props.autoFocus).toBeUndefined();
    // The hand-off is once: the next draw gives the tab its focus back.
    expect(byKey(s.draw(), 'tab-history')?.props.autoFocus).toBe(true);
  });

  it("the counters are the VS Code panel's for the same reading, dim and tabular, with the owner's mark as glyph and number", () => {
    const s = setUp();
    const message = status();
    s.panes.status(message);
    const { counters, ofOwner } = tabCounters(message.plans, message.ideas);
    expect(ofOwner).toBeGreaterThan(0);
    const tree = s.draw();
    expect(textOf(byKey(tree, 'tab-now') ?? '')).toBe(`Now ${counters.now} ◆ ${ofOwner}`);
    expect(textOf(byKey(tree, 'tab-plans') ?? '')).toBe('▸ Plans 2');
    expect(textOf(byKey(tree, 'tab-ideas') ?? '')).toBe('Ideas 2');
    const count = byType(byKey(tree, 'tab-ideas')!, 'Text').find((n) => textOf(n) === '2');
    expect([count?.props.dimColor, count?.props.tabular]).toEqual([true, true]);
    expect(byKey(tree, 'owner-mark')).toBeDefined();
    expect(byKey(tree, 'owner-mark')?.props.color).toBe('warning');
  });

  it('no mark while nothing waits on the owner', () => {
    expect(byKey(setUp().draw(), 'owner-mark')).toBeUndefined();
  });

  it("once the Inbox is read, the owner's mark counts the cards of «Waiting on you», in-progress ones included", () => {
    const s = setUp();
    const human = parseOwnerTask('Status: in-progress\nType: human\n\n# F0-02 - Check\n\n- [ ] Look\n', {
      id: 'F0-02',
      file: 'phase-0/F0-02-check.md',
    });
    const waiting = inboxMessage([{ name: 'big', folder: '/home/dev/project/agent_plans/big', items: [human] }], x);
    s.panes.status(status(), waiting);
    expect(waiting.total).toBe(1);
    expect(textOf(byKey(s.draw(), 'owner-mark') ?? '')).toBe('◆ 1');
    s.panes.status(status(), inboxMessage([], x));
    expect(byKey(s.draw(), 'owner-mark')).toBeUndefined();
  });

  it('the Now tab draws the Now body, with no title of its own', () => {
    const s = setUp();
    s.panes.status(status());
    press(s.draw(), 'tab-now');
    const tree = s.draw();
    expect(byKey(tree, 'tab-title')).toBeUndefined();
    expect(byKey(tree, 'now')).toBeDefined();
    expect(byKey(tree, 'search')).toBeUndefined();
    expect(byKey(tree, 'plan-filter')).toBeUndefined();
  });

  it('the History tab draws the History body, and none of the other tabs', () => {
    const s = setUp();
    s.panes.status(status());
    press(s.draw(), 'tab-history');
    const tree = s.draw();
    expect(byKey(tree, 'history')).toBeDefined();
    expect(byKey(tree, 'now')).toBeUndefined();
    expect(byKey(tree, 'plans')).toBeUndefined();
    expect(byKey(tree, 'ideas')).toBeUndefined();
  });

  it('pressing a tab selects it; the body has no title of its own', () => {
    const s = setUp();
    press(s.draw(), 'tab-ideas');
    const tree = s.draw();
    expect(textOf(byKey(tree, 'tab-ideas') ?? '')).toBe('▸ Ideas 0');
    expect(byKey(tree, 'tab-title')).toBeUndefined();
    expect(byText(tree, 'big')).toEqual([]);
  });

  it('«Refresh» is the plain glyph with its name; it asks for a read, and while one runs it says so in words and does nothing', () => {
    const s = setUp();
    expect(byKey(s.draw(), 'refresh')?.props).toMatchObject({ plain: true, label: '↻ Refresh' });
    press(s.draw(), 'refresh');
    expect(s.refreshed).toHaveLength(1);
    s.panes.setLoading(true, true);
    const tree = s.draw();
    expect(byKey(tree, 'refresh')?.props.label).toBe('↻ Refreshing…');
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
    expect(textOf(byKey(tree, 'card:/home/dev/project/agent_plans/big') ?? '')).toBe('▸ big');
    const card = byKey(tree, 'plan:/home/dev/project/agent_plans/broken');
    expect(card?.props.borderColor).toBe('error');
    expect(textOf(card ?? '')).toContain(`⚠ ${x.t('reader.notJson', 'plan.json', 'Unexpected token')}`);
  });

  it('pressing a tab drops the confirmation, the notice and the action state, and selects it', () => {
    const s = setUp();
    s.panes.status(status());
    press(s.draw(), 'tab-now');
    expect(s.panes.of('p').tab).toBe('now');
    press(s.draw(), 'tab-ideas');
    expect(s.panes.of('p').tab).toBe('ideas');
  });

  it('the cards that wait on the owner open the Now tab, above its own body, and there is no Inbox tab', () => {
    const s = setUp();
    s.panes.status(status(), inbox());
    expect(byKey(s.draw(), 'tab-inbox')).toBeUndefined();
    expect(byKey(s.draw(), 'inbox')).toBeUndefined();
    press(s.draw(), 'tab-now');
    const tree = s.draw();
    expect(textOf(byKey(tree, 'inbox-title') ?? '')).toBe(x.t('inbox.waitingTitle'));
    expect(textOf(byKey(tree, 'inbox-count') ?? '')).toBe('1');
    expect(byKey(tree, 'inbox-card:/home/dev/project/agent_plans/big:F0-01')).toBeDefined();
    expect(isInside(tree, 'inbox', 'now-all')).toBe(true);
    expect(byKey(tree, 'now')).toBeDefined();
    expect(byKey(tree, 'search')).toBeUndefined();
    press(tree, 'tab-plans');
    expect(byKey(s.draw(), 'inbox')).toBeUndefined();
  });
});
