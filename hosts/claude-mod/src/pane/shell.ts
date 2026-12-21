// The pane's shell: the title with the time of the last read and the refresh glyph (marked while a read runs), the panel's
// Now, Plans, History and Ideas tabs as a segmented row of Buttons with their dim counters (the panel's ones as the VS Code
// panel shows them) and the keys 1 to 4, the notice of the last action, and the body of the active tab (Now starts with
// the cards that wait on the owner); a task's detail opens inside the tab, below its line. An inline confirmation draws in the row of
// buttons it was asked from, not here; switching tabs drops it.
import type { Strings } from '@plan-relay/i18n';
import { historyView, summaryScreenView, TABS, tabCounters, tabLabels, type PanelState, type Tab } from '@plan-relay/panel/model';
import type { InboxMessage } from '../data/inbox';
import type { RunMessage } from '../data/run';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { clearActionState } from './action-state';
import { drawn, dropConfirmation } from './confirm';
import type { OpenTasks } from './detail';
import type { OpenIdeas } from './idea-detail';
import { ACTIVE_MARK, TASK_GLYPHS } from './glyphs';
import { historyBody, type HistoryModel } from './history';
import { ideasBody } from './ideas';
import { waitingSection } from './inbox';
import { clearNotice, noticeRows } from './notice';
import { nowBody } from './now';
import { CARD_BACKGROUND } from './pieces';
import { plansBody } from './plans';
import { hasSvg } from './progress';

export const TITLE = 'Plan Relay';

/** The glyph of «Refresh». */
const REFRESH_GLYPH = '↻';

export { ACTIVE_MARK };

/** No run review read: what a caller that does not pass any gets. */
const NO_RUNS: RunMessage = new Map();

export interface ShellActions {
  selectTab: (tab: Tab) => void;
  refresh: () => void;
  /** Applies a transition of the panel's state to this pane: a filter, a section, a page. */
  act: (transition: (s: PanelState) => PanelState) => void;
  /** What the action buttons call: the host's closures and a redraw. */
  agent: Agent;
  /** The task details open in this pane; without them, none opens. */
  details?: OpenTasks;
  /** The idea details open in this pane; without them, none opens. */
  ideaDetails?: OpenIdeas;
}

/** The History rules the tab draws from: the panel model's, the same the VS Code panel uses. */
const HISTORY_MODEL: HistoryModel = { historyView, summaryScreenView };

/** The key that shows each tab: navigation only, the same on every surface. */
const TAB_KEYS: Readonly<Record<Tab, string>> = { now: '1', plans: '2', history: '3', ideas: '4' };

function body(
  el: Elements,
  s: PanelState,
  x: Strings,
  actions: ShellActions,
  runs: RunMessage,
  inbox: InboxMessage | undefined,
): RenderElement {
  const { act, agent, details, ideaDetails } = actions;
  // A task's detail opens below its own line, inside the list of Plans or Now.
  let row: RenderElement;
  if (s.tab === 'plans') row = plansBody(el, s, x, act, agent, runs, details);
  else if (s.tab === 'now') {
    // «Waiting on you» opens the tab, above the tab's own sections.
    row = el.Box({
      key: 'now-all',
      flexDirection: 'column',
      children: [waitingSection(el, s, inbox, x, agent, act), nowBody(el, s, x, act, agent, details)],
    });
  } else if (s.tab === 'history') row = historyBody(el, s, x, act, agent, HISTORY_MODEL);
  else row = ideasBody(el, s, x, act, agent, ideaDetails);
  return el.Box({ key: 'body', flexDirection: 'column', marginTop: 1, children: [...noticeRows(el), row] });
}

/**
 * The elements `el` with a note of whether any control was drawn with `autoFocus`: what the body asks the focus for (a
 * line given back its focus, a detail just opened, a confirmation's «Back»). The other constructors are `el`'s own, so a
 * surface with `Svg` keeps it.
 */
function noticingFocus(el: Elements): { el: Elements; asked: () => boolean } {
  let asked = false;
  const note =
    <P extends { autoFocus?: true }>(make: (props: P) => RenderElement) =>
    (props: P) => {
      if (props.autoFocus === true) asked = true;
      return make(props);
    };
  return {
    el: { ...el, Button: note(el.Button), Input: note(el.Input), Select: note(el.Select) },
    asked: () => asked,
  };
}

export function shell(
  el: Elements,
  s: PanelState,
  x: Strings,
  actions: ShellActions,
  inbox: InboxMessage | undefined = undefined,
  runs: RunMessage = NO_RUNS,
): RenderElement {
  const { Box, Text, Button } = el;
  // The body first: the active tab takes the focus only when nothing in the body asks for it on this draw. The tab comes
  // first in the tree, so with its own `autoFocus` it would always win.
  const noticed = noticingFocus(el);
  const content = body(noticed.el, s, x, actions, runs, inbox);
  const tabFocus = noticed.asked() ? {} : { autoFocus: true as const };
  const labels = tabLabels(x);
  const { counters, ofOwner } = tabCounters(s.last?.plans ?? [], s.last?.ideas);
  // Once the Inbox is read, the mark counts the cards of «Waiting on you», in-progress ones included, so the two agree.
  const waiting = inbox?.total ?? ofOwner;
  const ownerMark = (tab: Tab) =>
    tab === 'now' && waiting > 0 ? [' ', Text({ key: 'owner-mark', color: 'warning', children: `${TASK_GLYPHS.owner} ${waiting}` })] : [];
  const graphical = hasSvg(el);
  // The terminal marks the active tab in text and draws it primary. A graphical surface draws the mockup's segmented
  // control: the active tab a pill on the track, the others dim text, which tells them apart with no mark and no color.
  const look = (active: boolean) => {
    if (!graphical) return active ? { variant: 'primary' as const, ...tabFocus } : {};
    return active ? tabFocus : { plain: true as const, dimColor: true };
  };
  const tabs = TABS.map((tab) =>
    Button({
      key: `tab-${tab}`,
      hotkey: TAB_KEYS[tab],
      ...look(tab === s.tab),
      onPress: () => {
        dropConfirmation();
        clearNotice();
        clearActionState();
        actions.selectTab(tab);
      },
      children: [
        ...(tab === s.tab && !graphical ? [`${ACTIVE_MARK} `] : []),
        labels[tab],
        ' ',
        Text({ dimColor: true, tabular: true, children: String(counters[tab]) }),
        ...ownerMark(tab),
      ],
    }),
  );
  const refreshWords = s.loading ? x.t('panel.refreshing') : x.t('panel.refresh');
  // A graphical surface draws the glyph alone, the words its accessible name; the terminal draws the label, so both.
  const refresh = Button({
    key: 'refresh',
    plain: true,
    ...(graphical ? { label: refreshWords, children: REFRESH_GLYPH } : { label: `${REFRESH_GLYPH} ${refreshWords}` }),
    ...(s.loading ? { dimColor: true } : {}),
    onPress: () => {
      if (!s.loading) actions.refresh();
    },
  });
  const updated = s.last
    ? [Text({ key: 'updated', dimColor: true, size: 'caption', children: x.t('panel.updatedAt', s.last.updated) })]
    : [];
  const top = Box({
    key: 'top',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 2,
    children: [
      Text({ key: 'title', bold: true, children: TITLE }),
      Box({ key: 'actions', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, children: [...updated, refresh] }),
    ],
  });
  // The track spans the pane and each tab takes a quarter of it, from no width, so the four stay equal whatever their text.
  const tabRow = graphical
    ? Box({
        key: 'tabs',
        flexDirection: 'row',
        backgroundColor: CARD_BACKGROUND,
        padding: 'xs',
        marginTop: 1,
        children: tabs.map((tab) => Box({ width: 0, flexGrow: 1, flexDirection: 'row', justifyContent: 'center', children: [tab] })),
      })
    : Box({ key: 'tabs', flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, marginTop: 1, children: tabs });
  const tree = Box({ key: 'pane', flexDirection: 'column', children: [top, tabRow, content] });
  drawn();
  actions.details?.drawn();
  actions.ideaDetails?.drawn();
  return tree;
}
