// Server-side autopilot journal review reader, safe git pending-push detector, and deterministic
// review-marker writer (`approved`, `needs-review`, `pending`) for `notes/run-*.md`.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { Strings } from '../../../../core/i18n/src/index.ts';
import {
  runJournalReviewView,
  type AutopilotDecisionView,
  type JournalCommitView,
  type RunJournalReviewView,
  type ShareConflictView,
} from '../../../../core/panel/src/index.ts';
import { parseRunJournal, parseRunLogFilename, type DecisionReviewStatus, type WorkspaceMode } from '../../../../core/reader/src/index.ts';
import { readPlanJournals } from '../../../../core/reader/src/node.ts';
import { isInside } from './resources.ts';

const DEFAULT_GIT_TIMEOUT_MS = 1500;
const MAX_GIT_BUFFER_BYTES = 64 * 1024;
const MAX_AHEAD_COMMITS = 50;
const UNMERGED_STATUS_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

export interface GitAheadCommit {
  hash: string;
  message: string;
}

export interface GitPendingState {
  gitAvailable: boolean;
  isGitRepo: boolean;
  hasUpstream: boolean;
  upstream: string | null;
  gitBranch: string | null;
  aheadCount: number;
  aheadCommits: GitAheadCommit[];
  unmergedFiles: string[];
  dirtyCount: number;
}

export interface UnpushedCommitsInfo extends GitPendingState {
  branch: string | null;
  journalCommits: JournalCommitView[];
  journalRawLines: string[];
}

export interface RunReviewData {
  [key: string]: unknown;
  plan: string;
  planName: string;
  hasJournal: boolean;
  journalFile: string | null;
  journalOpen: boolean;
  journalDate: string | null;
  handoff: string | null;
  workspaceMode: WorkspaceMode;
  review: RunJournalReviewView | null;
  autopilotDecisions: AutopilotDecisionView[];
  shareConflicts: ShareConflictView[];
  unpushedCommits: UnpushedCommitsInfo;
}

export type GitExec = (args: readonly string[], cwd: string, timeoutMs: number) => Promise<{ stdout: string; stderr: string }>;

export interface ReadRunReviewOptions {
  planDir: string;
  workspaceDir: string;
  strings: Strings;
  gitExec?: GitExec | undefined;
  gitTimeoutMs?: number | undefined;
}

export interface ApplyReviewOptions extends ReadRunReviewOptions {
  decisionId: string;
  status: DecisionReviewStatus;
  note?: string | undefined;
  journalFile?: string | undefined;
}

export type AnnotateDecisionResult =
  { ok: true; text: string; decision: AutopilotDecisionView } | { ok: false; code: 'decision_not_found'; error: string };

export type ApplyReviewResult =
  | { ok: true; updatedDecision: AutopilotDecisionView; data: RunReviewData }
  | { ok: false; code: 'no_journal' | 'invalid_journal' | 'decision_not_found' | 'io_error'; error: string };

function defaultGitExec(args: readonly string[], cwd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      'git',
      [...args],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: MAX_GIT_BUFFER_BYTES,
        encoding: 'utf8',
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          rejectPromise(err instanceof Error ? err : new Error('git command failed'));
          return;
        }
        resolvePromise({ stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
  });
}

function emptyGitState(gitAvailable = true): GitPendingState {
  return {
    gitAvailable,
    isGitRepo: false,
    hasUpstream: false,
    upstream: null,
    gitBranch: null,
    aheadCount: 0,
    aheadCommits: [],
    unmergedFiles: [],
    dirtyCount: 0,
  };
}

function parseGitStatusPorcelain(stdout: string): { unmergedFiles: string[]; dirtyCount: number } {
  const unmergedFiles: string[] = [];
  let dirtyCount = 0;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.length < 4) continue;
    dirtyCount++;
    const xy = line.slice(0, 2);
    if (!UNMERGED_STATUS_CODES.has(xy)) continue;
    let filePath = line.slice(3).trim();
    const renameArrow = filePath.indexOf(' -> ');
    if (renameArrow >= 0) filePath = filePath.slice(renameArrow + 4).trim();
    if (filePath.startsWith('"') && filePath.endsWith('"') && filePath.length >= 2) {
      filePath = filePath.slice(1, -1);
    }
    if (filePath) unmergedFiles.push(filePath);
  }
  return { unmergedFiles, dirtyCount };
}

function parseOnelineCommits(stdout: string): GitAheadCommit[] {
  const commits: GitAheadCommit[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const space = trimmed.indexOf(' ');
    if (space < 0) {
      commits.push({ hash: trimmed, message: '' });
    } else {
      commits.push({ hash: trimmed.slice(0, space), message: trimmed.slice(space + 1).trim() });
    }
  }
  return commits;
}

/**
 * Safely inspects git branch, upstream ahead commits (`git rev-list`), and unmerged/dirty
 * working-tree status (`git status`) without throwing on non-git folders or missing binaries.
 */
export async function inspectGitPendingState(
  workspaceDir: string,
  options: { gitExec?: GitExec | undefined; timeoutMs?: number | undefined } = {},
): Promise<GitPendingState> {
  const gitExec = options.gitExec ?? defaultGitExec;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;

  try {
    const inside = await gitExec(['rev-parse', '--is-inside-work-tree'], workspaceDir, timeoutMs);
    if (inside.stdout.trim() !== 'true') {
      return emptyGitState(true);
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    return emptyGitState(code !== 'ENOENT');
  }

  let gitBranch: string | null = null;
  try {
    const branchRes = await gitExec(['rev-parse', '--abbrev-ref', 'HEAD'], workspaceDir, timeoutMs);
    const trimmed = branchRes.stdout.trim();
    gitBranch = trimmed.length > 0 ? trimmed : null;
  } catch {
    gitBranch = null;
  }

  let unmergedFiles: string[] = [];
  let dirtyCount = 0;
  try {
    const statusRes = await gitExec(['status', '--porcelain=v1'], workspaceDir, timeoutMs);
    const parsedStatus = parseGitStatusPorcelain(statusRes.stdout);
    unmergedFiles = parsedStatus.unmergedFiles;
    dirtyCount = parsedStatus.dirtyCount;
  } catch {
    // Ignore transient status failures and keep zeroed working-tree summary.
  }

  let upstream: string | null = null;
  let hasUpstream = false;
  try {
    const upRes = await gitExec(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], workspaceDir, timeoutMs);
    const trimmed = upRes.stdout.trim();
    if (trimmed.length > 0) {
      upstream = trimmed;
      hasUpstream = true;
    }
  } catch {
    hasUpstream = false;
    upstream = null;
  }

  if (!hasUpstream) {
    return {
      gitAvailable: true,
      isGitRepo: true,
      hasUpstream: false,
      upstream: null,
      gitBranch,
      aheadCount: 0,
      aheadCommits: [],
      unmergedFiles,
      dirtyCount,
    };
  }

  let aheadCount = 0;
  let aheadCommits: GitAheadCommit[] = [];
  try {
    const [countRes, listRes] = await Promise.all([
      gitExec(['rev-list', '--count', '@{u}..HEAD'], workspaceDir, timeoutMs),
      gitExec(['rev-list', '--oneline', `--max-count=${MAX_AHEAD_COMMITS}`, '@{u}..HEAD'], workspaceDir, timeoutMs),
    ]);
    aheadCommits = parseOnelineCommits(listRes.stdout);
    const parsedCount = Number.parseInt(countRes.stdout.trim(), 10);
    aheadCount = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : aheadCommits.length;
  } catch {
    aheadCount = 0;
    aheadCommits = [];
  }

  return {
    gitAvailable: true,
    isGitRepo: true,
    hasUpstream: true,
    upstream,
    gitBranch,
    aheadCount,
    aheadCommits,
    unmergedFiles,
    dirtyCount,
  };
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeReviewNote(note: string | undefined): string | null {
  if (!note) return null;
  // The comment end is cut as plain text, and every `<` and `>` goes too: no variant of it (`--!>`) survives.
  const cleaned = note
    .split('-->')
    .join(' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Deterministically updates or appends a review annotation for `decisionId` in a `notes/run-*.md`
 * text, keeping any `## Review` / «## Revisão» line and `<!-- pr-review: ... -->` comment in sync.
 */
export function annotateAutopilotDecisionInText(
  journalText: string,
  decisionId: string,
  status: DecisionReviewStatus,
  note?: string,
  journalFile = '',
): AnnotateDecisionResult {
  const trimmedId = decisionId.trim();
  const parsed = parseRunJournal(journalText, journalFile);
  if (!parsed.decisions.some((d) => d.id === trimmedId)) {
    return { ok: false, code: 'decision_not_found', error: `Decision not found: ${trimmedId}` };
  }

  const eol = journalText.includes('\r\n') ? '\r\n' : '\n';
  const cleanNote = sanitizeReviewNote(note);
  const commentText = cleanNote ? `<!-- pr-review: ${trimmedId} ${status} ${cleanNote} -->` : `<!-- pr-review: ${trimmedId} ${status} -->`;
  const reviewLineText = cleanNote ? `- ${trimmedId}: ${status} — ${cleanNote}` : `- ${trimmedId}: ${status}`;

  const commentRe = new RegExp(
    `<!--\\s*pr-review:\\s*${escapeRegExp(trimmedId)}\\s+(?:approved|needs-review|pending)(?:\\s+[^>]*?)?\\s*-->`,
    'gi',
  );
  const reviewLineRe = new RegExp(
    `^[-*][ \\t]+${escapeRegExp(trimmedId)}:[ \\t]*(?:approved|needs-review|pending)(?:[ \\t]*(?:—|-|:)[ \\t]*.*)?$`,
    'i',
  );

  let updatedComment = false;
  let updatedReviewSection = false;
  let inReviewSection = false;
  const lines = journalText.split(/\r?\n/);

  const rewrittenLines = lines.map((line) => {
    if (/^##[ \t]+/.test(line)) {
      inReviewSection = /^##[ \t]+(?:Review|Revis\u00e3o)\b/i.test(line);
    }
    let next = line;
    if (inReviewSection && reviewLineRe.test(next.trim())) {
      updatedReviewSection = true;
      next = reviewLineText;
    }
    if (commentRe.test(next)) {
      commentRe.lastIndex = 0;
      updatedComment = true;
      next = next.replace(commentRe, commentText);
    }
    commentRe.lastIndex = 0;
    return next;
  });

  let nextText = rewrittenLines.join(eol);
  if (!updatedComment && !updatedReviewSection) {
    const trimmedTail = nextText.replace(/(?:\r?\n)+$/, '');
    nextText = trimmedTail.length > 0 ? `${trimmedTail}${eol}${commentText}${eol}` : `${commentText}${eol}`;
  } else if (!nextText.endsWith(eol) && journalText.endsWith('\n')) {
    nextText += eol;
  }

  const reparsed = parseRunJournal(nextText, journalFile);
  const updated = reparsed.decisions.find((d) => d.id === trimmedId);
  if (!updated) {
    return { ok: false, code: 'decision_not_found', error: `Decision not found: ${trimmedId}` };
  }

  return {
    ok: true,
    text: nextText,
    decision: {
      id: updated.id,
      taskId: updated.taskId,
      text: updated.text,
      rationale: updated.rationale,
      reviewStatus: updated.reviewStatus,
      reviewNote: updated.reviewNote,
      timestamp: updated.timestamp,
      line: updated.line,
    },
  };
}

/** Reads the latest run journal review view and live git pending-push state for a plan. */
export async function readRunReview(options: ReadRunReviewOptions): Promise<RunReviewData> {
  const { planDir, workspaceDir, strings, gitExec, gitTimeoutMs } = options;
  const [{ latest }, gitState] = await Promise.all([
    readPlanJournals(planDir),
    inspectGitPendingState(workspaceDir, { gitExec, timeoutMs: gitTimeoutMs }),
  ]);

  const review = runJournalReviewView(latest, strings);
  const branch = gitState.gitBranch ?? review?.pendingPush.branch ?? null;

  return {
    plan: planDir,
    planName: basename(planDir),
    hasJournal: review !== null,
    journalFile: review?.file ?? null,
    journalOpen: review?.open ?? false,
    journalDate: review?.date ?? null,
    handoff: review?.handoff ?? null,
    workspaceMode: review?.workspaceMode ?? 'inherit',
    review,
    autopilotDecisions: review?.decisions ?? [],
    shareConflicts: review?.conflicts ?? [],
    unpushedCommits: {
      ...gitState,
      branch,
      journalCommits: review?.pendingPush.commits ?? [],
      journalRawLines: review?.pendingPush.rawLines ?? [],
    },
  };
}

async function resolveTargetJournal(
  planDir: string,
  requestedFile?: string,
): Promise<{ ok: true; relPath: string; absPath: string } | { ok: false; code: 'no_journal' | 'invalid_journal'; error: string }> {
  const notesDir = resolve(planDir, 'notes');
  if (requestedFile && requestedFile.trim().length > 0) {
    const clean = requestedFile.trim().replace(/\\/g, '/');
    const relFromNotes = clean.startsWith('notes/') ? clean.slice('notes/'.length) : clean;
    if (relFromNotes.includes('/') || !parseRunLogFilename(relFromNotes)) {
      return { ok: false, code: 'invalid_journal', error: `Invalid run journal path: ${requestedFile}` };
    }
    const candidate = resolve(notesDir, relFromNotes);
    if (!isInside(notesDir, candidate)) {
      return { ok: false, code: 'invalid_journal', error: `Refused: journal path is outside notes/.` };
    }
    return { ok: true, relPath: `notes/${relFromNotes}`, absPath: candidate };
  }

  const { latest } = await readPlanJournals(planDir);
  if (!latest) {
    return { ok: false, code: 'no_journal', error: 'No autopilot run journal found in notes/.' };
  }
  const base = basename(latest.file);
  const absPath = resolve(notesDir, base);
  if (!isInside(notesDir, absPath)) {
    return { ok: false, code: 'invalid_journal', error: `Refused: journal path is outside notes/.` };
  }
  return { ok: true, relPath: latest.file, absPath };
}

/** Applies and persists a review status (`approved`, `needs-review`, `pending`) for an `[autopilot]` decision. */
export async function applyAutopilotDecisionReview(options: ApplyReviewOptions): Promise<ApplyReviewResult> {
  const target = await resolveTargetJournal(options.planDir, options.journalFile);
  if (!target.ok) return target;

  let originalText: string;
  try {
    originalText = await readFile(target.absPath, 'utf8');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, code: 'no_journal', error: `Cannot read journal ${target.relPath}: ${message}` };
  }

  const annotated = annotateAutopilotDecisionInText(originalText, options.decisionId, options.status, options.note, target.relPath);
  if (!annotated.ok) return annotated;

  const notesDir = resolve(options.planDir, 'notes');
  const tmpPath = join(notesDir, `.run-review.tmp.${process.pid}.${randomBytes(4).toString('hex')}`);
  try {
    await writeFile(tmpPath, annotated.text, 'utf8');
    await rename(tmpPath, target.absPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, code: 'io_error', error: `Cannot write journal ${target.relPath}: ${message}` };
  }

  const data = await readRunReview(options);
  return {
    ok: true,
    updatedDecision: annotated.decision,
    data,
  };
}
