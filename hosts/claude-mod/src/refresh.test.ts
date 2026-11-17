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

  it('start while started does nothing more', async () => {
    const s = setUp();
    s.refresh.start();
    s.refresh.start();
    await settle();
    expect(s.reads).toEqual(['open']);
    expect(s.fake.active().filter((t) => t.kind === 'every')).toHaveLength(1);
  });
});
