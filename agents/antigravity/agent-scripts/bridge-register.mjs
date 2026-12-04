import { execFileSync } from 'node:child_process';
import { closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, statSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function cleanValue(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || /^\$\{[A-Z0-9_]+\}$/.test(trimmed)) return undefined;
  if (/[\r\n\0]/.test(trimmed)) return undefined;
  return trimmed;
}

function isExistingDir(dirPath) {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function parseCliArgs(argv) {
  let workspace;
  let stdinWorkspace = false;
  let refresh = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--workspace' && i + 1 < argv.length) {
      workspace = cleanValue(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--workspace=')) {
      workspace = cleanValue(arg.slice('--workspace='.length));
    } else if (arg === '--stdin-workspace') {
      stdinWorkspace = true;
    } else if (arg === '--refresh') {
      refresh = true;
    }
  }
  return { workspace, stdinWorkspace, refresh };
}

function readWorkspaceFromStdin() {
  try {
    const raw = readFileSync(0, 'utf8');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const candidates = [];
    if (Array.isArray(parsed.workspacePaths)) {
      for (const item of parsed.workspacePaths) {
        const clean = cleanValue(item);
        if (clean) candidates.push(clean);
      }
    }
    const cwd = cleanValue(parsed.cwd);
    if (cwd) candidates.push(cwd);
    for (const candidate of candidates) {
      if (isExistingDir(candidate)) return candidate;
    }
    return candidates[0];
  } catch {
    return undefined;
  }
}

function resolveWorkspaceDir(explicit) {
  if (explicit) return resolve(explicit);
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (top) return resolve(top);
  } catch {
    // Non-git workspaces fall back to the current working directory.
  }
  return resolve(process.cwd());
}

function resolveBridgeDir() {
  const override = cleanValue(process.env.PLAN_RELAY_BRIDGE_DIR);
  if (override) return resolve(override);
  if (process.platform !== 'win32') {
    const uid = typeof process.getuid === 'function' ? String(process.getuid()) : 'user';
    return `/tmp/plan-relay-${uid}`;
  }
  return join(tmpdir(), 'plan-relay-bridge');
}

function main() {
  const parsedArgs = parseCliArgs(process.argv.slice(2));
  const explicitWorkspace = parsedArgs.workspace ?? (parsedArgs.stdinWorkspace ? readWorkspaceFromStdin() : undefined);

  let payload;
  if (parsedArgs.refresh) {
    const refreshWorkspace = explicitWorkspace ? resolve(explicitWorkspace) : undefined;
    payload =
      JSON.stringify({
        type: 'refresh',
        ...(refreshWorkspace ? { workspace: refreshWorkspace } : {}),
      }) + '\n';
  } else {
    const address = cleanValue(process.env.ANTIGRAVITY_LS_ADDRESS);
    const token = cleanValue(process.env.ANTIGRAVITY_CSRF_TOKEN);
    if (!address || !token) return;

    const projectId = cleanValue(process.env.ANTIGRAVITY_PROJECT_ID);
    const workspaceDir = resolveWorkspaceDir(explicitWorkspace);
    payload =
      JSON.stringify({
        address,
        token,
        ...(projectId ? { projectId } : {}),
        ...(workspaceDir ? { workspaceDir } : {}),
      }) + '\n';
  }

  const bridgeDir = resolveBridgeDir();
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;

  let dirStat;
  try {
    dirStat = lstatSync(bridgeDir);
  } catch {
    return;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return;
  if (uid !== undefined && dirStat.uid !== uid) return;
  if ((dirStat.mode & 0o077) !== 0) return;

  let entries;
  try {
    entries = readdirSync(bridgeDir);
  } catch {
    return;
  }

  for (const name of entries) {
    if (!/^bridge-\d+\.pipe$/.test(name)) continue;
    const pipePath = join(bridgeDir, name);
    let pipeStat;
    try {
      pipeStat = lstatSync(pipePath);
    } catch {
      continue;
    }
    if (pipeStat.isSymbolicLink() || !pipeStat.isFIFO()) continue;
    if (uid !== undefined && pipeStat.uid !== uid) continue;
    if ((pipeStat.mode & 0o077) !== 0) continue;

    let fd;
    try {
      fd = openSync(pipePath, constants.O_WRONLY | constants.O_NONBLOCK);
      writeSync(fd, payload);
    } catch {
      // Ignore ENXIO (no reader) or transient pipe errors without blocking.
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close errors.
        }
      }
    }
  }
}

main();
