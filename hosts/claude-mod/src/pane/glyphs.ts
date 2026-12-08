// One text glyph per task group and per idea state, each distinct within its set: drawn beside the state's name, so a
// state never rests on its color alone.
import type { IdeaState, TaskGroup } from '@plan-relay/panel/model';
import type { ThemeKey } from '../mod-api';

export const TASK_GLYPHS: Readonly<Record<TaskGroup, string>> = {
  'in-progress': '◐',
  available: '○',
  owner: '◆',
  blocked: '⊘',
  draft: '◌',
  done: '●',
  cancelled: '✕',
  abandoned: '⌀',
  invalid: '!',
};

/** The theme color of each group's glyph, beside the glyph and never instead of it; none draws the glyph dim. */
export const TASK_COLORS: Readonly<Record<TaskGroup, ThemeKey | undefined>> = {
  'in-progress': 'suggestion',
  available: undefined,
  owner: 'warning',
  blocked: undefined,
  draft: undefined,
  done: 'success',
  cancelled: undefined,
  abandoned: undefined,
  invalid: 'error',
};

export const IDEA_GLYPHS: Readonly<Record<IdeaState, string>> = {
  open: '○',
  refining: '◐',
  ready: '◉',
  mapped: '●',
  invalid: '!',
};

/** The mark of a chosen tab or filter, beside its name: a choice never rests on the color alone. */
export const ACTIVE_MARK = '▸';

/** The mark of an open section and of a closed one, beside its name. */
export const OPEN_MARK = '▾';
export const CLOSED_MARK = '▸';

/** The glyph a reading error carries. */
export const ERROR_GLYPH = '⚠';
