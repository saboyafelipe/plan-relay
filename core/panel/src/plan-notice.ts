// The warning before a plan is deleted, shared by every host that deletes one (the editor panel and the agent's own
// pane), so the text and the rule for the strong warning have one source. Pure.
import { stringsFor, type Strings } from '@plan-relay/i18n';

/** What matters about a plan's state before deleting it. */
export interface RunningWork {
  running: number;
  runOpen: boolean;
}

export interface PlanNotice {
  /** Work is running (or unknown): the warning must say so. */
  strong: boolean;
  text: string;
  detail: string;
}

function tasks(n: number, t: Strings['t']): string {
  return n === 1 ? t('notice.oneTask') : t('notice.tasks', n);
}

/**
 * The text before deleting a plan, for "Create tasks" of a `.md` that already produced a plan (`map`) or for "Delete"
 * on the card (`delete`). Strong when there are tasks in progress, an autopilot run open, or when the state was not
 * read. `trash` says where the plan goes; by default, the system trash.
 */
export function planNotice(
  name: string,
  action: 'map' | 'delete',
  status: RunningWork | undefined,
  strings: Strings = stringsFor(),
  trash: string = strings.t('notice.trash', name),
): PlanNotice {
  const { t } = strings;
  const text = action === 'map' ? t('notice.alreadyHasPlan', name) : t('notice.deletePlan', name);
  if (status === undefined) return { strong: true, text, detail: t('notice.statusUnreadable', trash) };
  const running: string[] = [];
  if (status.running > 0) running.push(tasks(status.running, t));
  if (status.runOpen) running.push(t('notice.runOpen'));
  if (running.length === 0) return { strong: false, text, detail: trash };
  const list = running.length === 1 ? (running[0] ?? '') : t('notice.and', running[0] ?? '', running[1] ?? '');
  return { strong: true, text, detail: t('notice.workRunning', list, trash) };
}
