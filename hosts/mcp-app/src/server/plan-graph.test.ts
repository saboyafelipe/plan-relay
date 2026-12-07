import { describe, expect, it } from 'vitest';
import type { PlanStatus, TaskStatus } from '../../../../core/reader/src/index.ts';
import { buildPlanGraphPayload, formatPlanGraphSummaryText } from './plan-graph.ts';
import { planGraphBrief, SCREEN_DATA_META_KEY, screenResult } from './screen-result.ts';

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
  it('computes the critical path and the nodes the screen draws, excluding cancelled and abandoned tasks', () => {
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
    expect(payload.excludedCount).toBe(2);
    expect(payload.cycleTasks).toEqual([]);

    // Longest active chain: F1-01 -> F1-03 -> F2-01 -> F2-02 (length 4)
    expect(payload.criticalPath).toEqual(['F1-01', 'F1-03', 'F2-01', 'F2-02']);

    const byId = new Map(payload.nodes.map((n) => [n.id, n]));
    expect(byId.has('F1-04')).toBe(false);
    expect(byId.has('F2-03')).toBe(false);
    expect(byId.get('F1-03')?.unblocks).toEqual(['F2-01']);
    expect(byId.get('F2-01')?.blockedBy).toEqual(['F1-02', 'F1-03']);
    expect(byId.get('F1-02')?.nextStep).toBe('Finish wiring');

    const text = formatPlanGraphSummaryText(payload);
    expect(text).toContain('demo-plan');
    expect(text).toContain('5 node(s), 4 edge(s)');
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
    expect(filtered.nodes[0]?.blockedBy).toEqual(['F1-02']);
    expect(formatPlanGraphSummaryText(filtered)).toContain('1 node(s), 0 edge(s)');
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
    expect(formatPlanGraphSummaryText(openOnly)).toContain('2 node(s), 1 edge(s)');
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

// A large plan, shaped like the real ones: ten phases of twenty tasks, long titles and file names,
// one or two blockers each, a next step on a third of them.
function makeLargeStatus(): PlanStatus {
  const tasks: TaskStatus[] = [];
  const phases: PlanStatus['phases'] = [];
  for (let p = 1; p <= 10; p += 1) {
    const dir = `phase-${p}-delivery-stream-${p}`;
    phases.push({ dir, title: `Phase ${p} - Delivery stream number ${p}`, done: 5, total: 20, in_progress: 1 });
    for (let t = 1; t <= 20; t += 1) {
      const id = `F${p}-${String(t).padStart(2, '0')}`;
      const blockers = t > 1 ? [`F${p}-${String(t - 1).padStart(2, '0')}`] : p > 1 ? [`F${p - 1}-20`] : [];
      if (t > 2 && t % 4 === 0) blockers.push(`F${p}-${String(t - 2).padStart(2, '0')}`);
      tasks.push(
        makeTask({
          id,
          title: `Implement the ${id} part of the delivery stream with its tests`,
          file: `${dir}/${id}-implement-the-delivery-stream-part.md`,
          status: t <= 5 ? 'done' : 'ready',
          group: t <= 5 ? 'done' : 'blocked',
          blocked_by: blockers,
          started: t <= 5 ? '2026-12-01T10:00Z' : null,
          finished: t <= 5 ? '2026-12-01T11:00Z' : null,
          next_step: t % 3 === 0 ? `Write the tests for ${id} and wire the result into the next stream` : null,
        }),
      );
    }
  }
  return { ...makeStatus(tasks), phases };
}

describe('show_plan_graph result size', () => {
  // The client counts the serialized result against its tool-result limit (in tokens: 20 000
  // characters passed, 354 000 did not) and hands the whole structuredContent to the model.
  // This plan cost 142 KB before the payload was cut to what the screen draws; the ceiling is half of that.
  const CEILING_BYTES = 71_000;

  it('keeps the serialized result of a 200-task plan under the ceiling', () => {
    const payload = buildPlanGraphPayload({
      status: makeLargeStatus(),
      planDir: '/home/dev/project/agent_plans/large-plan',
      workspaceDir: '/home/dev/project',
      locale: 'en',
    });
    expect(payload.nodes).toHaveLength(200);
    const result = { content: [{ type: 'text', text: formatPlanGraphSummaryText(payload) }], structuredContent: payload };
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThan(CEILING_BYTES);
  });

  // With the screen data in `_meta`, the model reads only the brief: the 168-task plan that drew
  // but overflowed the model at 50 KB of structuredContent would now cost a few KB.
  const MODEL_CEILING_BYTES = 10_000;

  it('keeps what the model reads of a 200-task plan under the model ceiling, with the screen data in _meta', () => {
    const payload = buildPlanGraphPayload({
      status: makeLargeStatus(),
      planDir: '/home/dev/project/agent_plans/large-plan',
      workspaceDir: '/home/dev/project',
      locale: 'en',
    });
    const result = screenResult(formatPlanGraphSummaryText(payload), planGraphBrief(payload), payload);
    const { _meta: meta, ...modelPart } = result;
    expect(Buffer.byteLength(JSON.stringify(modelPart), 'utf8')).toBeLessThan(MODEL_CEILING_BYTES);
    expect(meta[SCREEN_DATA_META_KEY]).toBe(payload);
    // The same plan with the data in structuredContent, as the model read it before.
    expect(Buffer.byteLength(JSON.stringify(payload), 'utf8')).toBeGreaterThan(MODEL_CEILING_BYTES * 3);
    expect(result.structuredContent.criticalPath).toEqual(payload.criticalPath);
    expect(result.structuredContent.progress).toEqual(payload.progress);
  });
});
