import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'));
const version = pkg.version;

if (!version || typeof version !== 'string') {
  throw new Error('hosts/antigravity/package.json has no version');
}

const stageRoot = await mkdtemp(join(tmpdir(), 'plan-relay-antigravity-pkg-'));

try {
  for (const lang of ['en', 'pt-BR']) {
    const langStage = join(stageRoot, lang);
    const pluginDir = join(langStage, 'plan-relay');
    execFileSync(process.execPath, [join(here, 'install-plugin.mjs'), '--lang', lang, '--dest', pluginDir, '--portable'], {
      stdio: 'inherit',
    });
    const archive = join(here, `plan-relay-antigravity-${lang}-${version}.tar.gz`);
    execFileSync('tar', ['-czf', archive, '-C', langStage, 'plan-relay'], { stdio: 'inherit' });
    console.log(`Packaged ${archive}`);
  }
} finally {
  await rm(stageRoot, { recursive: true, force: true });
}
