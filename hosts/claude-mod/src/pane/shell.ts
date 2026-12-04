// The pane's shell: the mod's Inbox tab, then the panel's Now, Plans and Ideas tabs, as Buttons with their counters (the
// panel's ones as the VS Code panel shows them), «Refresh» (marked while a read runs), the time of the last read, the
// notice of the last action, and the body of the active tab: an inline confirmation, else the inbox, a task's detail or
// the tab's own body.
import type { Strings } from '@plan-relay/i18n';
import { tabCounters, tabLabels, type PanelState } from '@plan-relay/panel/model';
import type { RunMessage } from '../data/run';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { confirmBody, drawn, dropConfirmation } from './confirm';
import { openedTask, taskDetailBody } from './detail';
import { ACTIVE_MARK } from './glyphs';
import { ideasBody } from './ideas';
import { inboxBody } from './inbox';
import { clearNotice, noticeRows } from './notice';
import { nowBody } from './now';
import { plansBody } from './plans';
import { INBOX_TAB, MOD_TABS, type InboxPane, type ModTab } from './state';
import type { Layout } from './width';

export const TITLE = 'Plan Relay';

export { ACTIVE_MARK };

/** No inbox tab shown and no inbox read: what a caller that does not pass one gets. */
const NO_INBOX: InboxPane = { active: false, message: undefined };

/** No run review read: what a caller that does not pass any gets. */
const NO_RUNS: RunMessage = new Map();

export interface ShellActions {
  selectTab: (tab: ModTab) => void;
  refresh: () => void;
  /** Applies a transition of the panel's state to this pane: a filter, a section, a page. */
  act: (transition: (s: PanelState) => PanelState) => void;
  /** What the action buttons call: the host's closures and a redraw. */
  agent: Agent;
}

/** A tab's text: its name and counter, with the tasks waiting on the owner said in words. */
export function tabText(label: string, count: number, ofOwner: number, active: boolean, x: Strings): string {
  const owner = ofOwner > 0 ? ` · ${x.t('tabs.ofOwner', ofOwner)}` : '';
  return `${active ? `${ACTIVE_MARK} ` : ''}${label} (${count})${owner}`;
}

function body(
  el: Elements,
  s: PanelState,
  label: string,
  layout: Layout,
  x: Strings,
  actions: ShellActions,
  runs: RunMessage,
): RenderElement {
  const title = el.Text({ key: 'tab-title', bold: true, children: label });
  const { act, agent } = actions;
  // A confirmation takes the place of the body; a task's detail, that of the list of Plans or Now it was opened from; a
  // task gone from the plan leaves the list.
  const asked = confirmBody(el, x, agent.redraw);
  const opened = s.tab === 'ideas' ? undefined : openedTask(s);
  let row: RenderElement;
  if (asked) row = asked;
  else if (opened) row = taskDetailBody(el, opened.plan, opened.task, x, act, agent);
  else if (s.tab === 'plans') row = plansBody(el, s, layout, x, act, agent, runs);
  else if (s.tab === 'now') row = nowBody(el, s, layout, x, act);
  else row = ideasBody(el, s, layout, x, act, agent);
  return el.Box({ key: 'body', flexDirection: 'column', marginTop: 1, children: [title, ...noticeRows(el), row] });
}

export function shell(
  el: Elements,
  s: PanelState,
  layout: Layout,
  x: Strings,
  actions: ShellActions,
  inbox: InboxPane = NO_INBOX,
  runs: RunMessage = NO_RUNS,
): RenderElement {
  const { Box, Text, Button } = el;
  const labels: Record<ModTab, string> = { [INBOX_TAB]: x.t('inbox.tab'), ...tabLabels(x) };
  const { counters: panel, ofOwner } = tabCounters(s.last?.plans ?? [], s.last?.ideas);
  const counters: Record<ModTab, number> = { [INBOX_TAB]: inbox.message?.total ?? 0, ...panel };
  const active: ModTab = inbox.active ? INBOX_TAB : s.tab;
  const tabs = MOD_TABS.map((tab) =>
    Button({
      key: `tab-${tab}`,
      label: tabText(labels[tab], counters[tab], tab === 'now' ? ofOwner : 0, tab === active, x),
      ...(tab === active ? { variant: 'primary' as const, autoFocus: true as const } : {}),
      onPress: () => {
        dropConfirmation();
        clearNotice();
        actions.selectTab(tab);
      },
    }),
  );
  const refresh = Button({
    key: 'refresh',
    label: s.loading ? x.t('panel.refreshing') : x.t('panel.refresh'),
    ...(s.loading ? { dimColor: true } : {}),
    onPress: () => {
      if (!s.loading) actions.refresh();
    },
  });
  const updated = s.last ? [Text({ key: 'updated', dimColor: true, children: x.t('panel.updatedAt', s.last.updated) })] : [];
  const top = Box({
    key: 'top',
    flexDirection: layout === 'wide' ? 'row' : 'column',
    columnGap: 2,
    children: [
      Box({ key: 'tabs', flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: tabs }),
      Box({ key: 'actions', flexDirection: 'row', columnGap: 1, children: [refresh, ...updated] }),
    ],
  });
  const shown = inbox.active
    ? Box({
        key: 'body',
        flexDirection: 'column',
        marginTop: 1,
        children: [
          Text({ key: 'tab-title', bold: true, children: labels[INBOX_TAB] }),
          ...noticeRows(el),
          // An answer's confirmation takes the place of the cards, as elsewhere of the body.
          confirmBody(el, x, actions.agent.redraw) ?? inboxBody(el, inbox.message, x, actions.agent),
        ],
      })
    : body(el, s, labels[s.tab], layout, x, actions, runs);
  const tree = Box({ key: 'pane', flexDirection: 'column', children: [top, shown] });
  drawn();
  return tree;
}
