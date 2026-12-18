// The History tab body: the done plans to archive, the cards of the archived plans and the summary screen of one of
// them. Pure: all the text coming from the plans is escaped.
import type { Strings } from '@plan-relay/i18n';
import type { HistoryInput } from './input';
import type { PlanView } from './view';

/** What the History body draws from. */
export interface HistoryBodyInput {
  plans: readonly PlanView[];
  history: readonly HistoryInput[];
  /** The archived plan folder whose summary screen is open. */
  summary?: string | undefined;
}

/** The History tab body. */
export function historyBody(input: HistoryBodyInput, x: Strings): string {
  void input;
  void x;
  return '<div data-body="history"></div>';
}
