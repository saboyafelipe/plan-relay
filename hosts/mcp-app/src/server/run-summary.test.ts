import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import { buildRunSummaryPayload, formatRunSummaryText } from './run-summary.ts';
import { runSummaryBrief, SCREEN_DATA_META_KEY, screenResult } from './screen-result.ts';
import { WORKFLOW_JOURNAL } from './testing/workflow-journal.ts';

const noGit = async (): Promise<never> => {
  throw new Error('not a git repo');
};

describe('buildRunSummaryPayload', () => {
  let tempRoot: string;
  let workspaceDir: string;
  let planDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-run-summary-'));
    workspaceDir = join(tempRoot, 'ws');
    planDir = join(workspaceDir, 'agent_plans', 'demo-run');
    await mkdir(join(planDir, 'phase-1-core'), { recursive: true });
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(join(planDir, 'plan.json'), JSON.stringify({ contract: 1, name: 'demo-run', language: 'en', profile: 'full' }), 'utf8');
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('aggregates before/after progress, telemetry across journals, autopilot decisions, and active waiting tasks', async () => {
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-01-base.md'),
      [
        'Status: done',
        'Type: code',
        'Tier: junior',
        'Started: 2026-12-03T02:00Z',
        'Finished: 2026-12-03T02:05Z',
        '',
        '# F1-01 - Base setup',
        '',
        '## Done when',
        '- [x] Done',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-02-retry.md'),
      [
        'Status: done',
        'Type: code',
        'Tier: mid',
        'Started: 2026-12-03T03:00Z',
        'Finished: 2026-12-03T03:15Z',
        '',
        '# F1-02 - Retried task',
        '',
        '## Done when',
        '- [x] Done',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-03-conflict.md'),
      [
        'Status: in-progress',
        'Type: code',
        'Tier: senior',
        'Started: 2026-12-03T03:15Z',
        '',
        '# F1-03 - Conflict task',
        '',
        '## Done when',
        '- [ ] Resolved',
        '',
        '## Log',
        '### 2026-12-03 — session 1',
        '- Next step: Waiting on owner: resolve conflict and integrate branch:wf-f1-03',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-04-decision.md'),
      [
        'Status: ready',
        'Type: decision',
        'Tier: senior',
        '',
        '# F1-04 - Choose storage',
        '',
        '## Options',
        '- **A (Recommended):** SQLite',
        '- **B:** JSON file',
      ].join('\n'),
      'utf8',
    );

    // Older run journal contributes to multi-run telemetry.
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-02.md'),
      [
        '# Autopilot — demo-run — 2026-12-02',
        '',
        '## Preflight',
        '- Parallelism: 2 · Workspace: inherit · Decisions: prepare',
        '',
        '## Tasks',
        '### 10:00 F1-01 - COMPLETED',
        '- Tier: junior (flash_lite)',
        '- Duration: 5 min',
        '- Feito: Initialized base.',
        '',
        '## Closing',
        '- Progress: 0 of 4 (0 %) → 1 of 4 (25 %)',
      ].join('\n'),
      'utf8',
    );

    // Latest journal has an earlier BLOCKED entry for F1-02 that later succeeded, plus unresolved F1-03.
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-03.md'),
      [
        '# Autopilot — demo-run — 2026-12-03',
        '',
        '## Preflight',
        '- Parallelism: 2 · Workspace: share · Decisions: prepare',
        '- Conductor: [conductor](conversation://conv-cond-1)',
        '- Starting progress: 1 of 4 (25 %)',
        '',
        '## Tasks',
        '### 03:05 F1-02 - INTERRUPTED',
        '- Conversation: [worker F1-02](conversation://conv-w1)',
        '- Tier: mid (flash)',
        '- Duration: 3 min',
        '- Waiting on owner: —',
        '- Escalation: —',
        '',
        '### 03:15 F1-02 - COMPLETED',
        '- Conversation: [worker F1-02](conversation://conv-w2)',
        '- Tier: mid → pro',
        '- Duration: 12 min',
        '- Decisions [autopilot]: [autopilot] Keep flat index — faster startup; [autopilot] Use strict lock [approved]',
        '- Commits: 1234abc',
        '- Escalation: escalated from mid to pro: previous interruption',
        '',
        '### 03:30 F1-03 - BLOCKED',
        '- Conversation: [worker F1-03](conversation://conv-w3)',
        '- Tier: senior (pro)',
        '- Duration: 8 min',
        '- Waiting on owner: resolve conflict and integrate branch:wf-f1-03',
        '- Surprises: merge conflict in src/server.ts (pending: wf-f1-03)',
        '',
        '## Closing',
        '- Progress: 1 of 4 (25 %) → 2 of 4 (50 %)',
        '**Commits waiting push**',
        '- 1234abc (F1-02)',
      ].join('\n'),
      'utf8',
    );

    const result = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      locale: 'en',
      strings: stringsFor('en'),
      gitExec: async (args) => {
        const cmd = args.join(' ');
        if (cmd === 'rev-parse --is-inside-work-tree') return { stdout: 'true\n', stderr: '' };
        if (cmd === 'rev-parse --abbrev-ref HEAD') return { stdout: 'main\n', stderr: '' };
        if (cmd === 'status --porcelain=v1') return { stdout: 'UU src/server.ts\n', stderr: '' };
        if (cmd === 'rev-parse --abbrev-ref --symbolic-full-name @{u}') return { stdout: 'origin/main\n', stderr: '' };
        if (cmd === 'rev-list --count @{u}..HEAD') return { stdout: '1\n', stderr: '' };
        if (cmd.startsWith('rev-list --oneline')) return { stdout: '1234abc Finish F1-02\n', stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });

    expect('error' in result).toBe(false);
    if ('error' in result) return;

    expect(result.kind).toBe('run-summary');
    expect(result.planName).toBe('demo-run');
    expect(result.hasJournal).toBe(true);
    expect(result.journalFile).toBe('notes/run-2026-12-03.md');
    expect(result.workspaceMode).toBe('share');
    expect(result.progressBefore).toEqual({ done: 1, total: 4, pct: 25 });
    expect(result.progressAfter).toEqual({ done: 2, total: 4, pct: 50 });
    expect(result.deltaDone).toBe(1);

    // Telemetry covers both run-2026-12-02 (1 exec) and run-2026-12-03 (3 execs).
    expect(result.telemetry.totalRuns).toBe(2);
    expect(result.telemetry.totalExecutions).toBe(4);
    expect(result.telemetry.escalationCount).toBe(1);
    expect(result.telemetry.escalationRatePct).toBe(25);
    expect(result.telemetry.models.map((m) => [m.model, m.count])).toEqual([
      ['flash_lite', 1],
      ['flash', 1],
      ['pro', 2],
      ['other', 0],
    ]);
    expect(result.telemetry.averageTaskMinutes).toBe(7);

    // [autopilot] decisions & counts
    expect(result.decisionCounts).toEqual({ total: 2, pending: 1, approved: 1, needsReview: 0 });
    expect(result.autopilotDecisions.map((d) => d.id)).toEqual(['F1-02#1', 'F1-02#2']);

    // Waiting tasks exclude resolved F1-02 and include active F1-03.
    expect(result.waitingTasks).toEqual([
      {
        taskId: 'F1-03',
        title: 'Conflict task',
        file: 'phase-1-core/F1-03-conflict.md',
        action: 'resolve conflict and integrate branch:wf-f1-03',
        resourceUri: 'plan-relay://plan/demo-run/task/F1-03',
      },
    ]);

    // Owner inbox includes F1-04 decision task.
    expect(result.ownerInbox.items.map((i) => i.id)).toEqual(['F1-04']);
    expect(result.shareConflicts).toHaveLength(1);
    expect(result.unpushedCommits.aheadCount).toBe(1);
    expect(result.unpushedCommits.unmergedFiles).toEqual(['src/server.ts']);

    const summaryText = formatRunSummaryText(result);
    expect(summaryText).toContain('demo-run');
    expect(summaryText).toContain('1/4 (25%) -> 2/4 (50%)');
    expect(summaryText).toContain('escalation 25%');

    // The model reads a brief: before and after, and the owner's pending items by ID.
    const brief = runSummaryBrief(result);
    expect(brief).toEqual({
      kind: 'run-summary-brief',
      planName: 'demo-run',
      planRelativePath: 'agent_plans/demo-run',
      journal: { file: 'notes/run-2026-12-03.md', open: result.journalOpen, workspaceMode: 'share' },
      progressBefore: { done: 1, total: 4, pct: 25 },
      progressAfter: { done: 2, total: 4, pct: 50 },
      deltaDone: 1,
      decisionCounts: { total: 2, pending: 1, approved: 1, needsReview: 0 },
      pendingDecisions: ['F1-02#1'],
      waitingTasks: ['F1-03'],
      ownerInbox: ['F1-04'],
      shareConflicts: ['F1-03'],
      unpushedCommits: {
        branch: 'main',
        hasUpstream: result.unpushedCommits.hasUpstream,
        upstream: result.unpushedCommits.upstream,
        ahead: 1,
        journalCommits: result.unpushedCommits.journalCommits.length,
      },
      surprises: result.surprises.length,
      telemetry: { runs: 2, executions: 4, escalation: '25%' },
    });
  });

  it('says a branch without upstream was never pushed instead of reporting zero ahead commits', async () => {
    const result = await buildRunSummaryPayload({ planDir, workspaceDir, gitExec: noGit });
    if ('error' in result) throw new Error('show_run_summary payload failed');
    const journalCommits = [
      { hash: 'aaa1111', repo: null, message: 'one', raw: 'aaa1111 one' },
      { hash: 'bbb2222', repo: null, message: 'two', raw: 'bbb2222 two' },
    ];
    const base = { gitAvailable: true, isGitRepo: true, gitBranch: 'plan/demo', aheadCount: 0, aheadCommits: [] };
    const never = {
      ...result,
      unpushedCommits: { ...result.unpushedCommits, ...base, hasUpstream: false, upstream: null, branch: 'plan/demo', journalCommits },
    };
    const text = formatRunSummaryText(never);
    expect(text).toContain('branch plan/demo has no upstream (never pushed), 2 commit(s) listed in the journal');
    expect(text).not.toContain('0 ahead commit(s)');
    expect(runSummaryBrief(never).unpushedCommits).toEqual({
      branch: 'plan/demo',
      hasUpstream: false,
      upstream: null,
      ahead: 0,
      journalCommits: 2,
    });

    const synced = {
      ...never,
      unpushedCommits: { ...never.unpushedCommits, hasUpstream: true, upstream: 'origin/plan/demo' },
    };
    expect(formatRunSummaryText(synced)).toContain('0 ahead commit(s) of origin/plan/demo');
    expect(runSummaryBrief(synced).unpushedCommits.hasUpstream).toBe(true);

    const noRepo = { ...never, unpushedCommits: { ...never.unpushedCommits, isGitRepo: false } };
    expect(formatRunSummaryText(noRepo)).toContain('git state unknown');
  });

  it('keeps the run summary brief small however many decisions the run recorded', async () => {
    const result = await buildRunSummaryPayload({ planDir, workspaceDir, gitExec: noGit });
    if ('error' in result) throw new Error('show_run_summary payload failed');
    const decision = result.autopilotDecisions[0] ?? {
      id: 'F1-01#1',
      taskId: 'F1-01',
      text: '',
      rationale: null,
      reviewStatus: 'pending' as const,
      reviewNote: null,
      timestamp: null,
      line: 1,
    };
    const many = Array.from({ length: 400 }, (_, i) => ({
      ...decision,
      id: `F9-${i}#1`,
      text: 'A long decision text that the screen draws in full and the model never needs to read. '.repeat(4),
    }));
    const big = { ...result, autopilotDecisions: many, surprises: many.map((d) => d.text) };
    const out = screenResult(formatRunSummaryText(big), runSummaryBrief(big), big);
    const { _meta: meta, ...modelPart } = out;
    expect(Buffer.byteLength(JSON.stringify(modelPart), 'utf8')).toBeLessThan(10_000);
    expect(meta[SCREEN_DATA_META_KEY]).toBe(big);
  });

  it('lists a task once among the owner pending items, with the journal action and no repeated ID', async () => {
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-04-decision.md'),
      [
        'Status: ready',
        'Type: decision',
        'Tier: senior',
        '',
        '# F1-04 - Choose storage',
        '',
        '## Options',
        '- **A (Recommended):** SQLite',
        '- **B:** JSON file',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-03.md'),
      [
        '# Autopilot — demo-run — 2026-12-03',
        '',
        '## Tasks',
        '### 03:05 F1-04 - WAITING-ON-OWNER',
        '- Waiting on owner: F1-04 — pick the storage',
        '',
        '## Closing',
        '- Progress: 0 of 1 (0 %) → 0 of 1 (0 %)',
        '**Waiting on owner**',
        '- F1-04 — pick the storage',
      ].join('\n'),
      'utf8',
    );
    const result = await buildRunSummaryPayload({ planDir, workspaceDir, locale: 'en', strings: stringsFor('en'), gitExec: noGit });
    if ('error' in result) throw new Error('show_run_summary payload failed');
    expect(result.waitingTasks.map((w) => [w.taskId, w.action])).toEqual([['F1-04', 'pick the storage']]);
    expect(result.ownerInbox.items).toEqual([]);
    expect(result.ownerInbox.total).toBe(0);
  });

  it('handles plans without any run journals cleanly', async () => {
    await rm(join(planDir, 'notes'), { recursive: true, force: true });
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-01-base.md'),
      ['Status: ready', 'Type: code', '', '# F1-01 - Base', '', '## Done when', '- [ ] Check'].join('\n'),
      'utf8',
    );

    const result = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      locale: 'pt-BR',
      strings: stringsFor('pt-BR'),
      gitExec: async () => {
        throw new Error('not a git repo');
      },
    });

    expect('error' in result).toBe(false);
    if ('error' in result) return;

    expect(result.hasJournal).toBe(false);
    expect(result.journalFile).toBeNull();
    expect(result.progressBefore).toBeNull();
    expect(result.progressAfter).toEqual({ done: 0, total: 1, pct: 0 });
    expect(result.telemetry.totalRuns).toBe(0);
    expect(result.autopilotDecisions).toEqual([]);
    expect(result.waitingTasks).toEqual([]);
  });

  it('summarizes a real Workflow-mode journal: parallel tasks, the escalation and the share conflict', async () => {
    const titles = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
    for (const [i, name] of titles.entries()) {
      await writeFile(
        join(planDir, 'phase-1-core', `F1-0${i + 1}-${name}.md`),
        ['Status: done', 'Type: code', 'Tier: junior', '', `# F1-0${i + 1} - Add ${name}`, '', '## Done when', '- [x] Done'].join('\n'),
        'utf8',
      );
    }
    await writeFile(join(planDir, 'notes', 'run-2026-12-04.md'), WORKFLOW_JOURNAL, 'utf8');

    const result = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      locale: 'en',
      strings: stringsFor('en'),
      gitExec: async () => ({ stdout: 'false\n', stderr: '' }),
    });

    expect('error' in result).toBe(false);
    if ('error' in result) return;

    expect(result.journalFile).toBe('notes/run-2026-12-04.md');
    expect(result.journalOpen).toBe(false);
    expect(result.workspaceMode).toBe('share');
    expect(result.progressBefore).toEqual({ done: 0, total: 5, pct: 0 });
    expect(result.progressAfter).toEqual({ done: 5, total: 5, pct: 100 });
    expect(result.deltaDone).toBe(5);
    expect(result.telemetry.totalExecutions).toBe(6);
    expect(result.telemetry.escalationCount).toBe(1);
    expect(result.telemetry.byModel).toEqual({ haiku: 5, opus: 1 });
    // The model rows name the Claude models the journal used: no zero-only row, nothing in other.
    expect(result.telemetry.models.map((m) => [m.model, m.count])).toEqual([
      ['haiku', 5],
      ['opus', 1],
      ['other', 0],
    ]);
    expect(formatRunSummaryText(result)).toContain('models [haiku=5, opus=1, other=0]');
    expect(result.decisionCounts.total).toBeGreaterThan(0);
    expect(result.shareConflicts.map((c) => [c.taskId, c.branch])).toEqual([['F1-05', 'wf/exemplo/F1-05']]);
    expect(result.surprises.length).toBeGreaterThan(0);
  });
});
