// The Inbox tab's body: the `decision` and `human` tasks waiting on the owner, of every plan read. A summary line, then
// a card per task with its glyph, ID and title, its plan and type, and what it asks: a decision's prompt, its options
// with the recommended one said in words, and the recommendation; a human task's steps and its checklist with the
// progress. A plan whose inbox could not be read shows its error and the others their cards. Each card ends with its
// answer (`inbox-actions.ts`), which the agent records. The view models are the panel's (`ownerInboxView`,
// `inboxSummaryText`), only the drawing is this mod's.
import type { Strings } from '@plan-relay/i18n';
import {
  inboxSummaryText,
  type InboxDecisionOptionView,
  type InboxDecisionView,
  type InboxHumanView,
  type InboxTaskView,
  type OwnerInboxView,
} from '@plan-relay/panel/model';
import type { InboxMessage } from '../data/inbox';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { ERROR_GLYPH, TASK_GLYPHS } from './glyphs';
import { decisionAnswer, humanAnswer } from './inbox-actions';

function optionText(o: InboxDecisionOptionView, x: Strings): string {
  const head = `${o.label}${o.recommended ? ` (${x.t('inbox.recommended')})` : ''}`;
  const parts = [
    ...(o.description && o.description !== o.label ? [`${head} — ${o.description}`] : [head]),
    ...(o.cost ? [x.t('inbox.cost', o.cost)] : []),
    ...(o.consequence ? [x.t('inbox.consequence', o.consequence)] : []),
  ];
  return parts.join(' · ');
}

function decisionRows(el: Elements, key: string, t: InboxTaskView, d: InboxDecisionView, x: Strings): RenderElement[] {
  const { Text } = el;
  // With no goal and no «Waiting on owner», the prompt is the heading: the card's title already says it.
  const prompt =
    d.prompt && d.prompt !== t.title && d.prompt !== `${t.id} - ${t.title}`
      ? [Text({ key: `inbox-prompt:${key}`, wrap: 'wrap', children: d.prompt })]
      : [];
  const options =
    d.options.length === 0
      ? [Text({ key: `inbox-no-options:${key}`, dimColor: true, children: x.t('inbox.noOptions') })]
      : d.options.map((o) => Text({ key: `inbox-option:${key}:${o.id}`, wrap: 'wrap', children: optionText(o, x) }));
  const recommendation = d.recommendation
    ? [Text({ key: `inbox-recommendation:${key}`, wrap: 'wrap', children: x.t('inbox.recommendation', d.recommendation) })]
    : [];
  return [...prompt, ...options, ...recommendation];
}

function humanRows(el: Elements, key: string, h: InboxHumanView, x: Strings): RenderElement[] {
  const { Box, Text } = el;
  const goal = h.goal ? [Text({ key: `inbox-goal:${key}`, wrap: 'wrap', children: h.goal })] : [];
  const steps =
    h.steps.length === 0
      ? []
      : [
          Box({
            key: `inbox-steps:${key}`,
            flexDirection: 'column',
            children: [
              Text({ key: `inbox-steps-title:${key}`, bold: true, children: x.t('inbox.steps') }),
              ...h.steps.map((step, i) => Text({ key: `inbox-step:${key}:${i}`, wrap: 'wrap', children: `${i + 1}. ${step}` })),
            ],
          }),
        ];
  const checklist =
    h.totalCount === 0
      ? []
      : [
          Text({ key: `inbox-progress:${key}`, bold: true, children: `${x.t('inbox.checklist')} · ${h.progressLabel}` }),
          ...h.checklist.map((c) =>
            Text({
              key: `inbox-check:${key}:${c.index}`,
              wrap: 'wrap',
              ...(c.checked ? { dimColor: true } : {}),
              children: `${c.indented ? '  ' : ''}[${c.checked ? 'x' : ' '}] ${c.text}`,
            }),
          ),
        ];
  return [...goal, ...steps, ...checklist];
}

function card(el: Elements, plan: OwnerInboxView, t: InboxTaskView, x: Strings, agent: Agent): RenderElement {
  const { Box, Text } = el;
  const c = { el, x, agent };
  const key = `${plan.planId}:${t.id}`;
  const glyph = TASK_GLYPHS[t.inProgress ? 'in-progress' : 'owner'];
  const kind = x.t(t.kind === 'decision' ? 'inbox.kindDecision' : 'inbox.kindHuman');
  const where = [plan.planName, kind, ...(t.inProgress ? [x.t('group.in-progress')] : [])].join(' · ');
  return Box({
    key: `inbox-card:${key}`,
    flexDirection: 'column',
    marginTop: 1,
    children: [
      Text({ key: `inbox-title:${key}`, bold: true, wrap: 'wrap', children: `${glyph} ${t.id} ${t.title}` }),
      Text({ key: `inbox-where:${key}`, dimColor: true, children: where }),
      ...(t.decision ? [...decisionRows(el, key, t, t.decision, x), ...decisionAnswer(c, plan.planName, key, t, t.decision)] : []),
      ...(t.human ? [...humanRows(el, key, t.human, x), ...humanAnswer(c, plan.planName, key, t)] : []),
    ],
  });
}

/** The body of the Inbox tab, with the answers of its cards; before the first read, nothing. */
export function inboxBody(el: Elements, inbox: InboxMessage | undefined, x: Strings, agent: Agent): RenderElement {
  const { Box, Text } = el;
  if (inbox === undefined) return Box({ key: 'inbox', flexDirection: 'column', children: [] });
  const summary = Text({ key: 'inbox-summary', children: inboxSummaryText(inbox, x) });
  const errors = inbox.errors.map((e) =>
    Text({ key: `inbox-error:${e.id}`, color: 'error', wrap: 'wrap', children: `${ERROR_GLYPH} ${e.name}: ${e.error}` }),
  );
  const cards = inbox.views.flatMap((plan) => plan.items.map((t) => card(el, plan, t, x, agent)));
  return Box({ key: 'inbox', flexDirection: 'column', children: [summary, ...errors, ...cards] });
}
