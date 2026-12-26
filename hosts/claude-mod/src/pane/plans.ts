// The Plans tab's body: the toolbar, the filter panel and the result line (`plans-toolbar.ts`) and a card per plan
// (`plan-card.ts`) with, open, its tree: the phases (or the state groups) as section rows, a phase led by its ring with
// «done/total» at the right, over the task lines, paginated; a task's detail opens below its line. The API has no tree,
// so the tree is Boxes and Buttons, one Tab stop per row. The rules are the panel model's (`filter`, the transitions),
// the same the VS Code panel draws from; only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  ABANDONED_BLOCK,
  activeFilters,
  DONE_BLOCK,
  filter,
  graphView,
  groupsKey,
  isActivePlan,
  minutesText,
  openGroupsByDefault,
  openPhasesByDefault,
  pageKey,
  PER_PAGE,
  phaseDone,
  showMore,
  STATE_ORDER,
  toggleGroup,
  togglePhase,
  type PanelState,
  type PhaseView,
  type PlanView,
  type TaskRef,
  type TaskView,
} from '@plan-relay/panel/model';
import type { RunMessage } from '../data/run';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { OpenTasks, taskDetail, goalReader } from './detail';
import { forecastRows } from './forecast';
import { TASK_COLORS, TASK_GLYPHS } from './glyphs';
import { graphRows } from './graph';
import type { Act } from './now';
import { ID_COLUMN, sectionRow, taskLine } from './pieces';
import { planCard } from './plan-card';
import { plansToolbar } from './plans-toolbar';
import { ringFigure } from './progress';
import { runReviewRows } from './run-review';

export { progressText } from './plan-card';

/** No run review: what a caller that does not pass any gets. */
const NO_RUNS: RunMessage = new Map();

/** What every part of the tab needs: the elements, the state, the strings and how to act. */
interface Ctx {
  el: Elements;
  s: PanelState;
  x: Strings;
  act: Act;
  /** A filter is in effect: only the results, everything open. */
  active: boolean;
  /** What the card's and the details' action buttons call. */
  agent: Agent;
  /** The review of each plan's last run, by plan. */
  runs: RunMessage;
  /** The details open in this pane, and where the focus goes. */
  details: OpenTasks;
}

/** The glyph of a phase: done, abandoned, running, only drafts, or not running yet; its `done/total` says the rest. */
export function phaseGlyph(f: PhaseView): string {
  if (f.abandoned) return TASK_GLYPHS.abandoned;
  if (phaseDone(f)) return TASK_GLYPHS.done;
  if (f.inProgress > 0 || (f.counts['in-progress'] ?? 0) > 0) return TASK_GLYPHS['in-progress'];
  if (f.tasks.length > 0 && f.tasks.every((t) => t.group === 'draft')) return TASK_GLYPHS.draft;
  return TASK_GLYPHS.available;
}

/** What a task's line says at its right edge: the time of the running one, what the blocked one waits on, the replacement or the give-up, else the state's word. */
function rightText(t: TaskView, x: Strings): string {
  if (t.group === 'in-progress' && t.duration !== null) return minutesText(t.duration, x);
  if (t.group === 'blocked' && t.waitingOn.length) return x.t('panel.waits', t.waitingOn.join(', '));
  if (t.group === 'cancelled' && t.replacement) return `→ ${t.replacement}`;
  if (t.group === 'abandoned' && t.giveUpRoot) return x.t('panel.abandonedWith', t.giveUpRoot);
  if (t.group === 'abandoned' && t.ownerGiveUp) return x.t('panel.ownerGiveUp');
  return x.t(`detail.status-${t.group}`);
}

/**
 * A task's line: glyph, ID and title in a plain Button, what it says at the right edge, and below it, while open, its
 * detail. The press opens or closes the detail; `flat` is the by-state list, whose group already says the state.
 */
function taskRow(c: Ctx, p: PlanView, t: TaskView, flat: boolean, idWidth: number): RenderElement[] {
  const ref: TaskRef = { plan: p.id, id: t.id };
  const depth = flat ? 0 : Math.min(t.depth, 2);
  const color = TASK_COLORS[t.group];
  const line = taskLine(c.el, {
    key: `task:${p.id}:${t.id}`,
    glyph: flat ? '' : TASK_GLYPHS[t.group],
    ...(color === undefined || flat ? {} : { glyphColor: color }),
    id: t.id,
    idWidth,
    title: t.title,
    right: rightText(t, c.x),
    ...(t.group === 'owner' ? { rightColor: 'warning' as const } : {}),
    depth,
    ...(c.details.focusLine(ref) ? { autoFocus: true } : {}),
    onPress: () => c.details.toggle(ref, goalReader(c.agent, p, t)),
  });
  return c.details.has(ref) ? [line, taskDetail(c, p, t, depth)] : [line];
}

/** The tasks of a list, `PER_PAGE` per page, each with its detail while open, and «show more» while some remain. */
function taskList(c: Ctx, p: PlanView, list: string, tasks: readonly TaskView[], flat: boolean): RenderElement[] {
  const shown = Math.max(c.s.pages[pageKey(p.id, list)] ?? PER_PAGE, PER_PAGE);
  const page = tasks.slice(0, shown);
  // The ID column of the list is as wide as its longest ID, so the titles line up under a subtask's longer one.
  const idWidth = page.reduce((most, t) => Math.max(most, t.id.length), ID_COLUMN);
  const rows = page.flatMap((t) => taskRow(c, p, t, flat, idWidth));
  const rest = tasks.length - shown;
  if (rest > 0)
    rows.push(
      c.el.Button({
        key: `more:${p.id}:${list}`,
        plain: true,
        label: c.x.t('panel.showMore', Math.min(rest, PER_PAGE), rest),
        onPress: () => c.act((st) => showMore(st, p.id, list)),
      }),
    );
  return rows;
}

/** A collapsible section: its row (a figure before it if any, the title, the count at the right) and, open, its body. */
function section(
  c: Ctx,
  key: string,
  head: { open: boolean; title: string; count: string; lead?: RenderElement; dim?: boolean },
  toggle: (s: PanelState) => PanelState,
  body: () => RenderElement[],
): RenderElement {
  const row = sectionRow(c.el, { key, ...head, onPress: () => c.act(toggle) });
  return c.el.Box({ key: `sec:${key}`, flexDirection: 'column', children: [row, ...(head.open ? body() : [])] });
}

/**
 * The phases open by default, as the approved mockup draws them: only the active phase, the first with a task running,
 * free or on the owner; on a completed plan, the completed block. The panel model opens every running phase, which the
 * VS Code panel keeps; this pane draws its own default and starts a toggle from it.
 */
export function activePhases(p: PlanView): string[] {
  const shared = openPhasesByDefault(p);
  if (shared.includes(DONE_BLOCK)) return shared;
  const working = new Set<TaskView['group']>(['in-progress', 'available', 'owner']);
  const active = p.phases.find((f) => !f.abandoned && !phaseDone(f) && f.tasks.some((t) => working.has(t.group)));
  return active ? [active.dir] : [];
}

/** The phases of the plan open now: what the person opened, or the default. */
function openedPhases(s: PanelState, p: PlanView): readonly string[] {
  return s.openPhases[p.id] ?? activePhases(p);
}

/** Opens or closes a phase or a block, from this pane's default when nothing was opened yet. */
function togglePlanPhase(s: PanelState, p: PlanView, dir: string): PanelState {
  const seeded = s.openPhases[p.id] === undefined ? { ...s, openPhases: { ...s.openPhases, [p.id]: activePhases(p) } } : s;
  return togglePhase(seeded, p.id, dir);
}

/** A phase that has only drafts: nothing in it is ready yet. */
const onlyDrafts = (f: PhaseView): boolean => f.tasks.length > 0 && f.tasks.every((t) => t.group === 'draft');

function phaseSection(c: Ctx, p: PlanView, f: PhaseView, opened: ReadonlySet<string>): RenderElement | undefined {
  const tasks = c.active ? filter(f.tasks, c.s.filters.plans) : f.tasks;
  if (c.active && tasks.length === 0) return undefined;
  const drafts = onlyDrafts(f);
  // The abandoned phase has nothing to count (total 0): in place of «0/0», the word; a phase of drafts says how many.
  let count = `${f.done}/${f.total}`;
  if (f.abandoned) count = c.x.t('panel.abandonedPhase');
  else if (drafts) count = `${TASK_GLYPHS.draft} ${f.tasks.length} ${c.x.t('detail.status-draft')}`;
  return section(
    c,
    `phase:${p.id}:${f.dir}`,
    {
      open: c.active || opened.has(f.dir),
      title: f.title,
      count,
      lead: ringFigure(c.el, c.x, { done: f.done, total: f.total, glyph: phaseGlyph(f) }),
      dim: drafts,
    },
    (st) => togglePlanPhase(st, p, f.dir),
    () => taskList(c, p, f.dir, tasks, false),
  );
}

/** A block of phases (completed, abandoned), closed until opened, its title dim and its count of tasks at the right. */
function phaseBlock(c: Ctx, p: PlanView, block: string, phases: readonly PhaseView[], opened: ReadonlySet<string>): RenderElement[] {
  if (phases.length === 0) return [];
  const done = block === DONE_BLOCK;
  const n = phases.reduce((sum, f) => sum + (done ? f.total : f.tasks.length), 0);
  return [
    section(
      c,
      `phase:${p.id}:${block}`,
      {
        open: opened.has(block),
        title: c.x.t(done ? 'panel.completedPhases' : 'panel.abandonedPhases'),
        count: c.x.t('panel.nTasks', n),
        dim: true,
      },
      (st) => togglePlanPhase(st, p, block),
      () => phases.map((f) => phaseSection(c, p, f, opened)).filter((e): e is RenderElement => e !== undefined),
    ),
  ];
}

/** The phases of the plan; with a filter, only those with a result, all open, and no blocks. */
function planPhases(c: Ctx, p: PlanView): RenderElement[] {
  const opened = new Set(openedPhases(c.s, p));
  const draw = (fs: readonly PhaseView[]) =>
    fs.map((f) => phaseSection(c, p, f, opened)).filter((e): e is RenderElement => e !== undefined);
  if (c.active) return draw(p.phases);
  const ongoing = p.phases.filter((f) => !phaseDone(f) && !f.abandoned);
  const completed = p.phases.filter(phaseDone);
  const abandoned = p.phases.filter((f) => f.abandoned && !phaseDone(f));
  return [...draw(ongoing), ...phaseBlock(c, p, DONE_BLOCK, completed, opened), ...phaseBlock(c, p, ABANDONED_BLOCK, abandoned, opened)];
}

/** The by-state view: one group per state with a task, in work-queue order. */
function planGroups(c: Ctx, p: PlanView): RenderElement[] {
  const opened = new Set<string>(c.s.openPhases[groupsKey(p.id)] ?? openGroupsByDefault());
  const tasks = c.active ? filter(p.tasks, c.s.filters.plans) : p.tasks;
  return STATE_ORDER.flatMap((g) => {
    const ofGroup = tasks.filter((t) => t.group === g);
    if (ofGroup.length === 0) return [];
    return [
      section(
        c,
        `group:${p.id}:${g}`,
        { open: c.active || opened.has(g), title: `${TASK_GLYPHS[g]} ${c.x.t(`group.${g}`)}`, count: String(ofGroup.length) },
        (st) => toggleGroup(st, p.id, g),
        () => taskList(c, p, `@${g}`, ofGroup, true),
      ),
    ];
  });
}

/**
 * A plan's card, with the forecast, the tree, the dependencies and then the last run under its three lines while open.
 * A filter leaves the forecast out, as in the VS Code panel.
 */
function card(c: Ctx, p: PlanView): RenderElement {
  const expanded = c.active || c.s.expanded.includes(p.id);
  const forecast = expanded && !c.active ? forecastRows(c.el, c.x, p) : [];
  const tree = expanded ? (c.s.view === 'status' ? planGroups(c, p) : planPhases(c, p)) : [];
  const below = expanded ? [...forecast, ...tree, ...graphRows(c, p, graphView), ...runReviewRows(c, p, c.runs.get(p.id))] : [];
  return planCard({ el: c.el, x: c.x, act: c.act, agent: c.agent, expanded, menuOpen: c.s.menuOpen === p.id }, p, below);
}

/**
 * The body of the Plans tab: the toolbar and a card per plan; with no plan, one line; before the first read, nothing. With a
 * filter in effect, only the plans with a result, all open; when cleared, what the person had opened comes back.
 */
export function plansBody(
  el: Elements,
  s: PanelState,
  x: Strings,
  act: Act,
  agent: Agent,
  runs: RunMessage = NO_RUNS,
  details: OpenTasks = new OpenTasks(),
): RenderElement {
  const { Box, Text } = el;
  if (s.last === undefined) return Box({ key: 'plans', flexDirection: 'column', children: [] });
  // Only the active plans: a done one waits in History to be archived, and an archived one lives there.
  const plans = s.last.plans.filter(isActivePlan);
  if (plans.length === 0)
    return Box({
      key: 'plans',
      flexDirection: 'column',
      children: [Text({ key: 'empty', dimColor: true, children: x.t('panel.empty', 'agent_plans/') })],
    });
  const c: Ctx = { el, s, x, act, active: activeFilters(s.filters.plans), agent, runs, details };
  const visible = c.active ? plans.filter((p) => filter(p.tasks, s.filters.plans).length > 0) : plans;
  const noResult = c.active && visible.length === 0 ? [Text({ key: 'no-result', dimColor: true, children: x.t('filter.noResult') })] : [];
  return Box({
    key: 'plans',
    flexDirection: 'column',
    rowGap: 1,
    children: [plansToolbar({ el, s, x, act, plans, shown: visible.length }), ...visible.map((p) => card(c, p)), ...noResult],
  });
}
