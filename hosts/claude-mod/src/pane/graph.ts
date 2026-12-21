// The «Dependencies» section of an open plan card: the plan's graph from the panel model (`graphView`), drawn as text.
// The mod's API has no primitive for edges on every surface (the terminal has no Svg), so the pane draws the text
// alternative the VS Code panel gives its graph: the critical path, the blocker cycle when there is one, and a line per
// task with an edge, what blocks it and what it unblocks, paginated. One section row, closed until pressed; the graph is
// built only while it is open.
import type { Strings } from '@plan-relay/i18n';
import { PER_PAGE, pageKey, showMore, togglePhase, type GraphView, type PanelState, type PlanView } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import type { Act } from './now';
import { sectionRow } from './pieces';

/** What builds the graph of a plan view: the panel model's `graphView`. */
export type BuildGraph = (p: PlanView) => GraphView;

/** What the section needs. */
export interface GraphCtx {
  el: Elements;
  x: Strings;
  s: PanelState;
  act: Act;
}

/** What the section's open state is stored under in the plan's graph key. */
const SECTION = 'graph';

/** The list of the task lines, for their pages. */
const LIST = '@graph';

const ARROW = ' → ';

/** The `openPhases` key of a plan's graph: apart from its phases, its groups and its last run. */
export function graphKey(plan: string): string {
  return `${plan}\u0000graph`;
}

/** The lines of the open section. */
function body(c: GraphCtx, p: PlanView, g: GraphView): RenderElement[] {
  const { Button, Text } = c.el;
  const none = c.x.t('graph.none');
  const list = (ids: readonly string[]) => (ids.length === 0 ? none : ids.join(', '));
  const path =
    g.criticalPath.length === 0
      ? []
      : [Text({ key: `graph-critical:${p.id}`, wrap: 'wrap', children: c.x.t('graph.criticalPath', g.criticalPath.join(ARROW)) })];
  const cycle =
    g.cycleTasks.length === 0
      ? []
      : [Text({ key: `graph-cycle:${p.id}`, color: 'error', wrap: 'wrap', children: c.x.t('graph.cycle', g.cycleTasks.join(', ')) })];
  const linked = g.nodes.filter((n) => n.blockedBy.length > 0 || n.unblocks.length > 0);
  const shown = Math.max(c.s.pages[pageKey(p.id, LIST)] ?? PER_PAGE, PER_PAGE);
  const lines = linked.slice(0, shown).map((n) =>
    Text({
      key: `graph-node:${n.id}:${p.id}`,
      wrap: 'wrap',
      children: c.x.t('graph.textAlternative', n.id, list(n.blockedBy), list(n.unblocks)),
    }),
  );
  const rest = linked.length - shown;
  const more =
    rest > 0
      ? [
          Button({
            key: `more:${p.id}:${LIST}`,
            plain: true,
            label: c.x.t('panel.showMore', Math.min(rest, PER_PAGE), rest),
            onPress: () => c.act((st) => showMore(st, p.id, LIST)),
          }),
        ]
      : [];
  return [...path, ...cycle, ...lines, ...more];
}

/** The «Dependencies» rows of the plan `p`, its graph built by `build` while open; nothing for a plan with no task. */
export function graphRows(c: GraphCtx, p: PlanView, build: BuildGraph): RenderElement[] {
  if (p.tasks.length === 0) return [];
  const open = (c.s.openPhases[graphKey(p.id)] ?? []).includes(SECTION);
  const head = sectionRow(c.el, {
    key: `graph-toggle:${p.id}`,
    open,
    title: c.x.t('graph.title'),
    onPress: () => c.act((st) => togglePhase(st, graphKey(p.id), SECTION)),
  });
  return [
    c.el.Box({
      key: `graph:${p.id}`,
      flexDirection: 'column',
      children: [
        head,
        ...(open ? [c.el.Box({ key: `graph-body:${p.id}`, flexDirection: 'column', paddingLeft: 2, children: body(c, p, build(p)) })] : []),
      ],
    }),
  ];
}
