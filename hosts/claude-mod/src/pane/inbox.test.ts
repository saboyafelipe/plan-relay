import { stringsFor } from '@plan-relay/i18n';
import { parseOwnerTask } from '@plan-relay/reader';
import { inboxMessage, type PlanInbox } from '../data/inbox';
import { actionProblems, colorless, themeProblems } from '../testing/a11y';
import { fakeAgent } from '../testing/agent';
import { byKey, byType, fakeElements, nodeOf, textOf } from '../testing/ui';
import { inboxBody } from './inbox';

const x = stringsFor('en');
const ALPHA = '/home/dev/project/agent_plans/alpha';
const BETA = '/home/dev/project/agent_plans/beta';

const DECISION =
  'Status: ready\nType: decision\nTrack: base\n\n# F0-01 - Pick the store\n\n## Goal\n\nWhere the data lives.\n\n## Options\n\n- **SQLite** (recommended): one file. Cost: low.\n- **Postgres**: a server.\n';
const HUMAN =
  'Status: in-progress\nType: human\nTrack: base\n\n# F0-02 - Create the keys\n\n## Steps\n\n1. Open the console.\n2. Copy the key.\n\n## Done when\n\n- [x] Key made\n- [ ] Key stored\n';
const BARE = 'Status: ready\nType: decision\nTrack: base\n\n# F0-03 - Name it\n';

function item(text: string, id: string, file: string) {
  return parseOwnerTask(text, { id, file });
}

function draw(inboxes: readonly PlanInbox[] | undefined) {
  return nodeOf(inboxBody(fakeElements(), inboxes === undefined ? undefined : inboxMessage(inboxes, x), x, fakeAgent()));
}

describe('inboxBody', () => {
  it('before the first read: nothing', () => {
    expect(draw(undefined).children).toEqual([]);
  });

  it('nothing waiting: the line that says so, and no card', () => {
    const tree = draw([{ name: 'alpha', folder: ALPHA, items: [] }]);
    expect(textOf(byKey(tree, 'inbox-summary') ?? '')).toBe(x.t('inbox.empty'));
    expect(byType(tree, 'Box').filter((b) => String(b.props.key).startsWith('inbox-card:'))).toEqual([]);
  });

  it('a decision: plan, ID, title and type, the prompt, each option with the recommended one said in words', () => {
    const tree = draw([{ name: 'alpha', folder: ALPHA, items: [item(DECISION, 'F0-01', 'phase-0-base/F0-01-store.md')] }]);
    expect(textOf(byKey(tree, 'inbox-summary') ?? '')).toBe(x.t('inbox.summary', 1, 1, 0));
    const card = byKey(tree, `inbox-card:${ALPHA}:F0-01`);
    expect(card?.type).toBe('Box');
    const text = textOf(card ?? '');
    expect(text).toContain('F0-01 Pick the store');
    expect(text).toContain(`alpha · ${x.t('inbox.kindDecision')}`);
    expect(text).toContain('Where the data lives.');
    expect(textOf(byKey(tree, `inbox-option:${ALPHA}:F0-01:sqlite`) ?? '')).toBe(
      `SQLite (${x.t('inbox.recommended')}) — one file. · ${x.t('inbox.cost', 'low')}`,
    );
    expect(textOf(byKey(tree, `inbox-option:${ALPHA}:F0-01:postgres`) ?? '')).toBe('Postgres — a server.');
    expect(text).toContain(x.t('inbox.recommendation', 'SQLite'));
  });

  it('a decision with no option prepared says so, and does not repeat its heading as the prompt', () => {
    const tree = draw([{ name: 'alpha', folder: ALPHA, items: [item(BARE, 'F0-03', 'phase-0-base/F0-03-name.md')] }]);
    expect(textOf(byKey(tree, `inbox-card:${ALPHA}:F0-03`) ?? '')).toContain(x.t('inbox.noOptions'));
    expect(byKey(tree, `inbox-prompt:${ALPHA}:F0-03`)).toBeUndefined();
  });

  it('a human task: in progress, its steps in order and its checklist with the progress', () => {
    const tree = draw([{ name: 'alpha', folder: ALPHA, items: [item(HUMAN, 'F0-02', 'phase-0-base/F0-02-keys.md')] }]);
    expect(textOf(byKey(tree, 'inbox-summary') ?? '')).toBe(x.t('inbox.summary', 1, 0, 1));
    const text = textOf(byKey(tree, `inbox-card:${ALPHA}:F0-02`) ?? '');
    expect(text).toContain(`alpha · ${x.t('inbox.kindHuman')} · ${x.t('group.in-progress')}`);
    expect(textOf(byKey(tree, `inbox-steps:${ALPHA}:F0-02`) ?? '')).toBe(`${x.t('inbox.steps')}1. Open the console.2. Copy the key.`);
    expect(textOf(byKey(tree, `inbox-progress:${ALPHA}:F0-02`) ?? '')).toBe(
      `${x.t('inbox.checklist')} · ${x.t('inbox.checklistProgress', 1, 2)}`,
    );
    expect(textOf(byKey(tree, `inbox-check:${ALPHA}:F0-02:0`) ?? '')).toBe('[x] Key made');
    expect(textOf(byKey(tree, `inbox-check:${ALPHA}:F0-02:1`) ?? '')).toBe('[ ] Key stored');
  });

  it('a plan that could not be read shows its error, and the other plans their cards', () => {
    const tree = draw([
      { name: 'alpha', folder: ALPHA, items: [item(DECISION, 'F0-01', 'phase-0-base/F0-01-store.md')] },
      { name: 'beta', folder: BETA, error: { code: 'notJson', args: ['plan.json', 'Unexpected token'] } },
    ]);
    const error = byKey(tree, `inbox-error:${BETA}`);
    expect(error?.props.color).toBe('error');
    expect(textOf(colorless(error!))).toContain('⚠ beta');
    expect(byKey(tree, `inbox-card:${ALPHA}:F0-01`)).toBeDefined();
  });

  it('an option that is only a label shows the label; a consequence is said in words', () => {
    const text =
      'Status: ready\nType: decision\n\n# F0-04 - Pick\n\n## Options\n\n- Keep it\n- **Drop it**: less code. Consequence: no undo.\n';
    const tree = draw([{ name: 'alpha', folder: ALPHA, items: [item(text, 'F0-04', 'd.md')] }]);
    expect(textOf(byKey(tree, `inbox-option:${ALPHA}:F0-04:keep-it`) ?? '')).toBe('Keep it');
    expect(textOf(byKey(tree, `inbox-option:${ALPHA}:F0-04:drop-it`) ?? '')).toBe(
      `Drop it — less code. · ${x.t('inbox.consequence', 'no undo')}`,
    );
  });

  it('a human task with only a goal shows the goal, and neither steps nor checklist; a nested item is indented', () => {
    const bare = 'Status: ready\nType: human\n\n# F0-05 - Sign\n\n## Goal\n\nSign the contract.\n';
    const nested = 'Status: ready\nType: human\n\n# F0-06 - Check\n\n## Done when\n\n- [ ] Top\n  - [x] Inner\n';
    const tree = draw([{ name: 'alpha', folder: ALPHA, items: [item(bare, 'F0-05', 'e.md'), item(nested, 'F0-06', 'f.md')] }]);
    expect(textOf(byKey(tree, `inbox-goal:${ALPHA}:F0-05`) ?? '')).toBe('Sign the contract.');
    expect([byKey(tree, `inbox-steps:${ALPHA}:F0-05`), byKey(tree, `inbox-progress:${ALPHA}:F0-05`)]).toEqual([undefined, undefined]);
    expect(textOf(byKey(tree, `inbox-check:${ALPHA}:F0-06:1`) ?? '')).toBe('  [x] Inner');
  });

  it('every state: its answers are keyed Buttons, theme colors only', () => {
    const tree = draw([
      { name: 'alpha', folder: ALPHA, items: [item(DECISION, 'F0-01', 'a.md'), item(HUMAN, 'F0-02', 'b.md'), item(BARE, 'F0-03', 'c.md')] },
      { name: 'beta', folder: BETA, error: { code: 'notJson', args: ['plan.json', 'x'] } },
    ]);
    expect([...actionProblems(tree), ...themeProblems(tree)]).toEqual([]);
  });
});
