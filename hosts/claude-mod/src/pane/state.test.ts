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

  it('the store is the plugin’s, for every project: the filters, the grouping and the open filter panel do not come back from it', () => {
    const s = setUp();
    s.panes.restore({
      version: 3,
      tab: 'plans',
      filters: { plans: { q: 'search', groups: ['owner'], track: 'host', tier: 'senior' }, now: {}, ideas: { states: ['open'] } },
      view: 'status',
      advanced: true,
      expanded: ['/home/dev/project/agent_plans/alpha'],
    });
    const a = s.panes.of('a');
    expect(a.filters.plans).toEqual({ q: '', groups: [], track: '', tier: '' });
    expect(a.filters.ideas.states).toEqual([]);
    expect([a.view, a.advanced]).toEqual(['phase', false]);
    // What is keyed by the plan's absolute folder stays: it cannot reach another project.
    expect([a.tab, a.expanded]).toEqual(['plans', ['/home/dev/project/agent_plans/alpha']]);
  });

  it('within the session, a filter chosen in one pane is what the next pane opens with', () => {
    const s = setUp();
    s.panes.change('a', (st) => ({ ...st, filters: { ...st.filters, plans: { ...st.filters.plans, groups: ['owner'] } } }));
    expect(s.panes.of('b').filters.plans.groups).toEqual(['owner']);
  });

  it('what the store held with no pane open waits for the first pane, and draws nothing', () => {
    const s = setUp();
    s.panes.restore({ version: 3, tab: 'now' });
    expect(s.redraws()).toBe(0);
    expect(s.panes.of('a').tab).toBe('now');
  });

  it('a store that held the old Inbox tab restores on Now, whatever tab it kept beside it', () => {
    const s = setUp();
    s.panes.of('a');
    s.panes.restore({ version: 3, tab: 'plans', inbox: true });
    expect([s.panes.of('a').tab, s.panes.of('b').tab]).toEqual(['now', 'now']);
    s.panes.restore({ version: 3, tab: 'ideas', inbox: true });
    expect(s.panes.of('a').tab).toBe('now');
  });

  it('a store without the inbox mark keeps its tab; anything but true is no mark', () => {
    const s = setUp();
    s.panes.of('a');
    s.panes.restore({ version: 3, tab: 'ideas' });
    expect(s.panes.of('a').tab).toBe('ideas');
    s.panes.restore({ version: 3, tab: 'ideas', inbox: 'yes' });
    expect(s.panes.of('a').tab).toBe('ideas');
  });

  it('what is saved never carries the inbox mark, even after restoring one', () => {
    const s = setUp();
    s.panes.restore({ version: 3, tab: 'plans', inbox: true });
    s.panes.selectTab('a', 'ideas');
    s.panes.selectTab('a', 'now');
    expect(s.saved.map((x) => 'inbox' in x)).toEqual([false, false]);
  });

  it('the inbox of a reading reaches every pane alike', () => {
    const s = setUp();
    const inbox = { views: [], errors: [], total: 0, decisions: 0, humans: 0 };
    expect(s.panes.inboxRead()).toBeUndefined();
    s.panes.status(STATUS, inbox);
    expect(s.panes.inboxRead()).toBe(inbox);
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
