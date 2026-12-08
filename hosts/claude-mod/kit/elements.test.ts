// Run by `claude plugin test` through tools/mod-test.sh, never by vitest. It proves that the engine pinned for CI takes,
// in a Pane on each surface, every element and prop the slice in src/mod-api.d.ts declares for the pane's redesign. The
// tree is the test's own: the mod answers only its own pane id, so a Pane of another id falls through to the hook below.
import { test, expect } from 'claude-code/testing';

const SURFACES = ['terminal', 'desktop', 'vscode'] as const;
const PROBE = 'elements-probe';
const BAR = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="4"><rect width="20" height="4" fill="#888"/></svg>';
// The shapes progress.ts draws: a bar clipped to round ends with a track and a colored segment, and a ring with its arc
// dashed from the top.
const PLAN_BAR =
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="6" viewBox="0 0 160 6">' +
  '<clipPath id="c"><rect width="160" height="6" rx="3"/></clipPath>' +
  '<g clip-path="url(#c)"><rect x="0" width="160" height="6" fill="#8883"/><rect x="0" width="80" height="6" fill="#7fb685"/></g></svg>';
const PHASE_RING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14">' +
  '<circle cx="7" cy="7" r="5.5" fill="none" stroke="#8884" stroke-width="2"/>' +
  '<circle cx="7" cy="7" r="5.5" fill="none" stroke="#7fb685" stroke-width="2" stroke-linecap="round"' +
  ' stroke-dasharray="11.52 34.56" transform="rotate(-90 7 7)"/></svg>';

test('every element and prop the redesign declares mounts in a Pane on each surface', async ($, on) => {
  const pressed: string[] = [];
  on('ui.render', { component: 'Pane' }, ($, e) => {
    const elements = $.ui.resolve(e) as Record<string, (props: object) => unknown>;
    const { Box, Text, Button, Input, Select, Markdown, Progress } = elements;
    const Svg = elements.Svg;
    return Box({
      key: 'probe',
      flexDirection: 'column',
      width: '100%',
      minWidth: 0,
      padding: 'sm',
      gap: 'xs',
      children: [
        Box({
          key: 'row',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingX: 1,
          marginTop: 'xs',
          columnGap: 'sm',
          borderStyle: 'round',
          borderDimColor: true,
          backgroundColor: '#8881',
          hover: { scope: 'probe-row', backgroundColor: 'suggestion' },
          children: [
            Box({
              flexGrow: 1,
              flexShrink: 1,
              minWidth: 0,
              children: Text({
                size: 'heading',
                weight: 'semibold',
                color: 'success',
                backgroundColor: '#8882',
                wrap: 'clip',
                maxLines: 1,
                hover: { color: 'text', underline: true },
                children: 'F1-01 Probe',
              }),
            }),
            Text({ size: 'caption', mono: true, tabular: true, dimColor: true, wrap: 'truncate-end', children: '12/34' }),
            Box({
              display: 'none',
              height: 1,
              hover: { display: 'flex' },
              children: Button({
                key: 'probe-open',
                plain: true,
                dimColor: true,
                hotkey: '/',
                hover: { scope: 'probe-row', color: 'suggestion' },
                onPress: async () => undefined,
                children: 'Open ›',
              }),
            }),
          ],
        }),
        // The pane's pieces (src/pane/pieces.ts), with their props and nesting: a card around a section row and a task
        // line, each a keyed row lit on hover, a plain Button in a growing Box, the right column that never shrinks, and
        // the action revealed on hover in a Box with no key.
        Box({
          key: 'piece-card',
          flexDirection: 'column',
          borderStyle: 'round',
          backgroundColor: '#8881',
          paddingX: 'sm',
          children: [
            Box({
              key: 'line:piece-section',
              flexDirection: 'row',
              alignItems: 'center',
              columnGap: 1,
              width: '100%',
              hover: { backgroundColor: '#8883' },
              children: [
                // The section row leads with the phase's ring, outside the Button; the terminal gets the glyph.
                Svg ? Svg({ source: PHASE_RING, alt: '2 of 5 done', width: 14, height: 14 }) : Text({ dimColor: true, children: '◐' }),
                Box({
                  flexGrow: 1,
                  flexShrink: 1,
                  minWidth: 0,
                  children: [Button({ key: 'piece-section', plain: true, label: '▾ Phase 1', onPress: async () => undefined })],
                }),
                Box({ flexShrink: 0, children: [Text({ dimColor: true, size: 'caption', tabular: true, children: '2/5' })] }),
              ],
            }),
            Box({
              key: 'line:piece-task',
              flexDirection: 'row',
              alignItems: 'center',
              columnGap: 1,
              width: '100%',
              paddingLeft: 2,
              hover: { backgroundColor: '#8883' },
              children: [
                Box({
                  flexGrow: 1,
                  flexShrink: 1,
                  minWidth: 0,
                  children: [
                    Button({
                      key: 'piece-task',
                      plain: true,
                      onPress: async () => undefined,
                      children: [
                        Text({ color: 'suggestion', children: '◐' }),
                        ' ',
                        Text({ mono: true, dimColor: true, children: 'F1-02.1' }),
                        ' ',
                        Text({ wrap: 'truncate-end', children: 'Piece task line' }),
                      ],
                    }),
                  ],
                }),
                Box({
                  display: 'none',
                  flexShrink: 0,
                  hover: { display: 'flex' },
                  children: [Text({ color: 'claude', size: 'caption', children: 'Open ›' })],
                }),
                Box({ flexShrink: 0, children: [Text({ dimColor: true, size: 'caption', tabular: true, children: 'in progress' })] }),
              ],
            }),
          ],
        }),
        // The progress pieces (src/pane/progress.ts): the plan's bar and the phase's ring, each an Svg with its alt and
        // «done/total» beside it in a row that never shrinks; on the terminal, the text of today.
        Box({
          key: 'piece-bar',
          flexDirection: 'row',
          alignItems: 'center',
          columnGap: 1,
          flexShrink: 0,
          children: [
            Svg
              ? Svg({ source: PLAN_BAR, alt: '2 of 4 done, 50%, 2 free', width: 160, height: 6 })
              : Text({ dimColor: true, wrap: 'wrap', children: '50% · 2/4' }),
            Text({ dimColor: true, size: 'caption', tabular: true, children: '2/4' }),
          ],
        }),
        Box({
          key: 'piece-ring',
          flexDirection: 'row',
          alignItems: 'center',
          columnGap: 1,
          flexShrink: 0,
          children: [
            Svg ? Svg({ source: PHASE_RING, alt: '1 of 3 done', width: 14, height: 14 }) : Text({ dimColor: true, children: '◐' }),
            Text({ dimColor: true, size: 'caption', tabular: true, children: '1/3' }),
          ],
        }),
        // The answer line of a decision card (pieces.ts): one row that wraps, the Select, the reason field that grows from
        // a width of its own, and the primary Button that never shrinks.
        Box({
          key: 'piece-answer',
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 1,
          children: [
            Select({
              key: 'piece-select',
              options: [{ value: 'gas', label: 'Gas (recommended)' }, { value: 'wood' }],
              value: 'gas',
              onSelect: () => undefined,
            }),
            Box({
              flexGrow: 1,
              flexShrink: 1,
              minWidth: 40,
              children: [Input({ key: 'piece-reason', placeholder: 'Reason (optional)', value: '', onSubmit: () => undefined })],
            }),
            Box({
              flexShrink: 0,
              justifyContent: 'flex-end',
              children: [Button({ key: 'piece-answer-send', label: 'Answer…', variant: 'primary', onPress: async () => undefined })],
            }),
          ],
        }),
        Box({ overflowX: 'scroll', children: Text({ mono: true, children: 'a wide table row' }) }),
        Markdown({
          key: 'probe-md',
          text: 'See [the docs](https://example.com/docs).',
          dimColor: true,
          pressableLinks: ['https://example.com/docs'],
          onLinkPress: async (link: { href: string }) => {
            pressed.push(link.href);
          },
        }),
        Progress({ label: 'Queued' }),
        Progress({ label: 'Phase 1', value: 2, max: 5, valueText: '2 of 5', color: 'success' }),
        // The terminal has no Svg: the tree falls back to text there, as the pane does.
        Svg ? Svg({ source: BAR, alt: '50 percent', width: 40, height: 4 }) : Text({ children: '50 percent' }),
        Button({ key: 'probe-close', role: 'dismiss', onPress: async () => pressed.push(e.surface), children: 'Close' }),
      ],
    });
  });
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: PROBE });
    expect(await ui.find({ type: 'Text', text: /F1-01 Probe/ })).toBeDefined();
    expect(await ui.find({ type: 'Markdown' })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /Piece task line/ })).toBeDefined();
    expect(await ui.find({ text: /2\/5/ })).toBeDefined();
    // A surface may lower a Progress into its own Box and Text, so it is found by its label alone.
    expect(await ui.find({ text: /Queued/ })).toBeDefined();
    expect(await ui.find({ text: /Phase 1/ })).toBeDefined();
    if (surface === 'terminal') expect(await ui.find({ type: 'Svg' })).toBeUndefined();
    else expect(await ui.find({ type: 'Svg' })).toBeDefined();
    expect(await ui.find({ text: /1\/3/ })).toBeDefined();
    expect(await ui.find({ type: 'Select' })).toBeDefined();
    expect(await ui.find({ type: 'Input' })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /Answer…/ })).toBeDefined();
    // The tree is the test's, not the mod's: the engine names the test's hooks `test`.
    await ui.press({ key: 'probe-close', plugin: 'test' });
    await ui.unmount();
  }
  // onPress may return a promise since 2.1.337; the press waits for it.
  expect(pressed).toEqual([...SURFACES]);
});
