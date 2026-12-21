// The Now tab's body, below «Waiting on you»: «In progress» and «Unblock next», each a card with a collapsible section row
// and a line per task of every plan, the age or what the task waits on at the right edge. The free tasks lead «Unblock
// next», marked «free», the ones that unblock most first. Only the active plans count: a done one waits in History. Pressing a line opens the task's detail below it, as in Plans,
// and pressing it again closes it. There is no filter bar: a filter saved by an earlier version is
// ignored, so Now always shows everything. The order and the lists are the panel model's (`nowView`), the same the VS
// Code panel draws from; only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  isActivePlan,
  nowKey,
  nowSectionsByDefault,
  nowView,
  PER_PAGE,
  pageKey,
  shortDuration,
  showMore,
  toggleNowSection,
  type NowItem,
  type PanelState,
  type PlanView,
  type TaskGroup,
  type TaskRef,
} from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { OpenTasks, taskDetail, goalReader, type DetailCtx } from './detail';
import { TASK_GLYPHS } from './glyphs';
import { card, sectionRow, taskLine } from './pieces';

/** Applies a transition of the panel's state to the pane. */
export type Act = (transition: (s: PanelState) => PanelState) => void;

/**
 * The plan in the keys of the open sections and pages of the saved state: Now's sections span every plan, so none is a
 * plan's, and the panel model keeps the keys with no plan when a new read prunes what cited a plan that is gone.
 */
const SCOPE = '';

const SEPARATOR = ' · ';

/** A task of some plan, with what its row needs. */
interface Row {
  plan: PlanView;
  item: NowItem;
}

function openedSections(s: PanelState): Set<string> {
  return new Set(s.openPhases[nowKey(SCOPE)] ?? nowSectionsByDefault());
}

/** What a row says at its right edge; with more than one plan it starts with the plan's name, since an ID repeats between plans. */
function right(r: Row, parts: string[], several: boolean): string | undefined {
  const all = several ? [r.plan.name, ...parts] : parts;
  return all.length === 0 ? undefined : all.join(SEPARATOR);
}

/** A task's line, the next step under it cut at two lines, and below them, while open, the task's detail. */
function line(c: DetailCtx, r: Row, text: string | undefined, nextStep: string | undefined): RenderElement {
  const { el, x } = c;
  const t = r.item.task;
  const ref: TaskRef = { plan: r.plan.id, id: t.id };
  const key = `${r.plan.id}:${t.id}`;
  const row = taskLine(el, {
    key: `now-line:${key}`,
    glyph: TASK_GLYPHS[t.group],
    ...(t.group === 'in-progress' ? { glyphColor: 'suggestion' as const } : {}),
    id: t.id,
    title: t.title,
    ...(text === undefined ? {} : { right: text }),
    ...(c.details.focusLine(ref) ? { autoFocus: true } : {}),
    onPress: () => c.details.toggle(ref, goalReader(c.agent, r.plan, t)),
  });
  const open = c.details.has(ref);
  // The detail says the next step whole: the line's cut copy goes while it is open.
  const sub =
    nextStep && !open
      ? [
          el.Text({
            key: `now-next:${key}`,
            dimColor: true,
            size: 'caption',
            wrap: 'wrap',
            maxLines: 2,
            children: `${x.t('detail.nextStep')}: ${nextStep}`,
          }),
        ]
      : [];
  const detail = open ? [taskDetail(c, r.plan, t)] : [];
  if (sub.length === 0 && detail.length === 0) return row;
  return el.Box({ key: `now-task:${key}`, flexDirection: 'column', children: [row, ...sub, ...detail] });
}

/** A section: its row, and while open a page of its lines with «show more» for the rest. */
function section(
  el: Elements,
  s: PanelState,
  group: TaskGroup,
  title: string,
  rows: readonly RenderElement[],
  act: Act,
  x: Strings,
): RenderElement {
  const open = openedSections(s).has(group);
  const list = `now:${group}`;
  const shown = Math.max(s.pages[pageKey(SCOPE, list)] ?? PER_PAGE, PER_PAGE);
  const rest = rows.length - shown;
  const body = open ? rows.slice(0, shown) : [];
  const more =
    open && rest > 0
      ? [
          el.Button({
            key: `more:${group}`,
            plain: true,
            label: x.t('panel.showMore', Math.min(rest, PER_PAGE), rest),
            onPress: () => act((st) => showMore(st, SCOPE, list)),
          }),
        ]
      : [];
  return card(el, {
    key: `now-card:${group}`,
    children: [
      sectionRow(el, {
        key: `section:${group}`,
        open,
        title,
        count: String(rows.length),
        onPress: () => act((st) => toggleNowSection(st, SCOPE, group)),
      }),
      ...body,
      ...more,
    ],
  });
}

/**
 * The body of the Now tab below «Waiting on you»: «In progress» and «Unblock next» over every plan, or one line when there
 * is nothing to do. A section with no task has no card.
 */
export function nowBody(
  el: Elements,
  s: PanelState,
  x: Strings,
  act: Act,
  agent: Agent,
  details: OpenTasks = new OpenTasks(),
): RenderElement {
  const { Box, Text } = el;
  const read = s.last?.plans ?? [];
  if (read.length === 0) return Box({ key: 'now', flexDirection: 'column', children: [] });
  // Only the active plans: a done one waits in History to be archived.
  const plans = read.filter(isActivePlan);
  if (plans.length === 0)
    return Box({
      key: 'now',
      flexDirection: 'column',
      marginTop: 1,
      children: [Text({ key: 'notice', dimColor: true, children: x.t('now.allDone') })],
    });
  const c: DetailCtx = { el, x, agent, details };
  const view = nowView(plans);
  const several = plans.length > 1;
  const flat = (pick: (r: (typeof view.plans)[number]) => NowItem[]): Row[] =>
    view.plans.flatMap((r) => pick(r).map((item) => ({ plan: r.plan, item })));
  const running = flat((r) => r.running);
  // Free tasks lead, the ones that unblock most first (the sort is stable, so a tie keeps the plan order); then those waiting.
  const free = flat((r) => r.available).sort((a, b) => b.item.task.pendingUnblocks - a.item.task.pendingUnblocks);
  const waiting = flat((r) => r.next);

  const runningRows = running.map((r) => {
    const t = r.item.task;
    const parts = [
      ...(t.duration === null ? [] : [shortDuration(t.duration, x)]),
      ...(t.paused && t.pausedOn?.length ? [x.t('now.paused', t.pausedOn.join(', '))] : []),
    ];
    return line(c, r, right(r, parts, several), t.nextStep ?? undefined);
  });
  const nextRows = [
    ...free.map((r) => {
      const n = r.item.task.pendingUnblocks;
      const parts = [x.t('now.freeTag'), ...(n > 0 ? [x.t('now.unblocks', String(n))] : [])];
      return line(c, r, right(r, [parts.join(SEPARATOR)], several), undefined);
    }),
    ...waiting.map((r) => {
      const on = r.item.task.waitingOn;
      return line(c, r, right(r, on.length > 0 ? [x.t('panel.waits', on.join(', '))] : [], several), undefined);
    }),
  ];

  const notice =
    view.empty === null
      ? []
      : [Text({ key: 'notice', dimColor: true, children: x.t(view.empty === 'done' ? 'now.allDone' : 'now.nothingFree') })];
  const cards = [
    ...(runningRows.length > 0 ? [section(el, s, 'in-progress', x.t('now.inProgress'), runningRows, act, x)] : []),
    ...(nextRows.length > 0 ? [section(el, s, 'blocked', x.t('now.next'), nextRows, act, x)] : []),
  ];
  return Box({ key: 'now', flexDirection: 'column', rowGap: 1, marginTop: 1, children: [...notice, ...cards] });
}
