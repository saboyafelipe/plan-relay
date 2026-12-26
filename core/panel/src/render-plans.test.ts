// @vitest-environment happy-dom
import { stringsFor } from '@plan-relay/i18n';
import { plansBody } from './render-plans';
import { EMPTY_FILTERS } from './filter';
import type { PlanView, TaskView } from './view';

const X = stringsFor('en');

function task(id: string, group: TaskView['group']): TaskView {
  return {
    id,
    title: id,
    file: `phase-0/${id}.md`,
    group,
    type: 'code',
    track: 'panel',
    tier: 'mid',
    repos: [],
    blockedBy: [],
    waitingOn: [],
    unblocks: [],
    pendingUnblocks: 0,
    started: null,
    finished: null,
    nextStep: null,
    phase: 'phase-0',
    depth: 0,
    duration: null,
  };
}

function plan(name: string, over: Partial<PlanView> = {}): PlanView {
  return {
    id: `/ws/agent_plans/${name}`,
    name,
    badge: 'in-progress',
    pct: 0,
    done: 0,
    total: 1,
    phases: [],
    tasks: [],
    parallel: [],
    ...over,
  };
}

const body = (plans: PlanView[]): string =>
  plansBody(plans, new Set(), undefined, {}, {}, { filters: EMPTY_FILTERS, view: 'phase', active: false, terms: [], advanced: false }, X);

describe('plansBody only shows the active plans', () => {
  it('leaves out a done and an archived plan', () => {
    const html = body([
      plan('live-plan', { tasks: [task('A-01', 'available')] }),
      plan('finished-plan', { state: 'done', tasks: [task('B-01', 'done')] }),
      plan('old-plan', { state: 'archived', tasks: [task('C-01', 'done')] }),
    ]);
    expect(html).toContain('live-plan');
    expect(html).not.toContain('finished-plan');
    expect(html).not.toContain('old-plan');
  });

  it('leaves out a plan without plan_state whose tasks are all done', () => {
    const html = body([
      plan('live-plan', { tasks: [task('A-01', 'available')] }),
      plan('finished-plan', { tasks: [task('B-01', 'done')] }),
    ]);
    expect(html).not.toContain('finished-plan');
  });

  it('keeps a plan that failed to read and a plan without tasks', () => {
    const html = body([plan('broken-plan', { error: 'bad' }), plan('empty-plan')]);
    expect(html).toContain('broken-plan');
    expect(html).toContain('empty-plan');
  });

  it('does not say the folder has no plan when every plan is finished', () => {
    const html = body([plan('finished-plan', { state: 'done', tasks: [task('B-01', 'done')] })]);
    expect(html).not.toContain('No plan in');
    expect(html).not.toContain('finished-plan');
  });
});

describe('the forecast card of an open plan card', () => {
  const forecast = {
    workers: [
      { workers: 1, minutes: { min: 60, max: 120 } },
      { workers: 2, minutes: { min: 45, max: 90 } },
    ],
    tokens: { min: 75_000, max: 150_000 },
    owner: ['F0-02'],
    unsized: [],
    corrected: { minutes: [], tokens: [] },
    table: 'default' as const,
  };
  const tasks = [task('F1-01', 'available')];
  const phase = { title: 'Phase 1', done: 0, total: 1, pct: 0, dir: 'phase-0', inProgress: 0, abandoned: false, counts: {}, tasks };
  const withPlan = (over: Partial<PlanView> = {}): PlanView => plan('sized-plan', { phases: [phase], tasks, ...over });
  const draw = (p: PlanView, expanded = true, active = false): string =>
    plansBody(
      [p],
      new Set(expanded ? [p.id] : []),
      undefined,
      {},
      {},
      active
        ? { filters: { ...EMPTY_FILTERS, q: 'F1' }, view: 'phase', active: true, terms: ['f1'], advanced: false }
        : { filters: EMPTY_FILTERS, view: 'phase', active: false, terms: [], advanced: false },
      X,
    );
  const parse = (html: string): Document => new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html');

  it('is a table between the actions and the tree, outside it, with a header for each number of workers', () => {
    const d = parse(draw(withPlan({ forecast })));
    const card = d.querySelector('.forecast');
    expect(card?.closest('[role="tree"]')).toBeNull();
    expect(card?.nextElementSibling?.getAttribute('role')).toBe('tree');
    expect(card?.querySelector('caption')?.textContent).toBe('Forecast of what is left');
    expect([...(card?.querySelectorAll('th[scope="col"]') ?? [])].map((e) => e.textContent)).toEqual(['Workers', 'Time']);
    expect([...(card?.querySelectorAll('th[scope="row"]') ?? [])].map((e) => e.textContent)).toEqual(['1', '2']);
    const rows = [...(card?.querySelectorAll('tbody tr') ?? [])].map((e) => e.textContent);
    expect(rows[0]).not.toContain('more workers');
    expect(rows[1]).toContain('45 min to 1 h 30 min');
    expect(rows[1]).toContain('more workers do not shorten it');
    expect(card?.textContent).toContain('Tokens: 75,000 to 150,000');
    expect(card?.textContent).toContain('F0-02');
    expect(card?.textContent).toContain('not subtasks created later');
  });

  it('a plan without a forecast gives the same HTML as before: no card and no empty space', () => {
    const without = draw(withPlan());
    const withCard = draw(withPlan({ forecast }));
    expect(without).not.toContain('forecast');
    expect(withCard.replace(/<div class="forecast">[\s\S]*?<\/div>/, '')).toBe(without);
  });

  it('is left out of a closed card and while a search or filter is in effect', () => {
    expect(draw(withPlan({ forecast }), false)).not.toContain('class="forecast"');
    expect(draw(withPlan({ forecast }), true, true)).not.toContain('class="forecast"');
  });
});

describe('the Dependencies section of an open plan card', () => {
  const chain = (): PlanView => {
    const a = { ...task('F1-01', 'done'), phase: 'phase-1' };
    const b = { ...task('F1-02', 'available'), phase: 'phase-1', blockedBy: ['F1-01'] };
    const c = { ...task('F1-03', 'blocked'), phase: 'phase-1', blockedBy: ['F1-02'], waitingOn: ['F1-02'] };
    const tasks = [a, b, c];
    const phase = { title: 'Phase 1', done: 1, total: 3, pct: 33, dir: 'phase-1', inProgress: 0, abandoned: false, counts: {}, tasks };
    return plan('chain-plan', { done: 1, total: 3, pct: 33, phases: [phase], tasks });
  };
  const id = chain().id;
  const slice = { filters: EMPTY_FILTERS, view: 'phase' as const, active: false, terms: [], advanced: false };
  const draw = (expanded: boolean, open: readonly string[], active = false): Document => {
    const html = plansBody(
      [chain()],
      new Set(expanded ? [id] : []),
      undefined,
      { [id]: open },
      {},
      active ? { ...slice, filters: { ...EMPTY_FILTERS, q: 'F1' }, active: true, terms: ['f1'] } : slice,
      X,
    );
    return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html');
  };
  const toggle = (d: Document): HTMLElement | null => d.querySelector('[data-action="phase"][data-phase="@graph"]');

  it('a closed card has no section', () => {
    expect(toggle(draw(false, []))).toBeNull();
    expect(draw(false, []).body.textContent).not.toContain('Dependencies');
  });

  it('an open card has the section closed until pressed, outside the task tree', () => {
    const d = draw(true, []);
    const t = toggle(d);
    expect(t?.textContent).toContain('Dependencies');
    expect(t?.getAttribute('aria-expanded')).toBe('false');
    expect(t?.getAttribute('data-plan')).toBe(id);
    expect(t?.closest('[role="tree"]')).toBeNull();
    expect(d.querySelector('section.graph')).toBeNull();
  });

  it('once pressed, it draws the graph with the critical path of a chain', () => {
    const d = draw(true, ['@graph']);
    expect(toggle(d)?.getAttribute('aria-expanded')).toBe('true');
    const graph = d.querySelector('section.graph');
    expect(graph?.querySelector('.graph-critical')?.textContent).toBe('Critical path: F1-01 → F1-02 → F1-03');
    expect(graph?.querySelector('svg')).not.toBeNull();
    expect(graph?.closest('[role="tree"]')).toBeNull();
  });

  it('with a search or filter in effect, the section stays out', () => {
    const d = draw(true, ['@graph'], true);
    expect(d.querySelector('[role="tree"]')).not.toBeNull();
    expect(toggle(d)).toBeNull();
    expect(d.querySelector('section.graph')).toBeNull();
  });
});
