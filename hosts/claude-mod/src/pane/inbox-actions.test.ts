// The inbox answers as the person meets them: the choice, the reason and the button on a decision's card, «Mark as done»
// on a human task's, the inline confirmation with the exact command, and every way it ends: «Go back», a choice or a
// reason refused before it opens, the command sent, and a command that could not run. The mod writes no file.
import { stringsFor } from '@plan-relay/i18n';
import { parseOwnerTask } from '@plan-relay/reader';
import { screenPrompt } from '@plan-relay/panel/model';
import type { CommandRunArgs, PromptSubmitArgs } from '../mod-api';
import { inboxMessage, type PlanInbox } from '../data/inbox';
import { actionProblems, themeProblems } from '../testing/a11y';
import { fakeAgent } from '../testing/agent';
import { settle } from '../testing/clock';
import { byKey, byType, fakeElements, isInside, nodeOf, press, terminalElements, textOf, walk, type UiNode } from '../testing/ui';
import { dropConfirmation } from './confirm';
import { forgetOpenCards } from './inbox';
import { forgetAnswers } from './inbox-actions';
import { clearActionState, DROPPED_GLYPH, SENT_GLYPH } from './action-state';
import { clearNotice } from './notice';
import { shell, type ShellActions } from './shell';
import { PaneStates } from './state';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';

const DECISION =
  'Status: ready\nType: decision\nTrack: base\n\n# F0-01 - Pick the store\n\n## Goal\n\nWhere the data lives.\n\n## Options\n\n- **SQLite**: one file.\n- **Postgres** (recommended): a server.\n';
const HUMAN = 'Status: ready\nType: human\nTrack: base\n\n# F0-02 - Create the keys\n\n## Done when\n\n- [ ] Key made\n';
const BARE = 'Status: in-progress\nType: decision\nTrack: base\n\n# F0-03 - Name it\n';

const CARD = `${ALPHA}:F0-01`;

function setUp({
  fails,
  surface = 'terminal',
  graphic = true,
}: { fails?: Error; surface?: 'desktop' | 'terminal'; graphic?: boolean } = {}) {
  dropConfirmation();
  clearNotice();
  clearActionState();
  forgetAnswers();
  forgetOpenCards();
  const runs: CommandRunArgs[] = [];
  const submits: PromptSubmitArgs[] = [];
  const panes = new PaneStates({ invalidate: () => undefined, persist: () => undefined });
  panes.selectTab('p', 'now');
  const inboxes: PlanInbox[] = [
    {
      name: 'alpha',
      folder: ALPHA,
      items: [
        parseOwnerTask(DECISION, { id: 'F0-01', file: 'a.md' }),
        parseOwnerTask(HUMAN, { id: 'F0-02', file: 'b.md' }),
        parseOwnerTask(BARE, { id: 'F0-03', file: 'c.md' }),
      ],
    },
  ];
  const actions: ShellActions = {
    selectTab: () => undefined,
    refresh: () => undefined,
    act: (transition) => panes.change('p', transition),
    agent: fakeAgent({
      surface,
      submit: async (input) => {
        submits.push(input);
        return {};
      },
      run: async (input) => {
        runs.push(input);
        if (fails !== undefined) throw fails;
        return {};
      },
    }),
  };
  const el = graphic ? fakeElements() : terminalElements();
  const draw = () => nodeOf(shell(el, panes.of('p'), x, actions, inboxMessage(inboxes, x)));
  return { draw, runs, submits };
}

function input(tree: UiNode, key: string, value: string): void {
  const node = byKey(tree, key);
  if (node?.type !== 'Input') throw new Error(`no Input keyed ${key}`);
  (node.props.onInput as (v: string) => void)(value);
}

function select(tree: UiNode, key: string, value: string): void {
  const node = byKey(tree, key);
  if (node?.type !== 'Select') throw new Error(`no Select keyed ${key}`);
  (node.props.onSelect as (v: string) => void)(value);
}

describe('the answers of the inbox cards', () => {
  it('a decision: a Select of its options with the recommended one chosen and said, Other last, the reason, and Answer', () => {
    const { draw } = setUp();
    const tree = draw();
    const choice = byKey(tree, `inbox-choice:${CARD}`);
    expect(choice?.type).toBe('Select');
    // A graphical surface draws a label as text beside the field: the line keeps only the fields and the button.
    expect(choice?.props.label).toBeUndefined();
    expect(choice?.props.value).toBe('postgres');
    expect(choice?.props.options).toEqual([
      { value: 'sqlite', label: 'SQLite' },
      { value: 'postgres', label: `Postgres (${x.t('inbox.recommended')})` },
      { value: ':other', label: x.t('inbox.answerOther') },
    ]);
    expect(byKey(tree, `inbox-custom:${CARD}`)).toBeUndefined();
    expect(byKey(tree, `inbox-reason:${CARD}`)?.props.label).toBeUndefined();
    expect(byKey(tree, `inbox-reason:${CARD}`)?.props.placeholder).toBe(x.t('inbox.reasonPlaceholder'));
    expect(textOf(byKey(tree, `inbox-answer:${CARD}`) ?? '')).toBe(x.t('inbox.answerButton'));
    expect(byKey(tree, `inbox-answer:${CARD}`)?.props.variant).toBe('primary');
    // The answer line, inside the card: the Select, the reason and the button.
    for (const key of [`inbox-choice:${CARD}`, `inbox-reason:${CARD}`, `inbox-answer:${CARD}`])
      expect(isInside(tree, key, `inbox-answer-row:${CARD}`)).toBe(true);
    expect(isInside(tree, `inbox-answer-row:${CARD}`, `inbox-card:${CARD}`)).toBe(true);
  });

  it('on the terminal, the Select and the reason keep the label that names them, as before', () => {
    const { draw } = setUp({ graphic: false });
    const tree = draw();
    expect(byKey(tree, `inbox-choice:${CARD}`)?.props.label).toBe(x.t('inbox.answerChoice', 'F0-01'));
    expect(byKey(tree, `inbox-reason:${CARD}`)?.props.label).toBe(x.t('inbox.answerReason'));
    expect(byKey(tree, `inbox-reason:${CARD}`)?.props.placeholder).toBe(x.t('inbox.reasonPlaceholder'));
    select(tree, `inbox-choice:${CARD}`, ':other');
    const other = draw();
    expect(byKey(other, `inbox-custom:${CARD}`)?.props.label).toBe(x.t('inbox.answerCustom', 'F0-01'));
    expect(byKey(other, `inbox-custom:${CARD}`)?.props.placeholder).toBe(x.t('inbox.answerCustom', 'F0-01'));
  });

  it('Answer opens the confirmation with the exact command; Send runs it once and says it was sent', async () => {
    const { draw, runs } = setUp();
    let tree = draw();
    select(tree, `inbox-choice:${CARD}`, 'sqlite');
    tree = draw();
    input(tree, `inbox-reason:${CARD}`, 'one "small"\nfile');
    press(draw(), `inbox-answer:${CARD}`);
    tree = draw();
    // The confirmation opens in the card, in place of the fields and the button; the card's question and the other cards stay.
    const block = `confirm:inbox-answer:${CARD}`;
    expect(isInside(tree, block, `inbox-card:${CARD}`)).toBe(true);
    expect(byKey(tree, `inbox-choice:${CARD}`)).toBeUndefined();
    expect(byKey(tree, `inbox-reason:${CARD}`)).toBeUndefined();
    expect(byKey(tree, `inbox-answer:${CARD}`)).toBeUndefined();
    expect(byKey(tree, `inbox-prompt:${CARD}`)).toBeDefined();
    expect(byKey(tree, `inbox-card:${ALPHA}:F0-02`)).toBeDefined();
    expect(byKey(tree, block)?.props.borderColor).toBeUndefined();
    expect(byKey(tree, `confirm-back:inbox-answer:${CARD}`)?.props.autoFocus).toBe(true);
    expect(textOf(byKey(tree, 'confirm-text') ?? '')).toBe(x.t('inbox.confirmAnswer', 'F0-01'));
    expect(textOf(byKey(tree, 'confirm-detail') ?? '')).toBe(x.t('inbox.confirmDetail'));
    expect(byKey(tree, 'confirm-command')?.props.mono).toBe(true);
    expect(textOf(byKey(tree, 'confirm-command') ?? '')).toBe('/plan-relay:plan alpha F0-01 answer: SQLite — reason: one "small" file');
    expect(runs).toEqual([]);
    press(tree, `confirm-ok:inbox-answer:${CARD}`);
    await settle();
    expect(runs).toEqual([{ command: 'plan-relay:plan', args: 'alpha F0-01 answer: SQLite — reason: one "small" file' }]);
    tree = draw();
    expect(byKey(tree, 'notice')).toBeUndefined();
    expect(textOf(byKey(tree, 'action-state-text') ?? '')).toBe(`${SENT_GLYPH} ${x.t('action.sent')}`);
    expect(byKey(tree, `inbox-answer:${CARD}`)).toBeUndefined();
    // Dismissed, the card is back with its form cleared, and Answer has the focus again.
    press(tree, 'action-state-dismiss');
    tree = draw();
    expect(byKey(tree, `inbox-choice:${CARD}`)?.props.value).toBe('postgres');
    expect(byKey(tree, `inbox-reason:${CARD}`)?.props.value).toBe('');
    expect(byKey(tree, `inbox-answer:${CARD}`)?.props.autoFocus).toBe(true);
  });

  it('Go back sends nothing and keeps what was typed', async () => {
    const { draw, runs } = setUp();
    input(draw(), `inbox-reason:${CARD}`, 'a server is fine');
    press(draw(), `inbox-answer:${CARD}`);
    press(draw(), `confirm-back:inbox-answer:${CARD}`);
    await settle();
    expect(runs).toEqual([]);
    const tree = draw();
    expect(byKey(tree, `inbox-reason:${CARD}`)?.props.value).toBe('a server is fine');
    expect(byKey(tree, `inbox-answer:${CARD}`)?.props.autoFocus).toBe(true);
  });

  it('Other shows an Input for the owner’s own decision; empty, Answer refuses with a notice and opens nothing', async () => {
    const { draw, runs } = setUp();
    select(draw(), `inbox-choice:${CARD}`, ':other');
    let tree = draw();
    // A graphical surface: no label beside the field, a placeholder short enough for its width.
    expect(byKey(tree, `inbox-custom:${CARD}`)?.props.label).toBeUndefined();
    expect(byKey(tree, `inbox-custom:${CARD}`)?.props.placeholder).toBe(x.t('inbox.customPlaceholder'));
    press(tree, `inbox-answer:${CARD}`);
    tree = draw();
    expect(byKey(tree, 'confirm-text')).toBeUndefined();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('inbox.invalidChoice'));
    input(tree, `inbox-custom:${CARD}`, 'Both, behind a flag');
    press(draw(), `inbox-answer:${CARD}`);
    tree = draw();
    expect(byKey(tree, 'notice')).toBeUndefined();
    press(tree, `confirm-ok:inbox-answer:${CARD}`);
    await settle();
    expect(runs).toEqual([{ command: 'plan-relay:plan', args: 'alpha F0-01 answer: Both, behind a flag' }]);
  });

  it('Other on a graphical surface: the Select, the owner’s own decision, the reason, then Answer, in one column', () => {
    const { draw } = setUp();
    select(draw(), `inbox-choice:${CARD}`, ':other');
    const tree = draw();
    const row = byKey(tree, `inbox-answer-row:${CARD}`);
    expect(row?.props.flexDirection).toBe('column');
    const keys = walk(row!)
      .map(({ node }) => node.props.key)
      .filter((k) => typeof k === 'string' && k !== `inbox-answer-row:${CARD}`);
    expect(keys).toEqual([`inbox-choice:${CARD}`, `inbox-custom:${CARD}`, `inbox-reason:${CARD}`, `inbox-answer:${CARD}`]);
  });

  it('Other in the terminal: the owner’s own decision on a line above the answer row, as before', () => {
    const { draw } = setUp({ graphic: false });
    select(draw(), `inbox-choice:${CARD}`, ':other');
    const tree = draw();
    expect(byKey(tree, `inbox-custom:${CARD}`)).toBeDefined();
    expect(isInside(tree, `inbox-custom:${CARD}`, `inbox-answer-row:${CARD}`)).toBe(false);
    const keys = walk(tree)
      .map(({ node }) => node.props.key)
      .filter((k) => k === `inbox-custom:${CARD}` || k === `inbox-answer-row:${CARD}`);
    expect(keys).toEqual([`inbox-custom:${CARD}`, `inbox-answer-row:${CARD}`]);
  });

  it('Enter in a field neither sends nor opens the confirmation', async () => {
    const { draw, runs } = setUp();
    select(draw(), `inbox-choice:${CARD}`, ':other');
    const tree = draw();
    for (const key of [`inbox-custom:${CARD}`, `inbox-reason:${CARD}`]) (byKey(tree, key)?.props.onSubmit as (v: string) => void)('text');
    await settle();
    expect(runs).toEqual([]);
    expect(byKey(draw(), 'confirm-text')).toBeUndefined();
  });

  it('a reason that is not one refuses with a notice and opens nothing', () => {
    const { draw } = setUp();
    input(draw(), `inbox-reason:${CARD}`, '- -');
    press(draw(), `inbox-answer:${CARD}`);
    const tree = draw();
    expect(byKey(tree, 'confirm-text')).toBeUndefined();
    expect(textOf(byKey(tree, 'notice') ?? '')).toBe(x.t('inbox.invalidReason'));
  });

  it('a decision with no option prepared: only the Input of the owner’s own decision', async () => {
    const { draw, runs } = setUp();
    const card = `${ALPHA}:F0-03`;
    press(draw(), `inbox-line:${card}`);
    let tree = draw();
    expect(byKey(tree, `inbox-choice:${card}`)).toBeUndefined();
    input(tree, `inbox-custom:${card}`, 'Larder');
    press(draw(), `inbox-answer:${card}`);
    tree = draw();
    press(tree, `confirm-ok:inbox-answer:${card}`);
    await settle();
    expect(runs).toEqual([{ command: 'plan-relay:plan', args: 'alpha F0-03 answer: Larder' }]);
  });

  it('a human task: Mark as done confirms the exact command and sends it', async () => {
    const { draw, runs } = setUp();
    const card = `${ALPHA}:F0-02`;
    press(draw(), `inbox-line:${card}`);
    let tree = draw();
    expect(byKey(tree, `inbox-choice:${card}`)).toBeUndefined();
    press(tree, `inbox-done:${card}`);
    tree = draw();
    expect(textOf(byKey(tree, 'confirm-text') ?? '')).toBe(x.t('inbox.confirmDone', 'F0-02'));
    expect(textOf(byKey(tree, 'confirm-command') ?? '')).toBe('/plan-relay:plan alpha F0-02 done');
    press(tree, `confirm-ok:inbox-done:${card}`);
    await settle();
    expect(runs).toEqual([{ command: 'plan-relay:plan', args: 'alpha F0-02 done' }]);
  });

  it('a human task: Go back from Mark as done sends nothing and gives the focus back to the button', async () => {
    const { draw, runs } = setUp();
    const card = `${ALPHA}:F0-02`;
    press(draw(), `inbox-line:${card}`);
    press(draw(), `inbox-done:${card}`);
    press(draw(), `confirm-back:inbox-done:${card}`);
    await settle();
    expect(runs).toEqual([]);
    expect(byKey(draw(), `inbox-done:${card}`)?.props.autoFocus).toBe(true);
  });

  it('a human task on the Desktop: Full steps at the left of Mark as done asks the agent for the screen of the task', async () => {
    const { draw, submits, runs } = setUp({ surface: 'desktop' });
    const card = `${ALPHA}:F0-02`;
    press(draw(), `inbox-line:${card}`);
    let tree = draw();
    const row = byKey(tree, `inbox-done-row:${card}`);
    const keys = byType(row!, 'Button').map((b) => String(b.props.key));
    expect(keys).toEqual([`inbox-full-steps:${card}`, `inbox-done:${card}`]);
    expect(byKey(tree, `inbox-full-steps:${card}`)?.props.label).toBe(x.t('inbox.fullSteps'));
    press(tree, `inbox-full-steps:${card}`);
    tree = draw();
    // The state takes the place of the row, as View graph's does.
    expect(byKey(tree, `inbox-full-steps:${card}`)).toBeUndefined();
    expect(byKey(tree, `action-state:inbox-full-steps:${card}`)).toBeDefined();
    await settle();
    expect(submits).toEqual([{ text: screenPrompt('human-task', 'alpha', 'en', 'F0-02') }]);
    expect(runs).toEqual([]);
    expect(textOf(byKey(draw(), 'action-state-text') ?? '')).toBe(`${SENT_GLYPH} ${x.t('action.sent')}`);
    // Dismissed, the row comes back with the focus on Full steps.
    press(draw(), 'action-state-dismiss');
    expect(byKey(draw(), `inbox-full-steps:${card}`)?.props.autoFocus).toBe(true);
  });

  it('a human task in the terminal: no Full steps, the screens draw only on the Desktop', () => {
    const { draw } = setUp();
    const card = `${ALPHA}:F0-02`;
    press(draw(), `inbox-line:${card}`);
    expect(byKey(draw(), `inbox-full-steps:${card}`)).toBeUndefined();
    expect(byKey(draw(), `inbox-done:${card}`)).toBeDefined();
  });

  it('a command that could not run: the line of the button says dropped and why', async () => {
    const { draw } = setUp({ fails: new Error('no session') });
    press(draw(), `inbox-line:${ALPHA}:F0-02`);
    press(draw(), `inbox-done:${ALPHA}:F0-02`);
    press(draw(), `confirm-ok:inbox-done:${ALPHA}:F0-02`);
    await settle();
    expect(textOf(byKey(draw(), 'action-state-text') ?? '')).toBe(`${DROPPED_GLYPH} ${x.t('action.dropped', 'no session')}`);
    expect(byKey(draw(), 'notice')).toBeUndefined();
  });

  it('every state: the actions are keyed Buttons, the fields Inputs and Selects, theme colors only', () => {
    const { draw } = setUp();
    let tree = draw();
    expect([...actionProblems(tree), ...themeProblems(tree)]).toEqual([]);
    // Three lines, the first card's Answer and its way to the plan tree.
    expect(byType(tree, 'Button').filter((b) => String(b.props.key).startsWith('inbox-'))).toHaveLength(5);
    select(tree, `inbox-choice:${CARD}`, ':other');
    press(draw(), `inbox-answer:${CARD}`);
    tree = draw();
    expect([...actionProblems(tree), ...themeProblems(tree)]).toEqual([]);
    press(tree, `inbox-line:${ALPHA}:F0-02`);
    press(draw(), `inbox-done:${ALPHA}:F0-02`);
    tree = draw();
    expect([...actionProblems(tree), ...themeProblems(tree)]).toEqual([]);
  });
});
