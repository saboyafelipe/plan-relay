import { stringsFor } from '@plan-relay/i18n';
import type { PanelState } from '@plan-relay/panel/model';
import { parseOwnerTask } from '@plan-relay/reader';
import { inboxMessage, type PlanInbox } from '../data/inbox';
import { actionProblems, colorless, rowProblems, themeProblems } from '../testing/a11y';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, isInside, nodeOf, press, textOf } from '../testing/ui';
import { CLOSED_MARK, OPEN_MARK } from './glyphs';
import { forgetOpenCards, waitingSection } from './inbox';
import { forgetAnswers } from './inbox-actions';
import { PaneStates } from './state';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';
const BETA = '/home/dev/project/agent_plans/beta';

const DECISION =
  'Status: ready\nType: decision\nTrack: base\n\n# F0-01 - Pick the store\n\n## Goal\n\nWhere the data lives.\n\n## Options\n\n- **SQLite** (recommended): one file. Cost: low.\n- **Postgres**: a server.\n';
const HUMAN =
  'Status: in-progress\nType: human\nTrack: base\n\n# F0-02 - Create the keys\n\n## Steps\n\n1. Open the console.\n2. Copy the key.\n\n## Done when\n\n- [x] Key made\n- [ ] Key stored\n';
const HUMAN_2 = 'Status: ready\nType: human\nTrack: base\n\n# F0-05 - Sign\n\n## Goal\n\nSign the contract.\n';
const BARE = 'Status: ready\nType: decision\nTrack: base\n\n# F0-03 - Name it\n';

function item(text: string, id: string, file: string) {
  return parseOwnerTask(text, { id, file });
}

function state(): PanelState {
  return new PaneStates({ invalidate: () => undefined, persist: () => undefined }).of('p');
}

/** A state whose last read has the plan alpha with the title of its phase 0. */
function readState(): PanelState {
  const last = { plans: [{ id: ALPHA, phases: [{ dir: 'phase-0-base', title: 'Phase 0 — Base' }] }] };
  return { ...state(), last } as unknown as PanelState;
}

function setUp(inboxes: readonly PlanInbox[] | undefined, s: () => PanelState = state) {
  forgetOpenCards();
  forgetAnswers();
  const transitions: ((s: PanelState) => PanelState)[] = [];
  let message = inboxes === undefined ? undefined : inboxMessage(inboxes, x);
  const draw = () => nodeOf(waitingSection(fakeElements(), s(), message, x, fakeAgent(), (t) => transitions.push(t)));
  const reread = (next: readonly PlanInbox[]) => (message = inboxMessage(next, x));
  return { draw, reread, transitions };
}

const THREE: PlanInbox[] = [
  {
    name: 'alpha',
    folder: ALPHA,
    items: [
      item(DECISION, 'F0-01', 'phase-0-base/F0-01-store.md'),
      item(HUMAN, 'F0-02', 'phase-0-base/F0-02-keys.md'),
      item(HUMAN_2, 'F0-05', 'phase-0-base/F0-05-sign.md'),
    ],
  },
];

const card = (id: string) => `inbox-card:${ALPHA}:${id}`;
const line = (id: string) => `inbox-line:${ALPHA}:${id}`;

describe('waitingSection', () => {
  it('before the first read, and with nothing waiting: no section at all', () => {
    expect(setUp(undefined).draw().children).toEqual([]);
    expect(setUp([{ name: 'alpha', folder: ALPHA, items: [] }]).draw().children).toEqual([]);
  });

  it('three waiting: the heading with the total at the right; only the first card is open', () => {
    const tree = setUp(THREE).draw();
    expect(byKey(tree, 'inbox-title')?.props.size).toBe('heading');
    expect(textOf(byKey(tree, 'inbox-title') ?? '')).toBe(x.t('inbox.waitingTitle'));
    expect(textOf(byKey(tree, 'inbox-count') ?? '')).toBe('3');
    // The first: its whole body.
    const first = byKey(tree, card('F0-01'));
    expect(first?.props.borderStyle).toBe('round');
    expect(textOf(byKey(tree, line('F0-01')) ?? '')).toContain(OPEN_MARK);
    expect(byKey(tree, `inbox-prompt:${ALPHA}:F0-01`)?.props.maxLines).toBe(2);
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-01:sqlite`)?.type).toBe('Markdown');
    expect(byKey(tree, `inbox-answer-row:${ALPHA}:F0-01`)).toBeDefined();
    // The others: one line each, with the type or the checklist's progress at the right.
    for (const id of ['F0-02', 'F0-05']) {
      const c = byKey(tree, card(id));
      expect(c?.children).toHaveLength(1);
      expect(textOf(byKey(tree, line(id)) ?? '')).toContain(CLOSED_MARK);
    }
    expect(textOf(byKey(tree, `line:${line('F0-02')}`) ?? '')).toContain(x.t('inbox.checklistCount', 1, 2));
    expect(textOf(byKey(tree, `line:${line('F0-05')}`) ?? '')).toContain(x.t('inbox.kindHuman'));
    expect(byKey(tree, `inbox-done:${ALPHA}:F0-02`)).toBeUndefined();
  });

  it('the open card: glyph, ID in mono and title in its line, the type in a theme color, then plan and phase as a caption', () => {
    const tree = setUp(THREE).draw();
    const head = byKey(tree, `line:${line('F0-01')}`)!;
    expect(textOf(head)).toContain('◆');
    expect(byType(head, 'Text').find((t) => textOf(t) === 'F0-01')?.props.mono).toBe(true);
    const badge = byType(head, 'Text').find((t) => textOf(t) === x.t('inbox.kindDecision'));
    expect(badge?.props.color).toBe('warning');
    expect(badge?.props.borderStyle).toBeUndefined();
    const where = byKey(tree, `inbox-where:${ALPHA}:F0-01`);
    expect(where?.props.size).toBe('caption');
    expect(textOf(where ?? '')).toBe('alpha · phase-0-base');
  });

  it('a decision: the goal, each option as Markdown with the recommended one marked, the recommendation', () => {
    const tree = setUp(THREE).draw();
    expect(textOf(byKey(tree, `inbox-prompt:${ALPHA}:F0-01`) ?? '')).toBe('Where the data lives.');
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-01:sqlite`)?.props.text).toBe(
      `★ **SQLite** (${x.t('inbox.recommended')}) — one file. · ${x.t('inbox.cost', 'low')}`,
    );
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-01:postgres`)?.props.text).toBe('**Postgres** — a server.');
    expect(textOf(byKey(tree, `inbox-recommendation:${ALPHA}:F0-01`) ?? '')).toBe(x.t('inbox.recommendation', 'SQLite'));
  });

  it('an option numbered (a): the id stays plain, the name is bold, and one dash joins each part', () => {
    const text =
      'Status: ready\nType: decision\n\n# F0-06 - Pick the format\n\n## Options\n\n- (a) (recommended) — Markdown files, one per recipe — Cost: low — Consequence: easy to diff\n- (b) — A database — slower to start\n';
    const tree = setUp([{ name: 'alpha', folder: ALPHA, items: [item(text, 'F0-06', 'phase-0-base/F0-06-format.md')] }]).draw();
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-06:a`)?.props.text).toBe(
      `★ (a) **Markdown files, one per recipe** (${x.t('inbox.recommended')}) · ${x.t('inbox.cost', 'low')} · ${x.t('inbox.consequence', 'easy to diff')}`,
    );
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-06:b`)?.props.text).toBe('(b) **A database** — slower to start');
  });

  it('a step with a fenced block: the command stays under its item as a code block', () => {
    const text =
      'Status: in-progress\nType: human\n\n# F0-07 - Domain\n\n## Steps\n\n1. Point the CNAME.\n2. Check it with:\n\n   ```sh\n   dig +short www.example.test CNAME\n   ```\n\n## Done when\n\n- [ ] Done\n';
    const tree = setUp([{ name: 'alpha', folder: ALPHA, items: [item(text, 'F0-07', 'phase-0-base/F0-07-domain.md')] }]).draw();
    expect(byKey(tree, `inbox-steps:${ALPHA}:F0-07`)?.props.text).toBe(
      '1. Point the CNAME.\n2. Check it with:\n   ```sh\n   dig +short www.example.test CNAME\n   ```',
    );
  });

  it('pressing a closed line opens it and the first stays open; pressing it again closes it', () => {
    const { draw } = setUp(THREE);
    press(draw(), line('F0-02'));
    let tree = draw();
    expect(byKey(tree, `inbox-answer-row:${ALPHA}:F0-01`)).toBeDefined();
    expect(byKey(tree, `inbox-done:${ALPHA}:F0-02`)).toBeDefined();
    expect(textOf(byKey(tree, line('F0-02')) ?? '')).toContain(OPEN_MARK);
    expect(byKey(tree, card('F0-05'))?.children).toHaveLength(1);
    press(tree, line('F0-02'));
    tree = draw();
    expect(byKey(tree, `inbox-done:${ALPHA}:F0-02`)).toBeUndefined();
    // The first closes the same way.
    press(tree, line('F0-01'));
    expect(byKey(draw(), `inbox-answer-row:${ALPHA}:F0-01`)).toBeUndefined();
  });

  it('a read that changes the list forgets which cards were opened: the first is open again, alone', () => {
    const { draw, reread } = setUp(THREE);
    press(draw(), line('F0-02'));
    press(draw(), line('F0-01'));
    reread([{ name: 'alpha', folder: ALPHA, items: [item(HUMAN, 'F0-02', 'b.md'), item(HUMAN_2, 'F0-05', 'c.md')] }]);
    const tree = draw();
    expect(byKey(tree, `inbox-done:${ALPHA}:F0-02`)).toBeDefined();
    expect(byKey(tree, `inbox-done:${ALPHA}:F0-05`)).toBeUndefined();
  });

  it('an open human task: its goal cut at two lines, its steps and its checklist as Markdown, ☑ and ☐ in words', () => {
    const { draw } = setUp(THREE);
    press(draw(), line('F0-02'));
    press(draw(), line('F0-05'));
    const tree = draw();
    expect(byKey(tree, `inbox-steps:${ALPHA}:F0-02`)?.props.text).toBe('1. Open the console.\n2. Copy the key.');
    const made = byKey(tree, `inbox-check:${ALPHA}:F0-02:0`);
    expect(made?.type).toBe('Markdown');
    expect(made?.props.text).toBe('☑ Key made');
    expect(byKey(tree, `inbox-check:${ALPHA}:F0-02:1`)?.props.text).toBe('☐ Key stored');
    // The items sit together, one per line, without the blank line the card puts between its blocks.
    const list = byKey(tree, `inbox-checklist:${ALPHA}:F0-02`);
    expect([list?.type, list?.props.rowGap]).toEqual(['Box', undefined]);
    expect(isInside(tree, `inbox-check:${ALPHA}:F0-02:1`, `inbox-checklist:${ALPHA}:F0-02`)).toBe(true);
    expect(byKey(tree, `inbox-goal:${ALPHA}:F0-05`)?.props.maxLines).toBe(2);
    expect(textOf(byKey(tree, `inbox-goal:${ALPHA}:F0-05`) ?? '')).toBe('Sign the contract.');
    expect(byKey(tree, `inbox-steps:${ALPHA}:F0-05`)).toBeUndefined();
    expect(textOf(byKey(tree, `inbox-where:${ALPHA}:F0-02`) ?? '')).toBe(`alpha · phase-0-base · ${x.t('group.in-progress')}`);
  });

  it('the phase is said by its title once the plan was read; a nested checklist item is indented', () => {
    const nested = 'Status: ready\nType: human\n\n# F0-06 - Check\n\n## Done when\n\n- [ ] Top\n  - [x] Inner\n';
    const tree = setUp([{ name: 'alpha', folder: ALPHA, items: [item(nested, 'F0-06', 'phase-0-base/f.md')] }], readState).draw();
    expect(textOf(byKey(tree, `inbox-where:${ALPHA}:F0-06`) ?? '')).toBe('alpha · Phase 0 — Base');
    expect(byKey(tree, `inbox-check:${ALPHA}:F0-06:1`)?.props.text).toBe('  ☑ Inner');
  });

  it('a decision with no option prepared: the goal-less card says so, with the free answer only', () => {
    const tree = setUp([{ name: 'alpha', folder: ALPHA, items: [item(BARE, 'F0-03', 'phase-0-base/F0-03-name.md')] }]).draw();
    expect(textOf(byKey(tree, card('F0-03')) ?? '')).toContain(x.t('inbox.noOptions'));
    expect(byKey(tree, `inbox-prompt:${ALPHA}:F0-03`)).toBeUndefined();
    expect(byKey(tree, `inbox-choice:${ALPHA}:F0-03`)).toBeUndefined();
    expect(byKey(tree, `inbox-custom:${ALPHA}:F0-03`)?.type).toBe('Input');
  });

  it('«See in the plan tree» goes to the task’s row in Plans', () => {
    const { draw, transitions } = setUp(THREE);
    press(draw(), `inbox-see:${ALPHA}:F0-01`);
    expect(transitions).toHaveLength(1);
    // A task the read does not have: the state stays as it was.
    const before = state();
    expect(transitions[0]!(before)).toBe(before);
    expect(textOf(byKey(draw(), `inbox-see:${ALPHA}:F0-01`) ?? '')).toBe(x.t('inbox.seeInPlan'));
  });

  it('a plan that could not be read shows its error, and the other plans their cards', () => {
    const tree = setUp([
      { name: 'alpha', folder: ALPHA, items: [item(DECISION, 'F0-01', 'phase-0-base/F0-01-store.md')] },
      { name: 'beta', folder: BETA, error: { code: 'notJson', args: ['plan.json', 'Unexpected token'] } },
    ]).draw();
    const error = byKey(tree, `inbox-error:${BETA}`);
    expect(error?.props.color).toBe('error');
    expect(textOf(colorless(error!))).toContain('⚠ beta');
    expect(byKey(tree, card('F0-01'))).toBeDefined();
  });

  it('an option that is only a label shows the label; a consequence is said in words', () => {
    const text =
      'Status: ready\nType: decision\n\n# F0-04 - Pick\n\n## Options\n\n- Keep it\n- **Drop it**: less code. Consequence: no undo.\n';
    const tree = setUp([{ name: 'alpha', folder: ALPHA, items: [item(text, 'F0-04', 'd.md')] }]).draw();
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-04:keep-it`)?.props.text).toBe('**Keep it**');
    expect(byKey(tree, `inbox-option:${ALPHA}:F0-04:drop-it`)?.props.text).toBe(
      `**Drop it** — less code. · ${x.t('inbox.consequence', 'no undo')}`,
    );
  });

  it('every state: its actions are keyed Buttons, each line one Tab stop, theme colors only', () => {
    const { draw } = setUp([
      ...THREE,
      { name: 'gamma', folder: '/home/dev/project/agent_plans/gamma', items: [item(BARE, 'F0-03', 'c.md')] },
      { name: 'beta', folder: BETA, error: { code: 'notJson', args: ['plan.json', 'x'] } },
    ]);
    let tree = draw();
    expect([...actionProblems(tree), ...themeProblems(tree), ...rowProblems(tree)]).toEqual([]);
    press(tree, line('F0-02'));
    tree = draw();
    expect([...actionProblems(tree), ...themeProblems(tree), ...rowProblems(tree)]).toEqual([]);
  });
});
