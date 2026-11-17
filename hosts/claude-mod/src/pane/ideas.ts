// The Ideas tab's body: the filter bar (search, a chip per state, «clear») and a collapsible section per state with an idea,
// each idea a Button with the glyph of its state, slug and title that opens the detail, over its subline (the open questions
// or, if mapped, the plan it became), under «New idea». Refine and Create tasks are in the idea's detail. The
// rules are the panel model's (`filter`, `layout`, the transitions), the same the VS Code panel draws from; only the
// drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  activeIdeasFilters,
  clearFilters,
  countIdeasByState,
  filterIdeas,
  IDEA_STATES,
  ideasSectionsByDefault,
  IDEAS_KEY,
  setField,
  toggleChip,
  toggleIdeasSection,
  type IdeasFilters,
  type IdeasView,
  type IdeaView,
  type PanelState,
} from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { ideaActions, newIdeaButton, type ActionCtx, type Agent } from './actions';
import { ACTIVE_MARK, CLOSED_MARK, IDEA_GLYPHS, OPEN_MARK } from './glyphs';
import { ideaDetailBody, ideaSlug, isWorked, planLink, questionsText, takeFocusBack, type LinkCtx } from './idea-detail';
import type { Act } from './now';
import type { Layout } from './width';

function ideaRow(c: LinkCtx, i: IdeaView, focus: boolean): RenderElement {
  const { Box, Button, Text } = c.el;
  const link = planLink(c, i);
  const line = isWorked(i)
    ? [Text({ key: `sub:${i.id}`, dimColor: true, wrap: 'wrap', children: questionsText(i.questions, c.x) })]
    : link
      ? [link]
      : [];
  return Box({
    key: `row:idea:${i.id}`,
    flexDirection: 'column',
    children: [
      Button({
        key: `idea:${i.id}`,
        label: `${IDEA_GLYPHS[i.status]} ${ideaSlug(i.id)} ${i.title}`,
        ...(focus ? { autoFocus: true as const } : {}),
        onPress: () => c.act((st) => ({ ...st, detail: { idea: i.id } })),
      }),
      ...line,
    ],
  });
}

function bar(
  el: Elements,
  items: readonly IdeaView[],
  f: IdeasFilters,
  active: boolean,
  matching: number,
  x: Strings,
  act: Act,
  layout: Layout,
) {
  const { Box, Button, Input, Text } = el;
  const counts = countIdeasByState(items, f);
  const chips = IDEA_STATES.filter((e) => (counts[e] ?? 0) > 0 || f.states.includes(e)).map((e) => {
    const on = f.states.includes(e);
    return Button({
      key: `chip-${e}`,
      label: `${on ? `${ACTIVE_MARK} ` : ''}${x.t(`ideas.state-${e}`)} (${counts[e] ?? 0})`,
      ...(on ? { variant: 'primary' as const } : {}),
      onPress: () => act((st) => toggleChip(st, { status: e })),
    });
  });
  const clear = active
    ? [
        Box({
          key: 'filter-state',
          flexDirection: 'row',
          columnGap: 1,
          children: [
            Text({ key: 'n-of-m', dimColor: true, children: x.t('filter.nOfM', matching, items.length) }),
            Button({ key: 'clear', label: x.t('filter.clearLabel'), onPress: () => act(clearFilters) }),
          ],
        }),
      ]
    : [];
  return Box({
    key: 'filters',
    flexDirection: 'column',
    children: [
      Box({
        key: 'search-row',
        flexDirection: layout === 'wide' ? 'row' : 'column',
        columnGap: 2,
        children: [
          Input({
            key: 'search',
            placeholder: x.t('filter.searchIdeas'),
            value: f.q,
            onInput: (value) => act((st) => setField(st, 'q', value)),
            onSubmit: () => undefined,
          }),
        ],
      }),
      Box({ key: 'chips', flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: chips }),
      ...clear,
    ],
  });
}

/**
 * The body of the Ideas tab: with ideas, the bar and a section per state; with none, the line that says where they live;
 * before the first read, nothing. With a filter in effect, the sections with a result all open and the others go; when
 * cleared, what the person had opened comes back. An open detail takes the place of the list.
 */
export function ideasBody(el: Elements, s: PanelState, layout: Layout, x: Strings, act: Act, agent: Agent): RenderElement {
  const { Box, Text } = el;
  if (s.last === undefined) return Box({ key: 'ideas', flexDirection: 'column', children: [] });
  const view: IdeasView | undefined = s.last.ideas;
  const c: LinkCtx = { el, x, act, plans: s.last.plans };
  const actions: ActionCtx = { el, x, agent };
  if (view === undefined || view.items.length === 0)
    return Box({
      key: 'ideas',
      flexDirection: 'column',
      children: [newIdeaButton(actions), Text({ key: 'empty', dimColor: true, children: x.t('ideas.empty', 'agent_plans/_ideas/') })],
    });
  const open = s.detail !== undefined && 'idea' in s.detail ? s.detail.idea : undefined;
  const shown = view.items.find((i) => i.id === open);
  if (shown)
    return Box({
      key: 'ideas',
      flexDirection: 'column',
      children: [ideaDetailBody(el, s.last.plans, shown, x, act, ideaActions(actions, shown, act))],
    });
  const f = s.filters.ideas;
  const active = activeIdeasFilters(f);
  const items = active ? filterIdeas(view.items, f) : view.items;
  const opened = new Set<string>(s.openPhases[IDEAS_KEY] ?? ideasSectionsByDefault());
  const back = takeFocusBack();
  const sections = IDEA_STATES.flatMap((e) => {
    const ofState = items.filter((i) => i.status === e);
    if (ofState.length === 0) return [];
    const isOpen = active || opened.has(e);
    const head = el.Button({
      key: `ideas-section:${e}`,
      label: `${isOpen ? OPEN_MARK : CLOSED_MARK} ${IDEA_GLYPHS[e]} ${x.t(`ideas.section-${e}`)} (${ofState.length})`,
      onPress: () => act((st) => toggleIdeasSection(st, e)),
    });
    return [
      Box({
        key: `sec:ideas-section:${e}`,
        flexDirection: 'column',
        children: [head, ...(isOpen ? ofState.map((i) => ideaRow(c, i, i.id === back)) : [])],
      }),
    ];
  });
  const none = items.length === 0 ? [Text({ key: 'no-result', dimColor: true, children: x.t('filter.noResultIdeas') })] : [];
  return Box({
    key: 'ideas',
    flexDirection: 'column',
    children: [newIdeaButton(actions), bar(el, view.items, f, active, items.length, x, act, layout), ...sections, ...none],
  });
}
