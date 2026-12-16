import { describe, expect, it } from 'vitest';
import type { Files } from './files';
import { parseTimeline, readPlanTimelineFromFiles, timelineOfTask } from './timeline';

const S = '0b6f2c1e-6a1d-4c47-9a57-3f1d8e2b9c10';

function files(tree: Record<string, string>): Files {
  return {
    join: (...parts) => parts.join('/'),
    async list() {
      return undefined;
    },
    async read(file) {
      return tree[file];
    },
  };
}

describe('parseTimeline', () => {
  it('reads five fields, with - as empty, in file order', () => {
    const text = [
      `2026-12-16T21:10Z\tclaim\tF0-01\t${S}\t-`,
      `2026-12-16T21:12Z\trun-start\t-\t${S}\tnotes/run-2026-12-16.md`,
      `2026-12-17T01:05Z\thandoff\tF0-03,F0-04\t-\t-`,
      '',
    ].join('\n');
    expect(parseTimeline(text)).toEqual([
      { time: '2026-12-16T21:10Z', kind: 'claim', tasks: ['F0-01'], session: S, ref: null },
      { time: '2026-12-16T21:12Z', kind: 'run-start', tasks: [], session: S, ref: 'notes/run-2026-12-16.md' },
      { time: '2026-12-17T01:05Z', kind: 'handoff', tasks: ['F0-03', 'F0-04'], session: null, ref: null },
    ]);
  });

  it('skips lines with the wrong field count, a bad time or an unknown kind', () => {
    const text = [
      `2026-12-16T21:10Z\tclaim\tF0-01\t${S}`,
      `2026-12-16T21:10Z\tclaim\tF0-01\t${S}\t-\textra`,
      `2026-12-16 21:10\tclaim\tF0-01\t${S}\t-`,
      `2026-12-16T21:10:00Z\tclaim\tF0-01\t${S}\t-`,
      `2026-12-16T21:10Z\tfinish\tF0-01\t${S}\t-`,
      'not a line',
      `2026-12-16T21:11Z\trelease\tF0-02\t${S}\t-`,
    ].join('\n');
    const events = parseTimeline(text);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe('release');
  });

  it('takes a CR off the end of a line', () => {
    const events = parseTimeline(`2026-12-16T21:10Z\tclose\tF0-01\t${S}\t-\r\n`);
    expect(events).toHaveLength(1);
    expect(events[0]?.ref).toBeNull();
  });

  it('reads an empty text as an empty timeline', () => {
    expect(parseTimeline('')).toEqual([]);
  });
});

describe('readPlanTimelineFromFiles', () => {
  it('reads notes/timeline.tsv of the plan folder', async () => {
    const f = files({ 'p/notes/timeline.tsv': `2026-12-16T21:10Z\tclaim\tF0-01\t-\t-\n` });
    expect(await readPlanTimelineFromFiles(f, 'p')).toHaveLength(1);
  });

  it('treats a missing file as an empty timeline', async () => {
    expect(await readPlanTimelineFromFiles(files({}), 'p')).toEqual([]);
  });
});

describe('timelineOfTask', () => {
  it('keeps the events that cite the id, in order', () => {
    const events = parseTimeline(
      [
        `2026-12-16T21:10Z\tclaim\tF0-01\t-\t-`,
        `2026-12-16T21:11Z\tclaim\tF0-02\t-\t-`,
        `2026-12-16T21:12Z\thandoff\tF0-01,F0-02\t-\t-`,
        `2026-12-16T21:13Z\tclose\tF0-01\t-\t-`,
      ].join('\n'),
    );
    expect(timelineOfTask(events, 'F0-01').map((e) => e.kind)).toEqual(['claim', 'handoff', 'close']);
    expect(timelineOfTask(events, 'F0-0')).toEqual([]);
  });
});
