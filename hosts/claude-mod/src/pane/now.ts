// The Now tab's body: the filter bar (search, a chip per group, the plan when there is more than one, «clear») and a card per
// plan with something to do, each with its sections (in progress, waiting on you, free, unblock next) as collapsible
// Buttons over the task rows. The rules are the panel model's (`nowView`, `filter`, `layout`), the same the VS Code panel
// draws from; only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  activeNowFilters,
  badgeLabel,
  countByState,
  filter,
  minutesText,
  NOW_SECTIONS,
  nowKey,
  nowSectionsByDefault,
  nowView,
  PER_PAGE,
  pageKey,
  setField,
  showMore,
  toggleChip,
  toggleNowSection,
  clearFilters,
  type NowItem,
  type NowPlan,
  type PanelState,
  type PlanView,
  type TaskGroup,
  type TaskRef,
  type TaskView,
} from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { takeTaskFocusBack } from './detail';
import { ACTIVE_MARK, CLOSED_MARK, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import type { Layout } from './width';

/** Applies a transition of the panel's state to the pane. */
export type Act = (transition: (s: PanelState) => PanelState) => void;

/** The groups of Now in body order, which are also the chips of the bar. */
const NOW_GROUPS: readonly TaskGroup[] = ['in-progress', 'available', 'owner', 'blocked'];

/** The Select's value for «all plans»: a plan id is a folder path, so never this. */
export const ALL_PLANS = '*';

const SEPARATOR = ' · ';

/** The subline of a task: what it waits on, how many it unblocks, duration and next step, the phase, and whether it can run in parallel. */
function nowSub(p: PlanView, t: TaskView, x: Strings): string[] {
  const sub: string[] = [];
  if (t.group === 'blocked' && t.waitingOn.length) sub.push(x.t('panel.waits', t.waitingOn.join(', ')));
  if (t.pendingUnblocks > 0) sub.push(x.t('now.unblocks', String(t.pendingUnblocks)));
  if (t.group === 'in-progress') {
    if (t.duration !== null) sub.push(minutesText(t.duration, x));
    if (t.nextStep) sub.push(t.nextStep);
  }
  const phase = p.phases.find((f) => f.dir === t.phase)?.title ?? t.phase;
  if (phase) sub.push(phase);
  if (p.parallel.includes(t.id)) sub.push(x.t('now.parallel'));
  return sub;
}

function taskRow(
  { Box, Button, Text }: Elements,
  p: PlanView,
  t: TaskView,
  x: Strings,
  act: Act,
  back: TaskRef | undefined,
): RenderElement {
  const sub = nowSub(p, t, x);
  const title = Button({
    key: `title:${p.id}:${t.id}`,
    label: `${TASK_GLYPHS[t.group]} ${t.id} ${t.title}`,
    ...(back?.plan === p.id && back.id === t.id ? { autoFocus: true as const } : {}),
    onPress: () => act((st) => ({ ...st, detail: { plan: p.id, id: t.id } })),
  });
  const line = sub.length ? [Text({ key: `sub:${p.id}:${t.id}`, dimColor: true, wrap: 'wrap', children: sub.join(SEPARATOR) })] : [];
  return Box({ key: `task:${p.id}:${t.id}`, flexDirection: 'column', marginTop: 1, children: [title, ...line] });
}

function section(
  el: Elements,
  r: NowPlan,
  s: (typeof NOW_SECTIONS)[number],
  s0: PanelState,
  x: Strings,
  act: Act,
  back: TaskRef | undefined,
): RenderElement | undefined {
  const items: NowItem[] = r[s.key];
  if (items.length === 0) return undefined;
  const p = r.plan;
  const opened = new Set(s0.openPhases[nowKey(p.id)] ?? nowSectionsByDefault());
  const open = activeNowFilters(s0.filters.now) || opened.has(s.group);
  const head = el.Button({
    key: `section:${p.id}:${s.group}`,
    label: `${open ? OPEN_MARK : CLOSED_MARK} ${TASK_GLYPHS[s.group]} ${x.t(s.label)} (${items.length})`,
    onPress: () => act((st) => toggleNowSection(st, p.id, s.group)),
  });
  const rows: RenderElement[] = [];
  if (open) {
    const list = `now:${s.group}`;
    const shown = Math.max(s0.pages[pageKey(p.id, list)] ?? PER_PAGE, PER_PAGE);
    rows.push(...items.slice(0, shown).map((i) => taskRow(el, p, i.task, x, act, back)));
    const rest = items.length - shown;
    if (rest > 0)
      rows.push(
        el.Button({
          key: `more:${p.id}:${s.group}`,
          label: x.t('panel.showMore', Math.min(rest, PER_PAGE), rest),
          onPress: () => act((st) => showMore(st, p.id, list)),
        }),
      );
  }
  return el.Box({ key: `group:${p.id}:${s.group}`, flexDirection: 'column', marginTop: 1, children: [head, ...rows] });
}

/** The card of a plan: its name and marks, and the sections that have tasks. */
function card(el: Elements, r: NowPlan, s: PanelState, x: Strings, act: Act, back: TaskRef | undefined): RenderElement {
  const p = r.plan;
  const marks: RenderElement[] = [];
  if (p.badge !== undefined) marks.push(el.Text({ key: `badge:${p.id}`, dimColor: true, children: badgeLabel(p.badge, x) }));
  // With the «run open» badge the pill would say the same: only the badge stays.
  if (p.runOpen && p.badge !== 'run-open') marks.push(el.Text({ key: `run:${p.id}`, dimColor: true, children: x.t('panel.runOpen') }));
  const head = el.Box({
    key: `head:${p.id}`,
    flexDirection: 'row',
    columnGap: 1,
    children: [el.Text({ key: `name:${p.id}`, bold: true, children: p.name }), ...marks],
  });
  const sections = NOW_SECTIONS.map((def) => section(el, r, def, s, x, act, back)).filter((c): c is RenderElement => c !== undefined);
  return el.Box({
    key: `card:${p.id}`,
    flexDirection: 'column',
    borderStyle: 'round',
    paddingX: 1,
    marginTop: 1,
    children: [head, ...sections],
  });
}

function planSelect(el: Elements, plans: readonly PlanView[], chosen: string, x: Strings, act: Act): RenderElement {
  const options = [{ value: ALL_PLANS, label: x.t('filter.allPlans') }, ...plans.map((p) => ({ value: p.id, label: p.name }))];
  // A saved plan that disappeared stays selectable, otherwise the filter would apply without showing.
  if (chosen !== '' && !plans.some((p) => p.id === chosen)) options.push({ value: chosen, label: chosen });
  return el.Select({
    key: 'plan-filter',
    label: x.t('filter.plan'),
    options,
    value: chosen === '' ? ALL_PLANS : chosen,
    onSelect: (value) => act((st) => setField(st, 'plan', value === ALL_PLANS ? '' : value)),
  });
}

/**
 * The body of the Now tab: the bar and a card per plan with something to do; with nothing to do, one line. The chips count
 * by the search and the plan, not by their own group (they show what selecting them would bring).
 */
export function nowBody(el: Elements, s: PanelState, layout: Layout, x: Strings, act: Act): RenderElement {
  const { Box, Text, Button, Input } = el;
  const plans = s.last?.plans ?? [];
  if (plans.length === 0) return Box({ key: 'now', flexDirection: 'column', children: [] });
  const back = takeTaskFocusBack();
  const f = s.filters.now;
  const active = activeNowFilters(f);
  const ofPlan = f.plan === '' ? plans : plans.filter((p) => p.id === f.plan);
  const bySearch = { q: f.q, groups: [], track: '', tier: '' };
  const counts = countByState(
    ofPlan.flatMap((p) => p.tasks),
    bySearch,
  );
  const chips = NOW_GROUPS.filter((g) => (counts[g] ?? 0) > 0 || f.groups.includes(g)).map((g) => {
    const on = f.groups.includes(g);
    return Button({
      key: `chip-${g}`,
      label: `${on ? `${ACTIVE_MARK} ` : ''}${x.t(`group.${g}`)} (${counts[g] ?? 0})`,
      ...(on ? { variant: 'primary' as const } : {}),
      onPress: () => act((st) => toggleChip(st, { group: g })),
    });
  });
  const withFilter = { ...bySearch, groups: f.groups.length ? f.groups : [...NOW_GROUPS] };
  const filtered = active ? ofPlan.map((p) => ({ ...p, tasks: filter(p.tasks, withFilter) })) : plans;
  const ofNow = (ps: readonly PlanView[]): number =>
    ps.reduce((sum, p) => sum + p.tasks.filter((t) => NOW_GROUPS.includes(t.group)).length, 0);

  const searchRow = [
    Input({
      key: 'search',
      placeholder: x.t('filter.searchNow'),
      value: f.q,
      onInput: (value) => act((st) => setField(st, 'q', value)),
      onSubmit: () => undefined,
    }),
    ...(plans.length > 1 ? [planSelect(el, plans, f.plan, x, act)] : []),
  ];
  const clear = active
    ? [
        Box({
          key: 'filter-state',
          flexDirection: 'row',
          columnGap: 1,
          children: [
            Text({ key: 'n-of-m', dimColor: true, children: x.t('filter.nOfM', ofNow(filtered), ofNow(plans)) }),
            Button({ key: 'clear', label: x.t('filter.clearLabel'), onPress: () => act(clearFilters) }),
          ],
        }),
      ]
    : [];
  const bar = Box({
    key: 'filters',
    flexDirection: 'column',
    children: [
      Box({ key: 'search-row', flexDirection: layout === 'wide' ? 'row' : 'column', columnGap: 2, children: searchRow }),
      Box({ key: 'chips', flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: chips }),
      ...clear,
    ],
  });

  const view = nowView(filtered);
  if (active && view.plans.length === 0)
    return Box({
      key: 'now',
      flexDirection: 'column',
      children: [bar, Text({ key: 'no-result', dimColor: true, children: x.t('filter.noResultNow') })],
    });
  // With a filter in effect «nothing free» and «all done» would speak of the slice, not of the plan: left out.
  let notice: RenderElement[] = [];
  if (!active && view.empty !== null)
    notice = [Text({ key: 'notice', dimColor: true, children: x.t(view.empty === 'done' ? 'now.allDone' : 'now.nothingFree') })];
  return Box({
    key: 'now',
    flexDirection: 'column',
    children: [bar, ...notice, ...view.plans.map((r) => card(el, r, s, x, act, back))],
  });
}
