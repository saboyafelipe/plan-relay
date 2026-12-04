// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import { bindPanel, planView, type HostChannel, type HostMessage, type PlanView } from '../../../../core/panel/src/index.ts';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import {
  asRunReviewData,
  buildConflictChatPrompt,
  buildDecisionChatPrompt,
  createRunReviewManager,
  hasAttentionItems,
  type RunReviewSnapshot,
  type RunReviewViewData,
} from './run-review.ts';

const PLAN_ID = '/ws/agent_plans/demo';

function makePlan(id = PLAN_ID, name = 'demo'): PlanView {
  return planView(
    {
      name,
      folder: id,
      status: {
        progress: { done: 1, total: 2, pct: 50 },
        phases: [{ title: 'Phase 1', dir: 'phase-1-core', done: 1, total: 2, in_progress: 0 }],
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
            started: null,
            finished: null,
            next_step: null,
          },
          {
            id: 'F1-02',
            title: 'Follow-up',
            file: 'phase-1-core/F1-02-follow.md',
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
    new Date('2026-12-03T10:00Z'),
    stringsFor('en'),
  );
}

function makeReviewData(overrides: Partial<RunReviewViewData> = {}): RunReviewViewData {
  return {
    plan: PLAN_ID,
    planName: 'demo',
    hasJournal: true,
    journalFile: 'notes/run-2026-12-03.md',
    journalOpen: false,
    journalDate: '2026-12-03',
    handoff: null,
    workspaceMode: 'share',
    autopilotDecisions: [
      {
        id: 'F1-01#1',
        taskId: 'F1-01',
        text: 'Keep parser pure — avoids Node deps',
        rationale: 'avoids Node deps',
        reviewStatus: 'pending',
        reviewNote: null,
        timestamp: '09:10',
        line: 12,
      },
    ],
    shareConflicts: [
      {
        taskId: 'F1-02',
        branch: 'wf-f1-02',
        commits: ['99aabb1'],
        files: ['hosts/antigravity/src/server.ts'],
        detail: 'merge conflict in hosts/antigravity/src/server.ts (pending: wf-f1-02)',
        timestamp: '09:20',
        line: 20,
      },
    ],
    unpushedCommits: {
      branch: 'main',
      journalCommits: [{ hash: 'a1b2c3d', repo: 'plan-relay', message: 'Add parser', raw: 'plan-relay a1b2c3d — Add parser' }],
      journalRawLines: ['a1b2c3d'],
      gitAvailable: true,
      isGitRepo: true,
      hasUpstream: true,
      upstream: 'origin/main',
      gitBranch: 'main',
      aheadCount: 1,
      aheadCommits: [{ hash: 'a1b2c3d', message: 'Add parser' }],
      unmergedFiles: ['hosts/antigravity/src/webview/main.ts'],
      dirtyCount: 1,
    },
    ...overrides,
  };
}

function createHarness() {
  const doc = document;
  doc.body.innerHTML = '<div id="review-bar" hidden></div><main id="panel"></main>';
  const reviewBar = doc.getElementById('review-bar') as HTMLElement;
  const panelRoot = doc.getElementById('panel') as HTMLElement;
  const listeners = new Set<(message: unknown) => void>();
  const channel: HostChannel = {
    send(msg) {
      if (msg.type === 'ready') {
        for (const l of listeners) l({ type: 'plugin', plugin: { state: 'active-user', scope: 'user' } } satisfies HostMessage);
      }
    },
    onReceive(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    readSaved: () => undefined,
    save: () => undefined,
  };
  const binding = bindPanel(panelRoot, channel, stringsFor('en'), { actionsInRow: true });
  return {
    doc,
    reviewBar,
    panelRoot,
    pushStatus(plans: readonly PlanView[]) {
      for (const l of listeners) l({ type: 'status', plans: [...plans], updated: '10:00' } satisfies HostMessage);
    },
    dispose() {
      binding.dispose();
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

describe('run-review webview helpers', () => {
  it('validates payloads and builds contextual chat prompts', () => {
    expect(asRunReviewData(null)).toBeUndefined();
    expect(asRunReviewData({ plan: PLAN_ID })).toBeUndefined();

    const data = makeReviewData();
    expect(asRunReviewData(data)).toEqual(data);
    expect(hasAttentionItems(data)).toBe(true);

    const decisionPrompt = buildDecisionChatPrompt(data, data.autopilotDecisions[0]!);
    expect(decisionPrompt).toContain('F1-01#1');
    expect(decisionPrompt).toContain('notes/run-2026-12-03.md');
    expect(decisionPrompt).toContain('Keep parser pure');

    const conflictPrompt = buildConflictChatPrompt(data, data.shareConflicts[0]!);
    expect(conflictPrompt).toContain('F1-02');
    expect(conflictPrompt).toContain('wf-f1-02');
    expect(conflictPrompt).toContain('hosts/antigravity/src/server.ts');
  });
});

describe('createRunReviewManager', () => {
  let cleanup: Array<() => void> = [];

  beforeEach(() => {
    cleanup = [];
  });

  afterEach(() => {
    for (const fn of cleanup.splice(0)) fn();
  });

  it('renders autopilot decisions, share conflicts, and unpushed commits, and triggers approve/flag/chat/open actions', async () => {
    const h = createHarness();
    cleanup.push(() => h.dispose());

    const snapshot: RunReviewSnapshot = { plans: [makePlan()], revision: 1, language: 'en' };
    h.pushStatus(snapshot.plans);

    let currentData = makeReviewData();
    const loadRunReview = vi.fn(async () => currentData);
    const reviewDecision = vi.fn(
      async ({ decisionId, status }: { decisionId: string; status: 'approved' | 'needs-review' | 'pending' }) => {
        currentData = makeReviewData({
          autopilotDecisions: currentData.autopilotDecisions.map((d) => (d.id === decisionId ? { ...d, reviewStatus: status } : d)),
        });
        return currentData;
      },
    );
    const onOpenPlanFile = vi.fn(async () => undefined);
    const onOpenWorkspaceFile = vi.fn(async () => undefined);
    const onOpenChatPrompt = vi.fn(async () => undefined);
    const onNotice = vi.fn();

    const manager = createRunReviewManager({
      panelRoot: h.panelRoot,
      reviewBar: h.reviewBar,
      getSnapshot: () => snapshot,
      getStrings: () => barEn,
      loadRunReview,
      reviewDecision,
      onOpenPlanFile,
      onOpenWorkspaceFile,
      onOpenChatPrompt,
      onNotice,
      doc: h.doc,
    });
    cleanup.push(() => manager.dispose());

    await flushMicrotasks();

    expect(loadRunReview).toHaveBeenCalledWith(PLAN_ID);
    expect(h.reviewBar.hidden).toBe(false);
    expect(h.reviewBar.textContent).toContain('Keep parser pure');
    expect(h.reviewBar.textContent).toContain('wf-f1-02');
    expect(h.reviewBar.textContent).toContain('a1b2c3d');
    expect(h.reviewBar.textContent).toContain('origin/main');

    // Plan card action button injected into .pact with pending attention count.
    const cardBtn = h.panelRoot.querySelector<HTMLButtonElement>('[data-ag-action="open-run-review"]');
    expect(cardBtn).not.toBeNull();
    expect(cardBtn?.textContent).toContain('Review (4)');

    // Open journal link calls onOpenPlanFile with notes/run-2026-12-03.md.
    const openJournalBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="open-review-journal"]');
    openJournalBtn?.click();
    expect(onOpenPlanFile).toHaveBeenCalledWith(PLAN_ID, 'notes/run-2026-12-03.md');

    // Open task link opens task file from plan.
    const openTaskBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="open-decision-task"]');
    openTaskBtn?.click();
    expect(onOpenPlanFile).toHaveBeenCalledWith(PLAN_ID, 'phase-1-core/F1-01-init.md');

    // Open affected conflict file and unmerged git file.
    const conflictFileBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="open-conflict-file"]');
    conflictFileBtn?.click();
    expect(onOpenWorkspaceFile).toHaveBeenCalledWith('hosts/antigravity/src/server.ts');

    const unmergedBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="open-unmerged-file"]');
    unmergedBtn?.click();
    expect(onOpenWorkspaceFile).toHaveBeenCalledWith('hosts/antigravity/src/webview/main.ts');

    // Mark decision for review -> persists via reviewDecision and updates badge.
    const flagBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="flag-decision"]');
    flagBtn?.click();
    await flushMicrotasks();
    expect(reviewDecision).toHaveBeenCalledWith({
      plan: PLAN_ID,
      decisionId: 'F1-01#1',
      status: 'needs-review',
      journalFile: 'notes/run-2026-12-03.md',
    });
    expect(onNotice).toHaveBeenCalledWith('Decision F1-01#1 marked for review.');

    // Review in chat opens contextual prompt.
    const chatDecisionBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="chat-decision"]');
    chatDecisionBtn?.click();
    expect(onOpenChatPrompt).toHaveBeenCalledWith(PLAN_ID, expect.stringContaining('F1-01#1'));

    // Approve decision updates state cleanly.
    const approveBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="approve-decision"]');
    approveBtn?.click();
    await flushMicrotasks();
    expect(reviewDecision).toHaveBeenCalledWith({
      plan: PLAN_ID,
      decisionId: 'F1-01#1',
      status: 'approved',
      journalFile: 'notes/run-2026-12-03.md',
    });
    expect(onNotice).toHaveBeenCalledWith('Decision F1-01#1 marked as approved.');

    // Resolve conflict in chat opens conflict prompt.
    const chatConflictBtn = h.reviewBar.querySelector<HTMLButtonElement>('[data-ag-action="chat-conflict"]');
    chatConflictBtn?.click();
    expect(onOpenChatPrompt).toHaveBeenCalledWith(PLAN_ID, expect.stringContaining('wf-f1-02'));
  });

  it('keeps bar hidden when plan has no journal/attention items until explicitly opened from card, then shows empty state in pt-BR', async () => {
    const h = createHarness();
    cleanup.push(() => h.dispose());

    const snapshot: RunReviewSnapshot = { plans: [makePlan()], revision: 1, language: 'pt-BR' };
    h.pushStatus(snapshot.plans);

    const emptyData = makeReviewData({
      hasJournal: false,
      journalFile: null,
      autopilotDecisions: [],
      shareConflicts: [],
      unpushedCommits: {
        branch: null,
        journalCommits: [],
        journalRawLines: [],
        gitAvailable: true,
        isGitRepo: false,
        hasUpstream: false,
        upstream: null,
        gitBranch: null,
        aheadCount: 0,
        aheadCommits: [],
        unmergedFiles: [],
        dirtyCount: 0,
      },
    });

    const manager = createRunReviewManager({
      panelRoot: h.panelRoot,
      reviewBar: h.reviewBar,
      getSnapshot: () => snapshot,
      getStrings: () => barPtBR,
      loadRunReview: vi.fn(async () => emptyData),
      reviewDecision: vi.fn(async () => emptyData),
      onOpenPlanFile: vi.fn(async () => undefined),
      onOpenWorkspaceFile: vi.fn(async () => undefined),
      onOpenChatPrompt: vi.fn(async () => undefined),
      doc: h.doc,
    });
    cleanup.push(() => manager.dispose());

    await flushMicrotasks();
    expect(h.reviewBar.hidden).toBe(true);

    const cardBtn = h.panelRoot.querySelector<HTMLButtonElement>('[data-ag-action="open-run-review"]');
    expect(cardBtn).not.toBeNull();
    cardBtn?.click();
    await flushMicrotasks();

    expect(h.reviewBar.hidden).toBe(false);
    expect(h.reviewBar.textContent).toContain('Nenhum diário de corrida (notes/run-*.md) encontrado para este plano ainda.');
  });
});
