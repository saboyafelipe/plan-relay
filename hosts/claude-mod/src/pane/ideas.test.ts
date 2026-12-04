import { stringsFor } from '@plan-relay/i18n';
import { ideasView, type IdeaInput, type PlanView } from '@plan-relay/panel/model';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, nodeOf, press, textOf, walk, type UiNode } from '../testing/ui';
import { ACTIVE_MARK, CLOSED_MARK, IDEA_GLYPHS, OPEN_MARK } from './glyphs';
import { ideasBody } from './ideas';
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
  const draw = (layout: 'narrow' | 'wide' = 'wide') =>
    nodeOf(ideasBody(fakeElements(), panes.of('p'), layout, x, (t) => panes.change('p', t), fakeAgent()));
  const type = (tree: UiNode, text: string) => (byKey(tree, 'search')?.props.onInput as (v: string) => void)(text);
  return { panes, draw, type, redraws: () => redraws };
}

const label = (tree: UiNode, key: string) => byKey(tree, key)?.props.label;
const sub = (tree: UiNode, slug: string) => textOf(byKey(tree, `sub:${file(slug)}`) ?? '');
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

describe('the sections', () => {
  it('one per state with an idea, in order, each with its glyph, name and count; all open but mapped', () => {
    const tree = setUp().draw();
    expect(keysOf(tree, 'ideas-section:')).toEqual([
      'ideas-section:open',
      'ideas-section:refining',
      'ideas-section:ready',
      'ideas-section:mapped',
      'ideas-section:invalid',
    ]);
    expect(label(tree, 'ideas-section:open')).toBe(`${OPEN_MARK} ${IDEA_GLYPHS.open} ${x.t('ideas.section-open')} (3)`);
    expect(label(tree, 'ideas-section:ready')).toBe(`${OPEN_MARK} ${IDEA_GLYPHS.ready} ${x.t('ideas.section-ready')} (1)`);
    expect(label(tree, 'ideas-section:mapped')).toBe(`${CLOSED_MARK} ${IDEA_GLYPHS.mapped} ${x.t('ideas.section-mapped')} (3)`);
    expect(byKey(tree, rowKey('did-map'))).toBeUndefined();
    expect(byKey(tree, rowKey('new-panel'))).toBeDefined();
  });

  it('a state with no idea has no section; a section Button opens and closes it', () => {
    const s = setUp([idea('a', 'open')]);
    expect(keysOf(s.draw(), 'ideas-section:')).toEqual(['ideas-section:open']);
    press(s.draw(), 'ideas-section:open');
    const closed = s.draw();
    expect(label(closed, 'ideas-section:open')).toBe(`${CLOSED_MARK} ${IDEA_GLYPHS.open} ${x.t('ideas.section-open')} (1)`);
    expect(byKey(closed, rowKey('a'))).toBeUndefined();
    press(closed, 'ideas-section:open');
    expect(byKey(s.draw(), rowKey('a'))).toBeDefined();
  });
});

describe('the rows', () => {
  it('a Button with the glyph of the state, the slug without folders or .md, and the title', () => {
    const tree = setUp().draw();
    expect(label(tree, rowKey('new-panel'))).toBe(`${IDEA_GLYPHS.open} new-panel Title of new-panel`);
    expect(label(tree, rowKey('in-talk'))).toBe(`${IDEA_GLYPHS.refining} in-talk Title of in-talk`);
    expect(label(tree, rowKey('go-map'))).toBe(`${IDEA_GLYPHS.ready} go-map Title of go-map`);
    expect(label(tree, rowKey('broken'))).toBe(`${IDEA_GLYPHS.invalid} broken Title of broken`);
  });

  it('a slug that is a bare id (no folders, no .md, a backslash path) reads as it is', () => {
    const tree = setUp([
      idea('a', 'open', { file: 'bare' }),
      idea('b', 'open', { file: 'C:\\ws\\agent_plans\\_ideas\\win.md' }),
      idea('c', 'open', { file: 'plain.MD' }),
    ]).draw();
    expect(label(tree, 'idea:bare')).toBe(`${IDEA_GLYPHS.open} bare Title of a`);
    expect(label(tree, 'idea:C:\\ws\\agent_plans\\_ideas\\win.md')).toBe(`${IDEA_GLYPHS.open} win Title of b`);
    expect(label(tree, 'idea:plain.MD')).toBe(`${IDEA_GLYPHS.open} plain Title of c`);
  });

  it('the subline of an open, refining or ready idea says the open questions: many, one, none, unknown', () => {
    const tree = setUp().draw();
    expect(sub(tree, 'new-panel')).toBe(x.t('ideas.questions', 3));
    expect(sub(tree, 'one-ask')).toBe(x.t('ideas.oneQuestion'));
    expect(sub(tree, 'unknown-ask')).toBe(x.t('ideas.questionsUnknown'));
    expect(sub(tree, 'in-talk')).toBe(x.t('ideas.questions', 2));
    expect(sub(tree, 'go-map')).toBe(x.t('ideas.questions', 0));
  });

  it('an invalid idea has no subline', () => {
    expect(byKey(setUp().draw(), `sub:${file('broken')}`)).toBeUndefined();
  });

  it('a mapped idea: its plan as a Button that goes to Plans with the card open', () => {
    const s = setUp();
    press(s.draw(), 'ideas-section:mapped');
    const tree = s.draw();
    expect(label(tree, `idea-plan:${file('did-map')}`)).toBe(x.t('ideas.plan', 'alpha'));
    expect(byKey(tree, `sub:${file('bare-map')}`)).toBeUndefined();
    press(tree, `idea-plan:${file('did-map')}`);
    const state = s.panes.of('p');
    expect(state.tab).toBe('plans');
    expect(state.expanded).toContain(ALPHA);
  });

  it('a mapped idea whose plan was not read: the name as text, with no Button', () => {
    const s = setUp();
    press(s.draw(), 'ideas-section:mapped');
    const tree = s.draw();
    expect(byKey(tree, `idea-plan:${file('lost-map')}`)).toBeUndefined();
    expect(textOf(byKey(tree, `plan-name:${file('lost-map')}`) ?? '')).toBe(x.t('ideas.plan', 'gone'));
  });
});

describe('the bar', () => {
  it('the search, a chip per state with a count, and no clear button until a filter is in effect', () => {
    const tree = setUp().draw();
    expect(byKey(tree, 'search')?.props.placeholder).toBe(x.t('filter.searchIdeas'));
    expect((byKey(tree, 'search')?.props.onSubmit as (v: string) => void)('new')).toBeUndefined();
    expect(keysOf(tree, 'chip-')).toEqual(['chip-open', 'chip-refining', 'chip-ready', 'chip-mapped', 'chip-invalid']);
    expect(label(tree, 'chip-open')).toBe(`${x.t('ideas.state-open')} (3)`);
    expect(byKey(tree, 'clear')).toBeUndefined();
  });

  it('a chip marks itself on, narrows the list, opens every section with a result and a clear button appears', () => {
    const s = setUp();
    press(s.draw(), 'chip-mapped');
    const tree = s.draw();
    expect(label(tree, 'chip-mapped')).toBe(`${ACTIVE_MARK} ${x.t('ideas.state-mapped')} (3)`);
    expect(keysOf(tree, 'ideas-section:')).toEqual(['ideas-section:mapped']);
    expect(label(tree, 'ideas-section:mapped')).toContain(OPEN_MARK);
    expect(byKey(tree, rowKey('did-map'))).toBeDefined();
    expect(textOf(byKey(tree, 'n-of-m') ?? '')).toBe(x.t('filter.nOfM', 3, 9));
    press(tree, 'clear');
    expect(s.panes.of('p').filters.ideas.states).toEqual([]);
    expect(byKey(s.draw(), 'clear')).toBeUndefined();
  });

  it('a chip that is on stays even when its count is 0 under the search', () => {
    const s = setUp();
    press(s.draw(), 'chip-invalid');
    s.type(s.draw(), 'new-panel');
    const tree = s.draw();
    expect(keysOf(tree, 'chip-')).toEqual(['chip-open', 'chip-invalid']);
    expect(label(tree, 'chip-invalid')).toBe(`${ACTIVE_MARK} ${x.t('ideas.state-invalid')} (0)`);
    expect(textOf(tree)).toContain(x.t('filter.noResultIdeas'));
  });

  it('the search matches slug and title, counts per chip follow it, and nothing found says so', () => {
    const s = setUp();
    s.type(s.draw(), 'map');
    const tree = s.draw();
    expect(keysOf(tree, 'row:idea:')).toEqual([
      `row:idea:${file('go-map')}`,
      `row:idea:${file('did-map')}`,
      `row:idea:${file('lost-map')}`,
      `row:idea:${file('bare-map')}`,
    ]);
    expect(label(tree, 'chip-mapped')).toBe(`${x.t('ideas.state-mapped')} (3)`);
    s.type(tree, 'zzz');
    const none = s.draw();
    expect(textOf(none)).toContain(x.t('filter.noResultIdeas'));
    expect(keysOf(none, 'ideas-section:')).toEqual([]);
    expect(textOf(byKey(none, 'n-of-m') ?? '')).toBe(x.t('filter.nOfM', 0, 9));
  });

  it('wide: the search and its row side by side; narrow: stacked', () => {
    const s = setUp();
    expect(byKey(s.draw('wide'), 'search-row')?.props.flexDirection).toBe('row');
    expect(byKey(s.draw('narrow'), 'search-row')?.props.flexDirection).toBe('column');
  });
});

describe('the detail', () => {
  const open = (s: ReturnType<typeof setUp>, slug: string) => {
    press(s.draw(), rowKey(slug));
    return s.draw();
  };

  it('a row opens it: the list goes, the slug, state, title, questions and file show, and Back has the focus', () => {
    const s = setUp();
    const tree = open(s, 'new-panel');
    expect(byKey(tree, 'search')).toBeUndefined();
    expect(textOf(byKey(tree, 'idea-head') ?? '')).toBe(`${IDEA_GLYPHS.open} new-panel · ${x.t('ideas.state-open')}`);
    expect(textOf(byKey(tree, 'idea-title') ?? '')).toBe('Title of new-panel');
    expect(textOf(byKey(tree, 'idea-said') ?? '')).toBe(x.t('ideas.questions', 3));
    expect(textOf(byKey(tree, 'idea-file') ?? '')).toBe(`${x.t('detail.file')}: ${file('new-panel')}`);
    expect(byKey(tree, 'back')?.props.autoFocus).toBe(true);
    expect(label(tree, 'back')).toBe(x.t('giveup.back'));
  });

  it('every state reads its own: refining, ready, unknown questions and invalid', () => {
    const s = setUp();
    expect(textOf(byKey(open(s, 'in-talk'), 'idea-head') ?? '')).toContain(x.t('ideas.state-refining'));
    press(s.draw(), 'back');
    expect(textOf(byKey(open(s, 'unknown-ask'), 'idea-said') ?? '')).toBe(x.t('ideas.questionsUnknown'));
    press(s.draw(), 'back');
    const invalid = open(s, 'broken');
    expect(textOf(byKey(invalid, 'idea-head') ?? '')).toContain(x.t('ideas.state-invalid'));
    expect(byKey(invalid, 'idea-said')).toBeUndefined();
  });

  it('Back returns to the list and the focus to the row it came from, once', () => {
    const s = setUp();
    open(s, 'in-talk');
    press(s.draw(), 'back');
    expect(s.panes.of('p').detail).toBeUndefined();
    const tree = s.draw();
    expect(byKey(tree, rowKey('in-talk'))?.props.autoFocus).toBe(true);
    expect(byKey(tree, rowKey('new-panel'))?.props.autoFocus).toBeUndefined();
    expect(byKey(s.draw(), rowKey('in-talk'))?.props.autoFocus).toBeUndefined();
  });

  it('a mapped idea: the plan Button goes to Plans and closes the detail; a plan not read stays text', () => {
    const s = setUp();
    press(s.draw(), 'ideas-section:mapped');
    const tree = open(s, 'did-map');
    expect(byKey(tree, 'idea-said')).toBeUndefined();
    expect(label(tree, `idea-plan:${file('did-map')}`)).toBe(x.t('ideas.plan', 'alpha'));
    press(tree, `idea-plan:${file('did-map')}`);
    expect(s.panes.of('p').tab).toBe('plans');
    expect(s.panes.of('p').detail).toBeUndefined();
    s.panes.selectTab('p', 'ideas');
    const lost = open(s, 'lost-map');
    expect(byKey(lost, `idea-plan:${file('lost-map')}`)).toBeUndefined();
    expect(textOf(byKey(lost, `plan-name:${file('lost-map')}`) ?? '')).toBe(x.t('ideas.plan', 'gone'));
    const bare = (press(lost, 'back'), open(s, 'bare-map'));
    expect(byKey(bare, 'idea-said')).toBeUndefined();
  });

  it('a detail whose idea is no longer in the read gives the list back', () => {
    const s = setUp();
    open(s, 'in-talk');
    s.panes.status({ type: 'status', plans: [alpha], updated: '09:06', ideas: ideasView([idea('other', 'open')], []) });
    expect(byKey(s.draw(), 'search')).toBeDefined();
  });
});
