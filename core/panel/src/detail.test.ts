import { stringsFor } from '@plan-relay/i18n';
import type { TimelineEvent } from '@plan-relay/reader';
import { formatTokens, taskTimeline, timelineLine } from './detail';

const ev = (time: string, kind: TimelineEvent['kind'], tasks: string[], ref: string | null = null): TimelineEvent => ({
  time,
  kind,
  tasks,
  session: null,
  ref,
});

describe('formatTokens', () => {
  it('uses the thousands separator of the language', () => {
    expect(formatTokens(12345, stringsFor('en'))).toBe('12,345');
    expect(formatTokens(12345, stringsFor('pt-BR'))).toBe('12.345');
    expect(formatTokens(0, stringsFor('en'))).toBe('0');
  });
});

describe('taskTimeline', () => {
  it('keeps the events that cite the task, in order', () => {
    const all = [
      ev('2026-01-01T10:00Z', 'claim', ['A-1']),
      ev('2026-01-01T11:00Z', 'claim', ['B-1']),
      ev('2026-01-01T12:00Z', 'close', ['B-1', 'A-1']),
    ];
    expect(taskTimeline(all, 'A-1').map((e) => e.time)).toEqual(['2026-01-01T10:00Z', '2026-01-01T12:00Z']);
  });

  it('gives nothing without events', () => {
    expect(taskTimeline(undefined, 'A-1')).toEqual([]);
  });
});

describe('timelineLine', () => {
  it('labels the kind in the language and leaves the ref empty when null', () => {
    expect(timelineLine(ev('2026-01-01T10:00Z', 'claim', ['A-1']), stringsFor('en'))).toEqual({
      time: '2026-01-01T10:00Z',
      kind: 'claimed',
      ref: '',
    });
    expect(timelineLine(ev('2026-01-01T10:00Z', 'handoff', ['A-1'], 'notes/h.md'), stringsFor('en')).ref).toBe('notes/h.md');
  });
});
