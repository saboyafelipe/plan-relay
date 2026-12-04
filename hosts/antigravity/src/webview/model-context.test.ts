// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import {
  bindPanel,
  ideasView,
  planView,
  type HostChannel,
  type HostMessage,
  type IdeasView,
  type PlanView,
  type WebviewMessage,
} from '../../../../core/panel/src/index.ts';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import {
  buildIdeaResourceLink,
  buildPlanResourceLink,
  buildTaskResourceLink,
  createModelContextManager,
  formatIdeaContext,
  formatPlanContext,
  formatTaskContext,
  hasModelContextCapability,
  ideaResourceUri,
  planResourceUri,
  taskResourceUri,
  type ModelContextSnapshot,
} from './model-context.ts';

const WORKSPACE = '/ws';
const PLAN_ID = '/ws/agent_plans/demo';
const IDEA_ID = '/ws/agent_plans/_ideas/auth-flow.md';

function makePlan(): PlanView {
  return planView(
    {
      name: 'demo',
      folder: PLAN_ID,
      status: {
        progress: { done: 1, total: 3, pct: 33 },
        phases: [
          {
            title: 'Phase 1 — UI',
            dir: 'phase-1-ui',
            done: 1,
            total: 3,
            in_progress: 1,
          },
        ],
        parallel: ['F1-02'],
        run: null,
        tasks: [
          {
            id: 'F1-01',
            title: 'Bootstrap',
            file: 'phase-1-ui/F1-01-bootstrap.md',
            group: 'done',
            type: 'code',
            track: 'ui',
            tier: 'junior',
            repos: [],
            blocked_by: [],
            waiting_on: [],
            unblocks: 1,
            started: '2026-12-01T10:00Z',
            finished: '2026-12-01T11:00Z',
            next_step: null,
          },
          {
            id: 'F1-02',
            title: 'Attach context button',
            file: 'phase-1-ui/F1-02-attach.md',
            group: 'in-progress',
            type: 'code',
            track: 'ui',
            tier: 'mid',
            repos: [],
            blocked_by: ['F1-01'],
            waiting_on: [],
            unblocks: 1,
            started: '2026-12-02T10:00Z',
            finished: null,
            next_step: 'Wire updateModelContext call',
          },
          {
            id: 'F1-03',
            title: 'Follow-up review',
            file: 'phase-1-ui/F1-03-review.md',
            group: 'blocked',
            type: 'review',
            track: 'ui',
            tier: 'mid',
            repos: [],
            blocked_by: ['F1-02'],
            waiting_on: ['F1-02'],
            unblocks: 0,
            started: null,
            finished: null,
            next_step: null,
          },
        ],
      },
    },
    new Date('2026-12-02T12:00Z'),
  );
}

function makeIdeas(): IdeasView {
  return ideasView(
    [
      {
        file: IDEA_ID,
        slug: 'auth-flow',
        title: 'OAuth device flow',
        status: 'refining',
        openQuestions: 2,
        plan: null,
      },
      {
        file: '/ws/agent_plans/_ideas/mapped-idea.md',
        slug: 'mapped-idea',
        title: 'Mapped idea',
        status: 'mapped',
        openQuestions: 0,
        plan: 'agent_plans/demo',
      },
    ],
    ['refine', 'map', 'open', 'new'],
  );
}

function rel(target: string): string {
  return target.startsWith(`${WORKSPACE}/`) ? target.slice(WORKSPACE.length + 1) : target;
}

async function flushMutations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function mountPanelHarness(opts: { canUpdateModelContext: boolean; lang?: 'en' | 'pt-BR' }) {
  const plan = makePlan();
  const ideas = makeIdeas();
  const lang = opts.lang ?? 'en';
  let snapshot: ModelContextSnapshot = {
    plans: [plan],
    ideas,
    language: lang,
  };

  const contextBar = document.createElement('div');
  contextBar.id = 'ag-context-bar';
  contextBar.className = 'ag-context-bar';
  contextBar.hidden = true;

  const panel = document.createElement('main');
  panel.id = 'panel';
  document.body.append(contextBar, panel);

  const listeners = new Set<(m: unknown) => void>();
  const sentMessages: WebviewMessage[] = [];
  const updateModelContext = vi.fn(async () => ({}));

  const emit = (m: HostMessage) => {
    for (const listener of listeners) listener(m);
  };

  const channel: HostChannel = {
    send(message) {
      sentMessages.push(message);
      if (message.type === 'ready') {
        emit({
          type: 'status',
          plans: [...snapshot.plans],
          ...(snapshot.ideas ? { ideas: snapshot.ideas } : {}),
          updated: '12:00',
        });
      }
    },
    onReceive(handle) {
      listeners.add(handle);
      return () => listeners.delete(handle);
    },
    readSaved() {
      return undefined;
    },
    save() {},
  };

  const binding = bindPanel(panel, channel, stringsFor(lang), { actionsInRow: true });
  const manager = createModelContextManager({
    panelRoot: panel,
    contextBar,
    getSnapshot: () => snapshot,
    isSupported: () => opts.canUpdateModelContext,
    updateModelContext,
    getStrings: () => (lang === 'pt-BR' ? barPtBR : barEn),
    relativeToWorkspace: rel,
  });

  return {
    panel,
    contextBar,
    sentMessages,
    updateModelContext,
    manager,
    emitStatus(next: ModelContextSnapshot) {
      snapshot = next;
      emit({
        type: 'status',
        plans: [...next.plans],
        ...(next.ideas ? { ideas: next.ideas } : {}),
        updated: '12:01',
      });
    },
    dispose() {
      manager.dispose();
      binding.dispose();
    },
  };
}

describe('hasModelContextCapability', () => {
  it('returns true when updateModelContext is present and false otherwise', () => {
    expect(hasModelContextCapability(undefined)).toBe(false);
    expect(hasModelContextCapability({})).toBe(false);
    expect(hasModelContextCapability({ message: {} })).toBe(false);
    expect(hasModelContextCapability({ updateModelContext: {} })).toBe(true);
    expect(hasModelContextCapability({ updateModelContext: { text: {} } })).toBe(true);
  });
});

describe('context formatters', () => {
  it('formats a structured task summary with relative file path, status, and next step', () => {
    const plan = makePlan();
    const task = plan.tasks[1]!;
    const text = formatTaskContext(plan, task, rel);

    expect(text).toContain('demo (agent_plans/demo)');
    expect(text).toContain('F1-02 — Attach context button');
    expect(text).toContain('agent_plans/demo/phase-1-ui/F1-02-attach.md');
    expect(text).toContain('Status: in-progress');
    expect(text).toContain('Phase: Phase 1 — UI');
    expect(text).toContain('Next step: Wire updateModelContext call');
    expect(text).toContain('Blocked by: F1-01');
  });

  it('omits empty next step and formats idea and plan summaries concisely', () => {
    const plan = makePlan();
    const doneTask = plan.tasks[0]!;
    expect(formatTaskContext(plan, doneTask, rel)).not.toContain('Next step:');

    const ideas = makeIdeas();
    const ideaText = formatIdeaContext(ideas.items[0]!, rel);
    expect(ideaText).toContain('auth-flow — OAuth device flow');
    expect(ideaText).toContain('agent_plans/_ideas/auth-flow.md');
    expect(ideaText).toContain('Status: refining');
    expect(ideaText).toContain('Open questions: 2');

    const mappedText = formatIdeaContext(ideas.items[1]!, rel);
    expect(mappedText).toContain('Mapped plan: agent_plans/demo');

    const planText = formatPlanContext(plan, rel);
    expect(planText).toContain('Plan: demo');
    expect(planText).toContain('agent_plans/demo/PLAN.md');
    expect(planText).toContain('Progress: 1/3 (33%)');
    expect(planText).toContain('In progress: F1-02');
    expect(planText).toContain('Ready in parallel: F1-02');
  });

  it('builds plan-relay:// resource URIs and resource_link blocks for tasks, ideas, and plans', () => {
    expect(planResourceUri('my plan')).toBe('plan-relay://plan/my%20plan/plan.md');
    expect(taskResourceUri('my plan', 'F1-02.1')).toBe('plan-relay://plan/my%20plan/task/F1-02.1');
    expect(ideaResourceUri('auth-flow')).toBe('plan-relay://idea/auth-flow');

    const plan = makePlan();
    const task = plan.tasks[1]!;
    expect(buildTaskResourceLink(plan, task, rel)).toEqual({
      type: 'resource_link',
      uri: 'plan-relay://plan/demo/task/F1-02',
      name: 'F1-02 — Attach context button',
      description: 'Task F1-02 (in-progress) in plan demo: agent_plans/demo/phase-1-ui/F1-02-attach.md',
      mimeType: 'text/markdown',
    });

    const ideas = makeIdeas();
    expect(buildIdeaResourceLink(ideas.items[0]!, rel)).toEqual({
      type: 'resource_link',
      uri: 'plan-relay://idea/auth-flow',
      name: 'auth-flow — OAuth device flow',
      description: 'Idea auth-flow (refining): agent_plans/_ideas/auth-flow.md',
      mimeType: 'text/markdown',
    });

    expect(buildPlanResourceLink(plan, rel)).toEqual({
      type: 'resource_link',
      uri: 'plan-relay://plan/demo/plan.md',
      name: 'demo — PLAN.md',
      description: 'Plan demo overview (1/3 done, 33%): agent_plans/demo/PLAN.md',
      mimeType: 'text/markdown',
    });

    const erroredPlan = planView(
      {
        name: 'broken',
        folder: '/ws/agent_plans/broken',
        error: { code: 'folderMissing', args: ['/ws/agent_plans/broken'] },
      },
      new Date('2026-12-02T12:00Z'),
      stringsFor('en'),
    );
    expect(buildPlanResourceLink(erroredPlan, rel)).toEqual({
      type: 'resource_link',
      uri: 'plan-relay://plan/broken/plan.md',
      name: 'broken — PLAN.md',
      description: `Plan broken overview (error: ${erroredPlan.error}): agent_plans/broken/PLAN.md`,
      mimeType: 'text/markdown',
    });
  });
});

describe('createModelContextManager', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('attaches a task from the detail dialog in aux_pane, confirms inline and in the top bar, and clears on demand', async () => {
    const h = mountPanelHarness({ canUpdateModelContext: true });
    try {
      await flushMutations();

      // Expand plan and open task detail F1-02.
      h.panel.querySelector<HTMLElement>(`[data-action="toggle"][data-plan="${PLAN_ID}"]`)?.click();
      h.panel.querySelector<HTMLElement>(`[data-action="detail"][data-plan="${PLAN_ID}"][data-id="F1-02"]`)?.click();
      await flushMutations();

      const dialog = h.panel.querySelector<HTMLDialogElement>('dialog.dlg')!;
      expect(dialog).not.toBeNull();
      expect(h.updateModelContext).not.toHaveBeenCalled();

      const attachBtn = dialog.querySelector<HTMLButtonElement>('[data-ag-action="attach"]');
      expect(attachBtn).not.toBeNull();
      expect(attachBtn?.textContent).toContain('Attach to chat');

      attachBtn!.click();
      await flushMutations();

      expect(h.updateModelContext).toHaveBeenCalledTimes(1);
      expect(h.updateModelContext).toHaveBeenLastCalledWith({
        content: [
          {
            type: 'text',
            text: expect.stringContaining('F1-02 — Attach context button') as string,
          },
          {
            type: 'resource_link',
            uri: 'plan-relay://plan/demo/task/F1-02',
            name: 'F1-02 — Attach context button',
            description: expect.stringContaining('agent_plans/demo/phase-1-ui/F1-02-attach.md') as string,
            mimeType: 'text/markdown',
          },
        ],
      });
      // Must never send a chat message automatically.
      expect(h.sentMessages.some((m) => m.type === 'execute' || m.type === 'run')).toBe(false);

      // Top bar confirmation + clear button visible.
      expect(h.contextBar.hidden).toBe(false);
      expect(h.contextBar.textContent).toContain('F1-02 — Attach context button');
      const barClear = h.contextBar.querySelector<HTMLButtonElement>('.ag-context-clear');
      expect(barClear).not.toBeNull();

      // Inline confirmation inside the open dialog + clear button.
      const inline = dialog.querySelector<HTMLElement>('.ag-context-inline');
      expect(inline).not.toBeNull();
      const inlineClear = inline!.querySelector<HTMLButtonElement>('[data-ag-action="clear-context"]');
      expect(inlineClear).not.toBeNull();
      expect(document.activeElement).toBe(inlineClear);
      expect(dialog.querySelector('[data-ag-action="attach"]')).toBeNull();

      // Clearing from inside the dialog sends content: [] and restores the attach button.
      inlineClear!.click();
      await flushMutations();

      expect(h.updateModelContext).toHaveBeenCalledTimes(2);
      expect(h.updateModelContext).toHaveBeenLastCalledWith({ content: [] });
      expect(h.contextBar.hidden).toBe(true);
      expect(dialog.querySelector('.ag-context-inline')).toBeNull();
      const restoredAttach = dialog.querySelector<HTMLButtonElement>('[data-ag-action="attach"]');
      expect(restoredAttach).not.toBeNull();
      expect(document.activeElement).toBe(restoredAttach);

      // Re-attach, close dialog, and clear from the persistent top bar.
      restoredAttach!.click();
      await flushMutations();
      expect(h.contextBar.hidden).toBe(false);

      dialog.querySelector<HTMLButtonElement>('[data-action="close"]')?.click();
      await flushMutations();
      expect(h.panel.querySelector('dialog.dlg')).toBeNull();
      expect(h.contextBar.hidden).toBe(false);

      h.contextBar.querySelector<HTMLButtonElement>('.ag-context-clear')?.click();
      await flushMutations();
      expect(h.updateModelContext).toHaveBeenLastCalledWith({ content: [] });
      expect(h.contextBar.hidden).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it('attaches an idea from the idea detail dialog and preserves confirmation across background refreshes', async () => {
    const h = mountPanelHarness({ canUpdateModelContext: true, lang: 'pt-BR' });
    try {
      h.panel.querySelector<HTMLElement>('[data-action="tab"][data-tab="ideas"]')?.click();
      await flushMutations();

      h.panel.querySelector<HTMLElement>(`[data-action="idea-detail"][data-idea="${IDEA_ID}"]`)?.click();
      await flushMutations();

      const dialog = h.panel.querySelector<HTMLDialogElement>('dialog.dlg')!;
      const attachBtn = dialog.querySelector<HTMLButtonElement>('[data-ag-action="attach"]');
      expect(attachBtn?.textContent).toContain('Anexar ao chat');

      attachBtn!.click();
      await flushMutations();

      expect(h.updateModelContext).toHaveBeenCalledTimes(1);
      expect(h.updateModelContext).toHaveBeenLastCalledWith({
        content: [
          { type: 'text', text: expect.stringContaining('agent_plans/_ideas/auth-flow.md') as string },
          {
            type: 'resource_link',
            uri: 'plan-relay://idea/auth-flow',
            name: 'auth-flow — OAuth device flow',
            description: expect.stringContaining('agent_plans/_ideas/auth-flow.md') as string,
            mimeType: 'text/markdown',
          },
        ],
      });
      expect(h.contextBar.textContent).toContain('Anexado à próxima mensagem:');
      expect(h.contextBar.textContent).toContain('Limpar');

      // Background refresh redraws #panel without calling updateModelContext again.
      h.emitStatus({ plans: [makePlan()], ideas: makeIdeas(), language: 'pt-BR' });
      await flushMutations();

      expect(h.updateModelContext).toHaveBeenCalledTimes(1);
      const redrawnDialog = h.panel.querySelector<HTMLDialogElement>('dialog.dlg')!;
      expect(redrawnDialog.querySelector('.ag-context-inline')).not.toBeNull();
      expect(h.contextBar.hidden).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it('attaches a plan from the plan overflow menu and closes the menu', async () => {
    const h = mountPanelHarness({ canUpdateModelContext: true });
    try {
      h.panel.querySelector<HTMLElement>(`[data-action="menu"][data-plan="${PLAN_ID}"]`)?.click();
      await flushMutations();

      const menuItem = h.panel.querySelector<HTMLButtonElement>('.menu [data-ag-action="attach-plan"]');
      expect(menuItem).not.toBeNull();
      expect(menuItem?.textContent).toContain('Attach plan to chat');

      menuItem!.click();
      await flushMutations();

      expect(h.updateModelContext).toHaveBeenCalledTimes(1);
      expect(h.updateModelContext).toHaveBeenLastCalledWith({
        content: [
          { type: 'text', text: expect.stringContaining('agent_plans/demo/PLAN.md') as string },
          {
            type: 'resource_link',
            uri: 'plan-relay://plan/demo/plan.md',
            name: 'demo — PLAN.md',
            description: expect.stringContaining('agent_plans/demo/PLAN.md') as string,
            mimeType: 'text/markdown',
          },
        ],
      });
      expect(h.panel.querySelector('.menu')).toBeNull();
      expect(h.contextBar.hidden).toBe(false);
      expect(h.contextBar.textContent).toContain('demo');
    } finally {
      h.dispose();
    }
  });

  it('hides all attach controls in global view (without updateModelContext capability)', async () => {
    const h = mountPanelHarness({ canUpdateModelContext: false });
    try {
      await flushMutations();

      h.panel.querySelector<HTMLElement>(`[data-action="toggle"][data-plan="${PLAN_ID}"]`)?.click();
      h.panel.querySelector<HTMLElement>(`[data-action="menu"][data-plan="${PLAN_ID}"]`)?.click();
      await flushMutations();
      expect(h.panel.querySelector('.menu [data-ag-action="attach-plan"]')).toBeNull();

      h.panel.querySelector<HTMLElement>(`[data-action="detail"][data-plan="${PLAN_ID}"][data-id="F1-02"]`)?.click();
      await flushMutations();
      expect(h.panel.querySelector('dialog.dlg [data-ag-action="attach"]')).toBeNull();

      h.panel.querySelector<HTMLElement>('dialog.dlg [data-action="close"]')?.click();
      h.panel.querySelector<HTMLElement>('[data-action="tab"][data-tab="ideas"]')?.click();
      h.panel.querySelector<HTMLElement>(`[data-action="idea-detail"][data-idea="${IDEA_ID}"]`)?.click();
      await flushMutations();
      expect(h.panel.querySelector('dialog.dlg [data-ag-action="attach"]')).toBeNull();
      expect(h.contextBar.hidden).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it('surfaces an inline alert without marking attached if updateModelContext rejects', async () => {
    const h = mountPanelHarness({ canUpdateModelContext: true });
    h.updateModelContext.mockRejectedValueOnce(new Error('Host rejected context'));
    try {
      h.panel.querySelector<HTMLElement>(`[data-action="toggle"][data-plan="${PLAN_ID}"]`)?.click();
      h.panel.querySelector<HTMLElement>(`[data-action="detail"][data-plan="${PLAN_ID}"][data-id="F1-02"]`)?.click();
      await flushMutations();

      const dialog = h.panel.querySelector<HTMLDialogElement>('dialog.dlg')!;
      dialog.querySelector<HTMLButtonElement>('[data-ag-action="attach"]')?.click();
      await flushMutations();

      expect(h.contextBar.hidden).toBe(true);
      expect(dialog.querySelector('.ag-context-inline')).toBeNull();
      const alert = dialog.querySelector<HTMLElement>('.ag-context-error[role="alert"]');
      expect(alert?.textContent).toContain('Host rejected context');
    } finally {
      h.dispose();
    }
  });
});
