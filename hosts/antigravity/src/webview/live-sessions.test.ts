// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import { bindPanel, planView, type HostChannel, type HostMessage, type PlanView } from '../../../../core/panel/src/index.ts';
import barEn from '../../../mcp-app/src/webview/i18n/en.json';
import barPtBR from '../../../mcp-app/src/webview/i18n/pt-BR.json';
import { createLiveSessionsManager, dispatchActionPrompt, type LiveSessionsSnapshot } from './live-sessions.ts';

const WORKSPACE = '/ws';
const PLAN_ID = '/ws/agent_plans/demo';

function makePlan(id = PLAN_ID, name = 'demo'): PlanView {
  return planView(
    {
      name,
      folder: id,
      status: {
        progress: { done: 1, total: 3, pct: 33 },
        phases: [
          {
            title: 'Phase 1 — Core',
            dir: 'phase-1-core',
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
            title: 'Init',
            file: 'phase-1-core/F1-01-init.md',
            group: 'done',
            type: 'code',
            track: 'core',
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
            title: 'Live worker',
            file: 'phase-1-core/F1-02-live.md',
            group: 'in-progress',
            type: 'prototype',
            track: 'sessoes',
            tier: 'senior',
            repos: [],
            blocked_by: ['F1-01'],
            waiting_on: [],
            unblocks: 1,
            started: '2026-12-02T10:00Z',
            finished: null,
            next_step: 'Running probe',
          },
          {
            id: 'F1-03',
            title: 'Next step',
            file: 'phase-1-core/F1-03-next.md',
            group: 'available',
            type: 'code',
            track: 'core',
            tier: 'mid',
            repos: [],
            blocked_by: ['F1-01'],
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
}

async function flushMutations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function mountLiveHarness(
  lang: 'en' | 'pt-BR' = 'en',
  extraOptions: {
    isGlobalView?: () => boolean;
    now?: () => Date;
    onArchiveConversation?: (conversationId: string) => Promise<void>;
    onArchiveCompleted?: () => Promise<void>;
  } = {},
) {
  const plan = makePlan();
  let snapshot: LiveSessionsSnapshot = {
    plans: [plan],
    language: lang,
    conversationService: {
      available: true,
      active: [
        {
          id: 'conv-f1-02',
          plan: 'demo',
          taskId: 'F1-02',
          kind: 'task',
          runState: 'RUN_STATE_RUNNING',
          title: 'F1-02 worker',
        },
      ],
    },
  };

  const liveBar = document.createElement('div');
  liveBar.id = 'ag-live-bar';
  liveBar.className = 'ag-live-bar';
  liveBar.hidden = true;

  const panel = document.createElement('main');
  panel.id = 'panel';
  document.body.append(liveBar, panel);

  const listeners = new Set<(m: unknown) => void>();
  const emit = (m: HostMessage) => {
    for (const listener of listeners) listener(m);
  };

  const channel: HostChannel = {
    send(message) {
      if (message.type === 'ready') {
        emit({
          type: 'status',
          plans: [...snapshot.plans],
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
  const manager = createLiveSessionsManager({
    panelRoot: panel,
    liveBar,
    getSnapshot: () => snapshot,
    getStrings: () => (lang === 'pt-BR' ? barPtBR : barEn),
    ...extraOptions,
  });

  return {
    panel,
    liveBar,
    manager,
    emitSnapshot(next: LiveSessionsSnapshot) {
      snapshot = next;
      emit({
        type: 'status',
        plans: [...next.plans],
        updated: '12:01',
      });
      manager.sync();
    },
    dispose() {
      manager.dispose();
      binding.dispose();
    },
  };
}

describe('createLiveSessionsManager', () => {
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

  it('renders live badges on plan cards, task rows, detail dialogs, and host live bar without altering treeitem semantics', async () => {
    const h = mountLiveHarness('en');
    try {
      await flushMutations();

      expect(h.liveBar.hidden).toBe(false);
      expect(h.liveBar.textContent).toContain('Live sessions (1):');
      expect(h.liveBar.textContent).toContain('F1-02 (demo)');

      const planBadge = h.panel.querySelector<HTMLElement>('.plan > .header .marks [data-ag-live="plan"]');
      expect(planBadge).not.toBeNull();
      expect(planBadge?.textContent).toContain('Live');

      // Switch to the Now tab where F1-02 is rendered in the active work queue.
      h.panel.querySelector<HTMLElement>('[data-action="tab"][data-tab="now"]')?.click();
      await flushMutations();

      const f102RowBtn = h.panel.querySelector<HTMLElement>('[data-action="detail"][data-plan="' + PLAN_ID + '"][data-id="F1-02"]');
      expect(f102RowBtn).not.toBeNull();
      expect(f102RowBtn?.getAttribute('role')).toBe('treeitem');
      expect(f102RowBtn?.querySelector('[data-ag-live]')).toBeNull();

      const f102Row = f102RowBtn?.closest('li.ln');
      expect(f102Row?.querySelector('.acts [data-ag-live="task"]')?.textContent).toContain('Live');

      const f103Row = h.panel.querySelector<HTMLElement>('[data-action="detail"][data-id="F1-03"]')?.closest('li.ln');
      expect(f103Row?.querySelector('[data-ag-live="task"]')).toBeNull();

      // Open detail dialog for F1-02 and verify live pill appears inside .dh-body.
      f102RowBtn!.click();
      await flushMutations();

      const dialog = h.panel.querySelector<HTMLDialogElement>('dialog.dlg')!;
      expect(dialog.querySelector('.dh-body [data-ag-live="detail"]')?.textContent).toContain('Live');

      // Switch snapshot to no active sessions and verify indicators clear cleanly.
      h.emitSnapshot({
        plans: [makePlan()],
        language: 'en',
        conversationService: { available: true, active: [] },
      });
      await flushMutations();

      expect(h.liveBar.hidden).toBe(true);
      expect(h.panel.querySelector('[data-ag-live="plan"]')).toBeNull();
      expect(h.panel.querySelector('[data-ag-live="task"]')).toBeNull();
      expect(h.panel.querySelector('[data-ag-live="detail"]')).toBeNull();
    } finally {
      h.dispose();
    }
  });

  it('re-renders live indicators in pt-BR on the Plans tab and ignores sessions for unknown plans', async () => {
    const h = mountLiveHarness('pt-BR');
    try {
      h.emitSnapshot({
        plans: [makePlan()],
        language: 'pt-BR',
        conversationService: {
          available: true,
          active: [
            {
              id: 'c1',
              plan: 'demo',
              taskId: 'F1-02',
              kind: 'task',
              runState: 'RUN_STATE_RUNNING',
            },
            {
              id: 'c2',
              plan: 'demo',
              kind: 'run',
              runState: 'RUN_STATE_RUNNING',
            },
            {
              id: 'c-other',
              plan: 'other-workspace-plan',
              taskId: 'F9-01',
              kind: 'task',
              runState: 'RUN_STATE_RUNNING',
            },
          ],
        },
      });
      await flushMutations();

      expect(h.liveBar.hidden).toBe(false);
      expect(h.liveBar.textContent).toContain('Sessões ao vivo (2):');
      expect(h.liveBar.textContent).not.toContain('other-workspace-plan');

      h.panel.querySelector<HTMLElement>('[data-action="tab"][data-tab="plans"]')?.click();
      h.panel.querySelector<HTMLElement>(`[data-action="toggle"][data-plan="${PLAN_ID}"]`)?.click();
      await flushMutations();

      expect(h.panel.querySelector('.plan > .header .marks [data-ag-live="plan"]')?.textContent).toContain('Ao vivo (2)');
      const rowBadge = h.panel
        .querySelector(`[data-action="detail"][data-id="F1-02"]`)
        ?.closest('li.ln')
        ?.querySelector('[data-ag-live="task"]');
      expect(rowBadge?.textContent).toContain('Ao vivo');
    } finally {
      h.dispose();
    }
  });

  it('displays RUN_STATE_CANCELLING, state.summary, relative updateTime, recent sessions, and explicit archive controls', async () => {
    const onArchiveConversation = vi.fn(async () => {});
    const onArchiveCompleted = vi.fn(async () => {});
    const now = new Date('2026-12-02T12:30:00Z');
    const h = mountLiveHarness('en', {
      now: () => now,
      onArchiveConversation,
      onArchiveCompleted,
    });

    try {
      h.emitSnapshot({
        plans: [makePlan()],
        language: 'en',
        conversationService: {
          available: true,
          hasProjectId: true,
          active: [
            {
              id: 'conv-cancel-1',
              plan: 'demo',
              taskId: 'F1-02',
              kind: 'task',
              runState: 'RUN_STATE_CANCELLING',
              title: 'F1-02 — Live worker (demo)',
              summary: 'Stopping probe gracefully',
              updateTime: '2026-12-02T12:25:00Z',
            },
          ],
          recent: [
            {
              id: 'conv-done-1',
              plan: 'demo',
              taskId: 'F1-01',
              kind: 'task',
              runState: 'RUN_STATE_IDLE',
              title: 'F1-01 — Init (demo)',
              summary: 'Initialized repository',
              updateTime: '2026-12-02T11:30:00Z',
            },
            {
              id: 'conv-run-idle',
              plan: 'demo',
              kind: 'run',
              runState: 'RUN_STATE_IDLE',
              title: 'Run demo',
              summary: 'Conductor paused',
              updateTime: '2026-12-02T12:00:00Z',
              pinned: true,
            },
          ],
        },
      });
      await flushMutations();

      // RUN_STATE_CANCELLING badge appears in live bar, plan card, task row, and detail dialog.
      expect(h.liveBar.hidden).toBe(false);
      expect(h.liveBar.textContent).toContain('Cancelling');
      expect(h.liveBar.textContent).toContain('Stopping probe gracefully');
      expect(h.liveBar.textContent).toContain('5m ago');

      const planBadge = h.panel.querySelector<HTMLElement>('[data-ag-live="plan"]');
      expect(planBadge?.textContent).toContain('Cancelling');
      expect(planBadge?.classList.contains('ag-live-pill-cancelling')).toBe(true);

      h.panel.querySelector<HTMLElement>('[data-action="tab"][data-tab="now"]')?.click();
      await flushMutations();
      const f102Btn = h.panel.querySelector<HTMLElement>('[data-action="detail"][data-id="F1-02"]');
      const f102Pill = f102Btn?.closest('li.ln')?.querySelector<HTMLElement>('[data-ag-live="task"]');
      expect(f102Pill?.textContent).toContain('Cancelling');
      expect(f102Pill?.classList.contains('ag-live-pill-cancelling')).toBe(true);

      f102Btn!.click();
      await flushMutations();
      const detailPill = h.panel.querySelector<HTMLElement>('dialog.dlg .dh-body [data-ag-live="detail"]');
      expect(detailPill?.textContent).toContain('Cancelling');
      expect(detailPill?.classList.contains('ag-live-pill-cancelling')).toBe(true);

      // Recent sessions expose summary, relative time, conversation:// open link, and explicit archive controls.
      expect(h.liveBar.textContent).toContain('Recent sessions (2)');
      expect(h.liveBar.textContent).toContain('Initialized repository');
      expect(h.liveBar.textContent).toContain('1h ago');
      expect(h.liveBar.textContent).toContain('Pinned');

      const openLink = h.liveBar.querySelector<HTMLAnchorElement>(
        'a[data-ag-action="open-conversation"][data-conversation-id="conv-done-1"]',
      );
      expect(openLink?.getAttribute('href')).toBe('conversation://conv-done-1');

      // Never auto-archives without explicit user click (D05).
      expect(onArchiveConversation).not.toHaveBeenCalled();
      expect(onArchiveCompleted).not.toHaveBeenCalled();

      const archiveSingleBtn = h.liveBar.querySelector<HTMLButtonElement>(
        '[data-ag-action="archive-conversation"][data-conversation-id="conv-run-idle"]',
      );
      expect(archiveSingleBtn).not.toBeNull();
      archiveSingleBtn!.click();
      await flushMutations();
      expect(onArchiveConversation).toHaveBeenCalledWith('conv-run-idle');

      const archiveDoneBtn = h.liveBar.querySelector<HTMLButtonElement>('[data-ag-action="archive-completed"]');
      expect(archiveDoneBtn).not.toBeNull();
      expect(archiveDoneBtn?.textContent).toContain('Archive completed');
      archiveDoneBtn!.click();
      await flushMutations();
      expect(onArchiveCompleted).toHaveBeenCalledTimes(1);

      // Surface inline error when archive fails without throwing unhandled rejections.
      onArchiveConversation.mockRejectedValueOnce(new Error('Archive failed'));
      h.liveBar.querySelector<HTMLButtonElement>('[data-ag-action="archive-conversation"][data-conversation-id="conv-done-1"]')?.click();
      await flushMutations();
      expect(h.liveBar.querySelector('.ag-live-error')?.textContent).toBe('Archive failed');
    } finally {
      h.dispose();
    }
  });

  it('shows clear bridge waiting notice in global view when waiting for first turn or project mapping', async () => {
    let globalMode = true;
    const h = mountLiveHarness('pt-BR', { isGlobalView: () => globalMode });

    try {
      h.emitSnapshot({
        plans: [makePlan()],
        language: 'pt-BR',
        conversationService: {
          available: false,
          reason: 'missing_env',
          hasAddress: false,
          hasToken: false,
          hasProjectId: false,
          active: [],
          recent: [],
        },
      });
      await flushMutations();

      expect(h.liveBar.hidden).toBe(false);
      expect(h.liveBar.textContent).toContain('Ponte aguardando o primeiro turno');

      h.emitSnapshot({
        plans: [makePlan()],
        language: 'pt-BR',
        conversationService: {
          available: true,
          hasAddress: true,
          hasToken: true,
          hasProjectId: false,
          active: [],
          recent: [],
        },
      });
      await flushMutations();

      expect(h.liveBar.hidden).toBe(false);
      expect(h.liveBar.textContent).toContain('aguardando o primeiro turno de agente neste projeto');

      // In aux_pane (non-global), waiting notice is omitted so liveBar stays hidden when idle.
      globalMode = false;
      h.manager.sync();
      expect(h.liveBar.hidden).toBe(true);
    } finally {
      h.dispose();
    }
  });
});

describe('dispatchActionPrompt', () => {
  it('uses ConversationService in global view for execute/run when available and refreshes status', async () => {
    const startConv = vi.fn(async () => ({
      started: true,
      conversationId: 'abcd1234efgh',
      model: 'pro',
    }));
    const sendMessage = vi.fn(async () => ({}));
    const writeClipboard = vi.fn(async () => {});
    const emitNotice = vi.fn();
    const onStarted = vi.fn();

    const mode = await dispatchActionPrompt({
      message: { type: 'execute', plan: PLAN_ID, id: 'F1-02' },
      promptText: '/plan-relay:plan demo F1-02',
      hasMessageCap: false,
      newSessionChecked: false,
      conversationServiceAvailable: true,
      activeWorkspaceDir: WORKSPACE,
      strings: barEn,
      sendMessage,
      callStartConversation: startConv,
      writeClipboard,
      emitNotice,
      onStarted,
    });

    expect(mode).toBe('conversation_service');
    expect(startConv).toHaveBeenCalledWith({
      plan: PLAN_ID,
      taskId: 'F1-02',
      prompt: '/plan-relay:plan demo F1-02',
      workspaceDir: WORKSPACE,
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(writeClipboard).not.toHaveBeenCalled();
    expect(emitNotice).toHaveBeenCalledWith(expect.stringContaining('abcd1234'));
    expect(emitNotice).toHaveBeenCalledWith(expect.stringContaining('pro'));
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it('uses ConversationService for archive too, titled with the prompt, and sends no task', async () => {
    const startConv = vi.fn(async () => ({ started: true, conversationId: 'abcd1234efgh' }));
    const emitNotice = vi.fn();
    const onStarted = vi.fn();

    const mode = await dispatchActionPrompt({
      message: { type: 'archive', plan: PLAN_ID },
      promptText: '/plan-relay:archive demo',
      hasMessageCap: false,
      newSessionChecked: false,
      conversationServiceAvailable: true,
      activeWorkspaceDir: WORKSPACE,
      strings: barEn,
      sendMessage: vi.fn(async () => ({})),
      callStartConversation: startConv,
      writeClipboard: vi.fn(async () => {}),
      emitNotice,
      onStarted,
    });

    expect(mode).toBe('conversation_service');
    expect(startConv).toHaveBeenCalledWith({
      plan: PLAN_ID,
      prompt: '/plan-relay:archive demo',
      title: '/plan-relay:archive demo',
      workspaceDir: WORKSPACE,
    });
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it('archive falls back to the clipboard when ConversationService is unavailable', async () => {
    const writeClipboard = vi.fn(async () => {});
    const mode = await dispatchActionPrompt({
      message: { type: 'archive', plan: PLAN_ID },
      promptText: '/plan-relay:archive demo',
      hasMessageCap: false,
      newSessionChecked: false,
      conversationServiceAvailable: false,
      strings: barEn,
      sendMessage: vi.fn(async () => ({})),
      callStartConversation: vi.fn(async () => ({})),
      writeClipboard,
      emitNotice: vi.fn(),
      onStarted: vi.fn(),
    });
    expect(mode).toBe('clipboard');
    expect(writeClipboard).toHaveBeenCalledWith('/plan-relay:archive demo');
  });

  it('falls back to clipboard in global view when ConversationService is unavailable or rejects', async () => {
    const startConv = vi.fn(async () => ({ started: false, fallback: 'clipboard' }));
    const writeClipboard = vi.fn(async () => {});
    const emitNotice = vi.fn();

    const modeUnavailable = await dispatchActionPrompt({
      message: { type: 'run', plan: PLAN_ID },
      promptText: '/plan-relay:run demo',
      hasMessageCap: false,
      newSessionChecked: false,
      conversationServiceAvailable: false,
      activeWorkspaceDir: WORKSPACE,
      strings: barEn,
      sendMessage: vi.fn(async () => ({})),
      callStartConversation: startConv,
      writeClipboard,
      emitNotice,
      onStarted: vi.fn(),
    });
    expect(modeUnavailable).toBe('clipboard');
    expect(startConv).not.toHaveBeenCalled();
    expect(writeClipboard).toHaveBeenCalledWith('/plan-relay:run demo');
    expect(emitNotice).toHaveBeenLastCalledWith(barEn['notice.globalCopied']);

    const modeRejected = await dispatchActionPrompt({
      message: { type: 'run', plan: PLAN_ID },
      promptText: '/plan-relay:run demo',
      hasMessageCap: false,
      newSessionChecked: false,
      conversationServiceAvailable: true,
      activeWorkspaceDir: WORKSPACE,
      strings: barEn,
      sendMessage: vi.fn(async () => ({})),
      callStartConversation: startConv,
      writeClipboard,
      emitNotice,
      onStarted: vi.fn(),
    });
    expect(modeRejected).toBe('clipboard');
    expect(startConv).toHaveBeenCalledTimes(1);
    expect(writeClipboard).toHaveBeenCalledTimes(2);
  });

  it('uses app.sendMessage directly when host has message capability (aux_pane)', async () => {
    const sendMessage = vi.fn(async () => ({
      _meta: { 'com.google.antigravity/message': { conversationId: '1234567890' } },
    }));
    const startConv = vi.fn(async () => ({ started: true }));
    const emitNotice = vi.fn();

    const mode = await dispatchActionPrompt({
      message: { type: 'execute', plan: PLAN_ID, id: 'F1-02' },
      promptText: '/plan-relay:plan demo F1-02',
      hasMessageCap: true,
      newSessionChecked: true,
      conversationServiceAvailable: true,
      activeWorkspaceDir: WORKSPACE,
      strings: barEn,
      sendMessage,
      callStartConversation: startConv,
      writeClipboard: vi.fn(async () => {}),
      emitNotice,
      onStarted: vi.fn(),
    });

    expect(mode).toBe('message');
    expect(sendMessage).toHaveBeenCalledWith({
      role: 'user',
      content: [{ type: 'text', text: '/plan-relay:plan demo F1-02' }],
      _meta: { 'com.google.antigravity/message': { target: 'new' } },
    });
    expect(startConv).not.toHaveBeenCalled();
    expect(emitNotice).toHaveBeenCalledWith(expect.stringContaining('12345678'));
  });
});
