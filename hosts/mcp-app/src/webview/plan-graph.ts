// Lightweight interactive SVG DAG view component for `show_plan_graph` (inline chat card, <= 800 px).
import type { Group, Tier } from '../../../../core/reader/src/index.ts';
import type barEn from './i18n/en.json';
import { fill } from './fill.ts';
import { planResourceUri, taskResourceUri, type ModelContextContentBlock, type ModelContextResourceLinkBlock } from './model-context.ts';
import { languagePrompt } from '../../../../core/panel/src/prompts.ts';
import { createPromptButton, isExecutable, openPlanText, runTaskPrompt, type SendPrompt } from './prompt-buttons.ts';

export type GraphStrings = typeof barEn;

/**
 * The fields `show_plan_graph` sends and this screen reads, and nothing else: the result counts
 * against the client's tool-result limit and the model reads it whole. payload-contract.test.ts
 * holds the server to these lists; the payload types below are checked against them.
 */
export const PLAN_GRAPH_FIELDS = {
  payload: [
    'kind',
    'plan',
    'planName',
    'planRelativePath',
    'language',
    'locale',
    'progress',
    'phases',
    'nodes',
    'criticalPath',
    'cycleTasks',
    'excludedCount',
    'filterPhase',
    'includeDone',
    'parallel',
  ],
  progress: ['done', 'total', 'pct'],
  phase: ['dir', 'title', 'done', 'total', 'pct'],
  node: ['id', 'title', 'file', 'group', 'type', 'track', 'tier', 'blockedBy', 'unblocks', 'nextStep'],
} as const;

export interface PlanGraphPhaseData {
  dir: string;
  title: string;
  done: number;
  total: number;
  pct: number;
}

/** A node as `show_plan_graph` sends it. */
export interface PlanGraphPayloadNode {
  id: string;
  title: string;
  file: string;
  group: Group;
  type: string;
  track: string;
  tier: Tier;
  blockedBy: string[];
  unblocks: string[];
  nextStep: string | null;
}

/** A node as the screen draws it: the payload node plus what the screen derives from the payload. */
export interface PlanGraphNodeData extends PlanGraphPayloadNode {
  /** The phase folder, the first segment of `file`. */
  phase: string;
  phaseTitle: string;
  onCriticalPath: boolean;
}

export interface PlanGraphEdgeData {
  from: string;
  to: string;
  critical: boolean;
}

/** The result of `show_plan_graph`, as the server sends it. */
export interface PlanGraphPayloadData {
  kind: 'plan-graph';
  plan: string;
  planName: string;
  planRelativePath: string;
  language: string;
  locale: string;
  progress: {
    done: number;
    total: number;
    pct: number;
  };
  phases: PlanGraphPhaseData[];
  nodes: PlanGraphPayloadNode[];
  criticalPath: string[];
  cycleTasks: string[];
  excludedCount: number;
  filterPhase?: string;
  includeDone: boolean;
  parallel: string[];
}

/** What the screen draws: the payload, with the derived node fields and the edges between visible nodes. */
export interface PlanGraphViewData extends Omit<PlanGraphPayloadData, 'nodes'> {
  nodes: PlanGraphNodeData[];
  edges: PlanGraphEdgeData[];
}

type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Compile-time check: each payload type has exactly the fields of its list in `PLAN_GRAPH_FIELDS`. */
export type PlanGraphFieldsCheck = [
  Assert<SameKeys<keyof PlanGraphPayloadData, (typeof PLAN_GRAPH_FIELDS.payload)[number]>>,
  Assert<SameKeys<keyof PlanGraphPayloadData['progress'], (typeof PLAN_GRAPH_FIELDS.progress)[number]>>,
  Assert<SameKeys<keyof PlanGraphPhaseData, (typeof PLAN_GRAPH_FIELDS.phase)[number]>>,
  Assert<SameKeys<keyof PlanGraphPayloadNode, (typeof PLAN_GRAPH_FIELDS.node)[number]>>,
];

export interface DagLayoutPhaseBand {
  dir: string;
  title: string;
  done: number;
  total: number;
  x: number;
  width: number;
}

export interface DagLayoutNode {
  node: PlanGraphNodeData;
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DagLayoutEdge {
  edge: PlanGraphEdgeData;
  path: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface DagLayoutResult {
  width: number;
  height: number;
  phaseBands: DagLayoutPhaseBand[];
  nodes: DagLayoutNode[];
  edges: DagLayoutEdge[];
}

export interface PlanGraphViewOptions {
  root: HTMLElement;
  getStrings: (locale?: string) => GraphStrings;
  canUpdateModelContext: () => boolean;
  updateModelContext: (params: { content: ModelContextContentBlock[] }) => Promise<unknown>;
  /** True when «Attach» sends the `resource_link` after the text; text alone otherwise. */
  resourceLinks?: boolean;
  canOpenFile?: () => boolean;
  onOpenFile?: (planDir: string, file: string) => Promise<void>;
  canRefresh?: () => boolean;
  onRefresh?: (planName: string) => Promise<PlanGraphViewData | undefined>;
  onCopyCommand?: (command: string) => Promise<void>;
  /** True when the host advertised `message` and the host entry brings no prompt buttons of its own. */
  canSendMessage?: () => boolean;
  /** Puts a prompt in the host's message box (`app.sendMessage`). */
  sendMessage?: SendPrompt;
  doc?: Document;
}

export interface PlanGraphController {
  setData(data: PlanGraphViewData): void;
  setLoading(text?: string): void;
  setError(message: string): void;
  selectNode(taskId: string | undefined): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE_W = 164;
const NODE_H = 48;
const COL_GAP = 38;
const ROW_GAP = 10;
const PHASE_GAP = 16;
const SIDE_PAD = 12;
const TOP_PAD = 36;
const BOTTOM_PAD = 12;

/**
 * Validates an unknown `show_plan_graph` payload and expands it into what the screen draws: each
 * node's phase (the first segment of its file) and phase title, whether it is on the critical path,
 * and the edges between visible nodes, critical when they join two consecutive tasks of the path.
 */
export function asPlanGraphPayload(raw: unknown): PlanGraphViewData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== 'plan-graph') return undefined;
  if (typeof obj.plan !== 'string' || typeof obj.planName !== 'string') return undefined;
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.phases) || !Array.isArray(obj.criticalPath)) return undefined;
  const payload = obj as unknown as PlanGraphPayloadData;

  const phaseTitles = new Map(payload.phases.map((p) => [p.dir, p.title]));
  const critical = new Set(payload.criticalPath);
  const criticalSteps = new Set(payload.criticalPath.slice(1).map((id, i) => `${payload.criticalPath[i]}\u0000${id}`));
  const visible = new Set(payload.nodes.map((n) => n.id));

  const nodes: PlanGraphNodeData[] = [];
  const edges: PlanGraphEdgeData[] = [];
  for (const node of payload.nodes) {
    const phase = node.file.split('/')[0] ?? '';
    nodes.push({ ...node, phase, phaseTitle: phaseTitles.get(phase) ?? phase, onCriticalPath: critical.has(node.id) });
    for (const blocker of node.blockedBy) {
      if (visible.has(blocker)) edges.push({ from: blocker, to: node.id, critical: criticalSteps.has(`${blocker}\u0000${node.id}`) });
    }
  }
  return { ...payload, nodes, edges };
}

/** Builds a `plan-relay://` `resource_link` block for a graph task node. */
export function buildGraphTaskResourceLink(data: PlanGraphViewData, node: PlanGraphNodeData): ModelContextResourceLinkBlock {
  const basePath = data.planRelativePath.endsWith('/') ? data.planRelativePath.slice(0, -1) : data.planRelativePath;
  const filePath = `${basePath}/${node.file.replace(/^\/+/, '')}`;
  return {
    type: 'resource_link',
    uri: taskResourceUri(data.planName, node.id),
    name: `${node.id} — ${node.title}`,
    description: `Task ${node.id} (${node.group}) in plan ${data.planName}: ${filePath}`,
    mimeType: 'text/markdown',
  };
}

/** Builds a `plan-relay://` `resource_link` block for the plan overview (`PLAN.md`). */
export function buildGraphPlanResourceLink(data: PlanGraphViewData): ModelContextResourceLinkBlock {
  const basePath = data.planRelativePath.endsWith('/') ? data.planRelativePath.slice(0, -1) : data.planRelativePath;
  const filePath = `${basePath}/PLAN.md`;
  return {
    type: 'resource_link',
    uri: planResourceUri(data.planName),
    name: `${data.planName} — PLAN.md`,
    description: `Plan ${data.planName} overview (${data.progress.done}/${data.progress.total} done, ${data.progress.pct}%): ${filePath}`,
    mimeType: 'text/markdown',
  };
}

function formatGraphTaskContext(data: PlanGraphViewData, node: PlanGraphNodeData): string {
  const basePath = data.planRelativePath.endsWith('/') ? data.planRelativePath.slice(0, -1) : data.planRelativePath;
  const lines = [
    'Plan Relay task context:',
    `- Plan: ${data.planName} (${basePath})`,
    `- Task: ${node.id} — ${node.title}`,
    `- File: ${basePath}/${node.file}`,
    `- Status: ${node.group}`,
    `- Phase: ${node.phaseTitle}`,
    `- Critical path: ${node.onCriticalPath ? 'yes' : 'no'}`,
  ];
  if (node.blockedBy.length > 0) lines.push(`- Blocked by: ${node.blockedBy.join(', ')}`);
  if (node.unblocks.length > 0) lines.push(`- Unblocks: ${node.unblocks.join(', ')}`);
  if (node.nextStep && node.nextStep !== '—') lines.push(`- Next step: ${node.nextStep}`);
  return lines.join('\n');
}

function formatGraphPlanContext(data: PlanGraphViewData): string {
  const basePath = data.planRelativePath.endsWith('/') ? data.planRelativePath.slice(0, -1) : data.planRelativePath;
  const lines = [
    'Plan Relay plan context:',
    `- Plan: ${data.planName}`,
    `- File: ${basePath}/PLAN.md`,
    `- Progress: ${data.progress.done}/${data.progress.total} (${data.progress.pct}%)`,
  ];
  if (data.criticalPath.length > 0) lines.push(`- Critical path: ${data.criticalPath.join(' -> ')}`);
  if (data.parallel.length > 0) lines.push(`- Ready in parallel: ${data.parallel.join(', ')}`);
  return lines.join('\n');
}

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function statusLabel(group: Group, strings: GraphStrings): string {
  switch (group) {
    case 'done':
      return strings['graph.statusDone'];
    case 'in-progress':
      return strings['graph.statusInProgress'];
    case 'available':
      return strings['graph.statusAvailable'];
    case 'blocked':
      return strings['graph.statusBlocked'];
    case 'owner':
      return strings['graph.statusOwner'];
    case 'draft':
      return strings['graph.statusDraft'];
    default:
      return strings['graph.statusInvalid'];
  }
}

/** The pane's glyph of each task group (hosts/claude-mod/src/pane/glyphs.ts): drawn beside the state, never instead of it. */
const PANE_GLYPHS: Readonly<Record<Group, string>> = {
  'in-progress': '◐',
  available: '○',
  owner: '◆',
  blocked: '⊘',
  draft: '◌',
  done: '●',
  cancelled: '✕',
  abandoned: '⌀',
  invalid: '!',
};

/** The word the pane look says for a state: «with you» and «waiting» where the Antigravity screen says owner and blocked. */
function paneStatusLabel(group: Group, strings: GraphStrings): string {
  if (group === 'owner') return strings['graph.stateOwner'];
  if (group === 'blocked') return strings['graph.stateBlocked'];
  return statusLabel(group, strings);
}

function computeEdgePath(
  fromNode: DagLayoutNode,
  toNode: DagLayoutNode,
): { path: string; fromX: number; fromY: number; toX: number; toY: number } {
  const fromX = fromNode.x + fromNode.width;
  const fromY = fromNode.y + fromNode.height / 2;
  const toX = toNode.x;
  const toY = toNode.y + toNode.height / 2;

  if (toX > fromX + 8) {
    const dx = Math.max(24, (toX - fromX) * 0.48);
    const path = `M ${fromX} ${fromY} C ${fromX + dx} ${fromY}, ${toX - dx} ${toY}, ${toX} ${toY}`;
    return { path, fromX, fromY, toX, toY };
  }

  // Fallback arc for intra-column or backward cross-phase edges.
  const startX = fromNode.x + fromNode.width / 2;
  const startY = fromNode.y;
  const endX = toNode.x + toNode.width / 2;
  const endY = toNode.y;
  const lift = Math.min(startY, endY) - 22;
  const path = `M ${startX} ${startY} C ${startX} ${lift}, ${endX} ${lift}, ${endX} ${endY}`;
  return { path, fromX: startX, fromY: startY, toX: endX, toY: endY };
}

/**
 * Computes left-to-right phase-grouped topological coordinates for SVG DAG rendering.
 * Keeps columns readable at 1:1 scale and routes edges with cubic Bezier curves.
 */
export function computeDagLayout(
  nodes: readonly PlanGraphNodeData[],
  edges: readonly PlanGraphEdgeData[],
  phases: readonly PlanGraphPhaseData[],
): DagLayoutResult {
  if (nodes.length === 0) {
    return { width: 320, height: 96, phaseBands: [], nodes: [], edges: [] };
  }

  const nodeById = new Map<string, PlanGraphNodeData>(nodes.map((n) => [n.id, n]));
  const phaseOrder: PlanGraphPhaseData[] = [];
  const seenPhase = new Set<string>();
  for (const p of phases) {
    if (nodes.some((n) => n.phase === p.dir)) {
      phaseOrder.push(p);
      seenPhase.add(p.dir);
    }
  }
  for (const n of nodes) {
    if (!seenPhase.has(n.phase)) {
      seenPhase.add(n.phase);
      phaseOrder.push({
        dir: n.phase,
        title: n.phaseTitle || n.phase,
        done: 0,
        total: 0,
        pct: 0,
      });
    }
  }

  const layoutNodes: DagLayoutNode[] = [];
  const phaseBands: DagLayoutPhaseBand[] = [];
  let cursorX = SIDE_PAD;
  let globalColOffset = 0;
  let maxRows = 1;

  for (const [phaseIdx, phase] of phaseOrder.entries()) {
    const phaseNodes = nodes.filter((n) => n.phase === phase.dir);
    const phaseIdSet = new Set(phaseNodes.map((n) => n.id));
    const subColMemo = new Map<string, number>();
    const visiting = new Set<string>();

    const subColOf = (id: string): number => {
      const cached = subColMemo.get(id);
      if (cached !== undefined) return cached;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const item = nodeById.get(id);
      let best = 0;
      if (item) {
        for (const blockerId of item.blockedBy) {
          if (!phaseIdSet.has(blockerId)) continue;
          best = Math.max(best, subColOf(blockerId) + 1);
        }
      }
      visiting.delete(id);
      subColMemo.set(id, best);
      return best;
    };

    const bySubCol = new Map<number, PlanGraphNodeData[]>();
    let maxSubCol = 0;
    for (const item of phaseNodes) {
      const sc = subColOf(item.id);
      if (sc > maxSubCol) maxSubCol = sc;
      const bucket = bySubCol.get(sc);
      if (bucket) bucket.push(item);
      else bySubCol.set(sc, [item]);
    }

    const colCount = maxSubCol + 1;
    const bandWidth = colCount * NODE_W + (colCount - 1) * COL_GAP;
    if (phaseIdx > 0) cursorX += PHASE_GAP;

    phaseBands.push({
      dir: phase.dir,
      title: phase.title,
      done: phase.done,
      total: phase.total,
      x: cursorX,
      width: bandWidth,
    });

    for (let sc = 0; sc < colCount; sc += 1) {
      const colNodes = bySubCol.get(sc) ?? [];
      if (colNodes.length > maxRows) maxRows = colNodes.length;
      const colX = cursorX + sc * (NODE_W + COL_GAP);
      for (let row = 0; row < colNodes.length; row += 1) {
        const node = colNodes[row]!;
        layoutNodes.push({
          node,
          col: globalColOffset + sc,
          row,
          x: colX,
          y: TOP_PAD + row * (NODE_H + ROW_GAP),
          width: NODE_W,
          height: NODE_H,
        });
      }
    }

    cursorX += bandWidth + COL_GAP;
    globalColOffset += colCount;
  }

  const width = Math.max(320, cursorX - COL_GAP + SIDE_PAD);
  const height = TOP_PAD + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP + BOTTOM_PAD;

  const layoutById = new Map(layoutNodes.map((ln) => [ln.node.id, ln]));
  const layoutEdges: DagLayoutEdge[] = [];
  for (const edge of edges) {
    const fromNode = layoutById.get(edge.from);
    const toNode = layoutById.get(edge.to);
    if (!fromNode || !toNode) continue;
    const geom = computeEdgePath(fromNode, toNode);
    layoutEdges.push({ edge, ...geom });
  }

  return { width, height, phaseBands, nodes: layoutNodes, edges: layoutEdges };
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K): SVGElementTagNameMap[K] {
  return doc.createElementNS(SVG_NS, tag);
}

function addMarker(doc: Document, defs: SVGDefsElement, id: string, cls: string): void {
  const marker = createSvgElement(doc, 'marker');
  marker.setAttribute('id', id);
  marker.setAttribute('viewBox', '0 0 10 10');
  marker.setAttribute('refX', '9');
  marker.setAttribute('refY', '5');
  marker.setAttribute('markerWidth', '6');
  marker.setAttribute('markerHeight', '6');
  marker.setAttribute('orient', 'auto-start-reverse');
  const poly = createSvgElement(doc, 'path');
  poly.setAttribute('d', 'M 0 1.5 L 9 5 L 0 8.5 z');
  poly.setAttribute('class', cls);
  marker.appendChild(poly);
  defs.appendChild(marker);
}

/** Creates and mounts the interactive inline Plan Graph view inside `options.root`. */
export function createPlanGraphView(options: PlanGraphViewOptions): PlanGraphController {
  const doc = options.doc ?? options.root.ownerDocument;
  let currentData: PlanGraphViewData | undefined;
  let selectedPhase = 'all';
  let criticalOnly = false;
  let hideDone = false;
  let selectedTaskId: string | undefined;
  let attachedKey: string | undefined;
  let attachedLabel: string | undefined;
  let actionError: string | undefined;
  let copyNotice: string | undefined;
  let promptNotice: string | undefined;
  let loadingText: string | undefined;
  let loadError: string | undefined;
  let busy = false;

  const getStrings = (): GraphStrings => options.getStrings(currentData?.locale ?? currentData?.language);

  // Only the MCP server's HTML template sets this; the Antigravity panel boots the same screen and keeps its drawing.
  const paneLook = (): boolean => doc.documentElement.dataset.look === 'pane';

  const canPrompt = (): boolean => Boolean(options.sendMessage && options.canSendMessage?.());

  const promptButton = (action: string, label: string, text: string, taskId?: string): HTMLButtonElement =>
    createPromptButton({
      doc,
      action,
      label,
      text,
      strings: getStrings(),
      send: (params) => (options.sendMessage ? options.sendMessage(params) : Promise.resolve(undefined)),
      onDone: (result) => {
        if ('error' in result) {
          actionError = result.error;
          promptNotice = undefined;
        } else {
          actionError = undefined;
          promptNotice = result.notice;
        }
        render();
      },
      ...(taskId ? { taskId } : {}),
    });

  const visibleModel = (): { nodes: PlanGraphNodeData[]; edges: PlanGraphEdgeData[]; phases: PlanGraphPhaseData[] } => {
    if (!currentData) return { nodes: [], edges: [], phases: [] };
    const filteredNodes = currentData.nodes.filter((n) => {
      if (selectedPhase !== 'all' && n.phase !== selectedPhase) return false;
      if (criticalOnly && !n.onCriticalPath) return false;
      if (hideDone && n.group === 'done') return false;
      return true;
    });
    const visibleSet = new Set(filteredNodes.map((n) => n.id));
    const filteredEdges = currentData.edges.filter((e) => visibleSet.has(e.from) && visibleSet.has(e.to));
    return { nodes: filteredNodes, edges: filteredEdges, phases: currentData.phases };
  };

  const attachResource = async (key: string, label: string, text: string, link: ModelContextResourceLinkBlock): Promise<void> => {
    if (busy || !options.canUpdateModelContext()) return;
    busy = true;
    actionError = undefined;
    try {
      await options.updateModelContext({ content: options.resourceLinks ? [{ type: 'text', text }, link] : [{ type: 'text', text }] });
      attachedKey = key;
      attachedLabel = label;
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['context.errorFallback'];
    } finally {
      busy = false;
      render();
    }
  };

  const clearAttached = async (): Promise<void> => {
    if (busy || !options.canUpdateModelContext()) return;
    busy = true;
    actionError = undefined;
    try {
      await options.updateModelContext({ content: [] });
      attachedKey = undefined;
      attachedLabel = undefined;
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['context.errorFallback'];
    } finally {
      busy = false;
      render();
    }
  };

  const handleRefresh = async (): Promise<void> => {
    if (busy || !currentData || !options.onRefresh) return;
    busy = true;
    actionError = undefined;
    render();
    try {
      const refreshed = await options.onRefresh(currentData.planName);
      if (refreshed) currentData = refreshed;
    } catch (err) {
      actionError = err instanceof Error && err.message ? err.message : getStrings()['summary.errorFallback'];
    } finally {
      busy = false;
      render();
    }
  };

  const renderSvgCanvas = (strings: GraphStrings): HTMLElement => {
    const pane = paneLook();
    const wrap = doc.createElement('div');
    wrap.className = pane ? 'ag-graph-canvas pl-graph-canvas' : 'ag-graph-canvas';
    const { nodes, edges, phases } = visibleModel();

    if (nodes.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'ag-inline-empty';
      empty.textContent = strings['graph.empty'];
      wrap.appendChild(empty);
      return wrap;
    }

    const layout = computeDagLayout(nodes, edges, phases);
    const svg = createSvgElement(doc, 'svg');
    svg.setAttribute('class', 'ag-dag-svg');
    svg.setAttribute('width', String(layout.width));
    svg.setAttribute('height', String(layout.height));
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${currentData?.planName ?? ''} ${strings['graph.title']}`);

    const defs = createSvgElement(doc, 'defs');
    addMarker(doc, defs, 'ag-arrow', 'ag-dag-arrow');
    addMarker(doc, defs, 'ag-arrow-critical', 'ag-dag-arrow-critical');
    addMarker(doc, defs, 'ag-arrow-active', 'ag-dag-arrow-active');
    svg.appendChild(defs);

    for (const band of layout.phaseBands) {
      const rect = createSvgElement(doc, 'rect');
      rect.setAttribute('x', String(band.x - 6));
      rect.setAttribute('y', '4');
      rect.setAttribute('width', String(band.width + 12));
      rect.setAttribute('height', String(layout.height - 8));
      rect.setAttribute('rx', '6');
      rect.setAttribute('class', 'ag-dag-phase-band');
      svg.appendChild(rect);

      const label = createSvgElement(doc, 'text');
      label.setAttribute('x', String(band.x + 2));
      label.setAttribute('y', '21');
      label.setAttribute('class', 'ag-dag-phase-title');
      const shortPhase = truncateLabel(band.title, Math.max(14, Math.floor((band.width - 10) / 7)));
      label.textContent = band.total > 0 ? `${shortPhase} (${band.done}/${band.total})` : shortPhase;
      svg.appendChild(label);
    }

    const edgeGroup = createSvgElement(doc, 'g');
    edgeGroup.setAttribute('class', 'ag-dag-edges');
    for (const le of layout.edges) {
      const related = selectedTaskId !== undefined && (le.edge.from === selectedTaskId || le.edge.to === selectedTaskId);
      const path = createSvgElement(doc, 'path');
      path.setAttribute('d', le.path);
      const classes = ['ag-dag-edge'];
      if (le.edge.critical) classes.push('is-critical');
      if (related) classes.push('is-related');
      path.setAttribute('class', classes.join(' '));
      const markerId = related ? 'ag-arrow-active' : le.edge.critical ? 'ag-arrow-critical' : 'ag-arrow';
      path.setAttribute('marker-end', `url(#${markerId})`);
      edgeGroup.appendChild(path);
    }
    svg.appendChild(edgeGroup);

    const nodeGroup = createSvgElement(doc, 'g');
    nodeGroup.setAttribute('class', 'ag-dag-nodes');
    for (const ln of layout.nodes) {
      const { node } = ln;
      const g = createSvgElement(doc, 'g');
      const classes = ['ag-dag-node', `ag-dag-status-${node.group}`];
      if (pane) classes.push(`pl-node-${node.group}`);
      if (node.onCriticalPath) classes.push('is-critical');
      if (selectedTaskId === node.id) classes.push('is-selected');
      g.setAttribute('class', classes.join(' '));
      g.setAttribute('data-task-id', node.id);
      g.setAttribute('transform', `translate(${ln.x}, ${ln.y})`);
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      const word = pane ? paneStatusLabel(node.group, strings) : statusLabel(node.group, strings);
      const criticalWord = pane ? strings['graph.paneCriticalPath'] : strings['graph.criticalBadge'];
      g.setAttribute('aria-label', `${node.id} — ${node.title}, ${word}${node.onCriticalPath ? `, ${criticalWord}` : ''}`);

      const titleEl = createSvgElement(doc, 'title');
      titleEl.textContent = `${node.id} — ${node.title} [${word}]${pane && node.onCriticalPath ? ` · ${criticalWord}` : ''}`;
      g.appendChild(titleEl);

      const box = createSvgElement(doc, 'rect');
      box.setAttribute('width', String(ln.width));
      box.setAttribute('height', String(ln.height));
      box.setAttribute('rx', pane ? '8' : '6');
      box.setAttribute('class', 'ag-dag-node-box');
      // A draft's outline is dashed, so the shape says it besides the glyph.
      if (pane && node.group === 'draft') box.setAttribute('stroke-dasharray', '4 3');
      g.appendChild(box);

      if (pane) {
        const glyph = createSvgElement(doc, 'text');
        glyph.setAttribute('x', '10');
        glyph.setAttribute('y', '29');
        glyph.setAttribute('class', 'pl-node-glyph');
        glyph.textContent = PANE_GLYPHS[node.group];
        g.appendChild(glyph);
      } else {
        const stripe = createSvgElement(doc, 'rect');
        stripe.setAttribute('x', '0');
        stripe.setAttribute('y', '0');
        stripe.setAttribute('width', '5');
        stripe.setAttribute('height', String(ln.height));
        stripe.setAttribute('rx', '3');
        stripe.setAttribute('class', 'ag-dag-node-stripe');
        g.appendChild(stripe);
      }

      const idText = createSvgElement(doc, 'text');
      idText.setAttribute('x', pane ? '27' : '12');
      idText.setAttribute('y', '19');
      idText.setAttribute('class', 'ag-dag-node-id');
      idText.textContent = node.onCriticalPath && !pane ? `${node.id} ★` : node.id;
      g.appendChild(idText);

      if (!pane) {
        const metaText = createSvgElement(doc, 'text');
        metaText.setAttribute('x', String(ln.width - 8));
        metaText.setAttribute('y', '19');
        metaText.setAttribute('text-anchor', 'end');
        metaText.setAttribute('class', 'ag-dag-node-tier');
        metaText.textContent = node.tier;
        g.appendChild(metaText);
      }

      const nameText = createSvgElement(doc, 'text');
      nameText.setAttribute('x', pane ? '27' : '12');
      nameText.setAttribute('y', '37');
      nameText.setAttribute('class', 'ag-dag-node-title');
      nameText.textContent = truncateLabel(node.title, pane ? 18 : 20);
      g.appendChild(nameText);

      const activate = () => {
        selectedTaskId = node.id;
        actionError = undefined;
        copyNotice = undefined;
        promptNotice = undefined;
        render();
      };
      g.addEventListener('click', activate);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      });

      nodeGroup.appendChild(g);
    }
    svg.appendChild(nodeGroup);

    wrap.appendChild(svg);
    return wrap;
  };

  const renderInspector = (data: PlanGraphViewData, strings: GraphStrings): HTMLElement => {
    const pane = paneLook();
    const inspector = doc.createElement('section');
    inspector.className = pane ? 'ag-graph-inspector pl-card' : 'ag-graph-inspector';
    inspector.setAttribute('aria-live', 'polite');

    const node = selectedTaskId ? data.nodes.find((n) => n.id === selectedTaskId) : undefined;
    if (!node) {
      const hint = doc.createElement('p');
      hint.className = 'ag-inline-muted';
      hint.textContent = strings['graph.inspectHint'];
      inspector.appendChild(hint);
      return inspector;
    }

    const topRow = doc.createElement('div');
    topRow.className = 'ag-inspector-head';

    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-inspector-title-wrap';

    if (pane) {
      // The pane's card: glyph, id in mono and title on one line, the critical badge at the right.
      const glyph = doc.createElement('span');
      glyph.className = `pl-glyph pl-state-${node.group}`;
      glyph.textContent = PANE_GLYPHS[node.group];
      const paneId = doc.createElement('span');
      paneId.className = 'pl-id pl-dim';
      paneId.textContent = node.id;
      const paneTitle = doc.createElement('strong');
      paneTitle.className = 'pl-heading';
      paneTitle.textContent = node.title;
      titleWrap.append(glyph, paneId, paneTitle);
      if (node.onCriticalPath) {
        const badge = doc.createElement('span');
        badge.className = 'pl-badge';
        badge.textContent = strings['graph.paneCriticalPath'];
        titleWrap.appendChild(badge);
      }
    } else {
      const idBadge = doc.createElement('code');
      idBadge.className = 'ag-inline-id';
      idBadge.textContent = node.id;
      titleWrap.appendChild(idBadge);

      const titleSpan = doc.createElement('strong');
      titleSpan.className = 'ag-inspector-title';
      titleSpan.textContent = node.title;
      titleWrap.appendChild(titleSpan);

      const stPill = doc.createElement('span');
      stPill.className = `ag-inline-pill ag-pill-${node.group}`;
      stPill.textContent = statusLabel(node.group, strings);
      titleWrap.appendChild(stPill);

      if (node.onCriticalPath) {
        const cpPill = doc.createElement('span');
        cpPill.className = 'ag-inline-pill ag-pill-critical';
        cpPill.textContent = strings['graph.criticalBadge'];
        titleWrap.appendChild(cpPill);
      }
    }

    const actions = doc.createElement('div');
    actions.className = 'ag-inspector-actions';

    if (canPrompt() && isExecutable(node.group)) {
      const label = node.group === 'in-progress' ? strings['prompt.resumeTask'] : strings['prompt.runTask'];
      const runBtn = promptButton('prompt-run-task', label, runTaskPrompt(data.planName, node.id, data.language), node.id);
      runBtn.className = 'ag-btn ag-btn-sm ag-btn-pri';
      actions.appendChild(runBtn);
    }

    if (options.canUpdateModelContext()) {
      const taskKey = `task:${node.id}`;
      if (attachedKey === taskKey) {
        const attachedBadge = doc.createElement('span');
        attachedBadge.className = 'ag-inline-pill ag-pill-attached';
        attachedBadge.textContent = strings['graph.attachedBanner'].replace('{0}', node.id);
        actions.appendChild(attachedBadge);

        const clearBtn = doc.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'ag-btn ag-btn-sm';
        clearBtn.dataset.agAction = 'clear-context';
        clearBtn.textContent = strings['graph.clearContext'];
        clearBtn.addEventListener('click', () => void clearAttached());
        actions.appendChild(clearBtn);
      } else {
        const attachBtn = doc.createElement('button');
        attachBtn.type = 'button';
        attachBtn.className = canPrompt() ? 'ag-btn ag-btn-sm' : 'ag-btn ag-btn-sm ag-btn-pri';
        attachBtn.dataset.agAction = 'attach-node';
        attachBtn.disabled = busy;
        attachBtn.textContent = strings['graph.attachTask'];
        attachBtn.title = strings['context.attachHint'];
        attachBtn.addEventListener('click', () => {
          void attachResource(
            taskKey,
            `${node.id} — ${node.title}`,
            formatGraphTaskContext(data, node),
            buildGraphTaskResourceLink(data, node),
          );
        });
        actions.appendChild(attachBtn);
      }
    }

    if (options.canOpenFile?.() && options.onOpenFile) {
      const openBtn = doc.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'ag-btn ag-btn-sm';
      openBtn.dataset.agAction = 'open-node-file';
      openBtn.textContent = strings['graph.openFile'];
      openBtn.addEventListener('click', () => {
        void options.onOpenFile?.(data.plan, node.file);
      });
      actions.appendChild(openBtn);
    }

    // The copied command is the Run one: the skill refuses it for a task that is done, cancelled, abandoned or blocked.
    if (options.onCopyCommand && isExecutable(node.group)) {
      const copyBtn = doc.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'ag-btn ag-btn-sm';
      copyBtn.dataset.agAction = 'copy-node-cmd';
      copyBtn.textContent = strings['graph.copyCommand'];
      copyBtn.addEventListener('click', () => {
        const cmd = languagePrompt({ plan: data.planName, id: node.id }, data.language);
        void options.onCopyCommand?.(cmd).then(() => {
          copyNotice = strings['graph.copiedNotice'].replace('{0}', cmd);
          render();
        });
      });
      actions.appendChild(copyBtn);
    }

    topRow.append(titleWrap, actions);
    inspector.appendChild(topRow);

    const metaRow = doc.createElement('div');
    metaRow.className = pane ? 'ag-inspector-meta pl-caption pl-dim' : 'ag-inspector-meta';
    // The payload carries no start time, so the pane look says the state where the mockup puts the elapsed time.
    metaRow.textContent = pane
      ? `${paneStatusLabel(node.group, strings)} · ${node.phaseTitle} · ${node.type} · ${node.tier}`
      : `${node.phaseTitle} · ${node.type} · ${node.track} · ${node.tier}`;
    inspector.appendChild(metaRow);

    const edgesRow = doc.createElement('div');
    edgesRow.className = 'ag-inspector-edges';

    const appendChipGroup = (labelText: string, ids: readonly string[]) => {
      const group = doc.createElement('span');
      group.className = 'ag-chip-group';
      const lbl = doc.createElement('span');
      lbl.className = 'ag-inline-muted';
      lbl.textContent = labelText;
      group.appendChild(lbl);
      if (ids.length === 0) {
        const none = doc.createElement('span');
        none.className = 'ag-inline-muted';
        none.textContent = strings['graph.none'];
        group.appendChild(none);
      } else {
        for (const targetId of ids) {
          const exists = data.nodes.some((n) => n.id === targetId);
          if (exists) {
            const chip = doc.createElement('button');
            chip.type = 'button';
            chip.className = 'ag-chip-btn';
            chip.dataset.agJump = targetId;
            chip.textContent = targetId;
            chip.addEventListener('click', () => {
              selectedTaskId = targetId;
              render();
            });
            group.appendChild(chip);
          } else {
            const tag = doc.createElement('code');
            tag.className = 'ag-inline-id';
            tag.textContent = targetId;
            group.appendChild(tag);
          }
        }
      }
      edgesRow.appendChild(group);
    };

    appendChipGroup(strings['graph.blockedBy'], node.blockedBy);
    appendChipGroup(strings['graph.unblocks'], node.unblocks);
    inspector.appendChild(edgesRow);

    if (node.nextStep && node.nextStep !== '—') {
      const next = doc.createElement('p');
      next.className = 'ag-inspector-next';
      next.textContent = `${strings['graph.nextStep']} ${node.nextStep}`;
      inspector.appendChild(next);
    }

    if (copyNotice) {
      const note = doc.createElement('p');
      note.className = 'ag-inline-muted';
      note.textContent = copyNotice;
      inspector.appendChild(note);
    }

    return inspector;
  };

  const render = (): void => {
    const strings = getStrings();
    if (loadingText && !currentData) {
      const p = doc.createElement('p');
      p.className = 'ag-inline-empty';
      p.textContent = loadingText;
      options.root.replaceChildren(p);
      return;
    }
    if (loadError && !currentData) {
      const p = doc.createElement('p');
      p.className = 'ag-inline-error';
      p.setAttribute('role', 'alert');
      p.textContent = loadError;
      options.root.replaceChildren(p);
      return;
    }
    if (!currentData) return;

    const data = currentData;
    const container = doc.createElement('div');
    container.className = paneLook() ? 'ag-inline-card ag-graph-card pl-screen' : 'ag-inline-card ag-graph-card';

    // Header
    const head = doc.createElement('header');
    head.className = 'ag-inline-head';

    const pane = paneLook();
    const titleWrap = doc.createElement('div');
    titleWrap.className = pane ? 'ag-inline-title-wrap pl-head-text' : 'ag-inline-title-wrap';
    const title = doc.createElement('strong');
    title.className = pane ? 'ag-inline-title pl-title' : 'ag-inline-title';
    title.textContent = `${data.planName} · ${strings[pane ? 'graph.paneTitle' : 'graph.title']}`;
    if (pane) {
      // «n tasks · critical path of n» under the title, in place of the two pills.
      const count = doc.createElement('span');
      count.className = 'pl-count pl-caption pl-dim';
      const parts = [strings['graph.paneCount'].replace('{0}', String(data.nodes.length))];
      if (data.criticalPath.length > 0) parts.push(strings['graph.paneCritical'].replace('{0}', String(data.criticalPath.length)));
      count.textContent = parts.join(' · ');
      if (data.criticalPath.length > 0) count.title = data.criticalPath.join(' → ');
      titleWrap.append(title, count);
    } else {
      const progPill = doc.createElement('span');
      progPill.className = 'ag-inline-pill';
      progPill.textContent = `${data.progress.done}/${data.progress.total} (${data.progress.pct}%)`;
      titleWrap.append(title, progPill);

      if (data.criticalPath.length > 0) {
        const cpPill = doc.createElement('span');
        cpPill.className = 'ag-inline-pill ag-pill-critical';
        cpPill.textContent = strings['graph.criticalPathLabel'].replace('{0}', String(data.criticalPath.length));
        cpPill.title = data.criticalPath.join(' → ');
        titleWrap.appendChild(cpPill);
      }
    }

    const headActions = doc.createElement('div');
    headActions.className = 'ag-inline-actions';
    if (canPrompt()) {
      headActions.appendChild(promptButton('prompt-open-plan', strings['prompt.openPlan'], openPlanText(data.planName, data.language)));
    }
    if (options.canUpdateModelContext()) {
      const planKey = `plan:${data.planName}`;
      if (attachedKey === planKey) {
        const clearBtn = doc.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'ag-btn ag-btn-sm';
        clearBtn.dataset.agAction = 'clear-context';
        clearBtn.textContent = `${strings['graph.clearContext']} (${data.planName})`;
        clearBtn.addEventListener('click', () => void clearAttached());
        headActions.appendChild(clearBtn);
      } else {
        const attachPlanBtn = doc.createElement('button');
        attachPlanBtn.type = 'button';
        attachPlanBtn.className = 'ag-btn ag-btn-sm';
        attachPlanBtn.dataset.agAction = 'attach-plan';
        attachPlanBtn.disabled = busy;
        attachPlanBtn.textContent = strings['graph.attachPlan'];
        attachPlanBtn.title = strings['context.attachHint'];
        attachPlanBtn.addEventListener('click', () => {
          void attachResource(planKey, data.planName, formatGraphPlanContext(data), buildGraphPlanResourceLink(data));
        });
        headActions.appendChild(attachPlanBtn);
      }
    }

    if (options.canRefresh?.() && options.onRefresh) {
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'ag-btn ag-btn-sm';
      refreshBtn.dataset.agAction = 'refresh-graph';
      refreshBtn.disabled = busy;
      refreshBtn.textContent = strings['graph.refresh'];
      refreshBtn.addEventListener('click', () => void handleRefresh());
      headActions.appendChild(refreshBtn);
    }

    head.append(titleWrap, headActions);
    container.appendChild(head);

    // Controls strip (1 compact row)
    const controls = doc.createElement('div');
    controls.className = 'ag-graph-controls';

    if (data.phases.length > 1) {
      const phaseSelect = doc.createElement('select');
      phaseSelect.className = 'ag-inline-select';
      phaseSelect.setAttribute('aria-label', strings['graph.phaseFilterLabel']);
      const allOpt = doc.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = strings['graph.allPhases'];
      phaseSelect.appendChild(allOpt);
      for (const ph of data.phases) {
        const opt = doc.createElement('option');
        opt.value = ph.dir;
        opt.textContent = ph.title;
        phaseSelect.appendChild(opt);
      }
      phaseSelect.value = selectedPhase;
      phaseSelect.addEventListener('change', () => {
        selectedPhase = phaseSelect.value;
        render();
      });
      controls.appendChild(phaseSelect);
    }

    const makeCheck = (id: string, checked: boolean, labelText: string, onChange: (val: boolean) => void) => {
      const lbl = doc.createElement('label');
      lbl.className = 'ag-inline-check';
      const input = doc.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.dataset.agFilter = id;
      input.addEventListener('change', () => onChange(input.checked));
      const span = doc.createElement('span');
      span.textContent = labelText;
      lbl.append(input, span);
      return lbl;
    };

    controls.appendChild(
      makeCheck('critical-only', criticalOnly, strings['graph.criticalOnly'], (val) => {
        criticalOnly = val;
        render();
      }),
    );
    controls.appendChild(
      makeCheck('hide-done', hideDone, strings['graph.hideDone'], (val) => {
        hideDone = val;
        render();
      }),
    );

    if (pane) {
      container.appendChild(controls);
      // One line, each item a glyph and a word; the critical path is a stroke, drawn as ━ in the accent color.
      const legend = doc.createElement('div');
      legend.className = 'pl-legend pl-caption pl-dim';
      const items: [string, string, string][] = [
        ['done', PANE_GLYPHS.done, strings['graph.statusDone']],
        ['in-progress', PANE_GLYPHS['in-progress'], strings['graph.statusInProgress']],
        ['available', PANE_GLYPHS.available, strings['graph.statusAvailable']],
        ['owner', PANE_GLYPHS.owner, strings['graph.stateOwner']],
        ['blocked', PANE_GLYPHS.blocked, strings['graph.stateBlocked']],
        ['draft', PANE_GLYPHS.draft, strings['graph.statusDraft']],
        ['critical', '━', strings['graph.paneCriticalPath']],
      ];
      for (const [cls, glyph, label] of items) {
        const item = doc.createElement('span');
        const mark = doc.createElement('b');
        mark.className = `pl-legend-mark pl-state-${cls}`;
        mark.textContent = glyph;
        item.append(mark, doc.createTextNode(label));
        legend.appendChild(item);
      }
      container.appendChild(legend);
    } else {
      const legend = doc.createElement('span');
      legend.className = 'ag-graph-legend';
      for (const [cls, label] of [
        ['done', strings['graph.statusDone']],
        ['in-progress', strings['graph.statusInProgress']],
        ['available', strings['graph.statusAvailable']],
        ['blocked', strings['graph.statusBlocked']],
        ['owner', strings['graph.statusOwner']],
        ['critical', strings['graph.legendCritical']],
      ] as const) {
        const item = doc.createElement('span');
        item.className = `ag-legend-item ag-legend-${cls}`;
        const dot = doc.createElement('i');
        item.append(dot, doc.createTextNode(label));
        legend.appendChild(item);
      }
      controls.appendChild(legend);
      container.appendChild(controls);
    }

    if (data.cycleTasks.length > 0) {
      const warn = doc.createElement('p');
      warn.className = 'ag-inline-error';
      warn.setAttribute('role', 'alert');
      warn.textContent = strings['graph.cycleWarning'].replace('{0}', data.cycleTasks.join(', '));
      container.appendChild(warn);
    }

    if (actionError) {
      const errEl = doc.createElement('p');
      errEl.className = 'ag-inline-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = actionError;
      container.appendChild(errEl);
    } else if (attachedLabel && options.canUpdateModelContext()) {
      const bar = doc.createElement('div');
      bar.className = 'ag-attached-banner';
      bar.setAttribute('role', 'status');
      const txt = doc.createElement('span');
      txt.textContent = strings['graph.attachedBanner'].replace('{0}', attachedLabel);
      const clr = doc.createElement('button');
      clr.type = 'button';
      clr.className = 'ag-btn ag-btn-sm';
      clr.dataset.agAction = 'clear-context';
      clr.textContent = strings['graph.clearContext'];
      clr.addEventListener('click', () => void clearAttached());
      bar.append(txt, clr);
      container.appendChild(bar);
    }

    if (promptNotice && !actionError) {
      const note = doc.createElement('p');
      note.className = 'ag-inline-muted ag-prompt-notice';
      note.setAttribute('role', 'status');
      note.textContent = promptNotice;
      container.appendChild(note);
    }

    container.appendChild(renderSvgCanvas(strings));
    container.appendChild(renderInspector(data, strings));

    if (data.excludedCount > 0) {
      const foot = doc.createElement('p');
      foot.className = 'ag-inline-foot';
      foot.textContent = fill(strings, 'graph.excludedNote', data.excludedCount);
      container.appendChild(foot);
    }

    options.root.replaceChildren(container);
  };

  return {
    setData(data: PlanGraphViewData) {
      currentData = data;
      loadingText = undefined;
      loadError = undefined;
      selectedPhase = data.filterPhase ?? 'all';
      hideDone = !data.includeDone;
      if (selectedTaskId && !data.nodes.some((n) => n.id === selectedTaskId)) {
        selectedTaskId = undefined;
      }
      render();
    },
    setLoading(text?: string) {
      loadingText = text ?? getStrings()['graph.loading'];
      loadError = undefined;
      render();
    },
    setError(message: string) {
      loadError = message;
      loadingText = undefined;
      render();
    },
    selectNode(taskId: string | undefined) {
      selectedTaskId = taskId;
      render();
    },
    dispose() {
      options.root.replaceChildren();
    },
  };
}
