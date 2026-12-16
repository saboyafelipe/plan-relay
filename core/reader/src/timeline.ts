// The timeline of a plan, `notes/timeline.tsv` (core/contract/contract.md, «The timeline»): one event per
// line, five tab-separated fields, `-` for an empty one; lines out of shape are skipped, and the order is
// the order of the file.

import type { TimelineEvent } from './contract';
import type { Files } from './files';

/** The events of a timeline text, in file order; malformed lines and unknown kinds are skipped. */
export function parseTimeline(text: string): TimelineEvent[] {
  void text;
  throw new Error('parseTimeline is not implemented yet');
}

/** The timeline of the plan in `planFolder`; a missing file is an empty timeline. */
export function readPlanTimelineFromFiles(files: Files, planFolder: string): Promise<TimelineEvent[]> {
  void files;
  void planFolder;
  return Promise.reject(new Error('readPlanTimelineFromFiles is not implemented yet'));
}

/** The events whose `tasks` cite `id`, in order: the history of one task. */
export function timelineOfTask(events: readonly TimelineEvent[], id: string): TimelineEvent[] {
  void events;
  void id;
  throw new Error('timelineOfTask is not implemented yet');
}
