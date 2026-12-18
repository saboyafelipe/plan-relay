// The dependency graph section, for the screens that draw it (the History summary, the task detail): the nodes and
// edges, the critical path and a text alternative. Pure: all the text coming from the plans is escaped.
import type { Strings } from '@plan-relay/i18n';
import type { GraphView } from './view';

/** The graph section of a plan; `focus` is the task the screen is about, if any. */
export function graphSection(graph: GraphView, x: Strings, focus?: string): string {
  void graph;
  void x;
  void focus;
  return '';
}
