import { describe, expect, it } from 'vitest';
import type { PlanStatus, TaskStatus } from '../../../../core/reader/src/index.ts';
import { buildPlanGraphPayload, formatPlanGraphSummaryText } from './plan-graph.ts';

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

describe('buildPlanGraphPayload', () => {
  it('computes critical path, layers, edges, and resource URIs excluding cancelled and abandoned tasks', () => {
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
      makeTask({
        id: 'F1-03',
        title: 'Mid A',
        status: 'ready',
        group: 'available',
        blocked_by: ['F1-01'],
        file: 'phase-1-core/F1-03-mid.md',
      }),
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
        status: 'ready',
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

    const payload = buildPlanGraphPayload({
      status,
      planDir: '/ws/agent_plans/demo-plan',
      workspaceDir: '/ws',
      locale: 'en',
    });

    expect(payload.kind).toBe('plan-graph');
    expect(payload.planName).toBe('demo-plan');
    expect(payload.planRelativePath).toBe('agent_plans/demo-plan');
    expect(payload.planResourceUri).toBe('plan-relay://plan/demo-plan/plan.md');
    expect(payload.excludedCount).toBe(2);
    expect(payload.cycleTasks).toEqual([]);

    // Longest active chain: F1-01 -> F1-03 -> F2-01 -> F2-02 (length 4)
    expect(payload.criticalPath).toEqual(['F1-01', 'F1-03', 'F2-01', 'F2-02']);
    expect(payload.criticalEdges).toEqual([
      { from: 'F1-01', to: 'F1-03' },
      { from: 'F1-03', to: 'F2-01' },
      { from: 'F2-01', to: 'F2-02' },
    ]);

    const byId = new Map(payload.nodes.map((n) => [n.id, n]));
    expect(byId.has('F1-04')).toBe(false);
    expect(byId.has('F2-03')).toBe(false);
    expect(byId.get('F1-01')?.onCriticalPath).toBe(true);
    expect(byId.get('F1-02')?.onCriticalPath).toBe(false);
    expect(byId.get('F2-02')?.onCriticalPath).toBe(true);
    expect(byId.get('F2-02')?.criticalDepth).toBe(4);
    expect(byId.get('F2-01')?.layer).toBe(2);
    expect(byId.get('F2-02')?.resourceUri).toBe('plan-relay://plan/demo-plan/task/F2-02');
    expect(byId.get('F1-03')?.unblocks).toEqual(['F2-01']);

    const criticalMarkedEdges = payload.edges.filter((e) => e.critical);
    expect(criticalMarkedEdges).toEqual([
      { from: 'F1-01', to: 'F1-03', critical: true },
      { from: 'F1-03', to: 'F2-01', critical: true },
      { from: 'F2-01', to: 'F2-02', critical: true },
    ]);
    expect(payload.edges).toContainEqual({ from: 'F1-02', to: 'F2-01', critical: false });

    const text = formatPlanGraphSummaryText(payload);
    expect(text).toContain('demo-plan');
    expect(text).toContain('F1-01 → F1-03 → F2-01 → F2-02');
  });

  it('supports phase and includeDone filters while preserving global criticalPath', () => {
    const status = makeStatus([
      makeTask({ id: 'F1-01', status: 'done', group: 'done', file: 'phase-1-core/F1-01.md' }),
      makeTask({
        id: 'F1-02',
        status: 'ready',
        group: 'available',
        blocked_by: ['F1-01'],
        file: 'phase-1-core/F1-02.md',
      }),
      makeTask({
        id: 'F2-01',
        status: 'ready',
        group: 'blocked',
        blocked_by: ['F1-02'],
        waiting_on: ['F1-02'],
        file: 'phase-2-ui/F2-01.md',
      }),
    ]);

    const filtered = buildPlanGraphPayload({
      status,
      planDir: '/ws/agent_plans/demo-plan',
      workspaceDir: '/ws',
      locale: 'pt-BR',
      filterPhase: 'phase-2',
      includeDone: false,
    });

    expect(filtered.criticalPath).toEqual(['F1-01', 'F1-02', 'F2-01']);
    expect(filtered.nodes.map((n) => n.id)).toEqual(['F2-01']);
    expect(filtered.nodes[0]?.onCriticalPath).toBe(true);
    expect(filtered.edges).toEqual([]);
    expect(filtered.filterPhase).toBe('phase-2-ui');
    expect(filtered.includeDone).toBe(false);

    const openOnly = buildPlanGraphPayload({
      status,
      planDir: '/ws/agent_plans/demo-plan',
      workspaceDir: '/ws',
      locale: 'en',
      includeDone: false,
    });
    expect(openOnly.nodes.map((n) => n.id)).toEqual(['F1-02', 'F2-01']);
    expect(openOnly.edges).toEqual([{ from: 'F1-02', to: 'F2-01', critical: true }]);
  });

  it('handles blocker cycles safely without infinite recursion and surfaces cycleTasks', () => {
    const status = makeStatus([
      makeTask({ id: 'F1-01', blocked_by: ['F1-02'], waiting_on: ['F1-02'], group: 'blocked' }),
      makeTask({ id: 'F1-02', blocked_by: ['F1-01'], waiting_on: ['F1-01'], group: 'blocked' }),
    ]);

    const payload = buildPlanGraphPayload({
      status,
      planDir: '/ws/agent_plans/demo-plan',
      workspaceDir: '/ws',
      locale: 'en',
    });

    expect(payload.cycleTasks).toEqual(['F1-01']);
    expect(payload.nodes).toHaveLength(2);
    expect(formatPlanGraphSummaryText(payload)).toContain('F1-01');
  });
});
