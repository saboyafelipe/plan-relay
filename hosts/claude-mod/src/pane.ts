// The pane's tree, built with the elements the surface hands out (`$.ui.resolve(e)`).
import type { Strings } from '@plan-relay/i18n';
import { TABS } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from './mod-api';

export const TITLE = 'Plan Relay';

/** A tab's name as the panel shows it: the same word in every language. */
function tabName(tab: string): string {
  return tab.charAt(0).toUpperCase() + tab.slice(1);
}

/** The empty pane: the title and the line of the tabs it will hold. */
export function emptyPane({ Box, Text }: Elements, strings: Strings): RenderElement {
  return Box({
    flexDirection: 'column',
    children: [
      Text({ key: 'title', bold: true, children: TITLE }),
      Text({ key: 'tabs', dimColor: true, children: strings.t('mod.tabs', TABS.map(tabName).join(' · ')) }),
    ],
  });
}
