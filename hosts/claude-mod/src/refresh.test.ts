import { fakeClock, settle } from './testing/clock';
import { DEBOUNCE_MS, POLL_MS, Refresh, touchesPlans, type RefreshReason } from './refresh';

describe('touchesPlans', () => {
  it('a call whose arguments name agent_plans/ touches the plans; one elsewhere does not', () => {
    expect(touchesPlans({ tool: 'Edit', tool_use_id: '1', file_path: '/home/dev/project/agent_plans/x/phase-0/F0-01.md' })).toBe(true);
    expect(touchesPlans({ tool: 'Bash', tool_use_id: '2', command: 'sh agent_plans/x/task.sh close F0-01' })).toBe(true);
    expect(touchesPlans({ tool: 'Edit', tool_use_id: '3', file_path: '/home/dev/project/src/index.ts' })).toBe(false);
    expect(touchesPlans({ tool: 'agent_plans', tool_use_id: 'agent_plans', limit: 3 })).toBe(false);
  });
});

/** A read that waits until the test lets it finish, so a test can ask during it. */
function setUp(options: { fingerprints?: string[] } = {}) {
  const fake = fakeClock();
  const reads: RefreshReason[] = [];
  const fingerprints = [...(options.fingerprints ?? [])];
  let print = 'a';
  let finish: (() => void) | undefined;
  let holds = false;
  const refresh = new Refresh({
    clock: fake.clock,
    fingerprint: async () => {
      print = fingerprints.shift() ?? print;
      return print;
    },
    read: (reason) => {
      reads.push(reason);
      if (!holds) return Promise.resolve();
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    },
  });
  return {
    fake,
    reads,
    refresh,
    hold: () => {
      holds = true;
    },
    release: async () => {
      holds = false;
      finish?.();
      await settle();
    },
  };
}

describe('Refresh', () => {
  it('start reads at once and polls every minute, the only repeating timer', async () => {
    const s = setUp();
    s.refresh.start();
    await settle();
    expect(s.reads).toEqual(['open']);
    expect(s.fake.active().filter((t) => t.kind === 'every')).toEqual([{ kind: 'every', ms: POLL_MS, cancelled: false }]);
  });

  it('two events close together give one read, after the debounce', async () => {
    const s = setUp();
    s.refresh.start();
    await settle();
    s.refresh.request('event');
    await s.fake.advance(DEBOUNCE_MS / 2);
    s.refresh.request('event');
    await s.fake.advance(DEBOUNCE_MS - 1);
    expect(s.reads).toEqual(['open']);
    await s.fake.advance(1);
    expect(s.reads).toEqual(['open', 'event']);
  });

  it('a request during a read gives one more read at its end, never two at once', async () => {
    const s = setUp();
    s.hold();
    s.refresh.start();
    await settle();
    s.refresh.now('button');
    s.refresh.now('button');
    s.refresh.request('event');
    await s.fake.advance(DEBOUNCE_MS);
    expect(s.reads).toEqual(['open']);
    await s.release();
    expect(s.reads).toEqual(['open', 'event']);
  });

  it('the poll reads only when the fingerprint changed', async () => {
    const s = setUp({ fingerprints: ['a', 'a', 'a', 'b'] });
    s.refresh.start();
    await settle();
    await s.fake.advance(POLL_MS);
    await s.fake.advance(POLL_MS);
    expect(s.reads).toEqual(['open']);
    await s.fake.advance(POLL_MS);
    expect(s.reads).toEqual(['open', 'poll']);
  });

  it('the button reads at once, without waiting for the poll or the debounce', async () => {
    const s = setUp();
    s.refresh.start();
    await settle();
    s.refresh.now('button');
    await settle();
    expect(s.reads).toEqual(['open', 'button']);
  });

  it('a read that fails does not stop the next ones', async () => {
    const fake = fakeClock();
    const reads: string[] = [];
    const refresh = new Refresh({
      clock: fake.clock,
      fingerprint: async () => 'a',
      read: async (reason) => {
        reads.push(reason);
        throw new Error('disk gone');
      },
    });
    refresh.start();
    await settle();
    refresh.now('button');
    await settle();
    expect(reads).toEqual(['open', 'button']);
  });

  it('stop (the pane closed) cancels the poll and the debounce, and later requests do nothing; start again resumes', async () => {
    const s = setUp();
    s.refresh.start();
    await settle();
    s.refresh.request('event');
    s.refresh.stop();
    expect(s.fake.active()).toEqual([]);
    s.refresh.request('event');
    s.refresh.now('button');
    await s.fake.advance(POLL_MS * 3);
    expect(s.reads).toEqual(['open']);
    s.refresh.start();
    await settle();
    expect(s.reads).toEqual(['open', 'open']);
    expect(s.fake.active().filter((t) => t.kind === 'every')).toHaveLength(1);
  });

  it('a fingerprint that fails reads on the poll, and the failure does not stop the open read', async () => {
    const fake = fakeClock();
    const reads: string[] = [];
    const refresh = new Refresh({
      clock: fake.clock,
      fingerprint: async () => {
        throw new Error('list refused');
      },
      read: async (reason) => {
        reads.push(reason);
      },
    });
    refresh.start();
    await settle();
    await fake.advance(POLL_MS);
    expect(reads).toEqual(['open', 'poll']);
  });

  describe('callbacks that fire late', () => {
    /** A clock that hands the callbacks to the test, so one can fire after the schedule stopped or moved on. */
    function manual(options: { fingerprint?: () => Promise<string> } = {}) {
      let poll: (() => void) | undefined;
      let after: (() => void) | undefined;
      const reads: string[] = [];
      let prints = 0;
      const refresh = new Refresh({
        clock: {
          every: (_ms, fn) => {
            poll = fn;
            return { cancel: () => undefined };
          },
          after: (_ms, fn) => {
            after = fn;
            return { cancel: () => undefined };
          },
        },
        fingerprint:
          options.fingerprint ??
          (async () => {
            prints++;
            return `p${prints}`;
          }),
        read: async (reason) => {
          reads.push(reason);
        },
      });
      return { refresh, reads, poll: () => poll?.(), after: () => after?.() };
    }

    it('a poll after stop reads nothing', async () => {
      const m = manual();
      m.refresh.start();
      await settle();
      m.refresh.stop();
      m.poll();
      await settle();
      expect(m.reads).toEqual(['open']);
    });

    it('a debounce that fires after stop reads nothing', async () => {
      const m = manual();
      m.refresh.start();
      await settle();
      m.refresh.request('event');
      m.refresh.stop();
      m.after();
      await settle();
      expect(m.reads).toEqual(['open']);
    });

    it('a poll whose fingerprint arrives after stop is dropped', async () => {
      let answer: ((print: string) => void) | undefined;
      let calls = 0;
      const m = manual({
        fingerprint: () => {
          calls++;
          if (calls === 1) return Promise.resolve('a');
          return new Promise<string>((resolve) => {
            answer = resolve;
          });
        },
      });
      m.refresh.start();
      await settle();
      m.poll();
      await settle();
      m.refresh.stop();
      answer?.('b');
      await settle();
      expect(m.reads).toEqual(['open']);
    });

    it('a poll whose fingerprint arrives during another read gives way to it', async () => {
      let answer: ((print: string) => void) | undefined;
      let calls = 0;
      const m = manual({
        fingerprint: () => {
          calls++;
          if (calls !== 2) return Promise.resolve('a');
          return new Promise<string>((resolve) => {
            answer = resolve;
          });
        },
      });
      m.refresh.start();
      await settle();
      m.poll();
      await settle();
      m.refresh.now('button');
      answer?.('b');
      await settle();
      expect(m.reads).toEqual(['open', 'button']);
    });

    it('a poll while a read is in progress asks nothing', async () => {
      let calls = 0;
      let finish: (() => void) | undefined;
      let poll: (() => void) | undefined;
      const refresh = new Refresh({
        clock: {
          every: (_ms, fn) => {
            poll = fn;
            return { cancel: () => undefined };
          },
          after: () => ({ cancel: () => undefined }),
        },
        fingerprint: async () => {
          calls++;
          return 'a';
        },
        read: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      });
      refresh.start();
      await settle();
      const before = calls;
      poll?.();
      await settle();
      expect(calls).toBe(before);
      finish?.();
      await settle();
    });

    it('a read that ends after stop leaves the next start clean', async () => {
      let finish: (() => void) | undefined;
      const reads: string[] = [];
      const refresh = new Refresh({
        clock: { every: () => ({ cancel: () => undefined }), after: () => ({ cancel: () => undefined }) },
        fingerprint: async () => 'a',
        read: (reason) => {
          reads.push(reason);
          return new Promise<void>((resolve) => {
            finish = resolve;
          });
        },
      });
      refresh.start();
      await settle();
      refresh.now('button');
      refresh.stop();
      finish?.();
      await settle();
      refresh.start();
      await settle();
      expect(reads).toEqual(['open', 'open']);
    });
  });

  it('stop while stopped does nothing', async () => {
    const s = setUp();
    s.refresh.stop();
    s.refresh.start();
    await settle();
    s.refresh.stop();
    s.refresh.stop();
    expect(s.refresh.isStarted).toBe(false);
    expect(s.fake.active()).toEqual([]);
  });

  it('start while started does nothing more', async () => {
    const s = setUp();
    s.refresh.start();
    s.refresh.start();
    await settle();
    expect(s.reads).toEqual(['open']);
    expect(s.fake.active().filter((t) => t.kind === 'every')).toHaveLength(1);
  });
});
