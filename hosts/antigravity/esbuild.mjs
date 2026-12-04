import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from '../../node_modules/esbuild/lib/main.js';

const here = dirname(fileURLToPath(import.meta.url));
const distDir = join(here, 'dist');
await mkdir(distDir, { recursive: true });

async function buildCss(cssEntryPath) {
  const cssResult = await esbuild.build({
    entryPoints: [cssEntryPath],
    bundle: true,
    write: false,
    minify: true,
    logLevel: 'info',
  });
  return cssResult.outputFiles[0].text.replace(/<\/style>/gi, '<\\/style>');
}

async function buildInlineHtml({ entryPoint, css, title, body, outFile }) {
  const jsResult = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    logLevel: 'info',
  });
  const js = jsResult.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
${body}
<script>${js}</script>
</body>
</html>
`;
  await writeFile(outFile, html, 'utf8');
}

// 1. Bundle the MCP server into a standalone Node ESM file.
await esbuild.build({
  entryPoints: [join(here, 'src/server.ts')],
  outfile: join(distDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: true,
  banner: {
    js: "import { createRequire as __prCreateRequire } from 'node:module'; const require = __prCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});

// 2. Bundle self-contained HTML MCP Apps (main panel + inline chat cards).
const [panelCss, inlineCss] = await Promise.all([
  buildCss(join(here, 'media/panel.css')),
  buildCss(join(here, '../mcp-app/media/inline-cards.css')),
]);

const panelBody = `<div id="ag-workspace-bar" class="ag-workspace">
  <select id="ag-workspace-select" class="ag-workspace-select" aria-label="Active workspace"></select>
  <button id="ag-workspace-edit" class="ag-workspace-icon-btn" type="button" title="Enter workspace path" aria-label="Enter workspace path">&#9998;</button>
  <input id="ag-workspace-input" class="ag-workspace-input" type="text" list="ag-workspace-recent" placeholder="/path/to/workspace" aria-label="Workspace path" hidden>
  <datalist id="ag-workspace-recent"></datalist>
  <button id="ag-workspace-btn" class="ag-workspace-btn" type="button" hidden>Open</button>
  <button id="ag-workspace-cancel" class="ag-workspace-btn ag-workspace-cancel" type="button" hidden>Cancel</button>
  <label id="ag-new-session-wrap" class="ag-new-session" title="Open each action in a new background session">
    <input id="ag-new-session" type="checkbox">
    <span id="ag-new-session-label">New session</span>
  </label>
  <button id="ag-diagnostics-btn" class="ag-workspace-btn ag-diagnostics-btn" type="button" title="Inspect bridge, dependencies, and plugin status" aria-label="Inspect bridge, dependencies, and plugin status">
    <span id="ag-diagnostics-dot" class="ag-diag-dot ag-diag-dot-unknown" aria-hidden="true"></span>
    <span id="ag-diagnostics-label">Diagnostics</span>
  </button>
</div>
<div id="ag-context-bar" class="ag-context-bar" hidden></div>
<div id="ag-live-bar" class="ag-live-bar" hidden></div>
<div id="ag-inbox-bar" class="ag-inbox-bar" hidden></div>
<div id="ag-review-bar" class="ag-review-bar" hidden></div>
<main id="panel">
<p id="ag-loading" class="empty">Loading plans…</p>
</main>
<section id="ag-automations-bar" class="ag-automations-bar" hidden></section>`;

await Promise.all([
  buildInlineHtml({
    entryPoint: join(here, 'src/webview/main.ts'),
    css: panelCss,
    title: 'Plan Relay',
    body: panelBody,
    outFile: join(distDir, 'panel.html'),
  }),
  buildInlineHtml({
    entryPoint: join(here, 'src/webview/graph-entry.ts'),
    css: inlineCss,
    title: 'Plan Relay Graph',
    body: '<main id="ag-inline-root"><p class="ag-inline-empty">Loading dependency graph…</p></main>',
    outFile: join(distDir, 'graph.html'),
  }),
  buildInlineHtml({
    entryPoint: join(here, 'src/webview/run-summary-entry.ts'),
    css: inlineCss,
    title: 'Plan Relay Run Summary',
    body: '<main id="ag-inline-root"><p class="ag-inline-empty">Loading run summary…</p></main>',
    outFile: join(distDir, 'run-summary.html'),
  }),
]);

console.log(
  `Built ${resolve(distDir, 'server.mjs')}, ${resolve(distDir, 'panel.html')}, ${resolve(distDir, 'graph.html')}, and ${resolve(distDir, 'run-summary.html')}`,
);
