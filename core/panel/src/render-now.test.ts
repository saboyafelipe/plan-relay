// @vitest-environment happy-dom
import { stringsFor } from '@plan-relay/i18n';
import { nowBody } from './render-now';
import { EMPTY_NOW_FILTERS } from './filter';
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

const body = (plans: PlanView[]): string => nowBody(plans, EMPTY_NOW_FILTERS, false, { openPhases: {}, pages: {} }, X);

describe('nowBody only shows the active plans', () => {
  const live = plan('live', { tasks: [task('A-01', 'available')] });

  it('leaves out a done and an archived plan', () => {
    const html = body([
      live,
      plan('finished', { state: 'done', tasks: [task('B-01', 'available')] }),
      plan('old', { state: 'archived', tasks: [task('C-01', 'available')] }),
    ]);
    expect(html).toContain('A-01');
    expect(html).not.toContain('B-01');
    expect(html).not.toContain('C-01');
  });

  it('leaves out a plan without plan_state whose tasks are all done', () => {
    const html = body([live, plan('finished', { tasks: [task('B-01', 'done')] })]);
    expect(html).not.toContain('finished');
  });

  it('keeps a plan that failed to read and a plan without tasks', () => {
    // Both stay active, so the filter bar is drawn; with every plan in History, the tab would be only the done line.
    const html = body([plan('broken', { error: 'bad' }), plan('empty')]);
    expect(html).toContain('class="filters"');
  });

  it('says everything is done when no plan is active', () => {
    expect(body([plan('finished', { state: 'done', tasks: [task('B-01', 'done')] })])).toContain('Everything is done.');
  });
});
