import { STATE_ORDER } from '@plan-relay/panel/model';
import { actionProblems, colorless, THEME_KEYS } from '../testing/a11y';
import { piecesScreen } from '../testing/pieces-screen';
import { byKey, byType, fakeElements, nodeOf, press, textOf, walk, type UiNode } from '../testing/ui';
import { CLOSED_MARK, OPEN_MARK, TASK_COLORS, TASK_GLYPHS } from './glyphs';
import { answerRow, card, CARD_BACKGROUND, LIT_BACKGROUND, sectionRow, taskLine } from './pieces';

const el = fakeElements();

const child = (node: UiNode, i: number): UiNode => {
  const c = node.children[i];
  if (c === undefined || typeof c === 'string') throw new Error(`no element child ${i} in ${node.type}`);
  return c;
};

/** The right column: a Box that never shrinks, with one tabular caption Text. */
function expectRightColumn(box: UiNode, text: string): void {
  expect(box.type).toBe('Box');
  expect(box.props.flexShrink).toBe(0);
  const [figure] = byType(box, 'Text');
  expect(figure?.props).toMatchObject({ tabular: true, size: 'caption' });
  expect(textOf(box)).toBe(text);
}

describe('the backgrounds', () => {
  it('are raw translucent grays: the weaker on the card, the stronger on the lit line', () => {
    expect(CARD_BACKGROUND).toBe('#8881');
    expect(LIT_BACKGROUND).toBe('#8883');
  });
});

describe('card', () => {
  it('is a column Box with a round border, the card background and a padding in steps, around what it is given', () => {
    const inside = el.Text({ children: 'inside' });
    const tree = nodeOf(card(el, { key: 'card:a', children: [inside] }));
    expect(tree.type).toBe('Box');
    expect(tree.props).toMatchObject({ key: 'card:a', flexDirection: 'column', borderStyle: 'round', backgroundColor: CARD_BACKGROUND });
    expect(typeof tree.props.paddingX).toBe('string');
    expect(tree.props.borderColor).toBeUndefined();
    expect(tree.children).toEqual([inside]);
  });

  it('takes a border color of the theme, and may be empty', () => {
    const tree = nodeOf(card(el, { key: 'card:b', borderColor: 'error', children: [] }));
    expect(tree.props.borderColor).toBe('error');
    expect(tree.children).toEqual([]);
  });
});

describe('sectionRow', () => {
  it('is a lit-on-hover row: the mark and the title in a plain Button, the count apart at the right', () => {
    const presses: string[] = [];
    const tree = nodeOf(sectionRow(el, { key: 'phase:a', open: true, title: 'Phase 1', count: '2/5', onPress: () => presses.push('a') }));
    expect(tree.props).toMatchObject({ key: 'line:phase:a', flexDirection: 'row', hover: { backgroundColor: LIT_BACKGROUND } });
    const [button] = byType(tree, 'Button');
    expect(button?.props).toMatchObject({ key: 'phase:a', plain: true, label: `${OPEN_MARK} Phase 1` });
    expect(textOf(button as UiNode)).not.toContain('2/5');
    expectRightColumn(child(tree, 1), '2/5');
    press(tree, 'phase:a');
    expect(presses).toEqual(['a']);
  });

  it('shows the closed mark when closed, and no right column without a count', () => {
    const tree = nodeOf(sectionRow(el, { key: 'phase:b', open: false, title: 'Phase 2', onPress: () => undefined }));
    expect(byKey(tree, 'phase:b')?.props.label).toBe(`${CLOSED_MARK} Phase 2`);
    expect(tree.children).toHaveLength(1);
  });

  it('puts a leading figure (the phase ring) before the Button, outside it, so the press stays on the title', () => {
    const ring = el.Text({ children: '◐' });
    const tree = nodeOf(
      sectionRow(el, { key: 'phase:d', open: true, title: 'Phase 4', lead: ring, count: '1/2', onPress: () => undefined }),
    );
    expect(child(tree, 0)).toEqual(nodeOf(ring));
    expect(byKey(child(tree, 1), 'phase:d')?.props.label).toBe(`${OPEN_MARK} Phase 4`);
    expectRightColumn(child(tree, 2), '1/2');
  });

  it('dims the title of a section that is not under way, and only then', () => {
    const dim = nodeOf(sectionRow(el, { key: 'phase:e', open: false, title: 'Drafts', dim: true, onPress: () => undefined }));
    expect(byKey(dim, 'phase:e')?.props.dimColor).toBe(true);
    const plain = nodeOf(sectionRow(el, { key: 'phase:f', open: false, title: 'Work', onPress: () => undefined }));
    expect(byKey(plain, 'phase:f')?.props.dimColor).toBeUndefined();
  });
});

describe('taskLine without a glyph', () => {
  it('an empty glyph draws nothing before the ID: the section already says the state', () => {
    const tree = nodeOf(taskLine(el, { key: 'task:a:F1-04', glyph: '', id: 'F1-04', title: 'Flat', onPress: () => undefined }));
    expect(textOf(byKey(tree, 'task:a:F1-04') as UiNode)).toBe('F1-04 Flat');
  });
});

describe('taskLine without an ID', () => {
  it('draws no ID in mono and no space after it: the glyph and the title only', () => {
    const tree = nodeOf(taskLine(el, { key: 'idea:a', glyph: '○', title: 'An idea', onPress: () => undefined }));
    const button = byKey(tree, 'idea:a') as UiNode;
    expect(textOf(button)).toBe('○ An idea');
    expect(walk(button).filter(({ node }) => node.props.mono === true)).toHaveLength(0);
  });
});

describe('taskLine', () => {
  const line = (extra: Partial<Parameters<typeof taskLine>[1]> = {}) =>
    nodeOf(
      taskLine(el, {
        key: 'task:a:F1-02',
        glyph: TASK_GLYPHS['in-progress'],
        glyphColor: 'suggestion',
        id: 'F1-02',
        title: 'A title long enough to be cut',
        right: 'in progress',
        onPress: () => undefined,
        ...extra,
      }),
    );

  it('is a keyed row lit on hover: a growing part with the plain Button, the state at the right', () => {
    const tree = line();
    expect(tree.props).toMatchObject({ key: 'line:task:a:F1-02', flexDirection: 'row', hover: { backgroundColor: LIT_BACKGROUND } });
    const main = child(tree, 0);
    expect(main.props).toMatchObject({ flexGrow: 1, minWidth: 0 });
    const button = child(main, 0);
    expect(button.type).toBe('Button');
    expect(button.props).toMatchObject({ key: 'task:a:F1-02', plain: true });
    const [glyph, id, title] = byType(button, 'Text');
    expect(glyph?.props.color).toBe('suggestion');
    expect(textOf(glyph as UiNode)).toBe(TASK_GLYPHS['in-progress']);
    expect(id?.props.mono).toBe(true);
    expect(textOf(id as UiNode)).toBe('F1-02');
    expectRightColumn(child(tree, 1), 'in progress');
    // The column's text never rides in the Button: the same structure keeps the pills aligned.
    expect(textOf(button)).not.toContain('in progress');
    expect(title?.props.wrap).toBe('truncate-end');
  });

  it('cuts the title on one line, never wrapping it', () => {
    const [, , title] = byType(line(), 'Text');
    expect(textOf(title as UiNode)).toBe('A title long enough to be cut');
    expect(title?.props.wrap).toBe('truncate-end');
  });

  it('draws a glyph with no color dim, and indents a subtask by its depth', () => {
    const tree = nodeOf(
      taskLine(el, { key: 'task:a:F1-02.1', glyph: TASK_GLYPHS.blocked, id: 'F1-02.1', title: 'Sub', depth: 1, onPress: () => undefined }),
    );
    const [glyph] = byType(tree, 'Text');
    expect(glyph?.props.color).toBeUndefined();
    expect(glyph?.props.dimColor).toBe(true);
    expect(typeof tree.props.paddingLeft).toBe('number');
    expect(textOf(tree)).toContain('F1-02.1');
  });

  it('reveals its action on hover in a Box with no key and no Button, shown only by the hover', () => {
    const tree = line({ reveal: 'Open ›' });
    const hidden = walk(tree).filter(({ node }) => node.props.display === 'none');
    expect(hidden).toHaveLength(1);
    const reveal = (hidden[0] as { node: UiNode }).node;
    expect(reveal.type).toBe('Box');
    // With a key the Box would be a hover scope of its own, where the pointer never is, and the engine refuses the tree.
    expect(reveal.props.key).toBeUndefined();
    expect(reveal.props.hover).toEqual({ display: 'flex' });
    expect(byType(reveal, 'Button')).toEqual([]);
    expect(textOf(reveal)).toBe('Open ›');
    expect(actionProblems(tree)).toEqual([]);
  });

  it('has no hidden part without an action to reveal, and no right column without a text for it', () => {
    expect(walk(line()).some(({ node }) => node.props.display === 'none')).toBe(false);
    const bare = nodeOf(
      taskLine(el, { key: 'task:a:F1-03', glyph: TASK_GLYPHS.available, id: 'F1-03', title: 'Bare', onPress: () => undefined }),
    );
    expect(bare.children).toHaveLength(1);
    expect(bare.props.paddingLeft).toBeUndefined();
  });

  it('takes the focus when told, as the line a detail hands back', () => {
    expect(byKey(line({ autoFocus: true }), 'task:a:F1-02')?.props.autoFocus).toBe(true);
    expect(byKey(line(), 'task:a:F1-02')?.props.autoFocus).toBeUndefined();
    const head = nodeOf(sectionRow(el, { key: 'phase:c', open: true, title: 'P', autoFocus: true, onPress: () => undefined }));
    expect(byKey(head, 'phase:c')?.props.autoFocus).toBe(true);
  });

  it('keeps the glyph, the ID and the state word with every color removed', () => {
    const text = textOf(colorless(line()));
    for (const part of [TASK_GLYPHS['in-progress'], 'F1-02', 'in progress']) expect(text).toContain(part);
  });
});

describe('answerRow', () => {
  const pressed: string[] = [];
  const tree = nodeOf(
    answerRow(el, {
      key: 'answer-row',
      select: { key: 'sel', options: [{ value: 'a', label: 'A' }, { value: 'b' }], value: 'a', onSelect: () => undefined },
      input: { key: 'why', placeholder: 'Reason', value: '', onSubmit: () => undefined },
      button: { key: 'send', label: 'Answer…', onPress: () => pressed.push('send') },
    }),
  );

  it('is one row that wraps, with the Select, the reason field and the primary Button in that order', () => {
    expect(tree.props).toMatchObject({ key: 'answer-row', flexDirection: 'row', flexWrap: 'wrap' });
    expect(
      walk(tree)
        .map(({ node }) => node.props.key)
        .filter((k) => typeof k === 'string'),
    ).toEqual(['answer-row', 'sel', 'why', 'send']);
    expect(byKey(tree, 'send')?.props.variant).toBe('primary');
  });

  it('lets the reason field grow, never below a width of its own, and keeps the Button from shrinking at the right', () => {
    const field = walk(tree).find(({ node }) => node.children.some((c) => typeof c !== 'string' && c.props.key === 'why'))?.node;
    expect(field?.props).toMatchObject({ flexGrow: 1, flexShrink: 1 });
    expect(typeof field?.props.minWidth).toBe('number');
    const action = walk(tree).find(({ node }) => node.children.some((c) => typeof c !== 'string' && c.props.key === 'send'))?.node;
    expect(action?.props).toMatchObject({ flexShrink: 0, justifyContent: 'flex-end' });
  });

  it('asks for no width of the pane: the row never picks its structure from the viewport', () => {
    expect(tree.props.width).toBeUndefined();
    press(tree, 'send');
    expect(pressed).toEqual(['send']);
  });
});

describe('TASK_COLORS', () => {
  it('gives each task group a theme key or none', () => {
    expect(Object.keys(TASK_COLORS).sort()).toEqual([...STATE_ORDER].sort());
    for (const color of Object.values(TASK_COLORS)) if (color !== undefined) expect(THEME_KEYS).toContain(color);
  });
});

describe('the pieces screen', () => {
  const pressed: string[] = [];
  const tree = nodeOf(piecesScreen(el, (key) => pressed.push(key)));

  it('has a line for each task group, a long title, a subtask, a revealed action, open and closed sections and an empty card', () => {
    const text = textOf(tree);
    for (const g of STATE_ORDER) expect(text).toContain(TASK_GLYPHS[g]);
    expect(text).toContain(OPEN_MARK);
    expect(text).toContain(CLOSED_MARK);
    expect(text).toMatch(/F\d-\d\d\.\d/);
    expect(walk(tree).some(({ node }) => node.props.display === 'none')).toBe(true);
    const cards = walk(tree).filter(({ node }) => node.props.backgroundColor === CARD_BACKGROUND);
    expect(cards.some(({ node }) => node.children.length === 0 || byType(node, 'Button').length === 0)).toBe(true);
  });

  it('has its actions as Buttons with keys of their own, each press reported', () => {
    expect(actionProblems(tree)).toEqual([]);
    const [first] = byType(tree, 'Button');
    press(tree, String(first?.props.key));
    expect(pressed).toEqual([first?.props.key]);
  });
});
