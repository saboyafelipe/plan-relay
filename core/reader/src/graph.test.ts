import { describe, expect, it } from 'vitest';
import type { PlanStatus, TaskStatus } from './contract';
import { buildPlanGraph, planRelativePath } from './graph';

function makeTask(overrides: Partial<TaskStatus> & { id: string }): TaskStatus {
  return {
    title: `Task ${overrides.id}`,
    status: 'ready',
    type: 'code',
    track: 'core',
    tier: 'mid',
    repos: [],
    blocked_by: [],
    waiting_on: [],
    group: 'available',
    unblocks: 0,
    started: null,
    finished: null,
    next_step: null,
    file: `phase-1-core/${overrides.id}-task.md`,
    ...overrides,
  };
}

function makeStatus(tasks: TaskStatus[]): PlanStatus {
  const done = tasks.filter((t) => t.group === 'done').length;
  const active = tasks.filter((t) => t.group !== 'cancelled' && t.group !== 'abandoned');
  return {
    contract: 1,
    name: 'demo-plan',
    language: 'en',
    profile: 'full',
    scripts_version: 23,
    progress: {
      done,
      total: active.length,
      pct: active.length > 0 ? Math.round((done / active.length) * 100) : 0,
      in_progress: tasks.filter((t) => t.group === 'in-progress').length,
      draft: tasks.filter((t) => t.group === 'draft').length,
    },
    phases: [
      { dir: 'phase-1-core', title: 'Phase 1 - Core', done: 1, total: 3, in_progress: 1 },
      { dir: 'phase-2-ui', title: 'Phase 2 - UI', done: 0, total: 2, in_progress: 0 },
    ],
    tasks,
    parallel: tasks.filter((t) => t.group === 'available').map((t) => t.id),
    run: null,
  };
}

const PLAN = { plan: '/ws/agent_plans/demo-plan', planName: 'demo-plan', planRelativePath: 'agent_plans/demo-plan' };

describe('buildPlanGraph', () => {
  it('computes the critical path and the nodes, excluding cancelled and abandoned tasks', () => {
    const status = makeStatus([
      makeTask({ id: 'F1-01', title: 'Root A', status: 'done', group: 'done', file: 'phase-1-core/F1-01-a.md' }),
      makeTask({
        id: 'F1-02',
        title: 'Root B',
        status: 'in-progress',
        group: 'in-progress',
        next_step: 'Finish wiring',
        file: 'phase-1-core/F1-02-b.md',
      }),
      makeTask({ id: 'F1-03', title: 'Mid A', blocked_by: ['F1-01'], file: 'phase-1-core/F1-03-mid.md' }),
      makeTask({
        id: 'F1-04',
        title: 'Cancelled branch',
        status: 'cancelled',
        group: 'cancelled',
        blocked_by: ['F1-01', 'F1-03'],
        file: 'phase-1-core/F1-04-cancelled.md',
      }),
      makeTask({
        id: 'F2-01',
        title: 'Join UI',
        group: 'blocked',
        blocked_by: ['F1-02', 'F1-03'],
        waiting_on: ['F1-02', 'F1-03'],
        file: 'phase-2-ui/F2-01-join.md',
      }),
      makeTask({
        id: 'F2-02',
        title: 'Ship UI',
        status: 'draft',
        group: 'draft',
        type: 'review',
        tier: 'senior',
        blocked_by: ['F2-01'],
        waiting_on: ['F2-01'],
        file: 'phase-2-ui/F2-02-ship.md',
      }),
      makeTask({
        id: 'F2-03',
        title: 'Abandoned leaf',
        status: 'abandoned',
        group: 'abandoned',
        blocked_by: ['F2-02'],
        file: 'phase-2-ui/F2-03-abandoned.md',
      }),
    ]);

    const graph = buildPlanGraph({ status, ...PLAN });

    expect(graph.planName).toBe('demo-plan');
    expect(graph.planRelativePath).toBe('agent_plans/demo-plan');
    expect(graph.excludedCount).toBe(2);
    expect(graph.cycleTasks).toEqual([]);
    // Longest active chain: F1-01 -> F1-03 -> F2-01 -> F2-02 (length 4)
    expect(graph.criticalPath).toEqual(['F1-01', 'F1-03', 'F2-01', 'F2-02']);

    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    expect(byId.has('F1-04')).toBe(false);
    expect(byId.has('F2-03')).toBe(false);
    expect(byId.get('F1-03')?.unblocks).toEqual(['F2-01']);
    expect(byId.get('F2-01')?.blockedBy).toEqual(['F1-02', 'F1-03']);
    expect(byId.get('F1-02')?.nextStep).toBe('Finish wiring');
    expect(graph.phases[0]).toEqual({ dir: 'phase-1-core', title: 'Phase 1 - Core', done: 1, total: 3, pct: 33 });
    expect(graph.includeDone).toBe(true);
    expect(graph.parallel).toEqual(['F1-03']);
  });

  it('supports phase and includeDone filters while preserving the global critical path', () => {
    const status = makeStatus([
      makeTask({ id: 'F1-01', status: 'done', group: 'done', file: 'phase-1-core/F1-01.md' }),
      makeTask({ id: 'F1-02', blocked_by: ['F1-01'], file: 'phase-1-core/F1-02.md' }),
      makeTask({ id: 'F2-01', group: 'blocked', blocked_by: ['F1-02'], file: 'phase-2-ui/F2-01.md' }),
    ]);

    const filtered = buildPlanGraph({ status, ...PLAN, filterPhase: 'phase-2', includeDone: false });
    expect(filtered.criticalPath).toEqual(['F1-01', 'F1-02', 'F2-01']);
    expect(filtered.nodes.map((n) => n.id)).toEqual(['F2-01']);
    expect(filtered.nodes[0]?.blockedBy).toEqual(['F1-02']);
    expect(filtered.filterPhase).toBe('phase-2-ui');
    expect(filtered.includeDone).toBe(false);

    const openOnly = buildPlanGraph({ status, ...PLAN, includeDone: false });
    expect(openOnly.nodes.map((n) => n.id)).toEqual(['F1-02', 'F2-01']);
    expect('filterPhase' in openOnly).toBe(false);

    const unknown = buildPlanGraph({ status, ...PLAN, filterPhase: '  nope  ' });
    expect(unknown.filterPhase).toBe('nope');
    expect(unknown.nodes).toEqual([]);
  });

  it('handles blocker cycles without infinite recursion and surfaces cycleTasks', () => {
    const status = makeStatus([
      makeTask({ id: 'F1-01', blocked_by: ['F1-02'], group: 'blocked' }),
      makeTask({ id: 'F1-02', blocked_by: ['F1-01'], group: 'blocked' }),
    ]);
    const graph = buildPlanGraph({ status, ...PLAN });
    expect(graph.cycleTasks).toEqual(['F1-01']);
    expect(graph.nodes).toHaveLength(2);
  });

  it('gives an empty plan no critical path', () => {
    const graph = buildPlanGraph({ status: makeStatus([]), ...PLAN });
    expect(graph.criticalPath).toEqual([]);
    expect(graph.nodes).toEqual([]);
  });
});

describe('planRelativePath', () => {
  it('gives the plan folder relative to the workspace, with forward slashes', () => {
    expect(planRelativePath('/ws', '/ws/agent_plans/demo-plan')).toBe('agent_plans/demo-plan');
    expect(planRelativePath('/ws/', '/ws/agent_plans/demo-plan/')).toBe('agent_plans/demo-plan');
    expect(planRelativePath('C:\\ws', 'C:\\ws\\agent_plans\\demo')).toBe('agent_plans/demo');
  });

  it('keeps the plan folder as it is when it is outside the workspace or is the workspace', () => {
    expect(planRelativePath('/ws', '/other/agent_plans/demo')).toBe('/other/agent_plans/demo');
    expect(planRelativePath('/ws', '/ws')).toBe('/ws');
    expect(planRelativePath('/ws', '/wsx/agent_plans/demo')).toBe('/wsx/agent_plans/demo');
  });
});
