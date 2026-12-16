// The top of the Plans tab: the toolbar (the short search at the left; at the right the state Select and «Filters», with
// the number of filters in effect), the filter panel «Filters» opens under it (the state chips, track and tier, the
// grouping, «clear» and «done»), and the result line with «collapse all». The rules are the panel model's, which does
// not change: the Select only applies a combination of chips through the chip transition, and the panel's open state is
// the model's advanced part, which already belongs to each tab.
import type { Strings } from '@plan-relay/i18n';
import {
  clearFilters,
  collapseAll,
  countByState,
  filter,
  setField,
  setView,
  STATE_ORDER,
  toggleAdvanced,
  toggleChip,
  type PanelState,
  type PlanView,
  type TaskGroup,
  type TaskView,
} from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { ACTIVE_MARK, TASK_GLYPHS } from './glyphs';
import type { Act } from './now';
import { card } from './pieces';
import { hasSvg } from './progress';

/** The Select's value for «all» in track and tier: a track or tier named `*` is not a thing. */
const ALL = '*';

/** The key that opens and closes the filter panel: a letter, never an action (the keys only navigate). */
export const FILTERS_HOTKEY = 'f';

/** The states a finished task is in: what «Active» leaves out. */
const FINISHED: ReadonlySet<TaskGroup> = new Set(['done', 'cancelled', 'abandoned']);

/** The state Select's options, each a combination of the model's chips; `custom` is any other combination. */
const PRESETS = {
  all: [],
  active: STATE_ORDER.filter((g) => !FINISHED.has(g)),
  done: ['done'],
} as const satisfies Record<string, readonly TaskGroup[]>;

type Preset = keyof typeof PRESETS;
export type StateChoice = Preset | 'custom';

const PRESET_LABELS = {
  all: 'plans.showAll',
  active: 'plans.showActive',
  done: 'plans.showDone',
  custom: 'plans.showCustom',
} as const satisfies Record<StateChoice, string>;

/** What the top of the tab needs: the elements, the state, the strings, how to act and the plans read. */
export interface ToolbarCtx {
  el: Elements;
  s: PanelState;
  x: Strings;
  act: Act;
  plans: readonly PlanView[];
  /** How many plans the filters leave in view. */
  shown: number;
}

/** The Select's option the chips on make, or `custom`. */
export function stateChoice(groups: readonly TaskGroup[]): StateChoice {
  const on = new Set(groups);
  for (const [name, list] of Object.entries(PRESETS) as [Preset, readonly TaskGroup[]][])
    if (list.length === on.size && list.every((g) => on.has(g))) return name;
  return 'custom';
}

/** Turns the chips of `preset` on and every other off, one chip transition at a time. */
function applyChoice(s: PanelState, preset: Preset): PanelState {
  const want = new Set<TaskGroup>(PRESETS[preset]);
  let st = s;
  for (const g of STATE_ORDER) if (want.has(g) !== st.filters.plans.groups.includes(g)) st = toggleChip(st, { group: g });
  return st;
}

/** The filters in effect beyond what the toolbar already shows: chips no option names, the track, the tier and the grouping. */
export function filtersOn(s: PanelState): number {
  const f = s.filters.plans;
  return [stateChoice(f.groups) === 'custom', f.track !== '', f.tier !== '', s.view === 'status'].filter(Boolean).length;
}

function stateSelect(c: ToolbarCtx): RenderElement {
  const chosen = stateChoice(c.s.filters.plans.groups);
  const names: StateChoice[] = chosen === 'custom' ? ['all', 'active', 'done', 'custom'] : ['all', 'active', 'done'];
  return c.el.Select({
    key: 'filter-state',
    label: c.x.t('plans.show'),
    options: names.map((v) => ({ value: v, label: c.x.t(PRESET_LABELS[v]) })),
    value: chosen,
    onSelect: (value) => {
      if (value in PRESETS) c.act((st) => applyChoice(st, value as Preset));
    },
  });
}

/** The toolbar: one row that wraps, the search, a growing space, the state Select and «Filters». */
function toolRow(c: ToolbarCtx): RenderElement {
  const { Box, Button, Input } = c.el;
  const n = filtersOn(c.s);
  return Box({
    key: 'search-row',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 1,
    children: [
      Input({
        key: 'search',
        placeholder: c.x.t(hasSvg(c.el) ? 'filter.searchTasksShort' : 'filter.search'),
        value: c.s.filters.plans.q,
        onInput: (value) => c.act((st) => setField(st, 'q', value)),
        onSubmit: () => undefined,
      }),
      Box({ flexGrow: 1 }),
      stateSelect(c),
      Button({
        key: 'advanced',
        label: n > 0 ? c.x.t('plans.filtersOn', n) : c.x.t('plans.filters'),
        hotkey: FILTERS_HOTKEY,
        onPress: () => c.act(toggleAdvanced),
      }),
    ],
  });
}

/** A Select of the panel: «all» and the values, with a saved value that disappeared still selectable. */
function fieldSelect(c: ToolbarCtx, field: 'track' | 'tier', values: readonly string[], chosen: string): RenderElement {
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

/** A line of the panel: its caption, then what it holds, wrapping. */
function panelLine(c: ToolbarCtx, key: string, caption: string | undefined, children: readonly RenderElement[]): RenderElement {
  const { Box, Text } = c.el;
  const head = caption === undefined ? [] : [Text({ dimColor: true, size: 'caption', children: caption })];
  return Box({ key, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, children: [...head, ...children] });
}

/**
 * The state chips: one per state with tasks (or chosen), with its glyph, its word and how many the search leaves. The one
 * on is a Button in the default look and marked; the one off is plain and dim.
 */
function chips(c: ToolbarCtx, all: readonly TaskView[]): RenderElement[] {
  const f = c.s.filters.plans;
  const counts = countByState(all, f);
  return STATE_ORDER.filter((g) => (counts[g] ?? 0) > 0 || f.groups.includes(g)).map((g) => {
    const on = f.groups.includes(g);
    return c.el.Button({
      key: `chip-${g}`,
      label: `${on ? `${ACTIVE_MARK} ` : ''}${TASK_GLYPHS[g]} ${c.x.t(`group.${g}`)} ${counts[g] ?? 0}`,
      ...(on ? {} : { plain: true as const, dimColor: true }),
      onPress: () => c.act((st) => toggleChip(st, { group: g })),
    });
  });
}

function viewButton(c: ToolbarCtx, v: 'phase' | 'status'): RenderElement {
  const on = c.s.view === v;
  const name = c.x.t(v === 'phase' ? 'filter.byPhase' : 'filter.byState');
  return c.el.Button({
    key: `view-${v}`,
    label: `${on ? `${ACTIVE_MARK} ` : ''}${name}`,
    ...(on ? { variant: 'primary' as const } : {}),
    onPress: () => c.act((st) => setView(st, v)),
  });
}

/** The panel «Filters» opens: a card with the chips, track and tier, the grouping, and «clear» and «done» at the right. */
function filterPanel(c: ToolbarCtx, all: readonly TaskView[]): RenderElement {
  const { Box, Button } = c.el;
  const f = c.s.filters.plans;
  const tracks = [...new Set(all.map((t) => t.track).filter(Boolean))].sort();
  const tiers = [...new Set(all.map((t) => t.tier))].sort();
  return card(c.el, {
    key: 'filter-panel',
    children: [
      panelLine(c, 'filter-states', c.x.t('plans.stateCaption'), chips(c, all)),
      panelLine(c, 'advanced-part', undefined, [fieldSelect(c, 'track', tracks, f.track), fieldSelect(c, 'tier', tiers, f.tier)]),
      panelLine(c, 'filter-group', c.x.t('plans.groupCaption'), [
        viewButton(c, 'phase'),
        viewButton(c, 'status'),
        Box({ flexGrow: 1 }),
        Button({ key: 'clear', plain: true, label: c.x.t('filter.clearLabel'), onPress: () => c.act(clearFilters) }),
        Button({ key: 'filters-done', label: c.x.t('plans.filtersDone'), onPress: () => c.act(toggleAdvanced) }),
      ]),
    ],
  });
}

/** The result line: plans and tasks in view of all, and «collapse all» at the right. */
function resultLine(c: ToolbarCtx, all: readonly TaskView[]): RenderElement {
  const { Box, Button, Text } = c.el;
  const tasks = filter(all, c.s.filters.plans).length;
  const text = c.shown === 1 ? c.x.t('plans.resultOne', tasks, all.length) : c.x.t('plans.result', c.shown, tasks, all.length);
  return Box({
    key: 'result-line',
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    children: [
      Box({
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        children: [Text({ key: 'n-of-m', dimColor: true, size: 'caption', children: text })],
      }),
      Box({
        flexShrink: 0,
        children: [Button({ key: 'collapse-all', plain: true, label: c.x.t('panel.collapseAll'), onPress: () => c.act(collapseAll) })],
      }),
    ],
  });
}

/** The top of the tab: the toolbar, the filter panel when open, and the result line. */
export function plansToolbar(c: ToolbarCtx): RenderElement {
  const all = c.plans.flatMap((p) => p.tasks);
  return c.el.Box({
    key: 'filters',
    flexDirection: 'column',
    children: [toolRow(c), ...(c.s.advanced ? [filterPanel(c, all)] : []), resultLine(c, all)],
  });
}
