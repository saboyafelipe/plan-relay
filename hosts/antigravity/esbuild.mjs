import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from '../../node_modules/esbuild/lib/main.js';

const here = dirname(fileURLToPath(import.meta.url));
const distDir = join(here, 'dist');
await mkdir(distDir, { recursive: true });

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

// 2. Bundle the browser script + CSS in memory and inline both into one self-contained HTML file.
const [jsResult, cssResult] = await Promise.all([
  esbuild.build({
    entryPoints: [join(here, 'src/webview/main.ts')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    logLevel: 'info',
  }),
  esbuild.build({
    entryPoints: [join(here, 'media/panel.css')],
    bundle: true,
    write: false,
    minify: true,
    logLevel: 'info',
  }),
]);

const js = jsResult.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const css = cssResult.outputFiles[0].text.replace(/<\/style>/gi, '<\\/style>');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Plan Relay</title>
<style>${css}</style>
</head>
<body>
<div id="ag-workspace-bar" class="ag-workspace">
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
</div>
<div id="ag-context-bar" class="ag-context-bar" hidden></div>
<div id="ag-live-bar" class="ag-live-bar" hidden></div>
<main id="panel">
<p id="ag-loading" class="empty">Loading plans…</p>
</main>
<script>${js}</script>
</body>
</html>
`;

await writeFile(join(distDir, 'panel.html'), html, 'utf8');
console.log(`Built ${resolve(distDir, 'server.mjs')} and ${resolve(distDir, 'panel.html')}`);
