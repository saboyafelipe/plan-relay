// A `$.ui.resolve` for the mod's tests: each element constructor returns plain data `{ type, props, children }`, and the
// functions below walk that tree (by type, by text, by key) and press a Button as a surface would. Nothing here draws.
import type { Elements, GraphicElements, RenderChildren, RenderElement } from '../mod-api';

export interface UiNode extends RenderElement {
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly children: readonly (UiNode | string)[];
}

export const ELEMENT_TYPES = ['Box', 'Text', 'Button', 'Input', 'Select', 'Markdown', 'Progress', 'Svg'] as const;

function flat(children: RenderChildren | undefined): (UiNode | string)[] {
  if (children === undefined) return [];
  if (typeof children === 'string') return [children];
  if (Array.isArray(children)) return (children as readonly RenderChildren[]).flatMap(flat);
  return [children as UiNode];
}

function constructor(type: string) {
  return (input: object & { children?: RenderChildren }): UiNode => {
    const { children, ...props } = input;
    return { type, props, children: flat(children) };
  };
}

/** The elements of the fake surface: a graphical surface's table, `Svg` included. */
export function fakeElements(): GraphicElements & Record<(typeof ELEMENT_TYPES)[number], (props: object) => UiNode> {
  return {
    Box: constructor('Box'),
    Text: constructor('Text'),
    Button: constructor('Button'),
    Input: constructor('Input'),
    Select: constructor('Select'),
    Markdown: constructor('Markdown'),
    Progress: constructor('Progress'),
    Svg: constructor('Svg'),
  };
}

/** The elements of the fake terminal: the common table, with no `Svg`, as the terminal's `$.ui.resolve` gives it. */
export function terminalElements(): Elements & Record<Exclude<(typeof ELEMENT_TYPES)[number], 'Svg'>, (props: object) => UiNode> {
  const { Svg: _svg, ...common } = fakeElements();
  return common;
}

export function isNode(x: unknown): x is UiNode {
  return typeof x === 'object' && x !== null && 'type' in x && 'props' in x && 'children' in x;
}

/** The tree a render returned, checked to be the fake's data. */
export function nodeOf(tree: unknown): UiNode {
  if (!isNode(tree)) throw new Error('not a tree of the fake elements');
  return tree;
}

/** Every node, outermost first in document order, each with its ancestors. */
export function walk(tree: UiNode): { node: UiNode; ancestors: UiNode[] }[] {
  const out: { node: UiNode; ancestors: UiNode[] }[] = [];
  const visit = (node: UiNode, ancestors: UiNode[]) => {
    out.push({ node, ancestors });
    for (const child of node.children) if (typeof child !== 'string') visit(child, [...ancestors, node]);
  };
  visit(tree, []);
  return out;
}

/**
 * The text a node says: its strings and its descendants', and a Markdown's `text`. A Button with a `label` says its label,
 * which names it even when it draws children (a glyph, a card's cells).
 */
export function textOf(node: UiNode | string): string {
  if (typeof node === 'string') return node;
  if (node.type === 'Button' && typeof node.props.label === 'string') return node.props.label;
  const own = node.type === 'Markdown' ? node.props.text : undefined;
  const label = typeof own === 'string' ? own : '';
  return label + node.children.map(textOf).join('');
}

export function findAll(tree: UiNode, test: (node: UiNode) => boolean): UiNode[] {
  return walk(tree)
    .map((w) => w.node)
    .filter(test);
}

export const byType = (tree: UiNode, type: string): UiNode[] => findAll(tree, (n) => n.type === type);

/** Whether the node of `key` is drawn inside the node of `outer`. */
export function isInside(tree: UiNode, key: string, outer: string): boolean {
  const found = walk(tree).find((w) => w.node.props.key === key);
  return found !== undefined && found.ancestors.some((a) => a.props.key === outer);
}

export function byKey(tree: UiNode, key: string): UiNode | undefined {
  return findAll(tree, (n) => n.props.key === key)[0];
}

/** The innermost nodes whose text matches: a `Text` or a `Button`, not every Box around it. */
export function byText(tree: UiNode, text: string | RegExp): UiNode[] {
  const matches = (n: UiNode) => (typeof text === 'string' ? textOf(n).includes(text) : text.test(textOf(n)));
  return findAll(tree, (n) => matches(n) && !n.children.some((c) => typeof c !== 'string' && matches(c)));
}

/** Presses the Button keyed `key`, as a surface does; throws when there is none. */
export function press(tree: UiNode, key: string, surface: 'terminal' | 'desktop' = 'terminal'): void {
  const button = byKey(tree, key);
  if (button?.type !== 'Button' || typeof button.props.onPress !== 'function') throw new Error(`no Button keyed ${key}`);
  (button.props.onPress as (e: { surface: string }) => void)({ surface });
}
