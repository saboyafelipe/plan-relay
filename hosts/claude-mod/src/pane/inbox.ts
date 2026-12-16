// «Waiting on you», the top of the Now tab: the `decision` and `human` tasks waiting on the owner, of every plan read, a
// card each. A heading with the total at the right edge; a plan whose inbox could not be read shows its error and the
// others their cards. Only the first card is open at first; the others are one line each (the mark, the glyph, the ID,
// the title cut on one line, and the type or the checklist's progress at the right), and each line opens and closes its
// own card without closing the others. Which cards were opened or closed lives in the module, like the answers being
// typed, and is forgotten when a read changes the list. An open card says what the task asks: the goal cut at two lines,
// a decision's options as Markdown with the recommended one marked and the recommendation, a human task's steps and its
// checklist; then its answer (`inbox-actions.ts`), which the agent records, and the way to the task's row in Plans. The
// view models are the panel's (`ownerInboxView`), only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  goToTask,
  type InboxDecisionOptionView,
  type InboxDecisionView,
  type InboxHumanView,
  type InboxTaskView,
  type OwnerInboxView,
  type PanelState,
} from '@plan-relay/panel/model';
import type { InboxMessage } from '../data/inbox';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { CLOSED_MARK, ERROR_GLYPH, OPEN_MARK, TASK_GLYPHS } from './glyphs';
import { decisionAnswer, humanAnswer } from './inbox-actions';
import type { Act } from './now';
import { card as cardBox, taskLine } from './pieces';

/** The rows of a goal or a prompt: the rest is in the plan's tree. */
const GOAL_LINES = 2;

/** The cards opened or closed by a press, by card key; a card left out is open only if it is the first. */
const toggled = new Map<string, boolean>();
/** The cards of the last draw, in order: a read that changes them forgets what was toggled. */
let listSeen = '';

/** Forgets which cards were opened or closed: for a test that starts clean. */
export function forgetOpenCards(): void {
  toggled.clear();
  listSeen = '';
}

interface Ctx {
  el: Elements;
  s: PanelState;
  x: Strings;
  agent: Agent;
  act: Act;
}

/** Whether the label only numbers the option — `(a)`, `Option B`, `C`, `2` — so its name is the description's. */
function isBareId(label: string): boolean {
  return /^(?:\([a-z0-9]{1,3}\)|(?:option|opção)[ \t][a-z0-9]{1,3}|[a-z]|\d{1,3})$/i.test(label.trim());
}

function optionText(o: InboxDecisionOptionView, x: Strings): string {
  const mark = o.recommended ? '★ ' : '';
  const tag = o.recommended ? ` (${x.t('inbox.recommended')})` : '';
  const hasDescription = o.description !== '' && o.description !== o.label;
  let head = `${mark}**${o.label}**${tag}`;
  let rest = hasDescription ? o.description : '';
  if (hasDescription && isBareId(o.label)) {
    // The name is what comes before the first « — » of the description; the rest explains it.
    const at = o.description.indexOf(' — ');
    const name = at < 0 ? o.description : o.description.slice(0, at);
    head = `${mark}${o.label} **${name}**${tag}`;
    rest = at < 0 ? '' : o.description.slice(at + 3);
  }
  const parts = [
    rest ? `${head} — ${rest}` : head,
    ...(o.cost ? [x.t('inbox.cost', o.cost)] : []),
    ...(o.consequence ? [x.t('inbox.consequence', o.consequence)] : []),
  ];
  return parts.join(' · ');
}

function goal(el: Elements, key: string, text: string): RenderElement {
  return el.Text({ key, wrap: 'wrap', maxLines: GOAL_LINES, children: text });
}

function decisionRows(el: Elements, key: string, t: InboxTaskView, d: InboxDecisionView, x: Strings): RenderElement[] {
  const { Markdown, Text } = el;
  // With no goal and no «Waiting on owner», the prompt is the heading: the card's title already says it.
  const prompt = d.prompt && d.prompt !== t.title && d.prompt !== `${t.id} - ${t.title}` ? [goal(el, `inbox-prompt:${key}`, d.prompt)] : [];
  const options =
    d.options.length === 0
      ? [Text({ key: `inbox-no-options:${key}`, dimColor: true, size: 'caption', children: x.t('inbox.noOptions') })]
      : [
          Text({ key: `inbox-options:${key}`, dimColor: true, size: 'caption', children: x.t('inbox.options') }),
          ...d.options.map((o) => Markdown({ key: `inbox-option:${key}:${o.id}`, text: optionText(o, x) })),
        ];
  const recommendation = d.recommendation
    ? [
        Text({
          key: `inbox-recommendation:${key}`,
          dimColor: true,
          size: 'caption',
          wrap: 'wrap',
          children: x.t('inbox.recommendation', d.recommendation),
        }),
      ]
    : [];
  return [...prompt, ...options, ...recommendation];
}

/** A step as a numbered item; the lines of its code block hang under the item, as Markdown wants them. */
function numbered(step: string, i: number): string {
  const [first = '', ...block] = step.split('\n');
  return [`${i + 1}. ${first}`, ...block.map((l) => `   ${l}`)].join('\n');
}

function humanRows(el: Elements, key: string, h: InboxHumanView): RenderElement[] {
  const { Box, Markdown } = el;
  const goalRow = h.goal ? [goal(el, `inbox-goal:${key}`, h.goal)] : [];
  const steps = h.steps.length === 0 ? [] : [Markdown({ key: `inbox-steps:${key}`, text: h.steps.map(numbered).join('\n') })];
  // One line per item, the box as a character, so the state never rests on the color.
  const checklist = h.checklist.map((c) =>
    Markdown({
      key: `inbox-check:${key}:${c.index}`,
      ...(c.checked ? { dimColor: true } : {}),
      text: `${c.indented ? '  ' : ''}${c.checked ? '☑' : '☐'} ${c.text}`,
    }),
  );
  // One block for the whole list, so the card's gap between blocks does not spread its items apart.
  const list = checklist.length === 0 ? [] : [Box({ key: `inbox-checklist:${key}`, flexDirection: 'column', children: checklist })];
  return [...goalRow, ...steps, ...list];
}

/** What the line says at its right edge: the type, or the checklist's progress. */
function rightOf(t: InboxTaskView, x: Strings): string {
  if (t.kind === 'decision') return x.t('inbox.kindDecision');
  const h = t.human;
  return h && h.totalCount > 0 ? x.t('inbox.checklistCount', h.checkedCount, h.totalCount) : x.t('inbox.kindHuman');
}

function phaseTitle(s: PanelState, plan: OwnerInboxView, t: InboxTaskView): string {
  const p = s.last?.plans.find((k) => k.id === plan.planId);
  return p?.phases.find((f) => f.dir === t.phase)?.title ?? t.phase;
}

function waitingCard(c: Ctx, plan: OwnerInboxView, t: InboxTaskView, open: boolean): RenderElement {
  const { el, x, agent, act } = c;
  const { Box, Button, Text } = el;
  const key = `${plan.planId}:${t.id}`;
  const head = taskLine(el, {
    key: `inbox-line:${key}`,
    mark: open ? OPEN_MARK : CLOSED_MARK,
    glyph: TASK_GLYPHS.owner,
    glyphColor: 'warning',
    id: t.id,
    title: t.title,
    right: rightOf(t, x),
    ...(open && t.kind === 'decision' ? { rightColor: 'warning' as const } : {}),
    onPress: () => {
      toggled.set(key, !open);
      agent.redraw();
    },
  });
  if (!open) return cardBox(el, { key: `inbox-card:${key}`, children: [head] });
  const where = [plan.planName, phaseTitle(c.s, plan, t), ...(t.inProgress ? [x.t('group.in-progress')] : [])].join(' · ');
  const ctx = { el, x, agent };
  const decision = t.decision
    ? [...decisionRows(el, key, t, t.decision, x), ...decisionAnswer(ctx, plan.planName, key, t, t.decision)]
    : [];
  const human = t.human ? [...humanRows(el, key, t.human), ...humanAnswer(ctx, plan.planName, key, t)] : [];
  const body = [...decision, ...human];
  const see = Box({
    key: `inbox-see-row:${key}`,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    children: [
      Button({
        key: `inbox-see:${key}`,
        plain: true,
        label: x.t('inbox.seeInPlan'),
        onPress: () => act((st) => goToTask(st, { plan: plan.planId, id: t.id }).state),
      }),
    ],
  });
  return cardBox(el, {
    key: `inbox-card:${key}`,
    children: [
      head,
      Text({ key: `inbox-where:${key}`, dimColor: true, size: 'caption', children: where }),
      Box({ key: `inbox-body:${key}`, flexDirection: 'column', rowGap: 1, marginTop: 1, children: body }),
      see,
    ],
  });
}

/** «Waiting on you», with the answers of its cards; before the first read, or with nothing waiting, nothing. */
export function waitingSection(
  el: Elements,
  s: PanelState,
  inbox: InboxMessage | undefined,
  x: Strings,
  agent: Agent,
  act: Act,
): RenderElement {
  const { Box, Text } = el;
  if (inbox === undefined || (inbox.total === 0 && inbox.errors.length === 0))
    return Box({ key: 'inbox', flexDirection: 'column', children: [] });
  const items = inbox.views.flatMap((plan) => plan.items.map((t) => ({ plan, t, key: `${plan.planId}:${t.id}` })));
  const list = items.map((i) => i.key).join('\n');
  if (list !== listSeen) {
    toggled.clear();
    listSeen = list;
  }
  const c: Ctx = { el, s, x, agent, act };
  const title = Box({
    key: 'inbox-head',
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    children: [
      Box({
        flexGrow: 1,
        flexShrink: 1,
        children: [Text({ key: 'inbox-title', size: 'heading', bold: true, children: x.t('inbox.waitingTitle') })],
      }),
      Box({ flexShrink: 0, children: [Text({ key: 'inbox-count', dimColor: true, tabular: true, children: String(inbox.total) })] }),
    ],
  });
  const errors = inbox.errors.map((e) =>
    Text({ key: `inbox-error:${e.id}`, color: 'error', wrap: 'wrap', children: `${ERROR_GLYPH} ${e.name}: ${e.error}` }),
  );
  const cards = items.map((i, n) => waitingCard(c, i.plan, i.t, toggled.get(i.key) ?? n === 0));
  return Box({ key: 'inbox', flexDirection: 'column', rowGap: 1, children: [title, ...errors, ...cards] });
}
