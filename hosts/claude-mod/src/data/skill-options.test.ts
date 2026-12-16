import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseDecisionDetails } from '@plan-relay/reader';

// The plan skill writes the prepared options of a decision task into the task, and the pane's inbox reads them back.
// The example in the skill text is the fixture, so the shape the skill asks for and the shape the reader parses
// cannot drift apart.
const AGENT = resolve(import.meta.dirname, '..', '..', '..', '..', 'agents', 'claude-code');

/** The fenced example of the skill whose first line is the options heading. */
function skillExample(skill: string, heading: string): string {
  const lines = readFileSync(join(AGENT, skill), 'utf8').split('\n');
  const start = lines.findIndex((line, i) => line.trim().startsWith('```') && lines[i + 1]?.trim() === heading);
  expect(start, `${skill} has no fenced example that starts with ${heading}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, i) => i > start && line.trim().startsWith('```'));
  expect(end).toBeGreaterThan(start);
  return lines.slice(start + 1, end).join('\n');
}

describe('the options section the plan skill writes', () => {
  it.each([
    ['en/skills/plan/SKILL.md', '## Options', 'Goal'],
    ['skills/plan/SKILL.md', '## Opções', 'Objetivo'],
  ])('reads the example of %s as prepared options, the recommended one marked', (skill, heading, goal) => {
    const task = `Status: in-progress\nType: decision\n\n# F1-01 - Pick\n\n## ${goal}\n\nPick one.\n\n${skillExample(skill, heading)}\n\n## Done when\n\n- [ ] Picked.\n\n## Log\n`;
    const details = parseDecisionDetails(task);
    expect(details.source).toBe('body');
    expect(details.prepared).toBe(true);
    expect(details.options.length).toBeGreaterThanOrEqual(2);
    for (const option of details.options) {
      expect(option.label).not.toMatch(/[()*—]|recomend|recommend/i);
      expect(option.description).not.toBe('');
      expect(option.cost).not.toBeNull();
      expect(option.consequence).not.toBeNull();
    }
    expect(details.options.map((o) => o.recommended)).toEqual(details.options.map((_, i) => i === 0));
    expect(details.recommendation?.startsWith(details.options[0]!.label)).toBe(true);
  });
});
