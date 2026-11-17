// The actions the mod writes by itself, on the owner's confirmed press only: the plan's own task.sh, run through the
// `exec` closure the host builds per render (never `$` itself), by an argument vector and without a shell. The script
// keeps the locks and the bytes of the contract, so the mod reimplements none of it. The only module that runs it.
import type { ProcessRunInit, ProcessRunResult } from '../mod-api';
import { errorText } from './prompt';

/** `$.process.run`, as a closure of the host. */
export type RunProcess = (argv: readonly string[], init?: ProcessRunInit) => Promise<ProcessRunResult>;

/** What the script is asked to do; the union stays open to more verbs. */
export type WriteVerb = { verb: 'giveup'; id: string; reason: string } | { verb: 'reopen'; id: string } | { verb: 'trash' };

/** Over the 10 s task.sh waits for a lock, so a busy lock ends in its refusal and not in a timeout. */
export const WRITE_TIMEOUT_MS = 20_000;

/** How a write ended: the script exited 0, refused (its stderr, in the plan's language), or never ran. */
export type WriteEnd = { kind: 'done'; stdout: string } | { kind: 'refused'; text: string } | { kind: 'not-run'; error: string };

/** A folder name of agent_plans/ that the reader lists: no separator, not hidden, not `_ideas` or `_trash`. */
function checkPlanName(name: string): void {
  if (name === '' || /[/\\]/.test(name) || name.startsWith('.') || name.startsWith('_')) {
    throw new Error(`not a plan name: ${JSON.stringify(name)}`);
  }
}

function argsOf(w: WriteVerb): string[] {
  switch (w.verb) {
    case 'giveup':
      return ['giveup', w.id, '--reason', w.reason, '--yes'];
    case 'reopen':
      return ['reopen', w.id];
    case 'trash':
      return ['trash', '--yes'];
  }
}

/** The argument vector: `sh <root>/agent_plans/<plan>/task.sh <verb> …`, the reason one argument. */
export function writeArgv(root: string, plan: string, w: WriteVerb): string[] {
  checkPlanName(plan);
  return ['sh', `${root.replace(/\/+$/, '')}/agent_plans/${plan}/task.sh`, ...argsOf(w)];
}

/** Runs the verb at the root and says how it ended; never rejects. */
export async function runWrite(exec: RunProcess, root: string, plan: string, w: WriteVerb): Promise<WriteEnd> {
  try {
    const r = await exec(writeArgv(root, plan, w), { cwd: root, timeoutMs: WRITE_TIMEOUT_MS });
    if (r.exitCode === 0) return { kind: 'done', stdout: r.stdout };
    return { kind: 'refused', text: r.stderr.trim() || `exit ${r.exitCode}` };
  } catch (error) {
    return { kind: 'not-run', error: errorText(error) };
  }
}
