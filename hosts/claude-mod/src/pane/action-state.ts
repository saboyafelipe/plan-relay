// The state of an action sent to the agent: «queued» while the host waits for the session to be free, then «sent» or
// «dropped» with the reason, drawn on the line of the action itself, in place of the row of buttons it was pressed from,
// until the person dismisses it. It lives in the module, like the confirmation, not in the PanelState the VS Code panel
// shares. One action at a time: the next one, or a tab change, takes the place of the one shown (the choice is recorded in
// the task's log). Every state carries a glyph and a word, so none rests on its color alone.
import type { Strings } from '@plan-relay/i18n';
import type { Report } from '../actions/prompt';
import type { Elements, RenderElement } from '../mod-api';
import { returnFocusTo } from './confirm';

export const SENT_GLYPH = '✓';
export const DROPPED_GLYPH = '✕';

interface Shown {
  /** The key of the button the action was pressed from. */
  key: string;
  phase: StateShown;
}

let current: Shown | undefined;

/**
 * The report of the action pressed from the button `key`: it shows «queued» now, and the outcome only while this action is
 * still the one shown, so a late answer never brings back what was dismissed or replaced.
 */
export function reporter(key: string, redraw: () => void): Report {
  const mine: Shown = { key, phase: { kind: 'queued' } };
  const settle = (phase: StateShown) => {
    if (current !== mine) return;
    mine.phase = phase;
    redraw();
  };
  current = mine;
  redraw();
  return { sent: () => settle({ kind: 'sent' }), dropped: (reason) => settle({ kind: 'dropped', reason }) };
}

/** Drops the state without drawing: a tab change, or a test that starts clean; the caller is about to draw. */
export function clearActionState(): void {
  current = undefined;
}

/** What the state shows: the phase and, once dropped, why. */
export type StateShown = { kind: 'queued' } | { kind: 'sent' } | { kind: 'dropped'; reason: string };

/** The line of the state: the mark and the words, and «Dismiss» at the right edge; its key is one per screen, so a screen with several lines gives each its own. */
export function stateLine(
  el: Elements,
  x: Strings,
  key: string,
  phase: StateShown,
  onDismiss: () => void,
  dismissKey = 'action-state-dismiss',
): RenderElement {
  const { Box, Text, Button, Progress } = el;
  const what =
    phase.kind === 'queued'
      ? Progress({ label: x.t('action.queued') })
      : phase.kind === 'sent'
        ? Text({ key: 'action-state-text', color: 'success', wrap: 'wrap', children: `${SENT_GLYPH} ${x.t('action.sent')}` })
        : Text({
            key: 'action-state-text',
            color: 'error',
            wrap: 'wrap',
            children: `${DROPPED_GLYPH} ${x.t('action.dropped', phase.reason)}`,
          });
  return Box({
    key: `action-state:${key}`,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 1,
    children: [
      Box({ flexGrow: 1, flexShrink: 1, children: [what] }),
      Button({ key: dismissKey, label: x.t('action.dismiss'), plain: true, autoFocus: true, onPress: onDismiss }),
    ],
  });
}

/** The line of the state when it was pressed from one of `keys`, else nothing. */
export function stateRows(c: { el: Elements; x: Strings; agent: { redraw: () => void } }, keys: readonly string[]): RenderElement[] {
  const s = current;
  if (s === undefined || !keys.includes(s.key)) return [];
  return [
    stateLine(c.el, c.x, s.key, s.phase, () => {
      if (current === s) current = undefined;
      returnFocusTo(s.key);
      c.agent.redraw();
    }),
  ];
}
