import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import {
  annotateAutopilotDecisionInText,
  applyAutopilotDecisionReview,
  inspectGitPendingState,
  readRunReview,
  type GitExec,
} from './run-review.ts';

const execFileAsync = promisify(execFile);

const SAMPLE_JOURNAL = [
  '# Piloto — demo-plan — 2026-12-03',
  '',
  '## Preflight',
  '- Paralelo: 2 · Workspace: share · Decisões: decide',
  '- Progresso no início: 1 de 4 (25 %)',
  '',
  '## Tasks',
  '### 09:10 F1-01 - COMPLETED',
  '- Nível: mid (flash)',
  '- Feito: Parser implementado',
  '- Decisões [autopilot]: [autopilot] Keep pure signature — avoids Node deps; [autopilot] Use flat DTO — simpler IPC',
  '- Commits: plan-relay a1b2c3d — Add parser',
  '',
  '### 09:30 F1-02 - BLOCKED',
  '- Nível: senior (pro)',
  '- Espera do dono: integrar branch:wf-f1-02',
  '- Commits: 99aabb1',
  '- Imprevistos: conflito em hosts/example/src/server.ts, hosts/example/src/webview/main.ts (pending: wf-f1-02)',
  '',
  '## Closing',
  '- Progresso: 1 de 4 (25 %) → 2 de 4 (50 %)',
  '**Conflitos em share**',
  '- —',
  '**Commits por fazer push**',
  '- branch main: a1b2c3d',
  '',
].join('\n');

async function createPlanWithJournal(root: string, journalContent?: string, journalName = 'run-2026-12-03.md'): Promise<string> {
  const planDir = join(root, 'agent_plans', 'demo-plan');
  await mkdir(join(planDir, 'phase-1-core'), { recursive: true });
  await writeFile(
    join(planDir, 'plan.json'),
    JSON.stringify({ contract: 1, name: 'demo-plan', source: null, language: 'pt-BR', created: '2026-12-03T09:00Z' }),
    'utf8',
  );
  await writeFile(
    join(planDir, 'phase-1-core', 'F1-01-init.md'),
    ['Status: done', 'Type: code', '', '# F1-01 - Init', '', '## Done when', '- [x] Done', ''].join('\n'),
    'utf8',
  );
  if (journalContent !== undefined) {
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(join(planDir, 'notes', journalName), journalContent, 'utf8');
  }
  return planDir;
}

describe('annotateAutopilotDecisionInText', () => {
  it('appends a review comment and updates it cleanly on subsequent reviews', () => {
    const first = annotateAutopilotDecisionInText(SAMPLE_JOURNAL, 'F1-01#1', 'approved', undefined, 'notes/run-2026-12-03.md');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.text).toContain('<!-- pr-review: F1-01#1 approved -->');
    expect(first.decision.reviewStatus).toBe('approved');

    const second = annotateAutopilotDecisionInText(
      first.text,
      'F1-01#1',
      'needs-review',
      'check --> edge case\nnow',
      'notes/run-2026-12-03.md',
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.text).not.toContain('<!-- pr-review: F1-01#1 approved -->');
    expect(second.text).toContain('<!-- pr-review: F1-01#1 needs-review check edge case now -->');
    expect(second.decision.reviewStatus).toBe('needs-review');
    expect(second.decision.reviewNote).toBe('check edge case now');
  });

  it('leaves no comment delimiter of any form in the note it writes', () => {
    const res = annotateAutopilotDecisionInText(SAMPLE_JOURNAL, 'F1-01#1', 'needs-review', 'a --!> b <!-- c --> d -- > e');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.text).toContain('<!-- pr-review: F1-01#1 needs-review a --! b !-- c d -- e -->');
    expect(res.decision.reviewNote).toBe('a --! b !-- c d -- e');
  });

  it('updates an existing ## Review line in place and preserves CRLF line endings', () => {
    const withReviewSection = [
      '# Autopilot — demo — 2026-12-05',
      '',
      '## Tasks',
      '### 10:00 F1-01 - COMPLETED',
      '- Decisions [autopilot]: Use pure parser — avoids Node deps',
      '',
      '## Review',
      '- F1-01#1: needs-review — initial flag',
      '',
    ].join('\r\n');

    const res = annotateAutopilotDecisionInText(withReviewSection, 'F1-01#1', 'approved', 'verified in tests');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.text).toContain('\r\n');
    expect(res.text).toContain('- F1-01#1: approved — verified in tests');
    expect(res.text).not.toContain('initial flag');
    expect(res.decision.reviewStatus).toBe('approved');
    expect(res.decision.reviewNote).toBe('verified in tests');
  });

  it('rejects unknown decision IDs', () => {
    const res = annotateAutopilotDecisionInText(SAMPLE_JOURNAL, 'F9-99#1', 'approved');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe('decision_not_found');
  });
});

describe('inspectGitPendingState', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'pr-run-review-git-'));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('detects commits ahead of upstream and dirty/unmerged files in a real git repo', async () => {
    const bareDir = join(tempRoot, 'origin.git');
    const workDir = join(tempRoot, 'repo');
    await mkdir(bareDir, { recursive: true });
    await mkdir(workDir, { recursive: true });

    await execFileAsync('git', ['init', '--bare', bareDir]);
    await execFileAsync('git', ['init', '-b', 'main', workDir]);
    await execFileAsync('git', ['-C', workDir, 'config', 'user.email', 'test@example.com']);
    await execFileAsync('git', ['-C', workDir, 'config', 'user.name', 'Test User']);
    await execFileAsync('git', ['-C', workDir, 'remote', 'add', 'origin', bareDir]);

    await writeFile(join(workDir, 'README.md'), 'init\n', 'utf8');
    await execFileAsync('git', ['-C', workDir, 'add', 'README.md']);
    await execFileAsync('git', ['-C', workDir, 'commit', '-m', 'Initial commit']);
    await execFileAsync('git', ['-C', workDir, 'push', '-u', 'origin', 'main']);

    // Create two local commits ahead of origin/main and one untracked file.
    await writeFile(join(workDir, 'a.txt'), 'a\n', 'utf8');
    await execFileAsync('git', ['-C', workDir, 'add', 'a.txt']);
    await execFileAsync('git', ['-C', workDir, 'commit', '-m', 'First local commit']);

    await writeFile(join(workDir, 'b.txt'), 'b\n', 'utf8');
    await execFileAsync('git', ['-C', workDir, 'add', 'b.txt']);
    await execFileAsync('git', ['-C', workDir, 'commit', '-m', 'Second local commit']);

    await writeFile(join(workDir, 'dirty.txt'), 'dirty\n', 'utf8');

    const gitInfo = await inspectGitPendingState(workDir);
    expect(gitInfo.gitAvailable).toBe(true);
    expect(gitInfo.isGitRepo).toBe(true);
    expect(gitInfo.gitBranch).toBe('main');
    expect(gitInfo.hasUpstream).toBe(true);
    expect(gitInfo.upstream).toBe('origin/main');
    expect(gitInfo.aheadCount).toBe(2);
    expect(gitInfo.aheadCommits.map((c) => c.message)).toEqual(['Second local commit', 'First local commit']);
    expect(gitInfo.aheadCommits.every((c) => /^[0-9a-f]{7,40}$/i.test(c.hash))).toBe(true);
    expect(gitInfo.dirtyCount).toBe(1);
    expect(gitInfo.unmergedFiles).toEqual([]);
  });

  it('degrades gracefully for non-git directories and missing git binaries', async () => {
    const nonGit = await inspectGitPendingState(tempRoot);
    expect(nonGit.isGitRepo).toBe(false);
    expect(nonGit.aheadCount).toBe(0);
    expect(nonGit.aheadCommits).toEqual([]);

    const missingGitExec: GitExec = async () => {
      const err = new Error('spawn git ENOENT') as NodeJS.ErrnoException;
      err.code = 'ENOENT';
      throw err;
    };
    const missing = await inspectGitPendingState(tempRoot, { gitExec: missingGitExec });
    expect(missing.gitAvailable).toBe(false);
    expect(missing.isGitRepo).toBe(false);
    expect(missing.aheadCount).toBe(0);
  });

  it('parses unmerged conflict paths from git status output via injectable probe', async () => {
    const fakeGit: GitExec = async (args) => {
      const joined = args.join(' ');
      if (joined === 'rev-parse --is-inside-work-tree') return { stdout: 'true\n', stderr: '' };
      if (joined === 'rev-parse --abbrev-ref HEAD') return { stdout: 'main\n', stderr: '' };
      if (joined === 'status --porcelain=v1') {
        return { stdout: 'UU hosts/example/src/server.ts\nAA docs/new.md\n M README.md\n', stderr: '' };
      }
      if (joined === 'rev-parse --abbrev-ref --symbolic-full-name @{u}') return { stdout: 'origin/main\n', stderr: '' };
      if (joined === 'rev-list --count @{u}..HEAD') return { stdout: '1\n', stderr: '' };
      if (joined.startsWith('rev-list --oneline')) return { stdout: 'abc1234 Local fix\n', stderr: '' };
      return { stdout: '', stderr: '' };
    };

    const res = await inspectGitPendingState(tempRoot, { gitExec: fakeGit });
    expect(res.isGitRepo).toBe(true);
    expect(res.unmergedFiles).toEqual(['hosts/example/src/server.ts', 'docs/new.md']);
    expect(res.dirtyCount).toBe(3);
    expect(res.aheadCount).toBe(1);
    expect(res.aheadCommits).toEqual([{ hash: 'abc1234', message: 'Local fix' }]);
  });
});

describe('readRunReview and applyAutopilotDecisionReview', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'pr-run-review-'));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('handles plans without any run journal gracefully', async () => {
    const planDir = await createPlanWithJournal(tempRoot);
    const data = await readRunReview({
      planDir,
      workspaceDir: tempRoot,
      strings: stringsFor('en'),
      gitExec: async () => {
        throw new Error('not a git repo');
      },
    });

    expect(data.hasJournal).toBe(false);
    expect(data.journalFile).toBeNull();
    expect(data.review).toBeNull();
    expect(data.autopilotDecisions).toEqual([]);
    expect(data.shareConflicts).toEqual([]);
    expect(data.unpushedCommits.journalCommits).toEqual([]);
    expect(data.unpushedCommits.isGitRepo).toBe(false);
  });

  it('reads decisions, share conflicts, pending push commits and persists review decisions atomically', async () => {
    const planDir = await createPlanWithJournal(tempRoot, SAMPLE_JOURNAL);
    const fakeGit: GitExec = async (args) => {
      const joined = args.join(' ');
      if (joined === 'rev-parse --is-inside-work-tree') return { stdout: 'true\n', stderr: '' };
      if (joined === 'rev-parse --abbrev-ref HEAD') return { stdout: 'main\n', stderr: '' };
      if (joined === 'status --porcelain=v1') return { stdout: '', stderr: '' };
      if (joined === 'rev-parse --abbrev-ref --symbolic-full-name @{u}') return { stdout: 'origin/main\n', stderr: '' };
      if (joined === 'rev-list --count @{u}..HEAD') return { stdout: '1\n', stderr: '' };
      if (joined.startsWith('rev-list --oneline')) return { stdout: 'a1b2c3d Add parser\n', stderr: '' };
      return { stdout: '', stderr: '' };
    };

    const initial = await readRunReview({
      planDir,
      workspaceDir: tempRoot,
      strings: stringsFor('pt-BR'),
      gitExec: fakeGit,
    });
    expect(initial.hasJournal).toBe(true);
    expect(initial.journalFile).toBe('notes/run-2026-12-03.md');
    expect(initial.autopilotDecisions).toHaveLength(2);
    expect(initial.autopilotDecisions[0]?.reviewStatus).toBe('pending');
    expect(initial.shareConflicts).toHaveLength(1);
    expect(initial.shareConflicts[0]).toMatchObject({
      taskId: 'F1-02',
      branch: 'wf-f1-02',
      commits: ['99aabb1'],
      files: ['hosts/example/src/server.ts', 'hosts/example/src/webview/main.ts'],
    });
    expect(initial.unpushedCommits.aheadCount).toBe(1);
    expect(initial.unpushedCommits.journalCommits.map((c) => c.hash)).toEqual(['a1b2c3d']);

    const approved = await applyAutopilotDecisionReview({
      planDir,
      decisionId: 'F1-01#1',
      status: 'approved',
      workspaceDir: tempRoot,
      strings: stringsFor('pt-BR'),
      gitExec: fakeGit,
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.updatedDecision.reviewStatus).toBe('approved');
    expect(approved.data.autopilotDecisions[0]?.reviewStatus).toBe('approved');
    expect(approved.data.review?.approvedDecisionsCount).toBe(1);
    expect(approved.data.review?.pendingDecisionsCount).toBe(1);

    const diskContent = await readFile(join(planDir, 'notes', 'run-2026-12-03.md'), 'utf8');
    expect(diskContent).toContain('<!-- pr-review: F1-01#1 approved -->');
    expect(await readdir(join(planDir, 'notes'))).toEqual(['run-2026-12-03.md']);

    // Path traversal attempt on journalFile is refused.
    const traversal = await applyAutopilotDecisionReview({
      planDir,
      decisionId: 'F1-01#1',
      status: 'needs-review',
      journalFile: '../PLAN.md',
      workspaceDir: tempRoot,
      strings: stringsFor('pt-BR'),
      gitExec: fakeGit,
    });
    expect(traversal.ok).toBe(false);
    if (traversal.ok) return;
    expect(traversal.code).toBe('invalid_journal');
  });
});
