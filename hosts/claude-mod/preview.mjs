import { mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as esbuild from 'esbuild';

// Starts the pane's preview: the pane of a folder's plans in a browser, drawn from the mod's own tree, at
// http://127.0.0.1:<port>/. The server's TypeScript is bundled into preview/out/ (ignored by git) and run from there.
//
//   npm run preview                                 the plans of the working folder
//   npm run preview -- fixtures/demo-project        the plans of another folder
//   npm run preview -- --port 8123 --lang pt-BR     a fixed port, the texts in pt-BR
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string', default: '0' }, lang: { type: 'string', default: 'en' } },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  process.stderr.write(`preview: not a port: ${values.port}\n`);
  process.exit(2);
}
const folder = positionals[0] ?? '.';

const out = new URL('preview/out/', import.meta.url);
await mkdir(out, { recursive: true });
const bundle = new URL('server.mjs', out);
await esbuild.build({
  entryPoints: [fileURLToPath(new URL('preview/src/server/server.ts', import.meta.url))],
  outfile: fileURLToPath(bundle),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  logLevel: 'warning',
});

const { startPreview } = await import(pathToFileURL(fileURLToPath(bundle)).href);
const server = await startPreview({ folder, port, language: values.lang });
process.stdout.write(`Pane preview of ${folder}: ${server.url}\n(Ctrl+C stops it)\n`);
