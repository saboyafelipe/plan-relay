// «Delete» on a plan's card and «Delete and map again» on Create tasks of an idea that already produced a plan: the two
// ways the mod deletes a plan, each behind the inline confirmation of `write-confirm.ts` with the VS Code warning (strong
// with tasks in progress, an open autopilot run, or a state that could not be read), which the reader works out on the
// press. «Confirm» reads the state again and refuses, without running anything, when the warning would no longer be the
// same; then it runs the plan's task.sh trash verb, which moves the folder to agent_plans/_trash/. A plan whose scripts
// predate that verb refuses with its usage, and the block adds what to do instead.
import { normalPath, planNotice, type PlanView, type RunningWork } from '@plan-relay/panel/model';
import { discover, readStamp, readStatus } from '@plan-relay/reader';
import { modFiles } from '../data/files';
import type { Elements, RenderElement } from '../mod-api';
import type { ActionCtx } from './actions';
import { notifier } from './notice';
import { confirmWrite } from './write-confirm';

/** The first scripts version whose task.sh has the trash verb. */
export const TRASH_SCRIPTS_VERSION = 24;

/** A plan to delete: its folder name under agent_plans/ and the path of the folder. */
export interface TargetPlan {
  name: string;
  folder: string;
}

/** The plan whose plan.json `source` is `path` (relative to the root, with `/`), read now; nothing when there is none. */
export async function existingPlan(c: ActionCtx, path: string): Promise<TargetPlan | undefined> {
  const plans = await discover(modFiles(c.agent.fs), [await c.agent.root()]);
  const hit = plans.find((p) => 'plan' in p && p.plan.source !== null && normalPath(p.plan.source).replace(/^\.\//, '') === path);
  return hit && { name: hit.name, folder: hit.folder };
}

/** What runs in the plan now; nothing when its state cannot be read, which makes the warning strong. */
async function readWork(c: ActionCtx, folder: string): Promise<RunningWork | undefined> {
  try {
    const r = await readStatus(modFiles(c.agent.fs), folder);
    return 'error' in r ? undefined : { running: r.progress.in_progress, runOpen: r.run?.open ?? false };
  } catch {
    return undefined;
  }
}

/** Whether the plan's task.sh is known to predate the trash verb (a stamp below it, or none). */
async function oldScripts(c: ActionCtx, folder: string): Promise<boolean> {
  try {
    const stamp = readStamp(await modFiles(c.agent.fs).read(`${folder}/task.sh`));
    return stamp === null || stamp < TRASH_SCRIPTS_VERSION;
  } catch {
    return false;
  }
}

/** What a deletion adds to the common confirmation. */
interface Trash {
  key: string;
  action: 'delete' | 'map';
  confirm: string;
  rows?: (el: Elements) => RenderElement[];
  buttons?: (el: Elements) => RenderElement[];
  after?: () => void;
}

/** Opens the confirmation that deletes `target`, with the warning of its state read now. */
export async function askTrash(c: ActionCtx, target: TargetPlan, origin: string, o: Trash): Promise<void> {
  const { x } = c;
  notifier(c.agent.redraw)(undefined);
  const work = await readWork(c, target.folder);
  const shown = JSON.stringify(work ?? null);
  const notice = planNotice(target.name, o.action, work, x, x.t('mod.trash', target.name));
  confirmWrite(c, origin, {
    key: o.key,
    text: notice.text,
    detail: notice.detail,
    confirm: o.confirm,
    plan: target.name,
    needsReason: false,
    destructive: true,
    rows: (el) => o.rows?.(el) ?? [],
    ...(o.buttons ? { buttons: o.buttons } : {}),
    check: async () =>
      JSON.stringify((await readWork(c, target.folder)) ?? null) === shown ? undefined : x.t('giveup.changed', x.t('mod.workChanged')),
    write: () => ({ verb: 'trash' }),
    done: (stdout) => x.t('mod.deleted', target.name, stdout.trim()),
    explain: async (refusal) => ((await oldScripts(c, target.folder)) ? `${refusal}\n${x.t('mod.trashOldScripts', target.name)}` : refusal),
    ...(o.after ? { after: o.after } : {}),
  });
}

/** «Delete» on the card of `p`. */
export function askDelete(c: ActionCtx, p: PlanView, origin: string): Promise<void> {
  return askTrash(c, { name: p.name, folder: p.id }, origin, { key: `delete:${p.id}`, action: 'delete', confirm: c.x.t('option.delete') });
}
