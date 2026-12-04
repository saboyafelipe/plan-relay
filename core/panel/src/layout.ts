// The layout rules of the panel, without HTML: pages, the reserved blocks, which sections open by themselves, the keys
// they are saved under and the path to the row of a task. The render draws from them and the state changes them; a host
// that draws the panel with something else reuses them.
import type { Key } from '@plan-relay/i18n';
import type { TaskGroup } from './input';
import { filter, activeFilters, type Filters, type IdeaState } from './filter';
import type { PhaseView, TaskView, PlanView } from './view';

/** How many tasks a phase shows per page; «show more» adds another. */
export const PER_PAGE = 8;

/** The reserved «dir», in the plan `Saved.openPhases`, of the «Completed phases» block. */
export const DONE_BLOCK = '@done';

/** The reserved «dir» of the «Abandoned phases» block: the phases a give-up emptied, below the completed ones. */
export const ABANDONED_BLOCK = '@abandoned';

/** The phase is finished: it has tasks and all of them are done. */
export function phaseDone(f: Pick<PhaseView, 'total' | 'done'>): boolean {
  return f.total > 0 && f.done === f.total;
}

/** The page key of a phase in `Saved.pages`: the plan and the phase folder (the `dir`s repeat across plans). */
export function pageKey(plan: string, dir: string): string {
  return `${plan}\u0000${dir}`;
}

/** The groups of `Status: ready` (available, owner, waiting) and the draft: only these can be given up. */
export const GIVE_UP_GROUPS: ReadonlySet<TaskGroup> = new Set(['available', 'owner', 'blocked', 'draft']);

/** The phases that open by themselves: the ones with an in-progress task or, with none, the first with an available or owner task. */
export function openPhasesByDefault(p: Pick<PlanView, 'phases'>): string[] {
  // A fully completed plan (abandoned phases do not count): the completed block is what matters and opens by itself.
  const alive = p.phases.filter((f) => !f.abandoned);
  if (alive.length > 0 && alive.every(phaseDone)) return [DONE_BLOCK];
  const running = p.phases.filter((f) => f.inProgress > 0 || f.tasks.some((t) => t.group === 'in-progress'));
  if (running.length) return running.map((f) => f.dir);
  const free = p.phases.find((f) => f.tasks.some((t) => t.group === 'available' || t.group === 'owner'));
  return free ? [free.dir] : [];
}

/** The statuses of the «By status» view, in work-queue order. */
export const STATE_ORDER: readonly TaskGroup[] = [
  'in-progress',
  'owner',
  'available',
  'blocked',
  'draft',
  'done',
  'cancelled',
  'abandoned',
  'invalid',
];

/** The `Saved.openPhases` key of the open groups of the by-status view of a plan (the phases use only the plan `id`). */
export function groupsKey(plan: string): string {
  return `${plan}\u0000status`;
}

/** The groups that open by themselves: all but done, cancelled and abandoned, which ask for no action. */
export function openGroupsByDefault(): TaskGroup[] {
  return STATE_ORDER.filter((g) => g !== 'done' && g !== 'cancelled' && g !== 'abandoned');
}

/** What to open for a task row to appear on the card: sections, under which key, and its list page. */
export interface TaskPath {
  /** The `Saved.openPhases` key: the plan `id` (by phase) or `groupsKey` (by status). */
  openKeys: string;
  /** The sections to open: the phase and the block it is in, or the group. */
  openItem: string[];
  /** The `Saved.pages` key of the task list. */
  pageKey: string;
  /** The position of the task in the list (0 is the first), with the filters in effect. */
  position: number;
}

/**
 * The path to the row of a task of the plan, in the view and with the given filters (the «→ <replacement ID>» link of the cancelled one and the root
 * of the abandoned one). `undefined` when the task does not exist or does not pass the filters: the row would have nowhere to appear.
 */
export function pathToTask(p: PlanView, id: string, view: 'phase' | 'status', filters: Filters): TaskPath | undefined {
  const t = p.tasks.find((k) => k.id === id);
  const active = activeFilters(filters);
  if (!t || (active && !filter([t], filters).length)) return undefined;
  const ofList = (tasks: readonly TaskView[]): number => (active ? filter(tasks, filters) : tasks).indexOf(t);
  if (view === 'status') {
    return {
      openKeys: groupsKey(p.id),
      openItem: [t.group],
      pageKey: pageKey(p.id, `@${t.group}`),
      position: ofList(p.tasks.filter((k) => k.group === t.group)),
    };
  }
  const f = p.phases.find((k) => k.dir === t.phase);
  const openItem = [t.phase];
  if (f && !active && phaseDone(f)) openItem.push(DONE_BLOCK);
  else if (f && !active && f.abandoned) openItem.push(ABANDONED_BLOCK);
  return { openKeys: p.id, openItem, pageKey: pageKey(p.id, t.phase), position: f ? ofList(f.tasks) : 0 };
}

/** The `Saved.openPhases` key of the open «Now» sections of a plan (open by default). */
export function nowKey(plan: string): string {
  return `${plan}\u0000now`;
}

/** The «Now» sections, in card order. */
export const NOW_SECTIONS: readonly { group: TaskGroup; key: 'running' | 'owner' | 'available' | 'next'; label: Key }[] = [
  { group: 'in-progress', key: 'running', label: 'now.inProgress' },
  { group: 'owner', key: 'owner', label: 'now.owner' },
  { group: 'available', key: 'available', label: 'now.free' },
  { group: 'blocked', key: 'next', label: 'now.next' },
];

/** The sections that open by themselves in «Now»: all of them. */
export function nowSectionsByDefault(): TaskGroup[] {
  return NOW_SECTIONS.map((s) => s.group);
}

/** The path without trailing slashes and with `/`: the idea `Plan:` and the plan `id` are compared this way. */
export function normalPath(path: string): string {
  const slashed = path.replace(/\\/g, '/');
  // A scan instead of /\/+$/, which backtracks on a long run of slashes that does not reach the end.
  let end = slashed.length;
  while (end > 0 && slashed[end - 1] === '/') end--;
  return slashed.slice(0, end);
}

/**
 * The `id` of the plan an idea produced when mapped: its `Plan:` is relative to the workspace folder
 * (`agent_plans/<plan>`), and the plan `id` is the whole folder; the plan whose path ends with the idea's wins.
 */
export function ideaPlan(plans: readonly Pick<PlanView, 'id'>[], plan: string): string | undefined {
  const target = normalPath(plan);
  if (target === '') return undefined;
  return plans.find((p) => {
    const id = normalPath(p.id);
    return id === target || id.endsWith(`/${target}`);
  })?.id;
}

/** The idea states in the order of the chips and sections: from what asks for work to what already became a plan. */
export const IDEA_STATES: readonly IdeaState[] = ['open', 'refining', 'ready', 'mapped', 'invalid'];

/** The `Saved.openPhases` key of the open Ideas sections; it cites no plan. */
export const IDEAS_KEY = '\u0000ideas';

/** The Ideas sections that open by themselves: all but mapped, which already became a plan. */
export function ideasSectionsByDefault(): IdeaState[] {
  return IDEA_STATES.filter((e) => e !== 'mapped');
}
