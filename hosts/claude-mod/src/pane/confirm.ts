// The inline confirmation: before an action the VS Code panel confirms in a modal, the pane's body becomes a block with
// the notice, its detail, «Go back» and the action's button. «Go back» has the focus, by an `autoFocus` on a key of its
// own per confirmation, so each new one takes it. What is being confirmed lives in the module, like the detail's trail,
// not in the PanelState the VS Code panel shares. When it ends, either way, the button that asked takes the focus back.
import type { Strings } from '@plan-relay/i18n';
import type { Elements, RenderElement } from '../mod-api';

export interface Confirmation {
  /** Unique per confirmation: its buttons' keys carry it. */
  key: string;
  text: string;
  detail: string;
  /** The label of the action's button. */
  confirm: string;
  /** The key of the button that asked: it takes the focus back when the confirmation ends. */
  origin: string;
  /** The action, run once on the press of the action's button. */
  onConfirm: () => void;
}

let pending: Confirmation | undefined;
let returnTo: string | undefined;

/** Shows the confirmation in place of the body. */
export function askConfirmation(c: Confirmation, redraw: () => void): void {
  pending = c;
  redraw();
}

/** Drops the confirmation without its action (a tab change); the caller is about to draw. */
export function dropConfirmation(): void {
  pending = undefined;
}

/** The key of the button that takes the focus on this draw, after a confirmation ended. */
export function focusReturn(): string | undefined {
  return returnTo;
}

/** A draw is over: the focus was handed back, once. */
export function drawn(): void {
  returnTo = undefined;
}

function end(c: Confirmation, redraw: () => void): void {
  pending = undefined;
  returnTo = c.origin;
  redraw();
}

/** The block of the confirmation in progress, or nothing. */
export function confirmBody(el: Elements, x: Strings, redraw: () => void): RenderElement | undefined {
  const c = pending;
  if (c === undefined) return undefined;
  const { Box, Button, Text } = el;
  return Box({
    key: `confirm:${c.key}`,
    flexDirection: 'column',
    children: [
      Text({ key: 'confirm-text', bold: true, wrap: 'wrap', children: c.text }),
      Text({ key: 'confirm-detail', wrap: 'wrap', children: c.detail }),
      Box({
        key: 'confirm-buttons',
        flexDirection: 'row',
        flexWrap: 'wrap',
        columnGap: 1,
        children: [
          Button({ key: `confirm-back:${c.key}`, label: x.t('giveup.back'), autoFocus: true, onPress: () => end(c, redraw) }),
          Button({
            key: `confirm-ok:${c.key}`,
            label: c.confirm,
            variant: 'primary',
            onPress: () => {
              end(c, redraw);
              c.onConfirm();
            },
          }),
        ],
      }),
    ],
  });
}
