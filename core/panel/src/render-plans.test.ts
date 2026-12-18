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
