// The card of a plan on the Plans tab: the name and the badge on the first line, the progress bar on the second, and on
// the third what asks for attention, the primary action and «⋯», which opens the secondary actions under it, inside the
// card. A confirmation or an action's state takes the place of the buttons. What the open card shows below (the tree,
// then the last run) comes from the caller.
import type { Strings } from '@plan-relay/i18n';
import {
  badgeLabel,
  toggleCard,
  toggleMenu,
  type CardBadge,
  type CountByGroup,
  type PlanView,
  type TaskGroup,
} from '@plan-relay/panel/model';
import type { Color, Elements, RenderElement } from '../mod-api';
import { planActions, type Agent } from './actions';
import { CLOSED_MARK, ERROR_GLYPH, OPEN_MARK, TASK_COLORS, TASK_GLYPHS } from './glyphs';
import type { Act } from './now';
import { card } from './pieces';
import { hasSvg, planBar } from './progress';

const SEPARATOR = ' · ';

/** The glyph «⋯» carries before its accessible name. */
export const MORE_GLYPH = '⋯';

/** The states of the progress legend, in order; cancelled, abandoned and invalid do not go in. */
const LEGEND_STATES: readonly TaskGroup[] = ['done', 'in-progress', 'owner', 'blocked', 'draft', 'available'];

/** What the third line counts: the states that ask for someone, in the order they ask. */
const ATTENTION_STATES: readonly TaskGroup[] = ['owner', 'in-progress', 'available', 'blocked'];

/** The glyph and the theme color of each badge; with no color the badge is dim. The word is the badge's own. */
const BADGE_LOOK: Readonly<Record<CardBadge, { glyph: string; color?: Color }>> = {
  done: { glyph: TASK_GLYPHS.done, color: 'success' },
  'run-open': { glyph: TASK_GLYPHS['in-progress'], color: 'suggestion' },
  owner: { glyph: TASK_GLYPHS.owner, color: 'warning' },
  'in-progress': { glyph: TASK_GLYPHS['in-progress'], color: 'suggestion' },
  idle: { glyph: TASK_GLYPHS.available },
  error: { glyph: ERROR_GLYPH, color: 'error' },
};

/** What the card needs: the elements, the strings, how to act, the agent, and whether the card and its «⋯» are open. */
export interface CardCtx {
  el: Elements;
  x: Strings;
  act: Act;
  agent: Agent;
  expanded: boolean;
  menuOpen: boolean;
}

/** The progress in text: «40% · 2/5» and the count of each state present. What the bar says where there is no Svg. */
export function progressText(p: PlanView, x: Strings): string {
  const n = countOf(p);
  const legend = LEGEND_STATES.filter((g) => (n[g] ?? 0) > 0).map((g) => `${TASK_GLYPHS[g]} ${n[g]} ${x.t(`group.${g}`)}`);
  return [x.t('panel.progress', p.pct, p.done, p.total), ...legend].join(SEPARATOR);
}

function countOf(p: PlanView): CountByGroup {
  const n: CountByGroup = {};
  for (const t of p.tasks) n[t.group] = (n[t.group] ?? 0) + 1;
  return n;
}

/** The fill behind the badge's text on a graphical surface: a translucent gray a step above the card's, on either theme. */
export const BADGE_BACKGROUND = '#8883';

/**
 * The badge: its glyph and its word in the theme color (dim with no color). A graphical surface draws it as a pill of the
 * text's height, a fill behind the text; a border would not do, since the Desktop drew a bordered Box about three times as
 * tall as the text. The terminal draws the text alone.
 */
function badgeText(el: Elements, x: Strings, key: string, badge: CardBadge): RenderElement {
  const look = BADGE_LOOK[badge];
  const tone = look.color === undefined ? { dimColor: true } : { color: look.color };
  const text = el.Text({ key, ...tone, size: 'caption', children: `${look.glyph} ${badgeLabel(badge, x)}` });
  if (!hasSvg(el)) return el.Box({ flexShrink: 0, children: [text] });
  return el.Box({ flexShrink: 0, backgroundColor: BADGE_BACKGROUND, paddingX: 'xs', children: [text] });
}

/** The first line: the name, which opens and closes the card, cut on one line; the badge at the right edge. */
function head(c: CardCtx, p: PlanView): RenderElement {
  const { Box, Button, Text } = c.el;
  const badge: CardBadge | undefined = p.error !== undefined ? 'error' : p.badge;
  const name = Button({
    key: `card:${p.id}`,
    plain: true,
    onPress: () => c.act((st) => toggleCard(st, p.id)),
    children: [
      Text({ dimColor: true, children: c.expanded ? OPEN_MARK : CLOSED_MARK }),
      ' ',
      Text({ size: 'heading', weight: 'semibold', wrap: 'truncate-end', children: p.name }),
    ],
  });
  return Box({
    key: `head:${p.id}`,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    children: [
      Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [name] }),
      ...(badge === undefined ? [] : [badgeText(c.el, c.x, `badge:${p.id}`, badge)]),
    ],
  });
}

/** What asks for attention, each state's glyph in its color beside the count and the word; on a completed plan, that all is done. */
function attention(c: CardCtx, p: PlanView): RenderElement {
  const { Box, Text } = c.el;
  const n = countOf(p);
  const shown = ATTENTION_STATES.filter((g) => (n[g] ?? 0) > 0);
  const done = p.total > 0 && p.done >= p.total;
  const parts: RenderElement[] = shown.flatMap((g, i) => {
    const color = TASK_COLORS[g];
    return [
      ...(i > 0 ? [Text({ dimColor: true, size: 'caption', children: '·' })] : []),
      Box({
        flexDirection: 'row',
        flexShrink: 0,
        columnGap: 1,
        children: [
          color === undefined
            ? Text({ dimColor: true, size: 'caption', children: TASK_GLYPHS[g] })
            : Text({ color, size: 'caption', children: TASK_GLYPHS[g] }),
          Text({ dimColor: true, size: 'caption', children: `${n[g]} ${c.x.t(`group.${g}`)}` }),
        ],
      }),
    ];
  });
  const children = parts.length > 0 || !done ? parts : [Text({ dimColor: true, size: 'caption', children: c.x.t('plans.allDone') })];
  return Box({ key: `attention:${p.id}`, flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children });
}

/** The card of a plan; `below` is what the open card shows under its three lines. */
export function planCard(c: CardCtx, p: PlanView, below: readonly RenderElement[]): RenderElement {
  const { Box, Button, Text } = c.el;
  const second =
    p.error === undefined
      ? planBar(c.el, c.x, {
          key: `progress:${p.id}`,
          counts: countOf(p),
          done: p.done,
          total: p.total,
          pct: p.pct,
          text: progressText(p, c.x),
        })
      : Text({ key: `error-text:${p.id}`, color: 'error', wrap: 'wrap', children: `${ERROR_GLYPH} ${p.error}` });
  const actions = planActions({ el: c.el, x: c.x, agent: c.agent }, p);
  // A graphical surface draws the glyph alone, the words its accessible name; the terminal draws the label, so both.
  const more = Button({
    key: `menu:${p.id}`,
    plain: true,
    onPress: () => c.act((st) => toggleMenu(st, p.id)),
    ...(hasSvg(c.el)
      ? { label: c.x.t('panel.moreActions'), children: MORE_GLYPH }
      : { label: `${MORE_GLYPH} ${c.x.t('panel.moreActions')}` }),
  });
  const buttons =
    actions.asked.length > 0
      ? []
      : [Box({ flexDirection: 'row', alignItems: 'center', columnGap: 1, flexShrink: 0, children: [...actions.primary, more] })];
  // The attention starts from no width and grows into what the buttons leave, wrapping there, so a long one never pushes
  // the buttons to the next row; they wrap only when they alone are wider than the pane, and then to the right edge.
  const third = Box({
    key: `actions-line:${p.id}`,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    columnGap: 1,
    children: [Box({ width: 0, flexGrow: 1, flexShrink: 1, minWidth: 0, children: [attention(c, p)] }), ...buttons],
  });
  const under = actions.asked.length > 0 ? actions.asked : c.menuOpen ? actions.secondary : [];
  return card(c.el, {
    key: `plan:${p.id}`,
    ...(p.error === undefined ? {} : { borderColor: 'error' as const }),
    children: [head(c, p), second, third, ...under, ...below],
  });
}
