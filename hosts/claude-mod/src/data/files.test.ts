import type { FsEntry } from '../mod-api';
import { modFiles, type ModFs } from './files';

function missing(path: string): Error {
  return Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), { code: 'ENOENT' });
}

/** A `$.fs` over a map of paths: a folder is an entry list, a file its text. */
function fakeFs(tree: Record<string, FsEntry[] | string>, fail: Record<string, Error> = {}): ModFs {
  return {
    exists: async (path) => path in tree,
    read: async (path) => {
      const failure = fail[path];
      if (failure) throw failure;
      const found = tree[path];
      if (typeof found !== 'string') throw missing(path);
      return found;
    },
    list: async (path = '.') => {
      const failure = fail[path];
      if (failure) throw failure;
      const found = tree[path];
      if (!Array.isArray(found)) throw missing(path);
      return found;
    },
  };
}

const entry = (name: string, kind: FsEntry['kind'], mtimeMs = 0): FsEntry => ({ name, kind, size: 0, mtimeMs, isLink: kind === 'other' });

describe('modFiles', () => {
  const tree = {
    '/p/agent_plans': [entry('a', 'dir'), entry('README.md', 'file', 5), entry('linked', 'other')],
    '/p/agent_plans/README.md': 'hello',
  };

  it('lists a folder, with `dir` as a directory and everything else as not', async () => {
    expect(await modFiles(fakeFs(tree)).list('/p/agent_plans')).toEqual([
      { name: 'a', directory: true },
      { name: 'README.md', directory: false },
      { name: 'linked', directory: false },
    ]);
  });

  it('a folder that does not exist: undefined', async () => {
    expect(await modFiles(fakeFs(tree)).list('/p/nothing')).toBeUndefined();
  });

  it('reads a file, and a file that does not exist gives undefined', async () => {
    const files = modFiles(fakeFs(tree));
    expect(await files.read('/p/agent_plans/README.md')).toBe('hello');
    expect(await files.read('/p/agent_plans/plan.json')).toBeUndefined();
  });

  it('a rejection without ENOENT on a path that is not there: still undefined (asked with exists)', async () => {
    const files = modFiles(fakeFs(tree, { '/p/gone.md': new Error('missing'), '/p/gone': new Error('missing') }));
    expect(await files.read('/p/gone.md')).toBeUndefined();
    expect(await files.list('/p/gone')).toBeUndefined();
  });

  it('any other error rejects: a denied read or list', async () => {
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const files = modFiles(fakeFs(tree, { '/p/agent_plans/README.md': denied, '/p/agent_plans': denied }));
    await expect(files.read('/p/agent_plans/README.md')).rejects.toThrow('EACCES');
    await expect(files.list('/p/agent_plans')).rejects.toThrow('EACCES');
  });

  it('joins with a slash, without doubling it', () => {
    const files = modFiles(fakeFs(tree));
    expect(files.join('/p', 'agent_plans', 'a')).toBe('/p/agent_plans/a');
    expect(files.join('/p/', 'agent_plans')).toBe('/p/agent_plans');
  });
});
