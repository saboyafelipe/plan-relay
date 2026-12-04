// The give-up confirmation without HTML: its data, the reply it sends, the title and the reading of a click. The page
// (confirmation.ts) draws and binds it; a host that confirms with something else reuses these.
import { stringsFor, type Strings } from '@plan-relay/i18n';
import { isValidReason, type GiveUpPreview } from '@plan-relay/reader';

export interface ConfirmationData {
  preview: GiveUpPreview;
  /** The title of each phase, by `dir`; a phase without a title shows its `dir`. */
  phases: Readonly<Record<string, string>>;
}

/** Confirmation → host. */
export type ConfirmationReply = { type: 'back' } | { type: 'abandon'; reason: string };

export function isConfirmationReply(x: unknown): x is ConfirmationReply {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const m = x as Record<string, unknown>;
  return m.type === 'back' || (m.type === 'abandon' && typeof m.reason === 'string');
}

/** The title of the tab and of the dialog: «Give up <ID> abandons 5 tasks». */
export function confirmationTitle(preview: GiveUpPreview, x: Strings = stringsFor()): string {
  const n = preview.falls.length;
  return n === 1 ? x.t('giveup.titleOnly', preview.root) : x.t('giveup.title', preview.root, n);
}

/** What a click (or Esc) answers: go back, abandon with the reason, or the refused reason (the page shows the error). */
export function replyOf(action: string | undefined, reason: string): ConfirmationReply | 'invalid-reason' | undefined {
  if (action === 'back') return { type: 'back' };
  if (action !== 'abandon') return undefined;
  return isValidReason(reason) ? { type: 'abandon', reason } : 'invalid-reason';
}
