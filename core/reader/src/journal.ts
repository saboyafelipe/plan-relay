// Pure, browser-safe parser for autopilot run journals (`notes/run-*.md`) and run telemetry.
// Tolerates partial, open, CRLF, pt-BR and English journals without throwing or importing `node:*`.
import { type Failure, type PlanStatus, type Tier } from './contract';
import type { Files } from './files';
import { lastHandoff, readStatus } from './status';
import { afterSeparator, hasLineBreak, hasWordAt, isBlank, isDigit, isSpace, skipWhile } from './util';

export type RunResultCode = 'COMPLETED' | 'INTERRUPTED' | 'BLOCKED' | 'WAITING-ON-OWNER' | 'UNKNOWN';
export type WorkspaceMode = 'inherit' | 'share';
export type DecisionMode = 'prepare' | 'decide';
export type RunMode = 'workflow' | 'subagents';
export type DecisionReviewStatus = 'pending' | 'approved' | 'needs-review';

export interface ConversationLink {
  label: string;
  conversationId: string;
  uri: string;
}

export interface ProgressSnapshot {
  done: number;
  total: number;
  pct: number;
}

export interface JournalPreflight {
  parallel: number | null;
  workspaceMode: WorkspaceMode;
  decisionMode: DecisionMode | null;
  /** How the run launches workers, from the `- Mode:`/`- Modo:` line; `null` when the line is missing or unknown. */
  runMode: RunMode | null;
  conductor: ConversationLink | null;
  progressStart: ProgressSnapshot | null;
  ownerBoundary: string[];
  settledInPreflight: string[];
}

export interface JournalCommit {
  hash: string;
  repo: string | null;
  message: string | null;
  raw: string;
}

export interface JournalCancelledTask {
  id: string;
  replacement: string | null;
  reason: string | null;
  raw: string;
}

export interface JournalEscalation {
  escalated: boolean;
  fromTier: Tier | null;
  toTier: Tier | null;
  toModel: string | null;
  reason: string | null;
  raw: string;
}

export interface AutopilotDecision {
  id: string;
  taskId: string;
  text: string;
  rationale: string | null;
  reviewStatus: DecisionReviewStatus;
  reviewNote: string | null;
  timestamp: string | null;
  line: number;
}

export interface ShareConflict {
  taskId: string;
  branch: string | null;
  commits: string[];
  files: string[];
  detail: string;
  timestamp: string | null;
  line: number;
}

export interface JournalTaskEntry {
  taskId: string;
  timestamp: string | null;
  launchedAt: string | null;
  durationMinutes: number | null;
  result: RunResultCode;
  rawResult: string;
  line: number;
  conversation: ConversationLink | null;
  tier: Tier | null;
  model: string | null;
  done: string | null;
  decisions: AutopilotDecision[];
  waitingOnOwner: string | null;
  commits: JournalCommit[];
  cancelled: JournalCancelledTask[];
  surprises: string | null;
  escalation: JournalEscalation | null;
  /** The tokens the task spent, from its `- Tokens:` line; absent when the entry has none or it is not a count. */
  tokens?: number;
}

export interface JournalWave {
  index: number;
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number | null;
  taskIds: string[];
}

export interface PendingPushSummary {
  branch: string | null;
  commits: JournalCommit[];
  rawLines: string[];
}

export interface JournalClosing {
  progressBefore: ProgressSnapshot | null;
  progressAfter: ProgressSnapshot | null;
  ownerDecisions: AutopilotDecision[];
  waitingTasks: string[];
  pendingPush: PendingPushSummary;
  shareConflicts: ShareConflict[];
  surprises: string[];
}

export interface ParsedRunJournal {
  file: string;
  date: string | null;
  sequence: number;
  title: string | null;
  open: boolean;
  handoff: string | null;
  preflight: JournalPreflight;
  entries: JournalTaskEntry[];
  waves: JournalWave[];
  decisions: AutopilotDecision[];
  conflicts: ShareConflict[];
  pendingPush: PendingPushSummary;
  allCommits: JournalCommit[];
  closing: JournalClosing | null;
}

export interface ModelCounts {
  flash_lite: number;
  flash: number;
  pro: number;
  other: number;
}

export interface TierCounts {
  junior: number;
  mid: number;
  senior: number;
  unknown: number;
}

export interface TaskDurationMetric {
  taskId: string;
  minutes: number;
  source: 'task-timestamps' | 'journal-entry';
}

export interface WaveDurationMetric {
  runLog: string;
  waveIndex: number;
  taskIds: string[];
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number | null;
}

export interface EscalationMetrics {
  count: number;
  tasksEscalated: number;
  rate: number;
  taskRate: number;
  byFromTier: Partial<Record<Tier, number>>;
}

export interface RunTelemetry {
  totalRuns: number;
  openRuns: number;
  totalExecutions: number;
  uniqueTasks: number;
  outcomes: Record<RunResultCode, number>;
  models: ModelCounts;
  byModel: Record<string, number>;
  tiers: TierCounts;
  escalations: EscalationMetrics;
  taskDurations: TaskDurationMetric[];
  waveDurations: WaveDurationMetric[];
  averageTaskMinutes: number | null;
  averageWaveMinutes: number | null;
  totalTaskMinutes: number;
}

export interface TelemetryTaskInput {
  id: string;
  started: string | null;
  finished: string | null;
}

export interface ReadJournalsResult {
  journals: ParsedRunJournal[];
  latest: ParsedRunJournal | null;
}

export interface PlanTelemetrySnapshot {
  journals: ParsedRunJournal[];
  latest: ParsedRunJournal | null;
  telemetry: RunTelemetry;
}

const RUN_FILE_RE = /^run-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.md$/;
const TASK_ID_RE = /F\d+-\d+(?:\.\d+)*/;
// The patterns below stop where a line's free text starts: the text after the head is read by `afterSeparator`, so no
// pattern has two repetitions that can match the same characters.
const TASK_ENTRY_HEAD_RE = /^###[ \t]+(?:(\d{2}:\d{2})[ \t]+)?(F\d+-\d+(?:\.\d+)*)/;
const LAUNCH_HEAD_RE = /^[-*][ \t]+(\d{2}:\d{2})/;
const LAUNCH_TASK_RE = /\bF\d+-\d/i;
const CONVERSATION_SCHEME = '](conversation://';
const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})Z$/;
const SHA_WITH_DIGIT_RE = /\b(?=[0-9a-f]{7,40}\b)(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/gi;
const REVIEW_STATUSES = ['approved', 'needs-review', 'pending'] as const;
const REVIEW_LINE_HEAD_RE = /^[-*][ \t]+([^\s:]+):[ \t]*(approved|needs-review|pending)/i;
const DASHES = '\u2014\u2013-';

const DASH_ONLY_RE = /^(?:—|-|–|none|n\x65nhum|n\/a)\b/i;
const INLINE_REVIEW_TAG_RE = /\[(approved|aprovad[ao]|needs-review|revisar)([\]:])/gi;
const PENDING_TAG_RE = /\(pending:/gi;
const TIER_WORD_RE = /\b(?:junior|mid|senior)\b/gi;
const CONFLICT_RE = /(conflit|conflict|cherry-pick)/i;

const RESULT_CODES = new Set<RunResultCode>(['COMPLETED', 'INTERRUPTED', 'BLOCKED', 'WAITING-ON-OWNER']);

function cleanValue(raw: string): string {
  return raw.trim();
}

function isEmptyDash(raw: string): boolean {
  const t = raw.trim();
  if (t === '' || t === '—' || t === '-' || t === '–') return true;
  return DASH_ONLY_RE.test(t) && !SHA_WITH_DIGIT_RE.test(t);
}

function stripOptionalDashNote(raw: string): string | null {
  const t = raw.trim();
  if (t === '' || t === '—' || t === '-' || t === '–') return null;
  if (/^(?:—|-|–)(?:[ \t]+\(.*\))?$/.test(t)) return null;
  if (/^(?:none|n\x65nhum|n\/a)(?:[ \t]+\(.*\))?$/i.test(t)) return null;
  return t;
}

/**
 * The token count of a `- Tokens:` line: a whole number, plain (`44261`) or in groups of three
 * (`44,261`, `44.261`, `44_261`), then the end of the value or a space before free text
 * (`44261 (two runs)`). Anything else (`12k`, `—`, `-5`, a number past the safe range) is no count.
 * A scan, not a regex: no backtracking on long runs of digits.
 */
function parseTokenCount(raw: string): number | undefined {
  const t = raw.trim();
  if (!isDigit(t[0])) return undefined;
  let digits = '';
  let i = 0;
  let separator: string | null = null;
  let groupLength = 0;
  while (i < t.length) {
    const ch = t[i]!;
    if (isDigit(ch)) {
      digits += ch;
      groupLength += 1;
      i += 1;
      continue;
    }
    if (ch !== ',' && ch !== '.' && ch !== '_') break;
    // A separator splits groups of three, one kind per number, and a digit follows it.
    if ((separator !== null && ch !== separator) || (separator === null ? groupLength > 3 : groupLength !== 3)) return undefined;
    if (!isDigit(t[i + 1])) return undefined;
    separator = ch;
    groupLength = 0;
    i += 1;
  }
  if (separator !== null && groupLength !== 3) return undefined;
  if (i < t.length && t[i] !== ' ' && t[i] !== '\t') return undefined;
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** Parses `run-YYYY-MM-DD[-N].md` (basename or path) into date and numeric sequence (`1` when omitted). */
export function parseRunLogFilename(name: string): { date: string; sequence: number } | null {
  const base = name.split(/[\\/]/).pop()!;
  const m = RUN_FILE_RE.exec(base);
  if (!m) return null;
  return { date: m[1]!, sequence: m[2] === undefined ? 1 : parseInt(m[2], 10) };
}

/** Compares two run log names chronologically (date ascending, then numeric suffix ascending). */
export function compareRunLogNames(a: string, b: string): number {
  const pa = parseRunLogFilename(a);
  const pb = parseRunLogFilename(b);
  if (pa && pb) {
    if (pa.date !== pb.date) return pa.date < pb.date ? -1 : 1;
    if (pa.sequence !== pb.sequence) return pa.sequence - pb.sequence;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseClockMinutes(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function diffClockMinutes(startHHMM: string | null, endHHMM: string | null): number | null {
  if (!startHHMM || !endHHMM) return null;
  const a = parseClockMinutes(startHHMM);
  const b = parseClockMinutes(endHHMM);
  if (a === null || b === null) return null;
  if (b >= a) return b - a;
  const wrapped = b + 1440 - a;
  return wrapped <= 720 ? wrapped : null;
}

/**
 * The leftmost number in `raw` that a unit follows, spaces allowed in between: the number as written and the index
 * where the unit starts. `fraction` accepts a decimal part. `isUnit` says whether the unit is at an index.
 */
function findQuantity(raw: string, fraction: boolean, isUnit: (at: number) => boolean): { value: string; unitAt: number } | null {
  let at = 0;
  while (at < raw.length) {
    if (!isDigit(raw[at])) {
      at++;
      continue;
    }
    const start = at;
    const wholeEnd = skipWhile(raw, at, isDigit);
    const end = fraction && raw[wholeEnd] === '.' && isDigit(raw[wholeEnd + 1]) ? skipWhile(raw, wholeEnd + 1, isDigit) : wholeEnd;
    const unitAt = skipWhile(raw, end, isSpace);
    if (isUnit(unitAt)) return { value: raw.slice(start, end), unitAt };
    // A decimal part that no unit follows may still be the number of a later unit.
    at = wholeEnd;
  }
  return null;
}

/** Whether one of `words` is at `at` and ends there as a whole word. */
function hasWholeWordAt(raw: string, at: number, words: readonly string[]): boolean {
  return words.some((word) => hasWordAt(raw, at, word) && !/\w/.test(raw.charAt(at + word.length)));
}

function parseExplicitDurationMinutes(raw: string): number | null {
  const hours = findQuantity(raw, false, (at) => hasWordAt(raw, at, 'h'));
  if (hours) {
    const afterHour = hours.unitAt + 1;
    const word = ['ours', 'oras', 'our', 'ora'].find((w) => hasWordAt(raw, afterHour, w)) ?? '';
    const minutesAt = skipWhile(raw, afterHour + word.length, isSpace);
    const minutesEnd = skipWhile(raw, minutesAt, isDigit);
    const hasMinutes = minutesEnd > minutesAt && hasWordAt(raw, skipWhile(raw, minutesEnd, isSpace), 'm');
    return Number(hours.value) * 60 + (hasMinutes ? Number(raw.slice(minutesAt, minutesEnd)) : 0);
  }
  const mins = findQuantity(raw, true, (at) => hasWordAt(raw, at, 'min') || hasWholeWordAt(raw, at, ['m']));
  if (mins) return Math.round(Number(mins.value));
  const secs = findQuantity(raw, true, (at) => hasWholeWordAt(raw, at, ['s', 'sec', 'second', 'seconds']));
  if (secs) return Math.max(0, Math.round(Number(secs.value) / 60));
  return null;
}

/** Whole minutes from a task's `Started:` to its `Finished:` (both `YYYY-MM-DDTHH:MMZ`); null when either is missing or invalid. */
export function minutesBetweenIsoUtc(started: string | null, finished: string | null): number | null {
  if (!started || !finished) return null;
  const parse = (text: string): number | undefined => {
    const m = ISO_UTC_RE.exec(text);
    if (!m) return undefined;
    const [y = NaN, mo = NaN, d = NaN, h = NaN, mi = NaN] = m.slice(1).map(Number);
    const ts = Date.UTC(y, mo - 1, d, h, mi);
    const dt = new Date(ts);
    if (
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== mo - 1 ||
      dt.getUTCDate() !== d ||
      dt.getUTCHours() !== h ||
      dt.getUTCMinutes() !== mi
    ) {
      return undefined;
    }
    return ts;
  };
  const a = parse(started);
  const b = parse(finished);
  if (a === undefined || b === undefined || b < a) return null;
  return Math.floor((b - a) / 60_000);
}

/** Every `[label](conversation://id)` of the text: the label holds no `]`, the id no `)` and no whitespace. */
function extractConversationLinks(text: string): ConversationLink[] {
  const links: ConversationLink[] = [];
  let from = 0;
  // Where the id that starts at or before `idEnd` stops: kept between candidates, so the text is walked once.
  let idEnd = -1;
  for (let at = text.indexOf(CONVERSATION_SCHEME); at >= 0; at = text.indexOf(CONVERSATION_SCHEME, at + 1)) {
    const idStart = at + CONVERSATION_SCHEME.length;
    if (idEnd < idStart) idEnd = skipWhile(text, idStart, (ch) => ch !== ')' && !isSpace(ch));
    if (idEnd === idStart || text[idEnd] !== ')') continue;
    // The label starts at the first `[` after the `]` before it, and after the link before it.
    const labelFrom = Math.max(from, text.lastIndexOf(']', at - 1) + 1);
    const open = text.slice(labelFrom, at).indexOf('[');
    if (open < 0 || labelFrom + open + 1 === at) continue;
    const label = text.slice(labelFrom + open + 1, at).trim();
    const conversationId = text.slice(idStart, idEnd).trim();
    links.push({ label, conversationId, uri: `conversation://${conversationId}` });
    from = idEnd + 1;
    at = idEnd;
  }
  return links;
}

/**
 * The first `<done> of <total>` at or after `from` (also with the pt-BR word), with an optional `(<pct>%)` after it,
 * and the index where it ends.
 */
function findProgress(text: string, from: number): { snapshot: ProgressSnapshot; end: number } | null {
  let at = from;
  while (at < text.length) {
    if (!isDigit(text[at])) {
      at++;
      continue;
    }
    const doneEnd = skipWhile(text, at, isDigit);
    const wordAt = skipWhile(text, doneEnd, isSpace);
    const totalAt = skipWhile(text, wordAt + 2, isSpace);
    const totalEnd = skipWhile(text, totalAt, isDigit);
    const isWord = hasWordAt(text, wordAt, 'd\x65') || hasWordAt(text, wordAt, 'of');
    if (wordAt === doneEnd || !isWord || totalAt === wordAt + 2 || totalEnd === totalAt) {
      at = doneEnd;
      continue;
    }
    const done = Number(text.slice(at, doneEnd));
    const total = Number(text.slice(totalAt, totalEnd));
    const pct = readPercent(text, skipWhile(text, totalEnd, isSpace));
    if (pct) return { snapshot: { done, total, pct: pct.value }, end: pct.end };
    return { snapshot: { done, total, pct: total > 0 ? Math.round((done / total) * 100) : 0 }, end: totalEnd };
  }
  return null;
}

/** `(<digits>%)` at `at`, spaces allowed around the digits and the sign: the number and the index after it. */
function readPercent(text: string, at: number): { value: number; end: number } | null {
  if (text[at] !== '(') return null;
  const start = skipWhile(text, at + 1, isSpace);
  const end = skipWhile(text, start, isDigit);
  const sign = skipWhile(text, end, isSpace);
  const close = skipWhile(text, sign + 1, isSpace);
  if (end === start || text[sign] !== '%' || text[close] !== ')') return null;
  return { value: Number(text.slice(start, end)), end: close + 1 };
}

function parseProgressSnapshot(text: string): ProgressSnapshot | null {
  return findProgress(text, 0)?.snapshot ?? null;
}

const DECISION_MARKER = '[autopilot]';

/** The text without the spaces and semicolons that end it. */
function trimDecisionEnd(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ';' || isSpace(text[end - 1]))) end--;
  return text.slice(0, end).trim();
}

/** One decision per `[autopilot]` marker of the line; a line without marker is one decision, semicolons included. */
function splitDecisionLine(raw: string): string[] {
  const lower = raw.toLowerCase();
  const starts: number[] = [];
  for (let at = lower.indexOf(DECISION_MARKER); at >= 0; at = lower.indexOf(DECISION_MARKER, at + DECISION_MARKER.length)) {
    // A marker quoted in backticks or glued to a word is a mention of the marker, not a new decision.
    const before = at > 0 ? raw[at - 1]! : '';
    const inCode = (raw.slice(0, at).match(/`/g) ?? []).length % 2 === 1;
    if (inCode || (before !== '' && before !== ';' && !isSpace(before))) continue;
    starts.push(at);
  }
  if (starts.length === 0) return raw.trim() ? [raw.trim()] : [];
  const pieces = [raw.slice(0, starts[0])];
  starts.forEach((at, i) => pieces.push(raw.slice(at, starts[i + 1] ?? raw.length)));
  return pieces.map(trimDecisionEnd).filter((piece) => piece.length > 0);
}

function normalizeReviewTag(tag: string): DecisionReviewStatus {
  const lower = tag.toLowerCase();
  if (lower === 'approved' || lower.startsWith('aprovad')) return 'approved';
  return 'needs-review';
}

/** The first `[approved]`, `[needs-review: note]` (or the pt-BR words) of the text; a note holds at least one character. */
function findInlineReviewTag(text: string): { start: number; end: number; word: string; note: string | null } | null {
  for (const m of text.matchAll(INLINE_REVIEW_TAG_RE)) {
    const noteAt = m.index + m[0].length;
    if (m[2] === ']') return { start: m.index, end: noteAt, word: m[1]!, note: null };
    const close = text.indexOf(']', noteAt);
    if (close < 0) return null;
    if (close > noteAt) return { start: m.index, end: close + 1, word: m[1]!, note: text.slice(noteAt, close) };
  }
  return null;
}

/** The text with one space in place of the spaces and tabs before its first em dash that has any. */
function tightenFirstDash(text: string): string {
  for (let dash = text.indexOf('\u2014'); dash >= 0; dash = text.indexOf('\u2014', dash + 1)) {
    let start = dash;
    while (isBlank(text[start - 1])) start--;
    if (start < dash) return `${text.slice(0, start)} ${text.slice(dash)}`;
  }
  return text;
}

function parseDecisionSegment(
  raw: string,
  taskId: string,
  indexInTask: number,
  timestamp: string | null,
  line: number,
): AutopilotDecision | null {
  let text = raw.replace(/^\[autopilot\]\s*/i, '').trim();
  if (!text || isEmptyDash(text)) return null;

  let reviewStatus: DecisionReviewStatus = 'pending';
  let reviewNote: string | null = null;
  const tag = findInlineReviewTag(text);
  if (tag) {
    reviewStatus = normalizeReviewTag(tag.word);
    reviewNote = tag.note?.trim() || null;
    text = tightenFirstDash((text.slice(0, tag.start) + text.slice(tag.end)).replace(/[ \t]{2,}/g, ' ')).trim();
  }

  let rationale: string | null = null;
  const dashIdx = text.indexOf(' — ');
  if (dashIdx > 0) {
    const right = text.slice(dashIdx + 3).trim();
    if (right) rationale = right;
  }

  return {
    id: `${taskId}#${indexInTask}`,
    taskId,
    text,
    rationale,
    reviewStatus,
    reviewNote,
    timestamp,
    line,
  };
}

function normalizeModelName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'flash-lite') return 'flash_lite';
  return lower;
}

function tierFromModel(model: string): Tier | null {
  if (model === 'flash_lite' || model === 'haiku') return 'junior';
  if (model === 'flash' || model === 'sonnet') return 'mid';
  if (model === 'pro' || model === 'opus') return 'senior';
  return null;
}

/** The text inside each `(...)` of `raw`, left to right, without the empty ones. */
function parenthesized(raw: string): string[] {
  const groups: string[] = [];
  for (let open = raw.indexOf('('); open >= 0;) {
    const close = raw.indexOf(')', open + 1);
    if (close < 0) break;
    if (close > open + 1) groups.push(raw.slice(open + 1, close));
    open = raw.indexOf('(', close + 1);
  }
  return groups;
}

function parseTierAndModel(raw: string): { tier: Tier | null; model: string | null } {
  const tierMatch = /\b(junior|mid|senior)\b/i.exec(raw);
  const tier = tierMatch?.[1] ? (tierMatch[1].toLowerCase() as Tier) : null;

  let model: string | null = null;
  for (const group of parenthesized(raw)) {
    const inner = group.trim();
    // A note about the run, never its model: «(resume)», «(2nd session)», «(escalated)».
    if (
      /^(?:resume|r\x65tomada|\d+[\u00aaa]?\s+sess\u00e3o|\d+(?:st|nd|rd|th)\s+session|escalated|escalad[ao]|relaunched|relan\u00e7ad[ao])$/i.test(
        inner,
      )
    ) {
      continue;
    }
    const tokenMatch = /^([a-zA-Z0-9_.-]+)$/.exec(inner);
    if (tokenMatch) {
      model = normalizeModelName(tokenMatch[1]!);
      break;
    }
    const knownInParens = /\b(flash_lite|flash-lite|flash|pro|haiku|sonnet|opus)\b/i.exec(inner);
    if (knownInParens) {
      model = normalizeModelName(knownInParens[1]!);
      break;
    }
  }

  if (model === null) {
    // «→ opus», «to opus», «run 2 on opus»: a known model after the word that introduces it.
    const arrowMatch = /(?:→|p\x61ra|to|on|em)\s+(flash_lite|flash-lite|flash|pro|haiku|sonnet|opus)\b/i.exec(raw);
    if (arrowMatch?.[1]) {
      model = normalizeModelName(arrowMatch[1]);
    }
  }

  return { tier, model };
}

/**
 * The reason of an escalation written as `<tier> ...: <reason>`: the text after the first colon that follows a tier
 * word, when it has some on the last line and only whitespace before that line. Null when no tier word has one.
 */
function reasonAfterTier(esc: string): string | null {
  const lastLine = Math.max(...['\n', '\r', '\u2028', '\u2029'].map((ch) => esc.lastIndexOf(ch))) + 1;
  let seen = -1;
  for (const m of esc.matchAll(TIER_WORD_RE)) {
    const colon = esc.indexOf(':', m.index + m[0].length);
    if (colon < 0) return null;
    if (colon === seen) continue;
    seen = colon;
    const reasonAt = Math.max(colon + 1, lastLine);
    if (reasonAt < esc.length && esc.slice(colon + 1, reasonAt).trim() === '') return esc.slice(reasonAt).trim();
  }
  return null;
}

function parseEscalation(rawEsc: string, rawTier: string): JournalEscalation | null {
  const esc = rawEsc.trim();
  const tierLine = rawTier.trim();
  const escStartsWithDash = /^(?:—|-|–)/.test(esc);

  if (!esc && !/(?:escalad|escalat|→)/i.test(tierLine)) return null;
  if (escStartsWithDash && !/(?:escalad|escalat|→)/i.test(tierLine)) {
    return { escalated: false, fromTier: null, toTier: null, toModel: null, reason: null, raw: esc };
  }

  const hasVerb = /(?:escalou|escalad[ao]|escalated|relan\u00e7ad[ao]|relaunched)/i.test(`${esc} ${tierLine}`);
  const explicitlyNegated = /(?:n\u00e3o\s+escala|does\s+not\s+escalate|not\s+escalated)/i.test(esc);
  if (!hasVerb || (escStartsWithDash && explicitlyNegated)) {
    return {
      escalated: false,
      fromTier: null,
      toTier: null,
      toModel: null,
      reason: escStartsWithDash ? null : esc || null,
      raw: esc || tierLine,
    };
  }

  const fromMatch = /(?:escalou\s+d\x65|escalad[ao]\s+d\x65|escalated\s+from)\s+(junior|mid|senior)\b/i.exec(esc);
  const tierFallback = /\b(junior|mid|senior)\b/i.exec(tierLine);
  const fromTier = fromMatch?.[1]
    ? (fromMatch[1].toLowerCase() as Tier)
    : tierFallback?.[1]
      ? (tierFallback[1].toLowerCase() as Tier)
      : null;

  const toMatch = /(?:p\x61ra|to|em)\s+(junior|mid|senior|flash_lite|flash-lite|flash|pro|haiku|sonnet|opus)\b/i.exec(`${esc} ${tierLine}`);
  let toTier: Tier | null = null;
  let toModel: string | null = null;
  if (toMatch) {
    const val = normalizeModelName(toMatch[1]!);
    if (val === 'junior' || val === 'mid' || val === 'senior') {
      toTier = val;
    } else {
      toModel = val;
      toTier = tierFromModel(val);
    }
  } else {
    toTier = 'senior';
  }

  let reason: string | null = null;
  const tierReason = reasonAfterTier(esc);
  if (tierReason !== null) {
    reason = tierReason;
  } else if (esc && !escStartsWithDash) {
    reason = esc;
  }

  return {
    escalated: true,
    fromTier,
    toTier,
    toModel,
    reason,
    raw: esc || tierLine,
  };
}

function extractShas(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(SHA_WITH_DIGIT_RE)) {
    const sha = m[0];
    if (!seen.has(sha)) {
      seen.add(sha);
      out.push(sha);
    }
  }
  return out;
}

/** `<repo> <sha>`, alone or followed by spaces, a dash, spaces and a message. */
function matchNamedCommit(part: string): { hash: string; repo: string; message: string | null } | null {
  const head = /^([A-Za-z0-9._-]+)[ \t]+([0-9a-f]{7,40})/i.exec(part);
  if (!head) return null;
  const tail = part.slice(head[0].length);
  if (tail === '') return { hash: head[2]!, repo: head[1]!, message: null };
  const message = isBlank(tail[0]) ? afterSeparator(tail, DASHES) : null;
  if (message === null || !isBlank(message[0]) || message.length < 2) return null;
  return { hash: head[2]!, repo: head[1]!, message: message.trim() || null };
}

function parseCommitsField(raw: string): JournalCommit[] {
  const trimmed = raw.trim();
  if (!trimmed || isEmptyDash(trimmed)) return [];

  const commits: JournalCommit[] = [];
  const seen = new Set<string>();
  const parts = trimmed
    .split(/[;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    // Format: `<repo> <sha> — <message>` or `<repo> <sha> - <message>`
    const named = matchNamedCommit(part);
    if (named && /\d/.test(named.hash)) {
      if (!seen.has(named.hash)) {
        seen.add(named.hash);
        commits.push({ ...named, raw: part });
      }
      continue;
    }

    // Comma-separated bare hashes or hashes with task tags like `a1b2c3d (<task-id>)`
    for (const sub of part.split(',').map((s) => s.trim())) {
      const bare = /^([0-9a-f]{7,40})(?:[ \t]+\(([^)]+)\))?$/i.exec(sub);
      if (bare && /\d/.test(bare[1]!)) {
        const hash = bare[1]!;
        if (!seen.has(hash)) {
          seen.add(hash);
          commits.push({ hash, repo: null, message: null, raw: sub });
        }
        continue;
      }
      const found = [...sub.matchAll(SHA_WITH_DIGIT_RE)];
      for (const [k, m] of found.entries()) {
        const sha = m[0];
        if (seen.has(sha)) continue;
        seen.add(sha);
        // Each hash takes the text after it, up to the next hash, as its message: one commit apiece. A note in
        // parentheses is a tag, not a message.
        const message = sub.slice(m.index + sha.length, found[k + 1]?.index ?? sub.length).trim();
        const several = found.length > 1 || m.index === 0 || /^branch[ \t]/i.test(sub);
        if (several && message !== '' && !message.startsWith('(')) {
          commits.push({ hash: sha, repo: null, message, raw: `${sha} ${message}` });
        } else {
          commits.push({ hash: sha, repo: null, message: null, raw: sub });
        }
      }
    }
  }

  return commits;
}

function parseCancelledField(raw: string): JournalCancelledTask[] {
  const trimmed = raw.trim();
  if (!trimmed || isEmptyDash(trimmed)) return [];
  const items: JournalCancelledTask[] = [];
  for (const part of trimmed
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (isEmptyDash(part)) continue;
    // `<id> → <id>`, alone or followed by a dash and a reason.
    const m = /^(F\d+-\d+(?:\.\d+)*)[ \t]*(?:→|->)[ \t]*(F\d+-\d+(?:\.\d+)*)/i.exec(part);
    const tail = m ? part.slice(m[0].length) : '';
    const reason = tail === '' ? '' : afterSeparator(tail, DASHES);
    if (m && (tail === '' || reason)) {
      items.push({
        id: m[1]!,
        replacement: m[2]!,
        reason: reason?.trim() || null,
        raw: part,
      });
    } else {
      const idM = TASK_ID_RE.exec(part);
      if (idM) {
        items.push({ id: idM[0], replacement: null, reason: part, raw: part });
      }
    }
  }
  return items;
}

/** The trimmed text of the first `(pending: ...)` that holds any character, or undefined. */
function pendingTagValue(text: string): string | undefined {
  for (const m of text.matchAll(PENDING_TAG_RE)) {
    const start = m.index + m[0].length;
    const close = text.indexOf(')', start);
    if (close < 0) return undefined;
    if (close > start) return text.slice(start, close).trim();
  }
  return undefined;
}

/**
 * The piece of a surprises line that describes the share conflict: from «merge conflict in» (or
 * «conflito em») to the end of its «(pending: …)» tag, or to the next «;». The worker's own
 * surprises before and after it stay out.
 */
function conflictPiece(surprises: string | null | undefined): string | undefined {
  if (!surprises) return undefined;
  const start = /(?:merge\s+conflict\s+in|conflito\s+em)\s/i.exec(surprises);
  if (!start) return undefined;
  const rest = surprises.slice(start.index);
  // indexOf, not /\(pending:[^)]*\)/: without a closing «)» that regex rescans from every «(pending:».
  const open = rest.toLowerCase().indexOf('(pending:');
  const close = open < 0 ? -1 : rest.indexOf(')', open);
  const semicolon = rest.indexOf(';');
  let end = rest.length;
  if (close >= 0 && (semicolon < 0 || semicolon > open)) end = close + 1;
  else if (semicolon >= 0) end = semicolon;
  return rest.slice(0, end).trim();
}

function parseConflictFromEntry(entry: JournalTaskEntry, rawCommits: string): ShareConflict | null {
  const combined = `${entry.waitingOnOwner ?? ''} ${entry.surprises ?? ''} ${rawCommits}`;
  if (!CONFLICT_RE.test(combined)) return null;

  let branch: string | null = null;
  const branchTag = /\bbranch:([^\s,;)]+)/i.exec(combined);
  if (branchTag?.[1]) {
    branch = branchTag[1];
  } else {
    const waitRef = /(?:integrar|integrate)[ \t]+([^\s,;)]+)/i.exec(entry.waitingOnOwner ?? '');
    const candidate = pendingTagValue(entry.surprises ?? '') ?? waitRef?.[1]?.trim() ?? '';
    if (candidate && !/^[0-9a-f]{7,40}$/i.test(candidate)) {
      branch = candidate;
    }
  }

  const files: string[] = [];
  const filesMatch = /(?:merge\s+conflict\s+in|conflito\s+em)[ \t]+([^(;\n]+)/i.exec(entry.surprises ?? '');
  if (filesMatch?.[1]) {
    for (const token of filesMatch[1].split(',').map((s) => s.trim())) {
      if (token && !token.includes(' ') && (token.includes('/') || token.includes('.'))) {
        files.push(token);
      }
    }
  }

  const commitSet = new Set<string>(entry.commits.map((c) => c.hash));
  for (const sha of extractShas(combined)) commitSet.add(sha);

  const detail = conflictPiece(entry.surprises) ?? entry.surprises ?? entry.waitingOnOwner ?? rawCommits;
  return {
    taskId: entry.taskId,
    branch,
    commits: [...commitSet],
    files,
    detail,
    timestamp: entry.timestamp,
    line: entry.line,
  };
}

function parsePreflightLines(lines: readonly string[]): JournalPreflight {
  const preflight: JournalPreflight = {
    parallel: null,
    workspaceMode: 'inherit',
    decisionMode: null,
    runMode: null,
    conductor: null,
    progressStart: null,
    ownerBoundary: [],
    settledInPreflight: [],
  };

  let activeList: 'owner' | 'settled' | null = null;
  for (const line of lines) {
    if (/^[ \t]{2,}[-*][ \t]+/.test(line) && activeList) {
      const item = line.replace(/^[ \t]*[-*][ \t]+/, '').trim();
      if (item && !isEmptyDash(item)) {
        if (activeList === 'owner') preflight.ownerBoundary.push(item);
        else preflight.settledInPreflight.push(item);
      }
      continue;
    }
    if (!/^[-*][ \t]+/.test(line)) {
      activeList = null;
      continue;
    }
    const body = line.replace(/^[-*][ \t]+/, '');
    if (/(?:^|[·•])[ \t]*(?:Paralelo|Parallelism|Parallel):/i.test(body)) {
      activeList = null;
      const pMatch = /(?:Paralelo|Parallelism|Parallel):[ \t]*(\d+)/i.exec(body);
      if (pMatch?.[1]) preflight.parallel = Number(pMatch[1]);
      const wsMatch = /Workspace:[ \t]*(inherit|share)\b/i.exec(body);
      if (wsMatch?.[1]) preflight.workspaceMode = wsMatch[1].toLowerCase() as WorkspaceMode;
      const decMatch = /(?:Decis\u00f5es|Decisions):[ \t]*(prepare|decide)\b/i.exec(body);
      if (decMatch?.[1]) preflight.decisionMode = decMatch[1].toLowerCase() as DecisionMode;
      continue;
    }

    const modeM = /^(?:Mode|Modo):/i.exec(body);
    if (modeM) {
      activeList = null;
      const value = body.slice(modeM[0].length).trim().toLowerCase();
      if (value.startsWith('workflow')) preflight.runMode = 'workflow';
      else if (value.startsWith('subagent')) preflight.runMode = 'subagents';
      continue;
    }

    if (/^(?:Condutora|Conductor):/i.test(body)) {
      activeList = null;
      const links = extractConversationLinks(body);
      if (links[0]) preflight.conductor = links[0];
      continue;
    }

    if (/^(?:Progresso\s+no\s+in\u00edcio|Starting\s+progress|Progress\s+at\s+the\s+start):/i.test(body)) {
      activeList = null;
      preflight.progressStart = parseProgressSnapshot(body);
      continue;
    }

    // The value is trimmed below, so neither pattern skips the spaces after the colon.
    const ownerM = /^(?:Fronteira\s+do\s+dono|Owner\s+boundary):(.*)$/i.exec(body);
    if (ownerM) {
      activeList = 'owner';
      const val = ownerM[1]!.trim();
      if (val && !isEmptyDash(val)) preflight.ownerBoundary.push(val);
      continue;
    }

    const settledM = /^(?:Resolvidas\s+no\s+pr\u00e9-voo|Settled\s+in(?:\s+the)?\s+preflight):(.*)$/i.exec(body);
    if (settledM) {
      activeList = 'settled';
      const val = settledM[1]!.trim();
      if (val && !isEmptyDash(val)) preflight.settledInPreflight.push(val);
      continue;
    }
    activeList = null;
  }

  return preflight;
}

function parseClosingLines(lines: readonly string[]): JournalClosing {
  const closing: JournalClosing = {
    progressBefore: null,
    progressAfter: null,
    ownerDecisions: [],
    waitingTasks: [],
    pendingPush: { branch: null, commits: [], rawLines: [] },
    shareConflicts: [],
    surprises: [],
  };

  let sub: 'decisions' | 'waiting' | 'push' | 'conflicts' | 'surprises' | null = null;

  for (const [i, line] of lines.entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const headingCheck = trimmed.replace(/^[-*][ \t]+/, '');
    if (/^###[ \t]+(?:Imprevistos|Surprises)\b/i.test(trimmed) || /^\*\*(?:Imprevistos|Surprises)\*\*/i.test(headingCheck)) {
      sub = 'surprises';
      continue;
    }
    if (/^\*\*(?:Decis\u00f5es|Decisions)\s+\[autopilot\]/i.test(headingCheck)) {
      sub = 'decisions';
      continue;
    }
    if (/^\*\*(?:Tasks\s+\u00e0\s+espera|Tasks\s+waiting)/i.test(headingCheck)) {
      sub = 'waiting';
      continue;
    }
    if (/^\*\*Commits\s+(?:por\s+fazer|esperando|waiting)/i.test(headingCheck)) {
      sub = 'push';
      continue;
    }
    if (/^\*\*(?:Conflitos|Share\s+conflicts|Conflicts)/i.test(headingCheck)) {
      sub = 'conflicts';
      continue;
    }
    if (/^###[ \t]+/.test(trimmed)) {
      sub = null;
      continue;
    }

    if (sub === null && /^[-*][ \t]+(?:Progresso|Progress):/i.test(trimmed)) {
      const first = findProgress(trimmed, 0);
      if (first) {
        closing.progressBefore = first.snapshot;
        closing.progressAfter = findProgress(trimmed, first.end)?.snapshot ?? closing.progressBefore;
      }
      continue;
    }

    if (!/^[-*][ \t]+/.test(trimmed)) continue;
    const item = trimmed.replace(/^[-*][ \t]+/, '').trim();
    if (!item) continue;

    if (sub === 'decisions') {
      const idM = /^F\d+-\d+(?:\.\d+)*/.exec(item);
      const decisionText = idM ? afterSeparator(item.slice(idM[0].length), DASHES) : null;
      if (idM && decisionText) {
        const dec = parseDecisionSegment(
          decisionText.slice(skipWhile(decisionText, 0, isBlank)),
          idM[0],
          closing.ownerDecisions.length + 1,
          null,
          i + 1,
        );
        if (dec) closing.ownerDecisions.push(dec);
      }
    } else if (sub === 'waiting') {
      if (!isEmptyDash(item)) closing.waitingTasks.push(item);
    } else if (sub === 'push') {
      if (stripOptionalDashNote(item) === null && extractShas(item).length === 0) continue;
      closing.pendingPush.rawLines.push(item);
      const branchM = /\bbranch[ \t]+([A-Za-z0-9._/-]+)/i.exec(item);
      if (branchM && !closing.pendingPush.branch) closing.pendingPush.branch = branchM[1]!;
      for (const c of parseCommitsField(item)) {
        if (!closing.pendingPush.commits.some((existing) => existing.hash === c.hash)) {
          closing.pendingPush.commits.push(c);
        }
      }
    } else if (sub === 'conflicts') {
      if (!isEmptyDash(item)) {
        const tid = TASK_ID_RE.exec(item)?.[0] ?? 'unknown';
        closing.shareConflicts.push({
          taskId: tid,
          branch: /\bbranch:([^\s,;)]+)/i.exec(item)?.[1] ?? null,
          commits: extractShas(item),
          files: [],
          detail: item,
          timestamp: null,
          line: i + 1,
        });
      }
    } else if (sub === 'surprises') {
      if (!isEmptyDash(item)) closing.surprises.push(item);
    }
  }

  return closing;
}

function buildWaves(entries: readonly JournalTaskEntry[]): JournalWave[] {
  const waves: JournalWave[] = [];
  for (const entry of entries) {
    const prev = waves[waves.length - 1];
    if (prev && entry.timestamp !== null && prev.endedAt === entry.timestamp) {
      prev.taskIds.push(entry.taskId);
      if (entry.launchedAt && (!prev.startedAt || entry.launchedAt < prev.startedAt)) {
        prev.startedAt = entry.launchedAt;
      }
    } else {
      waves.push({
        index: waves.length + 1,
        startedAt: entry.launchedAt,
        endedAt: entry.timestamp,
        durationMinutes: null,
        taskIds: [entry.taskId],
      });
    }
  }
  for (const [i, w] of waves.entries()) {
    const prevEnded = i > 0 ? waves[i - 1]!.endedAt : null;
    const startRef = w.startedAt ?? prevEnded;
    if (w.startedAt === null && prevEnded !== null) w.startedAt = prevEnded;
    w.durationMinutes = diffClockMinutes(startRef, w.endedAt);
  }
  return waves;
}

/**
 * Every `<!-- pr-review: <id> <status> [note] -->` of the text. The id holds no whitespace, the status is one of
 * `REVIEW_STATUSES` in any letter case, and the note is what stands between the status and the `-->` that ends at the
 * first `>`. Each cursor only moves forward, so the text is walked once.
 */
function readReviewComments(text: string): Array<{ id: string; status: DecisionReviewStatus; note: string | null }> {
  const comments: Array<{ id: string; status: DecisionReviewStatus; note: string | null }> = [];
  let idEnd = -1;
  let statusAt = -1;
  let status: DecisionReviewStatus | undefined;
  let close = -1;
  for (let at = text.indexOf('<!--'); at >= 0; at = text.indexOf('<!--', at + 4)) {
    const key = skipWhile(text, at + 4, isSpace);
    if (!hasWordAt(text, key, 'pr-review:')) continue;
    const idStart = skipWhile(text, key + 10, isSpace);
    if (idEnd <= idStart) {
      idEnd = skipWhile(text, idStart, (ch) => !isSpace(ch));
      const wordAt = skipWhile(text, idEnd, isSpace);
      statusAt = wordAt;
      status = REVIEW_STATUSES.find((word) => hasWordAt(text, wordAt, word));
    }
    if (idEnd === idStart || statusAt === idEnd || !status) continue;
    const noteAt = statusAt + status.length;
    if (close < noteAt) close = text.indexOf('>', noteAt);
    if (close < 0) break;
    if (close - 2 < noteAt || !text.startsWith('--', close - 2)) continue;
    const note = text.slice(noteAt, close - 2);
    if (note !== '' && !isSpace(note[0])) continue;
    comments.push({ id: text.slice(idStart, idEnd), status, note: note.trim() || null });
    at = close - 3;
  }
  return comments;
}

/**
 * Parses an autopilot run journal (`notes/run-YYYY-MM-DD[-N].md`) in pt-BR or English.
 * Tolerates partial, open, or CRLF files without throwing.
 */
export function parseRunJournal(text: string, file = ''): ParsedRunJournal {
  const normalizedLines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const fileMeta = file ? parseRunLogFilename(file) : null;

  let title: string | null = null;
  let section: 'none' | 'preflight' | 'tasks' | 'closing' | 'handoff' | 'review' = 'none';
  const preflightLines: string[] = [];
  const closingLines: string[] = [];
  const reviewOverrides = new Map<string, { status: DecisionReviewStatus; note: string | null }>();

  for (const comment of readReviewComments(text)) {
    reviewOverrides.set(comment.id, { status: comment.status, note: comment.note });
  }

  const launchByTask = new Map<string, string>();
  const entries: JournalTaskEntry[] = [];
  const conflicts: ShareConflict[] = [];
  let currentEntry: JournalTaskEntry | null = null;
  let currentRawTier = '';
  let currentRawEscalation = '';
  let currentRawCommits = '';
  let activeEntryField: 'decisions' | 'commits' | null = null;

  const finalizeEntry = () => {
    if (!currentEntry) return;
    currentEntry.escalation = parseEscalation(currentRawEscalation, currentRawTier);
    const conflict = parseConflictFromEntry(currentEntry, currentRawCommits);
    if (conflict) conflicts.push(conflict);
    entries.push(currentEntry);
    currentEntry = null;
    currentRawTier = '';
    currentRawEscalation = '';
    currentRawCommits = '';
    activeEntryField = null;
  };

  let dateFromTitle: string | null = null;

  for (const [i, line] of normalizedLines.entries()) {
    const lineNo = i + 1;

    if (title === null && line.startsWith('# ')) {
      title = line.slice(2).trim();
      const dm = /(\d{4}-\d{2}-\d{2})\b/.exec(title);
      if (dm) dateFromTitle = dm[1]!;
      continue;
    }

    if (/^## Preflight\b/i.test(line)) {
      finalizeEntry();
      section = 'preflight';
      continue;
    }
    if (/^## Tasks\b/i.test(line)) {
      finalizeEntry();
      section = 'tasks';
      continue;
    }
    if (/^## Closing\b/i.test(line)) {
      finalizeEntry();
      section = 'closing';
      continue;
    }
    if (/^## Handoff(?![A-Za-z0-9_])/i.test(line)) {
      finalizeEntry();
      section = 'handoff';
      continue;
    }
    if (/^## (?:Review|Revis\u00e3o)\b/i.test(line)) {
      finalizeEntry();
      section = 'review';
      continue;
    }

    if (section === 'preflight') {
      preflightLines.push(line);
      continue;
    }
    if (section === 'closing') {
      closingLines.push(line);
      continue;
    }
    if (section === 'review') {
      const reviewLine = line.trim();
      const rm = REVIEW_LINE_HEAD_RE.exec(reviewLine);
      const noteTail = rm ? reviewLine.slice(rm[0].length) : '';
      const note = noteTail === '' ? '' : afterSeparator(noteTail, '\u2014-:');
      if (rm && note !== null) {
        reviewOverrides.set(rm[1]!, {
          status: rm[2]!.toLowerCase() as DecisionReviewStatus,
          note: note.trim() || null,
        });
      }
      continue;
    }
    if (section !== 'tasks') continue;

    const entryMatch = TASK_ENTRY_HEAD_RE.exec(line);
    const entryTail = entryMatch ? line.slice(entryMatch[0].length) : '';
    const entryResult = entryTail === '' ? '' : afterSeparator(entryTail, DASHES);
    if (entryMatch && entryResult !== null) {
      finalizeEntry();
      const timestamp = entryMatch[1] ?? null;
      const taskId = entryMatch[2]!;
      const rawResult = entryResult.trim();
      const upper = rawResult.toUpperCase();
      const result: RunResultCode = RESULT_CODES.has(upper as RunResultCode) ? (upper as RunResultCode) : 'UNKNOWN';
      const launchedAt = launchByTask.get(taskId) ?? null;
      if (launchedAt) launchByTask.delete(taskId);
      currentEntry = {
        taskId,
        timestamp,
        launchedAt,
        durationMinutes: diffClockMinutes(launchedAt, timestamp),
        result,
        rawResult,
        line: lineNo,
        conversation: null,
        tier: null,
        model: null,
        done: null,
        decisions: [],
        waitingOnOwner: null,
        commits: [],
        cancelled: [],
        surprises: null,
        escalation: null,
      };
      continue;
    }

    // Any other heading (a `####` review or smoke note) ends the entry: its lines are not the task's.
    if (line.startsWith('#')) {
      finalizeEntry();
      continue;
    }

    // `- HH:MM [UTC] <text naming tasks>`: the time, a space or tab, and a line that names a task. Outside an entry
    // the line may be indented; inside one, only a line at the margin is a launch (an entry field never starts with
    // a time), and it ends the entry above: the conductor writes it before each batch, after the entries collected.
    const launchLine = currentEntry && /^[ \t]/.test(line) ? '' : line.trim();
    const lm = LAUNCH_HEAD_RE.exec(launchLine);
    const launched = lm ? launchLine.slice(lm[0].length) : '';
    if (lm && isBlank(launched[0]) && !hasLineBreak(launched) && LAUNCH_TASK_RE.test(launched)) {
      finalizeEntry();
      for (const idMatch of launched.matchAll(new RegExp(TASK_ID_RE.source, 'g'))) {
        launchByTask.set(idMatch[0], lm[1]!);
      }
      continue;
    }
    if (!currentEntry) continue;

    if (/^[ \t]{2,}[-*][ \t]+/.test(line) && activeEntryField) {
      const subItem = line.replace(/^[ \t]*[-*][ \t]+/, '').trim();
      if (activeEntryField === 'decisions') {
        const dec = parseDecisionSegment(subItem, currentEntry.taskId, currentEntry.decisions.length + 1, currentEntry.timestamp, lineNo);
        if (dec) currentEntry.decisions.push(dec);
      } else {
        for (const c of parseCommitsField(subItem)) {
          if (!currentEntry.commits.some((existing) => existing.hash === c.hash)) currentEntry.commits.push(c);
        }
        currentRawCommits = `${currentRawCommits} ${subItem}`.trim();
      }
      continue;
    }

    if (!/^[-*][ \t]+/.test(line)) {
      activeEntryField = null;
      continue;
    }

    const fieldLine = line.replace(/^[-*][ \t]+/, '');
    const colon = fieldLine.indexOf(':');
    if (colon < 0) {
      activeEntryField = null;
      continue;
    }
    const label = fieldLine.slice(0, colon).trim();
    const value = cleanValue(fieldLine.slice(colon + 1));

    if (/^(?:Conversa|Conversation|Sess\u00e3o|Session)$/i.test(label)) {
      activeEntryField = null;
      const links = extractConversationLinks(value);
      if (links[0]) currentEntry.conversation = links[0];
    } else if (/^(?:N\u00edvel|Tier)$/i.test(label)) {
      activeEntryField = null;
      currentRawTier = value;
      const parsed = parseTierAndModel(value);
      currentEntry.tier = parsed.tier;
      currentEntry.model = parsed.model;
    } else if (/^(?:Feito|Done)$/i.test(label)) {
      activeEntryField = null;
      currentEntry.done = stripOptionalDashNote(value);
    } else if (/^(?:Decis\u00f5es(?:\s+\[autopilot\])?|Decisions(?:\s+\[autopilot\])?)$/i.test(label)) {
      activeEntryField = 'decisions';
      if (value && !isEmptyDash(value)) {
        for (const seg of splitDecisionLine(value)) {
          const dec = parseDecisionSegment(seg, currentEntry.taskId, currentEntry.decisions.length + 1, currentEntry.timestamp, lineNo);
          if (dec) currentEntry.decisions.push(dec);
        }
      }
    } else if (/^(?:Espera\s+do\s+dono|Waiting\s+on\s+owner)$/i.test(label)) {
      activeEntryField = null;
      currentEntry.waitingOnOwner = stripOptionalDashNote(value);
    } else if (/^Commits$/i.test(label)) {
      activeEntryField = 'commits';
      currentRawCommits = value;
      for (const c of parseCommitsField(value)) {
        if (!currentEntry.commits.some((existing) => existing.hash === c.hash)) currentEntry.commits.push(c);
      }
    } else if (/^(?:Canceladas|Cancelled)$/i.test(label)) {
      activeEntryField = null;
      currentEntry.cancelled.push(...parseCancelledField(value));
    } else if (/^(?:Imprevistos|Surprises)$/i.test(label)) {
      activeEntryField = null;
      currentEntry.surprises = stripOptionalDashNote(value);
    } else if (/^(?:Escalada|Escalation)$/i.test(label)) {
      activeEntryField = null;
      currentRawEscalation = value;
    } else if (/^(?:Dura\u00e7\u00e3o|Duration)$/i.test(label)) {
      activeEntryField = null;
      const explicitMin = parseExplicitDurationMinutes(value);
      if (explicitMin !== null) currentEntry.durationMinutes = explicitMin;
    } else if (/^Tokens$/i.test(label)) {
      activeEntryField = null;
      const tokens = parseTokenCount(value);
      if (tokens === undefined) delete currentEntry.tokens;
      else currentEntry.tokens = tokens;
    } else {
      activeEntryField = null;
    }
  }

  finalizeEntry();

  const decisions: AutopilotDecision[] = [];
  for (const e of entries) {
    for (const d of e.decisions) {
      const override = reviewOverrides.get(d.id);
      if (override) {
        d.reviewStatus = override.status;
        if (override.note !== null) d.reviewNote = override.note;
      }
      decisions.push(d);
    }
  }

  const hasClosing = /^## Closing\b/m.test(text.replace(/\r/g, ''));
  const closing = hasClosing ? parseClosingLines(closingLines) : null;
  if (closing) {
    for (const cConf of closing.shareConflicts) {
      if (!conflicts.some((existing) => existing.taskId === cConf.taskId && existing.detail === cConf.detail)) {
        conflicts.push(cConf);
      }
    }
  }

  const allCommits: JournalCommit[] = [];
  const seenCommit = new Set<string>();
  for (const e of entries) {
    for (const c of e.commits) {
      if (!seenCommit.has(c.hash)) {
        seenCommit.add(c.hash);
        allCommits.push(c);
      }
    }
  }

  const pendingPush: PendingPushSummary = closing ? closing.pendingPush : { branch: null, commits: [], rawLines: [] };

  return {
    file,
    date: fileMeta?.date ?? dateFromTitle,
    sequence: fileMeta?.sequence ?? 1,
    title,
    open: !hasClosing,
    handoff: lastHandoff(text),
    preflight: parsePreflightLines(preflightLines),
    entries,
    waves: buildWaves(entries),
    decisions,
    conflicts,
    pendingPush,
    allCommits,
    closing,
  };
}

function addModelMetric(models: ModelCounts, byModel: Record<string, number>, model: string | null): void {
  const key = model ?? 'unknown';
  byModel[key] = (byModel[key] ?? 0) + 1;
  if (model === 'flash_lite') models.flash_lite++;
  else if (model === 'flash') models.flash++;
  else if (model === 'pro') models.pro++;
  else models.other++;
}

/** Aggregates telemetry metrics across parsed run journals, optionally enriched with task timestamps. */
export function summarizeRunTelemetry(journals: readonly ParsedRunJournal[], tasks: readonly TelemetryTaskInput[] = []): RunTelemetry {
  const outcomes: Record<RunResultCode, number> = {
    COMPLETED: 0,
    INTERRUPTED: 0,
    BLOCKED: 0,
    'WAITING-ON-OWNER': 0,
    UNKNOWN: 0,
  };
  const models: ModelCounts = { flash_lite: 0, flash: 0, pro: 0, other: 0 };
  const byModel: Record<string, number> = {};
  const tiers: TierCounts = { junior: 0, mid: 0, senior: 0, unknown: 0 };
  const byFromTier: Partial<Record<Tier, number>> = {};

  const uniqueTasks = new Set<string>();
  const escalatedTasks = new Set<string>();
  const taskMap = new Map<string, TelemetryTaskInput>(tasks.map((t) => [t.id, t]));
  const taskDurations: TaskDurationMetric[] = [];
  const tasksWithEntryDuration = new Set<string>();
  const waveDurations: WaveDurationMetric[] = [];

  let openRuns = 0;
  let totalExecutions = 0;
  let escalationCount = 0;

  for (const journal of journals) {
    if (journal.open) openRuns++;
    for (const entry of journal.entries) {
      totalExecutions++;
      uniqueTasks.add(entry.taskId);
      outcomes[entry.result]++;
      addModelMetric(models, byModel, entry.model);
      tiers[entry.tier ?? 'unknown']++;

      if (entry.escalation?.escalated) {
        escalationCount++;
        escalatedTasks.add(entry.taskId);
        if (entry.escalation.fromTier) {
          byFromTier[entry.escalation.fromTier] = (byFromTier[entry.escalation.fromTier] ?? 0) + 1;
        }
      }

      if (entry.durationMinutes !== null) {
        tasksWithEntryDuration.add(entry.taskId);
        taskDurations.push({ taskId: entry.taskId, minutes: entry.durationMinutes, source: 'journal-entry' });
      }
    }

    for (const w of journal.waves) {
      let durationMinutes = w.durationMinutes;
      let startedAt = w.startedAt;
      if (durationMinutes === null && w.endedAt !== null) {
        const starts = w.taskIds
          .map((id) => taskMap.get(id)?.started ?? null)
          .filter((s): s is string => typeof s === 'string')
          .map((s) => ISO_UTC_RE.exec(s))
          .filter((m): m is RegExpExecArray => Boolean(m))
          .map((m) => `${m[4]}:${m[5]}`)
          .sort();
        if (starts[0]) {
          startedAt = starts[0];
          durationMinutes = diffClockMinutes(startedAt, w.endedAt);
        }
      }
      waveDurations.push({
        runLog: journal.file,
        waveIndex: w.index,
        taskIds: [...w.taskIds],
        startedAt,
        endedAt: w.endedAt,
        durationMinutes,
      });
    }
  }

  for (const t of tasks) {
    if (!uniqueTasks.has(t.id) || tasksWithEntryDuration.has(t.id)) continue;
    const mins = minutesBetweenIsoUtc(t.started, t.finished);
    if (mins !== null) {
      taskDurations.push({ taskId: t.id, minutes: mins, source: 'task-timestamps' });
    }
  }

  const totalTaskMinutes = taskDurations.reduce((sum, d) => sum + d.minutes, 0);
  const averageTaskMinutes = taskDurations.length > 0 ? totalTaskMinutes / taskDurations.length : null;
  const knownWaves = waveDurations.filter((w): w is WaveDurationMetric & { durationMinutes: number } => w.durationMinutes !== null);
  const averageWaveMinutes = knownWaves.length > 0 ? knownWaves.reduce((sum, w) => sum + w.durationMinutes, 0) / knownWaves.length : null;

  return {
    totalRuns: journals.length,
    openRuns,
    totalExecutions,
    uniqueTasks: uniqueTasks.size,
    outcomes,
    models,
    byModel,
    tiers,
    escalations: {
      count: escalationCount,
      tasksEscalated: escalatedTasks.size,
      rate: totalExecutions > 0 ? escalationCount / totalExecutions : 0,
      taskRate: uniqueTasks.size > 0 ? escalatedTasks.size / uniqueTasks.size : 0,
      byFromTier,
    },
    taskDurations,
    waveDurations,
    averageTaskMinutes,
    averageWaveMinutes,
    totalTaskMinutes,
  };
}

/** Reads and parses all `notes/run-*.md` files in `planFolder`, sorted chronologically. */
export async function readPlanJournalsFromFiles(files: Files, planFolder: string): Promise<ReadJournalsResult> {
  const notesDir = files.join(planFolder, 'notes');
  let entries;
  try {
    entries = (await files.list(notesDir)) ?? [];
  } catch {
    return { journals: [], latest: null };
  }
  const names = entries
    .filter((e) => !e.directory && parseRunLogFilename(e.name) !== null)
    .map((e) => e.name)
    .sort(compareRunLogNames);

  const journals: ParsedRunJournal[] = [];
  for (const name of names) {
    try {
      const text = await files.read(files.join(notesDir, name));
      if (text === undefined) continue;
      journals.push(parseRunJournal(text, `notes/${name}`));
    } catch {
      // Unreadable log does not abort telemetry or inbox reads for other logs.
    }
  }
  return {
    journals,
    latest: journals[journals.length - 1] ?? null,
  };
}

/** Reads run journals and computes telemetry for a plan using a `Files` adapter. */
export async function readPlanTelemetryFromFiles(
  files: Files,
  planFolder: string,
  preloadedStatus?: PlanStatus,
): Promise<PlanTelemetrySnapshot | Failure> {
  const status = preloadedStatus ?? (await readStatus(files, planFolder));
  if ('error' in status) return status;
  const { journals, latest } = await readPlanJournalsFromFiles(files, planFolder);
  return {
    journals,
    latest,
    telemetry: summarizeRunTelemetry(journals, status.tasks),
  };
}
