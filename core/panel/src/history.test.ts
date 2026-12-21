import { historyView, phaseBand, summaryScreenView } from './history';
import type { HistoryInput } from './input';
import type { PlanView } from './view';

function entry(folder: string, over: Partial<NonNullable<HistoryInput['summary']>> | null = {}): HistoryInput {
  return {
    folder,
    name: folder,
    summary:
      over === null
        ? null
        : {
            plan: folder,
            started: '2026-01-01T00:00Z',
            finished: '2026-01-01T10:00Z',
            archived: '2026-01-02T00:00Z',
            phases: [],
            tasksDone: 3,
            tasksCancelled: 0,
            tasksAbandoned: 0,
            subtasks: 0,
            escalations: 0,
            runs: 1,
            tokens: 100,
            pr: null,
            ...over,
          },
    narrative: `about ${folder}`,
  };
}

const planView = (name: string, state: PlanView['state']): PlanView => ({
  id: name,
  name,
  pct: 100,
  done: 1,
  total: 1,
  phases: [],
  tasks: [],
  parallel: [],
  ...(state ? { state } : {}),
});

describe('historyView', () => {
  it('lists the done plans by name, leaving the active and archived ones out', () => {
    const v = historyView([planView('b', 'done'), planView('a', 'done'), planView('c', 'active'), planView('d', 'archived')], []);
    expect(v.toArchive.map((p) => p.name)).toEqual(['a', 'b']);
  });

  it('orders the archived by Archived: descending, the ones without it last by name', () => {
    const v = historyView(
      [],
      [
        entry('old', { archived: '2026-01-01T00:00Z' }),
        entry('z', { archived: null }),
        entry('new', { archived: '2026-03-01T00:00Z' }),
        entry('a', null),
      ],
    );
    expect(v.archived.map((c) => c.id)).toEqual(['new', 'old', 'a', 'z']);
  });

  it('computes the duration, and null without both ends', () => {
    const v = historyView([], [entry('x'), entry('y', { finished: null })]);
    expect(v.archived.find((c) => c.id === 'x')?.duration).toBe(600);
    expect(v.archived.find((c) => c.id === 'y')?.duration).toBeNull();
  });
});

describe('summaryScreenView', () => {
  it('finds the plan by folder with its narrative, undefined when absent', () => {
    expect(summaryScreenView([entry('x')], 'x')?.narrative).toBe('about x');
    expect(summaryScreenView([entry('x')], 'nope')).toBeUndefined();
  });
});

describe('phaseBand', () => {
  const base = { started: '2026-01-01T00:00Z', finished: '2026-01-01T10:00Z' };
  it('positions each phase in percent of the duration', () => {
    const bars = phaseBand({
      ...base,
      phases: [
        { phase: 0, started: '2026-01-01T00:00Z', finished: '2026-01-01T04:00Z' },
        { phase: 1, started: '2026-01-01T04:00Z', finished: '2026-01-01T10:00Z' },
      ],
    });
    expect(bars.map((b) => [b.left, b.width])).toEqual([
      [0, 40],
      [40, 60],
    ]);
  });
  it('is empty without phases or without a duration', () => {
    expect(phaseBand({ ...base, phases: [] })).toEqual([]);
    expect(
      phaseBand({ started: null, finished: null, phases: [{ phase: 0, started: '2026-01-01T00:00Z', finished: '2026-01-01T01:00Z' }] }),
    ).toEqual([]);
    expect(
      phaseBand({ started: base.started, finished: base.started, phases: [{ phase: 0, started: base.started, finished: base.started }] }),
    ).toEqual([]);
  });
  it('gives a zero-duration phase width 0 and clamps one that overruns the plan', () => {
    const bars = phaseBand({
      ...base,
      phases: [
        { phase: 0, started: '2026-01-01T05:00Z', finished: '2026-01-01T05:00Z' },
        { phase: 1, started: '2026-01-01T08:00Z', finished: '2026-01-01T12:00Z' },
      ],
    });
    expect(bars.map((b) => [b.left, b.width])).toEqual([
      [50, 0],
      [80, 20],
    ]);
  });
});
