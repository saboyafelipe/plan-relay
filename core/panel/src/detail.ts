// What the task detail adds to the header fields: the tokens as text and the timeline lines of one task. Pure, no DOM.
import type { Key, Strings } from '@plan-relay/i18n';
import type { TimelineEvent } from '@plan-relay/reader';

/** A token count with the thousands separator of the language («12.345» in pt-BR, «12,345» in English). */
export function formatTokens(count: number, x: Strings): string {
  return new Intl.NumberFormat(x.language).format(count);
}

/** The events of the plan timeline that cite `id`, in order (the same criterion as the reader's `timelineOfTask`). */
export function taskTimeline(events: readonly TimelineEvent[] | undefined, id: string): TimelineEvent[] {
  return (events ?? []).filter((e) => e.tasks.includes(id));
}

/** One timeline line as plain text: the time, the label of the kind and, when there is one, the `ref`. */
export function timelineLine(e: TimelineEvent, x: Strings): { time: string; kind: string; ref: string } {
  return { time: e.time, kind: x.t(`taskinfo.timeline-${e.kind}` as Key), ref: e.ref ?? '' };
}
