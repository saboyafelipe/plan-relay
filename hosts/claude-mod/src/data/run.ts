// The review of each plan's last autopilot run, from its newest `notes/run-*.md` journal: only that one file is read (and
// parsed) per plan, not every journal the reader's `readPlanJournalsFromFiles` would go through. A plan with no journal,
// or one that cannot be read, has no review; a journal never makes a reading fail.
import type { Strings } from '@plan-relay/i18n';
import { runJournalReviewView, type RunJournalReviewView } from '@plan-relay/panel/model';
import {
  compareRunLogNames,
  parseRunJournal,
  parseRunLogFilename,
  type Files,
  type JournalEscalation,
  type ParsedRunJournal,
  type RunResultCode,
} from '@plan-relay/reader';

/** A plan's newest journal as read, keyed by the plan's folder; `null` when there is none. */
export interface PlanRun {
  folder: string;
  journal: ParsedRunJournal | null;
}

/** One task's execution in the run: its result, in words, and the tier and model it ran on. */
export interface RunTaskRow {
  taskId: string;
  result: RunResultCode;
  resultLabel: string;
  tier: string | null;
  model: string | null;
}

/** A task the run escalated, with what the journal said about it. */
export interface RunEscalationRow {
  taskId: string;
  text: string;
}

/** What a plan's «Last run» section draws. */
export interface RunReview {
  view: RunJournalReviewView;
  tasks: RunTaskRow[];
  escalations: RunEscalationRow[];
}

/** The review of each plan that has a journal, by the plan's folder. */
export type RunMessage = ReadonlyMap<string, RunReview>;

/** The newest `notes/run-*.md` of `planFolder`, parsed; `null` for none or an unreadable one. Never rejects. */
export async function readLatestJournal(files: Files, planFolder: string): Promise<ParsedRunJournal | null> {
  try {
    const notes = files.join(planFolder, 'notes');
    const names = ((await files.list(notes)) ?? [])
      .filter((e) => !e.directory && parseRunLogFilename(e.name) !== null)
      .map((e) => e.name)
      .sort(compareRunLogNames);
    const latest = names.at(-1);
    if (latest === undefined) return null;
    const text = await files.read(files.join(notes, latest));
    return text === undefined ? null : parseRunJournal(text, `notes/${latest}`);
  } catch {
    return null;
  }
}

function escalationText(e: JournalEscalation): string {
  const tiers = e.fromTier !== null && e.toTier !== null ? `${e.fromTier} → ${e.toTier}` : '';
  const text = [tiers, e.reason ?? ''].filter((part) => part !== '').join(' · ');
  return text === '' ? e.raw : text;
}

/** The review of a journal, in the language of `strings`. */
export function runReview(journal: ParsedRunJournal, strings: Strings): RunReview {
  // `runJournalReviewView` only returns null for a null journal.
  const view = runJournalReviewView(journal, strings) as RunJournalReviewView;
  return {
    view,
    tasks: journal.entries.map((e) => ({
      taskId: e.taskId,
      result: e.result,
      resultLabel: strings.t(`run.result-${e.result}`),
      tier: e.tier,
      model: e.model,
    })),
    escalations: journal.entries.flatMap((e) =>
      e.escalation?.escalated === true ? [{ taskId: e.taskId, text: escalationText(e.escalation) }] : [],
    ),
  };
}

/** The reviews of the plans read, by folder; a plan without a journal is not in it. */
export function runMessage(runs: readonly PlanRun[], strings: Strings): RunMessage {
  const out = new Map<string, RunReview>();
  for (const r of runs) if (r.journal !== null) out.set(r.folder, runReview(r.journal, strings));
  return out;
}
