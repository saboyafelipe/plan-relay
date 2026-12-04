import type { Saved, StatusMessage } from '@plan-relay/panel/model';
import { PaneStates } from './state';

function setUp() {
  let redraws = 0;
  const saved: Saved[] = [];
  const panes = new PaneStates({ invalidate: () => redraws++, persist: (s) => saved.push(s) });
  return { panes, saved, redraws: () => redraws };
}

const STATUS: StatusMessage = { type: 'status', plans: [], updated: '09:05', ideas: { items: [], actions: [] } };

describe('PaneStates', () => {
  it('a new pane opens on Plans, not reading, with no reading yet', () => {
    const { panes } = setUp();
    const s = panes.of('plan-relay');
    expect([s.tab, s.loading, s.last]).toEqual(['plans', false, undefined]);
  });

  it('a reading reaches every pane, ends the read, and draws once', () => {
    const s = setUp();
    s.panes.of('a');
    s.panes.of('b');
    s.panes.setLoading(true, false);
    expect(s.redraws()).toBe(0);
    expect(s.panes.of('a').loading).toBe(true);
    s.panes.status(STATUS);
    expect(s.redraws()).toBe(1);
    expect([s.panes.of('a').last, s.panes.of('b').last, s.panes.of('a').loading]).toEqual([STATUS, STATUS, false]);
    // A pane opened later starts with the last reading.
    expect(s.panes.of('c').last).toEqual(STATUS);
  });

  it('the button marks the read in progress with a redraw', () => {
    const s = setUp();
    s.panes.of('a');
    s.panes.setLoading(true, true);
    expect(s.redraws()).toBe(1);
  });

  it('a tab chosen is saved without the reading, and draws again', () => {
    const s = setUp();
    s.panes.status(STATUS);
    s.panes.selectTab('a', 'ideas');
    expect(s.panes.of('a').tab).toBe('ideas');
    expect(s.saved).toHaveLength(1);
    expect(s.saved[0]?.tab).toBe('ideas');
    expect(s.saved[0] && 'last' in s.saved[0]).toBe(false);
    expect(s.redraws()).toBe(2);
  });

  it('what the store held restores the choices of the open panes, keeping the reading; junk gives the defaults', () => {
    const s = setUp();
    s.panes.status(STATUS);
    s.panes.of('a');
    s.panes.restore({ version: 3, tab: 'now' });
    expect([s.panes.of('a').tab, s.panes.of('a').last]).toEqual(['now', STATUS]);
    s.panes.restore('junk');
    expect(s.panes.of('a').tab).toBe('plans');
  });

  it('what the store held with no pane open waits for the first pane, and draws nothing', () => {
    const s = setUp();
    s.panes.restore({ version: 3, tab: 'now' });
    expect(s.redraws()).toBe(0);
    expect(s.panes.of('a').tab).toBe('now');
  });

  it("the inbox tab is the mod's: chosen, it is saved beside the panel's choices, and a panel tab leaves it", () => {
    const s = setUp();
    s.panes.selectTab('a', 'inbox');
    expect(s.panes.inboxOf('a').active).toBe(true);
    expect(s.panes.of('a').tab).toBe('plans');
    expect(s.saved.at(-1)).toMatchObject({ tab: 'plans', inbox: true });
    s.panes.selectTab('a', 'now');
    expect([s.panes.inboxOf('a').active, s.panes.of('a').tab]).toEqual([false, 'now']);
    expect(s.saved.at(-1) && 'inbox' in s.saved.at(-1)!).toBe(false);
  });

  it('the inbox tab comes back from the store; anything but true leaves it closed', () => {
    const s = setUp();
    s.panes.of('a');
    s.panes.restore({ version: 3, tab: 'ideas', inbox: true });
    expect([s.panes.inboxOf('a').active, s.panes.inboxOf('b').active, s.panes.of('a').tab]).toEqual([true, true, 'ideas']);
    s.panes.restore({ version: 3, tab: 'ideas', inbox: 'yes' });
    expect(s.panes.inboxOf('a').active).toBe(false);
    s.panes.restore({ version: 3, inbox: true });
    s.panes.restore(null);
    expect(s.panes.inboxOf('a').active).toBe(false);
  });

  it('the inbox of a reading reaches every pane, and a pane opened later', () => {
    const s = setUp();
    const inbox = { views: [], errors: [], total: 0, decisions: 0, humans: 0 };
    expect(s.panes.inboxOf('a').message).toBeUndefined();
    s.panes.status(STATUS, inbox);
    expect([s.panes.inboxOf('a').message, s.panes.inboxOf('z').message]).toEqual([inbox, inbox]);
  });

  it('the run reviews of a reading are kept for every render, and a reading without any leaves none', () => {
    const s = setUp();
    const runs = new Map([['/p', { view: {} as never, tasks: [], escalations: [] }]]);
    expect(s.panes.runsOf().size).toBe(0);
    s.panes.status(STATUS, undefined, runs);
    expect(s.panes.runsOf()).toBe(runs);
    s.panes.status(STATUS);
    expect(s.panes.runsOf().size).toBe(0);
  });

  it('a pane forgotten starts again from the saved choices', () => {
    const s = setUp();
    s.panes.selectTab('a', 'now');
    s.panes.forget('a');
    expect(s.panes.ids()).toEqual([]);
    expect(s.panes.of('a').tab).toBe('now');
  });
});
