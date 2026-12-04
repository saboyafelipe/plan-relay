// The owner inbox of each plan read: the `decision` and `human` tasks waiting on the owner, through the reader's
// `readPlanInboxFromFiles` on the status already read, so only the files of those open tasks are read again. One
// plan's failure stays that plan's, and the inbox of the others is read.
import type { Strings } from '@plan-relay/i18n';
import { errorText, ownerInboxView, type OwnerInboxView } from '@plan-relay/panel/model';
import {
  errorMessage,
  readerError,
  readPlanInboxFromFiles,
  type Files,
  type OwnerInboxItem,
  type PlanStatus,
  type ReaderError,
} from '@plan-relay/reader';

interface Base {
  name: string;
  folder: string;
}

/** A plan's inbox as read: its items, or the error that kept the plan or its inbox from being read. */
export type PlanInbox = (Base & { items: OwnerInboxItem[] }) | (Base & { error: ReaderError });

/** A plan whose inbox could not be read, with the error in the reader's language. */
export interface InboxPlanError {
  id: string;
  name: string;
  error: string;
}

/** What the Inbox tab draws: one view per plan read (empty ones included), the plans in error, and the totals. */
export interface InboxMessage {
  views: OwnerInboxView[];
  errors: InboxPlanError[];
  total: number;
  decisions: number;
  humans: number;
}

/** The inbox of a plan whose status was read; never rejects. */
export async function readInbox(files: Files, base: Base, status: PlanStatus): Promise<PlanInbox> {
  try {
    const { items } = await readPlanInboxFromFiles(files, base.folder, status);
    return { ...base, items };
  } catch (e) {
    // The file system's message goes as an argument, untranslated.
    return { ...base, error: readerError('exception', errorMessage(e)) };
  }
}

/** The Inbox tab's data from the inbox of each plan, in the language of `strings`. */
export function inboxMessage(inboxes: readonly PlanInbox[], strings: Strings): InboxMessage {
  const views: OwnerInboxView[] = [];
  const errors: InboxPlanError[] = [];
  for (const p of inboxes) {
    if ('error' in p) errors.push({ id: p.folder, name: p.name, error: errorText(p.error, strings) });
    else views.push(ownerInboxView(p.folder, p.name, p.items, strings));
  }
  const sum = (pick: (v: OwnerInboxView) => number) => views.reduce((n, v) => n + pick(v), 0);
  return { views, errors, total: sum((v) => v.total), decisions: sum((v) => v.decisions), humans: sum((v) => v.humans) };
}
