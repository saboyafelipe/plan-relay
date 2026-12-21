// The History tab model: the done plans waiting to be archived and the cards of the archived ones, from their
// `SUMMARY.md`. Pure.
import { minutesBetween } from './duration';
import type { HistoryInput } from './input';
import type { HistoryCardView, HistoryView, PlanView, SummaryScreenView } from './view';
import { planStateOfView } from './view';

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The card of one archived plan; a plan without readable data gets an empty card under its own name. */
function cardOf(h: HistoryInput): HistoryCardView {
  const s = h.summary;
  return {
    id: h.folder,
    name: h.name,
    started: s?.started ?? null,
    finished: s?.finished ?? null,
    archived: s?.archived ?? null,
    duration: s ? minutesBetween(s.started, s.finished) : null,
    tasksDone: s?.tasksDone ?? 0,
    tasksCancelled: s?.tasksCancelled ?? 0,
    tasksAbandoned: s?.tasksAbandoned ?? 0,
    subtasks: s?.subtasks ?? 0,
    escalations: s?.escalations ?? 0,
    runs: s?.runs ?? 0,
    tokens: s?.tokens ?? 0,
    pr: s?.pr ?? null,
    phases: (s?.phases ?? []).map((f) => ({ phase: f.phase, started: f.started, finished: f.finished })),
  };
}

/** The History view: the done plans of `plans` (to archive) and the archived plans of `history`, latest `Archived:` first. */
export function historyView(plans: readonly PlanView[], history: readonly HistoryInput[]): HistoryView {
  const toArchive = plans.filter((p) => planStateOfView(p) === 'done').sort(byName);
  const archived = history.map(cardOf).sort((a, b) => {
    if (a.archived !== null && b.archived !== null && a.archived !== b.archived) return a.archived < b.archived ? 1 : -1;
    if (a.archived === null && b.archived !== null) return 1;
    if (a.archived !== null && b.archived === null) return -1;
    return byName(a, b);
  });
  return { toArchive, archived };
}

/** The summary screen of the archived plan in `folder`; `undefined` when it is not in `history`. */
export function summaryScreenView(history: readonly HistoryInput[], folder: string): SummaryScreenView | undefined {
  const h = history.find((e) => e.folder === folder);
  return h ? { card: cardOf(h), narrative: h.narrative } : undefined;
}

/** One phase of the band: where it starts and how wide it is, in percent of the plan duration. */
export interface PhaseBar {
  phase: number;
  /** `Phase <n>:` start and end, as written. */
  started: string;
  finished: string;
  left: number;
  width: number;
}

const round = (n: number): number => Math.round(n * 100) / 100;

/**
 * The band of the phases over the plan duration. Empty without a duration (or a zero one) and without phases; a phase
 * outside the plan range is clamped into it, and one of zero duration has width 0.
 */
export function phaseBand(card: Pick<HistoryCardView, 'started' | 'finished' | 'phases'>): PhaseBar[] {
  const total = minutesBetween(card.started, card.finished);
  if (total === null || total <= 0) return [];
  const bars: PhaseBar[] = [];
  for (const f of card.phases) {
    const from = minutesBetween(card.started, f.started);
    const to = minutesBetween(card.started, f.finished);
    if (from === null || to === null) continue;
    const left = Math.min(100, (from / total) * 100);
    const width = Math.max(0, Math.min(100 - left, ((to - from) / total) * 100));
    bars.push({ phase: f.phase, started: f.started, finished: f.finished, left: round(left), width: round(width) });
  }
  return bars;
}
