// The Plans tab's body: the filter bar (search, a chip per state, the advanced part with track, tier and the grouping,
// «clear», «collapse all») and a card per plan with its name, badge and progress in text and, open, its tree: the phases
// (or the state groups) as collapsible Buttons over the task rows, paginated. The API has no tree, so the tree is Boxes
// and Buttons, one Tab stop per row. The rules are the panel model's (`filter`, `layout`, the transitions), the same the
// VS Code panel draws from; only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  ABANDONED_BLOCK,
  activeFilters,
  badgeLabel,
  clearFilters,
  collapseAll,
  countByState,
  DONE_BLOCK,
  filter,
  groupsKey,
  minutesText,
  openGroupsByDefault,
  openPhasesByDefault,
  pageKey,
  PER_PAGE,
  phaseDone,
  setField,
  setView,
  showMore,
  STATE_ORDER,
  toggleAdvanced,
  toggleCard,
  toggleChip,
  toggleGroup,
  togglePhase,
  type CardBadge,
  type Filters,
  type PanelState,
  type PhaseView,
  type PlanView,
  type TaskGroup,
  type TaskRef,
  type TaskView,
} from '@plan-relay/panel/model';
import type { RunMessage } from '../data/run';
import type { Elements, RenderElement } from '../mod-api';
import { planActions, type Agent } from './actions';
import { takeTaskFocusBack } from './detail';
import { ACTIVE_MARK, CLOSED_MARK, ERROR_GLYPH, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import { ALL_PLANS, type Act } from './now';
import { runReviewRows } from './run-review';
import type { Layout } from './width';

const SEPARATOR = ' · ';

/** No run review: what a caller that does not pass any gets. */
const NO_RUNS: RunMessage = new Map();

/** The Select's value for «all» in track and tier: a track or tier named `*` is not a thing. */
const ALL = ALL_PLANS;

/** The counters of a phase, only for the states that ask for attention or have not started yet. */
const COUNTER_STATES: readonly TaskGroup[] = ['in-progress', 'owner', 'available', 'blocked', 'draft'];

/** The states of the progress legend, in order; cancelled, abandoned and invalid do not go in. */
const LEGEND_STATES: readonly TaskGroup[] = ['done', 'in-progress', 'owner', 'blocked', 'draft', 'available'];

/** Indentation of a subtask row, per level, at most two levels. */
const INDENT = 2;

/** What every part of the tab needs: the elements, the state, the strings and how to act. */
interface Ctx {
  el: Elements;
  s: PanelState;
  x: Strings;
  act: Act;
  /** A filter is in effect: only the results, everything open. */
  active: boolean;
  /** The task whose row takes the focus on this draw: the one a detail has just handed back. */
  back: TaskRef | undefined;
  /** What the card's action buttons call. */
  agent: Agent;
  layout: Layout;
  /** The review of each plan's last run, by plan. */
  runs: RunMessage;
}

/** The glyph of a phase: done, abandoned, running, only drafts, or not running yet; its `done/total` says the rest. */
export function phaseGlyph(f: PhaseView): string {
  if (f.abandoned) return TASK_GLYPHS.abandoned;
  if (phaseDone(f)) return TASK_GLYPHS.done;
  if (f.inProgress > 0 || (f.counts['in-progress'] ?? 0) > 0) return TASK_GLYPHS['in-progress'];
  if (f.tasks.length > 0 && f.tasks.every((t) => t.group === 'draft')) return TASK_GLYPHS.draft;
  return TASK_GLYPHS.available;
}

/** The subline of a task: the replacement of the cancelled one, the give-up of the abandoned one, duration and next step, what it waits on. */
function taskSub(t: TaskView, x: Strings): string[] {
  const sub: string[] = [];
  if (t.group === 'cancelled' && t.replacement) sub.push(`→ ${t.replacement}`);
  if (t.group === 'abandoned') {
    if (t.giveUpRoot) sub.push(x.t('panel.abandonedWith', t.giveUpRoot));
    else if (t.ownerGiveUp) sub.push(x.t('panel.ownerGiveUp'));
  }
  if (t.group === 'in-progress') {
    if (t.duration !== null) sub.push(minutesText(t.duration, x));
    if (t.nextStep) sub.push(t.nextStep);
  }
  if (t.group === 'blocked' && t.waitingOn.length) sub.push(x.t('panel.waits', t.waitingOn.join(', ')));
  return sub;
}

/** A task row: a Button with glyph, ID and title that opens the detail, and its subline; `flat` is the by-state list. */
function taskRow(c: Ctx, plan: string, t: TaskView, flat: boolean): RenderElement {
  const { Box, Button, Text } = c.el;
  const sub = taskSub(t, c.x);
  const label = flat ? `${t.id} ${t.title}` : `${TASK_GLYPHS[t.group]} ${t.id} ${t.title}`;
  const button = Button({
    key: `task:${plan}:${t.id}`,
    label,
    ...(c.back?.plan === plan && c.back.id === t.id ? { autoFocus: true as const } : {}),
    onPress: () => c.act((st) => ({ ...st, detail: { plan, id: t.id } })),
  });
  const line = sub.length ? [Text({ key: `sub:${plan}:${t.id}`, dimColor: true, wrap: 'wrap', children: sub.join(SEPARATOR) })] : [];
  const depth = flat ? 0 : Math.min(t.depth, 2);
  return Box({
    key: `row:${plan}:${t.id}`,
    flexDirection: 'column',
    ...(depth > 0 ? { paddingLeft: depth * INDENT } : {}),
    children: [button, ...line],
  });
}

/** The tasks of a list, `PER_PAGE` per page, with «show more» while some remain. */
function taskList(c: Ctx, plan: string, list: string, tasks: readonly TaskView[], flat: boolean): RenderElement[] {
  const shown = Math.max(c.s.pages[pageKey(plan, list)] ?? PER_PAGE, PER_PAGE);
  const rows = tasks.slice(0, shown).map((t) => taskRow(c, plan, t, flat));
  const rest = tasks.length - shown;
  if (rest > 0)
    rows.push(
      c.el.Button({
        key: `more:${plan}:${list}`,
        label: c.x.t('panel.showMore', Math.min(rest, PER_PAGE), rest),
        onPress: () => c.act((st) => showMore(st, plan, list)),
      }),
    );
  return rows;
}

/** A collapsible section: its Button (mark, glyph, title, summary) and, open, its body. */
function section(
  c: Ctx,
  key: string,
  open: boolean,
  text: string,
  toggle: (s: PanelState) => PanelState,
  body: () => RenderElement[],
): RenderElement {
  const head = c.el.Button({ key, label: `${open ? OPEN_MARK : CLOSED_MARK} ${text}`, onPress: () => c.act(toggle) });
  return c.el.Box({ key: `sec:${key}`, flexDirection: 'column', children: [head, ...(open ? body() : [])] });
}

function phaseSection(c: Ctx, p: PlanView, f: PhaseView, opened: ReadonlySet<string>, inBlock: boolean): RenderElement | undefined {
  const tasks = c.active ? filter(f.tasks, c.s.filters.plans) : f.tasks;
  if (c.active && tasks.length === 0) return undefined;
  const counters = COUNTER_STATES.filter((g) => (f.counts[g] ?? 0) > 0)
    .map((g) => `${TASK_GLYPHS[g]}${f.counts[g]}`)
    .join(' ');
  // The abandoned phase has nothing to count (total 0): in place of «0/0», the word.
  const num = f.abandoned ? c.x.t('panel.abandonedPhase') : `${f.done}/${f.total}`;
  // In the completed or abandoned block the block already says it: the phases have no glyph.
  const text = [`${inBlock ? '' : `${phaseGlyph(f)} `}${f.title}`, ...(counters ? [counters] : []), num].join(SEPARATOR);
  return section(
    c,
    `phase:${p.id}:${f.dir}`,
    c.active || opened.has(f.dir),
    text,
    (st) => togglePhase(st, p.id, f.dir),
    () => taskList(c, p.id, f.dir, tasks, false),
  );
}

/** A block of phases (completed, abandoned), closed until opened; its phases inside, without their glyph. */
function phaseBlock(c: Ctx, p: PlanView, block: string, phases: readonly PhaseView[], opened: ReadonlySet<string>): RenderElement[] {
  if (phases.length === 0) return [];
  const done = block === DONE_BLOCK;
  const n = phases.reduce((sum, f) => sum + (done ? f.total : f.tasks.length), 0);
  const title = c.x.t(done ? 'panel.completedPhases' : 'panel.abandonedPhases');
  const glyph = TASK_GLYPHS[done ? 'done' : 'abandoned'];
  return [
    section(
      c,
      `phase:${p.id}:${block}`,
      opened.has(block),
      `${glyph} ${title}${SEPARATOR}${c.x.t('panel.nTasks', n)}`,
      (st) => togglePhase(st, p.id, block),
      () => phases.map((f) => phaseSection(c, p, f, opened, true)).filter((e): e is RenderElement => e !== undefined),
    ),
  ];
}

/** The phases of the plan; with a filter, only those with a result, all open, and no blocks. */
function planPhases(c: Ctx, p: PlanView): RenderElement[] {
  const opened = new Set(c.s.openPhases[p.id] ?? openPhasesByDefault(p));
  const draw = (fs: readonly PhaseView[]) =>
    fs.map((f) => phaseSection(c, p, f, opened, false)).filter((e): e is RenderElement => e !== undefined);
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
        c.active || opened.has(g),
        `${TASK_GLYPHS[g]} ${c.x.t(`group.${g}`)} (${ofGroup.length})`,
        (st) => toggleGroup(st, p.id, g),
        () => taskList(c, p.id, `@${g}`, ofGroup, true),
      ),
    ];
  });
}

/** The progress in text: «40% · 2/5» and the count of each state present. */
export function progressText(p: PlanView, x: Strings): string {
  const n = new Map<TaskGroup, number>();
  for (const t of p.tasks) n.set(t.group, (n.get(t.group) ?? 0) + 1);
  const legend = LEGEND_STATES.filter((g) => (n.get(g) ?? 0) > 0).map((g) => `${TASK_GLYPHS[g]} ${n.get(g)} ${x.t(`group.${g}`)}`);
  return [x.t('panel.progress', p.pct, p.done, p.total), ...legend].join(SEPARATOR);
}

function card(c: Ctx, p: PlanView): RenderElement {
  const { Box, Button, Text } = c.el;
  const expanded = c.active || c.s.expanded.includes(p.id);
  const badge: CardBadge | undefined = p.error !== undefined ? 'error' : p.badge;
  const marks: RenderElement[] = [];
  if (badge !== undefined) marks.push(Text({ key: `badge:${p.id}`, dimColor: true, children: badgeLabel(badge, c.x) }));
  // With the «run open» badge the pill would say the same: only the badge stays.
  if (p.runOpen && badge !== 'run-open') marks.push(Text({ key: `run:${p.id}`, dimColor: true, children: c.x.t('panel.runOpen') }));
  const head = Box({
    key: `head:${p.id}`,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 1,
    children: [
      Button({
        key: `card:${p.id}`,
        label: `${expanded ? OPEN_MARK : CLOSED_MARK} ${p.name}`,
        onPress: () => c.act((st) => toggleCard(st, p.id)),
      }),
      ...marks,
    ],
  });
  const summary =
    p.error === undefined
      ? Text({ key: `progress:${p.id}`, dimColor: true, wrap: 'wrap', children: progressText(p, c.x) })
      : Text({ key: `error-text:${p.id}`, color: 'error', wrap: 'wrap', children: `${ERROR_GLYPH} ${p.error}` });
  const tree = expanded ? (c.s.view === 'status' ? planGroups(c, p) : planPhases(c, p)) : [];
  // The actions of an open card, on a row of their own under the header: never inside the header's Button.
  const actions = expanded ? planActions({ el: c.el, x: c.x, agent: c.agent }, p) : [];
  return Box({
    key: `plan:${p.id}`,
    flexDirection: 'column',
    borderStyle: 'round',
    ...(p.error === undefined ? {} : { borderColor: 'error' as const }),
    paddingX: 1,
    marginTop: 1,
    children: [head, ...actions, summary, ...(expanded ? runReviewRows(c, p, c.runs.get(p.id)) : []), ...tree],
  });
}

/** A Select of the advanced part: «all» and the values, with a saved value that disappeared still selectable. */
function fieldSelect(c: Ctx, field: 'track' | 'tier', values: readonly string[], chosen: string): RenderElement {
  const list = [...values];
  if (chosen !== '' && !list.includes(chosen)) list.push(chosen);
  return c.el.Select({
    key: `filter-${field}`,
    label: c.x.t(field === 'track' ? 'filter.track' : 'filter.tier'),
    options: [
      { value: ALL, label: c.x.t(field === 'track' ? 'filter.allTracks' : 'filter.allTiers') },
      ...list.map((v) => ({ value: v, label: v })),
    ],
    value: chosen === '' ? ALL : chosen,
    onSelect: (value) => c.act((st) => setField(st, field, value === ALL ? '' : value)),
  });
}

function advancedPart(c: Ctx, all: readonly TaskView[], f: Filters): RenderElement {
  const { Box, Button } = c.el;
  const tracks = [...new Set(all.map((t) => t.track).filter(Boolean))].sort();
  const tiers = [...new Set(all.map((t) => t.tier))].sort();
  const viewButton = (v: 'phase' | 'status') => {
    const on = c.s.view === v;
    const name = c.x.t(v === 'phase' ? 'filter.byPhase' : 'filter.byState');
    return Button({
      key: `view-${v}`,
      label: `${on ? `${ACTIVE_MARK} ` : ''}${name}`,
      ...(on ? { variant: 'primary' as const } : {}),
      onPress: () => c.act((st) => setView(st, v)),
    });
  };
  return Box({
    key: 'advanced-part',
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 2,
    children: [fieldSelect(c, 'track', tracks, f.track), fieldSelect(c, 'tier', tiers, f.tier), viewButton('phase'), viewButton('status')],
  });
}

function bar(c: Ctx, plans: readonly PlanView[], layout: Layout): RenderElement {
  const { Box, Button, Input, Text } = c.el;
  const f = c.s.filters.plans;
  const all = plans.flatMap((p) => p.tasks);
  const counts = countByState(all, f);
  const chips = STATE_ORDER.filter((g) => (counts[g] ?? 0) > 0 || f.groups.includes(g)).map((g) => {
    const on = f.groups.includes(g);
    return Button({
      key: `chip-${g}`,
      label: `${on ? `${ACTIVE_MARK} ` : ''}${c.x.t(`group.${g}`)} (${counts[g] ?? 0})`,
      ...(on ? { variant: 'primary' as const } : {}),
      onPress: () => c.act((st) => toggleChip(st, { group: g })),
    });
  });
  const advancedActive = f.track !== '' || f.tier !== '' || c.s.view === 'status';
  const searchRow = [
    Input({
      key: 'search',
      placeholder: c.x.t('filter.search'),
      value: f.q,
      onInput: (value) => c.act((st) => setField(st, 'q', value)),
      onSubmit: () => undefined,
    }),
    Box({
      key: 'bar-actions',
      flexDirection: 'row',
      columnGap: 1,
      children: [
        Button({
          key: 'advanced',
          label: `${c.s.advanced ? OPEN_MARK : CLOSED_MARK} ${c.x.t(advancedActive ? 'filter.moreActive' : 'filter.more')}`,
          onPress: () => c.act(toggleAdvanced),
        }),
        Button({ key: 'collapse-all', label: c.x.t('panel.collapseAll'), onPress: () => c.act(collapseAll) }),
      ],
    }),
  ];
  const clear = c.active
    ? [
        Box({
          key: 'filter-state',
          flexDirection: 'row',
          columnGap: 1,
          children: [
            Text({ key: 'n-of-m', dimColor: true, children: c.x.t('filter.nOfM', filter(all, f).length, all.length) }),
            Button({ key: 'clear', label: c.x.t('filter.clearLabel'), onPress: () => c.act(clearFilters) }),
          ],
        }),
      ]
    : [];
  return Box({
    key: 'filters',
    flexDirection: 'column',
    children: [
      Box({ key: 'search-row', flexDirection: layout === 'wide' ? 'row' : 'column', columnGap: 2, children: searchRow }),
      Box({ key: 'chips', flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: chips }),
      ...(c.s.advanced ? [advancedPart(c, all, f)] : []),
      ...clear,
    ],
  });
}

/**
 * The body of the Plans tab: the bar and a card per plan; with no plan, one line; before the first read, nothing. With a
 * filter in effect, only the plans with a result, all open; when cleared, what the person had opened comes back.
 */
export function plansBody(
  el: Elements,
  s: PanelState,
  layout: Layout,
  x: Strings,
  act: Act,
  agent: Agent,
  runs: RunMessage = NO_RUNS,
): RenderElement {
  const { Box, Text } = el;
  if (s.last === undefined) return Box({ key: 'plans', flexDirection: 'column', children: [] });
  const plans = s.last.plans;
  if (plans.length === 0)
    return Box({
      key: 'plans',
      flexDirection: 'column',
      children: [Text({ key: 'empty', dimColor: true, children: x.t('panel.empty', 'agent_plans/') })],
    });
  const c: Ctx = { el, s, x, act, active: activeFilters(s.filters.plans), back: takeTaskFocusBack(), agent, layout, runs };
  const visible = c.active ? plans.filter((p) => filter(p.tasks, s.filters.plans).length > 0) : plans;
  const noResult = c.active && visible.length === 0 ? [Text({ key: 'no-result', dimColor: true, children: x.t('filter.noResult') })] : [];
  return Box({
    key: 'plans',
    flexDirection: 'column',
    children: [bar(c, plans, layout), ...visible.map((p) => card(c, p)), ...noResult],
  });
}
