import {
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  statSync,
  watch,
  type FSWatcher,
  type WatchEventType,
  type WatchOptions,
} from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { isInside } from './resources.ts';

export type WatchFn = (
  filename: string,
  options: WatchOptions,
  listener?: (eventType: WatchEventType, filename: string | Buffer | null) => void,
) => FSWatcher;

export interface PlanChangeEvent {
  revision: number;
  reason: string;
}

export interface PlanWatcherOptions {
  debounceMs?: number;
  /** Delay of the one check that catches a change made before a new watch delivers events; 0 turns it off. */
  startupCheckMs?: number;
  onChange?: (event: PlanChangeEvent) => void;
  watchImpl?: WatchFn;
}

export interface PlanWatcher {
  readonly revision: number;
  readonly watching: readonly string[];
  readonly needsFallbackPoll: boolean;
  readonly needsCheck: boolean;
  syncWorkspaces(folders: readonly string[]): void;
  invalidate(workspaceDir?: string): number;
  checkForChanges(): Promise<number>;
  close(): Promise<void>;
}

interface WatchedWorkspace {
  workspaceDir: string;
  canonicalDir: string;
  agentPlansDir: string;
  parentWatcher?: FSWatcher | undefined;
  agentPlansWatcher?: FSWatcher | undefined;
  subdirWatchers: Map<string, FSWatcher>;
  nonRecursiveMode: boolean;
  mtimeFallback: boolean;
  lastFingerprint?: string;
  startupTimer?: ReturnType<typeof setTimeout> | undefined;
  startupFingerprint?: string | undefined;
  eventsSinceStartup: number;
}

function canonicalizeDir(dir: string): string {
  let current = resolve(dir);
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length === 0 ? real : join(real, ...tail.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(dir);
      const segment = current.slice(parent.length).replace(/^[\\/]+/, '');
      if (segment) tail.push(segment);
      current = parent;
    }
  }
}

function isDirectorySync(target: string): boolean {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function normalizeWatchFilename(filename: string | Buffer | null | undefined): string | null {
  if (filename === null || filename === undefined) return null;
  return typeof filename === 'string' ? filename : filename.toString('utf8');
}

function closeWatcherHandle(handle: FSWatcher | undefined): void {
  if (!handle) return;
  try {
    handle.close();
  } catch {
    // Ignore errors closing already-closed watchers.
  }
}

/** A file the plans are read from: a task or idea, `plan.json` or the project size table. */
function isPlanFile(name: string): boolean {
  return name.endsWith('.md') || name === 'plan.json' || name === '_sizes.tsv';
}

/** Returns true when a changed path inside agent_plans/ can affect plan or idea state. */
export function isRelevantPlanChange(filename: string | null | undefined): boolean {
  if (!filename) return true;
  const normalized = filename.replace(/\\/g, '/');
  const base = posix.basename(normalized);
  if (!base) return true;
  if (base.startsWith('.')) return false;
  if (isPlanFile(base)) return true;
  return !base.includes('.');
}

function collectSubdirsSync(rootDir: string): string[] {
  const result: string[] = [];
  const queue: string[] = [rootDir];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    let realCurrent: string;
    try {
      realCurrent = realpathSync(current);
    } catch {
      continue;
    }
    if (visited.has(realCurrent)) continue;
    visited.add(realCurrent);
    result.push(current);

    let entries: string[];
    try {
      entries = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const child = join(current, name);
      try {
        const lst = lstatSync(child);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) queue.push(child);
      } catch {
        // Ignore transient entries during directory walks.
      }
    }
  }
  return result;
}

async function computeAgentPlansFingerprint(agentPlansDir: string): Promise<string> {
  if (!existsSync(agentPlansDir)) return 'missing';
  const records: string[] = [];
  const queue: Array<{ dir: string; prefix: string }> = [{ dir: agentPlansDir, prefix: '' }];

  while (queue.length > 0) {
    const { dir, prefix } = queue.shift()!;
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const full = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      try {
        const st = await stat(full);
        if (st.isDirectory()) {
          records.push(`d:${rel}:${st.mtimeMs}`);
          queue.push({ dir: full, prefix: rel });
        } else if (isPlanFile(name)) {
          records.push(`f:${rel}:${st.mtimeMs}:${st.size}`);
        }
      } catch {
        // Ignore files removed mid-scan.
      }
    }
  }

  return records.join('|');
}

/**
 * What the plans read under `agent_plans/`, taken at once when a watch starts: directory names and,
 * for each plan file, mtime and size. Directory mtimes stay out, so a file the plans do not
 * read changes nothing.
 */
function planFilesFingerprintSync(agentPlansDir: string): string {
  if (!isDirectorySync(agentPlansDir)) return 'missing';
  const records: string[] = [];
  const queue: Array<{ dir: string; prefix: string }> = [{ dir: agentPlansDir, prefix: '' }];

  while (queue.length > 0) {
    const { dir, prefix } = queue.shift()!;
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const full = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      try {
        const st = lstatSync(full);
        if (st.isDirectory()) {
          records.push(`d:${rel}`);
          queue.push({ dir: full, prefix: rel });
        } else if (isPlanFile(name)) {
          records.push(`f:${rel}:${st.mtimeMs}:${st.size}`);
        }
      } catch {
        // Ignore files removed mid-scan.
      }
    }
  }

  return records.join('|');
}

/**
 * Watches active workspace `agent_plans/` directories with debounced recursive `fs.watch`,
 * non-recursive / mtime fallbacks, late `agent_plans/` creation recovery, and immediate IPC invalidation.
 */
export function createPlanWatcher(options: PlanWatcherOptions = {}): PlanWatcher {
  const debounceMs = options.debounceMs ?? 150;
  const startupCheckMs = options.startupCheckMs ?? 500;
  const watchImpl: WatchFn =
    options.watchImpl ??
    ((target, opts, listener) =>
      watch(target, opts, (eventType, filename) => {
        listener?.(eventType, filename);
      }));

  const entries = new Map<string, WatchedWorkspace>();
  let revision = 1;
  let closed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  const bumpRevision = (reason: string): number => {
    if (closed) return revision;
    revision += 1;
    options.onChange?.({ revision, reason });
    return revision;
  };

  const scheduleBump = (reason: string): void => {
    if (closed) return;
    if (debounceMs <= 0) {
      bumpRevision(reason);
      return;
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      bumpRevision(reason);
    }, debounceMs);
    debounceTimer.unref?.();
  };

  // On macOS, fs.watch returns before its FSEvents stream delivers anything, and a change made in that
  // window raises no event. So each new watch takes the plan files' fingerprint and looks once more a
  // little later: a change with no event in between is bumped then.
  const armStartupCheck = (entry: WatchedWorkspace): void => {
    if (closed || startupCheckMs <= 0) return;
    if (entry.startupTimer) clearTimeout(entry.startupTimer);
    entry.startupFingerprint = planFilesFingerprintSync(entry.agentPlansDir);
    entry.eventsSinceStartup = 0;
    entry.startupTimer = setTimeout(() => {
      entry.startupTimer = undefined;
      const before = entry.startupFingerprint;
      entry.startupFingerprint = undefined;
      if (closed || entries.get(entry.workspaceDir) !== entry || entry.eventsSinceStartup > 0) return;
      if (planFilesFingerprintSync(entry.agentPlansDir) === before) return;
      const watchingPlans = Boolean(entry.agentPlansWatcher || entry.subdirWatchers.size > 0);
      if (!watchingPlans && isDirectorySync(entry.agentPlansDir)) attachAgentPlansWatcher(entry);
      scheduleBump('watch-startup');
    }, startupCheckMs);
    entry.startupTimer.unref?.();
  };

  const closeEntryWatchers = (entry: WatchedWorkspace): void => {
    if (entry.startupTimer) clearTimeout(entry.startupTimer);
    entry.startupTimer = undefined;
    closeWatcherHandle(entry.parentWatcher);
    entry.parentWatcher = undefined;
    closeAgentPlansWatchers(entry);
  };

  const closeAgentPlansWatchers = (entry: WatchedWorkspace): void => {
    closeWatcherHandle(entry.agentPlansWatcher);
    entry.agentPlansWatcher = undefined;
    for (const handle of entry.subdirWatchers.values()) {
      closeWatcherHandle(handle);
    }
    entry.subdirWatchers.clear();
  };

  const syncNonRecursiveSubdirs = (entry: WatchedWorkspace): void => {
    if (closed || !entry.nonRecursiveMode) return;
    const subdirs = new Set(collectSubdirsSync(entry.agentPlansDir));
    for (const [dir, handle] of entry.subdirWatchers.entries()) {
      if (!subdirs.has(dir)) {
        closeWatcherHandle(handle);
        entry.subdirWatchers.delete(dir);
      }
    }
    for (const dir of subdirs) {
      if (entry.subdirWatchers.has(dir)) continue;
      try {
        const handle = watchImpl(dir, { persistent: false }, (eventType, rawName) => {
          entry.eventsSinceStartup += 1;
          const filename = normalizeWatchFilename(rawName);
          syncNonRecursiveSubdirs(entry);
          if (isRelevantPlanChange(filename)) {
            scheduleBump(filename ?? eventType);
          }
        });
        handle.on('error', () => {
          closeWatcherHandle(handle);
          entry.subdirWatchers.delete(dir);
          if (!isDirectorySync(entry.agentPlansDir)) {
            closeAgentPlansWatchers(entry);
            entry.nonRecursiveMode = false;
          }
          scheduleBump('watcher-error');
        });
        entry.subdirWatchers.set(dir, handle);
      } catch {
        entry.mtimeFallback = true;
      }
    }
  };

  const attachAgentPlansWatcher = (entry: WatchedWorkspace): void => {
    if (closed || entry.agentPlansWatcher || entry.nonRecursiveMode) return;
    if (!isDirectorySync(entry.agentPlansDir)) return;

    try {
      const handle = watchImpl(entry.agentPlansDir, { recursive: true, persistent: false }, (eventType, rawName) => {
        entry.eventsSinceStartup += 1;
        const filename = normalizeWatchFilename(rawName);
        if (isRelevantPlanChange(filename)) {
          scheduleBump(filename ?? eventType);
        }
      });
      handle.on('error', () => {
        closeAgentPlansWatchers(entry);
        scheduleBump('agent_plans-watcher-error');
      });
      entry.agentPlansWatcher = handle;
      entry.mtimeFallback = false;
      armStartupCheck(entry);
      return;
    } catch {
      // Fall back to non-recursive per-directory watchers when recursive watch is unsupported.
    }

    entry.nonRecursiveMode = true;
    syncNonRecursiveSubdirs(entry);
    if (entry.subdirWatchers.size === 0) {
      entry.nonRecursiveMode = false;
      entry.mtimeFallback = true;
      return;
    }
    armStartupCheck(entry);
  };

  const attachParentWatcher = (entry: WatchedWorkspace): void => {
    if (closed || entry.parentWatcher || !isDirectorySync(entry.workspaceDir)) return;
    try {
      const handle = watchImpl(entry.workspaceDir, { persistent: false }, () => {
        const existsNow = isDirectorySync(entry.agentPlansDir);
        const watchingPlans = Boolean(entry.agentPlansWatcher || entry.subdirWatchers.size > 0);
        if (existsNow && !watchingPlans) {
          attachAgentPlansWatcher(entry);
          scheduleBump('agent_plans-created');
        } else if (!existsNow && watchingPlans) {
          closeAgentPlansWatchers(entry);
          entry.nonRecursiveMode = false;
          scheduleBump('agent_plans-removed');
        }
      });
      handle.on('error', () => {
        closeWatcherHandle(entry.parentWatcher);
        entry.parentWatcher = undefined;
      });
      entry.parentWatcher = handle;
    } catch {
      entry.mtimeFallback = true;
    }
  };

  const attachWorkspace = (workspaceDir: string): WatchedWorkspace => {
    const resolved = resolve(workspaceDir);
    const entry: WatchedWorkspace = {
      workspaceDir: resolved,
      canonicalDir: canonicalizeDir(resolved),
      agentPlansDir: join(resolved, 'agent_plans'),
      subdirWatchers: new Map(),
      nonRecursiveMode: false,
      mtimeFallback: false,
      eventsSinceStartup: 0,
    };
    if (!isDirectorySync(resolved)) {
      entry.mtimeFallback = true;
      return entry;
    }
    attachParentWatcher(entry);
    attachAgentPlansWatcher(entry);
    // Without agent_plans/ yet, the check still catches one created before the workspace watch delivers.
    if (entry.parentWatcher && !entry.startupTimer) armStartupCheck(entry);
    return entry;
  };

  const matchesWorkspace = (entry: WatchedWorkspace, candidate: string): boolean => {
    const resolvedCandidate = resolve(candidate);
    const canonicalCandidate = canonicalizeDir(resolvedCandidate);
    return (
      resolvedCandidate === entry.workspaceDir ||
      canonicalCandidate === entry.canonicalDir ||
      isInside(entry.workspaceDir, resolvedCandidate) ||
      isInside(entry.canonicalDir, canonicalCandidate)
    );
  };

  return {
    get revision() {
      return revision;
    },
    get watching() {
      return [...entries.keys()];
    },
    get needsFallbackPoll() {
      for (const entry of entries.values()) {
        if (entry.mtimeFallback) return true;
      }
      return false;
    },
    get needsCheck() {
      for (const entry of entries.values()) {
        if (entry.mtimeFallback || (!entry.agentPlansWatcher && !entry.nonRecursiveMode)) {
          return true;
        }
      }
      return false;
    },
    syncWorkspaces(folders: readonly string[]): void {
      if (closed) return;
      const hadEntries = entries.size > 0;
      const nextSet = new Set(folders.map((folder) => resolve(folder)));
      let changed = false;

      for (const [key, entry] of entries.entries()) {
        if (!nextSet.has(key)) {
          closeEntryWatchers(entry);
          entries.delete(key);
          changed = true;
        }
      }

      for (const folder of nextSet) {
        if (!entries.has(folder)) {
          entries.set(folder, attachWorkspace(folder));
          changed = true;
        }
      }

      if (changed && hadEntries) {
        bumpRevision('workspaces-changed');
      }
    },
    invalidate(workspaceDir?: string): number {
      if (closed) return revision;
      if (workspaceDir && entries.size > 0) {
        let matched = false;
        for (const entry of entries.values()) {
          if (matchesWorkspace(entry, workspaceDir)) {
            matched = true;
            break;
          }
        }
        if (!matched) return revision;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      return bumpRevision('ipc-refresh');
    },
    async checkForChanges(): Promise<number> {
      if (closed) return revision;
      let changed = false;
      for (const entry of entries.values()) {
        if (!entry.agentPlansWatcher && !entry.nonRecursiveMode && !entry.mtimeFallback && isDirectorySync(entry.agentPlansDir)) {
          attachAgentPlansWatcher(entry);
          changed = true;
          continue;
        }
        if (!entry.mtimeFallback) continue;
        const nextFingerprint = await computeAgentPlansFingerprint(entry.agentPlansDir);
        if (entry.lastFingerprint === undefined) {
          entry.lastFingerprint = nextFingerprint;
        } else if (entry.lastFingerprint !== nextFingerprint) {
          entry.lastFingerprint = nextFingerprint;
          changed = true;
        }
      }
      if (changed) {
        bumpRevision('mtime-fallback');
      }
      return revision;
    },
    close(): Promise<void> {
      if (closed) return Promise.resolve();
      closed = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      for (const entry of entries.values()) {
        closeEntryWatchers(entry);
      }
      entries.clear();
      return Promise.resolve();
    },
  };
}
