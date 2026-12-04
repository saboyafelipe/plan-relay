export interface RefreshSnapshotShape {
  plans: unknown[];
  ideas?: unknown;
  updated: string;
  revision?: number;
  language?: string;
  workspaceFolders?: string[];
  recentWorkspaces?: string[];
  environment?: unknown;
  conversationService?: unknown;
  automations?: unknown;
}

export interface ReactiveRefreshOptions<TSnap extends RefreshSnapshotShape> {
  pollIntervalMs?: number;
  safetyFullRefreshMs?: number;
  focusCooldownMs?: number;
  isVisible?: () => boolean;
  now?: () => number;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined;
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> | undefined;
  callStatus: (args: { workspaceDir?: string; locale?: string; ifRevision?: number }) => Promise<unknown>;
  parseSnapshot: (raw: unknown) => TSnap | undefined;
  getLocale: () => string | undefined;
  getActiveWorkspaceDir: () => string | undefined;
  onSnapshot: (snap: TSnap, options: { forceSelectSync: boolean }) => void;
  onLoading?: (active: boolean) => void;
}

export interface RefreshRequestOptions {
  showLoading?: boolean;
  useActive?: boolean;
  forceSelectSync?: boolean;
  bypassRevision?: boolean;
}

export interface ReactiveRefreshController<TSnap extends RefreshSnapshotShape> {
  noteSnapshot(snap: TSnap): void;
  refresh(options?: RefreshRequestOptions): Promise<void>;
  start(): void;
  dispose(): void;
}

function isUnchangedResponse(raw: unknown): raw is { unchanged: true; revision?: number } {
  return Boolean(raw && typeof raw === 'object' && (raw as Record<string, unknown>).unchanged === true);
}

/** Returns true when two snapshots differ in state that affects panel rendering. */
export function hasSnapshotChanged<TSnap extends RefreshSnapshotShape>(prev: TSnap | undefined, next: TSnap): boolean {
  if (!prev) return true;
  if (prev.language !== next.language) return true;
  if (typeof prev.revision === 'number' && typeof next.revision === 'number' && prev.revision !== next.revision) {
    return true;
  }
  if (JSON.stringify(prev.workspaceFolders ?? []) !== JSON.stringify(next.workspaceFolders ?? [])) return true;
  if (JSON.stringify(prev.recentWorkspaces ?? []) !== JSON.stringify(next.recentWorkspaces ?? [])) return true;
  if (JSON.stringify(prev.conversationService ?? null) !== JSON.stringify(next.conversationService ?? null)) return true;
  if (JSON.stringify(prev.automations ?? null) !== JSON.stringify(next.automations ?? null)) return true;
  if (JSON.stringify(prev.environment ?? null) !== JSON.stringify(next.environment ?? null)) return true;
  if (typeof prev.revision !== 'number' || typeof next.revision !== 'number') {
    if (JSON.stringify(prev.plans) !== JSON.stringify(next.plans)) return true;
    if (JSON.stringify(prev.ideas ?? null) !== JSON.stringify(next.ideas ?? null)) return true;
  }
  return false;
}

/**
 * Coordinates sub-second revision-checked polling and long-interval safety refreshes
 * for the webview without redundant DOM re-renders.
 */
export function createReactiveRefreshController<TSnap extends RefreshSnapshotShape>(
  options: ReactiveRefreshOptions<TSnap>,
): ReactiveRefreshController<TSnap> {
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const safetyFullRefreshMs = options.safetyFullRefreshMs ?? 60_000;
  const focusCooldownMs = options.focusCooldownMs ?? 250;
  const now = options.now ?? (() => Date.now());
  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const isVisible = options.isVisible ?? (() => (doc ? doc.visibilityState === 'visible' : true));

  let latestSnapshot: TSnap | undefined;
  let latestRevision: number | undefined;
  let lastPollAt = 0;
  let lastFullRefreshAt = 0;
  let inFlight = false;
  let started = false;
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const noteSnapshot = (snap: TSnap): void => {
    latestSnapshot = snap;
    if (typeof snap.revision === 'number') {
      latestRevision = snap.revision;
    }
    const ts = now();
    lastFullRefreshAt = ts;
    lastPollAt = ts;
  };

  const refresh = async (req: RefreshRequestOptions = {}): Promise<void> => {
    if (disposed || inFlight) return;
    inFlight = true;
    const showLoading = Boolean(req.showLoading);
    const forceSelectSync = Boolean(req.forceSelectSync);
    const bypassRevision = Boolean(req.bypassRevision);
    const ifRevision = !bypassRevision ? latestRevision : undefined;
    const activeWorkspace = options.getActiveWorkspaceDir();

    lastPollAt = now();
    if (showLoading) options.onLoading?.(true);
    try {
      const locale = options.getLocale();
      const raw = await options.callStatus({
        ...(req.useActive && activeWorkspace ? { workspaceDir: activeWorkspace } : {}),
        ...(locale ? { locale } : {}),
        ...(ifRevision !== undefined ? { ifRevision } : {}),
      });
      if (disposed) return;
      if (isUnchangedResponse(raw)) {
        if (typeof raw.revision === 'number') {
          latestRevision = raw.revision;
        }
        return;
      }
      const snap = options.parseSnapshot(raw);
      if (!snap) return;

      if (bypassRevision && !forceSelectSync && !showLoading && !hasSnapshotChanged(latestSnapshot, snap)) {
        lastFullRefreshAt = now();
        return;
      }

      noteSnapshot(snap);
      options.onSnapshot(snap, { forceSelectSync });
    } finally {
      inFlight = false;
      if (showLoading) options.onLoading?.(false);
    }
  };

  const runBackgroundCheck = (forceSelectSync = false): void => {
    if (disposed || !isVisible() || inFlight) return;
    const safetyDue = latestRevision === undefined || now() - lastFullRefreshAt >= safetyFullRefreshMs;
    void refresh({
      showLoading: false,
      forceSelectSync,
      bypassRevision: safetyDue,
    }).catch(() => {
      // Keep polling resilient across transient transport errors.
    });
  };

  const onFocus = (): void => {
    if (now() - lastPollAt < focusCooldownMs) return;
    runBackgroundCheck(false);
  };

  const onVisibilityChange = (): void => {
    if (isVisible()) {
      onFocus();
    }
  };

  return {
    noteSnapshot,
    refresh,
    start(): void {
      if (started || disposed) return;
      started = true;
      win?.addEventListener('focus', onFocus);
      doc?.addEventListener('visibilitychange', onVisibilityChange);
      timer = setInterval(() => {
        runBackgroundCheck(false);
      }, pollIntervalMs);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
      win?.removeEventListener('focus', onFocus);
      doc?.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
