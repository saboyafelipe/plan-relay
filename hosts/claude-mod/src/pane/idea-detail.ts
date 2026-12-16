// An idea's detail, opened below its own line in Ideas: its slug and state, the whole title, the open questions or the plan
// it became, its file and the actions (Refine, Create tasks), whose confirmation opens inside the detail. Pressing the
// line again closes it; each line opens and closes its own, so several stay open side by side. The helpers the list
// shares with it (the slug, the questions text, the plan text and where it goes) live here too.
//
// Which details are open is the pane's, in `OpenIdeas`, not in the PanelState the VS Code panel shares: there the panel
// model keeps one open idea, and this pane keeps a set. An idea that leaves the reading leaves the set.
import type { Strings } from '@plan-relay/i18n';
import { goToIdeaPlan, ideaPlan, normalPath, type IdeaView, type PanelState, type PlanView } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { IDEA_GLYPHS } from './glyphs';
import { LIT_BACKGROUND } from './pieces';

/** The idea file name without the folders and without `.md`: the slug, which takes the place of the ID on the row. */
export function ideaSlug(id: string): string {
  return id.replace(/^.*[\\/]/, '').replace(/\.md$/i, '');
}

/** The open questions of an idea, in words; what the line says at its right edge while it has not become a plan. */
export function questionsText(n: number | null, x: Strings): string {
  if (n === null) return x.t('ideas.questionsUnknown');
  return n === 1 ? x.t('ideas.oneQuestion') : x.t('ideas.questions', n);
}

/** An idea that is still being worked on: it has open questions to say. A mapped or invalid one has none. */
export function isWorked(i: IdeaView): boolean {
  return i.status === 'open' || i.status === 'refining' || i.status === 'ready';
}

/** The plan name an idea became, as the line and the detail say it («→ plan»); `undefined` for an idea that is not mapped to one. */
export function planText(x: Strings, i: IdeaView): string | undefined {
  if (i.status !== 'mapped' || i.plan === undefined) return undefined;
  const path = normalPath(i.plan);
  return x.t('ideas.plan', path.slice(path.lastIndexOf('/') + 1));
}

/** Goes to Plans with the card of the plan `plan` open: what pressing a mapped idea's line does when that plan was read. */
export function goToPlan(plan: string): (s: PanelState) => PanelState {
  return (st) => goToIdeaPlan({ ...st, detail: undefined }, plan).state;
}

/** Whether the plan a mapped idea became is among those read, so there is somewhere to go. */
export function planWasRead(plans: readonly PlanView[], i: IdeaView): boolean {
  return i.status === 'mapped' && i.plan !== undefined && ideaPlan(plans, i.plan) !== undefined;
}

/**
 * The open details of one pane, by idea, and where the focus goes on the next draw: to the first action of a detail just
 * opened, or back to the line of one just closed. A draw takes the focus once (`drawn`).
 */
export class OpenIdeas {
  private readonly open = new Set<string>();
  private focus: { id: string; on: 'line' | 'detail' } | undefined;
  private readonly redraw: () => void;

  constructor(redraw: () => void = () => undefined) {
    this.redraw = redraw;
  }

  has(id: string): boolean {
    return this.open.has(id);
  }

  /** How many details are open. */
  get size(): number {
    return this.open.size;
  }

  /** Opens the detail of the idea `id` below its line, or closes it when open; the others stay as they are. */
  toggle(id: string): void {
    if (this.open.delete(id)) this.focus = { id, on: 'line' };
    else {
      this.open.add(id);
      this.focus = { id, on: 'detail' };
    }
    this.redraw();
  }

  /** A new reading: the details of ideas no longer in it close, with no focus handed back. */
  keep(ideas: readonly IdeaView[]): void {
    const present = new Set(ideas.map((i) => i.id));
    for (const id of [...this.open]) if (!present.has(id)) this.open.delete(id);
    if (this.focus !== undefined && !present.has(this.focus.id)) this.focus = undefined;
  }

  /** Whether the line of the idea `id` takes the focus on this draw: its detail was just closed. */
  focusLine(id: string): boolean {
    return this.focus?.on === 'line' && this.focus.id === id;
  }

  /** Whether the detail of the idea `id` takes the focus on this draw: it was just opened. */
  focusDetail(id: string): boolean {
    return this.focus?.on === 'detail' && this.focus.id === id;
  }

  /** A draw is over: the focus was handed, once. */
  drawn(): void {
    this.focus = undefined;
  }
}

/**
 * The detail of the idea `i`, a block below its line: the lit background, with the slug and state, the title whole, what
 * the idea says (its open questions, or the plan it became), its file and the `footer` of actions.
 */
export function ideaDetail(el: Elements, i: IdeaView, x: Strings, footer: readonly RenderElement[]): RenderElement {
  const { Box, Text } = el;
  const state = x.t(`ideas.state-${i.status}`);
  // A mapped idea opens its detail only when its plan was not read (else its line goes there): the name stays as text.
  const plan = planText(x, i);
  const said = isWorked(i)
    ? Text({ key: `idea-said:${i.id}`, wrap: 'wrap', children: questionsText(i.questions, x) })
    : plan === undefined
      ? undefined
      : Text({ key: `plan-name:${i.id}`, dimColor: true, children: plan });
  return Box({
    key: `idea-detail:${i.id}`,
    flexDirection: 'column',
    rowGap: 1,
    backgroundColor: LIT_BACKGROUND,
    paddingX: 'sm',
    children: [
      Text({
        key: `idea-head:${i.id}`,
        dimColor: true,
        size: 'caption',
        wrap: 'wrap',
        children: `${IDEA_GLYPHS[i.status]} ${ideaSlug(i.id)} · ${state}`,
      }),
      Text({ key: `idea-title:${i.id}`, wrap: 'wrap', children: i.title }),
      ...(said ? [said] : []),
      Text({ key: `idea-file:${i.id}`, dimColor: true, size: 'caption', wrap: 'wrap', children: `${x.t('detail.file')}: ${i.id}` }),
      ...footer,
    ],
  });
}
