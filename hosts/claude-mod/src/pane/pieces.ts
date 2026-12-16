// The three pieces the pane is made of: the card, the section row and the task line. Each takes the elements and data
// already worked out (texts, glyph, count, handler), never the panel state, so any tab can draw with them.
//
// A row is flat: a keyed Box that lights on hover, a growing part holding a plain Button, and a right column that never
// shrinks for counts, age and state. The column's text never rides inside the Button's label, so the same structure
// keeps the rows aligned if a surface draws the Button as a pill again.
//
// A graphical surface (one with Svg) gets the mockup's finish on the same tree: the card breathes, a task line puts its
// glyph and ID in columns of their own and a section row draws its ring between the mark and the title. There the
// Button holds a Box, which makes it a card Button whose `label` names it. The terminal keeps the plain lines: a Box in a
// Button would change how it draws them, and a vertical padding would be a blank line.
import type { Color, Elements, RenderElement } from '../mod-api';
import { CLOSED_MARK, OPEN_MARK } from './glyphs';
import { hasSvg } from './progress';

/** The card's background: a raw translucent gray, so it follows both the light and the dark theme. */
export const CARD_BACKGROUND = '#8881';

/** A row's background under the pointer: the same gray, stronger than the card's. */
export const LIT_BACKGROUND = '#8883';

/** What the key of a section or task line starts with: the line's Box, apart from the Button's own key. */
export const LINE_KEY_PREFIX = 'line:';

/** Indentation of a subtask line, per level, at most two levels. */
const INDENT = 2;

/** The least width of the ID column, in cells, on a graphical surface: the ID of a task of a phase fills it. */
export const ID_COLUMN = 5;

/** The glyph's cell, in cells, on a graphical surface: the widest glyph (`◆`) fits, the narrow ones are centered in it. */
const GLYPH_CELL = 2;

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
  /** The least width of the ID column on a graphical surface, the longest ID of the list; `ID_COLUMN` when absent. */
  idWidth?: number;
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
  /**
   * The owner's own decision, when «Other» is chosen or nothing was prepared: on a graphical surface, a line of its own
   * between the Select and the reason. Only a graphical surface draws it here; the terminal's caller puts it above the row.
   */
  custom?: AnswerRowData['input'];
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
 * A field's props as the surface draws them: the terminal draws the `label` before the field, which names it; a graphical
 * surface draws it as text beside the field, where it splits the line and narrows the field, so it goes and the
 * `placeholder` says what the field asks.
 */
export function fieldProps<P extends { label?: string }>(el: Elements, props: P): P {
  if (!hasSvg(el)) return props;
  const { label: _label, ...rest } = props;
  return rest as P;
}

/** What a reason field asks, in the two ways a surface draws it. */
export interface ReasonFieldData {
  key: string;
  /** The question as the terminal's label of the field. */
  label: string;
  /** The question on a graphical surface, a line of its own above the field, keyed `questionKey`. */
  question: string;
  questionKey: string;
  /** What the empty field says on a graphical surface, short enough for its fixed width. */
  placeholder: string;
  value?: string;
  autoFocus?: true;
  onInput?: (value: string) => void;
  onSubmit: (value: string) => void;
}

/**
 * A reason asked in a confirmation. The terminal keeps the question as the field's label; a graphical surface puts it on a
 * line of its own above the field, which then takes its whole width with a short placeholder.
 */
export function reasonField(el: Elements, d: ReasonFieldData): RenderElement[] {
  const { key, label, question, questionKey, placeholder, ...rest } = d;
  if (!hasSvg(el)) return [el.Input({ key, label, ...rest })];
  return [el.Text({ key: questionKey, wrap: 'wrap', children: question }), el.Input({ key, placeholder, ...rest })];
}

/**
 * The answer line of a decision card. On a graphical surface, the Select, the owner's own decision when there is one, the
 * reason field and «Answer…» each on a line, the Button at the right edge. In the terminal, the Select, the reason field and the primary Button, one row that wraps. Where it is
 * wide they sit on one line with the Button at the right edge; where it is not, the reason field drops to the line below
 * with the Button, and no width is ever asked for. A graphical surface draws no label (`fieldProps`).
 */
export function answerRow(el: Elements, d: AnswerRowData): RenderElement {
  const { Box, Select, Input, Button } = el;
  if (hasSvg(el)) {
    // The options are seldom short: the fields each take a line and «Answer…» sits under them, at the right edge.
    return Box({
      key: d.key,
      flexDirection: 'column',
      rowGap: 'xs',
      children: [
        ...(d.select === undefined ? [] : [Select(fieldProps(el, { ...d.select }))]),
        ...(d.custom === undefined ? [] : [Input(fieldProps(el, { ...d.custom }))]),
        Input(fieldProps(el, { ...d.input })),
        Box({
          flexDirection: 'row',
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
  return Box({
    key: d.key,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 1,
    children: [
      ...(d.select === undefined ? [] : [Select(fieldProps(el, { ...d.select }))]),
      Box({
        flexGrow: 1,
        flexShrink: 1,
        minWidth: REASON_MIN_WIDTH,
        children: [Input(fieldProps(el, { ...d.input }))],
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

/**
 * A Box with a round border, the card's background and a padding, around what it is given. A graphical surface pads every
 * side and spaces the rows, as the mockup; the terminal pads the sides alone.
 */
export function card(el: Elements, d: CardData): RenderElement {
  return el.Box({
    key: d.key,
    flexDirection: 'column',
    borderStyle: 'round',
    ...(d.borderColor === undefined ? {} : { borderColor: d.borderColor }),
    backgroundColor: CARD_BACKGROUND,
    ...(hasSvg(el) ? { padding: 'sm' as const, rowGap: 'xs' as const } : { paddingX: 'sm' as const }),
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

/**
 * The head of a collapsible section: the mark and the title in a plain Button, the count at the right. A leading figure
 * (the phase's ring) goes between the mark and the title inside the Button where it is an Svg, as the mockup; on the
 * terminal, where it is the glyph, before the Button and outside it.
 */
export function sectionRow(el: Elements, d: SectionRowData): RenderElement {
  const mark = d.open ? OPEN_MARK : CLOSED_MARK;
  const shared = {
    key: d.key,
    plain: true as const,
    label: `${mark} ${d.title}`,
    ...(d.autoFocus === true ? { autoFocus: true as const } : {}),
    onPress: d.onPress,
  };
  const count = d.count === undefined ? [] : [rightColumn(el, d.count)];
  if (d.lead !== undefined && hasSvg(el)) {
    const { Box, Text } = el;
    const button = el.Button({
      ...shared,
      children: [
        Box({
          flexDirection: 'row',
          alignItems: 'center',
          columnGap: 1,
          minWidth: 0,
          children: [
            Text({ dimColor: true, children: mark }),
            d.lead,
            Text({ ...(d.dim === true ? { dimColor: true } : {}), wrap: 'truncate-end', children: d.title }),
          ],
        }),
      ],
    });
    return row(el, d.key, 0, [grow(el, button), ...count]);
  }
  const button = el.Button({ ...shared, ...(d.dim === true ? { dimColor: true } : {}) });
  const lead = d.lead === undefined ? [] : [d.lead];
  return row(el, d.key, 0, [...lead, grow(el, button), ...count]);
}

/** A task line's cells on a graphical surface: the mark, the glyph and the ID each in a column of its own, then the title. */
function lineCells(el: Elements, d: TaskLineData, glyph: RenderElement): RenderElement {
  const { Box, Text } = el;
  const cell = (child: RenderElement) =>
    Box({ width: GLYPH_CELL, flexShrink: 0, flexDirection: 'row', justifyContent: 'center', children: [child] });
  return Box({
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    minWidth: 0,
    children: [
      ...(d.mark === undefined ? [] : [cell(Text({ dimColor: true, children: d.mark }))]),
      ...(d.glyph === '' ? [] : [cell(glyph)]),
      ...(d.id === undefined
        ? []
        : [Box({ minWidth: d.idWidth ?? ID_COLUMN, flexShrink: 0, children: [Text({ mono: true, dimColor: true, children: d.id })] })]),
      Text({ wrap: 'truncate-end', children: d.title }),
    ],
  });
}

/**
 * A task's line: glyph, ID in mono and a title cut on one line in a plain Button; the state at the right. On a graphical
 * surface the glyph and the ID sit in columns, so the IDs and titles of a list line up whatever the glyph's width.
 */
export function taskLine(el: Elements, d: TaskLineData): RenderElement {
  const { Box, Button, Text } = el;
  const glyph = d.glyphColor === undefined ? Text({ dimColor: true, children: d.glyph }) : Text({ color: d.glyphColor, children: d.glyph });
  const shared = { key: d.key, plain: true as const, ...(d.autoFocus === true ? { autoFocus: true as const } : {}), onPress: d.onPress };
  const button = hasSvg(el)
    ? Button({
        ...shared,
        label: [d.mark, d.glyph, d.id, d.title].filter((part) => part !== undefined && part !== '').join(' '),
        children: [lineCells(el, d, glyph)],
      })
    : Button({
        ...shared,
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
