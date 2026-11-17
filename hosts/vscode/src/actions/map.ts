// Map a `.md`: which workspace folder it is in, the relative path the skill receives, and whether that
// file already produced a plan (the `source` of a `plan.json`). Pure: the plans arrive already discovered.
import { isAbsolute, posix, relative, sep } from 'node:path';

// The warning before deleting a plan lives in the panel package, which the agent's own pane shares.
export { planNotice, type PlanNotice, type RunningWork } from '@plan-relay/panel';

export interface PlanWithOrigin {
  workspaceFolder: string;
  name: string;
  /** Absolute path of the plan folder. */
  folder: string;
  /** `source` of `plan.json`: relative to the project root; `null` when the plan came from the conversation. */
  origin: string | null;
}

export interface MapTarget<P extends PlanWithOrigin = PlanWithOrigin> {
  workspaceFolder: string;
  /** Relative to the workspace folder, with `/`, capitalization as on disk. */
  relativePath: string;
  existing: P | undefined;
}

/** Path of `md` relative to `folder`, or `undefined` when it is not inside it. */
function relativeInside(folder: string, md: string): string | undefined {
  const rel = relative(folder, md);
  if (rel === '' || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return undefined;
  return rel.split(sep).join('/');
}

/**
 * The target of "Create tasks from this plan" for the `.md` (absolute path): the workspace folder that contains it
 * (the deepest, when folders are nested), the relative path and the plan of that folder whose `origin` is
 * that path. With no folder that contains it, `undefined`. The comparison is exact: capitalization is not normalized.
 */
export function mapTarget<P extends PlanWithOrigin>(md: string, folders: string[], plans: P[]): MapTarget<P> | undefined {
  let best: { folder: string; rel: string } | undefined;
  for (const folder of folders) {
    const rel = relativeInside(folder, md);
    if (rel !== undefined && (!best || rel.length < best.rel.length)) best = { folder, rel };
  }
  if (!best) return undefined;
  const { folder, rel } = best;
  const existing = plans.find((p) => p.workspaceFolder === folder && p.origin !== null && posix.normalize(p.origin) === rel);
  return { workspaceFolder: folder, relativePath: rel, existing };
}
