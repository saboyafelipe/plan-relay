// An idea's detail: its slug and state, title, the open questions or the plan it became, its file and the actions, with «Back»,
// which has the focus when the detail opens and hands it to the idea's row when the list comes back. The helpers the list
// shares with it (the slug, the questions text, the plan link) live here too.
import type { Strings } from '@plan-relay/i18n';
import { goToIdeaPlan, ideaPlan, normalPath, type IdeaView, type PlanView } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { focusReturn } from './confirm';
import { IDEA_GLYPHS } from './glyphs';
import type { Act } from './now';

/** The idea file name without the folders and without `.md`: the slug, which takes the place of the ID on the row. */
export function ideaSlug(id: string): string {
  return id.replace(/^.*[\\/]/, '').replace(/\.md$/i, '');
}

/** The open questions of an idea, in words; the subline of those that have not become a plan yet. */
export function questionsText(n: number | null, x: Strings): string {
  if (n === null) return x.t('ideas.questionsUnknown');
  return n === 1 ? x.t('ideas.oneQuestion') : x.t('ideas.questions', n);
}

/** An idea that is still being worked on: it has open questions to say. A mapped or invalid one has none. */
export function isWorked(i: IdeaView): boolean {
  return i.status === 'open' || i.status === 'refining' || i.status === 'ready';
}

/** What the plan link of a mapped idea needs: the elements, the strings, how to act and the plans read. */
export interface LinkCtx {
  el: Elements;
  x: Strings;
  act: Act;
  plans: readonly PlanView[];
}

/**
 * The «→ plan» of a mapped idea: a Button that goes to Plans with that plan's card open. A plan that was not among those
 * read stays as text, since there is nowhere to go. An idea with no plan has none.
 */
export function planLink(c: LinkCtx, i: IdeaView): RenderElement | undefined {
  if (i.status !== 'mapped' || i.plan === undefined) return undefined;
  const path = normalPath(i.plan);
  const text = c.x.t('ideas.plan', path.slice(path.lastIndexOf('/') + 1));
  const plan = i.plan;
  if (ideaPlan(c.plans, plan) === undefined) return c.el.Text({ key: `plan-name:${i.id}`, dimColor: true, children: text });
  return c.el.Button({
    key: `idea-plan:${i.id}`,
    label: text,
    onPress: () => c.act((st) => goToIdeaPlan({ ...st, detail: undefined }, plan).state),
  });
}

/** The row to hand the focus to when the list is drawn next: set by «Back», taken (once) by the list. */
let focusBack: string | undefined;

/** The idea whose row takes the focus on this draw, if any; asking clears it, so only one draw has it. */
export function takeFocusBack(): string | undefined {
  const id = focusBack;
  focusBack = undefined;
  return id;
}

/**
 * The detail of the idea `i`, with «Back» and the `footer` of actions after the file. «Back» takes the focus when the
 * detail opens, but not on the draw that hands it back to the button a confirmation was asked from.
 */
export function ideaDetailBody(
  el: Elements,
  plans: readonly PlanView[],
  i: IdeaView,
  x: Strings,
  act: Act,
  footer: readonly RenderElement[],
): RenderElement {
  const { Box, Button, Text } = el;
  const ctx: LinkCtx = { el, x, act, plans };
  const state = x.t(`ideas.state-${i.status}`);
  const said = isWorked(i) ? Text({ key: 'idea-said', wrap: 'wrap', children: questionsText(i.questions, x) }) : planLink(ctx, i);
  return Box({
    key: 'idea-detail',
    flexDirection: 'column',
    children: [
      Button({
        key: 'back',
        label: x.t('giveup.back'),
        ...(focusReturn() === undefined ? { autoFocus: true as const } : {}),
        onPress: () => {
          focusBack = i.id;
          act((st) => ({ ...st, detail: undefined }));
        },
      }),
      Text({ key: 'idea-head', bold: true, children: `${IDEA_GLYPHS[i.status]} ${ideaSlug(i.id)} · ${state}` }),
      Text({ key: 'idea-title', wrap: 'wrap', children: i.title }),
      ...(said ? [said] : []),
      Text({ key: 'idea-file', dimColor: true, wrap: 'wrap', children: `${x.t('detail.file')}: ${i.id}` }),
      ...footer,
    ],
  });
}
