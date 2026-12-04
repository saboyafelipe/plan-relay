import { IDEA_STATES, STATE_ORDER } from '@plan-relay/panel/model';
import { IDEA_GLYPHS, TASK_GLYPHS } from './glyphs';
import { layoutOf, WIDE_FROM } from './width';

describe('glyphs', () => {
  it('one glyph per task group, all distinct and not blank', () => {
    const glyphs = STATE_ORDER.map((g) => TASK_GLYPHS[g]);
    expect(Object.keys(TASK_GLYPHS).sort()).toEqual([...STATE_ORDER].sort());
    expect(new Set(glyphs).size).toBe(glyphs.length);
    expect(glyphs.every((g) => g.trim() !== '')).toBe(true);
  });

  it('one glyph per idea state, all distinct and not blank', () => {
    const glyphs = IDEA_STATES.map((s) => IDEA_GLYPHS[s]);
    expect(Object.keys(IDEA_GLYPHS).sort()).toEqual([...IDEA_STATES].sort());
    expect(new Set(glyphs).size).toBe(glyphs.length);
    expect(glyphs.every((g) => g.trim() !== '')).toBe(true);
  });
});

describe('layoutOf', () => {
  it('the Desktop pane (73 columns) is narrow, the terminal pane (112) is wide, no viewport is narrow', () => {
    expect(layoutOf({ columns: 73, rows: 40 })).toBe('narrow');
    expect(layoutOf({ columns: 112, rows: 40 })).toBe('wide');
    expect(layoutOf({ columns: WIDE_FROM, rows: 1 })).toBe('wide');
    expect(layoutOf(undefined)).toBe('narrow');
  });
});
