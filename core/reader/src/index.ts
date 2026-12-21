// core/reader: discovers the plans of a workspace and computes the status without running sh.
// It depends on no host: no editor API here.
// File access comes from outside (`Files`); `node.ts` brings the Node one for whoever runs on it.

export const PACKAGE_NAME = 'reader' as const;

export type { Files, Entry } from './files';
export { errorMessage, isRecord } from './util';
export * from './contract';
export { discover, type DiscoveredPlan } from './discover';
export {
  discoverIdeas,
  formatIdeaDate,
  formatIdeaMarkdown,
  isValidIdeaSlug,
  normalizeIdeaQuestions,
  normalizeIdeaSlug,
  readIdea,
  IDEA_STATES,
  type FormatIdeaOptions,
  type IdeaState,
  type Idea,
  type DiscoveredIdea,
} from './ideas';
export { readStatus, readHeader, readStamp } from './status';
export { globCheck, globsOverlap, listsOverlap, ownsOverlap, validOwns, type GlobReason } from './owns';
export {
  environmentOf,
  findOnPath,
  generalChecks,
  type Check,
  type CheckStatus,
  type Environment,
  type EnvironmentDeps,
} from './environment';
export {
  dependents,
  isAlive,
  giveUpClosure,
  reopenClosure,
  isValidReason,
  normalizeReason,
  canCancel,
  cancelRefusal,
  type RefusalKey,
  type GiveUpPreview,
  type GiveUpFall,
  type Refusal,
  type GraphTask,
} from './give-up';
export { appendToLog, cancel, giveUp, rewriteHeader, reopen, type LogKey, type Write, type EditResult, type TaskTexts } from './edit';
export {
  compareRunLogNames,
  minutesBetweenIsoUtc,
  parseRunJournal,
  parseRunLogFilename,
  readPlanJournalsFromFiles,
  readPlanTelemetryFromFiles,
  summarizeRunTelemetry,
  type AutopilotDecision,
  type ConversationLink,
  type DecisionMode,
  type DecisionReviewStatus,
  type EscalationMetrics,
  type JournalCancelledTask,
  type JournalClosing,
  type JournalCommit,
  type JournalEscalation,
  type JournalPreflight,
  type JournalTaskEntry,
  type JournalWave,
  type ModelCounts,
  type ParsedRunJournal,
  type PendingPushSummary,
  type PlanTelemetrySnapshot,
  type ProgressSnapshot,
  type ReadJournalsResult,
  type RunResultCode,
  type RunTelemetry,
  type ShareConflict,
  type TaskDurationMetric,
  type RunMode,
  type TelemetryTaskInput,
  type TierCounts,
  type WaveDurationMetric,
  type WorkspaceMode,
} from './journal';
export { parseTimeline, readPlanTimelineFromFiles, timelineOfTask } from './timeline';
export { parseSummary, readPlanSummaryFromFiles, summarizePlan, summaryNarrative, type PlanSummaryInput } from './summary';
export {
  buildPlanGraph,
  type BuildPlanGraphOptions,
  type GraphNode,
  type GraphPhaseGroup,
  type PlanGraph,
  type PlanGraphSource,
} from './graph';
export {
  parseDecisionDetails,
  parseGoal,
  parseHumanDetails,
  parseOwnerTask,
  readPlanInboxFromFiles,
  type DecisionOption,
  type DecisionTaskDetails,
  type HumanChecklistItem,
  type HumanTaskDetails,
  type OwnerInboxItem,
  type OwnerInboxSnapshot,
  type OwnerTaskKind,
} from './inbox';
export {
  resolveDecision,
  updateHuman,
  type DecisionResolveResult,
  type HumanCheckUpdate,
  type HumanUpdateResult,
  type InboxGraphTask,
  type InboxPlanContext,
  type InboxRefusal,
  type InboxRefusalKey,
  type ResolveDecisionInput,
  type UpdateHumanInput,
} from './inbox-edit';
