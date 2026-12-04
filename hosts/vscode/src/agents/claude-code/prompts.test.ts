// The prompts the panel sends come from the shared panel model; here, that the skills they cite exist in this agent's
// adapter.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..', '..');

describe('the skills of the prompts', () => {
  it('the skills cited exist in the adapter, and plan accepts "<plan> [ID]"', () => {
    for (const skill of ['map', 'plan', 'run', 'refine', 'idea']) {
      const text = readFileSync(resolve(ROOT, 'agents', 'claude-code', 'skills', skill, 'SKILL.md'), 'utf8');
      expect(text, skill).toContain(`name: ${skill}`);
    }
    const plan = readFileSync(resolve(ROOT, 'agents', 'claude-code', 'skills', 'plan', 'SKILL.md'), 'utf8');
    expect(plan).toContain('argument-hint: "<plano> [ID]"');
  });
});
