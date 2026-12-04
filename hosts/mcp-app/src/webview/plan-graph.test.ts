// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import type { ModelContextContentBlock } from './model-context.ts';
import {
  asPlanGraphPayload,
  buildGraphPlanResourceLink,
  buildGraphTaskResourceLink,
  computeDagLayout,
  createPlanGraphView,
  type PlanGraphPayloadData,
  type PlanGraphViewData,
} from './plan-graph.ts';

/** A `show_plan_graph` payload as the server sends it. */
function makeGraphPayload(): PlanGraphPayloadData {
  return {
    kind: 'plan-graph',
    plan: '/ws/agent_plans/demo',
    planName: 'demo',
    planRelativePath: 'agent_plans/demo',
    language: 'en',
    locale: 'en',
    progress: { done: 1, total: 4, pct: 25 },
    phases: [
      { dir: 'phase-1-core', title: 'Phase 1 — Core', done: 1, total: 2, pct: 50 },
      { dir: 'phase-2-ui', title: 'Phase 2 — UI', done: 0, total: 2, pct: 0 },
    ],
    nodes: [
      {
        id: 'F1-01',
        title: 'Bootstrap core',
        file: 'phase-1-core/F1-01-bootstrap.md',
        group: 'done',
        type: 'code',
        track: 'core',
        tier: 'junior',
        blockedBy: [],
        unblocks: ['F1-02', 'F2-01'],
        nextStep: null,
      },
      {
        id: 'F1-02',
        title: 'Side branch',
        file: 'phase-1-core/F1-02-side.md',
        group: 'available',
        type: 'code',
        track: 'core',
        tier: 'mid',
        blockedBy: ['F1-01'],
        unblocks: [],
        nextStep: null,
      },
      {
        id: 'F2-01',
        title: 'Inline card view',
        file: 'phase-2-ui/F2-01-card.md',
        group: 'in-progress',
        type: 'code',
        track: 'ui',
        tier: 'senior',
        blockedBy: ['F1-01'],
        unblocks: ['F2-02'],
        nextStep: 'Wire SVG node click handler',
      },
      {
        id: 'F2-02',
        title: 'Verify graph E2E',
        file: 'phase-2-ui/F2-02-verify.md',
        group: 'blocked',
        type: 'review',
        track: 'ui',
        tier: 'mid',
        blockedBy: ['F2-01', 'F0-09'],
        unblocks: [],
        nextStep: null,
      },
    ],
    criticalPath: ['F1-01', 'F2-01', 'F2-02'],
    cycleTasks: [],
    excludedCount: 0,
    includeDone: true,
    parallel: ['F1-02'],
  };
}

/** The same graph as the screen draws it. */
function makeGraphData(overrides: Partial<PlanGraphViewData> = {}): PlanGraphViewData {
  return { ...asPlanGraphPayload(makeGraphPayload())!, ...overrides };
}

describe('plan-graph webview component', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="graph-root"></main>';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('validates payloads, builds resource_link blocks, and computes layered DAG coordinates', () => {
    expect(asPlanGraphPayload(null)).toBeUndefined();
    expect(asPlanGraphPayload({ kind: 'other' })).toBeUndefined();

    expect(asPlanGraphPayload({ kind: 'plan-graph', plan: '/ws/p', planName: 'p', nodes: [], phases: [] })).toBeUndefined();

    // The screen derives each node's phase, phase title and critical flag, and the edges between
    // visible nodes (a blocker outside the payload, F0-09, draws no edge).
    const data = makeGraphData();
    expect(data.nodes.map((n) => [n.id, n.phase, n.phaseTitle, n.onCriticalPath])).toEqual([
      ['F1-01', 'phase-1-core', 'Phase 1 — Core', true],
      ['F1-02', 'phase-1-core', 'Phase 1 — Core', false],
      ['F2-01', 'phase-2-ui', 'Phase 2 — UI', true],
      ['F2-02', 'phase-2-ui', 'Phase 2 — UI', true],
    ]);
    expect(data.edges).toEqual([
      { from: 'F1-01', to: 'F1-02', critical: false },
      { from: 'F1-01', to: 'F2-01', critical: true },
      { from: 'F2-01', to: 'F2-02', critical: true },
    ]);
    expect(data.nodes[2]).toMatchObject(makeGraphPayload().nodes[2]!);

    expect(buildGraphPlanResourceLink(data)).toEqual({
      type: 'resource_link',
      uri: 'plan-relay://plan/demo/plan.md',
      name: 'demo — PLAN.md',
      description: 'Plan demo overview (1/4 done, 25%): agent_plans/demo/PLAN.md',
      mimeType: 'text/markdown',
    });

    const node = data.nodes[2]!;
    expect(buildGraphTaskResourceLink(data, node)).toEqual({
      type: 'resource_link',
      uri: 'plan-relay://plan/demo/task/F2-01',
      name: 'F2-01 — Inline card view',
      description: 'Task F2-01 (in-progress) in plan demo: agent_plans/demo/phase-2-ui/F2-01-card.md',
      mimeType: 'text/markdown',
    });

    const layout = computeDagLayout(data.nodes, data.edges, data.phases);
    expect(layout.phaseBands).toHaveLength(2);
    expect(layout.nodes).toHaveLength(4);
    expect(layout.edges).toHaveLength(3);
    const f101 = layout.nodes.find((n) => n.node.id === 'F1-01')!;
    const f102 = layout.nodes.find((n) => n.node.id === 'F1-02')!;
    const f201 = layout.nodes.find((n) => n.node.id === 'F2-01')!;
    const f202 = layout.nodes.find((n) => n.node.id === 'F2-02')!;
    expect(f101.x).toBeLessThan(f102.x);
    expect(f102.x).toBeLessThan(f201.x);
    expect(f201.x).toBeLessThan(f202.x);
    expect(layout.height).toBeLessThan(400);
  });

  it('renders interactive SVG nodes, highlights critical path, inspects on click, and attaches resource_link', async () => {
    const root = document.getElementById('graph-root')!;
    const updateModelContext = vi.fn(async (_params: { content: ModelContextContentBlock[] }) => ({}));
    const onOpenFile = vi.fn(async () => undefined);

    const view = createPlanGraphView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => true,
      updateModelContext,
      canOpenFile: () => true,
      onOpenFile,
    });

    const data = makeGraphData();
    view.setData(data);

    const svgNodes = root.querySelectorAll('g[data-task-id]');
    expect(svgNodes).toHaveLength(4);

    const f201Node = root.querySelector<SVGGElement>('g[data-task-id="F2-01"]')!;
    const f102Node = root.querySelector<SVGGElement>('g[data-task-id="F1-02"]')!;
    expect(f201Node.classList.contains('is-critical')).toBe(true);
    expect(f102Node.classList.contains('is-critical')).toBe(false);

    const criticalEdges = root.querySelectorAll('path.ag-dag-edge.is-critical');
    expect(criticalEdges).toHaveLength(2);

    // Click node F2-01 to inspect it.
    f201Node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const inspector = root.querySelector<HTMLElement>('.ag-graph-inspector')!;
    expect(inspector.textContent).toContain('F2-01');
    expect(inspector.textContent).toContain('Inline card view');
    expect(inspector.textContent).toContain('Wire SVG node click handler');

    // Attach F2-01 via resource_link.
    const attachBtn = inspector.querySelector<HTMLButtonElement>('[data-ag-action="attach-node"]')!;
    expect(attachBtn).not.toBeNull();
    attachBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(updateModelContext).toHaveBeenCalledTimes(1);
    expect(updateModelContext).toHaveBeenLastCalledWith({
      content: [
        { type: 'text', text: expect.stringContaining('F2-01 — Inline card view') as string },
        {
          type: 'resource_link',
          uri: 'plan-relay://plan/demo/task/F2-01',
          name: 'F2-01 — Inline card view',
          description: expect.stringContaining('agent_plans/demo/phase-2-ui/F2-01-card.md') as string,
          mimeType: 'text/markdown',
        },
      ],
    });

    // Confirmation + clear button appear and send content: [] on clear.
    const clearBtn = root.querySelector<HTMLButtonElement>('[data-ag-action="clear-context"]')!;
    expect(clearBtn).not.toBeNull();
    clearBtn.click();
    await Promise.resolve();
    expect(updateModelContext).toHaveBeenLastCalledWith({ content: [] });

    // Open file button invokes onOpenFile.
    inspector.querySelector<HTMLButtonElement>('[data-ag-action="open-node-file"]')?.click();
    expect(onOpenFile).toHaveBeenCalledWith('/ws/agent_plans/demo', 'phase-2-ui/F2-01-card.md');

    // Clicking blocker chip jumps selection to F1-01.
    inspector.querySelector<HTMLButtonElement>('[data-ag-jump="F1-01"]')?.click();
    expect(root.querySelector('.ag-graph-inspector')?.textContent).toContain('Bootstrap core');

    // Toggle "Critical path only" hides F1-02.
    const criticalToggle = root.querySelector<HTMLInputElement>('[data-ag-filter="critical-only"]')!;
    criticalToggle.checked = true;
    criticalToggle.dispatchEvent(new Event('change'));
    expect(root.querySelectorAll('g[data-task-id]')).toHaveLength(3);
    expect(root.querySelector('g[data-task-id="F1-02"]')).toBeNull();

    view.dispose();
  });

  it('hides attach controls when updateModelContext is unavailable and supports keyboard activation', () => {
    const root = document.getElementById('graph-root')!;
    const view = createPlanGraphView({
      root,
      getStrings: () => barEn,
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
    });

    view.setData(makeGraphData());
    expect(root.querySelector('[data-ag-action="attach-plan"]')).toBeNull();

    const f202Node = root.querySelector<SVGGElement>('g[data-task-id="F2-02"]')!;
    f202Node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(root.querySelector('.ag-graph-inspector')?.textContent).toContain('Verify graph E2E');
    expect(root.querySelector('[data-ag-action="attach-node"]')).toBeNull();

    view.dispose();
  });
});
