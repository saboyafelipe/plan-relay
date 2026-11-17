// Give up and Reopen, the two task actions the mod writes by itself, each behind an inline confirmation on `confirm.ts`.
// The press reads the plan again through the reader and shows what would change: for a give-up, the whole cascade
// (across phases, with the phases left abandoned) and the reason; for a reopen, what comes back. A refusal of the reader
// is a notice and nothing opens. «Confirm» runs once: it checks the reason, reads the plan again and refuses, without
// running anything, when what falls is no longer what was shown; then it runs the plan's task.sh through
// `actions/write.ts`. Exit 0 closes the block and reads again; a refusal of the script stays in the block; a script that
// could not run says so, and that the owner can ask the agent instead.
import type { Strings } from '@plan-relay/i18n';
import { confirmationTitle, errorText as readError, type PlanView, type TaskView } from '@plan-relay/panel/model';
import {
  giveUpClosure,
  isValidReason,
  readStatus,
  reopenClosure,
  type GiveUpFall,
  type PlanStatus,
  type Refusal,
  type TaskStatus,
} from '@plan-relay/reader';
import { errorText } from '../actions/prompt';
import { runWrite, type WriteVerb } from '../actions/write';
import { modFiles } from '../data/files';
import type { Elements, RenderElement } from '../mod-api';
import type { ActionCtx } from './actions';
import { askConfirmation, closeConfirmation, isAsked } from './confirm';
import { TASK_GLYPHS } from './glyphs';
import { notifier } from './notice';

/** The text of a reader refusal; `task.notFound` also gets the plan folder. */
export function refusalText(r: Refusal, folder: string, x: Strings): string {
  return r.key === 'task.notFound' ? x.t(r.key, ...r.args, folder) : x.t(r.key, ...r.args);
}

/** What a confirmation that writes shows besides its rows: the reason typed, a refusal, and whether «Confirm» runs. */
interface Open {
  key: string;
  reason: string;
  error: string | undefined;
  running: boolean;
}

/** What one verb needs: the rows it adds, how to check the plan read again, the write, and the notice of success. */
interface Verb {
  key: string;
  text: string;
  detail: string;
  confirm: string;
  rows: (el: Elements, open: Open) => RenderElement[];
  /** The fresh plan against what was shown: a refusal text, or nothing when it is the same. */
  changed: (status: PlanStatus) => string | undefined;
  write: (open: Open) => WriteVerb;
  done: string;
  needsReason: boolean;
}

/** Reads the plan of the card again; a text when it cannot be read. */
async function readPlan(c: ActionCtx, p: PlanView): Promise<PlanStatus | string> {
  try {
    const r = await readStatus(modFiles(c.agent.fs), p.id);
    return 'error' in r ? c.x.t('edit.failed', readError(r.error, c.x)) : r;
  } catch (error) {
    return c.x.t('edit.failed', errorText(error));
  }
}

/** Opens the confirmation of `verb` and runs it on «Confirm», once. */
function confirmWrite(c: ActionCtx, p: PlanView, origin: string, verb: Verb): void {
  const { x, agent } = c;
  const open: Open = { key: verb.key, reason: '', error: undefined, running: false };
  const notify = notifier(agent.redraw);
  const valid = () => !verb.needsReason || isValidReason(open.reason);
  const stop = (text: string) => {
    open.running = false;
    if (isAsked(open.key)) {
      open.error = text;
      agent.redraw();
    } else notify(text);
  };
  const run = async () => {
    const fresh = await readPlan(c, p);
    if (typeof fresh === 'string') return stop(fresh);
    const changed = verb.changed(fresh);
    if (changed !== undefined) return stop(x.t('giveup.changed', changed));
    const end = await runWrite(agent.exec, await agent.root(), p.name, verb.write(open));
    if (end.kind === 'refused') return stop(end.text);
    if (end.kind === 'not-run') return stop(x.t('mod.scriptNotRun', end.error));
    open.running = false;
    closeConfirmation(open.key, agent.redraw);
    notify(verb.done);
    agent.reload();
  };
  askConfirmation(
    {
      key: verb.key,
      text: verb.text,
      detail: verb.detail,
      confirm: verb.confirm,
      origin,
      keepOpen: true,
      ready: () => valid() && !open.running,
      rows: (el) => [
        ...verb.rows(el, open),
        ...(open.error === undefined ? [] : [el.Text({ key: 'confirm-error', wrap: 'wrap', children: open.error })]),
      ],
      onConfirm: () => {
        if (open.running) return;
        if (!valid()) {
          open.error = x.t('task.invalidReason');
          agent.redraw();
          return;
        }
        open.running = true;
        open.error = undefined;
        agent.redraw();
        void run();
      },
    },
    agent.redraw,
  );
}

/** One fallen task: indented by its depth under the task it falls with, its phase, a draft said in words, its other waits. */
function fallRow(el: Elements, q: GiveUpFall, phases: PhaseTitle, x: Strings): RenderElement {
  const glyph = TASK_GLYPHS[q.status === 'draft' ? 'draft' : 'available'];
  const draft = q.status === 'draft' ? ` · ${x.t('detail.status-draft')}` : '';
  const also = q.also_depends_on.length ? ` · ${x.t('task.giveupAlso', q.also_depends_on.join(', '))}` : '';
  const text = `${glyph} ${q.id} — ${q.title} · ${phases(q.phase)}${draft}${also}`;
  return el.Box({
    key: `fall:${q.id}`,
    paddingLeft: q.depth * 2,
    children: el.Text({ key: `fall-text:${q.id}`, wrap: 'wrap', children: text }),
  });
}

type PhaseTitle = (dir: string) => string;

/** The title of a phase by its folder; a folder the plan does not list shows itself. */
export function phaseTitles(status: Pick<PlanStatus, 'phases'>): PhaseTitle {
  const titles = new Map(status.phases.map((f) => [f.dir, f.title]));
  return (dir) => titles.get(dir) ?? dir;
}

/** «Give up» on `t`: the cascade the reader computes, the reason, and the script's give-up. */
export async function askGiveUp(c: ActionCtx, p: PlanView, t: TaskView, origin: string): Promise<void> {
  const { x } = c;
  const notify = notifier(c.agent.redraw);
  notify(undefined);
  const status = await readPlan(c, p);
  if (typeof status === 'string') return notify(status);
  const preview = giveUpClosure(status.tasks, t.id);
  if ('refusal' in preview) return notify(refusalText(preview.refusal, p.id, x));
  const phases = phaseTitles(status);
  const shown = JSON.stringify(preview);
  const n = preview.falls.length;
  confirmWrite(c, p, origin, {
    key: `giveup:${p.id}:${t.id}`,
    text: confirmationTitle(preview, x),
    detail: x.t('giveup.after', t.id),
    confirm: n === 1 ? x.t('giveup.buttonOnly') : x.t('giveup.button', n),
    needsReason: true,
    rows: (el, open) => [
      ...preview.abandoned_phases.map((f) =>
        el.Text({ key: `abandoned-phase:${f}`, bold: true, wrap: 'wrap', children: x.t('giveup.phase', phases(f)) }),
      ),
      ...preview.falls.map((q) => fallRow(el, q, phases, x)),
      el.Input({
        key: `giveup-reason:${t.id}`,
        label: x.t('giveup.reasonQuestion', t.id),
        value: open.reason,
        onInput: (value) => {
          const was = isValidReason(open.reason);
          open.reason = value;
          // Draws again only when «Confirm» changes or a shown refusal of the reason can go.
          if (isValidReason(value) === was && open.error === undefined) return;
          if (isValidReason(value)) open.error = undefined;
          c.agent.redraw();
        },
        // Enter in the reason does not apply, as in the VS Code panel: applying is only the button.
        onSubmit: () => undefined,
      }),
    ],
    changed: (fresh) => {
      const now = giveUpClosure(fresh.tasks, t.id);
      if ('refusal' in now) return refusalText(now.refusal, p.id, x);
      return JSON.stringify(now) === shown ? undefined : x.t('giveup.graphChanged');
    },
    write: (open) => ({ verb: 'giveup', id: t.id, reason: open.reason }),
    done: doneText(x, 'giveup', t.id, n),
  });
}

/** «Reopen» on the root of a give-up: what comes back, and the script's reopen. */
export async function askReopen(c: ActionCtx, p: PlanView, t: TaskView, origin: string): Promise<void> {
  const { x } = c;
  const notify = notifier(c.agent.redraw);
  notify(undefined);
  const status = await readPlan(c, p);
  if (typeof status === 'string') return notify(status);
  const returning = reopenClosure(status.tasks, t.id);
  if ('refusal' in returning) return notify(refusalText(returning.refusal, p.id, x));
  const ids = (list: readonly TaskStatus[]) => list.map((v) => v.id).join(',');
  const shown = ids(returning);
  const more = returning.length - 1;
  confirmWrite(c, p, origin, {
    key: `reopen:${p.id}:${t.id}`,
    text: more === 0 ? x.t('reopen.titleOnly', t.id) : more === 1 ? x.t('reopen.titleOne', t.id) : x.t('reopen.title', t.id, more),
    detail: x.t('reopen.detail'),
    confirm: returning.length === 1 ? x.t('reopen.buttonOnly') : x.t('reopen.button', returning.length),
    needsReason: false,
    rows: (el) => returning.map((v) => el.Text({ key: `back-row:${v.id}`, wrap: 'wrap', children: `${v.id} — ${v.title}` })),
    changed: (fresh) => {
      const now = reopenClosure(fresh.tasks, t.id);
      if ('refusal' in now) return refusalText(now.refusal, p.id, x);
      return ids(now) === shown ? undefined : x.t('giveup.graphChanged');
    },
    write: () => ({ verb: 'reopen', id: t.id }),
    done: doneText(x, 'reopen', t.id, returning.length),
  });
}

/** «<ID> abandoned», «… with 1 more task», «… with 5 more tasks» (or reopened): `total` counts the root. */
function doneText(x: Strings, verb: 'giveup' | 'reopen', id: string, total: number): string {
  const more = total - 1;
  if (verb === 'giveup')
    return more === 0 ? x.t('giveup.doneOnly', id) : more === 1 ? x.t('giveup.doneWithOneMore', id) : x.t('giveup.doneWithMore', id, more);
  return more === 0 ? x.t('reopen.doneOnly', id) : more === 1 ? x.t('reopen.doneOne', id) : x.t('reopen.done', id, more);
}
