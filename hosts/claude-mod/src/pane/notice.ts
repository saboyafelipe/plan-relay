// The pane's notice: one line of text over the body, for what has no line of its own to show on: a copied command (or not),
// a plan script that did not run, a field refused. What became of an action sent to the agent (queued, sent, dropped) shows
// on the line of the button it was pressed from instead (action-state.ts). It lives in the module, like the detail's
// trail, not in the PanelState the VS Code panel shares. The next action, or a tab change, clears it. Not announced: the
// API has no live region.
import type { Elements, RenderElement } from '../mod-api';
import type { Notify } from '../actions/prompt';

let current: string | undefined;

/** Sets or clears the notice and draws again; the same text twice draws once. */
export function notifier(redraw: () => void): Notify {
  return (text) => {
    if (text === current) return;
    current = text;
    redraw();
  };
}

/** Clears the notice without drawing: the caller is about to draw. */
export function clearNotice(): void {
  current = undefined;
}

/** The notice as a Text, or nothing. */
export function noticeRows(el: Elements): RenderElement[] {
  return current === undefined ? [] : [el.Text({ key: 'notice', wrap: 'wrap', children: current })];
}
