import type { ProcessRunInit, ProcessRunResult } from '../mod-api';
import { runWrite, WRITE_TIMEOUT_MS, writeArgv, type RunProcess } from './write';

const ROOT = '/home/dev/project';

function fakeExec(answer: ProcessRunResult | Error) {
  const calls: { argv: readonly string[]; init: ProcessRunInit | undefined }[] = [];
  const exec: RunProcess = async (argv, init) => {
    calls.push({ argv, init });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { exec, calls };
}

describe('writeArgv', () => {
  it('gives up with the reason and --yes, through the plan’s own task.sh', () => {
    expect(writeArgv(ROOT, 'recipes', { verb: 'giveup', id: 'F1-02', reason: 'no longer needed' })).toEqual([
      'sh',
      '/home/dev/project/agent_plans/recipes/task.sh',
      'giveup',
      'F1-02',
      '--reason',
      'no longer needed',
      '--yes',
    ]);
  });

  it('reopens with the ID alone', () => {
    expect(writeArgv(ROOT, 'recipes', { verb: 'reopen', id: 'F1-02' })).toEqual([
      'sh',
      '/home/dev/project/agent_plans/recipes/task.sh',
      'reopen',
      'F1-02',
    ]);
  });

  it('trashes the whole plan with --yes and no ID', () => {
    expect(writeArgv(ROOT, 'recipes', { verb: 'trash' })).toEqual([
      'sh',
      '/home/dev/project/agent_plans/recipes/task.sh',
      'trash',
      '--yes',
    ]);
  });

  it('keeps a reason with spaces, quotes and a dollar as one argument', () => {
    const reason = `the "soup" isn't $HOME; rm -rf`;
    const argv = writeArgv(ROOT, 'recipes', { verb: 'giveup', id: 'F1-02', reason });
    expect(argv).toHaveLength(7);
    expect(argv[5]).toBe(reason);
  });

  it('joins a root that ends in a slash without doubling it', () => {
    expect(writeArgv(`${ROOT}/`, 'recipes', { verb: 'reopen', id: 'F1-02' })[1]).toBe('/home/dev/project/agent_plans/recipes/task.sh');
  });

  it('refuses a plan name that is not a folder of agent_plans/', () => {
    for (const name of ['', '.', '..', '../other', 'a/b', '_ideas', '.hidden', 'a\\b']) {
      expect(() => writeArgv(ROOT, name, { verb: 'reopen', id: 'F1-02' })).toThrow(/plan name/);
    }
  });
});

describe('runWrite', () => {
  it('runs at the root with a timeout over the lock’s wait, and exit 0 is done', async () => {
    const { exec, calls } = fakeExec({ exitCode: 0, stdout: 'ok\n', stderr: '' });
    await expect(runWrite(exec, ROOT, 'recipes', { verb: 'reopen', id: 'F1-02' })).resolves.toEqual({ kind: 'done', stdout: 'ok\n' });
    expect(calls).toEqual([
      {
        argv: ['sh', '/home/dev/project/agent_plans/recipes/task.sh', 'reopen', 'F1-02'],
        init: { cwd: ROOT, timeoutMs: WRITE_TIMEOUT_MS },
      },
    ]);
    expect(WRITE_TIMEOUT_MS).toBeGreaterThan(10_000);
  });

  it('a non-zero exit is the script’s refusal, its stderr trimmed', async () => {
    const { exec } = fakeExec({ exitCode: 1, stdout: '', stderr: 'F1-02 is «in-progress».\n' });
    await expect(runWrite(exec, ROOT, 'recipes', { verb: 'giveup', id: 'F1-02', reason: 'gone' })).resolves.toEqual({
      kind: 'refused',
      text: 'F1-02 is «in-progress».',
    });
  });

  it('a refusal with no stderr says the exit code', async () => {
    const { exec } = fakeExec({ exitCode: 2, stdout: '', stderr: '  ' });
    await expect(runWrite(exec, ROOT, 'recipes', { verb: 'reopen', id: 'F1-02' })).resolves.toEqual({ kind: 'refused', text: 'exit 2' });
  });

  it('a rejection is a run that did not happen', async () => {
    const { exec } = fakeExec(new Error('spawn sh ENOENT'));
    await expect(runWrite(exec, ROOT, 'recipes', { verb: 'reopen', id: 'F1-02' })).resolves.toEqual({
      kind: 'not-run',
      error: 'spawn sh ENOENT',
    });
  });

  it('a trash that exits 0 hands back where the plan went', async () => {
    const { exec, calls } = fakeExec({ exitCode: 0, stdout: 'agent_plans/_trash/recipes-20261117T130200Z\n', stderr: '' });
    await expect(runWrite(exec, ROOT, 'recipes', { verb: 'trash' })).resolves.toEqual({
      kind: 'done',
      stdout: 'agent_plans/_trash/recipes-20261117T130200Z\n',
    });
    expect(calls[0]?.init).toEqual({ cwd: ROOT, timeoutMs: WRITE_TIMEOUT_MS });
  });

  it('a bad plan name never reaches the process', async () => {
    const { exec, calls } = fakeExec({ exitCode: 0, stdout: '', stderr: '' });
    await expect(runWrite(exec, ROOT, '..', { verb: 'reopen', id: 'F1-02' })).resolves.toMatchObject({ kind: 'not-run' });
    expect(calls).toEqual([]);
  });
});
