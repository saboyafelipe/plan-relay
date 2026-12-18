// The History tab model: the done plans waiting to be archived and the cards of the archived ones, from their
// `SUMMARY.md`. Pure.
import type { HistoryInput } from './input';
import type { HistoryView, PlanView, SummaryScreenView } from './view';

/** The History view: the done plans of `plans` (to archive) and the archived plans of `history`, latest `Archived:` first. */
export function historyView(plans: readonly PlanView[], history: readonly HistoryInput[]): HistoryView {
  void plans;
  void history;
  return { toArchive: [], archived: [] };
}

/** The summary screen of the archived plan in `folder`; `undefined` when it is not in `history`. */
export function summaryScreenView(history: readonly HistoryInput[], folder: string): SummaryScreenView | undefined {
  void history;
  void folder;
  return undefined;
}
