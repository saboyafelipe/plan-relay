// A `$.clock` in memory for the mod's tests: time moves only when the test advances it. It records every timer asked
// for, so a test (and the accessibility check that the mod animates nothing) can say which timers the mod keeps.
import type { Dollar, Timer } from '../mod-api';

export interface TimerRecord {
  kind: 'after' | 'every';
  ms: number;
  cancelled: boolean;
}

export interface FakeClock {
  clock: Dollar['clock'];
  /** Every timer asked for, in order. */
  readonly timers: readonly TimerRecord[];
  /** The timers still pending. */
  active(): TimerRecord[];
  /** Moves the time on by `ms`, firing each timer due on the way in time order, and letting promises settle. */
  advance(ms: number): Promise<void>;
}

interface Pending {
  record: TimerRecord;
  due: number;
  fn: () => void;
}

/**
 * Lets the promises under way run their continuations, as long as they wait on nothing but other promises (the fakes
 * of `$` answer that way). No timer of the platform: the mod's environment has none.
 */
export async function settle(): Promise<void> {
  for (let i = 0; i < 1000; i++) await Promise.resolve();
}

export function fakeClock(start = 0): FakeClock {
  let now = start;
  const timers: TimerRecord[] = [];
  const pending: Pending[] = [];

  const timer =
    (kind: TimerRecord['kind']) =>
    (ms: number, fn: () => void): Timer => {
      const record: TimerRecord = { kind, ms, cancelled: false };
      timers.push(record);
      pending.push({ record, due: now + ms, fn });
      return {
        cancel: () => {
          record.cancelled = true;
        },
      };
    };

  return {
    clock: { now: async () => now, after: timer('after'), every: timer('every') },
    timers,
    active: () => pending.filter((p) => !p.record.cancelled).map((p) => p.record),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const next = pending.filter((p) => !p.record.cancelled && p.due <= end).sort((a, b) => a.due - b.due)[0];
        if (!next) break;
        now = next.due;
        if (next.record.kind === 'every') next.due += Math.max(1, next.record.ms);
        else pending.splice(pending.indexOf(next), 1);
        next.fn();
      }
      now = end;
      await settle();
    },
  };
}
