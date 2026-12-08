// A task's detail, opened below its own line in Plans and in Now: what the task is (state, type, track, tier and how many
// tasks it unblocks), the whole next step, the replacement of a cancelled task or the root of an abandoned one, and the
// actions the task allows (Run or Resume, Copy command, Give up, Reopen), whose confirmation opens inside the detail.
// Pressing the line again closes it; each line opens and closes its own, so several stay open side by side.
//
// Which details are open is the pane's, in `OpenTasks`, not in the PanelState the VS Code panel shares: there the panel
// model keeps one open task, and this pane keeps a set. A task that leaves the reading leaves the set.
import type { Strings } from '@plan-relay/i18n';
import type { PlanView, TaskRef, TaskView } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { taskActions, type Agent } from './actions';
import { LIT_BACKGROUND } from './pieces';

const SEPARATOR = ' · ';

/** Indentation of a detail under a subtask's line, per level, as the line's own. */
const INDENT = 2;

const keyOf = (ref: TaskRef): string => `${ref.plan}\n${ref.id}`;

/** The key a detail's elements carry: the plan and the ID, since an ID repeats between plans. */
export const detailKey = (ref: TaskRef): string => `${ref.plan}:${ref.id}`;

/**
 * The open details of one pane, by plan and ID, and where the focus goes on the next draw: to the first action of a
 * detail just opened, or back to the line of one just closed. A draw takes the focus once (`drawn`).
 */
export class OpenTasks {
  private readonly open = new Set<string>();
  private focus: { ref: string; on: 'line' | 'detail' } | undefined;
  private readonly redraw: () => void;

  constructor(redraw: () => void = () => undefined) {
    this.redraw = redraw;
  }

  has(ref: TaskRef): boolean {
    return this.open.has(keyOf(ref));
  }

  /** How many details are open. */
  get size(): number {
    return this.open.size;
  }

  /** Opens the detail of `ref` below its line, or closes it when open; the others stay as they are. */
  toggle(ref: TaskRef): void {
    const key = keyOf(ref);
    if (this.open.delete(key)) this.focus = { ref: key, on: 'line' };
    else {
      this.open.add(key);
      this.focus = { ref: key, on: 'detail' };
    }
    this.redraw();
  }

  /** A new reading: the details of tasks no longer in it close, with no focus handed back. */
  keep(plans: readonly PlanView[]): void {
    const present = new Set(plans.flatMap((p) => p.tasks.map((t) => keyOf({ plan: p.id, id: t.id }))));
    for (const key of [...this.open]) if (!present.has(key)) this.open.delete(key);
    if (this.focus !== undefined && !present.has(this.focus.ref)) this.focus = undefined;
  }

  /** Whether the line of `ref` takes the focus on this draw: its detail was just closed. */
  focusLine(ref: TaskRef): boolean {
    return this.focus?.on === 'line' && this.focus.ref === keyOf(ref);
  }

  /** Whether the detail of `ref` takes the focus on this draw: it was just opened. */
  focusDetail(ref: TaskRef): boolean {
    return this.focus?.on === 'detail' && this.focus.ref === keyOf(ref);
  }

  /** A draw is over: the focus was handed, once. */
  drawn(): void {
    this.focus = undefined;
  }
}

/** What a detail needs: the elements, the strings and what the action buttons call. */
export interface DetailCtx {
  el: Elements;
  x: Strings;
  agent: Agent;
  details: OpenTasks;
}

/** The line a task's detail starts with: its state, type, track, tier and how many open tasks wait on it. */
function summary(x: Strings, t: TaskView): string {
  const parts = [x.t(`detail.status-${t.group}`)];
  if (t.type !== '') parts.push(t.type);
  if (t.track !== '') parts.push(`${x.t('detail.track')} ${t.track}`);
  parts.push(`${x.t('detail.tier')} ${t.tier}`);
  if (t.pendingUnblocks > 0) parts.push(x.t('now.unblocks', String(t.pendingUnblocks)));
  return parts.join(SEPARATOR);
}

/** The replacement of a cancelled task, the root an abandoned one fell with, or that the owner gave up on it. */
function outcome(x: Strings, t: TaskView): string | undefined {
  if (t.group === 'cancelled' && t.replacement) return x.t('panel.replacedBy', t.replacement);
  if (t.group === 'abandoned' && t.giveUpRoot) return x.t('panel.abandonedWith', t.giveUpRoot);
  if (t.group === 'abandoned' && t.ownerGiveUp) return x.t('panel.ownerGiveUp');
  return undefined;
}

/**
 * The detail of the task `t` of the plan `p`, a block below its line: the lit background, indented as the line, with the
 * summary, the next step, the outcome and the actions. Opened just now, its first action takes the focus.
 */
export function taskDetail(c: DetailCtx, p: PlanView, t: TaskView, depth = 0): RenderElement {
  const { Box, Text } = c.el;
  const ref: TaskRef = { plan: p.id, id: t.id };
  const k = detailKey(ref);
  const step =
    t.nextStep && t.nextStep !== '—'
      ? [Text({ key: `detail-next:${k}`, wrap: 'wrap', children: `${c.x.t('detail.nextStep')}: ${t.nextStep}` })]
      : [];
  const said = outcome(c.x, t);
  const out = said === undefined ? [] : [Text({ key: `detail-outcome:${k}`, wrap: 'wrap', children: said })];
  const block = Box({
    key: `detail:${k}`,
    flexDirection: 'column',
    rowGap: 1,
    backgroundColor: LIT_BACKGROUND,
    paddingX: 'sm',
    children: [
      Text({ key: `detail-summary:${k}`, dimColor: true, size: 'caption', wrap: 'wrap', children: summary(c.x, t) }),
      ...step,
      ...out,
      ...taskActions({ el: c.el, x: c.x, agent: c.agent }, p, t, c.details.focusDetail(ref)),
    ],
  });
  // Under a subtask's line, indented as the line; no key, so no hover scope of its own.
  const level = Math.min(depth, 2);
  return level > 0 ? Box({ flexDirection: 'column', paddingLeft: level * INDENT, children: [block] }) : block;
}
