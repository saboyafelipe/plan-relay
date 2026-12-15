// The fields of the wide shape (owns, role, paused, shape) survive validation, and an old object without them stays valid.
import { validateStatus, type PlanStatus } from './contract';

const base: PlanStatus = {
  contract: 1,
  name: 'p',
  language: 'en',
  profile: 'full',
  scripts_version: 26,
  progress: { done: 0, total: 1, pct: 0, in_progress: 1, draft: 0 },
  phases: [],
  tasks: [
    {
      id: 'F1-01',
      title: 'T',
      status: 'in-progress',
      type: 'code',
      track: 'x',
      tier: 'senior',
      repos: [],
      blocked_by: ['F0-01'],
      waiting_on: [],
      group: 'in-progress',
      unblocks: 0,
      started: null,
      finished: null,
      next_step: null,
      file: 'phase-1/F1-01-t.md',
    },
  ],
  parallel: [],
  run: null,
};

describe('validateStatus, wide shape', () => {
  it('keeps owns, role, paused and shape', () => {
    const wide = {
      ...base,
      shape: 'wide',
      tasks: [{ ...base.tasks[0], owns: ['a/**', '[x]'], role: 'leaf', paused: true }],
    };
    expect(validateStatus(wide)).toStrictEqual(wide);
  });

  it('reads an output without the keys as it was', () => {
    expect(validateStatus(base)).toStrictEqual(base);
  });

  it('refuses a paused that is not a boolean and an owns that is not a list', () => {
    expect(validateStatus({ ...base, tasks: [{ ...base.tasks[0], paused: 'yes' }] })).toHaveProperty('error');
    expect(validateStatus({ ...base, tasks: [{ ...base.tasks[0], owns: 'a' }] })).toHaveProperty('error');
  });
});
