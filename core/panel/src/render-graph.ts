// The dependency graph section, for the screens that draw it (the History summary, the task detail): the nodes and
// edges, the critical path and a text alternative. Pure: all the text coming from the plans is escaped. The drawing is a
// static SVG string with the layout of the MCP app graph screen (graph-layout.ts); the zoom, the selection and the
// inspector of that screen need the DOM and stay there.
import type { Strings } from '@plan-relay/i18n';
import { graphLayout, graphModel, truncateLabel } from './graph-layout';
import { escapeHtml } from './util';
import type { GraphView } from './view';

const ARROW = ' → ';

/** The IDs, or the word for none. */
function idList(ids: readonly string[], x: Strings): string {
  return ids.length > 0 ? ids.join(', ') : x.t('graph.none');
}

/** The SVG drawing: phase bands, edges (the critical ones marked) and one box per node, colored by its group. */
function drawing(graph: GraphView, x: Strings, focus: string | undefined): string {
  const model = graphModel(graph.nodes, graph.phases, graph.criticalPath);
  const layout = graphLayout(model.nodes, model.edges, graph.phases);
  const bands = layout.phaseBands.map((band) => {
    const short = truncateLabel(band.title, Math.max(14, Math.floor((band.width - 10) / 7)));
    const label = band.total > 0 ? `${short} (${band.done}/${band.total})` : short;
    return (
      `<rect class="graph-band" x="${band.x - 6}" y="4" width="${band.width + 12}" height="${layout.height - 8}" rx="6"/>` +
      `<text class="graph-band-title" x="${band.x + 2}" y="21">${escapeHtml(label)}</text>`
    );
  });
  const edges = layout.edges.map((le) => `<path class="graph-edge${le.edge.critical ? ' critical' : ''}" d="${le.path}"/>`);
  const nodes = layout.nodes.map((ln) => {
    const n = ln.node;
    const word = x.t(`group.${n.group}`);
    const classes = ['graph-node', `status-${n.group}`];
    if (n.onCriticalPath) classes.push('critical');
    if (n.id === focus) classes.push('focused');
    const id = n.onCriticalPath ? `${n.id} ★` : n.id;
    return (
      `<g class="${classes.join(' ')}" data-task="${escapeHtml(n.id)}" transform="translate(${ln.x}, ${ln.y})">` +
      `<title>${escapeHtml(`${n.id} — ${n.title} [${word}]`)}</title>` +
      `<rect class="graph-node-box" width="${ln.width}" height="${ln.height}" rx="6"/>` +
      `<text class="graph-node-id" x="12" y="19">${escapeHtml(id)}</text>` +
      `<text class="graph-node-tier" x="${ln.width - 8}" y="19" text-anchor="end">${escapeHtml(n.tier)}</text>` +
      `<text class="graph-node-title" x="12" y="37">${escapeHtml(truncateLabel(n.title, 20))}</text>` +
      `</g>`
    );
  });
  const label = `${graph.planName} — ${x.t('graph.title')}`;
  return (
    `<div class="graph-canvas"><svg class="graph-svg" role="img" aria-label="${escapeHtml(label)}" ` +
    `width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">` +
    bands.join('') +
    `<g>${edges.join('')}</g>` +
    `<g>${nodes.join('')}</g>` +
    `</svg></div>`
  );
}

/**
 * The text alternative, for the screen reader and for whoever cannot follow the drawing: the critical path in order
 * (ID and title of each task), then, per task, what blocks it and what it unblocks.
 */
function textAlternative(graph: GraphView, x: Strings): string {
  const titles = new Map(graph.nodes.map((n) => [n.id, n.title]));
  const path = graph.criticalPath
    .map((id) => {
      const title = titles.get(id);
      return `<li>${escapeHtml(title ? `${id} — ${title}` : id)}</li>`;
    })
    .join('');
  const tasks = graph.nodes
    .map((n) => `<li>${escapeHtml(x.t('graph.textAlternative', n.id, idList(n.blockedBy, x), idList(n.unblocks, x)))}</li>`)
    .join('');
  return (path ? `<ol class="graph-path">${path}</ol>` : '') + (tasks ? `<ul class="graph-list">${tasks}</ul>` : '');
}

/** The graph section of a plan; `focus` is the task the screen is about, if any, marked in the drawing. */
export function graphSection(graph: GraphView, x: Strings, focus?: string): string {
  const critical = x.t('graph.criticalPath', graph.criticalPath.length > 0 ? graph.criticalPath.join(ARROW) : x.t('graph.none'));
  const cycle =
    graph.cycleTasks.length > 0 ? `<p class="graph-cycle">${escapeHtml(x.t('graph.cycle', graph.cycleTasks.join(', ')))}</p>` : '';
  return (
    `<section class="graph">` +
    `<h3 class="graph-title">${escapeHtml(x.t('graph.title'))}</h3>` +
    `<p class="graph-critical">${escapeHtml(critical)}</p>` +
    cycle +
    (graph.nodes.length > 0 ? drawing(graph, x, focus) : '') +
    textAlternative(graph, x) +
    `</section>`
  );
}
