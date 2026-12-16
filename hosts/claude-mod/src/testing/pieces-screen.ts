// The pieces screen: a fixed tree with each piece of the pane (pieces.ts) in its states, built with the elements it is
// given. The preview shows it at `/?screen=pieces` and photographs it; the tests check it as they check the pane.
import { stringsFor } from '@plan-relay/i18n';
import { STATE_ORDER } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { stateLine } from '../pane/action-state';
import { confirmBlock } from '../pane/confirm';
import { TASK_COLORS, TASK_GLYPHS } from '../pane/glyphs';
import { answerRow, card, reasonField, sectionRow, taskLine } from '../pane/pieces';
import { phaseRing, planBar, ringFigure } from '../pane/progress';

const LONG_TITLE = 'A task whose title is far too long to fit on one line of the pane, so it is cut with an ellipsis at the end';

/** The plan bars of the screen: nothing done, part done with every colored state, everything done. */
const BARS = [
  { key: 'none', counts: { available: 3, draft: 2 }, done: 0, total: 5, pct: 0 },
  { key: 'part', counts: { done: 8, 'in-progress': 2, owner: 3, blocked: 3, available: 2 }, done: 8, total: 18, pct: 44 },
  { key: 'all', counts: { done: 12 }, done: 12, total: 12, pct: 100 },
] as const;

/** The phase rings of the screen, with the glyph a phase shows today at each point. */
const RINGS = [
  { key: 'none', done: 0, total: 5, glyph: TASK_GLYPHS.available },
  { key: 'part', done: 2, total: 4, glyph: TASK_GLYPHS['in-progress'] },
  { key: 'all', done: 6, total: 6, glyph: TASK_GLYPHS.done },
] as const;

/** The tree of the screen; `press` hears the key of every Button pressed. */
export function piecesScreen(el: Elements, press: (key: string) => void): RenderElement {
  const { Box, Text } = el;
  const x = stringsFor('en');
  const on = (key: string) => () => press(key);
  const ctx = { el, x, agent: { redraw: () => undefined } };
  const heading = (key: string, text: string) => Text({ key, weight: 'semibold', size: 'footnote', dimColor: true, children: text });
  const lines = STATE_ORDER.map((g, i) => {
    const color = TASK_COLORS[g];
    return taskLine(el, {
      key: `task:${g}`,
      glyph: TASK_GLYPHS[g],
      ...(color === undefined ? {} : { glyphColor: color }),
      id: `F1-0${i + 1}`,
      title: `A task ${x.t(`group.${g}`).toLowerCase()}`,
      right: x.t(`group.${g}`),
      onPress: on(`task:${g}`),
    });
  });
  return Box({
    key: 'pieces',
    flexDirection: 'column',
    gap: 'sm',
    width: '100%',
    children: [
      heading('h-empty', 'Card, empty'),
      card(el, { key: 'card:empty', children: [] }),
      heading('h-rows', 'Card with sections and task lines'),
      card(el, {
        key: 'card:rows',
        children: [
          Text({ key: 'card-title', weight: 'semibold', children: 'recipes' }),
          sectionRow(el, {
            key: 'section:open',
            open: true,
            title: 'Phase 1 · Base',
            lead: ringFigure(el, x, { done: 3, total: 12, glyph: TASK_GLYPHS['in-progress'] }),
            count: '3/12',
            onPress: on('section:open'),
          }),
          ...lines,
          taskLine(el, {
            key: 'task:long',
            glyph: TASK_GLYPHS.available,
            id: 'F1-10',
            title: LONG_TITLE,
            right: '12 min',
            onPress: on('task:long'),
          }),
          taskLine(el, {
            key: 'task:subtask',
            glyph: TASK_GLYPHS['in-progress'],
            glyphColor: 'suggestion',
            id: 'F1-10.1',
            title: 'A subtask, one level in',
            right: '3 min',
            depth: 1,
            onPress: on('task:subtask'),
          }),
          taskLine(el, {
            key: 'task:reveal',
            glyph: TASK_GLYPHS.owner,
            glyphColor: 'warning',
            id: 'F1-11',
            title: 'Point at this line: it lights and shows «Open ›»',
            right: 'yours',
            reveal: 'Open ›',
            onPress: on('task:reveal'),
          }),
          sectionRow(el, {
            key: 'section:closed',
            open: false,
            title: 'Phase 2 · Table',
            lead: ringFigure(el, x, { done: 0, total: 4, glyph: TASK_GLYPHS.available }),
            count: '0/4',
            onPress: on('section:closed'),
          }),
        ],
      }),
      heading('h-warn', 'Card with a warning border'),
      card(el, {
        key: 'card:warn',
        borderColor: 'error',
        children: [
          sectionRow(el, { key: 'section:warn', open: false, title: 'Phase 3 · Clean up', count: '1/1', onPress: on('section:warn') }),
        ],
      }),
      heading('h-bar', 'Plan progress: none, part and all done'),
      ...BARS.map((b) => planBar(el, x, { ...b, key: `bar:${b.key}`, text: x.t('panel.progress', b.pct, b.done, b.total) })),
      heading('h-ring', 'Phase progress: none, part and all done'),
      ...RINGS.map((r) => phaseRing(el, x, { ...r, key: `ring:${r.key}` })),
      heading('h-answer', 'Answer line of a decision card: Select, reason and button, one row that wraps'),
      card(el, {
        key: 'card:answer',
        children: [
          Text({ key: 'answer-title', weight: 'semibold', children: 'F0-03 · Serve' }),
          answerRow(el, {
            key: 'answer-row',
            select: {
              key: 'answer-select',
              options: [
                { value: 'hot', label: 'Hot (recommended)' },
                { value: 'cold', label: 'Cold' },
              ],
              value: 'hot',
              onSelect: () => undefined,
            },
            input: { key: 'answer-reason', placeholder: 'Reason (optional)', value: '', onSubmit: () => undefined },
            button: { key: 'answer-send', label: 'Answer…', onPress: on('answer-send') },
          }),
        ],
      }),
      heading('h-state', 'State of an action, in place of the row of buttons: queued, sent and dropped'),
      card(el, {
        key: 'card:state',
        children: [
          stateLine(el, x, 'piece-queued', { kind: 'queued' }, on('action-state-dismiss:queued'), 'dismiss:queued'),
          stateLine(el, x, 'piece-sent', { kind: 'sent' }, on('action-state-dismiss:sent'), 'dismiss:sent'),
          stateLine(
            el,
            x,
            'piece-dropped',
            { kind: 'dropped', reason: 'no session is open' },
            on('action-state-dismiss:dropped'),
            'dismiss:dropped',
          ),
        ],
      }),
      heading('h-confirm', 'Confirmation, in place of a row of buttons'),
      confirmBlock(
        ctx,
        {
          key: 'piece-answer',
          text: x.t('inbox.confirmAnswer', 'F0-01'),
          detail: x.t('inbox.confirmDetail'),
          command: '/plan-relay:plan recipes F0-01 answer: SQLite',
          confirm: x.t('inbox.confirmSend'),
          origin: 'piece-answer',
          keepOpen: true,
          onConfirm: on('confirm-ok:piece-answer'),
        },
        on('confirm-back:piece-answer'),
      ),
      heading('h-confirm-danger', 'Confirmation that destroys, with a reason'),
      confirmBlock(
        ctx,
        {
          key: 'piece-giveup',
          text: 'Giving up F1-02 abandons 2 tasks',
          detail: x.t('giveup.after', 'F1-02'),
          confirm: x.t('giveup.button', 2),
          origin: 'piece-giveup',
          destructive: true,
          ownFocus: true,
          keepOpen: true,
          ready: () => false,
          rows: () =>
            reasonField(el, {
              key: 'piece-reason',
              label: x.t('giveup.reasonQuestion', 'F1-02'),
              question: x.t('giveup.reasonPrompt', 'F1-02'),
              questionKey: 'piece-reason-question',
              placeholder: x.t('giveup.reasonPlaceholder'),
              value: '',
              onSubmit: () => undefined,
            }),
          onConfirm: on('confirm-ok:piece-giveup'),
        },
        on('confirm-back:piece-giveup'),
      ),
    ],
  });
}
