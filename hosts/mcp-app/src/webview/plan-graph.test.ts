// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import { languagePrompt, openPlanPrompt, screenOpenPlanPrompt, screenRunTaskPrompt } from '../../../../core/panel/src/prompts.ts';
import type { ModelContextContentBlock } from './model-context.ts';
import type { PromptMessage } from './prompt-buttons.ts';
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
      resourceLinks: true,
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

  it('attaches the text alone when the host reads no plan-relay:// resources', async () => {
    const root = document.getElementById('graph-root')!;
    const updateModelContext = vi.fn(async (_params: { content: ModelContextContentBlock[] }) => ({}));
    const view = createPlanGraphView({
      root,
      getStrings: () => barEn,
      canUpdateModelContext: () => true,
      updateModelContext,
    });
    view.setData(makeGraphData());
    root.querySelector<SVGGElement>('g[data-task-id="F2-01"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    root.querySelector<HTMLButtonElement>('[data-ag-action="attach-node"]')!.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(updateModelContext).toHaveBeenLastCalledWith({
      content: [{ type: 'text', text: expect.stringContaining('F2-01 — Inline card view') as string }],
    });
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

describe('plan-graph prompt buttons', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="graph-root"></main>';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const settle = async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  };

  function mount(canSend: boolean, sendMessage = vi.fn(async (_params: PromptMessage) => ({}))) {
    const root = document.getElementById('graph-root')!;
    const view = createPlanGraphView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canSendMessage: () => canSend,
      sendMessage,
    });
    return { root, view, sendMessage };
  }

  const select = (root: HTMLElement, id: string) =>
    root.querySelector<SVGGElement>(`g[data-task-id="${id}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

  it('without the message capability: no prompt button anywhere', () => {
    const { root, view } = mount(false);
    view.setData(makeGraphData());
    select(root, 'F1-02');
    expect(root.querySelector('[data-ag-action^="prompt-"]')).toBeNull();
    view.dispose();
  });

  it('Run on a task that can run puts the shared prompt in the message box, and says it waits for Enter', async () => {
    const { root, view, sendMessage } = mount(true);
    view.setData(makeGraphData());
    select(root, 'F1-02');
    const run = root.querySelector<HTMLButtonElement>('[data-ag-action="prompt-run-task"]')!;
    expect(run.textContent).toBe(barEn['prompt.runTask']);
    expect(run.title).toBe(barEn['prompt.hint']);
    run.click();
    await settle();
    const text = screenRunTaskPrompt('demo', 'F1-02', 'en');
    expect(text).toBe(`Run the task F1-02 of the plan "demo": ${languagePrompt({ plan: 'demo', id: 'F1-02' }, 'en')}`);
    expect(sendMessage).toHaveBeenCalledWith({ role: 'user', content: [{ type: 'text', text }] });
    expect(root.querySelector('.ag-prompt-notice')?.textContent).toBe(barEn['prompt.placed'].replace('{0}', text));
    view.dispose();
  });

  it('Resume on a task in progress, nothing on a done or blocked task', () => {
    const { root, view } = mount(true);
    view.setData(makeGraphData());
    select(root, 'F2-01');
    expect(root.querySelector('[data-ag-action="prompt-run-task"]')?.textContent).toBe(barEn['prompt.resumeTask']);
    select(root, 'F1-01');
    expect(root.querySelector('[data-ag-action="prompt-run-task"]')).toBeNull();
    select(root, 'F2-02');
    expect(root.querySelector('[data-ag-action="prompt-run-task"]')).toBeNull();
    view.dispose();
  });

  it('Copy command follows the Run rule: only on a task that can run or resume', () => {
    const root = document.getElementById('graph-root')!;
    const view = createPlanGraphView({
      root,
      getStrings: () => barEn,
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canSendMessage: () => false,
      sendMessage: vi.fn(async () => ({})),
      onCopyCommand: vi.fn(async () => undefined),
    });
    const base = makeGraphData();
    const copies = (group: string) => {
      const nodes = base.nodes.map((n) => (n.id === 'F1-02' ? { ...n, group } : n));
      view.setData({ ...base, nodes } as PlanGraphViewData);
      select(root, 'F1-02');
      return root.querySelector('[data-ag-action="copy-node-cmd"]') !== null;
    };
    for (const group of ['available', 'owner', 'in-progress']) expect(copies(group), group).toBe(true);
    for (const group of ['done', 'cancelled', 'abandoned', 'blocked']) expect(copies(group), group).toBe(false);
    view.dispose();
  });

  it('Copy command copies the bare slash command, not the message box phrase', () => {
    const root = document.getElementById('graph-root')!;
    const onCopyCommand = vi.fn(async () => undefined);
    const view = createPlanGraphView({
      root,
      getStrings: () => barEn,
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canSendMessage: () => false,
      sendMessage: vi.fn(async () => ({})),
      onCopyCommand,
    });
    view.setData(makeGraphData());
    select(root, 'F1-02');
    root.querySelector<HTMLButtonElement>('[data-ag-action="copy-node-cmd"]')!.click();
    expect(onCopyCommand).toHaveBeenCalledWith('/plan-relay:plan demo F1-02');
    view.dispose();
  });

  it('Open plan in the header, with the pt-BR package for a pt-BR plan', async () => {
    const { root, view, sendMessage } = mount(true);
    view.setData(makeGraphData({ language: 'pt-BR', locale: 'pt-BR' }));
    const open = root.querySelector<HTMLButtonElement>('[data-ag-action="prompt-open-plan"]')!;
    expect(open.textContent).toBe(barPtBR['prompt.openPlan']);
    open.click();
    await settle();
    expect(sendMessage).toHaveBeenCalledWith({ role: 'user', content: [{ type: 'text', text: screenOpenPlanPrompt('demo', 'pt-BR') }] });
    expect(screenOpenPlanPrompt('demo', 'pt-BR')).toBe(`Abra o plano "demo": ${openPlanPrompt('demo', 'pt-BR')}`);
    view.dispose();
  });

  it('a refused message shows the error instead of the notice', async () => {
    const { root, view } = mount(
      true,
      vi.fn(async () => {
        throw new Error('no composer');
      }),
    );
    view.setData(makeGraphData());
    root.querySelector<HTMLButtonElement>('[data-ag-action="prompt-open-plan"]')!.click();
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('no composer');
    expect(root.querySelector('.ag-prompt-notice')).toBeNull();
    view.dispose();
  });
});

describe('plan-graph in the pane look', () => {
  const GLYPHS: Record<string, string> = { done: '●', 'in-progress': '◐', available: '○', owner: '◆', blocked: '⊘', draft: '◌' };

  /** The demo graph plus an owner node and a draft one, so every glyph of the legend is drawn. */
  function paneData(): PlanGraphViewData {
    const payload = makeGraphPayload();
    payload.nodes.push(
      { ...payload.nodes[1]!, id: 'F2-03', title: 'Owner call', file: 'phase-2-ui/F2-03-owner.md', group: 'owner', blockedBy: [] },
      { ...payload.nodes[1]!, id: 'F2-04', title: 'Rough idea', file: 'phase-2-ui/F2-04-draft.md', group: 'draft', blockedBy: [] },
    );
    return asPlanGraphPayload(payload)!;
  }

  const mount = (strings: typeof barEn | typeof barPtBR = barEn) => {
    const root = document.getElementById('graph-root')!;
    const view = createPlanGraphView({
      root,
      getStrings: () => strings,
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
    });
    view.setData(paneData());
    return { root, view };
  };

  beforeEach(() => {
    document.body.innerHTML = '<main id="graph-root"></main>';
    document.documentElement.dataset.look = 'pane';
  });

  afterEach(() => {
    delete document.documentElement.dataset.look;
    document.body.innerHTML = '';
  });

  it('draws each state glyph beside the node id, with the state in the node label too', () => {
    const { root } = mount();
    const byId = new Map(paneData().nodes.map((n) => [n.id, n.group]));
    for (const [id, group] of byId) {
      const node = root.querySelector<SVGGElement>(`g[data-task-id="${id}"]`)!;
      expect(node.querySelector('.pl-node-glyph')?.textContent, id).toBe(GLYPHS[group]);
      expect(node.classList.contains(`pl-node-${group}`), id).toBe(true);
      expect(node.querySelector('.ag-dag-node-stripe'), id).toBeNull();
      expect(node.getAttribute('aria-label'), id).toMatch(/\S+, \S/);
    }
    // The ID text carries no color-only critical mark: the star is gone, the stroke and the label say it.
    expect(root.querySelector('g[data-task-id="F2-01"] .ag-dag-node-id')?.textContent).toBe('F2-01');
    expect(root.querySelector('g[data-task-id="F2-01"]')?.getAttribute('aria-label')).toContain(', critical path');
    expect(root.querySelector('g[data-task-id="F2-04"] .ag-dag-node-box')?.getAttribute('stroke-dasharray')).toBe('4 3');
  });

  it('draws the edges before the nodes, so a node covers an edge that runs under it', () => {
    const { root } = mount();
    const edges = root.querySelector('.ag-dag-edges')!;
    const nodes = root.querySelector('.ag-dag-nodes')!;
    expect(edges.compareDocumentPosition(nodes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws a one-line legend of seven items, each a glyph and a word', () => {
    const { root } = mount();
    const items = [...root.querySelectorAll('.pl-legend > span')];
    expect(items).toHaveLength(7);
    expect(items.map((i) => i.querySelector('b')?.textContent)).toEqual(['●', '◐', '○', '◆', '⊘', '◌', '━']);
    for (const item of items) expect((item.textContent ?? '').length).toBeGreaterThan(2);
    expect(items.map((i) => i.textContent)).toEqual([
      '●done',
      '◐in progress',
      '○free',
      '◆with you',
      '⊘waiting',
      '◌draft',
      '━critical path',
    ]);
    expect(root.querySelector('.ag-graph-legend')).toBeNull();
  });

  it('colors the owner glyph with the pane warning color, and the other states as the pane does', () => {
    const css = readFileSync(join(import.meta.dirname, '../../media/pane-look.css'), 'utf8');
    const body = (selector: string): string => {
      const at = css.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };
    expect(body(":root[data-look='pane'] .pl-node-owner .pl-node-glyph")).toContain('fill: var(--pl-state-owner)');
    expect(body(":root[data-look='pane'] .pl-node-in-progress .pl-node-glyph")).toContain('fill: var(--pl-state-in-progress)');
    expect(body(":root[data-look='pane'] .pl-node-done .pl-node-glyph")).toContain('fill: var(--pl-state-done)');
    for (const group of ['available', 'blocked', 'draft']) {
      expect(body(`:root[data-look='pane'] .pl-node-${group} .pl-node-glyph`), group).toContain(`fill: var(--pl-state-${group})`);
    }
    expect(css).toMatch(/--pl-state-owner: var\(--pl-warning\)/);
    expect(body(":root[data-look='pane'] .ag-dag-edge.is-critical")).toContain('stroke: var(--pl-accent)');
  });

  it('wraps the graph in a card and titles the screen with the plan, the task count and the critical path', () => {
    const { root } = mount();
    expect(root.querySelector('.ag-graph-canvas')?.classList.contains('pl-graph-canvas')).toBe(true);
    expect(root.querySelector('.ag-inline-title')?.textContent).toBe('demo · graph');
    expect(root.querySelector('.pl-count')?.textContent).toBe('6 tasks · critical path of 3');
  });

  it('draws the node card with the glyph, the id, the title, the critical badge and the facts the payload has', () => {
    const { root } = mount();
    root.querySelector<SVGGElement>('g[data-task-id="F2-01"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const card = root.querySelector<HTMLElement>('.ag-graph-inspector')!;
    expect(card.classList.contains('pl-card')).toBe(true);
    expect(card.querySelector('.pl-glyph')?.textContent).toBe('◐');
    expect(card.querySelector('.pl-id')?.textContent).toBe('F2-01');
    expect(card.querySelector('.pl-heading')?.textContent).toBe('Inline card view');
    expect(card.querySelector('.pl-badge')?.textContent).toBe('critical path');
    expect(card.querySelector('.pl-caption')?.textContent).toBe('in progress · Phase 2 — UI · code · senior');
  });

  it('keeps the owner and waiting words in pt-BR', () => {
    const { root } = mount(barPtBR);
    const words = [...root.querySelectorAll('.pl-legend > span')].map((i) => i.textContent);
    expect(words).toContain('◆com você');
    expect(words).toContain('⊘esperando');
    expect(words).toContain('━caminho crítico');
  });

  it('leaves the Antigravity drawing as it was when the look is not switched on', () => {
    delete document.documentElement.dataset.look;
    const { root } = mount();
    expect(root.querySelector('.pl-node-glyph')).toBeNull();
    expect(root.querySelector('.pl-legend')).toBeNull();
    expect(root.querySelector('.ag-graph-legend')).not.toBeNull();
    expect(root.querySelector('g[data-task-id="F2-01"] .ag-dag-node-stripe')).not.toBeNull();
    expect(root.querySelector('.ag-inline-title')?.textContent).toBe('demo · Dependency Graph');
  });
});
