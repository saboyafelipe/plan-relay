import { EventEmitter } from 'node:events';
import type { FSWatcher, WatchEventType } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlanWatcher, isRelevantPlanChange, type WatchFn } from './watcher.ts';

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for watcher condition');
}

describe('isRelevantPlanChange', () => {
  it('accepts markdown, plan.json, null, and extensionless directories while ignoring noise', () => {
    expect(isRelevantPlanChange('demo/phase-1/F1-01.md')).toBe(true);
    expect(isRelevantPlanChange('demo/plan.json')).toBe(true);
    expect(isRelevantPlanChange('plan.json')).toBe(true);
    expect(isRelevantPlanChange('_ideas/new-idea.md')).toBe(true);
    expect(isRelevantPlanChange('demo/phase-1')).toBe(true);
    expect(isRelevantPlanChange(null)).toBe(true);
    expect(isRelevantPlanChange(undefined)).toBe(true);

    expect(isRelevantPlanChange('.DS_Store')).toBe(false);
    expect(isRelevantPlanChange('demo/.plan.json.tmp')).toBe(false);
    expect(isRelevantPlanChange('demo/notes.txt')).toBe(false);
    expect(isRelevantPlanChange('demo/other.json')).toBe(false);
    expect(isRelevantPlanChange('demo/task.sh')).toBe(false);
    expect(isRelevantPlanChange('demo/F1-01.md.swp')).toBe(false);
  });

  it('accepts the project size table', () => {
    expect(isRelevantPlanChange('_sizes.tsv')).toBe(true);
    expect(isRelevantPlanChange('demo/other.tsv')).toBe(false);
  });
});

describe('createPlanWatcher', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-watcher-'));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  // The events are delivered by hand: on macOS a real fs.watch can report, late, the folders created just
  // before it started, and that is one more revision the burst did not cause.
  it('debounces rapid .md and plan.json changes into a monotonic revision and ignores unrelated files', async () => {
    const ws = join(tempRoot, 'ws-debounce');
    await mkdir(join(ws, 'agent_plans'), { recursive: true });

    let deliver: (filename: string) => void = () => {
      throw new Error('agent_plans/ is not watched');
    };
    const manualWatch: WatchFn = (_target, options, listener) => {
      if (options.recursive) deliver = (filename) => listener?.('rename', filename);
      return Object.assign(new EventEmitter(), { close: () => {} }) as unknown as FSWatcher;
    };

    vi.useFakeTimers();
    const changes: number[] = [];
    const watcher = createPlanWatcher({
      debounceMs: 60,
      startupCheckMs: 0,
      watchImpl: manualWatch,
      onChange: (ev) => changes.push(ev.revision),
    });

    try {
      watcher.syncWorkspaces([ws]);
      const initialRev = watcher.revision;

      // Unrelated files should not advance revision.
      deliver('.DS_Store');
      deliver('demo/scratch.txt');
      vi.advanceTimersByTime(1000);
      expect(changes).toEqual([]);

      // Each write of a burst restarts the wait, so the burst coalesces into a single bump.
      deliver('demo/plan.json');
      vi.advanceTimersByTime(40);
      deliver('demo/phase-0/F0-01.md');
      vi.advanceTimersByTime(40);
      deliver('demo/phase-0/F0-02.md');
      vi.advanceTimersByTime(59);
      expect(changes).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(changes).toEqual([initialRev + 1]);

      // A change after the burst is a revision of its own.
      vi.advanceTimersByTime(1000);
      deliver('demo/phase-0/F0-01.md');
      vi.advanceTimersByTime(60);
      expect(changes).toEqual([initialRev + 1, initialRev + 2]);
      expect(watcher.revision).toBe(initialRev + 2);
    } finally {
      await watcher.close();
      vi.useRealTimers();
    }
  });

  it('recovers when agent_plans/ is created after the watcher starts', async () => {
    const ws = join(tempRoot, 'ws-late-plans');
    await mkdir(ws, { recursive: true });

    const watcher = createPlanWatcher({ debounceMs: 50 });
    try {
      watcher.syncWorkspaces([ws]);
      const startRev = watcher.revision;
      await new Promise((r) => setTimeout(r, 50));

      // Create agent_plans/ after watcher startup.
      const phaseDir = join(ws, 'agent_plans', 'late-plan', 'phase-1');
      await mkdir(phaseDir, { recursive: true });
      await writeFile(join(ws, 'agent_plans', 'late-plan', 'plan.json'), '{"name":"late-plan"}\n', 'utf8');

      await waitFor(() => watcher.revision > startRev);
      const afterCreateRev = watcher.revision;

      // Subsequent edits inside newly created agent_plans/ are also observed.
      await writeFile(join(phaseDir, 'F1-01.md'), 'Status: ready\n', 'utf8');
      await waitFor(() => watcher.revision > afterCreateRev);
    } finally {
      await watcher.close();
    }
  });

  // On macOS, fs.watch returns before its FSEvents stream delivers anything, and a write made in that
  // window raises no event at all. A watcher whose handles stay silent stands in for that window.
  describe('a change made before the watch delivers events', () => {
    const silentWatch: WatchFn = () => {
      const handle = new EventEmitter() as EventEmitter & { close: () => void };
      handle.close = () => {
        handle.emit('close');
      };
      return handle as unknown as FSWatcher;
    };

    it('is still seen by the startup check', async () => {
      const ws = join(tempRoot, 'ws-silent-write');
      const phaseDir = join(ws, 'agent_plans', 'demo', 'phase-0');
      await mkdir(phaseDir, { recursive: true });
      await writeFile(join(phaseDir, 'F0-01.md'), 'Status: ready\n', 'utf8');

      const watcher = createPlanWatcher({ debounceMs: 20, startupCheckMs: 100, watchImpl: silentWatch });
      try {
        watcher.syncWorkspaces([ws]);
        const rev0 = watcher.revision;
        await writeFile(join(phaseDir, 'F0-01.md'), 'Status: in-progress\n', 'utf8');
        await waitFor(() => watcher.revision > rev0);
        await new Promise((r) => setTimeout(r, 200));
        expect(watcher.revision).toBe(rev0 + 1);
      } finally {
        await watcher.close();
      }
    });

    it.each([
      ['created', undefined, 'small 5 10 75000 150000\n'],
      ['edited', 'small 5 10 75000 150000\n', 'small 5 100 75000 150000\n'],
      ['deleted', 'small 5 10 75000 150000\n', undefined],
    ])('sees the project size table %s', async (name, before, after) => {
      const ws = join(tempRoot, `ws-silent-sizes-${name}`);
      const sizes = join(ws, 'agent_plans', '_sizes.tsv');
      await mkdir(join(ws, 'agent_plans'), { recursive: true });
      if (before !== undefined) await writeFile(sizes, before, 'utf8');

      const watcher = createPlanWatcher({ debounceMs: 20, startupCheckMs: 100, watchImpl: silentWatch });
      try {
        watcher.syncWorkspaces([ws]);
        const rev0 = watcher.revision;
        if (after === undefined) await rm(sizes);
        else await writeFile(sizes, after, 'utf8');
        await waitFor(() => watcher.revision > rev0);
      } finally {
        await watcher.close();
      }
    });

    it('bumps nothing when nothing changed, nor for files the plans do not read', async () => {
      const ws = join(tempRoot, 'ws-silent-quiet');
      await mkdir(join(ws, 'agent_plans', 'demo'), { recursive: true });

      const watcher = createPlanWatcher({ debounceMs: 20, startupCheckMs: 100, watchImpl: silentWatch });
      try {
        watcher.syncWorkspaces([ws]);
        const rev0 = watcher.revision;
        await writeFile(join(ws, 'agent_plans', 'demo', 'scratch.txt'), 'ignored', 'utf8');
        await writeFile(join(ws, 'agent_plans', '.DS_Store'), 'x', 'utf8');
        await new Promise((r) => setTimeout(r, 300));
        expect(watcher.revision).toBe(rev0);
      } finally {
        await watcher.close();
      }
    });

    it('sees an agent_plans/ created while the workspace watch was starting', async () => {
      const ws = join(tempRoot, 'ws-silent-late');
      await mkdir(ws, { recursive: true });

      const watcher = createPlanWatcher({ debounceMs: 20, startupCheckMs: 100, watchImpl: silentWatch });
      try {
        watcher.syncWorkspaces([ws]);
        const rev0 = watcher.revision;
        await mkdir(join(ws, 'agent_plans', 'late', 'phase-1'), { recursive: true });
        await writeFile(join(ws, 'agent_plans', 'late', 'plan.json'), '{"name":"late"}\n', 'utf8');
        await waitFor(() => watcher.revision > rev0);
        expect(watcher.needsCheck).toBe(false);
      } finally {
        await watcher.close();
      }
    });
  });

  it('invalidates immediately for matching or symlinked workspaces and ignores unrelated workspaces', async () => {
    const realWs = join(tempRoot, 'real-ws');
    const aliasWs = join(tempRoot, 'alias-ws');
    const otherWs = join(tempRoot, 'other-ws');
    await mkdir(join(realWs, 'agent_plans'), { recursive: true });
    await mkdir(join(otherWs, 'agent_plans'), { recursive: true });
    await symlink(realWs, aliasWs);

    const watcher = createPlanWatcher({ debounceMs: 150 });
    try {
      watcher.syncWorkspaces([await realpath(realWs)]);
      const rev0 = watcher.revision;

      // Unrelated workspace does not bump revision.
      expect(watcher.invalidate(otherWs)).toBe(rev0);
      expect(watcher.revision).toBe(rev0);

      // Matching via symlink alias bumps immediately.
      expect(watcher.invalidate(aliasWs)).toBe(rev0 + 1);
      // Matching sub-path inside workspace bumps immediately.
      expect(watcher.invalidate(join(realWs, 'agent_plans', 'demo'))).toBe(rev0 + 2);
      // Unscoped invalidate bumps immediately.
      expect(watcher.invalidate()).toBe(rev0 + 3);
    } finally {
      await watcher.close();
    }
  });

  it('falls back to non-recursive subdir watchers and mtime checks when recursive fs.watch is unsupported', async () => {
    const ws = join(tempRoot, 'ws-fallback');
    const phaseDir = join(ws, 'agent_plans', 'demo', 'phase-1');
    await mkdir(phaseDir, { recursive: true });
    await writeFile(join(phaseDir, 'F1-01.md'), 'Status: ready\n', 'utf8');

    const { watch: realWatch } = await import('node:fs');
    const watchedTargets: string[] = [];
    const nonRecursiveOnlyWatch: WatchFn = (target, options, listener) => {
      if (options.recursive) {
        const err = new Error('Recursive watch unsupported') as NodeJS.ErrnoException;
        err.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
        throw err;
      }
      watchedTargets.push(target);
      return realWatch(target, options, (eventType, filename) => {
        listener?.(eventType, filename);
      });
    };

    const watcher = createPlanWatcher({ debounceMs: 50, watchImpl: nonRecursiveOnlyWatch });
    try {
      watcher.syncWorkspaces([ws]);
      expect(watchedTargets).toContain(phaseDir);
      await new Promise((r) => setTimeout(r, 50));
      const rev0 = watcher.revision;

      await writeFile(join(phaseDir, 'F1-01.md'), 'Status: in-progress\n', 'utf8');
      await waitFor(() => watcher.revision > rev0);
    } finally {
      await watcher.close();
    }

    // Complete fs.watch failure falls back to mtime fingerprint check.
    const throwingWatch: WatchFn = (): FSWatcher => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    };
    const mtimeWatcher = createPlanWatcher({ debounceMs: 50, watchImpl: throwingWatch });
    try {
      mtimeWatcher.syncWorkspaces([ws]);
      const rev0 = await mtimeWatcher.checkForChanges();
      expect(await mtimeWatcher.checkForChanges()).toBe(rev0);

      await writeFile(join(phaseDir, 'F1-02.md'), 'Status: ready\n', 'utf8');
      const rev1 = await mtimeWatcher.checkForChanges();
      expect(rev1).toBeGreaterThan(rev0);
      expect(await mtimeWatcher.checkForChanges()).toBe(rev1);
    } finally {
      await mtimeWatcher.close();
    }
  });

  it('cancels pending debounced bumps and stops watching on close()', async () => {
    const ws = join(tempRoot, 'ws-close');
    const planDir = join(ws, 'agent_plans', 'demo');
    await mkdir(planDir, { recursive: true });

    let closeCalls = 0;
    const listeners: Array<(eventType: WatchEventType, filename: string | Buffer | null) => void> = [];
    const mockWatchResult = {
      on: () => mockWatchResult,
      close: () => {
        closeCalls += 1;
      },
      ref: () => mockWatchResult,
      unref: () => mockWatchResult,
    } as unknown as FSWatcher;
    const mockWatch: WatchFn = (_target, _options, listener): FSWatcher => {
      if (listener) listeners.push(listener);
      return mockWatchResult;
    };

    const watcher = createPlanWatcher({ debounceMs: 80, watchImpl: mockWatch });
    watcher.syncWorkspaces([ws]);
    const rev0 = watcher.revision;

    // Trigger event then close before debounce fires.
    listeners[0]?.('change', 'demo/F1-01.md');
    await watcher.close();
    await new Promise((r) => setTimeout(r, 120));

    expect(closeCalls).toBeGreaterThan(0);
    expect(watcher.revision).toBe(rev0);
    expect(watcher.watching).toEqual([]);
  });
});
