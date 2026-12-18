import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, type Declaration, type Rule } from 'postcss';

// The graph inside the «Dependencies» section of a plan card: the section's own button already names it, so the graph's
// title stays out of view there, and the graph sits on the tree indent of the rows above it. Elsewhere (the graph view of
// the MCP app) the graph keeps its title.
const root = parse(readFileSync(join(import.meta.dirname, 'css', 'graph.css'), 'utf8'));

function rule(selector: string): Record<string, string> {
  const found: Rule[] = [];
  root.walkRules((r) => {
    if (r.selectors.includes(selector)) found.push(r);
  });
  if (found.length === 0) throw new Error(`no rule for ${selector}`);
  const out: Record<string, string> = {};
  for (const r of found) r.walkDecls((d: Declaration) => void (out[d.prop] = d.value));
  return out;
}

describe('graph.css inside a plan card', () => {
  it('the graph sits on the tree indent of the rows above it', () => {
    expect(rule('.sec > .graph')['padding-left']).toBe('24px');
  });

  it('the graph title leaves the view there, the section button names it; outside a card it stays', () => {
    expect(rule('.sec > .graph > .graph-title').display).toBe('none');
    expect(rule('.graph-title').display).toBeUndefined();
  });
});
