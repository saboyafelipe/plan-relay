// The inline confirmation: before an action the VS Code panel confirms in a modal, the pane's body becomes a block with
// the notice, its detail, «Go back» and the action's button. «Go back» has the focus, by an `autoFocus` on a key of its
// own per confirmation, so each new one takes it. What is being confirmed lives in the module, like the detail's trail,
// not in the PanelState the VS Code panel shares. When it ends, either way, the button that asked takes the focus back.
// A confirmation that writes adds its own rows (a reason, what falls, a refusal) and stays open while its action runs.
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
  /** The action, run on the press of the action's button. */
  onConfirm: () => void;
  /** More rows between the detail and the buttons, drawn anew on every draw. */
  rows?: (el: Elements) => RenderElement[];
  /** Whether the action's button is drawn as ready (full strength) rather than dim; ready when left out. */
  ready?: () => boolean;
  /** More buttons between «Go back» and the action's, each with a key of its own. */
  buttons?: (el: Elements) => RenderElement[];
  /** The press leaves the block open: the action ends it with `closeConfirmation`, or keeps it to show a refusal. */
  keepOpen?: true;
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

/** Whether the confirmation of `key` is still the one shown. */
export function isAsked(key: string): boolean {
  return pending?.key === key;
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

/** Ends the confirmation of `key`, if it is still the one shown, as «Go back» would. */
export function closeConfirmation(key: string, redraw: () => void): void {
  if (pending?.key === key) end(pending, redraw);
}

/** The block of the confirmation in progress, or nothing. */
export function confirmBody(el: Elements, x: Strings, redraw: () => void): RenderElement | undefined {
  const c = pending;
  if (c === undefined) return undefined;
  const { Box, Button, Text } = el;
  const ready = c.ready?.() ?? true;
  return Box({
    key: `confirm:${c.key}`,
    flexDirection: 'column',
    children: [
      Text({ key: 'confirm-text', bold: true, wrap: 'wrap', children: c.text }),
      Text({ key: 'confirm-detail', wrap: 'wrap', children: c.detail }),
      ...(c.rows?.(el) ?? []),
      Box({
        key: 'confirm-buttons',
        flexDirection: 'row',
        flexWrap: 'wrap',
        columnGap: 1,
        children: [
          Button({ key: `confirm-back:${c.key}`, label: x.t('giveup.back'), autoFocus: true, onPress: () => end(c, redraw) }),
          ...(c.buttons?.(el) ?? []),
          Button({
            key: `confirm-ok:${c.key}`,
            label: c.confirm,
            variant: 'primary',
            ...(ready ? {} : { dimColor: true }),
            onPress: () => {
              if (!c.keepOpen) end(c, redraw);
              c.onConfirm();
            },
          }),
        ],
      }),
    ],
  });
}
