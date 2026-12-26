// core/panel, the `./model` entry point: the view model, the filters, the state and its transitions, and the layout rules
// (which sections open, pages, the path to a task), without the HTML render and without the DOM. A host that draws the
// panel with something other than a webview reuses the same rules from here; `model.test.ts` holds the boundary.

export type {
  StatusInput,
  PhaseInput,
  TaskGroup,
  TaskTier,
  TaskInput,
  IdeaInput,
  PlanInput,
  ErrorInput,
  ErrorCodeInput,
  HistoryInput,
  PlanState,
  PlanSummaryData,
  TimelineEvent,
} from './input';
export * from './view';
export { historyView, summaryScreenView } from './history';
export { graphView } from './graph';
export { forecastView, type ForecastView } from './forecast';
export {
  EMPTY_FILTERS,
  EMPTY_NOW_FILTERS,
  EMPTY_IDEAS_FILTERS,
  termsOf,
  activeFilters,
  activeNowFilters,
  activeIdeasFilters,
  passes,
  filter,
  countByState,
  ideaPasses,
  filterIdeas,
  countIdeasByState,
  type Filters,
  type NowFilters,
  type IdeasFilters,
  type IdeaState,
} from './filter';
export * from './state';
export * from './saved';
export * from './badge';
export * from './duration';
export * from './error';
export * from './footer';
export * from './click';
export * from './types';
export * from './tabs';
export type { StatusMessage } from './messages';
export * from './layout';
export * from './confirmation-model';
export * from './prompts';
export * from './plan-notice';
export * from './inbox';
export {
  runJournalReviewView,
  type AutopilotDecisionView,
  type JournalCommitView,
  type PendingPushView,
  type RunJournalReviewView,
  type ShareConflictView,
} from './run-view';
