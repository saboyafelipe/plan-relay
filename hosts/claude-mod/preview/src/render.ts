// The pane's element tree as HTML, for the preview in a browser. The structure is the one Claude Code receives: every
// element and prop of the mod's API slice (src/mod-api.d.ts) maps to an HTML element and a class or a style, and a
// surface without an element (the terminal's Svg) falls back the way the engine does. The finish (sizes, colors,
// radii) is an approximation, set in theme.ts and css.ts.
//
// Nothing from the tree's data reaches the page as markup: text and attributes are escaped, an Svg is an isolated image
// from a data: URL, and a Markdown's HTML comes out as text.

import type { Surface } from '../../src/mod-api';
import { escapeHtml } from './escape';
import { markdownHtml } from './markdown';
import { graphical, STEP_CELLS, STEP_PX, THEME_COLORS, type Step, type Theme } from './theme';

/** A drawn element as plain data: what the test elements (src/testing/ui.ts) return. */
export interface TreeNode {
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly children: readonly (TreeNode | string)[];
}

/** What one render collects: the hover rules and the counters that name them. */
interface Run {
  readonly surface: Surface;
  readonly graphical: boolean;
  readonly rules: string[];
  readonly scopes: Map<string, string>;
  keys: number;
  hovers: number;
}

/** Where an element sits: the class of the nearest keyed Box, which scopes a hover with no `scope`. */
interface Where {
  readonly keyClass: string | undefined;
}

const DIRECTIONS = ['row', 'column', 'row-reverse', 'column-reverse'];
const WRAPS = ['nowrap', 'wrap', 'wrap-reverse'];
const ALIGNS = ['flex-start', 'center', 'flex-end', 'stretch'];
const JUSTIFIES = ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'];
const SIZES = ['caption', 'footnote', 'body', 'heading', 'title'];
const STEPS: readonly string[] = ['xs', 'sm', 'md', 'lg', 'xl'];
const HEX = '0123456789abcdefABCDEF';

const oneOf = (value: unknown, allowed: readonly string[]): string | undefined =>
  typeof value === 'string' && allowed.includes(value) ? value : undefined;

const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** A theme key as its CSS variable, a raw hex color as written; anything else is dropped. */
export function cssColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (Object.hasOwn(THEME_COLORS.dark, value)) return `var(--pr-c-${value})`;
  const digits = value.slice(1);
  const isHex = value.startsWith('#') && [3, 4, 6, 8].includes(digits.length) && [...digits].every((c) => HEX.includes(c));
  return isHex ? value : undefined;
}

/** One axis of a spacing: cells are `ch` across and `lh` down; a step is pixels on a graphical surface, cells on the terminal. */
function axisSpace(value: unknown, axis: 'x' | 'y', run: Run): string | undefined {
  const unit = axis === 'x' ? 'ch' : 'lh';
  const n = finite(value);
  if (n !== undefined) return n >= 0 ? `${n}${unit}` : undefined;
  if (typeof value !== 'string' || !STEPS.includes(value)) return undefined;
  const step = value as Step;
  return run.graphical ? `${STEP_PX[step]}px` : `${STEP_CELLS[step]}${unit}`;
}

/** A spacing on both axes: one value when they measure the same, else rows then columns. */
function bothSpace(value: unknown, run: Run): string | undefined {
  const y = axisSpace(value, 'y', run);
  const x = axisSpace(value, 'x', run);
  if (x === undefined || y === undefined) return undefined;
  return x === y ? x : `${y} ${x}`;
}

/** A width or height: cells, or a percentage of the parent. */
function length(value: unknown, axis: 'x' | 'y'): string | undefined {
  const n = finite(value);
  if (n !== undefined) return n >= 0 ? `${n}${axis === 'x' ? 'ch' : 'lh'}` : undefined;
  if (typeof value !== 'string' || !value.endsWith('%')) return undefined;
  const number = value.slice(0, -1);
  return number.trim() === number && number !== '' && Number.isFinite(Number(number)) ? value : undefined;
}

function attrs(pairs: readonly (readonly [string, string | true | undefined])[]): string {
  let out = '';
  for (const [name, value] of pairs) {
    if (value === undefined) continue;
    out += value === true ? ` ${name}` : ` ${name}="${escapeHtml(value)}"`;
  }
  return out;
}

const styleOf = (decls: readonly string[]): string | undefined => (decls.length > 0 ? decls.join(';') : undefined);

/**
 * Turns a `hover` into a CSS rule: under its `scope` group, else under the nearest keyed Box (the Box itself when it is
 * keyed). A hover with neither is refused, as the engine refuses it. Returns the element's hover class and its scope.
 */
function hoverRule(
  decls: readonly string[],
  scope: unknown,
  own: string | undefined,
  where: Where,
  run: Run,
): { cls: string; scope: string | undefined } | undefined {
  if (decls.length === 0) return undefined;
  const cls = `pr-h${run.hovers}`;
  const body = `{${decls.map((d) => `${d} !important`).join(';')}}`;
  if (typeof scope === 'string') {
    const id = run.scopes.get(scope) ?? `s${run.scopes.size}`;
    run.scopes.set(scope, id);
    run.rules.push(`.pr-root:has([data-scope="${id}"]:hover) .${cls}${body}`);
  } else if (own !== undefined) run.rules.push(`.${own}:hover.${cls}${body}`);
  else if (where.keyClass !== undefined) run.rules.push(`.${where.keyClass}:hover .${cls}${body}`);
  else return undefined;
  run.hovers++;
  return { cls, scope: typeof scope === 'string' ? run.scopes.get(scope) : undefined };
}

/** The declarations of a Text's or a Button label's hover. */
function textHoverDecls(hover: Readonly<Record<string, unknown>>): string[] {
  const decls: string[] = [];
  const color = cssColor(hover.color);
  if (color) decls.push(`color:${color}`);
  const background = cssColor(hover.backgroundColor);
  if (background) decls.push(`background-color:${background}`);
  if (hover.dimColor === true) decls.push('color:var(--pr-dim)');
  if (hover.bold === true) decls.push('font-weight:600');
  if (hover.underline === true) decls.push('text-decoration:underline');
  return decls;
}

function children(node: TreeNode, run: Run, where: Where): string {
  return node.children.map((c) => draw(c, run, where)).join('');
}

function box(node: TreeNode, run: Run, where: Where): string {
  const p = node.props;
  const classes = ['pr-box'];
  const style: string[] = [];
  // Ink's Box, which the engine's is: a row unless told otherwise.
  const direction = oneOf(p.flexDirection, DIRECTIONS) ?? 'row';
  style.push(`flex-direction:${direction}`);
  const wrap = oneOf(p.flexWrap, WRAPS);
  if (wrap) style.push(`flex-wrap:${wrap}`);
  const grow = finite(p.flexGrow);
  if (grow !== undefined) style.push(`flex-grow:${grow}`);
  const shrink = finite(p.flexShrink);
  if (shrink !== undefined) style.push(`flex-shrink:${shrink}`);
  const align = oneOf(p.alignItems, ALIGNS);
  if (align) style.push(`align-items:${align}`);
  // A column that sets no alignment: on a graphical surface a Button in it keeps the width of its label (css.ts).
  else if (direction.startsWith('column')) classes.push('pr-col');
  const justify = oneOf(p.justifyContent, JUSTIFIES);
  if (justify) style.push(`justify-content:${justify}`);
  const gap = bothSpace(p.gap, run);
  if (gap) style.push(`gap:${gap}`);
  const columnGap = axisSpace(p.columnGap, 'x', run);
  if (columnGap) style.push(`column-gap:${columnGap}`);
  // A graphical surface puts `xs` between the Buttons of a row that sets no gap.
  const buttons = node.children.filter((c) => typeof c !== 'string' && c.type === 'Button').length;
  if (!gap && !columnGap && run.graphical && direction.startsWith('row') && buttons > 1) style.push(`column-gap:${STEP_PX.xs}px`);
  const rowGap = axisSpace(p.rowGap, 'y', run);
  if (rowGap) style.push(`row-gap:${rowGap}`);
  const width = length(p.width, 'x');
  if (width) style.push(`width:${width}`);
  const minWidth = length(p.minWidth, 'x');
  if (minWidth) style.push(`min-width:${minWidth}`);
  const height = length(p.height, 'y');
  if (height) style.push(`height:${height}`);
  const marginTop = axisSpace(p.marginTop, 'y', run);
  if (marginTop) style.push(`margin-top:${marginTop}`);
  const padding = bothSpace(p.padding, run);
  if (padding) style.push(`padding:${padding}`);
  const paddingX = axisSpace(p.paddingX, 'x', run);
  if (paddingX) style.push(`padding-left:${paddingX}`, `padding-right:${paddingX}`);
  const paddingLeft = axisSpace(p.paddingLeft, 'x', run);
  if (paddingLeft) style.push(`padding-left:${paddingLeft}`);
  if (typeof p.borderStyle === 'string') {
    classes.push('pr-border');
    if (p.borderStyle === 'round') classes.push('pr-round');
    if (p.borderStyle === 'double') classes.push('pr-double');
    if (p.borderDimColor === true) classes.push('pr-border-dim');
  }
  const borderColor = cssColor(p.borderColor);
  if (borderColor) style.push(`border-color:${borderColor}`);
  const background = cssColor(p.backgroundColor);
  if (background) style.push(`background-color:${background}`);
  if (p.display === 'none') style.push('display:none');
  if (p.overflowX === 'scroll') classes.push(run.surface === 'desktop' || run.surface === 'mobile' ? 'pr-scroll-x' : 'pr-cut-x');

  const key = text(p.key);
  let own: string | undefined;
  if (key !== undefined) {
    own = `pr-k${run.keys++}`;
    classes.push(own);
  }
  let scope: string | undefined;
  if (isRecord(p.hover)) {
    const decls: string[] = [];
    const hoverBackground = cssColor(p.hover.backgroundColor);
    if (hoverBackground) decls.push(`background-color:${hoverBackground}`);
    if (p.hover.borderDimColor === true) decls.push('border-color:var(--pr-dim)');
    if (p.hover.display === 'flex') decls.push('display:flex');
    const rule = hoverRule(decls, p.hover.scope, own, where, run);
    if (rule) {
      classes.push(rule.cls);
      scope = rule.scope;
    }
  }
  const inside: Where = own === undefined ? where : { keyClass: own };
  const open = `<div${attrs([
    ['class', classes.join(' ')],
    ['data-key', key],
    ['data-scope', scope],
    ['style', styleOf(style)],
  ])}>`;
  return `${open}${children(node, run, inside)}</div>`;
}

function textElement(node: TreeNode, run: Run, where: Where): string {
  const p = node.props;
  const classes = ['pr-text'];
  const style: string[] = [];
  const size = oneOf(p.size, SIZES);
  if (size && run.graphical) classes.push(`pr-size-${size}`);
  const weight = oneOf(p.weight, ['regular', 'medium', 'semibold', 'bold']) ?? (p.bold === true ? 'semibold' : undefined);
  if (run.graphical) {
    if (weight && weight !== 'regular') classes.push(`pr-weight-${weight}`);
  } else if (weight === 'semibold' || weight === 'bold') classes.push('pr-weight-bold');
  if (p.mono === true && run.graphical) classes.push('pr-mono');
  if (p.tabular === true && run.graphical) classes.push('pr-tabular');
  if (p.dimColor === true) classes.push('pr-dim');
  const wrap = text(p.wrap);
  if (wrap !== undefined && wrap !== 'wrap') {
    // The Desktop and VS Code always cut at the end; the terminal cuts where it is told and draws an ellipsis on clip.
    classes.push('pr-cut');
    if (run.graphical && wrap === 'clip') classes.push('pr-clip');
    if (!run.graphical && wrap === 'truncate-start') classes.push('pr-cut-start');
  }
  const color = cssColor(p.color);
  if (color) style.push(`color:${color}`);
  const background = cssColor(p.backgroundColor);
  if (background) style.push(`background-color:${background}`);
  const maxLines = finite(p.maxLines);
  if (maxLines !== undefined && Number.isInteger(maxLines) && maxLines >= 1) {
    classes.push('pr-clamp');
    style.push(`-webkit-line-clamp:${maxLines}`);
  }
  let scope: string | undefined;
  if (isRecord(p.hover)) {
    const rule = hoverRule(textHoverDecls(p.hover), p.hover.scope, undefined, where, run);
    if (rule) {
      classes.push(rule.cls);
      scope = rule.scope;
    }
  }
  const open = `<span${attrs([
    ['class', classes.join(' ')],
    ['data-scope', scope],
    ['style', styleOf(style)],
  ])}>`;
  return `${open}${children(node, run, where)}</span>`;
}

function plainText(node: TreeNode | string): string {
  if (typeof node === 'string') return node;
  return node.children.map(plainText).join('');
}

function button(node: TreeNode, run: Run, where: Where): string {
  const p = node.props;
  const classes = ['pr-button'];
  if (p.plain === true) classes.push('pr-plain');
  else if (p.variant === 'primary') classes.push('pr-primary');
  if (p.dimColor === true) classes.push('pr-dim');
  const label = text(p.label);
  const dismiss = p.role === 'dismiss' && run.graphical;
  if (dismiss) classes.push('pr-dismiss');
  let scope: string | undefined;
  if (isRecord(p.hover)) {
    const rule = hoverRule(textHoverDecls(p.hover), p.hover.scope, undefined, where, run);
    if (rule) {
      classes.push(rule.cls);
      scope = rule.scope;
    }
  }
  const hotkey = text(p.hotkey);
  // Children are drawn in the label's place, which then only names the control (a glyph alone, a card's cells).
  const drawsChildren = node.children.length > 0;
  let content = drawsChildren || label === undefined ? children(node, run, where) : escapeHtml(label);
  if (dismiss) content = '×';
  else if (!run.graphical)
    content = p.plain === true ? `${hotkey !== undefined ? `${escapeHtml(hotkey)}: ` : ''}${content}` : `[ ${content} ]`;
  const open = `<button${attrs([
    ['type', 'button'],
    ['class', classes.join(' ')],
    ['data-key', text(p.key)],
    ['data-scope', scope],
    ['data-hotkey', hotkey],
    ['aria-label', dismiss || (drawsChildren && label !== undefined) ? (label ?? plainText(node)) : undefined],
    ['autofocus', p.autoFocus === true ? true : undefined],
  ])}>`;
  return `${open}${content}</button>`;
}

function input(node: TreeNode): string {
  const p = node.props;
  return `<input${attrs([
    ['type', 'text'],
    ['class', 'pr-input'],
    ['data-key', text(p.key)],
    ['aria-label', text(p.label)],
    ['placeholder', text(p.placeholder)],
    ['value', text(p.value)],
    ['autofocus', p.autoFocus === true ? true : undefined],
  ])}>`;
}

function select(node: TreeNode): string {
  const p = node.props;
  const options = Array.isArray(p.options) ? (p.options as unknown[]).filter(isRecord) : [];
  const drawn = options.map((o) => {
    const value = text(o.value) ?? '';
    const label = text(o.label) ?? value;
    return `<option${attrs([
      ['value', value],
      ['selected', value === p.value ? true : undefined],
    ])}>${escapeHtml(label)}</option>`;
  });
  const open = `<select${attrs([
    ['class', 'pr-select'],
    ['data-key', text(p.key)],
    ['aria-label', text(p.label)],
    ['autofocus', p.autoFocus === true ? true : undefined],
  ])}>`;
  return `${open}${drawn.join('')}</select>`;
}

function markdown(node: TreeNode): string {
  const p = node.props;
  const open = `<div${attrs([
    ['class', p.dimColor === true ? 'pr-markdown pr-dim' : 'pr-markdown'],
    ['data-key', text(p.key)],
  ])}>`;
  return `${open}${markdownHtml(text(p.text) ?? '')}</div>`;
}

function progress(node: TreeNode, run: Run): string {
  const p = node.props;
  const label = text(p.label) ?? '';
  const value = finite(p.value);
  const max = p.max === undefined ? 1 : finite(p.max);
  const shownLabel = `<span class="pr-progress-label">${escapeHtml(label)}</span>`;
  if (value === undefined || max === undefined || max <= 0) {
    const open = `<div class="pr-progress pr-running" role="progressbar"${attrs([['aria-label', label]])}>`;
    // With no known end the Desktop says «Running…»; the terminal's pane draws a spinner.
    return run.graphical
      ? `${open}${shownLabel}<span class="pr-progress-value">Running…</span></div>`
      : `${open}<span class="pr-spinner">⠋</span>${shownLabel}</div>`;
  }
  const percent = Math.round(Math.min(1, Math.max(0, value / max)) * 100);
  const figure = text(p.valueText) ?? `${percent}%`;
  const color = cssColor(p.color);
  const bar = styleOf([`width:${percent}%`, ...(color ? [`background-color:${color}`] : [])]);
  const open = `<div${attrs([
    ['class', 'pr-progress'],
    ['role', 'progressbar'],
    ['aria-label', label],
    ['aria-valuenow', String(value)],
    ['aria-valuemin', '0'],
    ['aria-valuemax', String(max)],
  ])}>`;
  return `${open}${shownLabel}<span class="pr-progress-value">${escapeHtml(figure)}</span><span class="pr-progress-bar"${attrs([['style', bar]])}></span></div>`;
}

function svg(node: TreeNode, run: Run): string {
  const p = node.props;
  const alt = text(p.alt) ?? '';
  // The terminal has no Svg: a tree that falls back draws the alternative text there.
  if (!run.graphical) return `<span class="pr-text">${escapeHtml(alt)}</span>`;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text(p.source) ?? '')}`;
  const width = finite(p.width);
  const size: [string, string | undefined][] = [
    ['width', width?.toString()],
    ['height', finite(p.height)?.toString()],
  ];
  // With no width, the surface gives the image the width of its slot.
  const cls = width === undefined ? 'pr-svg pr-svg-fill' : 'pr-svg';
  // The Desktop draws an interactive one in a sandboxed frame; VS Code always draws an image.
  if (p.isInteractive === true && run.surface !== 'vscode')
    return `<iframe${attrs([['class', cls], ['sandbox', ''], ['title', alt], ['src', src], ...size])}></iframe>`;
  return `<img${attrs([['class', cls], ['src', src], ['alt', alt], ...size])}>`;
}

function draw(node: TreeNode | string, run: Run, where: Where): string {
  if (typeof node === 'string') return escapeHtml(node);
  switch (node.type) {
    case 'Box':
      return box(node, run, where);
    case 'Text':
      return textElement(node, run, where);
    case 'Button':
      return button(node, run, where);
    case 'Input':
      return input(node);
    case 'Select':
      return select(node);
    case 'Markdown':
      return markdown(node);
    case 'Progress':
      return progress(node, run);
    case 'Svg':
      return svg(node, run);
    default:
      // An element the preview does not know draws as a fragment of its children.
      return children(node, run, where);
  }
}

/** The tree as an HTML fragment: a root named for the surface and the theme, with the hover rules it needs. */
export function renderPane(tree: TreeNode | string, surface: Surface, theme: Theme = 'dark'): string {
  const run: Run = { surface, graphical: graphical(surface), rules: [], scopes: new Map(), keys: 0, hovers: 0 };
  const content = draw(tree, run, { keyClass: undefined });
  const rules = run.rules.length > 0 ? `<style>${run.rules.join('')}</style>` : '';
  return `<div class="pr-root pr-${surface} pr-${theme}">${rules}${content}</div>`;
}
