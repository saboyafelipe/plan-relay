// The data half of a plan summary (core/contract/contract.md, «SUMMARY.md»): worked out from the status,
// the timeline and the autopilot logs, and read back from a `SUMMARY.md` already written.

import {
  type Failure,
  type PlanStatus,
  type PlanSummaryData,
  type SummaryPhase,
  SUMMARY_FILE,
  readerError,
  type TimelineEvent,
} from './contract';
import type { Files } from './files';
import { summarizeRunTelemetry, type ParsedRunJournal } from './journal';
import { errorMessage } from './util';

/** What the summary is worked out from; `archived` and `pr` come from whoever writes it. */
export interface PlanSummaryInput {
  status: PlanStatus;
  /**
   * The timeline of the plan. The contract's keys come from the task headers and the autopilot logs, so no
   * key reads it today; it stays in the input for the keys a later contract version may add.
   */
  timeline: readonly TimelineEvent[];
  journals: readonly ParsedRunJournal[];
  archived?: string | null;
  pr?: string | null;
}

const PHASE_DIR_RE = /^phase-(\d+)(?:-|$)/;
const SUBTASK_ID_RE = /\.\d+/;

function earliest(a: string | null, b: string): string {
  return a === null || b < a ? b : a;
}

function latest(a: string | null, b: string): string {
  return a === null || b > a ? b : a;
}

/** The data of the summary of a plan, every key as the contract computes it. */
export function summarizePlan(input: PlanSummaryInput): PlanSummaryData {
  const { status } = input;
  let started: string | null = null;
  let finished: string | null = null;
  let tasksDone = 0;
  let tasksCancelled = 0;
  let tasksAbandoned = 0;
  let subtasks = 0;
  let tokens = 0;
  const phaseBounds = new Map<number, { started: string | null; finished: string | null; done: boolean }>();

  for (const t of status.tasks) {
    if (t.status === 'done') tasksDone++;
    else if (t.status === 'cancelled') tasksCancelled++;
    else if (t.status === 'abandoned') tasksAbandoned++;
    if (SUBTASK_ID_RE.test(t.id)) subtasks++;
    tokens += t.tokens ?? 0;
    if (t.started) started = earliest(started, t.started);
    if (t.finished) finished = latest(finished, t.finished);

    const dir = t.file.split('/')[0] ?? '';
    const m = PHASE_DIR_RE.exec(dir);
    if (!m) continue;
    const n = Number(m[1]);
    const bounds = phaseBounds.get(n) ?? { started: null, finished: null, done: false };
    if (t.status === 'done') bounds.done = true;
    if (t.started) bounds.started = earliest(bounds.started, t.started);
    if (t.finished) bounds.finished = latest(bounds.finished, t.finished);
    phaseBounds.set(n, bounds);
  }

  const phases: SummaryPhase[] = [];
  for (const [phase, b] of [...phaseBounds].sort((x, y) => x[0] - y[0])) {
    if (!b.done || b.started === null || b.finished === null) continue;
    phases.push({ phase, started: b.started, finished: b.finished });
  }

  return {
    plan: status.name,
    started,
    finished,
    archived: input.archived ?? null,
    phases,
    tasksDone,
    tasksCancelled,
    tasksAbandoned,
    subtasks,
    escalations: summarizeRunTelemetry(input.journals).escalations.count,
    runs: input.journals.length,
    tokens,
    pr: input.pr ?? null,
  };
}

function count(value: string): number {
  return /^\d+$/.test(value) ? Number(value) : 0;
}

function orNull(value: string): string | null {
  return value === '' ? null : value;
}

function isSpaceOrTab(c: string | undefined): boolean {
  return c === ' ' || c === '\t';
}

/**
 * `<key>: <value>` of one line: the key is what comes before the first `:` (never empty), the value what
 * follows it without the spaces and tabs around it; null for a line without a key or whose value holds a line
 * terminator. A scan, not a regex, because `[ \t]*(.*?)[ \t]*$` backtracks polynomially on a long run of tabs.
 */
function keyValue(line: string): [string, string] | null {
  const colon = line.indexOf(':');
  if (colon <= 0) return null;
  let start = colon + 1;
  let end = line.length;
  while (start < end && isSpaceOrTab(line[start])) start++;
  while (end > start && isSpaceOrTab(line[end - 1])) end--;
  const value = line.slice(start, end);
  if (/[\r\u2028\u2029]/.test(value)) return null;
  return [line.slice(0, colon), value];
}

/**
 * The data half of a `SUMMARY.md` text, read by the rules of a task header (up to the first `# ` line, the
 * last of a repeated key, unknown keys ignored); null when the text has no `Plan:`.
 */
export function parseSummary(text: string): PlanSummaryData | null {
  const keys = new Map<string, string>();
  const phases = new Map<number, SummaryPhase>();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('# ')) break;
    const field = keyValue(line);
    if (!field) continue;
    const [key, value] = field;
    const p = /^Phase (\d+)$/.exec(key);
    if (p) {
      const times = value.split(/[ \t]+/).filter((s) => s !== '');
      const n = Number(p[1]);
      if (times.length === 2) phases.set(n, { phase: n, started: times[0] ?? '', finished: times[1] ?? '' });
      else phases.delete(n);
      continue;
    }
    keys.set(key, value);
  }
  const plan = keys.get('Plan');
  if (plan === undefined || plan === '') return null;
  return {
    plan,
    started: orNull(keys.get('Started') ?? ''),
    finished: orNull(keys.get('Finished') ?? ''),
    archived: orNull(keys.get('Archived') ?? ''),
    phases: [...phases.values()],
    tasksDone: count(keys.get('Tasks done') ?? ''),
    tasksCancelled: count(keys.get('Tasks cancelled') ?? ''),
    tasksAbandoned: count(keys.get('Tasks abandoned') ?? ''),
    subtasks: count(keys.get('Subtasks') ?? ''),
    escalations: count(keys.get('Escalations') ?? ''),
    runs: count(keys.get('Runs') ?? ''),
    tokens: count(keys.get('Tokens') ?? ''),
    pr: orNull(keys.get('PR') ?? ''),
  };
}

/**
 * The narrative half of a `SUMMARY.md` text: what comes below the title (the first `# ` line), with the blank lines
 * at its start and end left out and `\r` dropped from line ends. Empty without a title or without text below it.
 */
export function summaryNarrative(text: string): string {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const title = lines.findIndex((l) => l.startsWith('# '));
  if (title < 0) return '';
  const body = lines.slice(title + 1);
  let start = 0;
  let end = body.length;
  while (start < end && (body[start] ?? '').trim() === '') start++;
  while (end > start && (body[end - 1] ?? '').trim() === '') end--;
  return body.slice(start, end).join('\n');
}

/** The data of the `SUMMARY.md` of the plan in `planFolder`, null when there is none. */
export async function readPlanSummaryFromFiles(files: Files, planFolder: string): Promise<PlanSummaryData | null | Failure> {
  let text: string | undefined;
  try {
    text = await files.read(files.join(planFolder, SUMMARY_FILE));
  } catch (e) {
    return { error: readerError('unreadable', SUMMARY_FILE, errorMessage(e)) };
  }
  return text === undefined ? null : parseSummary(text);
}
