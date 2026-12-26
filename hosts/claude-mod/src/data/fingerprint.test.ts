import { memoryFs } from '../testing/fs';
import { fingerprint } from './fingerprint';

const ROOT = '/home/dev/project';
const PLAN = `${ROOT}/agent_plans/recipes`;

function project() {
  return memoryFs({
    [`${PLAN}/plan.json`]: '{}',
    [`${PLAN}/status.sh`]: '',
    [`${PLAN}/phase-0-base/F0-01-a.md`]: 'Status: ready\n',
    [`${PLAN}/notes/run-2026-11-17.md`]: '# run\n',
    [`${PLAN}/research/P01.md`]: 'notes',
    [`${ROOT}/agent_plans/_ideas/dark.md`]: 'Status: open\n',
  });
}

describe('fingerprint', () => {
  it('stays the same while nothing the reader reads changes', async () => {
    const fs = project();
    const before = await fingerprint(fs, ROOT);
    fs.write(`${PLAN}/research/P01.md`, 'more notes');
    expect(await fingerprint(fs, ROOT)).toBe(before);
  });

  it('changes with a task written, a task added, a run note, plan.json, an idea and a new plan', async () => {
    const changes: ((fs: ReturnType<typeof project>) => void)[] = [
      (fs) => fs.write(`${PLAN}/phase-0-base/F0-01-a.md`, 'Status: in-progress\n'),
      (fs) => fs.write(`${PLAN}/phase-0-base/F0-02-b.md`, 'Status: ready\n'),
      (fs) => fs.write(`${PLAN}/phase-1-next/F1-01-c.md`, 'Status: draft\n'),
      (fs) => fs.write(`${PLAN}/notes/run-2026-11-17.md`, '# run\n## Closing\n'),
      (fs) => fs.write(`${PLAN}/plan.json`, '{"contract":1}'),
      (fs) => fs.write(`${ROOT}/agent_plans/_ideas/light.md`, 'Status: open\n'),
      (fs) => fs.remove(`${ROOT}/agent_plans/_ideas/dark.md`),
      (fs) => fs.write(`${ROOT}/agent_plans/other/plan.json`, '{}'),
    ];
    for (const change of changes) {
      const fs = project();
      const before = await fingerprint(fs, ROOT);
      change(fs);
      expect(await fingerprint(fs, ROOT)).not.toBe(before);
    }
  });

  it("changes with the project's size table written, edited and removed", async () => {
    const table = `${ROOT}/agent_plans/_sizes.tsv`;
    const fs = project();
    const without = await fingerprint(fs, ROOT);
    fs.write(table, 'small 1 2 3 4\n');
    const written = await fingerprint(fs, ROOT);
    expect(written).not.toBe(without);
    fs.write(table, 'small 10 20 30 40\n');
    expect(await fingerprint(fs, ROOT)).not.toBe(written);
    fs.remove(table);
    expect(await fingerprint(fs, ROOT)).toBe(without);
  });

  it('lists folders only, one per plan, phase, notes and _ideas: no read and no stat per file', async () => {
    const fs = project();
    await fingerprint(fs, ROOT);
    // agent_plans/, the plan, its phase, its notes/, _ideas/.
    expect(fs.calls).toEqual({ list: 5, read: 0, exists: 0 });
  });

  it('a plan or phase folder that cannot be listed gives a placeholder line, and the rest still counts', async () => {
    const failures = { [PLAN]: new Error('EACCES') };
    const fs = memoryFs({ [`${PLAN}/plan.json`]: '{}', [`${ROOT}/agent_plans/_ideas/dark.md`]: 'x' }, { failures });
    const before = await fingerprint(fs, ROOT);
    expect(before).toContain(`${PLAN} -`);
    fs.write(`${ROOT}/agent_plans/_ideas/light.md`, 'x');
    expect(await fingerprint(fs, ROOT)).not.toBe(before);

    const phase = `${PLAN}/phase-0-base`;
    const broken = memoryFs({ [`${phase}/F0-01-a.md`]: 'x' }, { failures: { [phase]: new Error('EACCES') } });
    expect(await fingerprint(broken, ROOT)).toContain(`${phase} -`);
  });

  it('no agent_plans/ is a fingerprint too, and the folder appearing changes it', async () => {
    const fs = memoryFs({ [`${ROOT}/README.md`]: '' });
    const before = await fingerprint(fs, ROOT);
    fs.write(`${PLAN}/plan.json`, '{}');
    expect(await fingerprint(fs, ROOT)).not.toBe(before);
  });
});
