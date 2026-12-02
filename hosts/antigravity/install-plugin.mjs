import { execFileSync } from 'node:child_process';
import { access, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const adapterDir = join(repoRoot, 'agents', 'antigravity');

const PLUGIN_NAME = 'plan-relay';
const VALID_LANGUAGES = new Map([
  ['en', 'en'],
  ['pt-br', 'pt-BR'],
]);

function parseCliArgs(argv) {
  let lang = 'pt-BR';
  let dest = process.env.PLAN_RELAY_PLUGIN_DIR || join(homedir(), '.gemini', 'config', 'plugins', 'plan-relay');
  let distDir = join(here, 'dist');
  let portable = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--lang' || arg.startsWith('--lang=')) {
      const raw = arg === '--lang' ? argv[++i] : arg.slice('--lang='.length);
      if (!raw) {
        throw new Error('Missing value for --lang (expected "en" or "pt-BR").');
      }
      const normalized = VALID_LANGUAGES.get(raw.toLowerCase());
      if (!normalized) {
        throw new Error(`Unsupported --lang "${raw}". Expected "en" or "pt-BR".`);
      }
      lang = normalized;
    } else if (arg === '--dest' || arg.startsWith('--dest=')) {
      const raw = arg === '--dest' ? argv[++i] : arg.slice('--dest='.length);
      if (!raw) {
        throw new Error('Missing value for --dest.');
      }
      dest = resolve(raw);
    } else if (arg === '--dist-dir' || arg.startsWith('--dist-dir=')) {
      const raw = arg === '--dist-dir' ? argv[++i] : arg.slice('--dist-dir='.length);
      if (!raw) {
        throw new Error('Missing value for --dist-dir.');
      }
      distDir = resolve(raw);
    } else if (arg === '--portable') {
      portable = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node install-plugin.mjs [--lang en|pt-BR] [--dest <dir>] [--dist-dir <dir>] [--portable]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { lang, dest, distDir, portable };
}

async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function collectFiles(rootDir, { skipAwk = false, base = rootDir } = {}) {
  const entries = await readdir(rootDir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'tests' || entry.name === 'testes') continue;
    if (skipAwk && entry.name.endsWith('.awk')) continue;
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(fullPath, { skipAwk, base })));
    } else if (entry.isFile()) {
      results.push(relative(base, fullPath));
    }
  }
  return results.sort();
}

async function validatePairs() {
  const enDir = join(adapterDir, 'en');
  if (!(await fileExists(enDir))) {
    throw new Error(`Missing English overlay directory: ${enDir}`);
  }
  const enFiles = await collectFiles(enDir);
  for (const rel of enFiles) {
    if (!(await fileExists(join(adapterDir, rel)))) {
      throw new Error(`agents/antigravity/en/${rel} has no pt-BR counterpart in agents/antigravity/${rel}`);
    }
  }
  const ptTranslatable = [
    ...(await collectFiles(join(adapterDir, 'skills'))).filter((f) => f.endsWith('.md')).map((f) => join('skills', f)),
    ...(await collectFiles(join(adapterDir, 'agents'))).filter((f) => f.endsWith('.md')).map((f) => join('agents', f)),
    'COMMANDS.md',
  ];
  for (const rel of ptTranslatable) {
    if (!(await fileExists(join(adapterDir, rel)))) {
      throw new Error(`Missing pt-BR source file: agents/antigravity/${rel}`);
    }
    if (!(await fileExists(join(enDir, rel)))) {
      throw new Error(`agents/antigravity/${rel} has no English counterpart in agents/antigravity/en/${rel}`);
    }
  }
}

async function loadAgentConf(confPath) {
  const raw = await readFile(confPath, 'utf8');
  const map = new Map();
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^AGENT_[A-Z0-9_]+$/.test(key)) {
      throw new Error(`agent.conf: key outside AGENT_<KEY> pattern: ${trimmed}`);
    }
    map.set(key, trimmed.slice(eq + 1).trim());
  }
  return map;
}

function applyPlaceholders(text, agentConf, packageLanguage, sourceLabel) {
  let out = text.replaceAll('{{PACKAGE_LANGUAGE}}', packageLanguage);
  for (const [key, val] of agentConf.entries()) {
    out = out.replaceAll(`{{${key}}}`, val);
  }
  out = out.replaceAll('{{PLUGIN_NAME}}', PLUGIN_NAME);
  const leftover = out.match(/\{\{AGENT_[A-Za-z0-9_]*\}\}/);
  if (leftover) {
    throw new Error(`${sourceLabel} uses ${leftover[0]}, which has no value in agents/antigravity/agent.conf`);
  }
  return out;
}

async function copyTree(src, dest, agentConf, packageLanguage, { skipAwk = false, refuseOverwrite = false } = {}) {
  const entries = await readdir(src, { withFileTypes: true });
  await mkdir(dest, { recursive: true });
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'tests' || entry.name === 'testes') continue;
    if (skipAwk && entry.name.endsWith('.awk')) continue;
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyTree(srcPath, destPath, agentConf, packageLanguage, { skipAwk, refuseOverwrite });
    } else if (entry.isFile()) {
      if (refuseOverwrite && (await fileExists(destPath))) {
        throw new Error(`Destination file collision in ${destPath} (from ${srcPath})`);
      }
      const content = await readFile(srcPath, 'utf8');
      await writeFile(destPath, applyPlaceholders(content, agentConf, packageLanguage, srcPath), 'utf8');
    }
  }
}

async function applyOverlay(overlayRoot, destRoot, agentConf, packageLanguage) {
  const files = await collectFiles(overlayRoot);
  for (const rel of files) {
    const srcPath = join(overlayRoot, rel);
    const destPath = join(destRoot, rel);
    if (!(await fileExists(destPath))) {
      throw new Error(`Overlay file ${srcPath} has no pt-BR counterpart at ${destPath}`);
    }
    const content = await readFile(srcPath, 'utf8');
    await writeFile(destPath, applyPlaceholders(content, agentConf, packageLanguage, srcPath), 'utf8');
  }
}

async function verifyBundleExists(distDir) {
  for (const file of ['server.mjs', 'panel.html']) {
    const target = join(distDir, file);
    if (!(await fileExists(target))) {
      throw new Error(`Missing built MCP App asset: ${target}. Run "npm run build --prefix hosts/antigravity" first.`);
    }
  }
}

const { lang: packageLanguage, dest: pluginDir, distDir, portable } = parseCliArgs(process.argv.slice(2));
const pkg = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'));
const version = pkg.version;
if (!version || typeof version !== 'string') {
  throw new Error('hosts/antigravity/package.json has no version.');
}
const agentConf = await loadAgentConf(join(adapterDir, 'agent.conf'));
await validatePairs();
await verifyBundleExists(distDir);

// Clean managed subdirectories so removed files don't linger.
for (const sub of ['dist', 'assets', 'skills', 'agents', 'scripts', 'template']) {
  await rm(join(pluginDir, sub), { recursive: true, force: true });
}
await mkdir(join(pluginDir, 'dist'), { recursive: true });
await mkdir(join(pluginDir, 'assets'), { recursive: true });

// 1. MCP App bundle + icon.
await Promise.all([
  copyFile(join(distDir, 'server.mjs'), join(pluginDir, 'dist', 'server.mjs')),
  copyFile(join(distDir, 'panel.html'), join(pluginDir, 'dist', 'panel.html')),
  copyFile(join(repoRoot, 'hosts', 'vscode', 'media', 'icon.svg'), join(pluginDir, 'assets', 'logo.svg')),
]);

// 2. Adapter skills, agents, COMMANDS.md, hooks.json.
await copyTree(join(adapterDir, 'skills'), join(pluginDir, 'skills'), agentConf, packageLanguage);
await copyTree(join(adapterDir, 'agents'), join(pluginDir, 'agents'), agentConf, packageLanguage);
const commandsMd = await readFile(join(adapterDir, 'COMMANDS.md'), 'utf8');
await writeFile(
  join(pluginDir, 'COMMANDS.md'),
  applyPlaceholders(commandsMd, agentConf, packageLanguage, join(adapterDir, 'COMMANDS.md')),
  'utf8',
);
await copyFile(join(adapterDir, 'hooks.json'), join(pluginDir, 'hooks.json'));

// 3. Core scripts + adapter agent-scripts.
await copyTree(join(repoRoot, 'core', 'scripts'), join(pluginDir, 'scripts'), agentConf, packageLanguage);
await copyTree(join(adapterDir, 'agent-scripts'), join(pluginDir, 'scripts'), agentConf, packageLanguage, { refuseOverwrite: true });

// 4. Core template + English script variants.
await copyTree(join(repoRoot, 'core', 'template'), join(pluginDir, 'template'), agentConf, packageLanguage, { skipAwk: true });
await mkdir(join(pluginDir, 'template', 'en'), { recursive: true });
for (const script of ['status.sh', 'task.sh', 'map.sh']) {
  const enScript = execFileSync(
    'sh',
    [join(repoRoot, 'tools', 'script-strings.sh'), '--only', 'en', join(repoRoot, 'core', 'template', script)],
    { encoding: 'utf8' },
  );
  await writeFile(
    join(pluginDir, 'template', 'en', script),
    applyPlaceholders(enScript, agentConf, packageLanguage, `template/en/${script}`),
    'utf8',
  );
}

// 5. Apply English overlay when installing with --lang en.
if (packageLanguage === 'en') {
  await applyOverlay(join(adapterDir, 'en'), pluginDir, agentConf, packageLanguage);
}

// 6. Antigravity plugin.json + mcp_config.json.
const pluginJson = {
  name: PLUGIN_NAME,
  displayName: 'Plan Relay',
  version,
  description:
    'Task-based agent plans (agent_plans/) for Antigravity: visual control panel (MCP App), skills (idea, refine, map, plan, run, check, handoff), and parallel autopilot.',
  author: 'saboyafelipe',
  homepage: 'https://github.com/saboyafelipe/plan-relay#readme',
  repository: {
    type: 'git',
    url: 'https://github.com/saboyafelipe/plan-relay.git',
  },
  logo: 'assets/logo.svg',
  suggestedPrompts: [
    'Open the Plan Relay panel for this workspace',
    '/plan-relay:plan — show progress and pick the next task',
    '/plan-relay:idea — capture a new idea before mapping a plan',
  ],
};

const mcpConfig = {
  mcpServers: {
    'plan-relay': {
      command: portable ? 'node' : process.execPath,
      args: ['${PLUGIN_ROOT}/dist/server.mjs', '--data_dir=${PLUGIN_DATA}', '--html=${PLUGIN_ROOT}/dist/panel.html'],
    },
  },
};

await writeFile(join(pluginDir, 'plugin.json'), JSON.stringify(pluginJson, null, 2) + '\n', 'utf8');
await writeFile(join(pluginDir, 'mcp_config.json'), JSON.stringify(mcpConfig, null, 2) + '\n', 'utf8');

console.log(`Installed complete Antigravity plugin (${packageLanguage}) to ${pluginDir}`);
