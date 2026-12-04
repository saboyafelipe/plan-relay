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
} from '../../../../core/panel/src/index.ts';
import { applyFocusDirective, createFocusCoordinator, extractFocusDirective } from './focus.ts';

const WORKSPACE = '/ws';

function makePlans(): PlanView[] {
  const manyTasks = Array.from({ length: 10 }, (_, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    return {
      id: `F2-${num}`,
      title: `Task ${num}`,
      file: `phase-2-many/F2-${num}.md`,
      group: idx === 0 ? ('in-progress' as const) : ('available' as const),
      type: 'code' as const,
      track: 'core',
      tier: 'mid' as const,
      repos: [],
      blocked_by: [],
      waiting_on: [],
      unblocks: 0,
      started: idx === 0 ? '2026-12-01T10:00Z' : null,
      finished: null,
      next_step: null,
    };
  });

  const alpha = planView(
    {
      name: 'alpha-plan',
      folder: `${WORKSPACE}/agent_plans/alpha-plan`,
      status: {
        progress: { done: 2, total: 12, pct: 17 },
        phases: [
          { title: 'Phase 1 — Done', dir: 'phase-1-done', done: 2, total: 2, in_progress: 0 },
          { title: 'Phase 2 — Many', dir: 'phase-2-many', done: 0, total: 10, in_progress: 1 },
        ],
        parallel: ['F2-02'],
        run: null,
        tasks: [
          {
            id: 'F1-01',
            title: 'Bootstrap',
            file: 'phase-1-done/F1-01.md',
            group: 'done',
            type: 'code',
            track: 'core',
            tier: 'junior',
            repos: [],
            blocked_by: [],
            waiting_on: [],
            unblocks: 1,
            started: '2026-12-01T08:00Z',
            finished: '2026-12-01T09:00Z',
            next_step: null,
          },
          {
            id: 'F1-02',
            title: 'Done check',
            file: 'phase-1-done/F1-02.md',
            group: 'done',
            type: 'code',
            track: 'core',
            tier: 'junior',
            repos: [],
            blocked_by: ['F1-01'],
            waiting_on: [],
            unblocks: 0,
            started: '2026-12-01T09:00Z',
            finished: '2026-12-01T10:00Z',
            next_step: null,
          },
          ...manyTasks,
        ],
      },
    },
    new Date('2026-12-02T12:00Z'),
  );

  const beta = planView(
    {
      name: 'beta-plan',
      folder: `${WORKSPACE}/agent_plans/beta-plan`,
      status: {
        progress: { done: 0, total: 1, pct: 0 },
        phases: [{ title: 'Phase 1 — Setup', dir: 'phase-1-setup', done: 0, total: 1, in_progress: 0 }],
        parallel: ['B1-01'],
        run: null,
        tasks: [
          {
            id: 'B1-01',
            title: 'Beta task',
            file: 'phase-1-setup/B1-01.md',
            group: 'available',
            type: 'code',
            track: 'ui',
            tier: 'mid',
            repos: [],
            blocked_by: [],
            waiting_on: [],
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

  return [alpha, beta];
}

function makeIdeas(): IdeasView {
  return ideasView(
    [
      {
        file: `${WORKSPACE}/agent_plans/_ideas/fast-ui.md`,
        slug: 'fast-ui',
        title: 'Fast UI',
        status: 'open',
        openQuestions: 2,
        plan: null,
      },
    ],
    ['refine', 'map', 'open', 'new'],
  );
}

function mountPanelHarness(initialSaved?: unknown) {
  const plans = makePlans();
  const ideas = makeIdeas();
  const panel = document.createElement('main');
  panel.id = 'panel';
  document.body.appendChild(panel);

  const listeners = new Set<(m: unknown) => void>();
  let saved = initialSaved;
  const emit = (msg: HostMessage) => {
    for (const listener of listeners) listener(msg);
  };

  const channel: HostChannel = {
    send(msg) {
      if (msg.type === 'ready') {
        emit({ type: 'plugin', plugin: { state: 'active-user', scope: 'user' } });
        emit({ type: 'status', plans, ideas, updated: '12:00' });
      }
    },
    onReceive(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    readSaved() {
      return saved;
    },
    save(next) {
      saved = next;
    },
  };

  const binding = bindPanel(panel, channel, stringsFor('en'), { actionsInRow: true });
  return {
    panel,
    plans,
    ideas,
    emitStatus: () => emit({ type: 'status', plans, ideas, updated: '12:05' }),
    dispose: () => {
      binding.dispose();
    },
  };
}

describe('extractFocusDirective', () => {
  it('returns undefined when no valid focus parameters exist', () => {
    expect(extractFocusDirective(undefined)).toBeUndefined();
    expect(extractFocusDirective({})).toBeUndefined();
    expect(extractFocusDirective({ focusPlan: '   ', focusTaskId: '', tab: 'now' })).toBeUndefined();
  });

  it('extracts trimmed focusPlan, focusTaskId, and valid tab', () => {
    expect(extractFocusDirective({ focusPlan: ' alpha-plan ', focusTaskId: ' F1-02 ', tab: 'plans' })).toEqual({
      focusPlan: 'alpha-plan',
      focusTaskId: 'F1-02',
      tab: 'plans',
    });
    expect(extractFocusDirective({ tab: 'ideas' })).toEqual({ tab: 'ideas' });
  });
});

describe('applyFocusDirective and createFocusCoordinator', () => {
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

  it('preserves existing state when opened without focus parameters', () => {
    const harness = mountPanelHarness({ version: 3, tab: 'now', expanded: [] });
    try {
      const coordinator = createFocusCoordinator();
      const snapshot = { plans: harness.plans };
      coordinator.attach(
        harness.panel,
        () => snapshot,
        (path) => path.replace(`${WORKSPACE}/`, ''),
      );
      coordinator.capture({ plans: harness.plans });
      harness.emitStatus();
      coordinator.sync();

      expect(harness.panel.querySelector('[data-tab="now"]')?.getAttribute('aria-selected')).toBe('true');
      expect(harness.panel.querySelector('[data-action="toggle"][aria-expanded="true"]')).toBeNull();
    } finally {
      harness.dispose();
    }
  });

  it('switches to ideas tab and closes any open detail dialog', () => {
    const harness = mountPanelHarness();
    try {
      const firstToggle = harness.panel.querySelector<HTMLButtonElement>('[data-action="toggle"]');
      firstToggle?.click();
      const firstDetail = harness.panel.querySelector<HTMLButtonElement>('.ln-body[data-action="detail"]');
      firstDetail?.click();
      expect(harness.panel.querySelector('dialog.dlg')).not.toBeNull();

      const applied = applyFocusDirective({
        panelRoot: harness.panel,
        snapshot: { plans: harness.plans },
        focus: { tab: 'ideas' },
      });

      expect(applied).toBe(true);
      expect(harness.panel.querySelector('dialog.dlg')).toBeNull();
      expect(harness.panel.querySelector('[data-tab="ideas"]')?.getAttribute('aria-selected')).toBe('true');
    } finally {
      harness.dispose();
    }
  });

  it('expands a specific plan by name or relative path when currently on another tab', () => {
    const harness = mountPanelHarness({ version: 3, tab: 'ideas', expanded: [] });
    try {
      expect(harness.panel.querySelector('[data-tab="ideas"]')?.getAttribute('aria-selected')).toBe('true');

      const applied = applyFocusDirective({
        panelRoot: harness.panel,
        snapshot: { plans: harness.plans },
        focus: { focusPlan: 'agent_plans/beta-plan' },
        relativeToWorkspace: (p) => p.replace(`${WORKSPACE}/`, ''),
      });

      expect(applied).toBe(true);
      expect(harness.panel.querySelector('[data-tab="plans"]')?.getAttribute('aria-selected')).toBe('true');
      const betaToggle = Array.from(harness.panel.querySelectorAll<HTMLButtonElement>('[data-action="toggle"][data-plan]')).find(
        (el) => el.dataset.plan === `${WORKSPACE}/agent_plans/beta-plan`,
      );
      expect(betaToggle?.getAttribute('aria-expanded')).toBe('true');
    } finally {
      harness.dispose();
    }
  });

  it('expands phase, completed block, and pagination to scroll and focus focusTaskId', () => {
    const harness = mountPanelHarness();
    try {
      const scrollSpy = vi.fn();
      Element.prototype.scrollIntoView = scrollSpy;

      // 1. Focus a task on page 2 (> 8 tasks) in alpha-plan.
      const pagedApplied = applyFocusDirective({
        panelRoot: harness.panel,
        snapshot: { plans: harness.plans },
        focus: { focusPlan: 'alpha-plan', focusTaskId: 'F2-10' },
      });

      expect(pagedApplied).toBe(true);
      const rowF210 = Array.from(harness.panel.querySelectorAll<HTMLElement>('.ln-body[data-action="detail"]')).find(
        (el) => el.dataset.id === 'F2-10',
      );
      expect(rowF210).toBeDefined();
      expect(document.activeElement).toBe(rowF210);
      expect(scrollSpy).toHaveBeenCalled();

      // 2. Subsequent call focusing a task inside the @done completed phases block.
      const doneApplied = applyFocusDirective({
        panelRoot: harness.panel,
        snapshot: { plans: harness.plans },
        focus: { focusTaskId: 'F1-02' },
      });

      expect(doneApplied).toBe(true);
      const rowF102 = Array.from(harness.panel.querySelectorAll<HTMLElement>('.ln-body[data-action="detail"]')).find(
        (el) => el.dataset.id === 'F1-02',
      );
      expect(rowF102).toBeDefined();
      expect(document.activeElement).toBe(rowF102);
    } finally {
      harness.dispose();
    }
  });

  it('applies focus captured before panel attach as soon as coordinator attaches', () => {
    const harness = mountPanelHarness({ version: 3, tab: 'ideas', expanded: [] });
    try {
      const coordinator = createFocusCoordinator();
      coordinator.capture({ focusPlan: 'beta-plan', focusTaskId: 'B1-01' });
      coordinator.attach(
        harness.panel,
        () => ({ plans: harness.plans }),
        (path) => path.replace(`${WORKSPACE}/`, ''),
      );

      expect(harness.panel.querySelector('[data-tab="plans"]')?.getAttribute('aria-selected')).toBe('true');
      const rowB101 = Array.from(harness.panel.querySelectorAll<HTMLElement>('.ln-body[data-action="detail"]')).find(
        (el) => el.dataset.id === 'B1-01',
      );
      expect(rowB101).toBeDefined();
      expect(document.activeElement).toBe(rowB101);
    } finally {
      harness.dispose();
    }
  });

  it('clears active filters when focusing a task hidden by filters and works in by-status view', () => {
    const harness = mountPanelHarness({
      version: 3,
      tab: 'plans',
      view: 'status',
      expanded: [`${WORKSPACE}/agent_plans/alpha-plan`],
      filters: {
        now: { q: '', groups: [], plan: '' },
        plans: { q: 'nonexistent-search', groups: [], track: '', tier: '' },
        ideas: { q: '', states: [] },
      },
    });
    try {
      const applied = applyFocusDirective({
        panelRoot: harness.panel,
        snapshot: { plans: harness.plans },
        focus: { focusPlan: 'alpha-plan', focusTaskId: 'F1-02' },
      });

      expect(applied).toBe(true);
      const rowF102 = Array.from(harness.panel.querySelectorAll<HTMLElement>('.ln-body[data-action="detail"]')).find(
        (el) => el.dataset.id === 'F1-02',
      );
      expect(rowF102).toBeDefined();
      expect(document.activeElement).toBe(rowF102);
    } finally {
      harness.dispose();
    }
  });
});
