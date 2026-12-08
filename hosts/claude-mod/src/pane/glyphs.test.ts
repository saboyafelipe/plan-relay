import { IDEA_STATES, STATE_ORDER } from '@plan-relay/panel/model';
import { IDEA_GLYPHS, TASK_GLYPHS } from './glyphs';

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
