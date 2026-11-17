// The polling's fingerprint: the names and the `mtimeMs` of the files the reader reads, taken from `$.fs.list` of their
// folders (which already carries each file's `mtimeMs`), so a poll costs one list per folder and no read or stat per
// file. The folders: `agent_plans/`, each plan's, its `phase-*` and `notes/` (the run log), and `_ideas/`.
import type { FsEntry } from '../mod-api';
import type { ModFs } from './files';

const MISSING = '-';

async function listed(fs: Pick<ModFs, 'list'>, folder: string): Promise<FsEntry[] | undefined> {
  try {
    return await fs.list(folder);
  } catch {
    return undefined;
  }
}

/** One line per entry, in name order: a file with its time and size, anything else by kind. */
function linesOf(folder: string, entries: readonly FsEntry[] | undefined): string[] {
  if (!entries) return [`${folder} ${MISSING}`];
  return entries
    .map((e) => `${folder}/${e.name} ${e.kind === 'file' ? `${e.mtimeMs}:${e.size}` : e.kind}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

async function planLines(fs: Pick<ModFs, 'list'>, base: string, name: string): Promise<string[]> {
  const folder = `${base}/${name}`;
  const entries = await listed(fs, folder);
  const inner = (entries ?? []).filter((e) => e.kind === 'dir' && (e.name.startsWith('phase-') || e.name === 'notes'));
  const nested = await Promise.all(inner.map(async (e) => linesOf(`${folder}/${e.name}`, await listed(fs, `${folder}/${e.name}`))));
  return [...linesOf(folder, entries), ...nested.flat()];
}

/** The fingerprint of the plans and ideas under `root`: it changes when what the reader would read changes. */
export async function fingerprint(fs: Pick<ModFs, 'list'>, root: string): Promise<string> {
  const base = `${root.replace(/\/+$/, '')}/agent_plans`;
  const entries = await listed(fs, base);
  const folders = (entries ?? []).filter(
    (e) => e.kind === 'dir' && !e.name.startsWith('.') && (e.name === '_ideas' || !e.name.startsWith('_')),
  );
  const nested = await Promise.all(
    folders.map(async (e) =>
      e.name === '_ideas' ? linesOf(`${base}/_ideas`, await listed(fs, `${base}/_ideas`)) : planLines(fs, base, e.name),
    ),
  );
  return [...linesOf(base, entries), ...nested.flat()].join('\n');
}
