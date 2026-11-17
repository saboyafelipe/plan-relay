// The pane's accessibility, by the four checks of testing/a11y.ts over the tree each view draws. Each view adds its
// cases here.
import { stringsFor } from '@plan-relay/i18n';
import type { Tab } from '@plan-relay/panel/model';
import type { Dollar } from './mod-api';
import { IDEA_GLYPHS, TASK_GLYPHS } from './pane/glyphs';
import { DEBOUNCE_MS, POLL_MS } from './refresh';
import { PANE_ID, registerPane } from './register';
import { actionProblems, clockProblems, colorless, colorOnlyProblems, themeProblems } from './testing/a11y';
import { settle } from './testing/clock';
import { fakeDollar, fakeNext, fakeOn, PLAN, smallPlan } from './testing/dollar';
import { memoryFs } from './testing/fs';
import { fakeElements, nodeOf, press, textOf, type UiNode } from './testing/ui';

/** The module hooked with the fakes and its pane drawn once, the first read done. */
async function mounted(files: Record<string, string>) {
  const { on, hookOf } = fakeOn();
  registerPane(on, stringsFor('en'));
  const fake = fakeDollar({ fs: memoryFs(files) });
  const draw = async () =>
    nodeOf(await hookOf('ui.render')(fake.$, { surface: 'terminal', component: 'Pane', requestId: PANE_ID, props: {} }, fakeNext({}).next));
  await draw();
  await settle();
  return { ...fake, hookOf, draw };
}

/** From now on a file read never answers: the read in progress stays in progress. */
function hang($: Dollar): void {
  $.fs.read = () => new Promise<string>(() => undefined);
}

function allChecks(tree: UiNode): string[] {
  return [...actionProblems(tree), ...themeProblems(tree)];
}

const broken = { ...smallPlan(), [`${PLAN.replace('recipes', 'broken')}/plan.json`]: '{ not json' };

describe('the shell', () => {
  it('with a plan read: actions are keyed Buttons, colors are theme keys', async () => {
    const pane = await mounted(smallPlan());
    expect(allChecks(await pane.draw())).toEqual([]);
  });

  it('with a plan that could not be read: the same, and the error reads without its color', async () => {
    const pane = await mounted(broken);
    const tree = await pane.draw();
    expect(allChecks(tree)).toEqual([]);
    expect(textOf(colorless(tree))).toContain('⚠');
  });

  it('while reading (the button pressed): the same', async () => {
    const pane = await mounted(smallPlan());
    hang(pane.$);
    press(await pane.draw(), 'refresh');
    await settle();
    const tree = await pane.draw();
    expect(textOf(tree)).toContain('Refreshing…');
    expect(allChecks(tree)).toEqual([]);
  });

  it('each state reads apart without color: each tab active, reading or not, a plan read or not', async () => {
    const states: Record<string, UiNode> = {};
    for (const tab of ['now', 'plans', 'ideas'] as Tab[]) {
      const pane = await mounted(broken);
      press(await pane.draw(), `tab-${tab}`);
      states[`tab ${tab}`] = await pane.draw();
      if (tab === 'plans') {
        hang(pane.$);
        press(states[`tab ${tab}`] as UiNode, 'refresh');
        await settle();
        states['plans, reading'] = await pane.draw();
      }
    }
    const healthy = await mounted(smallPlan());
    states['plans, all read'] = await healthy.draw();
    expect(colorOnlyProblems(states)).toEqual([]);
  });

  it('the glyphs of the states differ without color, as text', () => {
    const { Text } = fakeElements();
    const tasks = Object.fromEntries(
      Object.entries(TASK_GLYPHS).map(([g, glyph]) => [g, nodeOf(Text({ color: 'success', children: glyph }))]),
    );
    const ideas = Object.fromEntries(
      Object.entries(IDEA_GLYPHS).map(([s, glyph]) => [s, nodeOf(Text({ color: 'warning', children: glyph }))]),
    );
    expect([...colorOnlyProblems(tasks), ...colorOnlyProblems(ideas)]).toEqual([]);
  });

  it('the clock only polls: through open, events, the button, polls and close, no timer animates', async () => {
    const pane = await mounted(smallPlan());
    await pane.hookOf('turn.complete')(pane.$, {}, fakeNext({}).next);
    press(await pane.draw(), 'refresh');
    await pane.clock.advance(DEBOUNCE_MS);
    pane.fs.write(`${PLAN}/phase-0-base/F0-01-setup.md`, 'Status: in-progress\n');
    await pane.clock.advance(POLL_MS * 3);
    expect(clockProblems(pane.clock.timers)).toEqual([]);
    expect(pane.clock.timers.some((t) => t.kind === 'every')).toBe(true);
    await pane.hookOf('ui.close')(pane.$, { id: PANE_ID, origin: { kind: 'person' } }, fakeNext(undefined).next);
    expect(pane.clock.active()).toEqual([]);
  });
});

describe('the checks themselves', () => {
  const { Box, Text, Button } = fakeElements();
  const onPress = () => undefined;

  it('flag a Button without key, text or onPress, a shared key, a Button hidden until hover and an action off a Button', () => {
    const tree = nodeOf(
      Box({
        children: [
          Button({ label: 'a', onPress }),
          Button({ key: 'k', label: '', onPress }),
          Button({ key: 'k', label: 'b', onPress }),
          Box({ key: 'h', display: 'none', children: [Button({ key: 'hidden', label: 'c', onPress })] }),
          nodeOf({ type: 'Text', props: { onPress }, children: ['d'] }),
        ],
      }),
    );
    expect(actionProblems(tree)).toEqual([
      'Button: no key',
      'Button#k: no text',
      'Button#hidden: inside a Box shown only on hover',
      'Text: an action that is not a Button',
      'Button#k: key used 2 times',
    ]);
  });

  it('flag a hex color, and states told apart only by color', () => {
    expect(themeProblems(nodeOf(Text({ color: '#ff0000' as 'error', children: 'x' })))).toEqual(['Text: color #ff0000 is not a theme key']);
    const ok = nodeOf(Text({ color: 'success', children: 'state' }));
    const failed = nodeOf(Text({ color: 'error', children: 'state' }));
    expect(colorOnlyProblems({ ok, failed })).toEqual(['ok and failed: the same text without color']);
  });

  it('flag a timer that animates and two polls at once', () => {
    expect(
      clockProblems([
        { kind: 'every', ms: 100, cancelled: false },
        { kind: 'every', ms: POLL_MS, cancelled: false },
        { kind: 'after', ms: 16, cancelled: true },
      ]),
    ).toEqual([
      'every 100 ms: a repeating timer other than the poll',
      'after 16 ms: a one-shot timer other than the debounce',
      '2 polls running at once',
    ]);
  });
});
