// When the pane reads the plans again: at once when it opens and on the «Refresh» button; after a short debounce on the
// session's events (a turn ending, a tool touching agent_plans/) and on a new stamp of the plugin's FileChanged hook
// (a worker or an editor outside the session); and, until a stamp arrives, on a one-minute poll that reads only when
// the fingerprint of the folders changed. One read at a time: a request during a read gives one more read at its end.
// A single repeating timer ticks every two seconds: each tick reads the small stamp file, and every thirtieth tick is
// the minute's fingerprint poll. Nothing redraws to animate.
import type { Dollar, Timer } from './mod-api';

export const POLL_MS = 60_000;
export const DEBOUNCE_MS = 500;
/** How often the stamp of the FileChanged hook is read: one small file, so a short interval costs little. */
export const SIGNAL_MS = 2_000;
/** The stamp the FileChanged hook writes, relative to the session's root: "<epoch seconds> <process> <path>". */
export const SIGNAL_FILE = 'agent_plans/.plan-relay/changed';

const POLL_TICKS = Math.max(1, Math.round(POLL_MS / SIGNAL_MS));

/** Why a read ran: the pane opening, a session event, the poll, or the button. */
export type RefreshReason = 'open' | 'event' | 'poll' | 'button';

export interface RefreshDeps {
  clock: Pick<Dollar['clock'], 'after' | 'every'>;
  /** The fingerprint of what the reader reads; see data/fingerprint.ts. */
  fingerprint: () => Promise<string>;
  /** Reads the plans and redraws once. Never called twice at the same time. */
  read: (reason: RefreshReason) => Promise<void>;
  /** The text of the stamp file; rejects while it is missing. Without it, only the minute poll runs. */
  signal?: () => Promise<string>;
}

/**
 * Whether a tool call may have touched the plans: one of its arguments (a `file_path`, a `command`…) names
 * `agent_plans`. The event carries the arguments, so a call elsewhere asks for no read; a turn's end still does.
 */
export function touchesPlans(call: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(call).some(
    ([name, value]) => name !== 'tool' && name !== 'tool_use_id' && typeof value === 'string' && value.includes('agent_plans'),
  );
}

export class Refresh {
  private readonly deps: RefreshDeps;
  /** Bumped by start and stop: what an older run finishes with is dropped. */
  private epoch = 0;
  private started = false;
  private tick: Timer | undefined;
  private debounce: Timer | undefined;
  private loading = false;
  private pending: RefreshReason | undefined;
  /** The fingerprint taken with the last read. */
  private baseline: string | undefined;
  /** Ticks since the last fingerprint poll. */
  private ticks = 0;
  /** A read of the stamp is under way: a tick meanwhile skips it. */
  private checking = false;
  /** The stamp last read: undefined before the first read, null while the file is missing. */
  private stamp: string | null | undefined;
  /** A new stamp arrived since the pane opened: the hook works, and the fingerprint poll stops. */
  private live = false;

  constructor(deps: RefreshDeps) {
    this.deps = deps;
  }

  get isStarted(): boolean {
    return this.started;
  }

  /** The pane opened: reads at once, takes the stamp already there, and starts the tick. A second start does nothing. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.epoch++;
    this.tick = this.deps.clock.every(SIGNAL_MS, () => this.onTick());
    this.run('open');
    void this.checkSignal();
  }

  /** The pane closed: the tick and the debounce stop, and requests do nothing until the next start. */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.epoch++;
    this.tick?.cancel();
    this.tick = undefined;
    this.debounce?.cancel();
    this.debounce = undefined;
    this.loading = false;
    this.pending = undefined;
    this.ticks = 0;
    this.checking = false;
    this.stamp = undefined;
    this.live = false;
  }

  /** A session event: reads after the debounce, events close together giving one read. */
  request(reason: RefreshReason): void {
    if (!this.started) return;
    this.debounce?.cancel();
    this.debounce = this.deps.clock.after(DEBOUNCE_MS, () => {
      this.debounce = undefined;
      this.run(reason);
    });
  }

  /** Reads now (the button), or at the end of the read in progress. */
  now(reason: RefreshReason): void {
    if (!this.started) return;
    this.debounce?.cancel();
    this.debounce = undefined;
    this.run(reason);
  }

  private onTick(): void {
    if (!this.started) return;
    this.ticks++;
    if (this.ticks >= POLL_TICKS) {
      this.ticks = 0;
      if (!this.live) void this.onPoll();
    }
    void this.checkSignal();
  }

  /** Reads the stamp; a stamp other than the last one asks for a read, through the debounce that folds a burst. */
  private async checkSignal(): Promise<void> {
    const signal = this.deps.signal;
    if (!signal || this.checking) return;
    this.checking = true;
    const epoch = this.epoch;
    let text: string | null;
    try {
      text = await signal();
    } catch {
      text = null;
    }
    if (epoch !== this.epoch) return;
    this.checking = false;
    const previous = this.stamp;
    this.stamp = text;
    if (previous === undefined || text === null || text === previous) return;
    this.live = true;
    this.request('event');
  }

  private async onPoll(): Promise<void> {
    if (!this.started || this.loading) return;
    const epoch = this.epoch;
    const print = await this.fingerprint();
    if (epoch !== this.epoch || this.loading) return;
    if (print === undefined || print !== this.baseline) this.run('poll', print);
  }

  private async fingerprint(): Promise<string | undefined> {
    try {
      return await this.deps.fingerprint();
    } catch {
      return undefined;
    }
  }

  private run(reason: RefreshReason, known?: string): void {
    if (!this.started) return;
    if (this.loading) {
      this.pending = reason;
      return;
    }
    this.loading = true;
    const epoch = this.epoch;
    void (async () => {
      const print = known ?? (await this.fingerprint());
      try {
        await this.deps.read(reason);
      } catch {
        // The read reports its own failure; the schedule goes on.
      }
      if (epoch !== this.epoch) return;
      this.baseline = print;
      this.loading = false;
      const pending = this.pending;
      this.pending = undefined;
      if (pending !== undefined) this.run(pending);
    })();
  }
}
