// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import {
  bindPanel,
  ownerInboxView,
  planView,
  type HostChannel,
  type HostMessage,
  type PlanView,
} from '../../../../core/panel/src/index.ts';
import type { OwnerInboxItem } from '../../../../core/reader/src/index.ts';
import barEn from '../../../mcp-app/src/webview/i18n/en.json';
import barPtBR from '../../../mcp-app/src/webview/i18n/pt-BR.json';
import { createOwnerInboxManager, type OwnerInboxSnapshot } from './owner-inbox.ts';

const PLAN_ID = '/ws/agent_plans/demo';

function makePlan(
  tasksStatus: Array<{
    id: string;
    title: string;
    type: string;
    group: 'owner' | 'in-progress' | 'done' | 'available';
    status: string;
    file: string;
  }>,
): PlanView {
  return planView(
    {
      name: 'demo',
      folder: PLAN_ID,
      status: {
        progress: {
          done: tasksStatus.filter((t) => t.group === 'done').length,
          total: tasksStatus.length,
          pct: Math.round((100 * tasksStatus.filter((t) => t.group === 'done').length) / Math.max(1, tasksStatus.length)),
        },
        phases: [{ title: 'Phase 1', dir: 'phase-1-core', done: 0, total: tasksStatus.length, in_progress: 0 }],
        parallel: [],
        run: null,
        tasks: tasksStatus.map((t) => ({
          ...t,
          track: 'panel',
          tier: 'senior',
          repos: [],
          blocked_by: [],
          waiting_on: [],
          unblocks: 1,
          started: null,
          finished: null,
          next_step: null,
        })),
      },
    },
    new Date('2026-12-03T10:00Z'),
    stringsFor('en'),
  );
}

function makeDecisionItem(overrides: Partial<OwnerInboxItem> = {}): OwnerInboxItem {
  return {
    id: 'F1-02',
    title: 'Choose transport',
    file: 'phase-1-core/F1-02-transport.md',
    kind: 'decision',
    status: 'in-progress',
    inProgress: true,
    phase: 'phase-1-core',
    unblocks: 2,
    blockedBy: [],
    waitingOnOwner: 'Choose option A or B',
    decision: {
      prompt: 'Which transport channel should the panel use?',
      recommendation: 'A',
      prepared: true,
      allowCustom: true,
      source: 'log',
      waitingOnOwner: 'Choose option A or B',
      options: [
        {
          id: 'a',
          label: 'A',
          description: 'Lightweight polling',
          cost: 'low',
          consequence: '500ms latency',
          recommended: true,
        },
        {
          id: 'b',
          label: 'B',
          description: 'Dedicated socket',
          cost: 'high',
          consequence: 'blocked in sandbox',
          recommended: false,
        },
      ],
    },
    ...overrides,
  };
}

function makeHumanItem(checked = [false, false], overrides: Partial<OwnerInboxItem> = {}): OwnerInboxItem {
  const checklist = [
    { index: 0, text: 'Generate token', checked: checked[0] ?? false, line: 10, indented: false },
    { index: 1, text: 'Save in secrets', checked: checked[1] ?? false, line: 11, indented: false },
    { index: 2, text: 'Optional note', checked: false, line: 12, indented: true },
  ];
  const checkedCount = checklist.filter((c) => c.checked).length;
  const readyToClose = !checklist.some((c) => !c.checked && !c.indented);
  return {
    id: 'F1-03',
    title: 'Configure token',
    file: 'phase-1-core/F1-03-token.md',
    kind: 'human',
    status: 'ready',
    inProgress: false,
    phase: 'phase-1-core',
    unblocks: 1,
    blockedBy: [],
    waitingOnOwner: null,
    human: {
      goal: 'Create and store the publishing token.',
      steps: ['Open provider dashboard', 'Generate scoped secret'],
      checklist,
      checkedCount,
      totalCount: checklist.length,
      remainingCount: checklist.length - checkedCount,
      readyToClose,
      waitingOnOwner: null,
    },
    ...overrides,
  };
}

function mountPanel(): {
  panelRoot: HTMLElement;
  inboxBar: HTMLElement;
  emitHost: (msg: HostMessage) => void;
} {
  const inboxBar = document.createElement('div');
  inboxBar.id = 'ag-inbox-bar';
  inboxBar.className = 'ag-inbox-bar';
  inboxBar.hidden = true;

  const panelRoot = document.createElement('main');
  panelRoot.id = 'panel';
  document.body.append(inboxBar, panelRoot);

  const listeners = new Set<(m: unknown) => void>();
  const channel: HostChannel = {
    send: () => undefined,
    onReceive(handle) {
      listeners.add(handle);
      return () => listeners.delete(handle);
    },
    readSaved: () => undefined,
    save: () => undefined,
  };
  bindPanel(panelRoot, channel, stringsFor('en'), { actionsInRow: true });

  return {
    panelRoot,
    inboxBar,
    emitHost: (msg) => {
      for (const l of listeners) l(msg);
    },
  };
}

describe('owner-inbox webview manager', () => {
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

  it('renders prepared decision options, validates custom/reason inputs, resolves via callback, and offers Continue autopilot', async () => {
    const { panelRoot, inboxBar, emitHost } = mountPanel();
    const decisionItem = makeDecisionItem();
    let currentSnap: OwnerInboxSnapshot = {
      plans: [
        makePlan([
          {
            id: 'F1-02',
            title: 'Choose transport',
            type: 'decision',
            group: 'owner',
            status: 'in-progress',
            file: 'phase-1-core/F1-02-transport.md',
          },
        ]),
      ],
      ownerInboxes: [ownerInboxView(PLAN_ID, 'demo', [decisionItem], stringsFor('en'))],
      revision: 1,
      language: 'en',
    };

    const resolveDecision = vi.fn(async () => {
      currentSnap = {
        plans: [
          makePlan([
            {
              id: 'F1-02',
              title: 'Choose transport',
              type: 'decision',
              group: 'done',
              status: 'done',
              file: 'phase-1-core/F1-02-transport.md',
            },
          ]),
        ],
        ownerInboxes: [],
        revision: 2,
        language: 'en',
      };
      manager.sync();
      return { decisionId: 'D02', decisionFile: 'spec/decisions.md', choice: 'A — Lightweight polling' };
    });
    const onContinuePilot = vi.fn(async () => undefined);
    const onOpenFile = vi.fn(async () => undefined);
    const onNotice = vi.fn();

    const manager = createOwnerInboxManager({
      panelRoot,
      inboxBar,
      getSnapshot: () => currentSnap,
      getStrings: () => barEn,
      resolveDecision,
      updateHuman: vi.fn(async () => ({})),
      onContinuePilot,
      onOpenFile,
      onNotice,
    });

    emitHost({ type: 'status', plans: [...currentSnap.plans], updated: '10:00' });
    expect(inboxBar.hidden).toBe(false);

    // Recommended option A is pre-selected.
    const radioA = inboxBar.querySelector<HTMLInputElement>('input[type="radio"][value="a"]')!;
    const radioB = inboxBar.querySelector<HTMLInputElement>('input[type="radio"][value="b"]')!;
    const radioCustom = inboxBar.querySelector<HTMLInputElement>('input[type="radio"][value="__custom__"]')!;
    const customInput = inboxBar.querySelector<HTMLInputElement>('[data-inbox-field="customChoice"]')!;
    const reasonInput = inboxBar.querySelector<HTMLInputElement>('[data-inbox-field="reason"]')!;
    const confirmBtn = inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-confirm-decision"]')!;
    expect(radioA.checked).toBe(true);
    expect(radioB.checked).toBe(false);

    // Selecting custom with invalid value shows inline error without calling resolveDecision.
    radioCustom.checked = true;
    radioCustom.dispatchEvent(new Event('change', { bubbles: true }));
    customInput.value = '---';
    customInput.dispatchEvent(new Event('input', { bubbles: true }));
    confirmBtn.click();
    expect(resolveDecision).not.toHaveBeenCalled();
    expect(inboxBar.querySelector<HTMLElement>('.ag-inbox-error')?.hidden).toBe(false);

    // Unrelated snapshot revision tick must preserve the user's draft text!
    currentSnap = { ...currentSnap, revision: 1 };
    manager.sync();
    expect(inboxBar.querySelector<HTMLInputElement>('[data-inbox-field="customChoice"]')?.value).toBe('---');

    // Switch back to option A with invalid reason -> blocks submit.
    radioA.checked = true;
    radioA.dispatchEvent(new Event('change', { bubbles: true }));
    reasonInput.value = 'aaa';
    reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    confirmBtn.click();
    expect(resolveDecision).not.toHaveBeenCalled();

    // Valid justification resolves the decision and displays the "Continue autopilot" banner.
    reasonInput.value = 'Minimal latency overhead';
    reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    confirmBtn.click();

    await vi.waitFor(() => {
      expect(resolveDecision).toHaveBeenCalledWith({
        plan: PLAN_ID,
        id: 'F1-02',
        optionId: 'a',
        reason: 'Minimal latency overhead',
      });
    });

    const continueBtn = inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-continue-pilot"]');
    expect(continueBtn).not.toBeNull();
    expect(continueBtn?.textContent).toBe('Continue autopilot');
    expect(inboxBar.textContent).toContain('D02');
    expect(inboxBar.textContent).toContain('spec/decisions.md');
    expect(onNotice).toHaveBeenCalledTimes(1);

    continueBtn?.click();
    await vi.waitFor(() => {
      expect(onContinuePilot).toHaveBeenCalledWith(PLAN_ID, 'demo');
    });

    manager.dispose();
  });

  it('handles human checklist interactive checkboxes, preserves note, blocks incomplete close, and completes with pt-BR Continue autopilot', async () => {
    const { panelRoot, inboxBar } = mountPanel();
    const boxState = [false, false];
    const buildSnap = (rev: number, closed = false): OwnerInboxSnapshot => ({
      plans: [
        makePlan([
          {
            id: 'F1-03',
            title: 'Configure token',
            type: 'human',
            group: closed ? 'done' : 'owner',
            status: closed ? 'done' : 'ready',
            file: 'phase-1-core/F1-03-token.md',
          },
        ]),
      ],
      ownerInboxes: closed ? [] : [ownerInboxView(PLAN_ID, 'demo', [makeHumanItem(boxState)], stringsFor('pt-BR'))],
      revision: rev,
      language: 'pt-BR',
    });

    let currentSnap = buildSnap(1);
    const updateHuman = vi.fn(
      async ({ checks, note, close }: { checks?: Array<{ index: number; checked: boolean }>; note?: string; close?: boolean }) => {
        if (checks) {
          for (const c of checks) boxState[c.index] = c.checked;
        }
        const isClosed = Boolean(close);
        currentSnap = buildSnap(currentSnap.revision! + 1, isClosed);
        manager.sync();
        return {
          closed: isClosed,
          checkedCount: boxState.filter(Boolean).length,
          totalCount: 3,
          ...(note ? {} : {}),
        };
      },
    );
    const onContinuePilot = vi.fn(async () => undefined);

    const manager = createOwnerInboxManager({
      panelRoot,
      inboxBar,
      getSnapshot: () => currentSnap,
      getStrings: () => barPtBR,
      resolveDecision: vi.fn(async () => ({})),
      updateHuman,
      onContinuePilot,
      onOpenFile: vi.fn(async () => undefined),
    });

    // Complete button starts disabled until both required items are checked.
    const completeBtn0 = inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-complete-human"]')!;
    expect(completeBtn0.disabled).toBe(true);

    // Type an evidence note before checking boxes; must survive re-render after checkbox toggle!
    const noteInput0 = inboxBar.querySelector<HTMLInputElement>('[data-inbox-field="note"]')!;
    noteInput0.value = 'Token salvo no cofre';
    noteInput0.dispatchEvent(new Event('input', { bubbles: true }));

    // Toggle item 0 -> sends close: false.
    const cb0 = inboxBar.querySelector<HTMLInputElement>('[data-inbox-check-index="0"]')!;
    cb0.checked = true;
    cb0.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => {
      expect(updateHuman).toHaveBeenCalledWith({
        plan: PLAN_ID,
        id: 'F1-03',
        checks: [{ index: 0, checked: true }],
        close: false,
      });
    });

    // Draft note survived the snapshot update!
    expect(inboxBar.querySelector<HTMLInputElement>('[data-inbox-field="note"]')?.value).toBe('Token salvo no cofre');
    expect(inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-complete-human"]')?.disabled).toBe(true);

    // Toggle item 1 -> now readyToClose becomes true and Complete button enables.
    const cb1 = inboxBar.querySelector<HTMLInputElement>('[data-inbox-check-index="1"]')!;
    cb1.checked = true;
    cb1.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => {
      expect(inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-complete-human"]')?.disabled).toBe(false);
    });

    const completeBtn = inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-complete-human"]')!;
    completeBtn.click();

    await vi.waitFor(() => {
      expect(updateHuman).toHaveBeenLastCalledWith({
        plan: PLAN_ID,
        id: 'F1-03',
        note: 'Token salvo no cofre',
        close: true,
      });
    });

    const continueBtn = inboxBar.querySelector<HTMLButtonElement>('[data-ag-action="inbox-continue-pilot"]');
    expect(continueBtn?.textContent).toBe('Continuar piloto');
    continueBtn?.click();
    await vi.waitFor(() => {
      expect(onContinuePilot).toHaveBeenCalledWith(PLAN_ID, 'demo');
    });

    manager.dispose();
  });

  it('injects Resolve button on owner task rows and detail dialogs and resolves via modal', async () => {
    const { panelRoot, inboxBar, emitHost } = mountPanel();
    const decisionItem = makeDecisionItem();
    let currentSnap: OwnerInboxSnapshot = {
      plans: [
        makePlan([
          {
            id: 'F1-02',
            title: 'Choose transport',
            type: 'decision',
            group: 'owner',
            status: 'in-progress',
            file: 'phase-1-core/F1-02-transport.md',
          },
        ]),
      ],
      ownerInboxes: [ownerInboxView(PLAN_ID, 'demo', [decisionItem], stringsFor('en'))],
      revision: 1,
      language: 'en',
    };

    const resolveDecision = vi.fn(async () => {
      currentSnap = { ...currentSnap, ownerInboxes: [], revision: 2 };
      manager.sync();
      return { decisionId: 'D03', decisionFile: 'spec/decisions.md', choice: 'B — Dedicated socket' };
    });

    const manager = createOwnerInboxManager({
      panelRoot,
      inboxBar,
      getSnapshot: () => currentSnap,
      getStrings: () => barEn,
      resolveDecision,
      updateHuman: vi.fn(async () => ({})),
      onContinuePilot: vi.fn(async () => undefined),
      onOpenFile: vi.fn(async () => undefined),
    });

    emitHost({ type: 'status', plans: [...currentSnap.plans], updated: '10:00' });

    // Switch to Plans tab and expand plan card so task row appears.
    panelRoot.querySelector<HTMLElement>('[data-action="tab"][data-tab="plans"]')?.click();
    panelRoot.querySelector<HTMLElement>('[data-action="toggle"]')?.click();

    await vi.waitFor(() => {
      const rowResolveBtn = panelRoot.querySelector<HTMLButtonElement>('li.ln [data-ag-action="resolve-inbox-task"]');
      expect(rowResolveBtn).not.toBeNull();
      expect(rowResolveBtn?.textContent).toBe('Resolve');
    });

    // Open detail dialog -> should also show "Resolve in Inbox" button.
    panelRoot.querySelector<HTMLElement>('li.ln .ln-body')?.click();
    await vi.waitFor(() => {
      const dialogResolveBtn = panelRoot.querySelector<HTMLButtonElement>('dialog.dlg [data-ag-action="resolve-inbox-task"]');
      expect(dialogResolveBtn).not.toBeNull();
      expect(dialogResolveBtn?.textContent).toBe('Resolve in Inbox');
    });
    const dialogResolveBtn = panelRoot.querySelector<HTMLButtonElement>('dialog.dlg [data-ag-action="resolve-inbox-task"]');

    // Click it -> closes detail dialog and opens accessible ag-modal.
    dialogResolveBtn?.click();
    const modal = document.querySelector<HTMLDialogElement>('dialog.ag-modal.ag-modal-inbox');
    expect(modal).not.toBeNull();

    const radioB = modal?.querySelector<HTMLInputElement>('input[type="radio"][value="b"]');
    expect(radioB).not.toBeNull();
    if (!radioB) return;
    radioB.checked = true;
    radioB.dispatchEvent(new Event('change', { bubbles: true }));

    modal?.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')?.click();
    await vi.waitFor(() => {
      expect(resolveDecision).toHaveBeenCalledWith({
        plan: PLAN_ID,
        id: 'F1-02',
        optionId: 'b',
      });
      expect(document.querySelector('dialog.ag-modal')).toBeNull();
      expect(inboxBar.querySelector('[data-ag-action="inbox-continue-pilot"]')).not.toBeNull();
    });

    manager.dispose();
  });

  it('keeps human modal open when incomplete checklist is confirmed and closes once required items are checked', async () => {
    const { panelRoot, inboxBar } = mountPanel();
    const boxState = [false, false];
    const makeSnap = (rev: number, closed = false): OwnerInboxSnapshot => ({
      plans: [
        makePlan([
          {
            id: 'F1-03',
            title: 'Configure token',
            type: 'human',
            group: closed ? 'done' : 'owner',
            status: closed ? 'done' : 'ready',
            file: 'phase-1-core/F1-03-token.md',
          },
        ]),
      ],
      ownerInboxes: closed ? [] : [ownerInboxView(PLAN_ID, 'demo', [makeHumanItem(boxState)], stringsFor('en'))],
      revision: rev,
      language: 'en',
    });

    let currentSnap = makeSnap(1);
    const updateHuman = vi.fn(async ({ checks, close }: { checks?: Array<{ index: number; checked: boolean }>; close?: boolean }) => {
      if (checks) for (const c of checks) boxState[c.index] = c.checked;
      const isClosed = Boolean(close);
      currentSnap = makeSnap(currentSnap.revision! + 1, isClosed);
      manager.sync();
      return { closed: isClosed, checkedCount: boxState.filter(Boolean).length, totalCount: 3 };
    });

    const manager = createOwnerInboxManager({
      panelRoot,
      inboxBar,
      getSnapshot: () => currentSnap,
      getStrings: () => barEn,
      resolveDecision: vi.fn(async () => ({})),
      updateHuman,
      onContinuePilot: vi.fn(async () => undefined),
      onOpenFile: vi.fn(async () => undefined),
    });

    const modalPromise = manager.openModalForTask(PLAN_ID, 'F1-03');
    const modal = document.querySelector<HTMLDialogElement>('dialog.ag-modal.ag-modal-inbox')!;
    const confirmBtn = modal.querySelector<HTMLButtonElement>('[data-modal-action="confirm"]')!;

    // Attempt to complete while checkboxes are unchecked -> shows inline error and stays open.
    confirmBtn.click();
    await vi.waitFor(() => {
      expect(modal.querySelector<HTMLElement>('[role="alert"]')?.hidden).toBe(false);
    });
    expect(document.querySelector('dialog.ag-modal')).toBe(modal);

    // Check both required items inside the modal.
    for (const idx of [0, 1]) {
      const cb = modal.querySelector<HTMLInputElement>(`[data-inbox-check-index="${idx}"]`)!;
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.waitFor(() => {
        expect(boxState[idx]).toBe(true);
      });
    }

    confirmBtn.click();
    await expect(modalPromise).resolves.toBe(true);
    expect(inboxBar.querySelector('[data-ag-action="inbox-continue-pilot"]')).not.toBeNull();

    manager.dispose();
  });
});
