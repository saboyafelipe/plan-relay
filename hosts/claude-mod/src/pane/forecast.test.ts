import { stringsFor } from '@plan-relay/i18n';
import { PANE_ID, registerPane } from '../register';
import { settle } from '../testing/clock';
import { fakeDollar, fakeNext, fakeOn, PLAN, ROOT, smallPlan } from '../testing/dollar';
import { memoryFs } from '../testing/fs';
import { byKey, nodeOf, press, textOf, type UiNode } from '../testing/ui';

const other = PLAN.replace('recipes', 'garden');

const task = (id: string, header: string) => `Status: ready\n${header}Track: base\n\n# ${id} - ${id}\n`;

/** A plan with two sized tasks in parallel, one of the owner and one with no valid size; and a plan with no size at all. */
function files(): Record<string, string> {
  return {
    ...smallPlan(),
    [`${PLAN}/phase-0-base/F0-02-bake.md`]: task('F0-02', 'Type: code\nSize: medium\n'),
    [`${PLAN}/phase-0-base/F0-03-serve.md`]: task('F0-03', 'Type: code\nSize: small\n'),
    [`${PLAN}/phase-0-base/F0-04-keys.md`]: task('F0-04', 'Type: human\n'),
    [`${PLAN}/phase-0-base/F0-05-eat.md`]: task('F0-05', 'Type: code\nSize: huge\n'),
    [`${other}/plan.json`]: '{"contract":1,"name":"garden","source":null,"created":"2026-11-13T15:00Z"}',
    [`${other}/phase-0-base/F0-01-dig.md`]: task('F0-01', 'Type: code\n'),
  };
}

async function mounted(extra: Record<string, string> = {}) {
  const { on, hookOf } = fakeOn();
  registerPane(on, stringsFor('en'));
  const fake = fakeDollar({ fs: memoryFs({ ...files(), ...extra }) });
  const draw = async () =>
    nodeOf(await hookOf('ui.render')(fake.$, { surface: 'terminal', component: 'Pane', requestId: PANE_ID, props: {} }, fakeNext({}).next));
  await draw();
  await settle();
  return { ...fake, draw };
}

/** The pane with the card of `plan` open. */
async function opened(plan = PLAN, extra: Record<string, string> = {}): Promise<UiNode> {
  const pane = await mounted(extra);
  press(await pane.draw(), `card:${plan}`);
  return pane.draw();
}

/** The keys of the children of the plan's card, in the order drawn. */
function cardKeys(tree: UiNode, plan: string): string[] {
  const card = byKey(tree, `plan:${plan}`) as UiNode;
  return card.children.map((c) => (typeof c === 'string' ? c : String(c.props.key)));
}

const lineOf = (tree: UiNode, key: string) => textOf(byKey(tree, key) as UiNode);

describe('the forecast of an open plan card', () => {
  it('comes after the actions and before the tree, only while the card is open', async () => {
    const pane = await mounted();
    expect(byKey(await pane.draw(), `forecast:${PLAN}`)).toBeUndefined();
    press(await pane.draw(), `card:${PLAN}`);
    const keys = cardKeys(await pane.draw(), PLAN);
    expect(keys.indexOf(`forecast:${PLAN}`)).toBe(keys.indexOf(`actions-line:${PLAN}`) + 1);
  });

  it('says the title, the columns and a line per number of workers, more workers noted on the last', async () => {
    const tree = await opened();
    expect(lineOf(tree, `forecast-title:${PLAN}`)).toBe('Forecast of what is left');
    expect(lineOf(tree, `forecast-head:${PLAN}`)).toBe('WorkersTime');
    expect(lineOf(tree, `forecast-row:1:${PLAN}`)).toMatch(/^1\S.* to .*$/);
    expect(lineOf(tree, `forecast-row:1:${PLAN}`)).not.toContain('more workers');
    expect(lineOf(tree, `forecast-row:2:${PLAN}`)).toMatch(/^2\S.* to .* · more workers do not shorten it$/);
    expect(byKey(tree, `forecast-row:3:${PLAN}`)).toBeUndefined();
  });

  it('aligns the times: the workers in a column of one width, header included', async () => {
    const tree = await opened();
    const widths = ['head', 'row:1', 'row:2'].map((k) => {
      const [first] = (byKey(tree, `forecast-${k}:${PLAN}`) as UiNode).children as UiNode[];
      return first?.props.width;
    });
    expect(widths).toEqual(['Workers'.length, 'Workers'.length, 'Workers'.length]);
  });

  it('then the tokens, the owner tasks, the unsized ones with their Size: and what it counts', async () => {
    const block = byKey(await opened(), `forecast:${PLAN}`) as UiNode;
    const lines = (block.children as UiNode[]).filter((c) => String(c.props.key).startsWith('forecast-line:')).map(textOf);
    expect(lines).toEqual([
      expect.stringMatching(/^Tokens: .+ to .+$/),
      'For you, their time is not counted: F0-04',
      'Without a valid Size:, not counted: F0-01, F0-05 (Size: huge)',
      'Counts only the tasks that already exist, not subtasks created later.',
    ]);
  });

  it('wraps every text, never cuts it', async () => {
    const block = byKey(await opened(), `forecast:${PLAN}`) as UiNode;
    const texts = (node: UiNode): UiNode[] => [
      ...(node.type === 'Text' ? [node] : []),
      ...node.children.flatMap((c) => (typeof c === 'string' ? [] : texts(c))),
    ];
    expect(texts(block).map((t) => t.props.wrap)).toEqual(texts(block).map(() => 'wrap'));
  });

  it('draws nothing for a plan without a forecast', async () => {
    const tree = await opened(other);
    expect(cardKeys(tree, other).filter((k) => k.startsWith('forecast'))).toEqual([]);
  });

  it('keys each plan apart', async () => {
    const pane = await mounted({ [`${other}/phase-0-base/F0-01-dig.md`]: task('F0-01', 'Type: code\nSize: small\n') });
    press(await pane.draw(), `card:${PLAN}`);
    press(await pane.draw(), `card:${other}`);
    const tree = await pane.draw();
    expect(byKey(tree, `forecast-row:1:${PLAN}`)).toBeDefined();
    expect(byKey(tree, `forecast-row:1:${other}`)).toBeDefined();
  });

  it('is hidden while a filter is in effect, and comes back when it is cleared', async () => {
    const pane = await mounted();
    press(await pane.draw(), `card:${PLAN}`);
    press(await pane.draw(), 'advanced');
    press(await pane.draw(), 'chip-owner');
    const filtered = await pane.draw();
    expect(byKey(filtered, `plan:${PLAN}`)).toBeDefined();
    expect(byKey(filtered, `forecast:${PLAN}`)).toBeUndefined();
    press(filtered, 'chip-owner');
    expect(byKey(await pane.draw(), `forecast:${PLAN}`)).toBeDefined();
  });

  it("follows the project's size table", async () => {
    const plain = lineOf(await opened(), `forecast-row:1:${PLAN}`);
    const tree = await opened(PLAN, { [`${ROOT}/agent_plans/_sizes.tsv`]: 'small 1 2 3 4\nmedium 1 2 3 4\n' });
    expect(lineOf(tree, `forecast-row:1:${PLAN}`)).not.toBe(plain);
  });
});
