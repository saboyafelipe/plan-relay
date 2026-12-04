// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReactiveRefreshController, hasSnapshotChanged, type RefreshSnapshotShape } from './reactive-refresh.ts';

function makeSnapshot(overrides: Partial<RefreshSnapshotShape> = {}): RefreshSnapshotShape {
  return {
    plans: [{ id: '/ws/agent_plans/demo', name: 'demo', done: 1, total: 2, pct: 50 }],
    ideas: { items: [] },
    updated: '03:00',
    revision: 1,
    language: 'en',
    workspaceFolders: ['/ws'],
    recentWorkspaces: ['/ws'],
    environment: { ok: true, checks: [] },
    conversationService: { available: false, active: [], recent: [] },
    ...overrides,
  };
}

describe('hasSnapshotChanged', () => {
  it('ignores updated clock ticks when revision, workspaces, language, and conversationService match', () => {
    const a = makeSnapshot({ updated: '03:00', revision: 4 });
    const b = makeSnapshot({ updated: '03:01', revision: 4 });
    expect(hasSnapshotChanged(a, b)).toBe(false);
    expect(hasSnapshotChanged(a, makeSnapshot({ updated: '03:01', revision: 5 }))).toBe(true);
    expect(
      hasSnapshotChanged(
        a,
        makeSnapshot({
          revision: 4,
          conversationService: { available: true, active: [{ id: 'c1' }], recent: [] },
        }),
      ),
    ).toBe(true);
    expect(
      hasSnapshotChanged(
        a,
        makeSnapshot({
          revision: 4,
          automations: { available: true, items: [{ id: 'plan-relay-digest' }] },
        }),
      ),
    ).toBe(true);
  });
});

describe('createReactiveRefreshController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls with ifRevision, skips re-render on unchanged responses, and re-renders when revision advances', async () => {
    let serverRevision = 1;
    let visible = true;
    const rendered: RefreshSnapshotShape[] = [];
    const callLog: Array<{ ifRevision?: number; workspaceDir?: string }> = [];

    const controller = createReactiveRefreshController({
      pollIntervalMs: 500,
      safetyFullRefreshMs: 60_000,
      isVisible: () => visible,
      getLocale: () => 'en',
      getActiveWorkspaceDir: () => '/ws',
      parseSnapshot: (raw) => {
        if (!raw || typeof raw !== 'object') return undefined;
        const obj = raw as Record<string, unknown>;
        return Array.isArray(obj.plans) ? (obj as unknown as RefreshSnapshotShape) : undefined;
      },
      callStatus: async (args) => {
        callLog.push({
          ...(args.ifRevision !== undefined ? { ifRevision: args.ifRevision } : {}),
          ...(args.workspaceDir !== undefined ? { workspaceDir: args.workspaceDir } : {}),
        });
        if (args.ifRevision !== undefined && args.ifRevision === serverRevision) {
          return { revision: serverRevision, unchanged: true };
        }
        return makeSnapshot({ revision: serverRevision, updated: '03:05' });
      },
      onSnapshot: (snap) => rendered.push(snap),
    });

    try {
      // Initial full load.
      await controller.refresh({ showLoading: true, useActive: true, bypassRevision: true });
      expect(callLog).toEqual([{ workspaceDir: '/ws' }]);
      expect(rendered).toHaveLength(1);
      expect(rendered[0]?.revision).toBe(1);

      controller.start();

      // Next ticks while unchanged send ifRevision: 1 and trigger zero re-renders.
      await vi.advanceTimersByTimeAsync(1500);
      expect(callLog.length).toBeGreaterThanOrEqual(4);
      expect(callLog.slice(1).every((c) => c.ifRevision === 1)).toBe(true);
      expect(rendered).toHaveLength(1);

      // Hidden tab pauses polling completely.
      const callsWhileVisible = callLog.length;
      visible = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(callLog.length).toBe(callsWhileVisible);

      // Visible again + server revision bumped -> renders once on next reactive tick.
      visible = true;
      serverRevision = 2;
      await vi.advanceTimersByTimeAsync(500);
      expect(rendered).toHaveLength(2);
      expect(rendered[1]?.revision).toBe(2);

      // Safety full refresh after 60s omits ifRevision, still skips redundant re-render when nothing changed.
      await vi.advanceTimersByTimeAsync(60_000);
      const lastCall = callLog[callLog.length - 1];
      expect(lastCall?.ifRevision).toBeUndefined();
      expect(rendered).toHaveLength(2);
    } finally {
      controller.dispose();
    }
  });

  it('prevents overlapping in-flight status requests', async () => {
    let resolveFirst!: (value: unknown) => void;
    let callCount = 0;

    const controller = createReactiveRefreshController({
      pollIntervalMs: 500,
      isVisible: () => true,
      getLocale: () => 'en',
      getActiveWorkspaceDir: () => undefined,
      parseSnapshot: (raw) => raw as RefreshSnapshotShape,
      callStatus: () => {
        callCount += 1;
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      },
      onSnapshot: () => {},
    });

    try {
      const p1 = controller.refresh({ showLoading: false });
      const p2 = controller.refresh({ showLoading: false });
      expect(callCount).toBe(1);
      resolveFirst(makeSnapshot({ revision: 1 }));
      await Promise.all([p1, p2]);
    } finally {
      controller.dispose();
    }
  });

  it('omits locale from callStatus arguments when getLocale returns undefined', async () => {
    const receivedArgs: Array<Record<string, unknown>> = [];
    const controller = createReactiveRefreshController({
      pollIntervalMs: 500,
      isVisible: () => true,
      getLocale: () => undefined,
      getActiveWorkspaceDir: () => '/ws',
      parseSnapshot: (raw) => raw as RefreshSnapshotShape,
      callStatus: async (args) => {
        receivedArgs.push({ ...args });
        return makeSnapshot({ revision: 1, language: 'pt-BR' });
      },
      onSnapshot: () => {},
    });

    try {
      await controller.refresh({ showLoading: false, useActive: true, bypassRevision: true });
      expect(receivedArgs).toEqual([{ workspaceDir: '/ws' }]);
      expect('locale' in receivedArgs[0]!).toBe(false);
    } finally {
      controller.dispose();
    }
  });
});
