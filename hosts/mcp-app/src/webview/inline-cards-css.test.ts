import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The primary button draws its label in the inverse text color on the inverse background. A hover rule that swaps only
// the background (the neutral one of the other buttons) leaves that label on a background of the wrong tone, where the
// Claude theme hides it.
const css = readFileSync(join(import.meta.dirname, '../../media/inline-cards.css'), 'utf8');

interface FlatRule {
  selectors: string[];
  declarations: Record<string, string>;
}

/** The top-level rules of the stylesheet, comments removed; enough for this file, which nests only inside @media. */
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

/** Whether a hover selector reaches a `.ag-btn-pri` button. */
function hoverReachesPrimary(selector: string): boolean {
  if (!selector.includes(':hover')) return false;
  if (selector.includes('.ag-btn-pri')) return !selector.includes(':not(.ag-btn-pri)');
  const last = selector.split(' ').pop() ?? '';
  return last.startsWith('.ag-btn:') || last === '.ag-btn';
}

describe('inline-cards.css primary button', () => {
  const rules = flatRules(css);

  it('keeps the inverse background and label pair outside hover', () => {
    const pri = rules.find((r) => r.selectors.includes('.ag-btn-pri'));
    expect(pri?.declarations.background).toBe('var(--pr-btn-bg)');
    expect(pri?.declarations.color).toBe('var(--pr-btn-fg)');
  });

  it('no hover rule that reaches the primary button swaps its background for another tone', () => {
    const reaching = rules.filter((r) => r.selectors.some(hoverReachesPrimary));
    expect(reaching.length).toBeGreaterThan(0);
    for (const rule of reaching) {
      const background = rule.declarations.background ?? rule.declarations['background-color'];
      if (background !== undefined) expect(background, rule.selectors.join(', ')).toContain('--pr-btn-bg');
      const color = rule.declarations.color;
      if (color !== undefined) expect(color, rule.selectors.join(', ')).toContain('--pr-btn-fg');
    }
  });
});
