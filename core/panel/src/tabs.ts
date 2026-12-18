// The tab row's data, apart from its HTML: each tab's label and counter, so a host that draws the tabs with something
// other than a webview shows the same numbers.
import type { Strings } from '@plan-relay/i18n';
import { isActivePlan, planStateOfView, type IdeasView, type PlanView } from './view';
import type { Tab } from './types';

export interface TabCounters {
  counters: Record<Tab, number>;
  /** The tasks waiting on the owner, inside the Now counter. */
  ofOwner: number;
}

/**
 * The counters say what asks for you: Now, what is in progress, the owner's or available (the Now body); Plans, the
 * active plans; History, the done plans waiting to be archived; Ideas, the open ones (neither `mapped` nor `invalid`).
 */
export function tabCounters(plans: readonly Pick<PlanView, 'tasks' | 'state'>[], ideas: Pick<IdeasView, 'items'> | undefined): TabCounters {
  const tasksIn = (group: string): number => plans.reduce((sum, p) => sum + p.tasks.filter((t) => t.group === group).length, 0);
  const ofOwner = tasksIn('owner');
  return {
    ofOwner,
    counters: {
      now: tasksIn('in-progress') + ofOwner + tasksIn('available'),
      plans: plans.filter(isActivePlan).length,
      history: plans.filter((p) => planStateOfView(p) === 'done').length,
      ideas: ideas?.items.filter((i) => i.status !== 'mapped' && i.status !== 'invalid').length ?? 0,
    },
  };
}

/** Each tab's label in the language of `x`. */
export function tabLabels(x: Strings): Record<Tab, string> {
  return { now: x.t('view.now'), plans: x.t('view.plans'), history: x.t('history.title'), ideas: x.t('ideas.title') };
}
