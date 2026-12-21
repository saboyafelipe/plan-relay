// What a poll and a read cost on the panel's large plan (12 phases, 540 tasks) served by the in-memory `$.fs`: the
// fingerprint is the poll's cost every minute, the read the cost of each change. The bounds are loose on purpose (a
// slow CI machine); the numbers print, so a regression shows before it fails.
import { largePlan } from '@plan-relay/panel/testing';
import type { TaskGroup } from '@plan-relay/panel/model';
import { discover, discoverIdeas, readPlanTimelineFromFiles, readStatus } from '@plan-relay/reader';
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

/** `plans` plans of 20 tasks each: 18 closed decisions and code tasks, one decision and one human task waiting on you. */
function manyPlans(plans: number): Record<string, string> {
  const files: Record<string, string> = {};
  for (let p = 0; p < plans; p++) {
    const folder = `${ROOT}/agent_plans/plan-${String(p).padStart(2, '0')}`;
    files[`${folder}/plan.json`] = `{"contract":1,"name":"plan-${p}","source":null,"created":"2026-10-01T00:00Z"}`;
    for (let t = 1; t <= 20; t++) {
      const id = `F0-${String(t).padStart(2, '0')}`;
      const [status, type] = t === 1 ? ['ready', 'decision'] : t === 2 ? ['in-progress', 'human'] : ['done', t % 2 ? 'decision' : 'code'];
      files[`${folder}/phase-0-base/${id}-task.md`] =
        `Status: ${status}\nType: ${type}\nTrack: base\n\n# ${id} - Task ${t}\n\n## Done when\n\n- [x] One\n- [ ] Two\n`;
    }
  }
  return files;
}

describe('performance with many plans', () => {
  it('the inbox reads again only its open tasks, two per plan, and the read stays cheap; the numbers print', async () => {
    const PLANS = 40;
    const fs = memoryFs(manyPlans(PLANS));
    const read = await timed(() => readPlans(modFiles(fs), ROOT), 1);
    expect(read.result.inbox.map((p) => ('items' in p ? p.items.length : -1))).toEqual(Array.from({ length: PLANS }, () => 2));
    const plain = memoryFs(manyPlans(PLANS));
    const files = modFiles(plain);
    await Promise.all([
      discover(files, [ROOT]).then((found) =>
        Promise.all(
          found.map(async (p) =>
            'error' in p ? p : [await readStatus(files, p.folder), await readPlanTimelineFromFiles(files, p.folder)],
          ),
        ),
      ),
      discoverIdeas(files, [ROOT]),
    ]);
    expect(fs.calls.read - plain.calls.read).toBe(PLANS * 2);
    const again = await timed(() => readPlans(modFiles(fs), ROOT));
    console.info(`${PLANS} plans of 20 tasks: full read with the inbox ${again.ms} ms (best of 5)`);
    expect(again.ms).toBeLessThan(2000);
  });
});

describe('performance with a long archive', () => {
  it('an archived plan costs its plan.json and its SUMMARY.md only, never its tasks; the numbers print', async () => {
    const ARCHIVED = 60;
    const files = largePlanFiles();
    for (const [path, text] of Object.entries(manyPlans(ARCHIVED))) files[path.replace('/agent_plans/', '/agent_plans/_archive/')] = text;
    for (let p = 0; p < ARCHIVED; p++)
      files[`${ROOT}/agent_plans/_archive/plan-${String(p).padStart(2, '0')}/SUMMARY.md`] =
        `Plan: plan-${p}\nTasks done: 20\nTokens: 1000\n\n# plan-${p}\n\nDelivered.\n`;
    const fs = memoryFs(files);
    const read = await timed(() => readPlans(modFiles(fs), ROOT), 1);
    expect(read.result.history).toHaveLength(ARCHIVED);
    const archiveReads = fs.readPaths.filter((p) => p.includes('/agent_plans/_archive/'));
    expect(archiveReads).toHaveLength(ARCHIVED * 2);
    expect(archiveReads.every((p) => p.endsWith('/plan.json') || p.endsWith('/SUMMARY.md'))).toBe(true);
    const again = await timed(() => readPlans(modFiles(fs), ROOT));
    console.info(`large plan and ${ARCHIVED} archived plans: full read ${again.ms} ms (best of 5)`);
    expect(again.ms).toBeLessThan(2000);
  });
});
