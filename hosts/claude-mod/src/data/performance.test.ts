// What a poll and a read cost on the panel's large plan (12 phases, 540 tasks) served by the in-memory `$.fs`: the
// fingerprint is the poll's cost every minute, the read the cost of each change. The bounds are loose on purpose (a
// slow CI machine); the numbers print, so a regression shows before it fails.
import { largePlan } from '@plan-relay/panel/testing';
import type { TaskGroup } from '@plan-relay/panel/model';
import { memoryFs } from '../testing/fs';
import { fingerprint } from './fingerprint';
import { modFiles } from './files';
import { readPlans } from './load';

const ROOT = '/home/dev/project';
const PLAN = `${ROOT}/agent_plans/big`;

const STATUS: Record<TaskGroup, string> = {
  'in-progress': 'in-progress',
  available: 'ready',
  owner: 'ready',
  blocked: 'ready',
  draft: 'draft',
  done: 'done',
  cancelled: 'cancelled',
  abandoned: 'abandoned',
  invalid: 'unknown',
};

/** The large plan as the files the reader reads: plan.json and one task file per task, with its header. */
function largePlanFiles(): Record<string, string> {
  const files: Record<string, string> = {
    [`${PLAN}/plan.json`]: '{"contract":1,"name":"big","source":null,"created":"2026-10-01T00:00Z"}',
    [`${PLAN}/notes/run-2026-10-20.md`]: '# Run\n',
  };
  for (const t of largePlan().tasks) {
    const header = [
      `Status: ${STATUS[t.group]}`,
      ...(t.started ? [`Started: ${t.started}`] : []),
      ...(t.finished ? [`Finished: ${t.finished}`] : []),
      `Type: ${t.group === 'owner' ? 'decision' : t.type}`,
      `Track: ${t.track}`,
      `Tier: ${t.tier}`,
      ...(t.blocked_by.length ? [`Blocked by: ${t.blocked_by.join(', ')}`] : []),
    ];
    const log = t.next_step ? `\n## Log\n\n### 2026-10-20 — session 1\n- Next step: ${t.next_step}\n` : '';
    files[`${PLAN}/${t.file}`] = `${header.join('\n')}\n\n# ${t.id} - ${t.title}\n\n## Objective\n\nA task of the large plan.\n${log}`;
  }
  return files;
}

async function timed<T>(run: () => Promise<T>, times = 5): Promise<{ result: T; ms: number }> {
  let best = Infinity;
  let result: T | undefined;
  for (let i = 0; i < times; i++) {
    const start = performance.now();
    result = await run();
    best = Math.min(best, performance.now() - start);
  }
  return { result: result as T, ms: Math.round(best * 10) / 10 };
}

describe('performance with the large plan', () => {
  it('the fingerprint and the full read stay cheap; the numbers print', async () => {
    const fs = memoryFs(largePlanFiles());
    const print = await timed(() => fingerprint(fs, ROOT));
    const read = await timed(() => readPlans(modFiles(fs), ROOT));
    const [plan] = read.result.plans;
    expect(plan && 'status' in plan ? plan.status.tasks.length : 0).toBe(largePlan().tasks.length);
    console.info(`large plan (${largePlan().tasks.length} tasks): fingerprint ${print.ms} ms, full read ${read.ms} ms (best of 5)`);
    expect(print.ms).toBeLessThan(250);
    expect(read.ms).toBeLessThan(2000);
  });
});
