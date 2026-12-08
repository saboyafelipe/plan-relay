// What drawing the Plans tab costs on the panel's large plan (12 phases, 540 tasks): the card open as it opens by default,
// and the whole tree open, every phase and block, every page shown. The bounds are loose on purpose (a slow CI machine);
// the numbers print, so a regression shows before it fails.
import { stringsFor } from '@plan-relay/i18n';
import { DONE_BLOCK, ABANDONED_BLOCK, ideasView, pageKey, planView, type PanelState } from '@plan-relay/panel/model';
import { largePlan } from '@plan-relay/panel/testing';
import { parseOwnerTask, parseRunJournal } from '@plan-relay/reader';
import { inboxMessage } from '../data/inbox';
import { runReview } from '../data/run';
import { fakeAgent } from '../testing/agent';
import { fakeElements, nodeOf, walk } from '../testing/ui';
import { waitingSection } from './inbox';
import { plansBody } from './plans';
import { runKey } from './run-review';
import { PaneStates } from './state';

const x = stringsFor('en');
const PLAN = '/home/dev/project/agent_plans/big';

function timed(run: () => unknown, times = 5): { count: number; ms: number } {
  let best = Infinity;
  let count = 0;
  for (let i = 0; i < times; i++) {
    const start = performance.now();
    const tree = nodeOf(run());
    best = Math.min(best, performance.now() - start);
    count = walk(tree).length;
  }
  return { count, ms: Math.round(best * 10) / 10 };
}

describe('performance with the large plan', () => {
  it('the Plans tree draws cheaply, open by default and all open; the numbers print', () => {
    const plan = planView({ folder: PLAN, name: 'big', status: largePlan() }, new Date(2026, 10, 17, 9, 5), x);
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    panes.status({ type: 'status', plans: [plan], updated: '09:05', ideas: ideasView([], []) });
    panes.change('p', (s) => ({ ...s, tab: 'plans', expanded: [PLAN] }));
    const draw = () => plansBody(fakeElements(), panes.of('p'), x, () => undefined, fakeAgent());
    const byDefault = timed(draw);

    const lists = plan.phases.map((f) => f.dir);
    panes.change('p', (s): PanelState => ({
      ...s,
      openPhases: { [PLAN]: [...lists, DONE_BLOCK, ABANDONED_BLOCK] },
      pages: Object.fromEntries(lists.map((dir) => [pageKey(PLAN, dir), plan.tasks.length])),
    }));
    const allOpen = timed(draw);
    const rows = walk(nodeOf(draw())).filter((w) => String(w.node.props.key).startsWith('task:')).length;
    expect(rows).toBe(plan.tasks.length);

    // A search that every task passes: everything opens, each list on its first page; what each key typed draws.
    panes.change('p', (s): PanelState => ({ ...s, pages: {}, filters: { ...s.filters, plans: { ...s.filters.plans, q: 'f' } } }));
    const searching = timed(draw);

    console.info(
      `Plans tab, large plan (${plan.tasks.length} tasks): open by default ${byDefault.count} elements in ${byDefault.ms} ms; ` +
        `all open ${allOpen.count} elements in ${allOpen.ms} ms; a search every task passes ${searching.count} elements in ` +
        `${searching.ms} ms (best of 5)`,
    );
    expect(byDefault.ms).toBeLessThan(250);
    expect(allOpen.ms).toBeLessThan(1000);
    expect(searching.ms).toBeLessThan(250);
  });

  it('only the open details draw their body, and every task open at once stays within the budget; the numbers print', () => {
    const plan = planView({ folder: PLAN, name: 'big', status: largePlan() }, new Date(2026, 10, 17, 9, 5), x);
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    panes.status({ type: 'status', plans: [plan], updated: '09:05', ideas: ideasView([], []) });
    const lists = plan.phases.map((f) => f.dir);
    panes.change('p', (s): PanelState => ({
      ...s,
      tab: 'plans',
      expanded: [PLAN],
      openPhases: { [PLAN]: [...lists, DONE_BLOCK, ABANDONED_BLOCK] },
      pages: Object.fromEntries(lists.map((dir) => [pageKey(PLAN, dir), plan.tasks.length])),
    }));
    const details = panes.details('p');
    const draw = () => plansBody(fakeElements(), panes.of('p'), x, () => undefined, fakeAgent(), undefined, details);
    const bodies = () => walk(nodeOf(draw())).filter((w) => String(w.node.props.key).startsWith('detail:')).length;
    expect(bodies()).toBe(0);
    details.toggle({ plan: PLAN, id: plan.tasks[0]?.id ?? '' });
    expect(bodies()).toBe(1);

    // The card closed draws no tree, so no detail, even with one open.
    panes.change('p', (s) => ({ ...s, expanded: [] }));
    expect(bodies()).toBe(0);
    panes.change('p', (s) => ({ ...s, expanded: [PLAN] }));

    for (const t of plan.tasks.slice(1)) details.toggle({ plan: PLAN, id: t.id });
    const everyDetail = timed(draw);
    expect(bodies()).toBe(plan.tasks.length);
    console.info(
      `Plans tab, large plan (${plan.tasks.length} tasks), every detail open: ${everyDetail.count} elements in ${everyDetail.ms} ms (best of 5)`,
    );
    expect(everyDetail.ms).toBeLessThan(1000);
  });
});

describe('performance with a large run journal', () => {
  it('the card of a plan with a 200-entry journal draws within the budget, with every list open; the numbers print', () => {
    const entries = Array.from(
      { length: 200 },
      (_, i) =>
        `### 09:${String(i % 60).padStart(2, '0')} F${i}-01 - COMPLETED\n- Tier: mid (flash)\n- Done: Did it.\n- Decisions [autopilot]: Choice ${i} — because ${i}\n- Commits: plan-relay abc${i} — Change ${i}\n- Escalation: escalated from junior to mid: context\n`,
    ).join('\n');
    const journal = parseRunJournal(
      `# Autopilot — agent_plans/big — 2026-12-03\n\n## Tasks\n${entries}\n## Closing\n- Progress: 0 of 200 → 200 of 200\n`,
      'notes/run-2026-12-03.md',
    );
    expect(journal.entries).toHaveLength(200);
    const runs = new Map([[PLAN, runReview(journal, x)]]);
    const plan = planView({ folder: PLAN, name: 'big', status: largePlan() }, new Date(2026, 10, 17, 9, 5), x);
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    panes.status({ type: 'status', plans: [plan], updated: '09:05', ideas: ideasView([], []) });
    const lists = ['tasks', 'decisions', 'escalations', 'conflicts', 'pushes'];
    panes.change('p', (s) => ({ ...s, tab: 'plans', expanded: [PLAN], openPhases: { [runKey(PLAN)]: lists } }));
    const draw = () => plansBody(fakeElements(), panes.of('p'), x, () => undefined, fakeAgent(), runs);
    const open = timed(draw);
    const shown = walk(nodeOf(draw())).filter((w) => String(w.node.props.key).startsWith('run-task:')).length;
    expect(shown).toBe(200);
    console.info(`Last run, 200 entries: ${open.count} elements in ${open.ms} ms (best of 5)`);
    expect(open.ms).toBeLessThan(250);
  });
});

describe('performance with many plans', () => {
  it('«Waiting on you» draws a card per task waiting on you, 40 plans of a decision and a checklist; the numbers print', () => {
    const decision = 'Status: ready\nType: decision\n\n# F0-01 - Pick\n\n## Options\n\n- **A** (recommended): one.\n- **B**: two.\n';
    const human = 'Status: in-progress\nType: human\n\n# F0-02 - Do\n\n## Steps\n\n1. Go.\n\n## Done when\n\n- [x] One\n- [ ] Two\n';
    const inboxes = Array.from({ length: 40 }, (_, p) => ({
      name: `plan-${p}`,
      folder: `/home/dev/project/agent_plans/plan-${p}`,
      items: [parseOwnerTask(decision, { id: 'F0-01', file: 'a.md' }), parseOwnerTask(human, { id: 'F0-02', file: 'b.md' })],
    }));
    const message = inboxMessage(inboxes, x);
    const s = new PaneStates({ invalidate: () => undefined, persist: () => undefined }).of('p');
    const draw = () => waitingSection(fakeElements(), s, message, x, fakeAgent(), () => undefined);
    const drawn = timed(draw);
    const cards = walk(nodeOf(draw())).filter((w) => String(w.node.props.key).startsWith('inbox-card:'));
    expect(cards).toHaveLength(80);
    console.info(`Waiting on you, 40 plans: ${drawn.count} elements in ${drawn.ms} ms (best of 5)`);
    expect(drawn.ms).toBeLessThan(250);
  });
});
