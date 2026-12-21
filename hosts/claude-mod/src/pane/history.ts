// The History tab's body: the done plans waiting to be archived, on top, each with «Archive», which runs the plugin's
// archive skill in the session as the other prompt actions of the pane do; then the cards of the archived plans, latest
// first, each a line that opens its summary screen. The summary screen, in the mould of the «Last run» review, says what
// the plan's `SUMMARY.md` holds: the dates, the counts, the phases over time and the narrative, with «Back to History».
// The lists and the order are the panel model's (`historyView`, `summaryScreenView`); only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  closeSummary,
  openSummary,
  readableDate,
  shortDuration,
  type HistoryCardView,
  type HistoryInput,
  type HistoryView,
  type PanelState,
  type PlanView,
  type SummaryScreenView,
} from '@plan-relay/panel/model';
import { runAction } from '../actions/prompt';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { reporter, stateRows } from './action-state';
import { countText } from './detail';
import { TASK_GLYPHS } from './glyphs';
import type { Act } from './now';
import { card, rightColumn, taskLine } from './pieces';

const SEPARATOR = ' · ';

/** The panel model's History rules: which plans go where, and the summary screen of one archived plan. */
export interface HistoryModel {
  historyView: (plans: readonly PlanView[], history: readonly HistoryInput[]) => HistoryView;
  summaryScreenView: (history: readonly HistoryInput[], folder: string) => SummaryScreenView | undefined;
}

/** What every part of the tab needs. */
interface Ctx {
  el: Elements;
  x: Strings;
  act: Act;
  agent: Agent;
}

/**
 * The archived plan whose summary was just closed: its line takes the focus on the next draw of the list, once, as the line
 * of a task whose detail closes does. The pane draws one History at a time, so one slot is enough.
 */
let focusBack: string | undefined;

/** The key of a done plan's «Archive» button, where its state (queued, sent, dropped) shows in its place. */
export const archiveKey = (plan: string): string => `archive:${plan}`;

/** A done plan's row: its name, and «Archive» at the right, or the state of the archive asked for. */
function toArchiveRow(c: Ctx, p: PlanView): RenderElement {
  const key = archiveKey(p.id);
  const shown = stateRows(c, [key]);
  const action =
    shown.length > 0
      ? shown
      : [
          c.el.Button({
            key,
            label: c.x.t('history.archiveLabel', p.name),
            children: c.x.t('history.archive'),
            onPress: () => runAction(c.agent.run, { archive: p.name }, c.x, reporter(key, c.agent.redraw)),
          }),
        ];
  return c.el.Box({
    key: `to-archive:${p.id}`,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 1,
    children: [
      c.el.Box({
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        children: [c.el.Text({ key: `to-archive-name:${p.id}`, children: `${TASK_GLYPHS.done} ${p.name}` })],
      }),
      ...action,
    ],
  });
}

/** What an archived plan's line says at its right edge: the day it was archived and the tasks done. */
function cardRight(x: Strings, h: HistoryCardView): string {
  return [...(h.archived === null ? [] : [x.t('history.archivedOn', h.archived.slice(0, 10))]), x.t('history.tasks', h.tasksDone)].join(
    SEPARATOR,
  );
}

/** The link of a plan's pull request, when it has one. */
function prLink(c: Ctx, key: string, pr: string | null): RenderElement[] {
  return pr === null || pr === '' ? [] : [c.el.Markdown({ key, text: `[${c.x.t('history.pr')}](${pr})` })];
}

/**
 * What an archived plan's card adds below its line, as the panel's card does: the duration and the tokens in a dim caption,
 * and the link of the pull request. The phases over time stay on the summary screen, in text.
 */
function cardFacts(c: Ctx, h: HistoryCardView): RenderElement[] {
  const facts = [
    ...(h.duration === null ? [] : [`${c.x.t('history.duration')}: ${shortDuration(h.duration, c.x)}`]),
    ...(h.tokens > 0 ? [c.x.t('history.tokens', countText(c.x, h.tokens))] : []),
  ];
  return [
    ...(facts.length === 0
      ? []
      : [c.el.Text({ key: `history-facts:${h.id}`, dimColor: true, size: 'caption', wrap: 'wrap', children: facts.join(SEPARATOR) })]),
    ...prLink(c, `history-pr:${h.id}`, h.pr),
  ];
}

/** A heading of a card. */
function heading(c: Ctx, key: string, text: string): RenderElement {
  return c.el.Text({ key, size: 'caption', dimColor: true, children: text });
}

/** The list: the done plans to archive and the archived ones, or one line when there is neither. */
function list(c: Ctx, view: HistoryView): RenderElement {
  const { Box, Text } = c.el;
  if (view.toArchive.length === 0 && view.archived.length === 0)
    return Box({
      key: 'history',
      flexDirection: 'column',
      children: [Text({ key: 'history-empty', dimColor: true, children: c.x.t('history.empty') })],
    });
  const toArchive =
    view.toArchive.length === 0
      ? []
      : [
          card(c.el, {
            key: 'history-card:to-archive',
            children: [
              heading(c, 'history-title:to-archive', c.x.t('history.toArchive', view.toArchive.length)),
              ...view.toArchive.map((p) => toArchiveRow(c, p)),
            ],
          }),
        ];
  const focused = focusBack;
  focusBack = undefined;
  const archived =
    view.archived.length === 0
      ? []
      : [
          card(c.el, {
            key: 'history-card:archived',
            children: [
              heading(c, 'history-title:archived', c.x.t('history.archivedSection', view.archived.length)),
              ...view.archived.flatMap((h) => [
                taskLine(c.el, {
                  key: `history-line:${h.id}`,
                  glyph: TASK_GLYPHS.done,
                  title: h.name,
                  right: cardRight(c.x, h),
                  ...(focused === h.id ? { autoFocus: true } : {}),
                  onPress: () => c.act((st) => openSummary(st, h.id)),
                }),
                ...cardFacts(c, h),
              ]),
            ],
          }),
        ];
  return Box({ key: 'history', flexDirection: 'column', rowGap: 1, children: [...toArchive, ...archived] });
}

/** A fact of the summary: the label dim at the left, the value at the right. */
function fact(c: Ctx, id: string, label: string, value: string): RenderElement {
  return c.el.Box({
    key: `summary-fact:${id}`,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    children: [
      c.el.Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [c.el.Text({ dimColor: true, children: label })] }),
      rightColumn(c.el, value),
    ],
  });
}

/** The counts of the summary that are not zero, in one line: done, cancelled, abandoned, subtasks, escalations, runs. */
function counts(x: Strings, h: HistoryCardView): string {
  return [
    x.t('history.tasks', h.tasksDone),
    ...(h.tasksCancelled > 0 ? [x.t('history.cancelled', h.tasksCancelled)] : []),
    ...(h.tasksAbandoned > 0 ? [x.t('history.abandoned', h.tasksAbandoned)] : []),
    ...(h.subtasks > 0 ? [x.t('history.subtasks', h.subtasks)] : []),
    ...(h.escalations > 0 ? [x.t('history.escalations', h.escalations)] : []),
    ...(h.runs > 0 ? [x.t('history.runs', h.runs)] : []),
  ].join(SEPARATOR);
}

/** The summary screen of an archived plan, in place of the list: «Back to History» takes the focus when it opens. */
function summaryScreen(c: Ctx, screen: SummaryScreenView): RenderElement {
  const { Box, Button, Markdown, Text } = c.el;
  const h = screen.card;
  // The dates as the panel writes them; the duration is a length, so no «ago».
  const dates = [
    ...(h.started === null ? [] : [fact(c, 'started', c.x.t('history.started'), readableDate(h.started))]),
    ...(h.finished === null ? [] : [fact(c, 'finished', c.x.t('history.finished'), readableDate(h.finished))]),
    ...(h.duration === null ? [] : [fact(c, 'duration', c.x.t('history.duration'), shortDuration(h.duration, c.x))]),
  ];
  const phases =
    h.phases.length === 0
      ? []
      : [
          heading(c, 'summary-title:phases', c.x.t('history.phases')),
          ...h.phases.map((f) =>
            Text({
              key: `summary-phase:${f.phase}`,
              wrap: 'wrap',
              children: c.x.t('history.phase', f.phase, readableDate(f.started), readableDate(f.finished)),
            }),
          ),
        ];
  const pr = prLink(c, 'summary-pr', h.pr);
  const narrative =
    screen.narrative === ''
      ? [Text({ key: 'summary-empty', dimColor: true, children: c.x.t('history.summaryEmpty') })]
      : [Markdown({ key: 'summary-narrative', text: screen.narrative })];
  return card(c.el, {
    key: 'summary',
    children: [
      Box({
        key: 'summary-head',
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 1,
        children: [
          Button({
            key: 'summary-back',
            plain: true,
            autoFocus: true,
            label: `‹ ${c.x.t('history.summaryBack')}`,
            onPress: () => {
              focusBack = h.id;
              c.act(closeSummary);
            },
          }),
          Text({ key: 'summary-title', bold: true, children: c.x.t('history.summaryTitle', h.name) }),
        ],
      }),
      ...(h.archived === null
        ? []
        : [
            Text({
              key: 'summary-archived',
              dimColor: true,
              size: 'caption',
              children: c.x.t('history.archivedOn', readableDate(h.archived)),
            }),
          ]),
      ...dates,
      Text({ key: 'summary-counts', wrap: 'wrap', children: counts(c.x, h) }),
      ...(h.tokens > 0
        ? [Text({ key: 'summary-tokens', dimColor: true, children: c.x.t('history.tokens', countText(c.x, h.tokens)) })]
        : []),
      ...pr,
      ...phases,
      heading(c, 'summary-title:narrative', c.x.t('history.summaryNarrative')),
      ...narrative,
    ],
  });
}

/**
 * The body of the History tab: the summary screen of the archived plan it names, when the state has one still in the
 * reading; else the list. Before the first read, nothing.
 */
export function historyBody(el: Elements, s: PanelState, x: Strings, act: Act, agent: Agent, model: HistoryModel): RenderElement {
  if (s.last === undefined) return el.Box({ key: 'history', flexDirection: 'column', children: [] });
  const c: Ctx = { el, x, act, agent };
  const history = s.last.history ?? [];
  const screen = s.summary === undefined ? undefined : model.summaryScreenView(history, s.summary);
  if (screen !== undefined) return summaryScreen(c, screen);
  return list(c, model.historyView(s.last.plans, history));
}
