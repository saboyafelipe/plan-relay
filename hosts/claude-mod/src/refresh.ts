// When the pane reads the plans again: at once when it opens and on the «Refresh» button; after a short debounce on the
// session's events (a turn ending, a tool touching agent_plans/); and on a one-minute poll that reads only when the
// fingerprint of the folders changed (a worker or an editor outside the session). One read at a time: a request during
// a read gives one more read at its end. The poll is the mod's only repeating timer; nothing redraws to animate.
import type { Dollar, Timer } from './mod-api';

export const POLL_MS = 60_000;
export const DEBOUNCE_MS = 500;

/** Why a read ran: the pane opening, a session event, the poll, or the button. */
export type RefreshReason = 'open' | 'event' | 'poll' | 'button';

export interface RefreshDeps {
  clock: Pick<Dollar['clock'], 'after' | 'every'>;
  /** The fingerprint of what the reader reads; see data/fingerprint.ts. */
  fingerprint: () => Promise<string>;
  /** Reads the plans and redraws once. Never called twice at the same time. */
  read: (reason: RefreshReason) => Promise<void>;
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
  private poll: Timer | undefined;
  private debounce: Timer | undefined;
  private loading = false;
  private pending: RefreshReason | undefined;
  /** The fingerprint taken with the last read. */
  private baseline: string | undefined;

  constructor(deps: RefreshDeps) {
    this.deps = deps;
  }

  get isStarted(): boolean {
    return this.started;
  }

  /** The pane opened: reads at once and starts the poll. A second start does nothing. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.epoch++;
    this.poll = this.deps.clock.every(POLL_MS, () => void this.onPoll());
    this.run('open');
  }

  /** The pane closed: the poll and the debounce stop, and requests do nothing until the next start. */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.epoch++;
    this.poll?.cancel();
    this.poll = undefined;
    this.debounce?.cancel();
    this.debounce = undefined;
    this.loading = false;
    this.pending = undefined;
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
