// The answers of the cards that wait on the owner. A decision's card gets the answer line: a Select of its options (the
// recommended one chosen and said in words) with «Other» last, an Input for an optional reason, and «Answer…» as the
// primary, with an Input for the owner's own decision when «Other» is chosen or no option was prepared (under the Select
// on a graphical surface, above the line in the terminal); a human
// task's card gets «Mark as done…» as the primary at the right edge, with «Full steps ›» at its left on the Desktop,
// which asks the agent for the screen of the task's whole steps. Each answer opens the inline
// confirmation in the card, in place of the fields and the button, with the exact command it will send, and «Send» runs the plan skill with the answer after the ID through
// `$.command.run`: the agent records it by the plan's rules and closes the task. The mod writes no file of the plan. What
// was typed lives in the module, by card, like the confirmation, and is cleared once sent.
import { inboxAnswerPrompt, type InboxAnswer, type InboxDecisionView, type InboxTaskView } from '@plan-relay/panel/model';
import { isValidReason } from '@plan-relay/reader';
import { askScreen, sendAnswer } from '../actions/prompt';
import type { RenderElement } from '../mod-api';
import type { ActionCtx } from './actions';
import { reporter, stateRows } from './action-state';
import { actionsOrConfirmation, askConfirmation, focusReturn } from './confirm';
import { notifier } from './notice';
import { answerRow, fieldProps } from './pieces';
import { hasSvg } from './progress';

/** The Select value of «Other»: never an option's id, which is a slug. */
const OTHER = ':other';

interface Answer {
  choice: string;
  custom: string;
  reason: string;
}

const answers = new Map<string, Answer>();

/** Drops every answer being typed: for a test that starts clean. */
export function forgetAnswers(): void {
  answers.clear();
}

/** The answer being typed on the card of `key`, kept from draw to draw; a new one chooses the recommended option. */
function answerOf(key: string, d: InboxDecisionView): Answer {
  let a = answers.get(key);
  if (a === undefined) {
    const chosen = d.options.find((o) => o.recommended) ?? d.options[0];
    a = { choice: chosen?.id ?? OTHER, custom: '', reason: '' };
    answers.set(key, a);
  }
  return a;
}

/** The confirmation of an answer, with the command as it will run; «Send» runs it, then `sent` clears what was typed. */
function confirmAnswer(c: ActionCtx, plan: string, t: InboxTaskView, origin: string, answer: InboxAnswer, sent: () => void): void {
  const { x, agent } = c;
  askConfirmation(
    {
      key: origin,
      text: x.t('done' in answer ? 'inbox.confirmDone' : 'inbox.confirmAnswer', t.id),
      detail: x.t('inbox.confirmDetail'),
      confirm: x.t('inbox.confirmSend'),
      origin,
      command: inboxAnswerPrompt(plan, t.id, answer, x.language),
      onConfirm: () => {
        sent();
        sendAnswer(agent.run, plan, t.id, answer, x, reporter(origin, agent.redraw));
      },
    },
    agent.redraw,
  );
}

/** The fields and «Answer…» of a decision's card; `plan` is the plan's folder name, `key` the card's. */
export function decisionAnswer(c: ActionCtx, plan: string, key: string, t: InboxTaskView, d: InboxDecisionView): RenderElement[] {
  const { el, x, agent } = c;
  const a = answerOf(key, d);
  // «Other», or a choice the plan read again no longer has: the owner's own words.
  const option = d.options.find((o) => o.id === a.choice);
  const other = option === undefined;
  const choice =
    d.options.length === 0
      ? undefined
      : {
          key: `inbox-choice:${key}`,
          label: x.t('inbox.answerChoice', t.id),
          options: [
            ...d.options.map((o) => ({ value: o.id, label: o.recommended ? `${o.label} (${x.t('inbox.recommended')})` : o.label })),
            { value: OTHER, label: x.t('inbox.answerOther') },
          ],
          value: other ? OTHER : a.choice,
          onSelect: (value: string) => {
            a.choice = value;
            agent.redraw();
          },
        };
  // The owner's own decision gets a line of its own: on a graphical surface inside the answer line, between the Select
  // and the reason; in the terminal, above the answer line.
  const graphic = hasSvg(el);
  const custom = other
    ? {
        key: `inbox-custom:${key}`,
        label: x.t('inbox.answerCustom', t.id),
        // The name in view too: in a card with no options, the field stands alone above the reason. A graphical
        // surface draws no label and gives the field a fixed width: a short placeholder.
        placeholder: graphic ? x.t('inbox.customPlaceholder') : x.t('inbox.answerCustom', t.id),
        value: a.custom,
        onInput: (value: string) => (a.custom = value),
        onSubmit: () => undefined,
      }
    : undefined;
  const reason = {
    key: `inbox-reason:${key}`,
    label: x.t('inbox.answerReason'),
    placeholder: x.t('inbox.reasonPlaceholder'),
    value: a.reason,
    onInput: (value: string) => (a.reason = value),
    // Enter in a field does not send: sending is only the button, after the confirmation.
    onSubmit: () => undefined,
  };
  const origin = `inbox-answer:${key}`;
  const press = () => {
    const notify = notifier(agent.redraw);
    notify(undefined);
    const picked = option ? option.label : a.custom.trim();
    if (picked === '') return notify(x.t('inbox.invalidChoice'));
    if (a.reason.trim() !== '' && !isValidReason(a.reason)) return notify(x.t('inbox.invalidReason'));
    const answer: InboxAnswer = a.reason.trim() === '' ? { choice: picked } : { choice: picked, reason: a.reason };
    confirmAnswer(c, plan, t, origin, answer, () => answers.delete(key));
  };
  // The confirmation takes the place of the fields too: what it sends was read from them on the press.
  const shown = stateRows(c, [origin]);
  if (shown.length > 0) return shown;
  const row = answerRow(el, {
    key: `inbox-answer-row:${key}`,
    ...(choice === undefined ? {} : { select: choice }),
    ...(custom !== undefined && graphic ? { custom } : {}),
    input: reason,
    button: { key: origin, label: x.t('inbox.answerButton'), autoFocus: focusReturn() === origin, onPress: press },
  });
  const above = custom !== undefined && !graphic ? [el.Input(fieldProps(el, custom))] : [];
  return actionsOrConfirmation(c, [origin], [...above, row]);
}

/**
 * «Mark as done…» of a human task's card and, on the Desktop (the surface that draws the screens), «Full steps ›» at its
 * left, which asks the agent for the screen with the task's whole steps and checklist. The state of either takes the place
 * of the row.
 */
export function humanAnswer(c: ActionCtx, plan: string, key: string, t: InboxTaskView): RenderElement[] {
  const origin = `inbox-done:${key}`;
  const steps = `inbox-full-steps:${key}`;
  const press = () => {
    notifier(c.agent.redraw)(undefined);
    confirmAnswer(c, plan, t, origin, { done: true }, () => undefined);
  };
  const shown = stateRows(c, [origin, steps]);
  if (shown.length > 0) return shown;
  const fullSteps =
    c.agent.surface === 'desktop'
      ? [
          c.el.Button({
            key: steps,
            label: c.x.t('inbox.fullSteps'),
            ...(focusReturn() === steps ? { autoFocus: true as const } : {}),
            onPress: () => askScreen(c.agent.submit, 'human-task', plan, c.x, reporter(steps, c.agent.redraw), t.id),
          }),
        ]
      : [];
  const row = c.el.Box({
    key: `inbox-done-row:${key}`,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    columnGap: 1,
    children: [
      ...fullSteps,
      c.el.Button({
        key: origin,
        label: c.x.t('inbox.doneButton'),
        variant: 'primary',
        ...(focusReturn() === origin ? { autoFocus: true as const } : {}),
        onPress: press,
      }),
    ],
  });
  return actionsOrConfirmation(c, [origin], [row]);
}
