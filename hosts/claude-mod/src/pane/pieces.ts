// The three pieces the pane is made of: the card, the section row and the task line. Each takes the elements and data
// already worked out (texts, glyph, count, handler), never the panel state, so any tab can draw with them.
//
// A row is flat: a keyed Box that lights on hover, a growing part holding a plain Button, and a right column that never
// shrinks for counts, age and state. The column's text never rides inside the Button's label, so the same structure
// keeps the rows aligned if a surface draws the Button as a pill again.
import type { Color, Elements, RenderElement } from '../mod-api';
import { CLOSED_MARK, OPEN_MARK } from './glyphs';

/** The card's background: a raw translucent gray, so it follows both the light and the dark theme. */
export const CARD_BACKGROUND = '#8881';

/** A row's background under the pointer: the same gray, stronger than the card's. */
export const LIT_BACKGROUND = '#8883';

/** What the key of a section or task line starts with: the line's Box, apart from the Button's own key. */
export const LINE_KEY_PREFIX = 'line:';

/** Indentation of a subtask line, per level, at most two levels. */
const INDENT = 2;

export interface CardData {
  key: string;
  /** The theme's color for the border, for a card that warns (`error`). */
  borderColor?: Color;
  children: readonly RenderElement[];
}

export interface SectionRowData {
  /** The Button's key, the address of its press. */
  key: string;
  open: boolean;
  title: string;
  /** What goes at the right edge, as text (`2/5`). */
  count?: string;
  /** The title dim, for a section that is not under way (only drafts, the completed phases). */
  dim?: boolean;
  /** A figure before the Button, outside it (the phase's ring): the press stays on the mark and the title. */
  lead?: RenderElement;
  autoFocus?: boolean;
  onPress: () => void;
}

export interface TaskLineData {
  /** The Button's key, the address of its press. */
  key: string;
  /** The state's glyph; empty where the section already says the state (the by-state view). */
  glyph: string;
  /** A theme key; without one the glyph is dim. */
  glyphColor?: Color;
  /** The task's ID in mono; absent for a line with none (an idea), which then draws no ID and no space after it. */
  id?: string;
  title: string;
  /** The state, age or what the task waits on, as text at the right edge. */
  right?: string;
  /** A theme key for the text at the right edge, for a word that marks (a card's type); without one it is dim. */
  rightColor?: Color;
  /** The open or closed mark before the glyph, for a line that opens what is under it. */
  mark?: string;
  /** An action shown only under the pointer: decoration, since pressing the line does the same. */
  reveal?: string;
  /** The subtask level: 0 for a task, 1 or 2 for a subtask. */
  depth?: number;
  autoFocus?: boolean;
  onPress: () => void;
}

export interface AnswerRowData {
  /** The row's key; the Select, the Input and the Button keep their own. */
  key: string;
  /** Absent when there is nothing to choose from: the reason and the Button alone. */
  select?: {
    key: string;
    label?: string;
    options: readonly { value: string; label?: string }[];
    value?: string;
    onSelect: (value: string) => void;
  };
  input: {
    key: string;
    label?: string;
    placeholder?: string;
    value?: string;
    onInput?: (value: string) => void;
    onSubmit: (value: string) => void;
  };
  button: { key: string; label: string; autoFocus?: boolean; onPress: () => void };
}

/** The reason field never gets narrower than this many cells: what does not fit goes to the next line. */
const REASON_MIN_WIDTH = 40;

/**
 * The answer line of a decision card: the Select, the reason field and the primary Button, one row that wraps. Where it is
 * wide they sit on one line with the Button at the right edge; where it is not, the reason field drops to the line below
 * with the Button, and no width is ever asked for.
 */
export function answerRow(el: Elements, d: AnswerRowData): RenderElement {
  const { Box, Select, Input, Button } = el;
  return Box({
    key: d.key,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 1,
    children: [
      ...(d.select === undefined ? [] : [Select({ ...d.select })]),
      Box({
        flexGrow: 1,
        flexShrink: 1,
        minWidth: REASON_MIN_WIDTH,
        children: [Input({ ...d.input })],
      }),
      Box({
        flexShrink: 0,
        justifyContent: 'flex-end',
        children: [
          Button({
            key: d.button.key,
            label: d.button.label,
            variant: 'primary',
            ...(d.button.autoFocus === true ? { autoFocus: true as const } : {}),
            onPress: d.button.onPress,
          }),
        ],
      }),
    ],
  });
}

/** A Box with a round border, the card's background and a horizontal padding, around what it is given. */
export function card(el: Elements, d: CardData): RenderElement {
  return el.Box({
    key: d.key,
    flexDirection: 'column',
    borderStyle: 'round',
    ...(d.borderColor === undefined ? {} : { borderColor: d.borderColor }),
    backgroundColor: CARD_BACKGROUND,
    paddingX: 'sm',
    children: [...d.children],
  });
}

/** The right column: a Box that never shrinks, so the figure does not break, with tabular digits; dim unless given a color. */
export function rightColumn(el: Elements, text: string, color?: Color): RenderElement {
  const tone = color === undefined ? { dimColor: true } : { color };
  return el.Box({ flexShrink: 0, children: [el.Text({ ...tone, size: 'caption', tabular: true, children: text })] });
}

/** The flat row both lines share: keyed, so it lights on hover, with the growing part first. */
function row(el: Elements, key: string, depth: number, children: readonly RenderElement[]): RenderElement {
  return el.Box({
    key: `${LINE_KEY_PREFIX}${key}`,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    width: '100%',
    ...(depth > 0 ? { paddingLeft: depth * INDENT } : {}),
    hover: { backgroundColor: LIT_BACKGROUND },
    children: [...children],
  });
}

const grow = (el: Elements, button: RenderElement): RenderElement =>
  el.Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [button] });

/** The head of a collapsible section: a leading figure if any, the mark and the title in a plain Button, the count at the right. */
export function sectionRow(el: Elements, d: SectionRowData): RenderElement {
  const button = el.Button({
    key: d.key,
    plain: true,
    label: `${d.open ? OPEN_MARK : CLOSED_MARK} ${d.title}`,
    ...(d.dim === true ? { dimColor: true } : {}),
    ...(d.autoFocus === true ? { autoFocus: true as const } : {}),
    onPress: d.onPress,
  });
  const lead = d.lead === undefined ? [] : [d.lead];
  return row(el, d.key, 0, [...lead, grow(el, button), ...(d.count === undefined ? [] : [rightColumn(el, d.count)])]);
}

/** A task's line: glyph, ID in mono and a title cut on one line in a plain Button; the state at the right. */
export function taskLine(el: Elements, d: TaskLineData): RenderElement {
  const { Box, Button, Text } = el;
  const glyph = d.glyphColor === undefined ? Text({ dimColor: true, children: d.glyph }) : Text({ color: d.glyphColor, children: d.glyph });
  const button = Button({
    key: d.key,
    plain: true,
    ...(d.autoFocus === true ? { autoFocus: true as const } : {}),
    onPress: d.onPress,
    children: [
      ...(d.mark === undefined ? [] : [Text({ dimColor: true, children: d.mark }), ' ']),
      ...(d.glyph === '' ? [] : [glyph, ' ']),
      ...(d.id === undefined ? [] : [Text({ mono: true, dimColor: true, children: d.id }), ' ']),
      Text({ wrap: 'truncate-end', children: d.title }),
    ],
  });
  // No key: a keyed Box is a hover scope of its own, where the pointer never is, and the engine refuses the tree.
  const reveal =
    d.reveal === undefined
      ? []
      : [
          Box({
            display: 'none',
            flexShrink: 0,
            hover: { display: 'flex' },
            children: [Text({ color: 'claude', size: 'caption', children: d.reveal })],
          }),
        ];
  const right = d.right === undefined ? [] : [rightColumn(el, d.right, d.rightColor)];
  return row(el, d.key, Math.min(d.depth ?? 0, 2), [grow(el, button), ...reveal, ...right]);
}
