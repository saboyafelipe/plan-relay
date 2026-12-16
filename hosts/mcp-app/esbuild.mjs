import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from '../../node_modules/esbuild/lib/main.js';

// Bundles the plan-relay MCP server that the Claude Code plugin declares in its .mcp.json: the stdio entry
// (src/server/main.ts, the SDK and the core/ packages inside, so the plugin needs only `node`) and the three read-only
// screens it serves, each a self-contained HTML file. The files are versioned in dist/ and tools/build.sh copies them
// into each plugin package, so the plugin build needs no Node.
//
//   node esbuild.mjs           writes dist/plan-relay-mcp.mjs, dist/graph.html, dist/run-summary.html and dist/human-task.html
//   node esbuild.mjs --check   builds in memory and exits 1 when a versioned file differs
const check = process.argv.includes('--check');
const here = fileURLToPath(new URL('.', import.meta.url));
// Fixed at the repository root, so the output is the same from this folder and from the root.
const root = fileURLToPath(new URL('../..', import.meta.url));
const common = { absWorkingDir: root, bundle: true, write: false, minify: true, legalComments: 'none', logLevel: 'warning' };

async function server() {
  const result = await esbuild.build({
    ...common,
    entryPoints: [`${here}src/server/main.ts`],
    platform: 'node',
    format: 'esm',
    target: 'node20',
    // Some dependencies are CommonJS and call require() for Node built-ins.
    banner: { js: "import { createRequire as __prCreateRequire } from 'node:module'; const require = __prCreateRequire(import.meta.url);" },
  });
  return result.outputFiles[0].text;
}

/** The shared card styles, then the pane's look, which applies only under the `data-look="pane"` the template sets. */
async function css() {
  const texts = [];
  for (const file of ['media/inline-cards.css', 'media/pane-look.css']) {
    const result = await esbuild.build({ ...common, entryPoints: [`${here}${file}`] });
    texts.push(result.outputFiles[0].text);
  }
  return texts.join('').replace(/<\/style>/gi, '<\\/style>');
}

/**
 * zod 4 speeds up object parsing by generating code: its `Doc` class builds the parser source and compiles it with
 * `new Function`. The screens get zod through the MCP Apps SDK, run in a sandboxed iframe whose CSP may forbid eval,
 * and parse only a few small messages, so they keep zod off that path: the banner turns on `jitless` before zod
 * reads its config (zod takes it from `globalThis.__zod_globalConfig`, which also skips its eval probe), and this
 * plugin swaps `Doc` for a stub, so no code-generating source reaches the screens.
 */
const zodWithoutCodegen = {
  name: 'zod-without-codegen',
  setup(build) {
    build.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]core[\\/]doc\.js$/ }, () => ({
      contents: 'export class Doc { compile() { throw new Error("plan-relay screens run zod jitless"); } }\n',
      loader: 'js',
    }));
  },
};
const zodJitless = '(globalThis.__zod_globalConfig ??= {}).jitless = true;';

/** A screen without a host file opener: the entry is a two-line stdin module, so src/ needs no file per host. */
async function screen({ module, boot, title, loading, styles }) {
  const result = await esbuild.build({
    ...common,
    stdin: {
      contents: `import { ${boot} } from './src/webview/${module}';\n${boot}();\n`,
      resolveDir: here,
      sourcefile: 'entry.ts',
      loader: 'ts',
    },
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    banner: { js: zodJitless },
    plugins: [zodWithoutCodegen],
  });
  const js = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
  // `data-look="pane"` switches on pane-look.css; the Antigravity build embeds the same screens without it.
  return `<!DOCTYPE html>
<html lang="en" data-look="pane">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<style>${styles}</style>
</head>
<body>
<main id="ag-inline-root"><p class="ag-inline-empty">${loading}</p></main>
<script>${js}</script>
</body>
</html>
`;
}

const styles = await css();
const outputs = {
  'plan-relay-mcp.mjs': await server(),
  'graph.html': await screen({
    module: 'graph-app.ts',
    boot: 'bootGraphApp',
    title: 'Plan Relay Graph',
    loading: 'Loading dependency graph…',
    styles,
  }),
  'run-summary.html': await screen({
    module: 'run-summary-app.ts',
    boot: 'bootRunSummaryApp',
    title: 'Plan Relay Run Summary',
    loading: 'Loading run summary…',
    styles,
  }),
  'human-task.html': await screen({
    module: 'human-task-app.ts',
    boot: 'bootHumanTaskApp',
    title: 'Plan Relay Human Task',
    loading: 'Loading the task’s steps…',
    styles,
  }),
};

let stale = 0;
for (const [name, text] of Object.entries(outputs)) {
  const file = new URL(`dist/${name}`, import.meta.url);
  if (check) {
    const current = await readFile(file, 'utf8').catch(() => null);
    if (current !== text) {
      process.stderr.write(`mcp-app: dist/${name} is out of date; run node hosts/mcp-app/esbuild.mjs\n`);
      stale = 1;
    }
  } else {
    await mkdir(new URL('dist/', import.meta.url), { recursive: true });
    await writeFile(file, text);
  }
}
process.exit(stale);
