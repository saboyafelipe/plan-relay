import { stringsFor } from '@plan-relay/i18n';
import { ideasView, type IdeaInput, type PlanView } from '@plan-relay/panel/model';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, nodeOf, press, terminalElements, textOf, walk, type UiNode } from '../testing/ui';
import { CLOSED_MARK, IDEA_GLYPHS, OPEN_MARK } from './glyphs';
import { OpenIdeas } from './idea-detail';
import { ideasBody } from './ideas';
import { CARD_BACKGROUND, LIT_BACKGROUND } from './pieces';
import { PaneStates } from './state';

const x = stringsFor('en');
const ROOT = '/home/dev/project/agent_plans/_ideas';
const ALPHA = '/home/dev/project/agent_plans/alpha';

function idea(slug: string, status: IdeaInput['status'], extra: Partial<IdeaInput> = {}): IdeaInput {
  return { file: `${ROOT}/${slug}.md`, slug, title: `Title of ${slug}`, status, openQuestions: 0, plan: null, ...extra };
}

const IDEAS: IdeaInput[] = [
  idea('new-panel', 'open', { openQuestions: 3 }),
  idea('one-ask', 'open', { openQuestions: 1 }),
  idea('unknown-ask', 'open', { openQuestions: null }),
  idea('in-talk', 'refining', { openQuestions: 2 }),
  idea('go-map', 'ready', { openQuestions: 0 }),
  idea('did-map', 'mapped', { plan: 'agent_plans/alpha/' }),
  idea('lost-map', 'mapped', { plan: 'agent_plans/gone' }),
  idea('bare-map', 'mapped'),
  idea('broken', 'invalid', { openQuestions: null }),
];

const file = (slug: string) => `${ROOT}/${slug}.md`;
const rowKey = (slug: string) => `idea:${file(slug)}`;
const alpha: PlanView = { id: ALPHA, name: 'alpha', pct: 0, done: 0, total: 0, phases: [], tasks: [], parallel: [] };

function setUp(list: IdeaInput[] | null = IDEAS, plans: PlanView[] = [alpha]) {
  let redraws = 0;
  const panes = new PaneStates({ invalidate: () => (redraws += 1), persist: () => undefined });
  if (list) panes.status({ type: 'status', plans, updated: '09:05', ideas: ideasView(list, []) });
  panes.selectTab('p', 'ideas');
  const draw = () => {
    const tree = nodeOf(ideasBody(fakeElements(), panes.of('p'), x, (t) => panes.change('p', t), fakeAgent(), panes.ideaDetails('p')));
    // The shell hands the focus once per draw.
    panes.ideaDetails('p').drawn();
    return tree;
  };
  const type = (tree: UiNode, text: string) => (byKey(tree, 'search')?.props.onInput as (v: string) => void)(text);
  return { panes, draw, type, redraws: () => redraws };
}

const line = (tree: UiNode, slug: string) => byKey(tree, `line:${rowKey(slug)}`) as UiNode;
/** What the line says: the Button's text (glyph and title) and the right column. */
const said = (tree: UiNode, slug: string) => textOf(line(tree, slug));
const keysOf = (tree: UiNode, prefix: string) =>
  walk(tree)
    .map((w) => w.node.props.key)
    .filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));

describe('before and without ideas', () => {
  it('before the first read, nothing; with no idea, New idea and the line that says where they live', () => {
    expect(setUp(null).draw().children).toEqual([]);
    const tree = setUp([]).draw();
    expect(textOf(tree)).toBe(`${x.t('ideas.new')}${x.t('ideas.empty', 'agent_plans/_ideas/')}`);
    expect(byType(tree, 'Input')).toEqual([]);
    const unsaid = setUp([]);
    unsaid.panes.status({ type: 'status', plans: [], updated: '09:06' });
    expect(textOf(unsaid.draw())).toBe(`${x.t('ideas.new')}${x.t('ideas.empty', 'agent_plans/_ideas/')}`);
  });
});

describe('the toolbar', () => {
  it('the search at the left and New idea at the right, in a row that wraps, with no chips', () => {
    const tree = setUp().draw();
    const row = byKey(tree, 'search-row') as UiNode;
    expect(row.props.flexDirection).toBe('row');
    expect(row.props.flexWrap).toBe('wrap');
    // A graphical surface gives the Input a fixed width: the placeholder is the short one.
    expect(byKey(tree, 'search')?.props.placeholder).toBe(x.t('filter.searchIdeasShort'));
    expect((byKey(tree, 'search')?.props.onSubmit as (v: string) => void)('new')).toBeUndefined();
    const keys = row.children.map((c) => (typeof c === 'string' ? c : c.props.key));
    expect(keys[0]).toBe('search');
    expect(keys.at(-1)).toBe('new-idea');
    expect(keysOf(tree, 'chip-')).toEqual([]);
    expect(byKey(tree, 'clear')).toBeUndefined();
  });

  it('the short placeholder fits the width of the Desktop field in both languages; the terminal keeps the long one', () => {
    // The Desktop cut «Search ideas by name or title» after 23 characters.
    for (const lang of ['en', 'pt-BR'] as const) expect(stringsFor(lang).t('filter.searchIdeasShort').length).toBeLessThanOrEqual(20);
    const terminal = terminalElements();
    const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
    panes.status({ type: 'status', plans: [alpha], updated: '09:05', ideas: ideasView(IDEAS, []) });
    panes.selectTab('p', 'ideas');
    const tree = nodeOf(ideasBody(terminal, panes.of('p'), x, (t) => panes.change('p', t), fakeAgent(), panes.ideaDetails('p')));
    expect(byKey(tree, 'search')?.props.placeholder).toBe(x.t('filter.searchIdeas'));
  });

  it('the search matches slug and title, narrows the cards and nothing found says so', () => {
    const s = setUp();
    s.type(s.draw(), 'map');
    const tree = s.draw();
    expect(keysOf(tree, 'line:idea:')).toEqual([
      `line:idea:${file('go-map')}`,
      `line:idea:${file('did-map')}`,
      `line:idea:${file('lost-map')}`,
      `line:idea:${file('bare-map')}`,
    ]);
    // A search opens every card with a result, the mapped one too.
    expect(textOf(byKey(tree, 'ideas-section:mapped') as UiNode)).toContain(OPEN_MARK);
    s.type(tree, 'zzz');
    const none = s.draw();
    expect(textOf(none)).toContain(x.t('filter.noResultIdeas'));
    expect(keysOf(none, 'ideas-section:')).toEqual([]);
  });

  it('a state saved by an older pane filters nothing: the cards are the states', () => {
    const s = setUp();
    s.panes.change('p', (st) => ({ ...st, filters: { ...st.filters, ideas: { ...st.filters.ideas, states: ['invalid'] } } }));
    expect(keysOf(s.draw(), 'ideas-card:')).toEqual(['ideas-card:open', 'ideas-card:mapped', 'ideas-card:invalid']);
  });
});

describe('the cards', () => {
  it('Open (open, refining and ready), Mapped and, with one, Invalid, each a card with its section row and count', () => {
    const tree = s0().draw();
    expect(keysOf(tree, 'ideas-card:')).toEqual(['ideas-card:open', 'ideas-card:mapped', 'ideas-card:invalid']);
    expect(byKey(tree, 'ideas-card:open')?.props.backgroundColor).toBe(CARD_BACKGROUND);
    const open = byKey(tree, 'line:ideas-section:open') as UiNode;
    expect(textOf(open)).toBe(`${OPEN_MARK} ${x.t('ideas.section-open')}5`);
    expect(textOf(byKey(tree, 'line:ideas-section:mapped') as UiNode)).toBe(`${CLOSED_MARK} ${x.t('ideas.section-mapped')}3`);
    expect(textOf(byKey(tree, 'line:ideas-section:invalid') as UiNode)).toBe(`${OPEN_MARK} ${x.t('ideas.section-invalid')}1`);
    expect(byKey(tree, rowKey('new-panel'))).toBeDefined();
    expect(byKey(tree, rowKey('in-talk'))).toBeDefined();
    expect(byKey(tree, rowKey('did-map'))).toBeUndefined();
  });

  it('a card with no idea is not drawn; a section row opens and closes its card', () => {
    const s = setUp([idea('a', 'open')]);
    expect(keysOf(s.draw(), 'ideas-card:')).toEqual(['ideas-card:open']);
    press(s.draw(), 'ideas-section:open');
    const closed = s.draw();
    expect(textOf(byKey(closed, 'line:ideas-section:open') as UiNode)).toBe(`${CLOSED_MARK} ${x.t('ideas.section-open')}1`);
    expect(byKey(closed, rowKey('a'))).toBeUndefined();
    press(closed, 'ideas-section:open');
    expect(byKey(s.draw(), rowKey('a'))).toBeDefined();
  });
});

function s0() {
  return setUp();
}

describe('the lines', () => {
  it('the glyph of the state, then the title cut on one line; no slug and no ID', () => {
    const tree = s0().draw();
    expect(said(tree, 'new-panel')).toContain(`${IDEA_GLYPHS.open} Title of new-panel`);
    expect(said(tree, 'in-talk')).toContain(`${IDEA_GLYPHS.refining} Title of in-talk`);
    expect(said(tree, 'go-map')).toContain(`${IDEA_GLYPHS.ready} Title of go-map`);
    expect(said(tree, 'broken')).toContain(`${IDEA_GLYPHS.invalid} Title of broken`);
    expect(walk(line(tree, 'new-panel')).filter(({ node }) => node.props.mono === true)).toEqual([]);
    const title = walk(line(tree, 'new-panel')).find(({ node }) => node.props.wrap === 'truncate-end');
    expect(title).toBeDefined();
  });

  it('the glyph carries its state color: refining and mapped as in the mockup, open dim', () => {
    const s = s0();
    press(s.draw(), 'ideas-section:mapped');
    const tree = s.draw();
    const glyph = (slug: string) => walk(line(tree, slug)).find(({ node }) => node.type === 'Text')?.node.props;
    expect(glyph('new-panel')?.color).toBeUndefined();
    expect(glyph('new-panel')?.dimColor).toBe(true);
    expect(glyph('in-talk')?.color).toBe('suggestion');
    expect(glyph('go-map')?.color).toBe('success');
    expect(glyph('did-map')?.color).toBe('success');
    expect(glyph('broken')?.color).toBe('error');
  });

  it('at the right: the open questions (many, one, unknown), refining, ready to map, the plan, invalid', () => {
    const s = s0();
    press(s.draw(), 'ideas-section:mapped');
    const tree = s.draw();
    expect(said(tree, 'new-panel')).toContain(x.t('ideas.questions', 3));
    expect(said(tree, 'one-ask')).toContain(x.t('ideas.oneQuestion'));
    expect(said(tree, 'unknown-ask')).toContain(x.t('ideas.questionsUnknown'));
    expect(said(tree, 'in-talk')).toContain(x.t('mod.ideaRefining', x.t('ideas.questions', 2)));
    expect(said(tree, 'go-map')).toContain(x.t('mod.ideaReady'));
    expect(said(tree, 'did-map')).toContain(x.t('ideas.plan', 'alpha'));
    expect(said(tree, 'lost-map')).toContain(x.t('ideas.plan', 'gone'));
    expect(said(tree, 'broken')).toContain(x.t('ideas.state-invalid'));
  });

  it('the right column never shrinks, as the other tabs draw it, and an idea at work reveals «Open ›» under the pointer', () => {
    const tree = s0().draw();
    const right = walk(line(tree, 'new-panel')).filter(({ node }) => node.props.flexShrink === 0);
    expect(right.length).toBeGreaterThan(0);
    const hidden = walk(line(tree, 'new-panel')).filter(({ node }) => node.props.display === 'none');
    expect(hidden).toHaveLength(1);
    expect(textOf(hidden[0]?.node as UiNode)).toBe(`${x.t('ideas.open')} ›`);
    expect(walk(line(tree, 'broken')).filter(({ node }) => node.props.display === 'none')).toEqual([]);
  });
});

describe('the plan of a mapped idea', () => {
  it('its line goes to Plans with the card open, with no detail', () => {
    const s = s0();
    press(s.draw(), 'ideas-section:mapped');
    press(s.draw(), rowKey('did-map'));
    const state = s.panes.of('p');
    expect(state.tab).toBe('plans');
    expect(state.expanded).toContain(ALPHA);
    expect(s.panes.ideaDetails('p').size).toBe(0);
  });

  it('a plan that was not read, or none: the line opens the detail, which says the name as text', () => {
    const s = s0();
    press(s.draw(), 'ideas-section:mapped');
    press(s.draw(), rowKey('lost-map'));
    let tree = s.draw();
    expect(s.panes.of('p').tab).toBe('ideas');
    expect(byKey(tree, `idea-plan:${file('lost-map')}`)).toBeUndefined();
    expect(textOf(byKey(tree, `plan-name:${file('lost-map')}`) as UiNode)).toBe(x.t('ideas.plan', 'gone'));
    press(tree, rowKey('bare-map'));
    tree = s.draw();
    expect(byKey(tree, `idea-said:${file('bare-map')}`)).toBeUndefined();
    expect(byKey(tree, `idea-detail:${file('bare-map')}`)).toBeDefined();
  });
});

describe('the detail', () => {
  const open = (s: ReturnType<typeof setUp>, slug: string) => {
    press(s.draw(), rowKey(slug));
    return s.draw();
  };

  it('a line opens it below itself: the list stays, with the slug, state, whole title, questions and file', () => {
    const s = s0();
    const tree = open(s, 'new-panel');
    expect(byKey(tree, 'search')).toBeDefined();
    const detail = byKey(tree, `idea-detail:${file('new-panel')}`) as UiNode;
    expect(detail.props.backgroundColor).toBe(LIT_BACKGROUND);
    expect(textOf(byKey(tree, `idea-head:${file('new-panel')}`) as UiNode)).toBe(
      `${IDEA_GLYPHS.open} new-panel · ${x.t('ideas.state-open')}`,
    );
    expect(textOf(byKey(tree, `idea-title:${file('new-panel')}`) as UiNode)).toBe('Title of new-panel');
    expect(textOf(byKey(tree, `idea-said:${file('new-panel')}`) as UiNode)).toBe(x.t('ideas.questions', 3));
    expect(textOf(byKey(tree, `idea-file:${file('new-panel')}`) as UiNode)).toBe(`${x.t('detail.file')}: ${file('new-panel')}`);
    expect(byKey(tree, 'back')).toBeUndefined();
    // Right under its own line, before the next idea's.
    const column = walk(tree).find(({ node }) => node.props.key === 'ideas-card:open')?.node as UiNode;
    const order = column.children.map((c) => (typeof c === 'string' || typeof c.props.key !== 'string' ? '' : c.props.key));
    expect(order.indexOf(`idea-detail:${file('new-panel')}`)).toBe(order.indexOf(`line:${rowKey('new-panel')}`) + 1);
  });

  it('the first action has the focus when it opens; once, and the second press closes it and hands the focus back to the line', () => {
    const s = s0();
    press(s.draw(), rowKey('in-talk'));
    const opened = nodeOf(
      ideasBody(fakeElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent(), s.panes.ideaDetails('p')),
    );
    expect(byKey(opened, `refine:${file('in-talk')}`)?.props.autoFocus).toBe(true);
    s.panes.ideaDetails('p').drawn();
    expect(byKey(s.draw(), `refine:${file('in-talk')}`)?.props.autoFocus).toBeUndefined();
    press(s.draw(), rowKey('in-talk'));
    const closed = nodeOf(
      ideasBody(fakeElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent(), s.panes.ideaDetails('p')),
    );
    expect(byKey(closed, `idea-detail:${file('in-talk')}`)).toBeUndefined();
    expect(byKey(closed, rowKey('in-talk'))?.props.autoFocus).toBe(true);
    s.panes.ideaDetails('p').drawn();
    expect(byKey(s.draw(), rowKey('in-talk'))?.props.autoFocus).toBeUndefined();
  });

  it('several stay open side by side; each line opens and closes its own', () => {
    const s = s0();
    open(s, 'new-panel');
    const both = open(s, 'go-map');
    expect(byKey(both, `idea-detail:${file('new-panel')}`)).toBeDefined();
    expect(byKey(both, `idea-detail:${file('go-map')}`)).toBeDefined();
    expect(s.panes.ideaDetails('p').size).toBe(2);
    const one = open(s, 'new-panel');
    expect(byKey(one, `idea-detail:${file('new-panel')}`)).toBeUndefined();
    expect(byKey(one, `idea-detail:${file('go-map')}`)).toBeDefined();
  });

  it('every state reads its own: refining, ready, unknown questions and invalid', () => {
    const s = s0();
    expect(textOf(byKey(open(s, 'in-talk'), `idea-head:${file('in-talk')}`) as UiNode)).toContain(x.t('ideas.state-refining'));
    expect(textOf(byKey(open(s, 'unknown-ask'), `idea-said:${file('unknown-ask')}`) as UiNode)).toBe(x.t('ideas.questionsUnknown'));
    const invalid = open(s, 'broken');
    expect(textOf(byKey(invalid, `idea-head:${file('broken')}`) as UiNode)).toContain(x.t('ideas.state-invalid'));
    expect(byKey(invalid, `idea-said:${file('broken')}`)).toBeUndefined();
    expect(byType(byKey(invalid, `idea-detail:${file('broken')}`) as UiNode, 'Button')).toEqual([]);
  });

  it('refine and Create tasks are in the detail of an idea at work', () => {
    const s = s0();
    const tree = open(s, 'go-map');
    expect(byKey(tree, `map:${file('go-map')}`)).toBeDefined();
    expect(byKey(tree, `refine:${file('go-map')}`)).toBeDefined();
  });

  it('an open detail survives a new reading of its idea and goes with an idea that left it', () => {
    const s = s0();
    open(s, 'in-talk');
    s.panes.status({ type: 'status', plans: [alpha], updated: '09:06', ideas: ideasView(IDEAS, []) });
    expect(byKey(s.draw(), `idea-detail:${file('in-talk')}`)).toBeDefined();
    s.panes.status({ type: 'status', plans: [alpha], updated: '09:07', ideas: ideasView([idea('other', 'open')], []) });
    expect(s.panes.ideaDetails('p').size).toBe(0);
    expect(byKey(s.draw(), 'search')).toBeDefined();
  });

  it('a new reading keeps the focus owed to an idea still in it, and drops the one owed to an idea that left', () => {
    const s = s0();
    press(s.draw(), rowKey('in-talk'));
    s.panes.status({ type: 'status', plans: [alpha], updated: '09:06', ideas: ideasView(IDEAS, []) });
    expect(s.panes.ideaDetails('p').focusDetail(file('in-talk'))).toBe(true);
    s.panes.status({ type: 'status', plans: [alpha], updated: '09:07' });
    expect(s.panes.ideaDetails('p').focusDetail(file('in-talk'))).toBe(false);
    expect(s.panes.ideaDetails('p').size).toBe(0);
  });

  it('with no set of open details handed in, the list draws and a line only toggles a set of its own', () => {
    const s = s0();
    const tree = nodeOf(ideasBody(fakeElements(), s.panes.of('p'), x, (t) => s.panes.change('p', t), fakeAgent()));
    expect(byKey(tree, rowKey('in-talk'))).toBeDefined();
    const open = new OpenIdeas();
    open.toggle(file('in-talk'));
    expect(open.has(file('in-talk'))).toBe(true);
  });
});
