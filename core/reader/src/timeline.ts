// The timeline of a plan, `notes/timeline.tsv` (core/contract/contract.md, «The timeline»): one event per
// line, five tab-separated fields, `-` for an empty one; lines out of shape are skipped, and the order is
// the order of the file.

import { TIMELINE_FILE, TIMELINE_KINDS, type TimelineEvent, type TimelineKind } from './contract';
import type { Files } from './files';

const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;

function isKind(value: string): value is TimelineKind {
  return (TIMELINE_KINDS as readonly string[]).includes(value);
}

function orNull(value: string): string | null {
  return value === '-' ? null : value;
}

/** The events of a timeline text, in file order; malformed lines and unknown kinds are skipped. */
export function parseTimeline(text: string): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const fields = line.split('\t');
    if (fields.length !== 5) continue;
    const [time = '', kind = '', tasks = '', session = '', ref = ''] = fields;
    if (!TIME_RE.test(time) || !isKind(kind)) continue;
    events.push({
      time,
      kind,
      tasks: tasks === '-' ? [] : tasks.split(',').filter((id) => id !== ''),
      session: orNull(session),
      ref: orNull(ref),
    });
  }
  return events;
}

/** The timeline of the plan in `planFolder`; a missing file is an empty timeline. */
export async function readPlanTimelineFromFiles(files: Files, planFolder: string): Promise<TimelineEvent[]> {
  const text = await files.read(files.join(planFolder, ...TIMELINE_FILE.split('/')));
  return text === undefined ? [] : parseTimeline(text);
}

/** The events whose `tasks` cite `id`, in order: the history of one task. */
export function timelineOfTask(events: readonly TimelineEvent[], id: string): TimelineEvent[] {
  return events.filter((e) => e.tasks.includes(id));
}
