import { describe, expect, it } from 'vitest';
import type { PlanStatus, TaskStatus } from '../../../../core/reader/src/index.ts';
import { buildHumanTaskPayload, formatHumanTaskText, HUMAN_TASK_LIMITS, isHumanTaskRefusal } from './human-task.ts';
import { humanTaskBrief } from './screen-result.ts';

function makeTask(overrides: Partial<TaskStatus> & { id: string }): TaskStatus {
  return {
    title: `Task ${overrides.id}`,
    status: 'ready',
    type: 'human',
    track: 'core',
    tier: 'mid',
    repos: [],
    blocked_by: [],
    waiting_on: [],
    group: 'owner',
    unblocks: 0,
    started: null,
    finished: null,
    next_step: null,
    file: `phase-0-base/${overrides.id}-task.md`,
    ...overrides,
  };
}

function makeStatus(tasks: TaskStatus[]): PlanStatus {
  return {
    contract: 1,
    name: 'recipes',
    language: 'en',
    profile: 'full',
    scripts_version: 23,
    progress: { done: 0, total: tasks.length, pct: 0, in_progress: 0, draft: 0 },
    phases: [{ dir: 'phase-0-base', title: 'Phase 0 - Base', done: 0, total: tasks.length, in_progress: 0 }],
    tasks,
    parallel: [],
    run: null,
  };
}

const HUMAN_TEXT = [
  'Status: in-progress',
  'Type: human',
  'Started: 2026-12-07T10:00Z',
  '',
  '# F0-04 - Check the site on a real phone',
  '',
  '## Goal',
  '',
  'Open the published site on a phone and check the home page.',
  '',
  '## Steps',
  '',
  '1. **Android, Chrome:** open `https://recipes.example.com` with Wi-Fi off.',
  '2. **iPhone, Safari:** the same address.',
  '3. Write what failed in `notes/phone.md`.',
  '',
  '## Done when',
  '',
  '- [x] The home page loads in under 2 s.',
  '- [ ] The photos fit the screen.',
  '- [ ] `## Log` filled in.',
  '',
  '## Log',
  '',
].join('\n');

const base = { planDir: '/home/dev/project/agent_plans/recipes', workspaceDir: '/home/dev/project', locale: 'en' };

describe('buildHumanTaskPayload', () => {
  it('reads the goal, the steps and the checklist as the inbox reads them, with the plan and the phase', () => {
    const status = makeStatus([
      makeTask({
        id: 'F0-04',
        title: 'Check the site on a real phone',
        status: 'in-progress',
        group: 'in-progress',
        started: '2026-12-07T10:00Z',
      }),
    ]);
    const result = buildHumanTaskPayload({ ...base, status, id: 'F0-04', text: HUMAN_TEXT });
    if (isHumanTaskRefusal(result)) throw new Error(result.error);
    expect(result).toMatchObject({
      kind: 'human-task',
      planName: 'recipes',
      planRelativePath: 'agent_plans/recipes',
      language: 'en',
      phase: { dir: 'phase-0-base', title: 'Phase 0 - Base' },
      task: { id: 'F0-04', title: 'Check the site on a real phone', status: 'in-progress', started: '2026-12-07T10:00Z' },
      goal: 'Open the published site on a phone and check the home page.',
      checkedCount: 1,
      totalCount: 3,
      readyToClose: false,
      cut: { items: 0, omittedSteps: 0, omittedChecks: 0 },
    });
    expect(result.steps).toEqual([
      '**Android, Chrome:** open `https://recipes.example.com` with Wi-Fi off.',
      '**iPhone, Safari:** the same address.',
      'Write what failed in `notes/phone.md`.',
    ]);
    expect(result.checklist.map((c) => [c.text, c.checked])).toEqual([
      ['The home page loads in under 2 s.', true],
      ['The photos fit the screen.', false],
      ['`## Log` filled in.', false],
    ]);
    expect(result.doneCommand).toBe('/plan-relay:plan recipes F0-04 done');
  });

  it('keeps the fenced block of a step in the step the screen draws', () => {
    const status = makeStatus([makeTask({ id: 'F0-04', status: 'in-progress', group: 'in-progress' })]);
    const text = '# F0-04 - Domain\n\n## Steps\n\n1. Check with:\n\n   ```sh\n   dig +short www.example.test CNAME\n   ```\n';
    const result = buildHumanTaskPayload({ ...base, status, id: 'F0-04', text });
    if (isHumanTaskRefusal(result)) throw new Error(result.error);
    expect(result.steps).toEqual(['Check with:\n```sh\ndig +short www.example.test CNAME\n```']);
  });

  it('cuts a step that is too long, and leaves out the steps past the budget, never refusing the answer', () => {
    const long = 'x'.repeat(HUMAN_TASK_LIMITS.itemChars + 500);
    const many = Array.from({ length: 200 }, (_, i) => `${i + 1}. ${'y'.repeat(HUMAN_TASK_LIMITS.itemChars - 10)}`);
    const text = [
      'Type: human',
      '',
      '# F0-04 - Long',
      '',
      '## Steps',
      '',
      `1. ${long}`,
      ...many,
      '',
      '## Done when',
      '',
      '- [ ] Done',
      '',
    ].join('\n');
    const status = makeStatus([makeTask({ id: 'F0-04' })]);
    const result = buildHumanTaskPayload({ ...base, status, id: 'F0-04', text });
    if (isHumanTaskRefusal(result)) throw new Error(result.error);
    expect(result.steps[0]!.length).toBeLessThanOrEqual(HUMAN_TASK_LIMITS.itemChars + 1);
    expect(result.steps[0]!.endsWith('…')).toBe(true);
    expect(result.cut.items).toBe(1);
    expect(result.cut.omittedSteps).toBeGreaterThan(0);
    expect(result.steps.length + result.cut.omittedSteps).toBe(201);
    expect(JSON.stringify(result).length).toBeLessThan(HUMAN_TASK_LIMITS.totalChars + 5_000);
    expect(result.checklist).toHaveLength(1);
  });

  it('refuses a task that does not exist and a task that is not human, saying which', () => {
    const status = makeStatus([makeTask({ id: 'F0-01', type: 'code', group: 'available' })]);
    const missing = buildHumanTaskPayload({ ...base, status, id: 'F9-99', text: '' });
    expect(missing).toEqual({ error: 'Task F9-99 not found in the plan recipes.' });
    const code = buildHumanTaskPayload({ ...base, status, id: 'F0-01', text: '' });
    expect(code).toEqual({ error: 'Task F0-01 is not a human task (type code).' });
  });

  it('gives the model a short text and a brief, not the steps', () => {
    const status = makeStatus([makeTask({ id: 'F0-04', title: 'Check the site on a real phone' })]);
    const result = buildHumanTaskPayload({ ...base, status, id: 'F0-04', text: HUMAN_TEXT });
    if (isHumanTaskRefusal(result)) throw new Error(result.error);
    expect(formatHumanTaskText(result)).toBe(
      'recipes · F0-04 Check the site on a real phone — human task, 3 step(s), 1/3 checked. The screen shows the steps and the checklist.',
    );
    expect(humanTaskBrief(result)).toEqual({
      kind: 'human-task-brief',
      planName: 'recipes',
      planRelativePath: 'agent_plans/recipes',
      id: 'F0-04',
      title: 'Check the site on a real phone',
      status: 'ready',
      steps: 3,
      checkedCount: 1,
      totalCount: 3,
      readyToClose: false,
      cut: false,
    });
  });
});
