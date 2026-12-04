// Pure, browser-safe mutations for resolving `decision` and updating/closing `human` tasks
// in the Owner Inbox, conforming to contract 1 (`Status: done`, `Finished: <UTC>`, `## Done when`,
// `## Log`, `spec/decisions.md` in `full` plans and `PLAN.md` in `lean` plans).
import { stringsFor, type Strings } from '@plan-relay/i18n';
import type { TaskTexts } from './edit';
import { isValidReason, normalizeReason, type GraphTask } from './give-up';
import { parseDecisionDetails } from './inbox';
import { readHeader } from './status';

export interface InboxGraphTask extends GraphTask {
  type: string;
  started?: string | null;
}

export interface InboxPlanContext {
  name: string;
  language: string;
  profile: string;
  tasks: readonly InboxGraphTask[];
}

export type InboxRefusalKey =
  | 'task.notFound'
  | 'task.ambiguousId'
  | 'task.stillWaiting'
  | 'inbox.wrongType'
  | 'inbox.notActionableStatus'
  | 'inbox.invalidChoice'
  | 'inbox.invalidReason'
  | 'inbox.invalidChecklistIndex'
  | 'inbox.checklistIncomplete'
  | 'inbox.noChanges';

export interface InboxRefusal {
  key: InboxRefusalKey;
  args: string[];
}

export interface ResolveDecisionInput {
  optionId?: string | undefined;
  customChoice?: string | undefined;
  choice?: string | undefined;
  reason?: string | undefined;
}

export type DecisionResolveResult =
  | {
      files: Map<string, string>;
      decisionId: string;
      targetFile: string;
      choice: string;
      reason: string;
      finished: string;
    }
  | { refusal: InboxRefusal };

export interface HumanCheckUpdate {
  index: number;
  checked: boolean;
}

export interface UpdateHumanInput {
  checks?: readonly HumanCheckUpdate[] | undefined;
  note?: string | undefined;
  close?: boolean | undefined;
}

export type HumanUpdateResult =
  | {
      files: Map<string, string>;
      checkedCount: number;
      totalCount: number;
      closed: boolean;
      finished: string | null;
    }
  | { refusal: InboxRefusal };

const BLANK_RE = /^[ \t]*$/;
const DONE_WHEN_HEADING_RE = /^##[ \t]+Done\s+when\b/i;
const SECTION_BOUNDARY_RE = /^##?[ \t]/;
const CHECKBOX_LINE_RE = /^([ \t]*)([-*])[ \t]+\[([ xX])\]([ \t]+.*)$/;
const STARTED_OR_FINISHED_RE = /^(Started|Finished):/;
const DECISIONS_SECTION_RE = /^##[ \t]+(?:Decis\u00f5es|Decisions)\b/i;
const OUT_OF_SCOPE_SECTION_RE = /^##[ \t]+(?:Fora\s+\x64e\s+escopo|Out\s+of\s+scope)\b/i;
const DECISION_NUM_RE = /^##[ \t]+D(\d+)\b/;
const CLEAR_NEXT_STEP = `${['Next', 'step:'].join(' ')} \u2014`;

function formatUtcStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const mo = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const h = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  return `${y}-${mo}-${d}T${h}:${mi}Z`;
}

function formatUtcDate(date: Date): string {
  return formatUtcStamp(date).slice(0, 10);
}

function isCrlf(text: string): boolean {
  return (text.split('\n')[0] ?? '').endsWith('\r');
}

function toLfLines(text: string): string[] {
  return text.replace(/\r$/gm, '').split('\n');
}

function applyEol(lfText: string, crlf: boolean): string {
  return crlf ? lfText.replace(/\n/g, '\r\n') : lfText;
}

function lastHeaderValue(lines: readonly string[], key: string): string | undefined {
  let value: string | undefined;
  for (const line of lines) {
    if (line.startsWith('# ')) break;
    if (line.startsWith(`${key}:`)) {
      value = line.slice(key.length + 1).replace(/^[ \t]*/, '');
    }
  }
  return value;
}

/**
 * Rewrites a task header to `Status: done`, preserving any last `Started:` value and setting
 * `Finished: <nowUtc>` right after the last `Status:` line, matching `task.sh close`.
 */
function rewriteHeaderClose(text: string, nowUtc: string): string {
  const crlf = isCrlf(text);
  const all = toLfLines(text);
  let title = all.findIndex((l) => l.startsWith('# '));
  if (title < 0) title = all.length;

  let statusLine = -1;
  for (let i = 0; i < title; i++) {
    if ((all[i] ?? '').startsWith('Status:')) statusLine = i;
  }

  const oldStarted = lastHeaderValue(all, 'Started');
  const inserted: string[] = [];
  if (oldStarted) inserted.push(`Started: ${oldStarted}`);
  inserted.push(`Finished: ${nowUtc}`);

  const out: string[] = [];
  if (statusLine < 0) out.push('Status: done', ...inserted);
  all.forEach((line, i) => {
    if (i === statusLine) out.push('Status: done', ...inserted);
    else if (i >= title || !STARTED_OR_FINISHED_RE.test(line)) out.push(line);
  });
  return applyEol(out.join('\n'), crlf);
}

/**
 * Appends a heading/bullet entry block to the `## Log` section (creating `## Log` if missing),
 * preserving existing CRLF/LF line endings and ending with a single line break.
 */
function appendLogBlock(text: string, entries: readonly string[]): string {
  if (entries.length === 0) return text;
  const crlf = isCrlf(text);
  const lines = toLfLines(text);
  if (lines[lines.length - 1] === '') lines.pop();

  const title = lines.findIndex((l) => l.startsWith('# '));
  const start = lines.findIndex((l, i) => i > title && l === '## Log');
  if (start < 0) {
    while (lines.length > 0 && BLANK_RE.test(lines[lines.length - 1] ?? '')) lines.pop();
    lines.push('', '## Log', '', ...entries);
  } else {
    let end = start + 1;
    while (end < lines.length && !(lines[end] ?? '').startsWith('# ') && !(lines[end] ?? '').startsWith('## ')) {
      end++;
    }
    let last = end - 1;
    while (last > start && BLANK_RE.test(lines[last] ?? '')) last--;
    if (last === start) {
      lines.splice(start + 1, 0, '', ...entries);
    } else {
      lines.splice(last + 1, 0, '', ...entries);
    }
  }
  return applyEol(lines.join('\n') + '\n', crlf);
}

interface DoneWhenUpdateResult {
  text: string;
  checkedCount: number;
  totalCount: number;
  uncheckedTopLevelCount: number;
}

function updateDoneWhenCheckboxes(
  text: string,
  updateMap: ReadonlyMap<number, boolean> | 'checkAll',
): DoneWhenUpdateResult | { invalidIndex: number } {
  const crlf = isCrlf(text);
  const lines = toLfLines(text);
  const title = lines.findIndex((l) => l.startsWith('# '));
  const bodyStart = title >= 0 ? title + 1 : 0;

  let inDoneWhen = false;
  let index = 0;
  let checkedCount = 0;
  let totalCount = 0;
  let uncheckedTopLevelCount = 0;
  const checkboxLines: number[] = [];

  for (let i = bodyStart; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (DONE_WHEN_HEADING_RE.test(line)) {
      inDoneWhen = true;
      continue;
    }
    if (inDoneWhen && SECTION_BOUNDARY_RE.test(line)) {
      inDoneWhen = false;
      continue;
    }
    if (!inDoneWhen) continue;

    const match = CHECKBOX_LINE_RE.exec(line);
    if (!match) continue;

    checkboxLines.push(i);
    const currentIndex = index;
    index++;
    const indent = match[1]!;
    const bullet = match[2]!;
    const wasChecked = match[3]!.toLowerCase() === 'x';
    const tail = match[4]!;

    const nextChecked = updateMap === 'checkAll' ? true : (updateMap.get(currentIndex) ?? wasChecked);
    lines[i] = `${indent}${bullet} [${nextChecked ? 'x' : ' '}]${tail}`;
    totalCount++;
    if (nextChecked) checkedCount++;
    else if (indent.length === 0) uncheckedTopLevelCount++;
  }

  if (updateMap !== 'checkAll') {
    for (const requested of updateMap.keys()) {
      if (!Number.isInteger(requested) || requested < 0 || requested >= checkboxLines.length) {
        return { invalidIndex: requested };
      }
    }
  }

  return {
    text: applyEol(lines.join('\n'), crlf),
    checkedCount,
    totalCount,
    uncheckedTopLevelCount,
  };
}

function validateActionableTask(
  tasks: readonly InboxGraphTask[],
  texts: TaskTexts,
  id: string,
  expectedType: 'decision' | 'human',
): { task: InboxGraphTask; text: string } | { refusal: InboxRefusal } {
  const matching = tasks.filter((t) => t.id === id);
  const task = matching[0];
  if (!task) return { refusal: { key: 'task.notFound', args: [id] } };
  if (matching.length > 1) {
    return { refusal: { key: 'task.ambiguousId', args: [id, matching.map((t) => t.file).join(', ')] } };
  }
  if (task.type !== expectedType) {
    return { refusal: { key: 'inbox.wrongType', args: [id, task.type, expectedType] } };
  }
  if (task.status !== 'ready' && task.status !== 'in-progress') {
    return { refusal: { key: 'inbox.notActionableStatus', args: [id, task.status] } };
  }

  const waiting: string[] = [];
  for (const blockerId of task.blocked_by) {
    const blockerMatches = tasks.filter((t) => t.id === blockerId);
    if (blockerMatches.length !== 1 || blockerMatches[0]!.status !== 'done') {
      waiting.push(blockerId);
    }
  }
  if (waiting.length > 0) {
    return { refusal: { key: 'task.stillWaiting', args: [id, waiting.map((b) => ` ${b}`).join('')] } };
  }

  const text = texts.get(task.file);
  if (text === undefined) throw new Error(`edit: ${task.file}`);
  return { task, text };
}

function formatOptionChoice(label: string, description: string): string {
  const cleanLabel = label.trim();
  const cleanDesc = description.trim();
  if (!cleanDesc || cleanDesc === cleanLabel || cleanDesc.startsWith(cleanLabel)) {
    return cleanDesc || cleanLabel;
  }
  return `${cleanLabel} \u2014 ${cleanDesc}`;
}

function appendDecisionToFullFile(
  existingText: string | undefined,
  planName: string,
  task: InboxGraphTask,
  choice: string,
  reason: string,
  dateStr: string,
  strings: Strings,
): { decisionId: string; content: string } {
  const crlf = existingText !== undefined && existingText.length > 0 ? isCrlf(existingText) : false;
  const baseLines =
    existingText !== undefined && !BLANK_RE.test(existingText)
      ? toLfLines(existingText)
      : [`# ${strings.t('inbox.decisionsDocTitle', planName)}`, ''];

  let maxNum = 0;
  for (const line of baseLines) {
    const m = DECISION_NUM_RE.exec(line);
    if (m?.[1]) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  const decisionId = `D${String(maxNum + 1).padStart(2, '0')}`;

  while (baseLines.length > 0 && BLANK_RE.test(baseLines[baseLines.length - 1] ?? '')) baseLines.pop();
  const entry = [
    `## ${decisionId} \u2014 ${task.title} (${dateStr})`,
    `- **Task:** ${task.id}`,
    `- **${strings.t('inbox.decisionChoiceLabel')}:** ${choice}`,
    `- **${strings.t('inbox.decisionReasonLabel')}:** ${reason}`,
  ];
  const out = [...baseLines, '', ...entry, ''].join('\n');
  return { decisionId, content: applyEol(out, crlf) };
}

function appendDecisionToLeanPlan(
  existingText: string | undefined,
  planName: string,
  task: InboxGraphTask,
  choice: string,
  reason: string,
  dateStr: string,
  strings: Strings,
): string {
  const crlf = existingText !== undefined && existingText.length > 0 ? isCrlf(existingText) : false;
  const entry = [
    `### ${task.id} \u2014 ${task.title} (${dateStr})`,
    `- **${strings.t('inbox.decisionChoiceLabel')}:** ${choice}`,
    `- **${strings.t('inbox.decisionReasonLabel')}:** ${reason}`,
  ];

  if (existingText === undefined || BLANK_RE.test(existingText)) {
    const created = [`# ${planName}`, '', `## ${strings.t('inbox.decisionsHeading')}`, '', ...entry, ''].join('\n');
    return applyEol(created, crlf);
  }

  const lines = toLfLines(existingText);
  if (lines[lines.length - 1] === '') lines.pop();

  const secStart = lines.findIndex((l) => DECISIONS_SECTION_RE.test(l));
  if (secStart >= 0) {
    let secEnd = secStart + 1;
    while (secEnd < lines.length && !/^##[ \t]/.test(lines[secEnd] ?? '')) secEnd++;
    let last = secEnd - 1;
    while (last > secStart && BLANK_RE.test(lines[last] ?? '')) last--;
    if (last === secStart) {
      lines.splice(secStart + 1, 0, '', ...entry);
    } else {
      lines.splice(last + 1, 0, '', ...entry);
    }
    return applyEol(lines.join('\n') + '\n', crlf);
  }

  const outOfScopeIdx = lines.findIndex((l) => OUT_OF_SCOPE_SECTION_RE.test(l));
  const sectionBlock = [`## ${strings.t('inbox.decisionsHeading')}`, '', ...entry];
  if (outOfScopeIdx >= 0) {
    let insertAt = outOfScopeIdx;
    while (insertAt > 0 && BLANK_RE.test(lines[insertAt - 1] ?? '')) insertAt--;
    lines.splice(insertAt, 0, '', ...sectionBlock, '');
  } else {
    while (lines.length > 0 && BLANK_RE.test(lines[lines.length - 1] ?? '')) lines.pop();
    lines.push('', ...sectionBlock);
  }
  return applyEol(lines.join('\n') + '\n', crlf);
}

/**
 * Pure mutation resolving an actionable `decision` task: records the choice & reason in `spec/decisions.md`
 * (or `PLAN.md` for `lean` plans), marks `## Done when` items checked, appends a `## Log` entry, and closes the task.
 */
export function resolveDecision(
  plan: InboxPlanContext,
  texts: TaskTexts,
  id: string,
  input: ResolveDecisionInput,
  now: Date = new Date(),
): DecisionResolveResult {
  const checked = validateActionableTask(plan.tasks, texts, id, 'decision');
  if ('refusal' in checked) return checked;

  const { task, text: taskText } = checked;
  const strings = stringsFor(plan.language);
  const details = parseDecisionDetails(taskText);

  let selectedOption = input.optionId ? details.options.find((o) => o.id === input.optionId) : undefined;
  if (input.optionId !== undefined && !selectedOption) {
    return { refusal: { key: 'inbox.invalidChoice', args: [] } };
  }

  let choice: string;
  if (selectedOption) {
    choice = formatOptionChoice(selectedOption.label, selectedOption.description);
  } else {
    const rawCustom = (input.customChoice ?? input.choice ?? '').trim();
    if (!rawCustom) {
      return { refusal: { key: 'inbox.invalidChoice', args: [] } };
    }
    if (!input.customChoice && input.choice) {
      const matched = details.options.find((o) => o.id === rawCustom || o.label.toLowerCase() === rawCustom.toLowerCase());
      if (matched) selectedOption = matched;
    }
    if (selectedOption) {
      choice = formatOptionChoice(selectedOption.label, selectedOption.description);
    } else {
      if (!isValidReason(rawCustom)) {
        return { refusal: { key: 'inbox.invalidChoice', args: [] } };
      }
      choice = normalizeReason(rawCustom);
    }
  }

  let reason: string;
  if (input.reason !== undefined && input.reason.trim().length > 0) {
    if (!isValidReason(input.reason)) {
      return { refusal: { key: 'inbox.invalidReason', args: [] } };
    }
    reason = normalizeReason(input.reason);
  } else {
    reason = selectedOption?.consequence ?? selectedOption?.description ?? strings.t('inbox.defaultDecisionReason');
  }

  const nowUtc = formatUtcStamp(now);
  const dateStr = formatUtcDate(now);
  const isLean = plan.profile.toLowerCase() === 'lean';
  const targetFile = isLean ? 'PLAN.md' : 'spec/decisions.md';

  let decisionId: string;
  let updatedDecisionsText: string;
  if (isLean) {
    decisionId = task.id;
    updatedDecisionsText = appendDecisionToLeanPlan(texts.get('PLAN.md'), plan.name, task, choice, reason, dateStr, strings);
  } else {
    const res = appendDecisionToFullFile(texts.get('spec/decisions.md'), plan.name, task, choice, reason, dateStr, strings);
    decisionId = res.decisionId;
    updatedDecisionsText = res.content;
  }

  const header = readHeader(taskText);
  const checkedDoneWhen = updateDoneWhenCheckboxes(taskText, 'checkAll');
  /* v8 ignore next -- checkAll never triggers invalidIndex */
  if ('invalidIndex' in checkedDoneWhen)
    return { refusal: { key: 'inbox.invalidChecklistIndex', args: [String(checkedDoneWhen.invalidIndex), id] } };

  const closedHeader = rewriteHeaderClose(checkedDoneWhen.text, nowUtc);
  const logLines = [
    `### ${strings.t('inbox.logHeader', dateStr)}`,
    `- ${strings.t('inbox.logDecisionDone', targetFile, decisionId, choice)}`,
    `- ${strings.t('inbox.logDecisionChoice', choice, reason)}`,
  ];
  if (header.next_step !== null && header.next_step !== '\u2014') {
    logLines.push(`- ${CLEAR_NEXT_STEP}`);
  }
  const finalTaskText = appendLogBlock(closedHeader, logLines);

  return {
    files: new Map<string, string>([
      [targetFile, updatedDecisionsText],
      [task.file, finalTaskText],
    ]),
    decisionId,
    targetFile,
    choice,
    reason,
    finished: nowUtc,
  };
}

/**
 * Pure mutation updating `## Done when` checkboxes of an actionable `human` task, logging notes/progress,
 * and closing (`Status: done`, `Finished: <UTC>`) when requested or when all top-level items are checked.
 */
export function updateHuman(
  plan: InboxPlanContext,
  texts: TaskTexts,
  id: string,
  input: UpdateHumanInput,
  now: Date = new Date(),
): HumanUpdateResult {
  const checked = validateActionableTask(plan.tasks, texts, id, 'human');
  if ('refusal' in checked) return checked;

  const { task, text: taskText } = checked;
  const strings = stringsFor(plan.language);

  const updates = input.checks ?? [];
  const rawNote = input.note?.trim() ?? '';
  if (rawNote.length > 0 && !isValidReason(rawNote)) {
    return { refusal: { key: 'inbox.invalidReason', args: [] } };
  }
  const cleanNote = rawNote.length > 0 ? normalizeReason(rawNote) : '';

  if (updates.length === 0 && cleanNote === '' && input.close === false) {
    return { refusal: { key: 'inbox.noChanges', args: [id] } };
  }

  const updateMap = new Map<number, boolean>();
  for (const item of updates) {
    updateMap.set(item.index, item.checked);
  }

  const updatedBoxes = updateDoneWhenCheckboxes(taskText, updateMap);
  if ('invalidIndex' in updatedBoxes) {
    return { refusal: { key: 'inbox.invalidChecklistIndex', args: [String(updatedBoxes.invalidIndex), id] } };
  }

  const shouldClose =
    input.close === true ||
    (input.close === undefined && updatedBoxes.uncheckedTopLevelCount === 0 && (updatedBoxes.totalCount > 0 || cleanNote.length > 0));

  if (input.close === true && updatedBoxes.uncheckedTopLevelCount > 0) {
    return { refusal: { key: 'inbox.checklistIncomplete', args: [id, String(updatedBoxes.uncheckedTopLevelCount)] } };
  }

  if (updates.length === 0 && cleanNote === '' && !shouldClose) {
    return { refusal: { key: 'inbox.noChanges', args: [id] } };
  }

  const dateStr = formatUtcDate(now);
  const nowUtc = formatUtcStamp(now);
  const header = readHeader(taskText);

  let nextText = updatedBoxes.text;
  if (shouldClose) {
    nextText = rewriteHeaderClose(nextText, nowUtc);
    const doneEntry = cleanNote
      ? strings.t('inbox.logHumanDoneNote', updatedBoxes.checkedCount, updatedBoxes.totalCount, cleanNote)
      : strings.t('inbox.logHumanDone', updatedBoxes.checkedCount, updatedBoxes.totalCount);
    const logLines = [`### ${strings.t('inbox.logHeader', dateStr)}`, `- ${doneEntry}`];
    if (header.next_step !== null && header.next_step !== '\u2014') {
      logLines.push(`- ${CLEAR_NEXT_STEP}`);
    }
    nextText = appendLogBlock(nextText, logLines);
  } else if (cleanNote) {
    const progressEntry = strings.t('inbox.logHumanProgressNote', updatedBoxes.checkedCount, updatedBoxes.totalCount, cleanNote);
    nextText = appendLogBlock(nextText, [`### ${strings.t('inbox.logHeader', dateStr)}`, `- ${progressEntry}`]);
  }

  return {
    files: new Map<string, string>([[task.file, nextText]]),
    checkedCount: updatedBoxes.checkedCount,
    totalCount: updatedBoxes.totalCount,
    closed: shouldClose,
    finished: shouldClose ? nowUtc : null,
  };
}
