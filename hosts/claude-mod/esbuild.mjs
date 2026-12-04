import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// Bundles the hooks module: one self-contained ES module per language, because the mod cannot ask Claude Code for the
// locale. The reader and the i18n tables go inside (Claude Code does not resolve npm packages, and the workspaces point
// at .ts sources). The bundles are versioned in dist/ and tools/build.sh copies each into its plugin package.
//
//   node esbuild.mjs           writes dist/plan-relay-mod.<language>.js
//   node esbuild.mjs --check   builds in memory and exits 1 when a versioned bundle differs
const check = process.argv.includes('--check');
const here = fileURLToPath(new URL('.', import.meta.url));
// The bundle names each source in a comment, relative to the working folder: fixed at the repository root, so the
// output is the same from `npm run build --workspace=hosts/claude-mod` (run in this folder) and from the root.
const root = fileURLToPath(new URL('../..', import.meta.url));
const languages = ['pt-BR', 'en'];

/** The options for one language: the entry is a two-line stdin module that fixes the table, so src/ stays language-free. */
function options(language) {
  return {
    stdin: {
      // `claude plugin validate` reads the module as text: `register` must be a function declared at the top level.
      contents: `import { registerFor } from './src/index';\nexport function register(on) {\n  registerFor(on, ${JSON.stringify(language)});\n}\n`,
      resolveDir: here,
      sourcefile: 'entry.ts',
      loader: 'ts',
    },
    absWorkingDir: root,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    target: 'es2022',
    minify: false,
    sourcemap: false,
    legalComments: 'none',
    write: false,
    logLevel: 'warning',
  };
}

let stale = 0;
for (const language of languages) {
  const result = await esbuild.build(options(language));
  const file = new URL(`dist/plan-relay-mod.${language}.js`, import.meta.url);
  const text = result.outputFiles[0].text;
  if (check) {
    const current = await readFile(file, 'utf8').catch(() => null);
    if (current !== text) {
      process.stderr.write(
        `claude-mod: dist/plan-relay-mod.${language}.js is out of date; run npm run build --workspace=hosts/claude-mod\n`,
      );
      stale = 1;
    }
  } else {
    await mkdir(new URL('dist/', import.meta.url), { recursive: true });
    await writeFile(file, text);
  }
}
process.exit(stale);
