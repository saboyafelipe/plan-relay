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
  ['auto', 'auto'],
  ['en', 'en'],
  ['pt-br', 'pt-BR'],
]);

function parseCliArgs(argv) {
  let lang = 'auto';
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
      console.log('Usage: node install-plugin.mjs [--lang auto|en|pt-BR] [--dest <dir>] [--dist-dir <dir>] [--portable]');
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
    ...(await collectFiles(join(adapterDir, 'rules'))).filter((f) => f.endsWith('.md')).map((f) => join('rules', f)),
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
  for (const file of ['server.mjs', 'panel.html', 'graph.html', 'run-summary.html']) {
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
for (const sub of ['dist', 'assets', 'skills', 'agents', 'rules', 'scripts', 'template', 'locales']) {
  await rm(join(pluginDir, sub), { recursive: true, force: true });
}
await mkdir(join(pluginDir, 'dist'), { recursive: true });
await mkdir(join(pluginDir, 'assets'), { recursive: true });

// 1. MCP App bundles + icon.
await Promise.all([
  copyFile(join(distDir, 'server.mjs'), join(pluginDir, 'dist', 'server.mjs')),
  copyFile(join(distDir, 'panel.html'), join(pluginDir, 'dist', 'panel.html')),
  copyFile(join(distDir, 'graph.html'), join(pluginDir, 'dist', 'graph.html')),
  copyFile(join(distDir, 'run-summary.html'), join(pluginDir, 'dist', 'run-summary.html')),
  copyFile(join(repoRoot, 'hosts', 'antigravity', 'assets', 'logo.svg'), join(pluginDir, 'assets', 'logo.svg')),
  copyFile(join(repoRoot, 'LICENSE'), join(pluginDir, 'LICENSE')),
  // The README the Antigravity Marketplace listing requires, self-contained (no link into the repository tree).
  copyFile(join(repoRoot, 'hosts', 'antigravity', 'plugin-readme.md'), join(pluginDir, 'README.md')),
]);

// 2. Adapter skills, agents, rules, COMMANDS.md, hooks.json.
await copyTree(join(adapterDir, 'skills'), join(pluginDir, 'skills'), agentConf, packageLanguage);
await copyTree(join(adapterDir, 'agents'), join(pluginDir, 'agents'), agentConf, packageLanguage);
await copyTree(join(adapterDir, 'rules'), join(pluginDir, 'rules'), agentConf, packageLanguage);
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

const PLAN_AUTO_LANGUAGE_SNIPPET = [
  "language='auto'",
  '_pr_norm() {',
  '  case "${1:-}" in',
  '    ""|C|c|C.*|c.*|POSIX|posix) return 1 ;;',
  "    [Pp][Tt]|[Pp][Tt][-_]*) language='pt-BR'; return 0 ;;",
  "    *) language='en'; return 0 ;;",
  '  esac',
  '}',
  'if _pr_norm "${PLAN_RELAY_LANG:-}"; then',
  '  :',
  'elif [ -n "${1:-}" ] && [ -f "$1/plan.json" ] && _pr_plan=$(sed -n \'s/.*"language"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p\' "$1/plan.json" 2>/dev/null | head -n 1) && _pr_norm "$_pr_plan"; then',
  '  :',
  'else',
  '  for _pr_v in "${LC_ALL:-}" "${LC_MESSAGES:-}" "${LANG:-}"; do',
  '    if _pr_norm "$_pr_v"; then break; fi',
  '  done',
  '  [ "$language" = "auto" ] && language=\'en\'',
  'fi',
].join('\n');

const ENV_AUTO_LANGUAGE_SNIPPET = [
  "language='auto'",
  '_pr_norm() {',
  '  case "${1:-}" in',
  '    ""|C|c|C.*|c.*|POSIX|posix) return 1 ;;',
  "    [Pp][Tt]|[Pp][Tt][-_]*) language='pt-BR'; return 0 ;;",
  "    *) language='en'; return 0 ;;",
  '  esac',
  '}',
  'if _pr_norm "${PLAN_RELAY_LANG:-}"; then',
  '  :',
  'else',
  '  for _pr_v in "${LC_ALL:-}" "${LC_MESSAGES:-}" "${LANG:-}"; do',
  '    if _pr_norm "$_pr_v"; then break; fi',
  '  done',
  '  [ "$language" = "auto" ] && language=\'en\'',
  'fi',
].join('\n');

async function collectMarkdownRelPaths(rootDir, baseDir = rootDir) {
  const entries = await readdir(rootDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectMarkdownRelPaths(full, baseDir)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(relative(baseDir, full).replaceAll('\\', '/'));
    }
  }
  return files;
}

function splitFrontmatter(markdown) {
  const normalized = markdown.replaceAll('\r\n', '\n');
  if (!normalized.startsWith('---\n')) {
    return null;
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return null;
  }
  return {
    frontmatter: normalized.slice(4, endIdx),
    body: normalized.slice(endIdx + 5),
  };
}

function extractDescription(frontmatter) {
  const match = frontmatter.match(/^description:\s*(.+)$/m);
  if (!match) return '';
  let val = match[1].trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  return val;
}

function replaceDescription(frontmatter, combinedDescription) {
  const clean = combinedDescription.replaceAll('\n', ' ').trim();
  if (!/^description:\s*.+$/m.test(frontmatter)) {
    return `${frontmatter}\ndescription: ${clean}`;
  }
  return frontmatter.replace(/^description:\s*.+$/m, () => `description: ${clean}`);
}

function combineDescriptions(enDesc, ptDesc) {
  let cleanEn = enDesc.trim();
  let cleanPt = ptDesc.trim();
  const suffixMatch = cleanEn.match(/Worker for [^\n.]+ only\.$/);
  if (suffixMatch && cleanPt.endsWith(suffixMatch[0])) {
    cleanEn = cleanEn.slice(0, -suffixMatch[0].length).trim();
    cleanPt = cleanPt.slice(0, -suffixMatch[0].length).trim();
    return `${cleanEn} / ${cleanPt} ${suffixMatch[0]}`;
  }
  return `${cleanEn} / ${cleanPt}`;
}

async function replaceExactInScript(filePath, target, replacement) {
  const raw = await readFile(filePath, 'utf8');
  if (!raw.includes(target)) {
    throw new Error(`Expected ${target} marker in ${filePath}`);
  }
  await writeFile(filePath, raw.replace(target, replacement), 'utf8');
}

async function configureAutoMultilingualPlugin(pluginDir, adapterDir, agentConf, packageLanguage) {
  const ptDocs = new Map();
  if (await fileExists(join(pluginDir, 'COMMANDS.md'))) {
    ptDocs.set('COMMANDS.md', await readFile(join(pluginDir, 'COMMANDS.md'), 'utf8'));
  }
  for (const top of ['skills', 'agents', 'rules']) {
    const dir = join(pluginDir, top);
    if (!(await fileExists(dir))) continue;
    const rels = await collectMarkdownRelPaths(dir, pluginDir);
    for (const rel of rels) {
      ptDocs.set(rel, await readFile(join(pluginDir, rel), 'utf8'));
    }
  }

  for (const [rel, rawContent] of ptDocs.entries()) {
    let localized = rawContent;
    if (rel === 'skills/run/WORKER.md') {
      localized = localized.replaceAll('{{PLUGIN}}/COMMANDS.md', '{{PLUGIN}}/locales/pt-BR/COMMANDS.md');
    } else if (rel === 'skills/run/SKILL.md') {
      localized = localized
        .replaceAll('<plugin>/skills/run/WORKER.md', '<plugin>/locales/pt-BR/skills/run/WORKER.md')
        .replaceAll('<plugin>/skills/run/JOURNAL.md', '<plugin>/locales/pt-BR/skills/run/JOURNAL.md')
        .replaceAll('<plugin>/COMMANDS.md', '<plugin>/locales/pt-BR/COMMANDS.md');
    }
    const dest = join(pluginDir, 'locales', 'pt-BR', rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, localized, 'utf8');
  }

  await applyOverlay(join(adapterDir, 'en'), pluginDir, agentConf, packageLanguage);

  for (const [rel, ptContent] of ptDocs.entries()) {
    if (!(rel.startsWith('skills/') && rel.endsWith('/SKILL.md')) && !rel.startsWith('agents/')) {
      continue;
    }
    const enPath = join(pluginDir, rel);
    if (!(await fileExists(enPath))) continue;
    const enContent = await readFile(enPath, 'utf8');
    const enParts = splitFrontmatter(enContent);
    const ptParts = splitFrontmatter(ptContent);
    if (!enParts || !ptParts) continue;
    const combined = combineDescriptions(extractDescription(enParts.frontmatter), extractDescription(ptParts.frontmatter));
    const nextFrontmatter = replaceDescription(enParts.frontmatter, combined);
    let nextBody = enParts.body.trimEnd();
    if (rel.startsWith('skills/')) {
      nextBody += [
        '',
        '',
        '## Language',
        '- Reply and ask questions in the user conversation language (`en` or `pt-BR`).',
        '- Author plan, task, and idea artifacts in the active plan `plan.json` `"language"` (`en` or `pt-BR`).',
        `- When working in \`pt-BR\`, read \`<plugin>/locales/pt-BR/${rel}\` for exact Portuguese headings and templates, and pass \`--lang en\` vs default \`pt-BR\` to \`<plugin>/template/copy.sh\` according to the chosen plan language.`,
        '',
      ].join('\n');
    } else {
      nextBody += '\n';
    }
    await writeFile(enPath, `---\n${nextFrontmatter}\n---\n${nextBody}`, 'utf8');
  }

  const rulesPath = join(pluginDir, 'rules', 'AGENTS.md');
  if (await fileExists(rulesPath)) {
    const rulesRaw = await readFile(rulesPath, 'utf8').then((s) => s.trimEnd());
    const rulesFooter = [
      '',
      '',
      '## Bilingual Runtime (en / pt-BR)',
      '- Respond and ask questions in the user conversation language (`en` or `pt-BR`).',
      '- Author plan, task, and idea files in the language configured in `plan.json` (`"language": "en"` or `"pt-BR"`), matching the conversation language when creating a new plan or idea.',
      '- Consult `<plugin>/locales/pt-BR/` for localized Portuguese skills, `COMMANDS.md`, `WORKER.md`, and `JOURNAL.md`, and choose `<plugin>/template/en/` vs `<plugin>/template/` for plan files.',
      '',
    ].join('\n');
    await writeFile(rulesPath, rulesRaw + rulesFooter, 'utf8');
  }

  for (const rel of ['scripts/boundary.sh', 'scripts/summary.sh', 'template/selftest.sh']) {
    await replaceExactInScript(join(pluginDir, rel), "language='auto'", PLAN_AUTO_LANGUAGE_SNIPPET);
  }
  for (const rel of ['scripts/check.sh', 'scripts/idea.sh', 'template/copy.sh', 'template/profile.sh']) {
    await replaceExactInScript(join(pluginDir, rel), "language='auto'", ENV_AUTO_LANGUAGE_SNIPPET);
  }
}

// 5. Apply English overlay with --lang en or configure unified multilingual (--lang auto) layout.
if (packageLanguage === 'en') {
  await applyOverlay(join(adapterDir, 'en'), pluginDir, agentConf, packageLanguage);
} else if (packageLanguage === 'auto') {
  await configureAutoMultilingualPlugin(pluginDir, adapterDir, agentConf, packageLanguage);
}

// 6. Antigravity plugin.json + mcp_config.json.
const suggestedPrompts = [
  'Open the Plan Relay panel for this workspace',
  '/plan-relay:plan — show progress and pick the next task',
  '/plan-relay:idea — capture a new idea before mapping a plan',
];
if (suggestedPrompts.length > 3) {
  throw new Error('plugin.json supports at most 3 suggestedPrompts.');
}
if (!(await fileExists(join(pluginDir, 'skills', 'schedule', 'SKILL.md')))) {
  throw new Error('Missing packaged schedule skill in installed plugin.');
}
if (!(await fileExists(join(pluginDir, 'skills', 'archive', 'SKILL.md')))) {
  throw new Error('Missing packaged archive skill in installed plugin.');
}

const pluginJson = {
  name: PLUGIN_NAME,
  displayName: 'Plan Relay',
  version,
  description:
    'Task-based agent plans (agent_plans/) for Antigravity (EN/pt-BR): visual control panel (MCP App), skills (idea, refine, map, plan, run, schedule, check, handoff, archive), and parallel autopilot.',
  author: 'saboyafelipe',
  homepage: 'https://github.com/saboyafelipe/plan-relay#readme',
  repository: {
    type: 'git',
    url: 'https://github.com/saboyafelipe/plan-relay.git',
  },
  logo: 'assets/logo.svg',
  suggestedPrompts,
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
