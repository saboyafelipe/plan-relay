// The stylesheet of the preview, per surface: what the classes of render.ts look like. The Desktop's is the approved
// mockup's finish; the terminal's draws one monospaced size and cells; VS Code is the Desktop's with the edge cut. The
// measures and colors come from theme.ts.
import type { Surface } from '../../src/mod-api';
import { renderPane, type TreeNode } from './render';
import { escapeHtml } from './escape';
import { FONTS, INPUT_WIDTH_PX, SIZE_PX, SURFACE_COLORS, THEME_COLORS, WEIGHTS, type Theme } from './theme';

function variables(theme: Theme): string {
  const keys = Object.entries(THEME_COLORS[theme]).map(([k, v]) => `--pr-c-${k}:${v}`);
  const surface = Object.entries(SURFACE_COLORS[theme]).map(([k, v]) => `--pr-${k}:${v}`);
  return [...keys, ...surface].join(';');
}

/** What every surface shares: the variables of both themes, the flex boxes, the cuts and the hidden parts. */
const BASE = [
  `.pr-root.pr-dark{${variables('dark')}}`,
  `.pr-root.pr-light{${variables('light')}}`,
  '.pr-root{background:var(--pr-pane);color:var(--pr-c-text);display:flex;flex-direction:column;box-sizing:border-box}',
  '.pr-root *{box-sizing:border-box}',
  '.pr-box{display:flex;flex-shrink:1;min-width:0}',
  '.pr-text{white-space:pre-wrap;overflow-wrap:anywhere}',
  '.pr-text .pr-text{display:inline}',
  '.pr-dim{color:var(--pr-dim)}',
  '.pr-cut{white-space:pre;overflow:hidden;text-overflow:ellipsis;min-width:0}',
  '.pr-clip{text-overflow:clip}',
  '.pr-clamp{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap}',
  '.pr-scroll-x{overflow-x:auto}',
  '.pr-scroll-x .pr-text{white-space:pre}',
  '.pr-cut-x{overflow-x:hidden}',
  '.pr-cut-x .pr-text{white-space:pre;overflow:hidden;text-overflow:ellipsis;min-width:0}',
  '.pr-border{border:1px solid var(--pr-line)}',
  '.pr-border-dim{border-color:var(--pr-line)}',
  '.pr-double{border-style:double;border-width:3px}',
  // A label starts at the left, as the terminal's text does when its column stretches the Button.
  '.pr-button{font:inherit;cursor:pointer;white-space:nowrap;border:0;background:none;color:inherit;padding:0;text-align:left}',
  // A Button no wider than its place: a label longer than the row is cut at the end, as a Text that cuts is.
  '.pr-button{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis}',
  '.pr-button .pr-text{white-space:pre}',
  '.pr-markdown p{margin:0 0 4px}',
  '.pr-markdown ol,.pr-markdown ul{margin:4px 0;padding-left:18px}',
  '.pr-markdown a{color:var(--pr-c-suggestion)}',
  '.pr-markdown table{border-collapse:collapse}',
  '.pr-markdown th,.pr-markdown td{border:1px solid var(--pr-line);padding:2px 6px}',
  '.pr-progress{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:8px}',
  // The Desktop's bar has no track: at zero nothing shows.
  '.pr-progress-bar{flex-basis:100%;height:3px;border-radius:2px;background:var(--pr-c-text)}',
  '.pr-progress-value{color:var(--pr-dim)}',
];

const GRAPHICAL = [
  `.pr-root{font:${SIZE_PX.body}px/1.45 ${FONTS.ui}}`,
  ...Object.entries(SIZE_PX).map(([size, px]) => `.pr-size-${size}{font-size:${px}px}`),
  ...Object.entries(WEIGHTS).map(([weight, value]) => `.pr-weight-${weight}{font-weight:${value}}`),
  `.pr-mono{font-family:${FONTS.mono}}`,
  '.pr-tabular{font-variant-numeric:tabular-nums}',
  '.pr-round{border-radius:10px}',
  '.pr-button{background:var(--pr-btn);color:var(--pr-btn-text);padding:3px 10px;border-radius:7px;font-size:12.5px}',
  // The Desktop draws each pill as wide as its label, even in a column (the owner's screenshots of today's pane).
  '.pr-root>.pr-button,.pr-col>.pr-button{align-self:flex-start}',
  '.pr-button.pr-primary{background:var(--pr-primary);color:var(--pr-primary-text);font-weight:500}',
  '.pr-button.pr-plain{background:none;color:inherit;padding:0;border-radius:0}',
  '.pr-button.pr-dim{opacity:.55}',
  '.pr-button.pr-dim:hover,.pr-button.pr-dim:focus{opacity:1}',
  '.pr-button.pr-dismiss{position:absolute;top:6px;right:8px;background:none;padding:0 4px;color:var(--pr-dim)}',
  '.pr-root{position:relative}',
  `.pr-input{width:${INPUT_WIDTH_PX}px;flex:none;font:inherit;font-size:12.5px;color:inherit;background:var(--pr-field);border:1px solid var(--pr-line);border-radius:7px;padding:4px 9px}`,
  '.pr-select{font:inherit;font-size:12.5px}',
  '.pr-svg{border:0;display:block;flex:none}',
  '.pr-svg-fill{width:100%;min-width:0}',
];

const TERMINAL = [
  `.pr-root{font:13px/1.25 ${FONTS.mono}}`,
  '.pr-weight-bold{font-weight:700}',
  '.pr-button.pr-primary{color:var(--pr-accent)}',
  '.pr-button.pr-dim{color:var(--pr-dim)}',
  '.pr-input{font:inherit;color:inherit;background:none;border:0;border-bottom:1px solid var(--pr-dim);width:24ch}',
  '.pr-select{font:inherit;color:inherit;background:none;border:1px solid var(--pr-dim)}',
  '.pr-cut-start{direction:rtl;text-align:left}',
  '.pr-progress-bar{height:1lh;border-radius:0}',
];

/** The stylesheet for one surface; the theme is the root's class. */
export function paneCss(surface: Surface): string {
  return [...BASE, ...(surface === 'terminal' ? TERMINAL : GRAPHICAL)].join('\n');
}

/** A whole page with the pane drawn on one surface, for a browser or a screenshot. */
export function previewDocument(tree: TreeNode | string, surface: Surface, theme: Theme = 'dark', title = 'Pane preview'): string {
  return (
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(title)}</title>\n` +
    `<style>\nbody{margin:0}\n${paneCss(surface)}\n</style>\n</head>\n<body>\n${renderPane(tree, surface, theme)}\n</body>\n</html>\n`
  );
}
