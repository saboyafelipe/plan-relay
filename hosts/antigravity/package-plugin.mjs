import { execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function parseCliArgs(argv) {
  let distDir = join(here, 'dist');
  let outDir = here;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dist-dir' || arg.startsWith('--dist-dir=')) {
      const raw = arg === '--dist-dir' ? argv[++i] : arg.slice('--dist-dir='.length);
      if (!raw) throw new Error('Missing value for --dist-dir.');
      distDir = resolve(raw);
    } else if (arg === '--out-dir' || arg.startsWith('--out-dir=')) {
      const raw = arg === '--out-dir' ? argv[++i] : arg.slice('--out-dir='.length);
      if (!raw) throw new Error('Missing value for --out-dir.');
      outDir = resolve(raw);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node package-plugin.mjs [--dist-dir <dir>] [--out-dir <dir>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { distDir, outDir };
}

const { distDir, outDir } = parseCliArgs(process.argv.slice(2));
const pkg = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'));
const version = pkg.version;

if (!version || typeof version !== 'string') {
  throw new Error('hosts/antigravity/package.json has no version');
}

await mkdir(outDir, { recursive: true });
const stageRoot = await mkdtemp(join(tmpdir(), 'plan-relay-antigravity-pkg-'));

try {
  const pluginDir = join(stageRoot, 'plan-relay');
  execFileSync(
    process.execPath,
    [join(here, 'install-plugin.mjs'), '--lang', 'auto', '--dist-dir', distDir, '--dest', pluginDir, '--portable'],
    { stdio: 'inherit' },
  );
  for (const requiredRel of [
    'plugin.json',
    'mcp_config.json',
    'hooks.json',
    'LICENSE',
    'README.md',
    join('assets', 'logo.svg'),
    join('rules', 'AGENTS.md'),
    join('agents', 'worker.md'),
    'COMMANDS.md',
    join('skills', 'schedule', 'SKILL.md'),
    join('skills', 'run', 'workflow.py'),
    join('locales', 'pt-BR', 'COMMANDS.md'),
    join('locales', 'pt-BR', 'rules', 'AGENTS.md'),
    join('locales', 'pt-BR', 'skills', 'schedule', 'SKILL.md'),
    join('locales', 'pt-BR', 'skills', 'run', 'WORKER.md'),
    join('locales', 'pt-BR', 'skills', 'run', 'JOURNAL.md'),
    join('scripts', 'context-hook.sh'),
    join('scripts', 'post-task-sync.sh'),
    join('dist', 'server.mjs'),
    join('dist', 'panel.html'),
    join('dist', 'graph.html'),
    join('dist', 'run-summary.html'),
  ]) {
    await access(join(pluginDir, requiredRel));
  }
  const archive = join(outDir, `plan-relay-antigravity-${version}.tar.gz`);
  execFileSync('tar', ['-czf', archive, '-C', stageRoot, 'plan-relay'], { stdio: 'inherit' });
  console.log(`Packaged ${archive}`);
} finally {
  await rm(stageRoot, { recursive: true, force: true });
}
