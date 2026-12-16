// A `$.fs` in memory for the mod's tests: files by absolute path, folders derived from them. It answers as Claude Code
// does where the reader cares: a missing file or folder rejects with ENOENT, a folder's entries carry `mtimeMs` (0 for a
// folder), and a path given as a link lists as `other`. It counts the calls, so a test can say what a read cost.
import type { FsEntry } from '../mod-api';
import type { ModFs } from '../data/files';

export interface MemoryFs extends ModFs {
  /** Sets a file's text; its `mtimeMs` moves on by one unless given. */
  write(path: string, text: string, mtimeMs?: number): void;
  remove(path: string): void;
  /** The calls made so far, by kind. */
  readonly calls: { list: number; read: number; exists: number };
  /** The path of each read, in order. */
  readonly readPaths: readonly string[];
}

function missing(path: string): Error {
  return Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), { code: 'ENOENT' });
}

/**
 * `files` maps an absolute path to its text; `links` are folder paths that list as `other` in their parent (a symbolic
 * link, which `$.fs.list` does not follow); `failures` reject the read or the list of a path with that error.
 */
export function memoryFs(
  files: Record<string, string>,
  options: { links?: readonly string[]; failures?: Record<string, Error> } = {},
): MemoryFs {
  const texts = new Map<string, { text: string; mtimeMs: number }>();
  let clock = 1;
  const calls = { list: 0, read: 0, exists: 0 };
  const readPaths: string[] = [];
  const links = new Set(options.links ?? []);
  const failures = options.failures ?? {};
  for (const [path, text] of Object.entries(files)) texts.set(path, { text, mtimeMs: clock++ });

  const isFolder = (path: string) => {
    const prefix = path.endsWith('/') ? path : `${path}/`;
    for (const file of texts.keys()) if (file.startsWith(prefix)) return true;
    return false;
  };

  return {
    calls,
    readPaths,
    write(path, text, mtimeMs) {
      texts.set(path, { text, mtimeMs: mtimeMs ?? clock++ });
    },
    remove(path) {
      texts.delete(path);
    },
    exists: async (path) => {
      calls.exists++;
      return texts.has(path) || isFolder(path);
    },
    read: async (path) => {
      calls.read++;
      readPaths.push(path);
      const failure = failures[path];
      if (failure) throw failure;
      const found = texts.get(path);
      if (!found) throw missing(path);
      return found.text;
    },
    list: async (path = '.') => {
      calls.list++;
      const failure = failures[path];
      if (failure) throw failure;
      const folder = path.replace(/\/+$/, '');
      if (!isFolder(folder)) throw missing(path);
      const entries = new Map<string, FsEntry>();
      for (const [file, { mtimeMs, text }] of texts) {
        if (!file.startsWith(`${folder}/`)) continue;
        const rest = file.slice(folder.length + 1);
        const cut = rest.indexOf('/');
        const name = cut < 0 ? rest : rest.slice(0, cut);
        if (entries.has(name)) continue;
        const full = `${folder}/${name}`;
        if (links.has(full)) entries.set(name, { name, kind: 'other', size: 0, mtimeMs: 0, isLink: true });
        else if (cut < 0) entries.set(name, { name, kind: 'file', size: text.length, mtimeMs, isLink: false });
        else entries.set(name, { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false });
      }
      return [...entries.values()];
    },
  };
}
