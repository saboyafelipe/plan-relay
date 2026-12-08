// The pane's four accessibility checks, as functions over the element tree a render returned with the fake elements
// (testing/ui.ts) and over the timers the mod asked for. Each returns the problems found, so a test expects `[]`.
// 1. Every action is a Button with `onPress`, a non-empty text and a key of its own, and none is only reachable inside a
//    Box hidden until `hover`.
// 2. With every color prop removed, the states stay apart by their text or glyph.
// 3. Every color is a key of the person's theme, never a hex or a free name; the card's translucent background is the
//    one exception.
// 4. The clock only polls: the one repeating timer is the minute's poll; the debounce is the only one-shot timer.
import type { ThemeKey } from '../mod-api';
import { CARD_BACKGROUND } from '../pane/pieces';
import { DEBOUNCE_MS, POLL_MS, SIGNAL_MS } from '../refresh';
import type { TimerRecord } from './clock';
import { textOf, walk, type UiNode } from './ui';

export const THEME_KEYS: readonly ThemeKey[] = [
  'text',
  'inverseText',
  'inactive',
  'subtle',
  'suggestion',
  'remember',
  'success',
  'error',
  'warning',
  'merged',
  'claude',
  'permission',
  'planMode',
  'autoAccept',
  'promptBorder',
  'bashBorder',
  'ide',
  'diffAdded',
  'diffRemoved',
  'diffAddedDimmed',
  'diffRemovedDimmed',
  'diffAddedWord',
  'diffRemovedWord',
];

const COLOR_PROPS = ['color', 'backgroundColor', 'borderColor', 'dimColor'] as const;

function name(node: UiNode): string {
  return `${node.type}${typeof node.props.key === 'string' ? `#${node.props.key}` : ''}`;
}

/** Check 1: the actions are Buttons the keyboard reaches. */
export function actionProblems(tree: UiNode): string[] {
  const problems: string[] = [];
  const keys = new Map<string, number>();
  for (const { node, ancestors } of walk(tree)) {
    const handlers = Object.entries(node.props).filter(([, v]) => typeof v === 'function');
    if (node.type !== 'Button') {
      // An Input or a Select carries its own handler; any other element with one is an action that is not a Button.
      if (handlers.length > 0 && node.type !== 'Input' && node.type !== 'Select')
        problems.push(`${name(node)}: an action that is not a Button`);
      continue;
    }
    if (typeof node.props.onPress !== 'function') problems.push(`${name(node)}: no onPress`);
    if (textOf(node).trim() === '') problems.push(`${name(node)}: no text`);
    const key = node.props.key;
    if (typeof key !== 'string' || key === '') problems.push(`${name(node)}: no key`);
    else keys.set(key, (keys.get(key) ?? 0) + 1);
    if (ancestors.some((a) => a.props.display === 'none')) problems.push(`${name(node)}: inside a Box shown only on hover`);
  }
  for (const [key, count] of keys) if (count > 1) problems.push(`Button#${key}: key used ${count} times`);
  return problems;
}

/** The tree with every color prop removed: what a person who does not see the colors gets. */
export function colorless(tree: UiNode): UiNode {
  const props = Object.fromEntries(Object.entries(tree.props).filter(([k]) => !(COLOR_PROPS as readonly string[]).includes(k)));
  return { type: tree.type, props, children: tree.children.map((c) => (typeof c === 'string' ? c : colorless(c))) };
}

/** Check 2: trees of different states, by state name, must read apart with the colors removed. */
export function colorOnlyProblems(states: Readonly<Record<string, UiNode>>): string[] {
  const seen = new Map<string, string>();
  const problems: string[] = [];
  for (const [state, tree] of Object.entries(states)) {
    const text = textOf(colorless(tree));
    const before = seen.get(text);
    if (before !== undefined) problems.push(`${before} and ${state}: the same text without color`);
    else seen.set(text, state);
  }
  return problems;
}

/** Check 3: only theme keys as colors; the one raw color is the card's translucent gray, a background that suits both themes. */
export function themeProblems(tree: UiNode): string[] {
  const problems: string[] = [];
  for (const { node } of walk(tree)) {
    for (const prop of ['color', 'backgroundColor', 'borderColor']) {
      const value = node.props[prop];
      if (value === undefined || (THEME_KEYS as readonly unknown[]).includes(value)) continue;
      if (prop === 'backgroundColor' && value === CARD_BACKGROUND) continue;
      const shown = typeof value === 'string' ? value : JSON.stringify(value);
      problems.push(`${name(node)}: ${prop} ${shown} is not a theme key`);
    }
  }
  return problems;
}

/**
 * Check 4: the timers the mod asked for are the poll, one at a time (the two-second tick that reads the FileChanged
 * stamp and polls every minute), and the debounce: nothing that animates. The tick redraws nothing by itself.
 */
export function clockProblems(timers: readonly TimerRecord[]): string[] {
  const problems: string[] = [];
  for (const t of timers) {
    if (t.kind === 'every' && t.ms !== POLL_MS && t.ms !== SIGNAL_MS)
      problems.push(`every ${t.ms} ms: a repeating timer other than the poll`);
    if (t.kind === 'after' && t.ms !== DEBOUNCE_MS) problems.push(`after ${t.ms} ms: a one-shot timer other than the debounce`);
  }
  const polls = timers.filter((t) => t.kind === 'every' && !t.cancelled).length;
  if (polls > 1) problems.push(`${polls} polls running at once`);
  return problems;
}
