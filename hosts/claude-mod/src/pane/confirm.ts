// The inline confirmation: before an action the VS Code panel confirms in a modal, the row of buttons it was asked from
// becomes a card with the question, its detail, the exact command when there is one, «Go back» and the action's button;
// the rest of the pane stays in view. A confirmation that destroys (a give-up, a deletion) gets the error border. The
// focus goes to the block's own field when it has one, else to «Go back», by an `autoFocus` on a key of its own per
// confirmation, so each new one takes it. What is being confirmed lives in the module, like the detail's trail, not in
// the PanelState the VS Code panel shares. When it ends, either way, the button that asked takes the focus back. A
// confirmation that writes adds its own rows (a reason, what falls, a refusal) and stays open while its action runs. One
// whose row is no longer drawn (the card closed, the task left the plan) ends with the draw that left it out.
import type { Strings } from '@plan-relay/i18n';
import type { Elements, RenderElement } from '../mod-api';
import { card } from './pieces';

export interface Confirmation {
  /** Unique per confirmation: its buttons' keys carry it. */
  key: string;
  text: string;
  detail: string;
  /** The exact command the action runs, drawn in the surface's monospaced face. */
  command?: string;
  /** The label of the action's button. */
  confirm: string;
  /** The key of the button that asked: its row draws the block, and it takes the focus back when the confirmation ends. */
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
  /** The action destroys (a give-up, a deletion): the block gets the error border. */
  destructive?: true;
  /** The rows hold a field that takes the focus itself, so «Go back» does not. */
  ownFocus?: true;
}

/** What drawing the block needs: the elements, the strings and a redraw, as every action button has them. */
export interface ConfirmCtx {
  el: Elements;
  x: Strings;
  agent: { redraw: () => void };
}

let pending: Confirmation | undefined;
let returnTo: string | undefined;
/** Whether this draw drew the block of the confirmation shown. */
let placed = false;

/** Shows the confirmation in place of the row of buttons that holds its origin. */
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

/**
 * A draw is over: the focus was handed back, once, and a confirmation whose row this draw left out ends without its
 * action and without handing the focus back, since the button that asked is gone too.
 */
export function drawn(): void {
  returnTo = undefined;
  if (!placed) pending = undefined;
  placed = false;
}

function end(c: Confirmation, redraw: () => void): void {
  pending = undefined;
  returnTo = c.origin;
  redraw();
}

/** Hands the focus to the button `key` on the next draw, once: what stood in its place (an action's state) was dismissed. */
export function returnFocusTo(key: string): void {
  returnTo = key;
}

/** Ends the confirmation of `key`, if it is still the one shown, as «Go back» would. */
export function closeConfirmation(key: string, redraw: () => void): void {
  if (pending?.key === key) end(pending, redraw);
}

/**
 * A row of buttons, whose keys are `keys`: as it is, or, when the confirmation shown was asked by one of them, the
 * confirmation's block in its place.
 */
export function actionsOrConfirmation(c: ConfirmCtx, keys: readonly string[], row: readonly RenderElement[]): RenderElement[] {
  const asked = pending;
  if (asked === undefined || !keys.includes(asked.origin)) return [...row];
  placed = true;
  return [confirmBlock(c, asked, () => end(asked, c.agent.redraw))];
}

/**
 * The block: a card with the question, the detail, the command, the rows, and the buttons at the right edge. `back` is
 * the press of «Go back»; the action's button ends the block too unless it `keepOpen`.
 */
export function confirmBlock({ el, x, agent }: ConfirmCtx, c: Confirmation, back: () => void): RenderElement {
  const { Box, Button, Text } = el;
  const ready = c.ready?.() ?? true;
  const command = c.command === undefined ? [] : [Text({ key: 'confirm-command', mono: true, wrap: 'wrap', children: c.command })];
  return card(el, {
    key: `confirm:${c.key}`,
    ...(c.destructive ? { borderColor: 'error' as const } : {}),
    children: [
      Text({ key: 'confirm-text', bold: true, wrap: 'wrap', children: c.text }),
      Text({ key: 'confirm-detail', wrap: 'wrap', children: c.detail }),
      ...command,
      ...(c.rows?.(el) ?? []),
      Box({
        key: 'confirm-buttons',
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        columnGap: 1,
        children: [
          Button({
            key: `confirm-back:${c.key}`,
            label: x.t('giveup.back'),
            plain: true,
            ...(c.ownFocus ? {} : { autoFocus: true as const }),
            onPress: back,
          }),
          ...(c.buttons?.(el) ?? []),
          Button({
            key: `confirm-ok:${c.key}`,
            label: c.confirm,
            variant: 'primary',
            ...(ready ? {} : { dimColor: true }),
            onPress: () => {
              if (!c.keepOpen) end(c, agent.redraw);
              c.onConfirm();
            },
          }),
        ],
      }),
    ],
  });
}
