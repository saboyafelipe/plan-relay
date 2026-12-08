// The preview's page: a bar that picks the surface, the pane's width and the theme; the pane drawn by render.ts at that
// width; and the strip of the calls the pane made, each waiting call with the buttons that answer it. The page's script
// sends each gesture on the pane to the server and draws the answer; a key pressed with the focus on the pane presses
// the Button whose `hotkey` it is, as the Desktop does. Strings in, strings out: no Node and no DOM here.
import type { Surface } from '../../src/mod-api';
import { paneCss } from './css';
import { escapeHtml } from './escape';
import { OUTCOMES, type Call, type PreviewSession, type Screen, type View } from './session';
import type { Theme } from './theme';

/** The surfaces the bar offers. */
export const SURFACES: readonly Surface[] = ['desktop', 'vscode', 'terminal'];

/**
 * The widths the bar offers, in cells: the Desktop's pane measured 98 when the owner looked at it, an early prototype
 * 73, the terminal's 112; today's wide layout starts at 100, and the terminal shows the pane from a window of 144.
 */
export const WIDTHS: readonly number[] = [48, 60, 73, 98, 100, 112, 144];

const SURFACE_NAMES: Readonly<Record<Surface, string>> = { desktop: 'Desktop', vscode: 'VS Code', terminal: 'Terminal', mobile: 'Mobile' };

export const THEMES: readonly Theme[] = ['dark', 'light'];

/** The screens the bar offers: the pane, and each piece of the pane in its states. */
const SCREENS: readonly ('pane' | Screen)[] = ['pane', 'pieces'];

const SCREEN_NAMES: Readonly<Record<'pane' | Screen, string>> = { pane: 'Pane', pieces: 'Pieces' };

export const DEFAULT_VIEW: View = { surface: 'desktop', columns: 98, theme: 'dark' };

/** The narrowest and widest pane the preview draws, in cells. */
const MIN_COLUMNS = 20;
const MAX_COLUMNS = 400;

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** A view from the page's query or an event's body; what is missing or out of range takes the default. */
export function parseView(read: (name: string) => unknown): View {
  const raw = read('columns');
  const columns = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  return {
    surface: pick(read('surface'), SURFACES, DEFAULT_VIEW.surface),
    columns: Number.isInteger(columns) && columns >= MIN_COLUMNS && columns <= MAX_COLUMNS ? columns : DEFAULT_VIEW.columns,
    theme: pick(read('theme'), THEMES, DEFAULT_VIEW.theme),
    // Any other screen, or none, is the pane.
    ...(read('screen') === 'pieces' ? { screen: 'pieces' as const } : {}),
  };
}

function callRow(call: Call): string {
  const { kind, answer } = call;
  const answers =
    answer !== undefined
      ? `<span class="pv-answer">${escapeHtml(answer)}</span>`
      : (['ok', 'fail'] as const)
          .map((o) => `<button type="button" data-call="${call.id}" data-outcome="${o}">${OUTCOMES[kind][o]}</button>`)
          .join('');
  return `<li><span class="pv-kind">${call.kind}</span><code>${escapeHtml(call.text)}</code>${answers}</li>`;
}

/** The strip of recorded calls, newest first. */
export function callsHtml(calls: readonly Call[]): string {
  if (calls.length === 0)
    return '<p class="pv-none">No call yet: what the pane sends to the agent, a process or the clipboard shows here.</p>';
  return `<ol reversed>${[...calls].reverse().map(callRow).join('')}</ol>`;
}

/** What the page draws again after an event or a redraw: the pane, the strip and the version they come from. */
export interface Frame {
  pane: string;
  calls: string;
  version: number;
}

export function frame(session: PreviewSession, view: View): Frame {
  const pane = session.html(view);
  return { pane, calls: callsHtml(session.calls), version: session.version };
}

function options<T extends string | number>(name: string, values: readonly T[], chosen: T, label: (v: T) => string): string {
  const drawn = values.map((v) => `<option value="${v}"${v === chosen ? ' selected' : ''}>${escapeHtml(label(v))}</option>`);
  return `<label>${name} <select name="${name.toLowerCase()}">${drawn.join('')}</select></label>`;
}

const PAGE_CSS = [
  'body{margin:0;font:13px/1.4 system-ui,sans-serif;background:#2b2a27;color:#ecebe6}',
  'body.pv-light{background:#e8e6df;color:#1f1e1d}',
  '.pv-bar{display:flex;gap:16px;align-items:center;padding:8px 12px;border-bottom:1px solid #8884}',
  '.pv-bar form{display:flex;gap:12px}',
  '.pv-main{display:flex;gap:16px;padding:12px;align-items:flex-start}',
  '#pv-pane{flex:none;min-height:60vh;padding:12px;outline:1px dashed #8886;overflow:hidden}',
  '#pv-pane:focus-within{outline-color:#b1b9f9}',
  '#pv-pane>.pr-root{min-height:100%}',
  '#pv-calls{flex:1;min-width:240px}',
  '#pv-calls ol{margin:0;padding-left:20px}',
  '#pv-calls li{margin:0 0 6px}',
  '#pv-calls code{margin:0 8px;white-space:pre-wrap;overflow-wrap:anywhere}',
  '.pv-kind{opacity:.7}',
  '.pv-answer{font-style:italic}',
  '#pv-calls button{margin-right:4px}',
];

/**
 * The page's script: gestures on the pane and answers in the strip go to `/event`; the pane is fetched again from
 * `/frame` when the version moves (a read that ended, a call answered), unless a field of the pane is being typed in.
 */
const SCRIPT = `
const view = JSON.parse(document.body.dataset.view);
let version = Number(document.body.dataset.version);
const pane = document.getElementById('pv-pane');
const calls = document.getElementById('pv-calls');
const query = new URLSearchParams(view).toString();
function show(data, focus) {
  version = data.version;
  pane.innerHTML = data.pane;
  calls.innerHTML = data.calls;
  if (focus) pane.querySelector('[autofocus]')?.focus();
}
async function send(event, redraw = true) {
  const response = await fetch('/event?' + query, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event) });
  if (response.ok && redraw) show(await response.json(), true);
}
pane.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-href]');
  if (link) {
    e.preventDefault();
    const owner = link.closest('[data-key]');
    if (owner) send({ kind: 'link', key: owner.dataset.key, href: link.dataset.href });
    return;
  }
  const button = e.target.closest('button[data-key]');
  if (button) send({ kind: 'press', key: button.dataset.key });
});
pane.addEventListener('input', (e) => {
  if (e.target.matches('input[data-key]')) send({ kind: 'input', key: e.target.dataset.key, value: e.target.value }, false);
});
pane.addEventListener('change', (e) => {
  if (e.target.matches('select[data-key]')) send({ kind: 'select', key: e.target.dataset.key, value: e.target.value });
});
pane.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t.matches('input')) {
    if (e.key === 'Enter' && t.dataset.key) {
      e.preventDefault();
      send({ kind: 'submit', key: t.dataset.key, value: t.value });
    }
    return;
  }
  if (t.matches('select') || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
  if (pane.querySelector('[data-hotkey="' + CSS.escape(e.key) + '"]')) {
    e.preventDefault();
    send({ kind: 'hotkey', char: e.key });
  }
});
calls.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-call]');
  if (b) send({ kind: 'answer', call: Number(b.dataset.call), outcome: b.dataset.outcome });
});
for (const s of document.querySelectorAll('.pv-bar select')) s.addEventListener('change', () => s.form.submit());
setInterval(async () => {
  if (document.activeElement?.matches('#pv-pane input')) return;
  const response = await fetch('/version');
  if (!response.ok || Number(await response.text()) === version) return;
  const again = await fetch('/frame?' + query);
  if (again.ok) show(await again.json(), false);
}, 700);
`;

/** The whole page for a view; `nonce` lets its one script run under the server's Content-Security-Policy. */
export function previewPage(session: PreviewSession, view: View, folder: string, nonce: string): string {
  const drawn = frame(session, view);
  const bar =
    `<header class="pv-bar"><strong>Pane preview</strong><span>${escapeHtml(folder)}</span><form method="get" action="/">` +
    options('Surface', SURFACES, view.surface, (s) => SURFACE_NAMES[s]) +
    options('Columns', WIDTHS.includes(view.columns) ? WIDTHS : [...WIDTHS, view.columns], view.columns, String) +
    options('Theme', THEMES, view.theme, (t) => t) +
    options('Screen', SCREENS, view.screen ?? 'pane', (s) => SCREEN_NAMES[s]) +
    '</form></header>';
  const attrs = `class="pv-${view.theme}" data-view="${escapeHtml(JSON.stringify(view))}" data-version="${drawn.version}"`;
  return (
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Pane preview</title>\n` +
    `<style>\n${PAGE_CSS.join('\n')}\n${paneCss(view.surface)}\n</style>\n</head>\n<body ${attrs}>\n${bar}\n` +
    `<div class="pv-main"><main id="pv-pane" tabindex="0" style="width:${view.columns}ch">${drawn.pane}</main>` +
    `<section id="pv-calls" aria-label="Calls">${drawn.calls}</section></div>\n` +
    `<script nonce="${escapeHtml(nonce)}">${SCRIPT}</script>\n</body>\n</html>\n`
  );
}
