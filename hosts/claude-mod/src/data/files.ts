// The reader's `Files` over Claude Code's `$.fs`: the pane reads the plans in TypeScript, so opening it never runs code of
// the workspace. `$.fs` rejects where the reader expects `undefined` (a file or a folder that is not there), and this
// adapter turns that one case into `undefined`; every other error still rejects.
import type { Entry, Files } from '@plan-relay/reader';
import type { Dollar } from '../mod-api';

/** The part of `$.fs` the adapter reads with. */
export type ModFs = Pick<Dollar['fs'], 'exists' | 'read' | 'list'>;

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Whether the rejection says the path is missing, by its code or, when the code did not cross over, by its text. */
function saysMissing(error: unknown): boolean {
  const code = codeOf(error);
  if (code === 'ENOENT' || code === 'ENOTDIR') return true;
  return error instanceof Error && /\b(?:ENOENT|ENOTDIR)\b/.test(error.message);
}

/** `undefined` when the call rejected because `path` is not there; any other rejection goes on. */
async function orMissing<T>(fs: ModFs, path: string, call: () => Promise<T>): Promise<T | undefined> {
  try {
    return await call();
  } catch (error) {
    if (saysMissing(error)) return undefined;
    // A rejection that does not say why: the path is asked for, and only a path that is there keeps the error.
    let exists = true;
    try {
      exists = await fs.exists(path);
    } catch {
      // Unknown: the first error stands.
    }
    if (!exists) return undefined;
    throw error;
  }
}

export function modFiles(fs: ModFs): Files {
  return {
    async list(folder) {
      const entries = await orMissing(fs, folder, () => fs.list(folder));
      return entries?.map((e): Entry => ({ name: e.name, directory: e.kind === 'dir' }));
    },
    read: (file) => orMissing(fs, file, () => fs.read(file)),
    join: (...parts) =>
      parts
        .filter((p) => p !== '')
        .map((p, i) => (i === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, '')))
        .join('/'),
  };
}
