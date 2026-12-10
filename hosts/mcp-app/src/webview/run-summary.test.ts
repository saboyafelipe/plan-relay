// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import { languagePrompt, openPlanPrompt, screenOpenPlanPrompt, screenRunTaskPrompt } from '../../../../core/panel/src/prompts.ts';
import type { ModelContextContentBlock } from './model-context.ts';
import type { PromptMessage } from './prompt-buttons.ts';
import { asRunSummaryPayload, createRunSummaryView, type RunSummaryViewData } from './run-summary.ts';

function makeSummaryData(overrides: Partial<RunSummaryViewData> = {}): RunSummaryViewData {
  return {
    kind: 'run-summary',
    plan: '/ws/agent_plans/demo',
    planName: 'demo',
    planRelativePath: 'agent_plans/demo',
    language: 'en',
    locale: 'en',
    hasJournal: true,
    journalFile: 'notes/run-2026-12-03.md',
    journalOpen: false,
    workspaceMode: 'share',
    parallel: null,
    decisionMode: null,
    runMode: null,
    decisionReview: true,
    progressBefore: { done: 2, total: 6, pct: 33 },
    progressAfter: { done: 5, total: 6, pct: 83 },
    deltaDone: 3,
    autopilotDecisions: [
      {
        id: 'F1-01#1',
        taskId: 'F1-01',
        text: 'Keep parser browser-safe — shared by webview',
        rationale: 'shared by webview',
        reviewStatus: 'pending',
        reviewNote: null,
        timestamp: '10:00',
        line: 14,
      },
      {
        id: 'F1-02#1',
        taskId: 'F1-02',
        text: 'Cache layout — already approved',
        rationale: 'already approved',
        reviewStatus: 'approved',
        reviewNote: null,
        timestamp: '10:15',
        line: 20,
      },
    ],
    decisionCounts: { total: 2, pending: 1, approved: 1, needsReview: 0 },
    waitingTasks: [
      {
        taskId: 'F1-03',
        title: 'Resolve conflict',
        file: 'phase-1-core/F1-03-conflict.md',
        action: 'resolve conflict in src/server.ts',
        resourceUri: 'plan-relay://plan/demo/task/F1-03',
      },
    ],
    ownerInbox: {
      planId: '/ws/agent_plans/demo',
      planName: 'demo',
      total: 1,
      decisions: 1,
      humans: 0,
      summaryLabel: '1 item waiting on you (1 decision, 0 checklists)',
      items: [
        {
          id: 'F1-04',
          kind: 'decision',
          title: 'Choose storage backend',
          file: 'phase-1-core/F1-04-storage.md',
          status: 'ready',
          inProgress: false,
          phase: 'phase-1-core',
          unblocks: 1,
          blockedBy: [],
          waitingOnOwner: null,
        },
      ],
    },
    shareConflicts: [
      {
        taskId: 'F1-03',
        branch: 'wf-f1-03',
        commits: ['99aabb1'],
        files: ['hosts/example/src/server.ts'],
        detail: 'merge conflict in hosts/example/src/server.ts',
        timestamp: '10:20',
        line: 30,
      },
    ],
    unpushedCommits: {
      branch: 'main',
      journalCommits: [{ hash: 'a1b2c3d', repo: 'plan-relay', message: 'Add cards', raw: 'a1b2c3d' }],
      journalRawLines: ['a1b2c3d'],
      gitAvailable: true,
      isGitRepo: true,
      hasUpstream: true,
      upstream: 'origin/main',
      gitBranch: 'main',
      aheadCount: 2,
      aheadCommits: [
        { hash: 'a1b2c3d', message: 'Add cards' },
        { hash: 'b2c3d4e', message: 'Add tests' },
      ],
      unmergedFiles: [],
      dirtyCount: 0,
    },
    surprises: ['F1-03 hit conflict on server.ts'],
    telemetry: {
      totalRuns: 2,
      openRuns: 0,
      totalExecutions: 5,
      uniqueTasks: 4,
      outcomes: { COMPLETED: 3, INTERRUPTED: 1, BLOCKED: 1, 'WAITING-ON-OWNER': 0, UNKNOWN: 0 },
      models: [
        { model: 'flash_lite', label: 'flash_lite', count: 2, pct: 40 },
        { model: 'flash', label: 'flash', count: 2, pct: 40 },
        { model: 'pro', label: 'pro', count: 1, pct: 20 },
        { model: 'other', label: 'other', count: 0, pct: 0 },
      ],
      byModel: { flash_lite: 2, flash: 2, pro: 1 },
      escalationCount: 1,
      tasksEscalated: 1,
      escalationRatePct: 20,
      taskEscalationRatePct: 25,
      escalationRateLabel: '20%',
      averageTaskMinutes: 6,
      averageWaveMinutes: 11,
      averageTaskDurationLabel: '6 min',
      averageWaveDurationLabel: '11 min',
      totalTaskMinutes: 30,
      summaryLabel: '2 runs · 5 executions · escalation 20% · avg task 6 min',
    },
    tokens: {
      entries: [
        { taskId: 'F1-01', line: 12, tokens: 1200 },
        { taskId: 'F1-03', line: 20, tokens: null },
      ],
      total: 1200,
    },
    totals: { tasks: 2, seconds: 1500, escalations: 0, tokens: 1200 },
    phases: [
      {
        dir: 'phase-1-core',
        title: 'Phase 1 - Core',
        seconds: 1500,
        tasks: [
          {
            id: 'F1-01',
            title: 'Parser',
            result: 'COMPLETED',
            tier: 'mid',
            model: 'sonnet',
            seconds: 1500,
            tokens: 1200,
            escalated: false,
          },
          {
            id: 'F1-03',
            title: 'Resolve conflict',
            result: 'BLOCKED',
            tier: 'senior',
            model: 'opus',
            seconds: null,
            tokens: null,
            escalated: false,
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('run-summary webview component', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="summary-root"></main>';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('validates payloads and renders progress delta, model telemetry, decisions, and owner pending items', async () => {
    expect(asRunSummaryPayload(null)).toBeUndefined();
    expect(asRunSummaryPayload({ kind: 'wrong' })).toBeUndefined();

    const data = makeSummaryData();
    expect(asRunSummaryPayload(data)).toEqual(data);
    expect(asRunSummaryPayload({ ...data, tokens: undefined })).toBeUndefined();
    expect(asRunSummaryPayload({ ...data, tokens: { entries: [], total: 1.5 } })).toBeUndefined();
    expect(
      asRunSummaryPayload({ ...data, tokens: { entries: [{ taskId: 'F1-01', line: 1, tokens: '12' }], total: null } }),
    ).toBeUndefined();
    expect(asRunSummaryPayload({ ...data, totals: { tasks: 2, seconds: -1, escalations: 0, tokens: null } })).toBeUndefined();
    expect(asRunSummaryPayload({ ...data, phases: [{ dir: null, title: null, seconds: null, tasks: [{ id: 'F9-01' }] }] })).toBeUndefined();
    expect(asRunSummaryPayload({ ...data, phases: undefined })).toBeUndefined();

    const root = document.getElementById('summary-root')!;
    const updateModelContext = vi.fn(async (_params: { content: ModelContextContentBlock[] }) => ({}));
    const onReviewDecision = vi.fn(async () => ({
      decisions: data.autopilotDecisions.map((d) => (d.id === 'F1-01#1' ? { ...d, reviewStatus: 'approved' as const } : d)),
    }));
    const onOpenFile = vi.fn(async () => undefined);

    const view = createRunSummaryView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => true,
      updateModelContext,
      resourceLinks: true,
      canCallTools: () => true,
      onReviewDecision,
      onOpenFile,
    });

    view.setData(data);

    expect(root.textContent).toContain('demo');
    expect(root.textContent).toContain('2/6 (33%) → 5/6 (83%)');
    expect(root.textContent).toContain('+3 tasks in this run');
    expect(root.textContent).toContain('1 of 5 execs · 1 task');
    expect(root.textContent).toContain('2 runs · 5 execs');
    expect(root.textContent).toContain('1 pending · 1 approved · 0 flagged');
    expect(root.textContent).toContain('flash_lite');
    expect(root.textContent).toContain('flash');
    expect(root.textContent).toContain('pro');
    expect(root.textContent).toContain('20%');
    expect(root.textContent).toContain('6 min');

    // Attach latest run log via resource_link.
    const attachRunBtn = root.querySelector<HTMLButtonElement>('[data-ag-action="attach-run"]')!;
    attachRunBtn.click();
    await Promise.resolve();
    expect(updateModelContext).toHaveBeenCalledWith({
      content: [
        { type: 'text', text: expect.stringContaining('demo') as string },
        {
          type: 'resource_link',
          uri: 'plan-relay://plan/demo/run/latest',
          name: 'demo — notes/run-2026-12-03.md',
          description: expect.stringContaining(['agent_plans', 'demo', 'notes', 'run-2026-12-03.md'].join('/')) as string,
          mimeType: 'text/markdown',
        },
      ],
    });

    // Switch to Decisions tab and approve F1-01#1.
    root.querySelector<HTMLButtonElement>('[data-ag-tab="decisions"]')?.click();
    const approveBtn = root.querySelector<HTMLButtonElement>('[data-ag-action="approve-decision"][data-decision-id="F1-01#1"]')!;
    expect(approveBtn).not.toBeNull();
    approveBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(onReviewDecision).toHaveBeenCalledWith({
      plan: '/ws/agent_plans/demo',
      decisionId: 'F1-01#1',
      status: 'approved',
      journalFile: 'notes/run-2026-12-03.md',
    });
    expect(root.textContent).toContain('0 pending · 2 approved');

    // Switch to Owner & Git tab and verify waiting task, inbox, conflict, and unpushed commits.
    root.querySelector<HTMLButtonElement>('[data-ag-tab="owner"]')?.click();
    expect(root.textContent).toContain('F1-03');
    expect(root.textContent).toContain('F1-04');
    expect(root.textContent).toContain('wf-f1-03');
    expect(root.textContent).toContain('a1b2c3d');

    root.querySelector<HTMLButtonElement>('[data-ag-action="open-waiting"][data-task-id="F1-03"]')?.click();
    expect(onOpenFile).toHaveBeenCalledWith('/ws/agent_plans/demo', 'phase-1-core/F1-03-conflict.md');

    view.dispose();
  });

  it('attaches the text alone when the host reads no plan-relay:// resources', async () => {
    const root = document.getElementById('summary-root')!;
    const updateModelContext = vi.fn(async (_params: { content: ModelContextContentBlock[] }) => ({}));
    const view = createRunSummaryView({
      root,
      getStrings: () => barEn,
      canUpdateModelContext: () => true,
      updateModelContext,
      canCallTools: () => false,
    });
    view.setData(makeSummaryData());
    root.querySelector<HTMLButtonElement>('[data-ag-action="attach-run"]')!.click();
    await Promise.resolve();

    expect(updateModelContext).toHaveBeenCalledWith({ content: [{ type: 'text', text: expect.stringContaining('demo') as string }] });
  });

  it('draws a decision with semicolons as paragraphs inside one row', () => {
    const root = document.getElementById('summary-root')!;
    const view = createRunSummaryView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canCallTools: () => false,
    });
    const base = makeSummaryData();
    const first = base.autopilotDecisions[0]!;
    view.setData(
      makeSummaryData({
        autopilotDecisions: [{ ...first, text: 'Kept the reader pure; no Node imports; reused the DTO' }],
        decisionCounts: { total: 1, pending: 1, approved: 0, needsReview: 0 },
      }),
    );
    root.querySelector<HTMLButtonElement>('[data-ag-tab="decisions"]')?.click();
    const rows = root.querySelectorAll('[data-decision-id]');
    expect(rows).toHaveLength(1);
    expect([...rows[0]!.querySelectorAll('p.ag-sum-paragraph')].map((p) => p.textContent)).toEqual([
      'Kept the reader pure',
      'no Node imports',
      'reused the DTO',
    ]);
  });

  it('handles zero-journal plans in pt-BR and hides attach controls when unsupported', () => {
    const root = document.getElementById('summary-root')!;
    const view = createRunSummaryView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canCallTools: () => false,
    });

    view.setData(
      makeSummaryData({
        locale: 'pt-BR',
        hasJournal: false,
        journalFile: null,
        progressBefore: null,
        progressAfter: { done: 0, total: 2, pct: 0 },
        deltaDone: 0,
        autopilotDecisions: [],
        decisionCounts: { total: 0, pending: 0, approved: 0, needsReview: 0 },
        waitingTasks: [],
        ownerInbox: {
          planId: '/ws/agent_plans/demo',
          planName: 'demo',
          total: 0,
          decisions: 0,
          humans: 0,
          summaryLabel: '',
          items: [],
        },
        shareConflicts: [],
        unpushedCommits: {
          branch: null,
          journalCommits: [],
          journalRawLines: [],
          gitAvailable: false,
          isGitRepo: false,
          hasUpstream: false,
          upstream: null,
          gitBranch: null,
          aheadCount: 0,
          aheadCommits: [],
          unmergedFiles: [],
          dirtyCount: 0,
        },
        surprises: [],
      }),
    );

    expect(root.textContent).toContain(barPtBR['summary.noJournal']);
    expect(root.querySelector('[data-ag-action="attach-run"]')).toBeNull();

    view.dispose();
  });

  describe('owner preview of commits not pushed', () => {
    function ownerPreview(locale: string, git: Partial<RunSummaryViewData['unpushedCommits']>): string[] {
      const root = document.getElementById('summary-root')!;
      const view = createRunSummaryView({
        root,
        getStrings: (l) => (l === 'pt-BR' ? barPtBR : barEn),
        canUpdateModelContext: () => false,
        updateModelContext: vi.fn(async () => ({})),
        canCallTools: () => false,
      });
      const base = makeSummaryData();
      view.setData(
        makeSummaryData({
          locale,
          waitingTasks: [],
          ownerInbox: { ...base.ownerInbox, total: 0, decisions: 0, items: [] },
          shareConflicts: [],
          unpushedCommits: {
            ...base.unpushedCommits,
            journalCommits: [
              { hash: 'a1b2c3d', repo: 'plan-relay', message: 'Add cards', raw: 'a1b2c3d' },
              { hash: 'b2c3d4e', repo: 'plan-relay', message: 'Add tests', raw: 'b2c3d4e' },
              { hash: 'c3d4e5f', repo: 'plan-relay', message: 'Add docs', raw: 'c3d4e5f' },
            ],
            aheadCount: 0,
            aheadCommits: [],
            ...git,
          },
        }),
      );
      const lines = [...root.querySelectorAll('.ag-sum-list li.ag-sum-row-text')].map((li) => li.textContent ?? '');
      view.dispose();
      return lines;
    }

    const noUpstream = { hasUpstream: false, upstream: null };
    const noGit = { gitAvailable: false, isGitRepo: false, hasUpstream: false, upstream: null, gitBranch: null };
    const notRepo = { gitAvailable: true, isGitRepo: false, hasUpstream: false, upstream: null, gitBranch: null };

    it('says the branch was never pushed when it has no upstream', () => {
      expect(ownerPreview('en', noUpstream)).toContain('No upstream, never pushed: 3 commits listed in journal');
      expect(ownerPreview('pt-BR', noUpstream)).toContain('Sem upstream, nunca enviado: 3 commits no diário');
    });

    it('says the git state is unknown, not never pushed, without git or outside a repository', () => {
      for (const git of [noGit, notRepo]) {
        const en = ownerPreview('en', git);
        expect(en).toContain('Git state unknown: 3 commits listed in journal');
        expect(en.join('\n')).not.toContain('never pushed');
        const pt = ownerPreview('pt-BR', git);
        expect(pt).toContain('Estado do git desconhecido: 3 commits no diário');
        expect(pt.join('\n')).not.toContain('nunca enviado');
      }
    });

    it('keeps the count ahead of the upstream when there is one', () => {
      expect(ownerPreview('en', { aheadCount: 2 })).toContain('2 ahead of origin/main');
    });
  });
});

describe('run-summary in the pane look', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="summary-root"></main>';
    document.documentElement.dataset.look = 'pane';
  });

  afterEach(() => {
    delete document.documentElement.dataset.look;
    document.body.innerHTML = '';
  });

  function mount(data: RunSummaryViewData, opts: { tools?: boolean } = {}) {
    const root = document.getElementById('summary-root')!;
    const view = createRunSummaryView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canCallTools: () => opts.tools ?? false,
      onReviewDecision: vi.fn(async () => undefined),
    });
    view.setData(data);
    return { root, view };
  }

  const kpi = (root: HTMLElement, name: string) => {
    const box = root.querySelector<HTMLElement>(`[data-kpi="${name}"]`);
    return {
      value: box?.querySelector('.pl-kpi-value')?.textContent ?? null,
      caption: box?.querySelector('.pl-kpi-caption')?.textContent ?? null,
    };
  };

  const cell = (root: HTMLElement, taskId: string, col: string) =>
    root.querySelector(`tr[data-task-id="${taskId}"] .pl-col-${col}`)?.textContent?.trim() ?? null;

  const escalated = () =>
    makeSummaryData({
      totals: { tasks: 3, seconds: 4560, escalations: 1, tokens: 1_400_000 },
      phases: [
        {
          dir: 'phase-0-base',
          title: 'Phase 0 - Base',
          seconds: 4560,
          tasks: [
            {
              id: 'F0-01',
              title: 'Project layout',
              result: 'COMPLETED',
              tier: 'junior',
              model: 'haiku',
              seconds: 1500,
              tokens: 140_000,
              escalated: false,
            },
            {
              id: 'F0-02',
              title: 'Site generator',
              result: 'COMPLETED',
              tier: 'senior',
              model: 'opus',
              seconds: 3060,
              tokens: 1_260_000,
              escalated: true,
            },
          ],
        },
        {
          dir: null,
          title: null,
          seconds: null,
          tasks: [
            { id: 'X-01', title: 'Gone task', result: 'UNKNOWN', tier: null, model: null, seconds: null, tokens: null, escalated: false },
          ],
        },
      ],
    });

  describe('the caption under the title', () => {
    const caption = (root: HTMLElement) => root.querySelector('.pl-head-text .pl-caption')?.textContent ?? null;
    const preflight = { parallel: 2, decisionMode: 'prepare', runMode: 'workflow', workspaceMode: 'inherit' } as const;

    it('says the parallelism, who settles the decisions and the run mode, and not the journal name', () => {
      const { root } = mount(makeSummaryData(preflight));
      expect(caption(root)).toBe('autopilot · 2 in parallel · decisions prepared for you · Workflow');
      expect(caption(root)).not.toContain('run-2026');
    });

    it('says the decisions were made by the autopilot and the subagents mode', () => {
      const { root } = mount(makeSummaryData({ ...preflight, parallel: 1, decisionMode: 'decide', runMode: 'subagents' }));
      expect(caption(root)).toBe('autopilot · 1 in parallel · decisions made by the autopilot · subagents');
    });

    it('leaves out each piece the journal does not give', () => {
      const { root } = mount(makeSummaryData({ ...preflight, parallel: null, decisionMode: null }));
      expect(caption(root)).toBe('autopilot · Workflow');
      const bare = mount(makeSummaryData({ ...preflight, runMode: null, decisionMode: null, parallel: null }));
      expect(caption(bare.root)).toBe('autopilot');
    });

    it('ends with the shared workspace when the run shares one', () => {
      const { root } = mount(makeSummaryData({ ...preflight, workspaceMode: 'share' }));
      expect(caption(root)).toBe('autopilot · 2 in parallel · decisions prepared for you · Workflow · shared workspace');
    });

    it('is written in pt-BR for a pt-BR plan', () => {
      const { root } = mount(
        makeSummaryData({ ...preflight, locale: 'pt-BR', language: 'pt-BR', decisionMode: 'decide', runMode: 'subagents' }),
      );
      expect(caption(root)).toBe('piloto automático · 2 em paralelo · decisões tomadas pelo piloto · subagentes');
    });

    it('keeps the no-journal caption without a journal', () => {
      const { root } = mount(makeSummaryData({ hasJournal: false, journalFile: null, ...preflight }));
      expect(caption(root)).toBe('No autopilot run journal yet');
    });
  });

  it('draws the head as the workflow screen: title with the run date, the closed badge and the totals', () => {
    const { root } = mount(makeSummaryData());
    expect(root.querySelector('[data-ag-tab]')).toBeNull();
    expect(root.querySelector('.pl-title')?.textContent).toBe('demo · run of Dec 3');
    expect(root.querySelector('.pl-run-badge')?.textContent).toBe('● closed');
    expect(root.querySelector('.pl-run-badge')?.className).toContain('pl-state-done');
    expect(kpi(root, 'progress')).toEqual({ value: '2 → 5', caption: 'of 6' });
    expect(kpi(root, 'tasks').value).toBe('2');
    expect(kpi(root, 'tasks').caption).toBe('1 completed · 1 blocked');
    expect(kpi(root, 'time')).toEqual({ value: '25 min', caption: '1 without measured time' });
    expect(kpi(root, 'escalations').value).toBe('0');
    expect(kpi(root, 'tokens')).toEqual({ value: '1.2 k', caption: '1 without a count' });
  });

  it('says «—» in the tokens total when no entry of the journal has the count', () => {
    const base = makeSummaryData();
    const phases = base.phases.map((p) => ({ ...p, tasks: p.tasks.map((t) => ({ ...t, tokens: null })) }));
    const { root } = mount({ ...base, totals: { ...base.totals, tokens: null }, tokens: { entries: [], total: null }, phases });
    expect(kpi(root, 'tokens').value).toBe('—');
    expect(cell(root, 'F1-01', 'tokens')).toBe('—');
  });

  it('opens the run date in the screen language and an open journal with the in-progress badge', () => {
    const { root } = mount(makeSummaryData({ locale: 'pt-BR', language: 'pt-BR', journalOpen: true }));
    expect(root.querySelector('.pl-title')?.textContent).toMatch(/^demo · run de 3/);
    expect(root.querySelector('.pl-run-badge')?.textContent).toBe('◐ aberto');
    expect(root.querySelector('.pl-run-badge')?.className).toContain('pl-state-in-progress');
    expect(root.textContent).toContain('Para você');
  });

  it('lists what waits on the owner in «For you», which closes and opens', () => {
    const { root } = mount(makeSummaryData());
    const forYou = root.querySelector<HTMLElement>('[data-ag-section="for-you"]')!;
    expect(forYou.getAttribute('aria-expanded')).toBe('true');
    const items = [...root.querySelectorAll('.pl-for-you li')].map((li) => li.textContent ?? '');
    expect(items).toEqual([
      expect.stringContaining('1 [autopilot] decision to review'),
      expect.stringContaining('F1-03 waits on you — resolve conflict in src/server.ts'),
      expect.stringContaining('F1-04 in your inbox — Choose storage backend'),
      '2 ahead of origin/main',
      '1 surprise — F1-03 hit conflict on server.ts',
    ]);
    expect(root.querySelector('.pl-for-you li')?.className).toBe('pl-for-you-cut');
    expect(forYou.closest('.pl-section')?.querySelector('.pl-right')?.textContent).toBe('5');
    forYou.click();
    expect(root.querySelector('.pl-for-you')).toBeNull();
    expect(root.querySelector('[data-ag-section="for-you"]')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('draws one section per phase with tasks and time at the right, open until pressed', () => {
    const { root } = mount(escalated());
    const phase = root.querySelector<HTMLElement>('[data-ag-section="phase:phase-0-base"]')!;
    expect(phase.textContent).toContain('Phase 0 - Base');
    expect(phase.closest('.pl-section')?.querySelector('.pl-right')?.textContent).toBe('2 tasks · 1 h 16 min · 1.4 M');
    expect(root.querySelector('tr[data-task-id="F0-01"]')).not.toBeNull();
    phase.click();
    expect(root.querySelector('tr[data-task-id="F0-01"]')).toBeNull();
    expect(root.querySelector('[data-ag-section="phase:phase-0-base"]')?.getAttribute('aria-expanded')).toBe('false');
    root.querySelector<HTMLElement>('[data-ag-section="phase:phase-0-base"]')!.click();
    expect(root.querySelector('tr[data-task-id="F0-01"]')).not.toBeNull();
  });

  it('marks an escalated task with the arrow and draws its result, tier and model', () => {
    const { root } = mount(escalated());
    expect(cell(root, 'F0-02', 'result')).toBe('● completed');
    expect(root.querySelector('tr[data-task-id="F0-02"] .pl-col-result .pl-state')?.className).toContain('pl-state-done');
    expect(cell(root, 'F0-02', 'tier')).toBe('senior · opus');
    expect(cell(root, 'F0-02', 'time')).toBe('51 min');
    expect(cell(root, 'F0-02', 'tokens')).toBe('1.3 M');
    expect(cell(root, 'F0-02', 'esc')).toBe('↑');
    expect(root.querySelector('tr[data-task-id="F0-02"] .pl-col-esc span')?.getAttribute('title')).toBe('escalated');
    expect(cell(root, 'F0-01', 'esc')).toBe('');
    expect(kpi(root, 'escalations')).toEqual({ value: '1', caption: 'F0-02 → senior' });
  });

  it('says «—» where the time, the tokens, the tier or the model is missing', () => {
    const { root } = mount(makeSummaryData());
    expect(cell(root, 'F1-03', 'time')).toBe('—');
    expect(cell(root, 'F1-03', 'tokens')).toBe('—');
    expect(cell(root, 'F1-03', 'result')).toBe('⊘ blocked');
    const { root: other } = mount(escalated());
    expect(cell(other, 'X-01', 'tier')).toBe('— · —');
  });

  it('gathers the tasks with no phase under «No phase» at the end', () => {
    const { root } = mount(escalated());
    const titles = [...root.querySelectorAll('[data-ag-section^="phase:"]')].map((s) => s.textContent);
    expect(titles).toHaveLength(2);
    expect(titles[1]).toContain('No phase');
    expect(root.querySelector('[data-ag-section="phase:"]')?.textContent).toContain('No phase');
  });

  it('keeps the conflicts, the git state, the decisions and the telemetry in closed sections at the end', () => {
    const { root } = mount(makeSummaryData(), { tools: true });
    for (const key of ['decisions', 'surprises', 'conflicts', 'git', 'telemetry']) {
      expect(root.querySelector(`[data-ag-section="${key}"]`)?.getAttribute('aria-expanded'), key).toBe('false');
    }
    expect(root.querySelector('[data-ag-action="approve-decision"]')).toBeNull();
    root.querySelector<HTMLElement>('[data-ag-section="decisions"]')!.click();
    expect(root.querySelector('[data-ag-action="approve-decision"][data-decision-id="F1-01#1"]')).not.toBeNull();
    expect(root.querySelector('[data-ag-action="flag-decision"][data-decision-id="F1-01#1"]')).not.toBeNull();
    root.querySelector<HTMLElement>('[data-ag-section="conflicts"]')!.click();
    expect(root.textContent).toContain('wf-f1-03');
    root.querySelector<HTMLElement>('[data-ag-section="telemetry"]')!.click();
    expect(root.querySelector('.ag-sum-model-chip')).not.toBeNull();
  });

  it('lists the decisions without Approve and Flag when the server cannot review them', () => {
    const { root } = mount(makeSummaryData({ decisionReview: false }), { tools: true });
    root.querySelector<HTMLElement>('[data-ag-section="decisions"]')!.click();
    expect(root.textContent).toContain('Keep parser browser-safe');
    expect(root.querySelector('[data-ag-action="approve-decision"]')).toBeNull();
    expect(root.querySelector('[data-ag-action="flag-decision"]')).toBeNull();
  });
});

describe('run-summary prompt buttons', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="summary-root"></main>';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const settle = async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  };

  function mount(canSend: boolean) {
    const root = document.getElementById('summary-root')!;
    const sendMessage = vi.fn(async (_params: PromptMessage) => ({}));
    const view = createRunSummaryView({
      root,
      getStrings: (locale) => (locale === 'pt-BR' ? barPtBR : barEn),
      canUpdateModelContext: () => false,
      updateModelContext: vi.fn(async () => ({})),
      canCallTools: () => false,
      canSendMessage: () => canSend,
      sendMessage,
    });
    return { root, view, sendMessage };
  }

  it('colors Claude model rows by tier and lists only the models the journal used', () => {
    const { root, view } = mount(false);
    const base = makeSummaryData();
    view.setData({
      ...base,
      telemetry: {
        ...base.telemetry,
        totalExecutions: 6,
        models: [
          { model: 'haiku', label: 'haiku', count: 5, pct: 83 },
          { model: 'opus', label: 'opus', count: 1, pct: 17 },
          { model: 'other', label: 'other', count: 0, pct: 0 },
        ],
        byModel: { haiku: 5, opus: 1 },
      },
    });
    const chips = [...root.querySelectorAll('.ag-sum-model-chip')].map((c) => [c.className, c.textContent]);
    expect(chips).toEqual([
      ['ag-sum-model-chip ag-model-haiku', 'haiku: 5'],
      ['ag-sum-model-chip ag-model-opus', 'opus: 1'],
    ]);
    expect(root.querySelector('.ag-seg-lite')).not.toBeNull();
    expect(root.querySelector('.ag-seg-pro')).not.toBeNull();
    view.dispose();
  });

  it('without the message capability: no prompt button on any tab', () => {
    const { root, view } = mount(false);
    view.setData(makeSummaryData());
    expect(root.querySelector('[data-ag-action^="prompt-"]')).toBeNull();
    view.setTab('owner');
    expect(root.querySelector('[data-ag-action^="prompt-"]')).toBeNull();
    view.dispose();
  });

  it('Open plan in the header and Resume on a waiting task put the shared prompts in the message box', async () => {
    const { root, view, sendMessage } = mount(true);
    view.setData(makeSummaryData());
    const open = root.querySelector<HTMLButtonElement>('[data-ag-action="prompt-open-plan"]')!;
    expect(open.title).toBe(barEn['prompt.hint']);
    open.click();
    await settle();
    expect(sendMessage).toHaveBeenLastCalledWith({ role: 'user', content: [{ type: 'text', text: screenOpenPlanPrompt('demo', 'en') }] });
    expect(screenOpenPlanPrompt('demo', 'en')).toBe(`Open the plan "demo": ${openPlanPrompt('demo', 'en')}`);

    view.setTab('owner');
    const resume = root.querySelector<HTMLButtonElement>('[data-ag-action="prompt-resume-waiting"][data-task-id="F1-03"]')!;
    expect(resume.textContent).toBe(barEn['prompt.resumeTask']);
    resume.click();
    await settle();
    const text = screenRunTaskPrompt('demo', 'F1-03', 'en');
    expect(text.endsWith(languagePrompt({ plan: 'demo', id: 'F1-03' }, 'en'))).toBe(true);
    expect(sendMessage).toHaveBeenLastCalledWith({ role: 'user', content: [{ type: 'text', text }] });
    expect(root.querySelector('.ag-prompt-notice')?.textContent).toBe(barEn['prompt.placed'].replace('{0}', text));
    view.dispose();
  });

  it('a waiting task the plan no longer has gets no Resume button', () => {
    const { root, view } = mount(true);
    view.setData(
      makeSummaryData({
        waitingTasks: [{ taskId: 'F9-09', title: 'Gone', file: null, action: 'decide', resourceUri: null }],
      }),
    );
    view.setTab('owner');
    expect(root.textContent).toContain('F9-09');
    expect(root.querySelector('[data-ag-action="prompt-resume-waiting"]')).toBeNull();
    view.dispose();
  });
});
