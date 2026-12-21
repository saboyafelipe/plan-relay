// A task's detail, opened below its own line in Plans and in Now: what the task is (state, type, track, tier and how many
// tasks it unblocks), the tokens it used, its whole goal (the view's, or read from the task's file when the detail
// opens), the whole next step, the replacement of a cancelled task or the root of an abandoned one, the events of the
// plan's timeline that cite it (date, kind and ref, as the panel writes them), and the actions the task
// allows (Run or Resume, Copy command, Give up, Reopen), whose confirmation opens inside the detail.
// Pressing the line again closes it; each line opens and closes its own, so several stay open side by side.
//
// Which details are open is the pane's, in `OpenTasks`, not in the PanelState the VS Code panel shares: there the panel
// model keeps one open task, and this pane keeps a set. A task that leaves the reading leaves the set.
import type { Strings } from '@plan-relay/i18n';
import { readableDate, type PlanView, type TaskRef, type TaskView } from '@plan-relay/panel/model';
import { parseGoal, timelineOfTask } from '@plan-relay/reader';
import { modFiles } from '../data/files';
import type { Elements, RenderElement } from '../mod-api';
import { taskActions, type Agent } from './actions';
import { LIT_BACKGROUND } from './pieces';

const SEPARATOR = ' · ';

/** Indentation of a detail under a subtask's line, per level, as the line's own. */
const INDENT = 2;

const keyOf = (ref: TaskRef): string => `${ref.plan}\n${ref.id}`;

/** Reads the goal of one task, when its detail opens; `undefined` when the file has none. A rejection shows no goal. */
export type GoalReader = () => Promise<string | undefined>;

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
  /** How to read the goal of each open task, to read it again when a new reading arrives. */
  private readonly readers = new Map<string, GoalReader>();
  /** The goals read, by task; a task read with no goal is `''`. Cleared with each new reading. */
  private readonly goals = new Map<string, string>();
  private readonly reading = new Set<string>();

  constructor(redraw: () => void = () => undefined) {
    this.redraw = redraw;
  }

  /** The goal read for `ref`, when there is one. */
  goal(ref: TaskRef): string | undefined {
    const goal = this.goals.get(keyOf(ref));
    return goal === '' ? undefined : goal;
  }

  /** Reads the goal of the open task `key`, once: a read in course or a goal already read is not repeated. */
  private load(key: string, read: GoalReader): void {
    if (this.goals.has(key) || this.reading.has(key)) return;
    this.reading.add(key);
    read().then(
      (goal) => this.settle(key, goal ?? ''),
      () => this.settle(key, ''),
    );
  }

  private settle(key: string, goal: string): void {
    this.reading.delete(key);
    // Closed while it was read: nothing to keep.
    if (!this.open.has(key)) return;
    this.goals.set(key, goal);
    if (goal !== '') this.redraw();
  }

  has(ref: TaskRef): boolean {
    return this.open.has(keyOf(ref));
  }

  /** How many details are open. */
  get size(): number {
    return this.open.size;
  }

  /**
   * Opens the detail of `ref` below its line, or closes it when open; the others stay as they are. Opening reads the
   * task's goal with `read` (from `goalReader`), once until the next reading.
   */
  toggle(ref: TaskRef, read?: GoalReader): void {
    const key = keyOf(ref);
    if (this.open.delete(key)) this.focus = { ref: key, on: 'line' };
    else {
      this.open.add(key);
      this.focus = { ref: key, on: 'detail' };
      if (read !== undefined) {
        this.readers.set(key, read);
        this.load(key, read);
      }
    }
    this.redraw();
  }

  /** A new reading: the details of tasks no longer in it close, with no focus handed back. */
  keep(plans: readonly PlanView[]): void {
    const present = new Set(plans.flatMap((p) => p.tasks.map((t) => keyOf({ plan: p.id, id: t.id }))));
    for (const key of [...this.open]) if (!present.has(key)) this.open.delete(key);
    // The file may have changed: the goals are read again, for the details still open only.
    this.goals.clear();
    for (const key of [...this.readers.keys()]) if (!this.open.has(key)) this.readers.delete(key);
    for (const [key, read] of this.readers) this.load(key, read);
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

/**
 * The reader of a task's goal: its file, under the plan's folder (the plan's ID), read through the mod's `fs`; a task view
 * that already carries its goal gives it with no read.
 */
export function goalReader(agent: Pick<Agent, 'fs'>, p: PlanView, t: TaskView): GoalReader {
  const carried = t.goal;
  if (carried !== undefined) return () => Promise.resolve(carried);
  return async () => {
    const text = await modFiles(agent.fs).read(`${p.id.replace(/\/+$/, '')}/${t.file}`);
    return text === undefined ? undefined : (parseGoal(text) ?? undefined);
  };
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
  if (t.paused && t.pausedOn?.length) parts.push(x.t('now.paused', t.pausedOn.join(', ')));
  if (t.owns?.length) parts.push(`${x.t('detail.owns')} ${t.owns.join(', ')}`);
  if (t.role) parts.push(`${x.t('detail.role')} ${t.role}`);
  return parts.join(SEPARATOR);
}

/** The replacement of a cancelled task, the root an abandoned one fell with, or that the owner gave up on it. */
function outcome(x: Strings, t: TaskView): string | undefined {
  if (t.group === 'cancelled' && t.replacement) return x.t('panel.replacedBy', t.replacement);
  if (t.group === 'abandoned' && t.giveUpRoot) return x.t('panel.abandonedWith', t.giveUpRoot);
  if (t.group === 'abandoned' && t.ownerGiveUp) return x.t('panel.ownerGiveUp');
  return undefined;
}

/** A count (tokens) grouped as the language of the strings writes it: `120,000`, `120.000`. */
export function countText(x: Strings, n: number): string {
  return new Intl.NumberFormat(x.language).format(n);
}

/** The events of the plan's timeline that cite the task, in file order, under their title; nothing without one. A time
 * outside the timeline's form shows as «—», as in the panel. */
function timelineRows(c: DetailCtx, p: PlanView, t: TaskView, k: string): RenderElement[] {
  const events = timelineOfTask(p.timeline ?? [], t.id);
  if (events.length === 0) return [];
  const { Box, Text } = c.el;
  return [
    Box({
      key: `detail-timeline:${k}`,
      flexDirection: 'column',
      children: [
        Text({ key: `detail-timeline-title:${k}`, dimColor: true, size: 'caption', children: c.x.t('taskinfo.timeline') }),
        ...events.map((e, i) =>
          Text({
            key: `detail-event:${i}:${k}`,
            wrap: 'wrap',
            // The session ID is the hooks' bookkeeping, not something to read: the panel leaves it out too.
            children: [readableDate(e.time), c.x.t(`taskinfo.timeline-${e.kind}`), ...(e.ref ? [e.ref] : [])].join(SEPARATOR),
          }),
        ),
      ],
    }),
  ];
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
  const goal = t.goal ?? c.details.goal(ref);
  // Whole, with no cut: the goal has no limit (the panel shows it all too).
  const aim = goal === undefined ? [] : [Text({ key: `detail-goal:${k}`, wrap: 'wrap', children: goal })];
  const used =
    t.tokens === undefined
      ? []
      : [
          Text({
            key: `detail-tokens:${k}`,
            dimColor: true,
            size: 'caption',
            children: `${c.x.t('taskinfo.tokens')}: ${countText(c.x, t.tokens)}`,
          }),
        ];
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
      ...used,
      ...aim,
      ...step,
      ...out,
      ...timelineRows(c, p, t, k),
      ...taskActions({ el: c.el, x: c.x, agent: c.agent }, p, t, c.details.focusDetail(ref)),
    ],
  });
  // Under a subtask's line, indented as the line; no key, so no hover scope of its own.
  const level = Math.min(depth, 2);
  return level > 0 ? Box({ flexDirection: 'column', paddingLeft: level * INDENT, children: [block] }) : block;
}
