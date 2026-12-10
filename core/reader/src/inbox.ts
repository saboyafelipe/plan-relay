// Pure, browser-safe extractor for owner inbox tasks (`decision` and `human`):
// parses prepared options/recommendations for `decision` tasks and `## Done when` checklists + runbooks for `human` tasks.
import { type Failure, type PlanStatus } from './contract';
import type { Files } from './files';
import { readHeader, readStatus } from './status';
import { afterSeparator, hasLineBreak, isBlank, skipWhile, slugify, stripEnd } from './util';

export interface DecisionOption {
  id: string;
  label: string;
  description: string;
  cost: string | null;
  consequence: string | null;
  recommended: boolean;
}

export interface DecisionTaskDetails {
  prompt: string | null;
  options: DecisionOption[];
  recommendation: string | null;
  prepared: boolean;
  allowCustom: boolean;
  source: 'log' | 'body' | 'next-step' | 'none';
  waitingOnOwner: string | null;
}

export interface HumanChecklistItem {
  index: number;
  text: string;
  checked: boolean;
  line: number;
  indented: boolean;
}

export interface HumanTaskDetails {
  goal: string | null;
  steps: string[];
  checklist: HumanChecklistItem[];
  checkedCount: number;
  totalCount: number;
  remainingCount: number;
  readyToClose: boolean;
  waitingOnOwner: string | null;
}

export type OwnerTaskKind = 'decision' | 'human';

export interface OwnerInboxItem {
  id: string;
  title: string;
  file: string;
  kind: OwnerTaskKind;
  status: string;
  inProgress: boolean;
  phase: string;
  unblocks: number;
  blockedBy: string[];
  waitingOnOwner: string | null;
  decision?: DecisionTaskDetails;
  human?: HumanTaskDetails;
}

export interface OwnerInboxSnapshot {
  items: OwnerInboxItem[];
  decisions: number;
  humans: number;
}

interface SectionBlock {
  heading: string;
  lines: Array<{ text: string; lineNo: number }>;
}

const RECOMMENDED_PAREN_RE = /\((?:recomendad[ao]|recommended)\)/i;
const RECOMMENDED_WORD_RE = /\b(?:recomendad[ao]|recommended)\b[.:]?/i;
const WAITING_PREFIX_RE = /^Waiting\s+on\s+owner:[ \t]*/i;
const OPTIONS_SECTION_RE = /^##[ \t]+(?:As[ \t]+op\u00e7\u00f5es|Op\u00e7\u00f5es(?:\s+preparadas)?|Options|Prepared\s+options)\b/i;
const STEPS_SECTION_RE = /^##[ \t]+(?:Passos|Steps|Roteiro|Runbook|Script)\b/i;
const GOAL_SECTION_RE = /^##[ \t]+(?:Objetivo|Goal)\b/i;
const DONE_WHEN_RE = /^##[ \t]+Done\s+when\b/i;
const CHECKBOX_RE = /^([ \t]*)[-*][ \t]+\[([ xX])\][ \t]+(.*)$/;
const LIST_ITEM_RE = /^[ \t]*(?:[-*]|\d+\.)[ \t]+(.+)$/;
const METADATA_FIELD_RE = /(?:^|[.;\s])(Custo|Cost|Consequ\u00eancias?|Consequences?|Raz\u00e3o|Reason):[ \t]*/gi;

function splitSections(text: string): { title: string; sections: SectionBlock[] } {
  const rawLines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  let title = '';
  let titleIdx = -1;
  for (const [i, line] of rawLines.entries()) {
    if (line.startsWith('# ')) {
      title = line.slice(2).trim();
      titleIdx = i;
      break;
    }
  }

  const sections: SectionBlock[] = [];
  let current: SectionBlock | null = null;
  const start = titleIdx >= 0 ? titleIdx + 1 : 0;

  for (const [i, line] of rawLines.entries()) {
    if (i < start) continue;
    if (line.startsWith('## ')) {
      current = { heading: line, lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push({ text: line, lineNo: i + 1 });
    }
  }
  return { title, sections };
}

/** The line without each `<!-- ... -->` that opens and closes in it, read left to right. */
function dropClosedComments(line: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = line.indexOf('<!--', from);
    const close = open < 0 ? -1 : line.indexOf('-->', open + 4);
    if (close < 0) return out + line.slice(from);
    out += line.slice(from, open);
    from = close + 3;
  }
}

function stripComments(lines: ReadonlyArray<{ text: string; lineNo: number }>): Array<{ text: string; lineNo: number }> {
  const out: Array<{ text: string; lineNo: number }> = [];
  let inComment = false;
  for (const item of lines) {
    let line = item.text;
    if (inComment) {
      const end = line.indexOf('-->');
      if (end < 0) continue;
      line = line.slice(end + 3);
      inComment = false;
    }
    line = dropClosedComments(line);
    const open = line.indexOf('<!--');
    if (open >= 0) {
      line = line.slice(0, open);
      inComment = true;
    }
    out.push({ text: line, lineNo: item.lineNo });
  }
  return out;
}

function extractWaitingOnOwner(nextStep: string | null): string | null {
  if (!nextStep) return null;
  if (!WAITING_PREFIX_RE.test(nextStep)) return null;
  const trimmed = nextStep.replace(WAITING_PREFIX_RE, '').trim();
  return trimmed || null;
}

function normalizeOptionId(raw: string): string {
  return slugify(raw);
}

const DASHES = '\u2014\u2013-';

/**
 * The text after the separator that ends an option's label: `[ \t]*`, an optional `(note)`, `[ \t]*`, then one
 * character of `separators`. Null when the tail does not start that way, or when the text holds a line break.
 */
function afterLabelSeparator(tail: string, separators: string): string | null {
  const at = skipWhile(tail, 0, isBlank);
  if (tail[at] !== '(') return afterSeparator(tail, separators);
  const close = tail.indexOf(')', at + 1);
  return close < 0 ? null : afterSeparator(tail.slice(close + 1), separators);
}

/** `(a) text`, with an optional dash or colon after the parenthesis. */
function parseParenChoice(cleaned: string): { label: string; rest: string } | null {
  const head = /^\([a-z0-9]+\)/i.exec(cleaned);
  if (!head) return null;
  const tail = cleaned.slice(head[0].length);
  if (hasLineBreak(tail)) return null;
  return { label: head[0], rest: afterSeparator(tail, `${DASHES}:`) ?? tail };
}

/** `Option A: text`, with an optional `(note)` before the separator. */
function parseNamedChoice(cleaned: string): { label: string; rest: string } | null {
  const head = /^(?:Option|Op\u00e7\u00e3o)[ \t]+[a-z0-9]+/i.exec(cleaned);
  const rest = head ? afterLabelSeparator(cleaned.slice(head[0].length), `:${DASHES}.`) : null;
  return head && rest !== null ? { label: head[0], rest } : null;
}

/** `A. text` or `1: text`: a capital letter or a number, a separator and at least one space or tab. */
function parseLetterChoice(cleaned: string): { label: string; rest: string } | null {
  const head = /^(?:[A-Z]|\d+)/.exec(cleaned);
  const rest = head ? afterLabelSeparator(cleaned.slice(head[0].length), '.:\u2014\u2013') : null;
  return head && rest !== null && isBlank(rest[0]) ? { label: head[0], rest } : null;
}

/** `label: text` or `label \u2014 text`: a label of up to 40 characters, the separator, a space or tab and some text. */
function parseLabelledChoice(cleaned: string): { label: string; rest: string } | null {
  const at = cleaned.search(/[:\u2014\u2013]/);
  if (at < 1 || cleaned[at] === '\u2013') return null;
  // The label may give its trailing spaces and tabs to the separator, so only what is left counts for the limit.
  if (stripEnd(cleaned.slice(0, at), ' \t').length > 40) return null;
  const rest = cleaned.slice(at + 1);
  if (!isBlank(rest[0]) || rest.length < 2 || hasLineBreak(rest)) return null;
  return { label: cleaned.slice(0, at), rest };
}

function splitOptionMetadata(text: string): { description: string; cost: string | null; consequence: string | null } {
  const matches = [...text.matchAll(METADATA_FIELD_RE)];
  const [first] = matches;
  if (!first) {
    return { description: text.trim(), cost: null, consequence: null };
  }

  // The dash that joins a text to the next field belongs to neither.
  const unjoin = (s: string): string => stripEnd(s, ' \t—–');
  const description = unjoin(text.slice(0, first.index));
  let cost: string | null = null;
  let consequence: string | null = null;

  for (const [i, m] of matches.entries()) {
    const key = m[1]!.toLowerCase();
    const valStart = m.index + m[0].length;
    const nextMatch = matches[i + 1];
    const nextStart = nextMatch ? nextMatch.index : text.length;
    const val = stripEnd(unjoin(text.slice(valStart, nextStart)), '.;').trim();
    if (!val) continue;
    if (key === 'custo' || key === 'cost') {
      cost = val;
    } else if (consequence === null) {
      consequence = val;
    }
  }

  return { description: description || text.trim(), cost, consequence };
}

function parseOptionLine(rawItem: string): Omit<DecisionOption, 'id'> & { rawId: string } {
  const cleaned = rawItem.trim();
  let recommended = RECOMMENDED_PAREN_RE.test(cleaned);
  let label = '';
  let rest = cleaned;

  // The text after the label is trimmed below, so the pattern leaves its leading spaces in the group.
  const boldPrefix = /^\*\*([^*]+)\*\*[.:]?(.*)$/.exec(cleaned);
  if (boldPrefix) {
    let rawLabel = stripEnd(boldPrefix[1]!.trim(), '.:').trim();
    if (RECOMMENDED_PAREN_RE.test(rawLabel)) {
      recommended = true;
      rawLabel = rawLabel.replace(RECOMMENDED_PAREN_RE, '').trim();
    }
    label = stripEnd(rawLabel, '.:').trim();
    rest = boldPrefix[2]!.trim();
  } else {
    const choice = parseParenChoice(cleaned) ?? parseNamedChoice(cleaned) ?? parseLetterChoice(cleaned);
    const labelled = choice ? null : parseLabelledChoice(cleaned);
    if (choice) {
      label = choice.label;
      rest = choice.rest.trim();
    } else if (labelled) {
      label = labelled.label.replace(RECOMMENDED_PAREN_RE, '').trim();
      rest = labelled.rest.trim();
    } else {
      label = cleaned.replace(RECOMMENDED_PAREN_RE, '').trim();
      rest = label;
    }
  }

  if (!recommended && RECOMMENDED_WORD_RE.test(rest.slice(0, 32))) recommended = true;

  const cleanRest = rest
    .replace(RECOMMENDED_PAREN_RE, '')
    .replace(/^[ \t]*(?:—|–|-|:)[ \t]*/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  const meta = splitOptionMetadata(cleanRest || label);
  return {
    rawId: label,
    label,
    description: meta.description,
    cost: meta.cost,
    consequence: meta.consequence,
    recommended,
  };
}

function finalizeOptions(rawItems: readonly string[]): DecisionOption[] {
  const seen = new Map<string, number>();
  const out: DecisionOption[] = [];
  for (const [i, rawItem] of rawItems.entries()) {
    const raw = rawItem.trim();
    if (!raw) continue;
    const parsed = parseOptionLine(raw);
    const baseId = normalizeOptionId(parsed.rawId) || `option-${i + 1}`;
    const count = (seen.get(baseId) ?? 0) + 1;
    seen.set(baseId, count);
    const id = count === 1 ? baseId : `${baseId}-${count}`;
    out.push({
      id,
      label: parsed.label,
      description: parsed.description,
      cost: parsed.cost,
      consequence: parsed.consequence,
      recommended: parsed.recommended,
    });
  }
  return out;
}

function splitInlineChoices(text: string): string[] {
  const normalized = text.trim();
  const bySemi = normalized
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (bySemi.length >= 2) {
    return bySemi;
  }

  const parenMatches = [...normalized.matchAll(/\([a-z0-9]+\)[ \t]+/gi)];
  if (parenMatches.length >= 2) {
    const chunks: string[] = [];
    for (const [i, cur] of parenMatches.entries()) {
      const next = parenMatches[i + 1];
      const end = next ? next.index : normalized.length;
      const chunk = normalized
        .slice(cur.index, end)
        .replace(/[, \t]+(?:ou|or)?[ \t]*$/i, '')
        .trim();
      if (chunk) chunks.push(chunk);
    }
    return chunks;
  }

  return [];
}

function extractRecommendationText(lines: ReadonlyArray<{ text: string; lineNo: number }>): string | null {
  for (const item of [...lines].reverse()) {
    const trimmed = item.text.trim();
    const recM = /^[-*]?[ \t]*(?:Recomenda\u00e7\u00e3o|Recommendation):[ \t]*(.+)$/i.exec(trimmed);
    if (recM?.[1]) return recM[1].trim();
  }
  return null;
}

function markRecommendedFromText(options: DecisionOption[], recommendation: string | null): string | null {
  if (options.length === 0) return recommendation;
  const already = options.find((o) => o.recommended);
  if (already) return recommendation ?? already.label;
  if (!recommendation) return null;

  const recNorm = normalizeOptionId(recommendation);
  for (const opt of options) {
    const optNorm = normalizeOptionId(opt.label);
    if (recNorm === opt.id || recNorm === optNorm || recNorm.startsWith(`${opt.id}-`) || recommendation.includes(opt.label)) {
      opt.recommended = true;
      return recommendation;
    }
  }
  return recommendation;
}

function extractOptionsFromLog(logSection: SectionBlock | undefined): {
  options: DecisionOption[];
  recommendation: string | null;
} {
  if (!logSection) return { options: [], recommendation: null };
  const lines = stripComments(logSection.lines);
  let currentSession: Array<{ text: string; lineNo: number }> = [];
  const sessions: Array<Array<{ text: string; lineNo: number }>> = [currentSession];
  for (const l of lines) {
    if (l.text.startsWith('### ')) {
      currentSession = [l];
      sessions.push(currentSession);
    } else {
      currentSession.push(l);
    }
  }

  for (const session of [...sessions].reverse()) {
    const recommendation = extractRecommendationText(session);
    const collectedRaw: string[] = [];
    let inOptionsList = false;

    for (const item of session) {
      const line = item.text;
      const trimmed = line.trim();
      const optHeader = /^[-*][ \t]+(?:Op\u00e7\u00f5es|Options)(?:[ \t]+[^:]{1,30})?:[ \t]*(.*)$/i.exec(trimmed);
      if (optHeader) {
        const inline = optHeader[1]!.trim();
        if (inline) {
          const split = splitInlineChoices(inline);
          collectedRaw.push(...(split.length >= 2 ? split : [inline]));
          inOptionsList = false;
        } else {
          inOptionsList = true;
        }
        continue;
      }

      if (inOptionsList) {
        if (/^[ \t]{2,}[-*][ \t]+/.test(line)) {
          const val = line.replace(/^[ \t]*[-*][ \t]+/, '').trim();
          if (val) collectedRaw.push(val);
          continue;
        }
        if (trimmed === '') continue;
        inOptionsList = false;
      }
    }

    if (collectedRaw.length > 0) {
      const options = finalizeOptions(collectedRaw);
      const finalRec = markRecommendedFromText(options, recommendation);
      return { options, recommendation: finalRec };
    }
  }

  return { options: [], recommendation: extractRecommendationText(lines) };
}

function extractOptionsFromBody(sections: readonly SectionBlock[]): {
  options: DecisionOption[];
  recommendation: string | null;
} {
  for (const sec of sections) {
    if (!OPTIONS_SECTION_RE.test(sec.heading)) continue;
    const lines = stripComments(sec.lines);
    const rawItems: string[] = [];
    for (const l of lines) {
      const m = /^[ \t]*[-*][ \t]+(.+)$/.exec(l.text);
      if (m?.[1]) rawItems.push(m[1].trim());
    }
    if (rawItems.length > 0) {
      const options = finalizeOptions(rawItems);
      const rec = markRecommendedFromText(options, extractRecommendationText(lines));
      return { options, recommendation: rec };
    }
  }
  return { options: [], recommendation: null };
}

function extractGoal(sections: readonly SectionBlock[]): string | null {
  const goalSec = sections.find((s) => GOAL_SECTION_RE.test(s.heading));
  if (!goalSec) return null;
  const paragraphs: string[] = [];
  let buf: string[] = [];
  for (const { text } of stripComments(goalSec.lines)) {
    const trimmed = text.trim();
    if (!trimmed) {
      if (buf.length > 0) {
        paragraphs.push(buf.join(' '));
        buf = [];
      }
    } else {
      buf.push(trimmed);
    }
  }
  if (buf.length > 0) paragraphs.push(buf.join(' '));
  return paragraphs[0] ?? null;
}

/** The first paragraph of a task's «Objetivo»/«Goal» section, or null when the file has none. */
export function parseGoal(text: string): string | null {
  return extractGoal(splitSections(text).sections);
}

/** Extracts structured decision options, recommendation, and prompt from a `decision` task markdown file. */
export function parseDecisionDetails(text: string): DecisionTaskDetails {
  const header = readHeader(text);
  const waitingOnOwner = extractWaitingOnOwner(header.next_step);
  const { title, sections } = splitSections(text);
  const goal = extractGoal(sections);
  const prompt = waitingOnOwner ?? goal ?? (title || null);

  const logSec = sections.find((s) => /^##[ \t]+Log\b/i.test(s.heading));
  const fromLog = extractOptionsFromLog(logSec);
  if (fromLog.options.length > 0) {
    return {
      prompt,
      options: fromLog.options,
      recommendation: fromLog.recommendation,
      prepared: true,
      allowCustom: true,
      source: 'log',
      waitingOnOwner,
    };
  }

  const fromBody = extractOptionsFromBody(sections);
  if (fromBody.options.length > 0) {
    return {
      prompt,
      options: fromBody.options,
      recommendation: fromBody.recommendation,
      prepared: true,
      allowCustom: true,
      source: 'body',
      waitingOnOwner,
    };
  }

  if (waitingOnOwner) {
    const inline = splitInlineChoices(waitingOnOwner);
    if (inline.length >= 2) {
      const options = finalizeOptions(inline);
      const rec = markRecommendedFromText(options, fromLog.recommendation);
      return {
        prompt,
        options,
        recommendation: rec,
        prepared: true,
        allowCustom: true,
        source: 'next-step',
        waitingOnOwner,
      };
    }
  }

  return {
    prompt,
    options: [],
    recommendation: fromLog.recommendation,
    prepared: waitingOnOwner !== null,
    allowCustom: true,
    source: 'none',
    waitingOnOwner,
  };
}

const FENCE = '`'.repeat(3);

/** The width of the line's leading spaces and tabs. */
function indentOf(line: string): number {
  return skipWhile(line, 0, isBlank);
}

/**
 * Appends the steps of a runbook section to `out`. A fenced block indented under a list item belongs to that step: the
 * step text keeps it as a closed fence after a line break, dedented by the fence's own indent. The lines inside the
 * block are never read as steps.
 */
function readSteps(lines: ReadonlyArray<{ text: string }>, out: string[]): void {
  let current = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.text;
    const indent = indentOf(line);
    if (current >= 0 && indent > 0 && line.slice(indent).startsWith('```')) {
      const info = line.slice(indent + 3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.text.trim().startsWith('```')) {
        const inner = lines[i]!.text;
        body.push(inner.slice(Math.min(indent, indentOf(inner))));
        i++;
      }
      while (body.length > 0 && body[body.length - 1]!.trim() === '') body.pop();
      out[current] = [out[current]!, FENCE + info, ...body, FENCE].join('\n');
      continue;
    }
    const m = LIST_ITEM_RE.exec(line);
    if (m?.[1]) {
      const clean = m[1].trim();
      if (clean && !/^<[^>]+>$/.test(clean)) {
        out.push(clean);
        current = out.length - 1;
      }
    }
  }
}

/** Extracts goal, runbook steps, and `## Done when` checklist items from a `human` task markdown file. */
export function parseHumanDetails(text: string): HumanTaskDetails {
  const header = readHeader(text);
  const waitingOnOwner = extractWaitingOnOwner(header.next_step);
  const { sections } = splitSections(text);

  const goal = extractGoal(sections);
  const steps: string[] = [];
  for (const sec of sections) {
    if (!STEPS_SECTION_RE.test(sec.heading)) continue;
    readSteps(stripComments(sec.lines), steps);
  }

  const checklist: HumanChecklistItem[] = [];
  for (const sec of sections) {
    if (!DONE_WHEN_RE.test(sec.heading)) continue;
    for (const { text: line, lineNo } of sec.lines) {
      const m = CHECKBOX_RE.exec(line);
      if (!m) continue;
      checklist.push({
        index: checklist.length,
        text: m[3]!.trim(),
        checked: m[2]!.toLowerCase() === 'x',
        line: lineNo,
        indented: m[1]!.length > 0,
      });
    }
  }

  const checkedCount = checklist.filter((c) => c.checked).length;
  const totalCount = checklist.length;
  const remainingCount = totalCount - checkedCount;
  const readyToClose = !checklist.some((c) => !c.checked && !c.indented);

  return {
    goal,
    steps,
    checklist,
    checkedCount,
    totalCount,
    remainingCount,
    readyToClose,
    waitingOnOwner,
  };
}

/** Parses a `decision` or `human` task markdown text into an `OwnerInboxItem`. */
export function parseOwnerTask(
  text: string,
  meta: {
    id: string;
    title?: string;
    type?: string;
    status?: string;
    file: string;
    unblocks?: number;
    blockedBy?: readonly string[];
  },
): OwnerInboxItem {
  const header = readHeader(text);
  const kind: OwnerTaskKind = (meta.type ?? header.type) === 'human' ? 'human' : 'decision';
  const status = meta.status ?? header.status;
  const title = meta.title ?? header.title;
  const slash = meta.file.indexOf('/');
  const phase = slash < 0 ? '' : meta.file.slice(0, slash);
  const waitingOnOwner = extractWaitingOnOwner(header.next_step);

  const base: OwnerInboxItem = {
    id: meta.id,
    title,
    file: meta.file,
    kind,
    status,
    inProgress: status === 'in-progress',
    phase,
    unblocks: meta.unblocks ?? 0,
    blockedBy: [...(meta.blockedBy ?? header.blocked_by)],
    waitingOnOwner,
  };

  if (kind === 'decision') {
    base.decision = parseDecisionDetails(text);
  } else {
    base.human = parseHumanDetails(text);
  }
  return base;
}

/** Reads all actionable `decision` and `human` tasks (`owner` or unblocked `in-progress`) for a plan via `Files`. */
export async function readPlanInboxFromFiles(files: Files, planFolder: string): Promise<OwnerInboxSnapshot | Failure>;
export async function readPlanInboxFromFiles(files: Files, planFolder: string, preloadedStatus: PlanStatus): Promise<OwnerInboxSnapshot>;
export async function readPlanInboxFromFiles(
  files: Files,
  planFolder: string,
  preloadedStatus?: PlanStatus,
): Promise<OwnerInboxSnapshot | Failure>;
export async function readPlanInboxFromFiles(
  files: Files,
  planFolder: string,
  preloadedStatus?: PlanStatus,
): Promise<OwnerInboxSnapshot | Failure> {
  const status = preloadedStatus ?? (await readStatus(files, planFolder));
  if ('error' in status) return status;

  const eligible = status.tasks.filter(
    (t) => (t.type === 'decision' || t.type === 'human') && (t.group === 'owner' || t.group === 'in-progress'),
  );

  const items = await Promise.all(
    eligible.map(async (t) => {
      const text = (await files.read(files.join(planFolder, t.file))) ?? '';
      return parseOwnerTask(text, {
        id: t.id,
        title: t.title,
        type: t.type,
        status: t.status,
        file: t.file,
        unblocks: t.unblocks,
        blockedBy: t.blocked_by,
      });
    }),
  );

  const decisions = items.filter((i) => i.kind === 'decision').length;
  const humans = items.filter((i) => i.kind === 'human').length;

  return { items, decisions, humans };
}
