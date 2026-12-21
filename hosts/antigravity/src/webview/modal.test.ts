// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import { bindPanel, planView, type HostChannel, type PlanView, type WebviewMessage } from '../../../../core/panel/src/index.ts';
import type { GiveUpPreview } from '../../../../core/reader/src/index.ts';
import { confirmDeletePlan, confirmGiveUp, confirmReopen, openModalDialog, openNewIdeaModal, showRefusalDialog } from './modal.ts';
import barEn from '../../../mcp-app/src/webview/i18n/en.json';
import barPtBR from '../../../mcp-app/src/webview/i18n/pt-BR.json';

function makePanelWithMenuButton(planId: string): { panel: HTMLElement; menuBtn: HTMLButtonElement } {
  const panel = document.createElement('main');
  panel.id = 'panel';
  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.dataset.action = 'menu';
  menuBtn.dataset.plan = planId;
  menuBtn.textContent = 'More';
  panel.appendChild(menuBtn);
  document.body.appendChild(panel);
  return { panel, menuBtn };
}

describe('openModalDialog', () => {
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

  it('opens an accessible modal dialog and focuses Cancel by default', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();

    const body = document.createElement('p');
    body.textContent = 'Are you sure?';

    const pending = openModalDialog({
      title: 'Confirm action',
      role: 'alertdialog',
      body,
      cancelLabel: 'Cancel',
      confirmLabel: 'Proceed',
      confirmDanger: true,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal');
    expect(dialog).not.toBeNull();
    expect(dialog?.open).toBe(true);
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');

    const titleId = dialog?.getAttribute('aria-labelledby');
    expect(titleId).toBeTruthy();
    expect(document.getElementById(titleId!)?.textContent).toBe('Confirm action');

    const cancelBtn = dialog?.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]');
    const confirmBtn = dialog?.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]');
    expect(cancelBtn).not.toBeNull();
    expect(confirmBtn).not.toBeNull();
    expect(confirmBtn?.classList.contains('cf-danger')).toBe(true);
    expect(document.activeElement).toBe(cancelBtn);

    cancelBtn?.click();
    await expect(pending).resolves.toBe(false);
    expect(document.querySelector('dialog.ag-modal')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Escape and backdrop click without calling onConfirm, and ignores inside clicks', async () => {
    const onConfirm = vi.fn();
    const { menuBtn } = makePanelWithMenuButton('/ws/agent_plans/demo');

    const body = document.createElement('p');
    body.textContent = 'Body';

    const first = openModalDialog({
      title: 'First',
      body,
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      returnFocusTo: () => menuBtn,
      onConfirm,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(first).resolves.toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(menuBtn);

    const second = openModalDialog({
      title: 'Second',
      body: document.createElement('p'),
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      returnFocusTo: () => menuBtn,
      onConfirm,
    });

    const dialog2 = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    vi.spyOn(dialog2, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 200, 150));

    // Click inside dialog box must not close.
    dialog2.querySelector('.db')?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 150 }));
    expect(document.querySelector('dialog.ag-modal')).toBe(dialog2);

    // Click on backdrop (target === dialog, outside bounding box) closes.
    dialog2.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }));
    await expect(second).resolves.toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(menuBtn);
  });

  it('wraps Tab focus inside the dialog', async () => {
    const pending = openModalDialog({
      title: 'Focus wrap',
      body: document.createElement('p'),
      cancelLabel: 'Cancel',
      confirmLabel: 'Confirm',
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!;
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!;

    confirmBtn.focus();
    const fwd = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    dialog.dispatchEvent(fwd);
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cancelBtn);

    const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    dialog.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(confirmBtn);

    cancelBtn.click();
    await expect(pending).resolves.toBe(false);
  });

  it('keeps dialog open on onConfirm error and closes on retry success', async () => {
    const onConfirm = vi
      .fn<() => Promise<string | void>>()
      .mockResolvedValueOnce('Refused: outside agent_plans/')
      .mockResolvedValueOnce(undefined);

    const pending = openModalDialog({
      title: 'Delete',
      body: document.createElement('p'),
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      confirmBusyLabel: 'Deleting…',
      onConfirm,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!;

    confirmBtn.click();
    await vi.waitFor(() => {
      const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
      expect(alert?.hidden).toBe(false);
      expect(alert?.textContent).toContain('Refused: outside agent_plans/');
    });
    expect(document.querySelector('dialog.ag-modal')).toBe(dialog);
    expect(confirmBtn.disabled).toBe(false);

    confirmBtn.click();
    await expect(pending).resolves.toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(document.querySelector('dialog.ag-modal')).toBeNull();
  });
});

describe('confirmDeletePlan', () => {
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

  it('renders plan name, path, and irreversibility warning, and only calls delete on confirm', async () => {
    const planId = '/ws/agent_plans/demo-plan';
    const { menuBtn } = makePanelWithMenuButton(planId);
    const deleteFn = vi.fn<() => Promise<string | void>>().mockResolvedValue(undefined);

    const cancelled = confirmDeletePlan({
      planId,
      planName: 'demo-plan',
      planPath: 'agent_plans/demo-plan',
      strings: barPtBR,
      onDelete: deleteFn,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    expect(dialog.textContent).toContain('demo-plan');
    expect(dialog.textContent).toContain('agent_plans/demo-plan');
    expect(dialog.textContent).toContain(barPtBR['delete.warning']);

    const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!;
    expect(document.activeElement).toBe(cancelBtn);
    cancelBtn.click();

    await expect(cancelled).resolves.toBe(false);
    expect(deleteFn).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(menuBtn);

    const confirmed = confirmDeletePlan({
      planId,
      planName: 'demo-plan',
      planPath: 'agent_plans/demo-plan',
      strings: barEn,
      onDelete: deleteFn,
    });

    const dialog2 = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    expect(dialog2.textContent).toContain(barEn['delete.warning']);
    dialog2.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!.click();

    await expect(confirmed).resolves.toBe(true);
    expect(deleteFn).toHaveBeenCalledTimes(1);
  });

  it('integrates with bindPanel menu Delete click: cancels cleanly and updates panel on confirm', async () => {
    const panel = document.createElement('main');
    panel.id = 'panel';
    document.body.appendChild(panel);

    const planId = '/ws/agent_plans/alpha';
    const samplePlan: PlanView = {
      id: planId,
      name: 'alpha',
      pct: 50,
      done: 1,
      total: 2,
      phases: [],
      tasks: [],
      parallel: [],
      error: 'broken',
    };

    const listeners = new Set<(message: unknown) => void>();
    const emit = (message: unknown) => {
      for (const l of listeners) l(message);
    };
    const deleteTool = vi.fn(async () => {
      emit({ type: 'status', plans: [], updated: '14:46' });
    });

    const channel: HostChannel = {
      send(message: WebviewMessage) {
        if (message.type === 'ready') {
          emit({ type: 'plugin', plugin: { state: 'active-user', scope: 'user' } });
          emit({ type: 'status', plans: [samplePlan], updated: '14:45' });
        } else if (message.type === 'delete') {
          void confirmDeletePlan({
            planId: message.plan,
            planName: 'alpha',
            planPath: 'agent_plans/alpha',
            strings: barEn,
            onDelete: deleteTool,
          });
        }
      },
      onReceive(handle) {
        listeners.add(handle);
        return () => listeners.delete(handle);
      },
      readSaved: () => undefined,
      save: () => {},
    };

    const binding = bindPanel(panel, channel, stringsFor('en'), { actionsInRow: true });

    try {
      const plansTab = panel.querySelector<HTMLButtonElement>('[data-action="tab"][data-tab="plans"]');
      plansTab?.click();

      const menuBtn = panel.querySelector<HTMLButtonElement>(`[data-action="menu"][data-plan="${planId}"]`);
      expect(menuBtn).not.toBeNull();
      menuBtn!.click();

      const deleteMenuItem = panel.querySelector<HTMLButtonElement>(`[data-action="delete"][data-plan="${planId}"]`);
      expect(deleteMenuItem).not.toBeNull();
      deleteMenuItem!.click();

      // Dialog opened; delete tool must NOT have been called yet.
      const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
      expect(dialog).not.toBeNull();
      expect(deleteTool).not.toHaveBeenCalled();

      // Cancel returns focus to the plan's menu button without deleting.
      dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!.click();
      await vi.waitFor(() => {
        expect(document.querySelector('dialog.ag-modal')).toBeNull();
      });
      expect(deleteTool).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(panel.querySelector(`[data-action="menu"][data-plan="${planId}"]`));

      // Re-open and confirm deletion -> plan disappears from panel.
      panel.querySelector<HTMLButtonElement>(`[data-action="menu"][data-plan="${planId}"]`)!.click();
      panel.querySelector<HTMLButtonElement>(`[data-action="delete"][data-plan="${planId}"]`)!.click();

      const dialog2 = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
      dialog2.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!.click();

      await vi.waitFor(() => {
        expect(document.querySelector('dialog.ag-modal')).toBeNull();
      });
      expect(deleteTool).toHaveBeenCalledTimes(1);
      expect(panel.querySelector(`[data-action="menu"][data-plan="${planId}"]`)).toBeNull();
    } finally {
      binding.dispose();
    }
  });
});

describe('confirmGiveUp and confirmReopen', () => {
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

  const samplePreview: GiveUpPreview = {
    root: 'F1-02',
    falls: [
      {
        id: 'F1-02',
        title: 'Probe Windows',
        status: 'ready',
        phase: 'phase-1-core',
        parent: null,
        depth: 0,
        also_depends_on: [],
      },
      {
        id: 'F2-01',
        title: 'Build installer',
        status: 'draft',
        phase: 'phase-2-win',
        parent: 'F1-02',
        depth: 1,
        also_depends_on: ['F1-03'],
      },
    ],
    abandoned_phases: ['phase-2-win'],
  };

  const samplePhases = {
    'phase-1-core': 'Phase 1 - Core',
    'phase-2-win': 'Phase 2 - Windows',
  };

  it('renders nested graph, abandoned phases, draft tag, also_depends_on, and validates reason before applying', async () => {
    const coreStrings = stringsFor('en');
    const giveUpFn = vi.fn<() => Promise<string | void>>().mockResolvedValue(undefined);

    const pending = confirmGiveUp({
      planId: '/ws/agent_plans/demo',
      taskId: 'F1-02',
      preview: samplePreview,
      phases: samplePhases,
      coreStrings,
      strings: barEn,
      onGiveUp: giveUpFn,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.textContent).toContain('Giving up F1-02 abandons 2 tasks');
    expect(dialog.querySelector('.cf-phases')?.textContent).toContain('Phase 2 - Windows');

    // Nested list structure: F1-02 at level 0, F2-01 nested inside its <li><ul>.
    const nestedItem = dialog.querySelector('.cf-graph > ul > li > ul > li');
    expect(nestedItem?.textContent).toContain('F2-01');
    expect(nestedItem?.textContent).toContain('Build installer');
    expect(nestedItem?.querySelector('.cf-tag')?.textContent).toBe('draft');
    expect(nestedItem?.querySelector('.cf-also')?.textContent).toContain('F1-03');

    const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!;
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!;
    const reasonInput = dialog.querySelector<HTMLInputElement>('input.cf-reason')!;
    expect(document.activeElement).toBe(cancelBtn);

    // Pressing Enter inside the reason input must NOT submit/abandon.
    reasonInput.value = 'Valid reason';
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    reasonInput.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    expect(giveUpFn).not.toHaveBeenCalled();

    // Invalid reason keeps dialog open, marks aria-invalid, shows error, and focuses input.
    reasonInput.value = '---';
    confirmBtn.click();
    await vi.waitFor(() => {
      const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
      expect(alert?.hidden).toBe(false);
      expect(alert?.textContent).toContain(coreStrings.t('task.invalidReason'));
    });
    expect(reasonInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(reasonInput);
    expect(giveUpFn).not.toHaveBeenCalled();

    // Typing a valid reason clears validation state; confirm invokes onGiveUp.
    reasonInput.value = 'Dropped Windows installer';
    reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(reasonInput.getAttribute('aria-invalid')).toBe('false');
    expect(dialog.querySelector<HTMLElement>('[role="alert"]')?.hidden).toBe(true);

    confirmBtn.click();
    await expect(pending).resolves.toBe(true);
    expect(giveUpFn).toHaveBeenCalledWith('Dropped Windows installer');
    expect(document.querySelector('dialog.ag-modal')).toBeNull();
  });

  it('keeps give-up dialog open when server refuses (e.g. in-progress task in closure)', async () => {
    const coreStrings = stringsFor('en');
    const giveUpFn = vi
      .fn<() => Promise<string | void>>()
      .mockResolvedValue('F1-02 cannot be given up: tasks that already started or finished would fall with it: F2-01 (in-progress).');

    const pending = confirmGiveUp({
      planId: '/ws/agent_plans/demo',
      taskId: 'F1-02',
      preview: samplePreview,
      phases: samplePhases,
      coreStrings,
      strings: barEn,
      onGiveUp: giveUpFn,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    const reasonInput = dialog.querySelector<HTMLInputElement>('input.cf-reason')!;
    reasonInput.value = 'Valid reason';

    dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!.click();
    await vi.waitFor(() => {
      const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
      expect(alert?.hidden).toBe(false);
      expect(alert?.textContent).toContain('F2-01 (in-progress)');
    });
    expect(document.querySelector('dialog.ag-modal')).toBe(dialog);

    dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!.click();
    await expect(pending).resolves.toBe(false);
  });

  it('opens confirmReopen with returning tasks, handles errors inline, and closes on confirm', async () => {
    const coreStrings = stringsFor('pt-BR');
    const reopenFn = vi.fn<() => Promise<string | void>>().mockResolvedValueOnce('Lock busy').mockResolvedValueOnce(undefined);

    const pending = confirmReopen({
      planId: '/ws/agent_plans/demo',
      taskId: 'F1-02',
      tasks: [
        { id: 'F1-02', title: 'Probe Windows', status: 'abandoned', phase: 'phase-1-core', file: 'phase-1-core/F1-02.md' },
        { id: 'F2-01', title: 'Build installer', status: 'abandoned', phase: 'phase-2-win', file: 'phase-2-win/F2-01.md' },
      ],
      phases: samplePhases,
      coreStrings,
      strings: barPtBR,
      onReopen: reopenFn,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.textContent).toContain('Reabrir a F1-02 e mais 1 task?');
    expect(dialog.textContent).toContain('Probe Windows');
    expect(dialog.textContent).toContain('Build installer');
    expect(dialog.textContent).toContain('Phase 2 - Windows');

    const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!;
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!;
    expect(document.activeElement).toBe(cancelBtn);

    confirmBtn.click();
    await vi.waitFor(() => {
      expect(dialog.querySelector<HTMLElement>('[role="alert"]')?.textContent).toContain('Lock busy');
    });
    expect(document.querySelector('dialog.ag-modal')).toBe(dialog);

    confirmBtn.click();
    await expect(pending).resolves.toBe(true);
    expect(reopenFn).toHaveBeenCalledTimes(2);
    expect(document.querySelector('dialog.ag-modal')).toBeNull();
  });

  it('opens showRefusalDialog with a single Close button and closes on Escape', async () => {
    const pending = showRefusalDialog({
      planId: '/ws/agent_plans/demo',
      taskId: 'F1-02',
      title: 'Cannot give up F1-02',
      message: 'F1-02 cannot be given up: F2-01 (in-progress).',
      strings: barEn,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.textContent).toContain('Cannot give up F1-02');
    expect(dialog.textContent).toContain('F2-01 (in-progress)');
    expect(dialog.querySelector('[data-modal-action="confirm"]')).toBeNull();

    const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')!;
    expect(closeBtn.textContent).toBe(barEn['dialog.close']);
    expect(document.activeElement).toBe(closeBtn);

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(pending).resolves.toBe(false);
    expect(document.querySelector('dialog.ag-modal')).toBeNull();
  });

  it('integrates giveUp and reopen clicks from bindPanel without sending chat prompts', async () => {
    const panel = document.createElement('main');
    panel.id = 'panel';
    document.body.appendChild(panel);

    const planId = '/ws/agent_plans/cascade';
    const coreStrings = stringsFor('en');
    const readyPlan = planView(
      {
        folder: planId,
        name: 'cascade',
        status: {
          progress: { done: 0, total: 1, pct: 0 },
          phases: [{ dir: 'phase-1-core', title: 'Phase 1', done: 0, total: 1, in_progress: 0 }],
          tasks: [
            {
              id: 'F1-02',
              title: 'Probe Windows',
              type: 'code',
              track: 'ui',
              tier: 'mid',
              repos: [],
              blocked_by: [],
              waiting_on: [],
              group: 'available',
              unblocks: 0,
              started: null,
              finished: null,
              next_step: null,
              file: 'phase-1-core/F1-02.md',
            },
          ],
          parallel: ['F1-02'],
          run: null,
        },
      },
      new Date('2026-12-02T14:50Z'),
      coreStrings,
    );

    const abandonedPlan = planView(
      {
        folder: planId,
        name: 'cascade',
        status: {
          progress: { done: 0, total: 0, pct: 0 },
          // A second, still open task keeps the plan active, so it stays in Plans after the give-up.
          phases: [
            { dir: 'phase-1-core', title: 'Phase 1', done: 0, total: 0, in_progress: 0, abandoned: true },
            { dir: 'phase-2-ui', title: 'Phase 2', done: 0, total: 1, in_progress: 0 },
          ],
          tasks: [
            {
              id: 'F1-02',
              title: 'Probe Windows',
              type: 'code',
              track: 'ui',
              tier: 'mid',
              repos: [],
              blocked_by: [],
              waiting_on: [],
              group: 'abandoned',
              unblocks: 0,
              started: null,
              finished: null,
              next_step: null,
              file: 'phase-1-core/F1-02.md',
              given_up_by: 'owner',
            },
            {
              id: 'F2-01',
              title: 'Draw the bar',
              type: 'code',
              track: 'ui',
              tier: 'mid',
              repos: [],
              blocked_by: [],
              waiting_on: [],
              group: 'available',
              unblocks: 0,
              started: null,
              finished: null,
              next_step: null,
              file: 'phase-2-ui/F2-01.md',
            },
          ],
          parallel: [],
          run: null,
        },
      },
      new Date('2026-12-02T14:50Z'),
      coreStrings,
    );

    const listeners = new Set<(message: unknown) => void>();
    const emit = (message: unknown) => {
      for (const l of listeners) l(message);
    };
    const giveUpApplied = vi.fn(async () => {
      emit({ type: 'status', plans: [abandonedPlan], updated: '14:50' });
    });
    const reopenApplied = vi.fn(async () => {
      emit({ type: 'status', plans: [readyPlan], updated: '14:51' });
    });

    const channel: HostChannel = {
      send(message: WebviewMessage) {
        if (message.type === 'ready') {
          emit({ type: 'plugin', plugin: { state: 'active-user', scope: 'user' } });
          emit({ type: 'status', plans: [readyPlan], updated: '14:49' });
        } else if (message.type === 'giveUp') {
          void confirmGiveUp({
            planId: message.plan,
            taskId: message.id,
            preview: {
              root: message.id,
              falls: [
                {
                  id: message.id,
                  title: 'Probe Windows',
                  status: 'ready',
                  phase: 'phase-1-core',
                  parent: null,
                  depth: 0,
                  also_depends_on: [],
                },
              ],
              abandoned_phases: ['phase-1-core'],
            },
            phases: { 'phase-1-core': 'Phase 1' },
            coreStrings,
            strings: barEn,
            onGiveUp: giveUpApplied,
          });
        } else if (message.type === 'reopen') {
          void confirmReopen({
            planId: message.plan,
            taskId: message.id,
            tasks: [{ id: message.id, title: 'Probe Windows', status: 'abandoned', phase: 'phase-1-core', file: 'phase-1-core/F1-02.md' }],
            phases: { 'phase-1-core': 'Phase 1' },
            coreStrings,
            strings: barEn,
            onReopen: reopenApplied,
          });
        }
      },
      onReceive(handle) {
        listeners.add(handle);
        return () => listeners.delete(handle);
      },
      readSaved: () => undefined,
      save: () => {},
    };

    const binding = bindPanel(panel, channel, coreStrings, { actionsInRow: true });

    try {
      panel.querySelector<HTMLButtonElement>('[data-action="tab"][data-tab="plans"]')?.click();
      panel.querySelector<HTMLButtonElement>(`[data-action="toggle"][data-plan="${planId}"]`)?.click();

      const giveUpBtn = panel.querySelector<HTMLButtonElement>(`[data-action="giveUp"][data-id="F1-02"]`);
      expect(giveUpBtn).not.toBeNull();
      giveUpBtn!.click();

      const giveUpDialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
      expect(giveUpDialog).not.toBeNull();
      giveUpDialog.querySelector<HTMLInputElement>('input.cf-reason')!.value = 'No longer needed';
      giveUpDialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!.click();

      await vi.waitFor(() => {
        expect(document.querySelector('dialog.ag-modal')).toBeNull();
      });
      expect(giveUpApplied).toHaveBeenCalledTimes(1);

      // Open the abandoned phase block so F1-02's Reopen button becomes visible, then click Reopen.
      panel.querySelector<HTMLButtonElement>(`[data-action="phase"][data-phase="@abandoned"]`)?.click();
      panel.querySelector<HTMLButtonElement>(`[data-action="phase"][data-phase="phase-1-core"]`)?.click();
      const reopenBtn = panel.querySelector<HTMLButtonElement>(`[data-action="reopen"][data-id="F1-02"]`);
      expect(reopenBtn).not.toBeNull();
      reopenBtn!.click();

      const reopenDialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal')!;
      expect(reopenDialog).not.toBeNull();
      reopenDialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!.click();

      await vi.waitFor(() => {
        expect(document.querySelector('dialog.ag-modal')).toBeNull();
      });
      expect(reopenApplied).toHaveBeenCalledTimes(1);
    } finally {
      binding.dispose();
    }
  });
});

describe('openNewIdeaModal', () => {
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

  it('auto-suggests slug from title, respects manual slug edits, validates locally, and submits normalized payload', async () => {
    const onCreate = vi
      .fn()
      .mockResolvedValueOnce({ error: barEn['ideaNew.alreadyExists'], isSlugError: true })
      .mockResolvedValueOnce(undefined);

    const pending = openNewIdeaModal({
      strings: barEn,
      onCreate,
    });

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal.ag-modal-idea-new')!;
    expect(dialog).not.toBeNull();

    const titleInput = dialog.querySelector<HTMLInputElement>('[data-idea-field="title"]')!;
    const slugInput = dialog.querySelector<HTMLInputElement>('[data-idea-field="slug"]')!;
    const summaryInput = dialog.querySelector<HTMLTextAreaElement>('[data-idea-field="summary"]')!;
    const questionsInput = dialog.querySelector<HTMLTextAreaElement>('[data-idea-field="questions"]')!;
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!;

    expect(document.activeElement).toBe(titleInput);

    // Submitting with empty title fails locally and focuses titleInput.
    confirmBtn.click();
    await vi.waitFor(() => {
      const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
      expect(alert?.hidden).toBe(false);
      expect(alert?.textContent).toBe(barEn['ideaNew.titleRequired']);
    });
    expect(onCreate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(titleInput);

    // Typing title updates slug suggestion automatically.
    titleInput.value = 'Exportar CSV (v2)!';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(slugInput.value).toBe('exportar-csv-v2');
    expect(dialog.textContent).toContain('agent_plans/_ideas/exportar-csv-v2.md');

    // Manual edit disables auto-overwrite when title changes again.
    slugInput.value = 'custom-slug';
    slugInput.dispatchEvent(new Event('input', { bubbles: true }));
    titleInput.value = 'Another title';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(slugInput.value).toBe('custom-slug');

    // Invalid slug refuses locally without calling onCreate.
    slugInput.value = '../bad';
    slugInput.dispatchEvent(new Event('input', { bubbles: true }));
    confirmBtn.click();
    await vi.waitFor(() => {
      expect(dialog.querySelector<HTMLElement>('[role="alert"]')?.textContent).toBe(barEn['ideaNew.slugInvalid']);
    });
    expect(onCreate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(slugInput);

    // Fix slug, fill summary & questions; first server call returns collision error, keeping dialog open.
    slugInput.value = 'custom-slug';
    slugInput.dispatchEvent(new Event('input', { bubbles: true }));
    summaryInput.value = '  Initial summary.  ';
    questionsInput.value = '- Which format?\n\n2. Support filters?\n';
    confirmBtn.click();

    await vi.waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(1);
      expect(dialog.querySelector<HTMLElement>('[role="alert"]')?.textContent).toBe(barEn['ideaNew.alreadyExists']);
    });
    expect(onCreate).toHaveBeenLastCalledWith({
      title: 'Another title',
      slug: 'custom-slug',
      summary: 'Initial summary.',
      questions: ['Which format?', 'Support filters?'],
    });
    expect(document.activeElement).toBe(slugInput);

    // Retry with another slug succeeds and closes modal.
    slugInput.value = 'custom-slug-2';
    slugInput.dispatchEvent(new Event('input', { bubbles: true }));
    confirmBtn.click();

    await expect(pending).resolves.toBe(true);
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(document.querySelector('dialog.ag-modal')).toBeNull();
  });

  it('integrates with bindPanel Ideas tab New idea button and refreshes the ideas list immediately', async () => {
    const panel = document.createElement('main');
    panel.id = 'panel';
    document.body.appendChild(panel);

    const coreStrings = stringsFor('en');
    const listeners = new Set<(message: unknown) => void>();
    const emit = (message: unknown) => {
      for (const l of listeners) l(message);
    };

    const createdSpy = vi.fn(async (input: { title: string; slug: string }) => {
      emit({
        type: 'status',
        plans: [],
        updated: '15:00',
        ideas: {
          actions: ['refine', 'map', 'open', 'new'],
          items: [
            {
              id: `/ws/agent_plans/_ideas/${input.slug}.md`,
              title: input.title,
              status: 'open',
              questions: 1,
            },
          ],
        },
      });
    });

    const channel: HostChannel = {
      send(message: WebviewMessage) {
        if (message.type === 'ready') {
          emit({ type: 'plugin', plugin: { state: 'active-user', scope: 'user' } });
          emit({
            type: 'status',
            plans: [],
            updated: '14:59',
            ideas: { actions: ['refine', 'map', 'open', 'new'], items: [] },
          });
        } else if (message.type === 'ideaNew') {
          void openNewIdeaModal({
            strings: barEn,
            onCreate: createdSpy,
          });
        }
      },
      onReceive(handle) {
        listeners.add(handle);
        return () => listeners.delete(handle);
      },
      readSaved: () => undefined,
      save: () => {},
    };

    const binding = bindPanel(panel, channel, coreStrings, { actionsInRow: true });

    try {
      panel.querySelector<HTMLButtonElement>('[data-action="tab"][data-tab="ideas"]')?.click();
      const newBtn = panel.querySelector<HTMLButtonElement>('[data-action="idea-new"]');
      expect(newBtn).not.toBeNull();
      newBtn!.click();

      const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal-idea-new')!;
      expect(dialog).not.toBeNull();
      const titleInput = dialog.querySelector<HTMLInputElement>('[data-idea-field="title"]')!;
      titleInput.value = 'Quick idea';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      dialog.querySelector<HTMLTextAreaElement>('[data-idea-field="questions"]')!.value = 'Ready yet?';
      dialog.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!.click();

      await vi.waitFor(() => {
        expect(document.querySelector('dialog.ag-modal')).toBeNull();
      });
      expect(createdSpy).toHaveBeenCalledTimes(1);
      expect(panel.textContent).toContain('Quick idea');
      expect(panel.textContent).toContain('quick-idea');
    } finally {
      binding.dispose();
    }
  });
});
