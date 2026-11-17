// The pane's shell: the Now, Plans and Ideas tabs as Buttons with the counters the VS Code panel shows, «Refresh» (marked
// while a read runs), the time of the last read, and the body of the active tab. The bodies are the views' own; until a
// tab has one, it shows its title only.
import type { Strings } from '@plan-relay/i18n';
import { TABS, tabCounters, tabLabels, type PanelState, type Tab } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { openedTask, taskDetailBody } from './detail';
import { ACTIVE_MARK } from './glyphs';
import { ideasBody } from './ideas';
import { nowBody } from './now';
import { plansBody } from './plans';
import type { Layout } from './width';

export const TITLE = 'Plan Relay';

export { ACTIVE_MARK };

export interface ShellActions {
  selectTab: (tab: Tab) => void;
  refresh: () => void;
  /** Applies a transition of the panel's state to this pane: a filter, a section, a page. */
  act: (transition: (s: PanelState) => PanelState) => void;
}

/** A tab's text: its name and counter, with the tasks waiting on the owner said in words. */
export function tabText(label: string, count: number, ofOwner: number, active: boolean, x: Strings): string {
  const owner = ofOwner > 0 ? ` · ${x.t('tabs.ofOwner', ofOwner)}` : '';
  return `${active ? `${ACTIVE_MARK} ` : ''}${label} (${count})${owner}`;
}

function body(el: Elements, s: PanelState, label: string, layout: Layout, x: Strings, actions: ShellActions): RenderElement {
  const title = el.Text({ key: 'tab-title', bold: true, children: label });
  let rows: RenderElement[];
  // A task's detail takes the place of the list of Plans or Now it was opened from; a task gone from the plan leaves the list.
  const opened = s.tab === 'ideas' ? undefined : openedTask(s);
  if (opened) rows = [taskDetailBody(el, opened.plan, opened.task, x, actions.act)];
  else if (s.tab === 'plans') rows = [plansBody(el, s, layout, x, actions.act)];
  else if (s.tab === 'now') rows = [nowBody(el, s, layout, x, actions.act)];
  else rows = [ideasBody(el, s, layout, x, actions.act)];
  return el.Box({ key: 'body', flexDirection: 'column', marginTop: 1, children: [title, ...rows] });
}

export function shell(el: Elements, s: PanelState, layout: Layout, x: Strings, actions: ShellActions): RenderElement {
  const { Box, Text, Button } = el;
  const labels = tabLabels(x);
  const { counters, ofOwner } = tabCounters(s.last?.plans ?? [], s.last?.ideas);
  const tabs = TABS.map((tab) =>
    Button({
      key: `tab-${tab}`,
      label: tabText(labels[tab], counters[tab], tab === 'now' ? ofOwner : 0, tab === s.tab, x),
      ...(tab === s.tab ? { variant: 'primary' as const, autoFocus: true as const } : {}),
      onPress: () => actions.selectTab(tab),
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
  return Box({ key: 'pane', flexDirection: 'column', children: [top, body(el, s, labels[s.tab], layout, x, actions)] });
}
