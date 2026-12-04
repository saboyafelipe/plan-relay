import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STALL_TIMEOUT_MS, toolResultData, watchForStall } from './tool-result.ts';

describe('toolResultData', () => {
  it('prefers structuredContent', () => {
    const data = { kind: 'plan-graph', plan: '/ws/p' };
    expect(toolResultData({ structuredContent: data, content: [{ type: 'text', text: '{"kind":"other"}' }] })).toBe(data);
  });

  it('falls back to the JSON in the text content, as a recreated screen receives it', () => {
    const result = { content: [{ type: 'text', text: '{"kind":"run-summary","plan":"/ws/p"}' }] };
    expect(toolResultData(result)).toEqual({ kind: 'run-summary', plan: '/ws/p' });
  });

  it('skips text that is not a JSON object', () => {
    expect(toolResultData({ content: [{ type: 'text', text: 'Plan graph for demo: 1/4 done.' }] })).toBeUndefined();
    expect(toolResultData({ content: [{ type: 'text', text: '[1, 2]' }] })).toBeUndefined();
    expect(toolResultData({ content: [{ type: 'text', text: 'null' }] })).toBeUndefined();
    expect(toolResultData({ content: [{ type: 'image' }, { type: 'text', text: '{"ok":true}' }] })).toEqual({ ok: true });
    expect(toolResultData({})).toBeUndefined();
  });
});

describe('watchForStall', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports a stall when no result settles it in time', () => {
    const onStall = vi.fn();
    watchForStall(onStall);
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it('stays quiet once a result settles it', () => {
    const onStall = vi.fn();
    const watch = watchForStall(onStall, 1_000);
    vi.advanceTimersByTime(500);
    watch.settle();
    vi.advanceTimersByTime(5_000);
    expect(onStall).not.toHaveBeenCalled();
  });
});
