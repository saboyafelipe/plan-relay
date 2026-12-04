import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  realpathSync,
} from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export interface BridgeCredentials {
  address?: string;
  token?: string;
  projectId?: string;
}

export interface ConversationBridgeOptions {
  bridgeDir?: string;
  projectsStorePath?: string;
  pid?: number;
  disabled?: boolean;
  onRefresh?: (workspaceDir?: string) => void;
}

export interface ConversationBridge {
  readonly pipePath?: string | undefined;
  readonly listening: boolean;
  getCredentials(workspaceDir?: string): BridgeCredentials;
  applyRegistration(input: unknown): boolean;
  applyMessage(input: unknown): boolean;
  onRefresh(listener: (workspaceDir?: string) => void): () => void;
  close(): Promise<void>;
}

const MAX_LINE_BYTES = 16 * 1024;
const PIPE_NAME_RE = /^bridge-(\d+)\.pipe$/;

function cleanBridgeString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || /^\$\{[A-Z0-9_]+\}$/.test(trimmed)) return undefined;
  if (/[\r\n\0]/.test(trimmed)) return undefined;
  return trimmed;
}

function canonicalizeDir(dir: string): string {
  const resolved = resolve(dir);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/** Resolves the per-user runtime directory for the ephemeral IPC bridge. */
export function defaultBridgeDir(): string {
  const envDir = cleanBridgeString(process.env.PLAN_RELAY_BRIDGE_DIR);
  if (envDir) return resolve(envDir);
  if (process.platform !== 'win32') {
    const uid = typeof process.getuid === 'function' ? String(process.getuid()) : 'user';
    return `/tmp/plan-relay-${uid}`;
  }
  return join(tmpdir(), 'plan-relay-bridge');
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function ensureSecureDir(dirPath: string): boolean {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  try {
    const existing = lstatSync(dirPath);
    if (existing.isSymbolicLink() || !existing.isDirectory()) return false;
    if (uid !== undefined && existing.uid !== uid) return false;
    if ((existing.mode & 0o077) !== 0) {
      chmodSync(dirPath, 0o700);
      const rechecked = lstatSync(dirPath);
      if (rechecked.isSymbolicLink() || !rechecked.isDirectory() || (rechecked.mode & 0o077) !== 0) return false;
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false;
  }

  try {
    mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    chmodSync(dirPath, 0o700);
    const created = lstatSync(dirPath);
    if (created.isSymbolicLink() || !created.isDirectory()) return false;
    if (uid !== undefined && created.uid !== uid) return false;
    return (created.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function sweepStalePipes(dirPath: string, currentPid: number): void {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return;
  }

  for (const name of entries) {
    const match = PIPE_NAME_RE.exec(name);
    if (!match) continue;
    const oldPid = Number(match[1]);
    if (oldPid === currentPid || isProcessAlive(oldPid)) continue;
    const target = join(dirPath, name);
    try {
      const st = lstatSync(target);
      if (st.isSymbolicLink() || st.isDirectory()) continue;
      if (uid !== undefined && st.uid !== uid) continue;
      unlinkSync(target);
    } catch {
      // Ignore concurrent cleanup failures.
    }
  }
}

function loadProjectsMap(projectsStorePath?: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!projectsStorePath) return map;
  try {
    const raw = readFileSync(projectsStorePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map;
    for (const [key, value] of Object.entries(parsed)) {
      const cleanKey = cleanBridgeString(key);
      const cleanVal = cleanBridgeString(value);
      if (cleanKey && cleanVal) {
        map.set(canonicalizeDir(cleanKey), cleanVal);
      }
    }
  } catch {
    // Missing or corrupt non-sensitive projects map starts empty.
  }
  return map;
}

function saveProjectsMap(projectsStorePath: string, map: ReadonlyMap<string, string>): void {
  try {
    const dir = dirname(projectsStorePath);
    mkdirSync(dir, { recursive: true });
    const obj: Record<string, string> = {};
    for (const [k, v] of map.entries()) {
      obj[k] = v;
    }
    const tmpPath = join(dir, `.projects.tmp.${process.pid}`);
    writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    renameSync(tmpPath, projectsStorePath);
  } catch {
    // Ignore non-fatal persistence errors for non-sensitive project mapping.
  }
}

/**
 * Creates an in-memory IPC bridge backed by a 0600 FIFO pipe inside a 0700 user-owned directory.
 * Tokens and server addresses live strictly in RAM and are never written to disk.
 */
export function createConversationBridge(options: ConversationBridgeOptions = {}): ConversationBridge {
  const pid = options.pid ?? process.pid;
  const projectsStorePath = options.projectsStorePath;
  const projectByWorkspace = loadProjectsMap(projectsStorePath);

  let address: string | undefined;
  let token: string | undefined;
  let fallbackProjectId: string | undefined;
  let hasWorkspaceScopedProject = projectByWorkspace.size > 0;
  let pipePath: string | undefined;
  let rdFd: number | undefined;
  let wrFd: number | undefined;
  let socket: Socket | undefined;
  let closed = false;
  const refreshListeners = new Set<(workspaceDir?: string) => void>();

  const applyRegistration = (input: unknown): boolean => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
    const record = input as Record<string, unknown>;
    const nextAddress = cleanBridgeString(record.address);
    const nextToken = cleanBridgeString(record.token);
    if (!nextAddress || !nextToken || /\s/.test(nextAddress)) return false;

    address = nextAddress;
    token = nextToken;

    const nextProjectId = cleanBridgeString(record.projectId);
    const nextWorkspace = cleanBridgeString(record.workspaceDir);
    if (nextProjectId) {
      if (nextWorkspace) {
        const canonical = canonicalizeDir(nextWorkspace);
        hasWorkspaceScopedProject = true;
        if (projectByWorkspace.get(canonical) !== nextProjectId) {
          projectByWorkspace.set(canonical, nextProjectId);
          if (projectsStorePath) {
            saveProjectsMap(projectsStorePath, projectByWorkspace);
          }
        }
      } else {
        fallbackProjectId = nextProjectId;
      }
    }
    return true;
  };

  const applyMessage = (input: unknown): boolean => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
    const record = input as Record<string, unknown>;
    if (record.type === 'refresh') {
      const workspaceDir = cleanBridgeString(record.workspace) ?? cleanBridgeString(record.workspaceDir);
      options.onRefresh?.(workspaceDir);
      for (const listener of refreshListeners) {
        listener(workspaceDir);
      }
      return true;
    }
    return applyRegistration(input);
  };

  const cleanupSync = () => {
    if (closed) return;
    closed = true;
    refreshListeners.clear();
    process.off('SIGINT', onSigInt);
    process.off('SIGTERM', onSigTerm);
    process.off('exit', onExit);

    if (socket) {
      try {
        socket.destroy();
      } catch {
        // Ignore socket destroy errors on shutdown.
      }
      socket = undefined;
    }
    if (wrFd !== undefined) {
      try {
        closeSync(wrFd);
      } catch {
        // Ignore fd close errors.
      }
      wrFd = undefined;
    }
    if (rdFd !== undefined) {
      try {
        closeSync(rdFd);
      } catch {
        // Ignore fd close errors.
      }
      rdFd = undefined;
    }
    if (pipePath) {
      try {
        unlinkSync(pipePath);
      } catch {
        // Ignore already-removed pipe.
      }
      pipePath = undefined;
    }
    address = undefined;
    token = undefined;
  };

  const onSigInt = () => cleanupSync();
  const onSigTerm = () => cleanupSync();
  const onExit = () => cleanupSync();

  if (!options.disabled && process.platform !== 'win32') {
    const dirPath = resolve(options.bridgeDir ?? defaultBridgeDir());
    if (ensureSecureDir(dirPath)) {
      sweepStalePipes(dirPath, pid);
      const candidate = join(dirPath, `bridge-${pid}.pipe`);
      try {
        try {
          const prev = lstatSync(candidate);
          if (!prev.isDirectory()) unlinkSync(candidate);
        } catch {
          // No previous pipe at this path.
        }

        execFileSync('mkfifo', ['-m', '0600', candidate], { stdio: 'ignore' });
        const st = lstatSync(candidate);
        const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
        if (!st.isSymbolicLink() && st.isFIFO() && (uid === undefined || st.uid === uid)) {
          if ((st.mode & 0o077) !== 0) {
            chmodSync(candidate, 0o600);
          }
          const verified = lstatSync(candidate);
          if ((verified.mode & 0o077) === 0) {
            rdFd = openSync(candidate, constants.O_RDONLY | constants.O_NONBLOCK);
            wrFd = openSync(candidate, constants.O_WRONLY | constants.O_NONBLOCK);
            pipePath = candidate;
            socket = new Socket({ fd: rdFd, readable: true, writable: false });

            let pending = '';
            let droppingOversized = false;

            socket.on('data', (chunk: Buffer) => {
              const text = chunk.toString('utf8');
              if (droppingOversized) {
                const nl = text.indexOf('\n');
                if (nl < 0) return;
                pending = text.slice(nl + 1);
                droppingOversized = false;
              } else {
                pending += text;
              }

              for (;;) {
                const nl = pending.indexOf('\n');
                if (nl < 0) {
                  if (pending.length > MAX_LINE_BYTES) {
                    pending = '';
                    droppingOversized = true;
                  }
                  break;
                }
                const line = pending.slice(0, nl).trim();
                pending = pending.slice(nl + 1);
                if (!line || line.length > MAX_LINE_BYTES) continue;
                try {
                  const parsed = JSON.parse(line) as unknown;
                  applyMessage(parsed);
                } catch {
                  // Ignore malformed JSON payloads on the pipe.
                }
              }
            });

            socket.on('error', () => {
              // Keep server resilient if pipe read encounters transient errors.
            });

            process.on('SIGINT', onSigInt);
            process.on('SIGTERM', onSigTerm);
            process.on('exit', onExit);
          }
        }
      } catch {
        cleanupSync();
        closed = false;
      }
    }
  }

  return {
    get pipePath() {
      return pipePath;
    },
    get listening() {
      return Boolean(pipePath && socket && !closed);
    },
    getCredentials(workspaceDir?: string): BridgeCredentials {
      if (!address || !token) return {};
      let projectId: string | undefined;
      if (workspaceDir) {
        const canonical = canonicalizeDir(workspaceDir);
        projectId = projectByWorkspace.get(canonical) ?? projectByWorkspace.get(resolve(workspaceDir));
        if (!projectId && !hasWorkspaceScopedProject) {
          projectId = fallbackProjectId;
        }
      } else {
        projectId = fallbackProjectId;
      }
      return {
        address,
        token,
        ...(projectId ? { projectId } : {}),
      };
    },
    applyRegistration,
    applyMessage,
    onRefresh(listener: (workspaceDir?: string) => void): () => void {
      refreshListeners.add(listener);
      return () => {
        refreshListeners.delete(listener);
      };
    },
    close(): Promise<void> {
      cleanupSync();
      return Promise.resolve();
    },
  };
}
