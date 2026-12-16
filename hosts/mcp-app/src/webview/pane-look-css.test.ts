import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The pane's visual language for the screens the MCP server serves: its own stylesheet, scoped under an attribute that
// only this package's HTML template puts on <html>, so the Antigravity panel, which embeds inline-cards.css and boots the
// same screens, keeps drawing as before.
const media = join(import.meta.dirname, '../../media');
const css = readFileSync(join(media, 'pane-look.css'), 'utf8');
const inlineCss = readFileSync(join(media, 'inline-cards.css'), 'utf8');
const mcpBuild = readFileSync(join(import.meta.dirname, '../../esbuild.mjs'), 'utf8');
const antigravityBuild = readFileSync(join(import.meta.dirname, '../../../antigravity/esbuild.mjs'), 'utf8');

const SCOPE = ":root[data-look='pane']";
const DARK = ":root[data-look='pane'][data-theme='dark']";

interface FlatRule {
  selectors: string[];
  declarations: Record<string, string>;
}

/** The rules of the stylesheet, comments removed; the file has no at-rules, so a flat split is enough. */
function flatRules(text: string): FlatRule[] {
  let plain = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      plain += text[i];
      i += 1;
    }
  }
  const rules: FlatRule[] = [];
  for (const chunk of plain.split('}')) {
    const open = chunk.lastIndexOf('{');
    if (open < 0) continue;
    const selectors = chunk
      .slice(0, open)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const declarations: Record<string, string> = {};
    for (const decl of chunk.slice(open + 1).split(';')) {
      const colon = decl.indexOf(':');
      if (colon > 0) declarations[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim();
    }
    rules.push({ selectors, declarations });
  }
  return rules;
}

const rules = flatRules(css);
const light = rules.find((r) => r.selectors.length === 1 && r.selectors[0] === SCOPE)?.declarations ?? {};
const dark = rules.find((r) => r.selectors.length === 1 && r.selectors[0] === DARK)?.declarations ?? {};

/** The names of the custom properties a `var(…)` reads in a declaration value. */
function varsRead(value: string): string[] {
  const names: string[] = [];
  let at = value.indexOf('var(');
  while (at >= 0) {
    let end = at + 4;
    while (end < value.length && value[end] !== ',' && value[end] !== ')') end += 1;
    names.push(value.slice(at + 4, end).trim());
    at = value.indexOf('var(', end);
  }
  return names;
}

// The values the pane draws with, per theme: the theme keys of its preview, the dim text and the card's line.
const THEMED: Record<string, { light: string; dark: string }> = {
  '--pl-success': { light: 'var(--color-text-success, #2c7a39)', dark: 'var(--color-text-success, #4eba65)' },
  '--pl-warning': { light: 'var(--color-text-warning, #966c1e)', dark: 'var(--color-text-warning, #ffc107)' },
  '--pl-suggestion': { light: 'var(--color-text-info, #5769f7)', dark: 'var(--color-text-info, #b1b9f9)' },
  '--pl-error': { light: 'var(--color-text-danger, #ab2b3f)', dark: 'var(--color-text-danger, #ff6b80)' },
  '--pl-dim': { light: 'var(--color-text-secondary, #6b6962)', dark: 'var(--color-text-secondary, #a09e96)' },
  '--pl-line': { light: 'rgba(0, 0, 0, 0.09)', dark: 'rgba(255, 255, 255, 0.08)' },
  '--pl-accent': { light: '#c15f3c', dark: '#d97757' },
};

// The values that are the same in both themes: translucent grays, the progress colors and the measures.
const SHARED: Record<string, string> = {
  '--pl-card-bg': '#8881',
  '--pl-lit-bg': '#8883',
  '--pl-radius': '10px',
  '--pl-progress-done': '#7fb685',
  '--pl-progress-run': '#7aa7d9',
  '--pl-progress-owner': '#e0ad4e',
  '--pl-bar-track': '#8883',
  '--pl-ring-track': '#8884',
  '--pl-bar-width': '160px',
  '--pl-bar-height': '6px',
  '--pl-ring-size': '14px',
  '--pl-size-caption': '11.5px',
  '--pl-size-body': '13px',
  '--pl-size-heading': '13.5px',
  '--pl-size-title': '15px',
  '--pl-space-xs': '4px',
  '--pl-space-sm': '8px',
  '--pl-space-md': '12px',
  '--pl-space-lg': '16px',
  '--pl-space-xl': '24px',
};

const STATES = ['in-progress', 'available', 'owner', 'blocked', 'draft', 'done', 'cancelled', 'abandoned', 'invalid'];

describe('pane-look.css variables', () => {
  it('sets every themed variable in the light and in the dark theme, with the pane value as the host fallback', () => {
    for (const [name, want] of Object.entries(THEMED)) {
      expect(light[name], name).toBe(want.light);
      expect(dark[name], name).toBe(want.dark);
    }
  });

  it('sets the shared values once, for both themes', () => {
    for (const [name, want] of Object.entries(SHARED)) {
      expect(light[name], name).toBe(want);
      expect(dark[name], name).toBeUndefined();
    }
  });

  it('defines every variable the stylesheet reads, apart from the host ones', () => {
    const defined = new Set([...Object.keys(light), ...Object.keys(dark)]);
    for (const rule of rules) {
      for (const value of Object.values(rule.declarations)) {
        for (const name of varsRead(value)) {
          if (name.startsWith('--color-') || name.startsWith('--font-')) continue;
          expect(defined.has(name), `${name} in ${rule.selectors.join(', ')}`).toBe(true);
        }
      }
    }
  });
});

describe('pane-look.css state colors', () => {
  it('colors each state as the pane does: with you is warning, waiting and the closed states are dim', () => {
    expect(light['--pl-state-owner']).toBe('var(--pl-warning)');
    expect(light['--pl-state-in-progress']).toBe('var(--pl-suggestion)');
    expect(light['--pl-state-done']).toBe('var(--pl-success)');
    expect(light['--pl-state-invalid']).toBe('var(--pl-error)');
    for (const state of ['available', 'blocked', 'draft', 'cancelled', 'abandoned']) {
      expect(light[`--pl-state-${state}`], state).toBe('var(--pl-dim)');
    }
  });

  it('has a state class per task group that takes its color from the state variable', () => {
    for (const state of STATES) {
      const rule = rules.find((r) => r.selectors.includes(`${SCOPE} .pl-state-${state}`));
      expect(rule?.declarations.color, state).toBe(`var(--pl-state-${state})`);
    }
  });
});

describe('pane-look.css classes', () => {
  const has = (cls: string): boolean => rules.some((r) => r.selectors.some((s) => s.startsWith(`${SCOPE} .${cls}`)));

  it('has the card, the section row, the task line, the right column, the state badge, the bar and the ring', () => {
    for (const cls of ['pl-card', 'pl-section', 'pl-task', 'pl-right', 'pl-state', 'pl-glyph', 'pl-id', 'pl-bar', 'pl-ring']) {
      expect(has(cls), cls).toBe(true);
    }
  });

  it('keeps the right column from shrinking and its numbers tabular', () => {
    const right = rules.find((r) => r.selectors.includes(`${SCOPE} .pl-right`));
    expect(right?.declarations['flex-shrink']).toBe('0');
    expect(right?.declarations['font-variant-numeric']).toBe('tabular-nums');
  });

  it("keeps the node card's glyph, id, title and badge on one line and the actions together at the right", () => {
    const decl = (selector: string): Record<string, string> =>
      rules.find((r) => r.selectors.includes(`${SCOPE} ${selector}`))?.declarations ?? {};
    const titleWrap = decl('.pl-card .ag-inspector-title-wrap');
    expect(titleWrap['flex-wrap']).toBe('nowrap');
    expect(titleWrap['min-width']).toBe('0');
    expect(decl('.pl-card .ag-inspector-title-wrap .pl-heading')['text-overflow']).toBe('ellipsis');
    expect(decl('.pl-card .ag-inspector-title-wrap .pl-badge')['margin-left']).toBe('0');
    // The head wraps whole actions to a row of their own instead of spreading the buttons over two rows beside the title.
    expect(decl('.pl-card .ag-inspector-head')['flex-wrap']).toBe('wrap');
    expect(decl('.pl-card .ag-inspector-actions')['margin-left']).toBe('auto');
  });
});

describe('pane-look.css screens', () => {
  const decl = (selector: string): Record<string, string> =>
    rules.find((r) => r.selectors.includes(`${SCOPE} ${selector}`))?.declarations ?? {};

  it('fills a graph node with an opaque color in both themes, so an edge under it does not show', () => {
    expect(decl('.ag-dag-node-box').fill).toBe('var(--pl-node-bg)');
    expect(light['--pl-node-bg']).toMatch(/^color-mix\(.*var\(--color-background-primary/);
    expect(dark['--pl-node-bg']).toMatch(/^color-mix\(.*var\(--color-background-primary/);
    // The translucent card tint would let the edge through.
    expect(light['--pl-node-bg']).not.toContain('--pl-card-bg');
  });

  it("ties the graph's scrollbar to the theme", () => {
    const canvas = decl('.pl-graph-canvas');
    expect(canvas['color-scheme']).toBe('light');
    expect(canvas['scrollbar-color']).toContain('transparent');
    const darkCanvas = rules.find((r) => r.selectors.includes(`${DARK} .pl-graph-canvas`));
    expect(darkCanvas?.declarations['color-scheme']).toBe('dark');
  });

  it('sizes the run table columns by content and lets only the task title cut', () => {
    expect(decl('.pl-run-table')['table-layout']).toBe('auto');
    const cell = decl('.pl-run-table td');
    expect(cell['white-space']).toBe('nowrap');
    expect(cell['text-overflow']).toBeUndefined();
    const title = rules.find((r) => r.selectors.includes(`${SCOPE} .pl-run-table td.pl-col-task`))?.declarations ?? {};
    expect(title['max-width']).toBe('0');
    expect(title['text-overflow']).toBe('ellipsis');
    for (const col of ['result', 'tier', 'time', 'tokens']) {
      const rule = rules.find((r) => r.selectors.includes(`${SCOPE} .pl-run-table .pl-col-${col}`));
      expect(rule?.declarations.width, col).toBe('1%');
      expect(rule?.declarations['white-space'], col).toBe('nowrap');
    }
  });

  it('wraps the KPI footer instead of cutting it', () => {
    const caption = decl('.pl-kpi-caption');
    expect(caption['white-space']).toBe('normal');
    expect(caption['text-overflow']).toBeUndefined();
  });
});

describe('pane-look.css isolation', () => {
  it('scopes every rule under the attribute only the MCP server screens carry', () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const selector of rule.selectors) expect(selector.startsWith(SCOPE), selector).toBe(true);
    }
  });

  it('leaves the shared stylesheet without the new look', () => {
    expect(inlineCss).not.toContain('--pl-');
    expect(inlineCss).not.toContain('data-look');
  });

  it('is embedded and switched on by the MCP server build only', () => {
    expect(mcpBuild).toContain('media/pane-look.css');
    expect(mcpBuild).toContain('data-look="pane"');
    expect(antigravityBuild).not.toContain('pane-look');
    expect(antigravityBuild).not.toContain('data-look');
  });

  it('ships the look in every built screen', () => {
    for (const name of ['graph.html', 'run-summary.html', 'human-task.html']) {
      const html = readFileSync(join(import.meta.dirname, '../../dist', name), 'utf8');
      expect(html, name).toContain('<html lang="en" data-look="pane">');
      expect(html, name).toContain('--pl-state-owner');
    }
  });
});
