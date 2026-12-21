// The dependency graph of a plan view, for the screens that draw it. Pure: the graph itself is built by core/reader.
import { buildPlanGraph } from '@plan-relay/reader';
import type { GraphView, PlanView } from './view';

/**
 * The graph of the plan. It reads the plan view, which carries every task field the graph needs (`blockedBy`, `group`,
 * `tier`, `nextStep`, the phases and `parallel`), in the shape of the `status --json` keys the builder takes.
 */
export function graphView(plan: PlanView): GraphView {
  return buildPlanGraph({
    plan: plan.id,
    planName: plan.name,
    planRelativePath: plan.id,
    status: {
      progress: { done: plan.done, total: plan.total, pct: plan.pct },
      phases: plan.phases,
      tasks: plan.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        file: t.file,
        group: t.group,
        type: t.type,
        track: t.track,
        tier: t.tier,
        blocked_by: t.blockedBy,
        next_step: t.nextStep,
      })),
      parallel: plan.parallel,
    },
  });
}
