// The data half of a plan summary (core/contract/contract.md, «SUMMARY.md»): worked out from the status,
// the timeline and the autopilot logs, and read back from a `SUMMARY.md` already written.

import type { Failure, PlanStatus, PlanSummaryData, TimelineEvent } from './contract';
import type { Files } from './files';
import type { ParsedRunJournal } from './journal';

/** What the summary is worked out from; `archived` and `pr` come from whoever writes it. */
export interface PlanSummaryInput {
  status: PlanStatus;
  timeline: readonly TimelineEvent[];
  journals: readonly ParsedRunJournal[];
  archived?: string | null;
  pr?: string | null;
}

/** The data of the summary of a plan, every key as the contract computes it. */
export function summarizePlan(input: PlanSummaryInput): PlanSummaryData {
  void input;
  throw new Error('summarizePlan is not implemented yet');
}

/**
 * The data half of a `SUMMARY.md` text, read by the rules of a task header (up to the first `# ` line, the
 * last of a repeated key, unknown keys ignored); null when the text has no `Plan:`.
 */
export function parseSummary(text: string): PlanSummaryData | null {
  void text;
  throw new Error('parseSummary is not implemented yet');
}

/** The data of the `SUMMARY.md` of the plan in `planFolder`, null when there is none. */
export function readPlanSummaryFromFiles(files: Files, planFolder: string): Promise<PlanSummaryData | null | Failure> {
  void files;
  void planFolder;
  return Promise.reject(new Error('readPlanSummaryFromFiles is not implemented yet'));
}
