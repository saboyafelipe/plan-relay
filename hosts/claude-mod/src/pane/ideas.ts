// The Ideas tab's body: the toolbar (the search at the left, «New idea» at the right) over a card per group of ideas, each
// with its collapsible section row and a line per idea: the glyph of its state, the title cut on one line and, at the
// right edge, the open questions, the refining, «ready to map» or the plan it became. An idea being worked on opens its
// detail below its line, with Refine and Create tasks; a mapped one with its plan read goes to that plan's card. The
// rules are the panel model's (`filterIdeas`, the section transitions), the same the VS Code panel draws from; only the
// drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  filterIdeas,
  ideasSectionsByDefault,
  IDEAS_KEY,
  setField,
  toggleIdeasSection,
  type IdeasFilters,
  type IdeasView,
  type IdeaState,
  type IdeaView,
  type PanelState,
  type PlanView,
} from '@plan-relay/panel/model';
import type { Color, Elements, RenderElement } from '../mod-api';
import { ideaActions, newIdeaButton, type ActionCtx, type Agent } from './actions';
import { IDEA_GLYPHS } from './glyphs';
import { goToPlan, ideaDetail, isWorked, OpenIdeas, planText, planWasRead, questionsText } from './idea-detail';
import type { Act } from './now';
import { card, sectionRow, taskLine } from './pieces';
import { hasSvg } from './progress';

/** The theme color of an idea's glyph; the open one, with none, is dim. */
const GLYPH_COLORS: Readonly<Partial<Record<IdeaState, Color>>> = {
  refining: 'suggestion',
  ready: 'success',
  mapped: 'success',
  invalid: 'error',
};

/**
 * The cards, in order: what is open (open, refining and ready ideas), what is mapped and, only when there is one, what is
 * invalid. `key` is the state the model's section transition and its default open state know the card by.
 */
const GROUPS: readonly { key: IdeaState; states: readonly IdeaState[] }[] = [
  { key: 'open', states: ['open', 'refining', 'ready'] },
  { key: 'mapped', states: ['mapped'] },
  { key: 'invalid', states: ['invalid'] },
];

/** What every part of the tab needs: the elements, the strings, how to act, the plans read and the open details. */
interface Ctx {
  el: Elements;
  x: Strings;
  act: Act;
  plans: readonly PlanView[];
  actions: ActionCtx;
  open: OpenIdeas;
}

/** The search is the only filter this tab draws: the states are the cards themselves. */
const searching = (f: IdeasFilters): boolean => f.q.trim() !== '';

/** What an idea's line says at its right edge, as text. */
function rightText(c: Ctx, i: IdeaView): string {
  switch (i.status) {
    case 'open':
      return questionsText(i.questions, c.x);
    case 'refining':
      return c.x.t('mod.ideaRefining', questionsText(i.questions, c.x));
    case 'ready':
      return c.x.t('mod.ideaReady');
    case 'mapped':
      return planText(c.x, i) ?? c.x.t('ideas.state-mapped');
    case 'invalid':
      return c.x.t('ideas.state-invalid');
  }
}

/**
 * An idea's line, and below it, while open, its detail. A mapped idea whose plan was read goes to that plan's card, with no
 * detail; any other opens or closes its detail.
 */
function ideaRow(c: Ctx, i: IdeaView): RenderElement[] {
  const color = GLYPH_COLORS[i.status];
  const goes = i.status === 'mapped' && i.plan !== undefined && planWasRead(c.plans, i);
  const plan = i.plan;
  const line = taskLine(c.el, {
    key: `idea:${i.id}`,
    glyph: IDEA_GLYPHS[i.status],
    ...(color === undefined ? {} : { glyphColor: color }),
    title: i.title,
    right: rightText(c, i),
    ...(isWorked(i) ? { reveal: `${c.x.t('ideas.open')} ›` } : {}),
    ...(c.open.focusLine(i.id) ? { autoFocus: true } : {}),
    onPress: () => {
      if (goes && plan !== undefined) c.act(goToPlan(plan));
      else c.open.toggle(i.id);
    },
  });
  if (!c.open.has(i.id) || goes) return [line];
  return [line, ideaDetail(c.el, i, c.x, ideaActions(c.actions, i, c.act, c.open.focusDetail(i.id)))];
}

/** The toolbar: the search at the left, «New idea» at the right, one row that wraps. */
function toolbar(c: Ctx, f: IdeasFilters): RenderElement {
  const { Box, Input } = c.el;
  return Box({
    key: 'search-row',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 1,
    children: [
      Input({
        key: 'search',
        // A graphical surface gives the field a fixed width that cut the long placeholder.
        placeholder: c.x.t(hasSvg(c.el) ? 'filter.searchIdeasShort' : 'filter.searchIdeas'),
        value: f.q,
        onInput: (value) => c.act((st) => setField(st, 'q', value)),
        onSubmit: () => undefined,
      }),
      Box({ flexGrow: 1 }),
      newIdeaButton(c.actions),
    ],
  });
}

/**
 * The body of the Ideas tab: with ideas, the toolbar and a card per group; with none, «New idea» and the line that says
 * where they live; before the first read, nothing. With a search, the cards with a result all open and the others go; when
 * cleared, what the person had opened comes back.
 */
export function ideasBody(
  el: Elements,
  s: PanelState,
  x: Strings,
  act: Act,
  agent: Agent,
  open: OpenIdeas = new OpenIdeas(),
): RenderElement {
  const { Box, Text } = el;
  if (s.last === undefined) return Box({ key: 'ideas', flexDirection: 'column', children: [] });
  const view: IdeasView | undefined = s.last.ideas;
  const actions: ActionCtx = { el, x, agent };
  const c: Ctx = { el, x, act, plans: s.last.plans, actions, open };
  if (view === undefined || view.items.length === 0)
    return Box({
      key: 'ideas',
      flexDirection: 'column',
      children: [newIdeaButton(actions), Text({ key: 'empty', dimColor: true, children: x.t('ideas.empty', 'agent_plans/_ideas/') })],
    });
  const f = s.filters.ideas;
  const active = searching(f);
  const items = filterIdeas(view.items, { ...f, states: [] });
  const opened = new Set<string>(s.openPhases[IDEAS_KEY] ?? ideasSectionsByDefault());
  const cards = GROUPS.flatMap((g) => {
    const ofGroup = items.filter((i) => g.states.includes(i.status));
    if (ofGroup.length === 0) return [];
    const isOpen = active || opened.has(g.key);
    const head = sectionRow(el, {
      key: `ideas-section:${g.key}`,
      open: isOpen,
      title: x.t(`ideas.section-${g.key}`),
      count: String(ofGroup.length),
      onPress: () => act((st) => toggleIdeasSection(st, g.key)),
    });
    return [card(el, { key: `ideas-card:${g.key}`, children: [head, ...(isOpen ? ofGroup.flatMap((i) => ideaRow(c, i)) : [])] })];
  });
  const none = items.length === 0 ? [Text({ key: 'no-result', dimColor: true, children: x.t('filter.noResultIdeas') })] : [];
  return Box({ key: 'ideas', flexDirection: 'column', rowGap: 1, children: [toolbar(c, f), ...cards, ...none] });
}
