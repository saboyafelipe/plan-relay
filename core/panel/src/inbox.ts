// Pure, browser-safe view models and formatters for the Owner Inbox (`decision` and `human` tasks).
import { stringsFor, type Strings } from '@plan-relay/i18n';
import type { DecisionTaskDetails, OwnerInboxItem, OwnerTaskKind } from '@plan-relay/reader';

export interface InboxDecisionOptionView {
  id: string;
  label: string;
  description: string;
  cost: string | null;
  consequence: string | null;
  recommended: boolean;
}

export interface InboxDecisionView {
  prompt: string | null;
  recommendation: string | null;
  prepared: boolean;
  allowCustom: boolean;
  source: DecisionTaskDetails['source'];
  options: InboxDecisionOptionView[];
}

export interface InboxHumanChecklistItemView {
  index: number;
  text: string;
  checked: boolean;
  line: number;
  indented: boolean;
}

export interface InboxHumanView {
  goal: string | null;
  steps: string[];
  checklist: InboxHumanChecklistItemView[];
  checkedCount: number;
  totalCount: number;
  remainingCount: number;
  readyToClose: boolean;
  progressLabel: string;
}

export interface InboxTaskView {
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
  decision?: InboxDecisionView;
  human?: InboxHumanView;
}

export interface OwnerInboxView {
  planId: string;
  planName: string;
  total: number;
  decisions: number;
  humans: number;
  summaryLabel: string;
  items: InboxTaskView[];
}

/** Formats checklist progress for a `human` task in the requested UI language. */
export function checklistProgressLabel(checked: number, total: number, strings: Strings = stringsFor()): string {
  if (total > 0 && checked >= total) return strings.t('inbox.readyToClose');
  return strings.t('inbox.checklistProgress', checked, total);
}

/** Formats a summary string describing how many decisions and checklists await the owner. */
export function inboxSummaryText(view: Pick<OwnerInboxView, 'total' | 'decisions' | 'humans'>, strings: Strings = stringsFor()): string {
  if (view.total === 0) return strings.t('inbox.empty');
  return strings.t('inbox.summary', view.total, view.decisions, view.humans);
}

/** Converts parsed `OwnerInboxItem` records into localized, host-agnostic panel view models. */
export function ownerInboxView(
  planId: string,
  planName: string,
  items: readonly OwnerInboxItem[],
  strings: Strings = stringsFor(),
): OwnerInboxView {
  const mapped: InboxTaskView[] = items.map((item) => {
    const viewItem: InboxTaskView = {
      id: item.id,
      title: item.title,
      file: item.file,
      kind: item.kind,
      status: item.status,
      inProgress: item.inProgress,
      phase: item.phase,
      unblocks: item.unblocks,
      blockedBy: [...item.blockedBy],
      waitingOnOwner: item.waitingOnOwner,
    };
    if (item.decision) {
      viewItem.decision = {
        prompt: item.decision.prompt,
        recommendation: item.decision.recommendation,
        prepared: item.decision.prepared,
        allowCustom: item.decision.allowCustom,
        source: item.decision.source,
        options: item.decision.options.map((o) => ({ ...o })),
      };
    }
    if (item.human) {
      viewItem.human = {
        goal: item.human.goal,
        steps: [...item.human.steps],
        checklist: item.human.checklist.map((c) => ({ ...c })),
        checkedCount: item.human.checkedCount,
        totalCount: item.human.totalCount,
        remainingCount: item.human.remainingCount,
        readyToClose: item.human.readyToClose,
        progressLabel: checklistProgressLabel(item.human.checkedCount, item.human.totalCount, strings),
      };
    }
    return viewItem;
  });

  const decisions = mapped.filter((i) => i.kind === 'decision').length;
  const humans = mapped.filter((i) => i.kind === 'human').length;
  const total = mapped.length;

  return {
    planId,
    planName,
    total,
    decisions,
    humans,
    summaryLabel: inboxSummaryText({ total, decisions, humans }, strings),
    items: mapped,
  };
}
