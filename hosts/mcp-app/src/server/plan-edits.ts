// Disk-safe plan editing for Antigravity MCP tools (`giveUp`, `reopen`, and Owner Inbox mutations),
// following core/contract/contract.md («Writers»): takes `.lock-<ID>` directories in plan order,
// re-reads under locks, writes via temp + rename, and restores already-replaced files if a rename fails mid-way.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import type { Strings } from '../../../../core/i18n/src/index.ts';
import { stringsFor } from '../../../../core/i18n/src/index.ts';
import { errorText } from '../../../../core/panel/src/error.ts';
import {
  errorMessage,
  giveUp,
  giveUpClosure,
  isValidReason,
  readStatus,
  reopen,
  reopenClosure,
  resolveDecision,
  updateHuman,
  type GiveUpPreview,
  type InboxRefusal,
  type PlanStatus,
  type Refusal,
  type ResolveDecisionInput,
  type TaskStatus,
  type UpdateHumanInput,
  type Write,
} from '../../../../core/reader/src/index.ts';
import { nodeFiles } from '../../../../core/reader/src/node.ts';

class LockBusy extends Error {
  constructor(readonly id: string) {
    super(`.lock-${id}`);
    this.name = 'LockBusy';
  }
}

class LockLost extends Error {
  constructor(readonly rel: string) {
    super(rel);
    this.name = 'LockLost';
  }
}

type FileState = 'replaced' | 'restored' | 'untouched';

const STATE_KEY = {
  replaced: 'task.stateReplaced',
  restored: 'task.stateRestored',
  untouched: 'task.stateUntouched',
} as const;

class RewriteFailed extends Error {
  constructor(
    readonly rel: string,
    reason: string,
  ) {
    super(reason);
    this.name = 'RewriteFailed';
  }
}

class RewriteStuck extends Error {
  constructor(
    readonly rel: string,
    reason: string,
    readonly states: ReadonlyMap<string, FileState>,
    readonly errors: ReadonlyMap<string, string>,
  ) {
    super(reason);
    this.name = 'RewriteStuck';
  }
}

interface HeldLocks {
  owns(id: string): Promise<boolean>;
  release(): Promise<void>;
}

interface LockOptions {
  waitMs?: number;
  staleMin?: number;
  host?: string;
  pid?: number;
  now?: () => Date;
}

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function ownerLine(host: string, pid: number, when: Date): string {
  return `${host} ${pid} ${when.toISOString().replace(/\.\d+Z$/, 'Z')}`;
}

async function readOwner(dir: string): Promise<string | undefined> {
  try {
    const line = (await readFile(join(dir, 'owner'), 'utf8')).split('\n')[0];
    return line === '' ? undefined : line;
  } catch {
    return undefined;
  }
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function olderThan(dir: string, now: number, staleMs: number): Promise<boolean> {
  try {
    return now - (await stat(dir)).mtimeMs > staleMs;
  } catch {
    return false;
  }
}

async function isOrphan(dir: string, owner: string | undefined, host: string, now: number, staleMs: number): Promise<boolean> {
  if (owner !== undefined) {
    const [h, p, t] = owner.split(' ');
    if (h === host && p !== undefined && /^\d+$/.test(p) && !running(Number(p))) return true;
    if (t !== undefined && TIME.test(t)) return now - Date.parse(t) > staleMs;
  }
  return olderThan(dir, now, staleMs);
}

async function steal(dir: string, judged: string | undefined, pid: number, now: number, staleMs: number): Promise<boolean> {
  const away = `${dir}.stale.${pid}`;
  await rm(away, { recursive: true, force: true });
  try {
    await rename(dir, away);
  } catch {
    return false;
  }
  const got = await readOwner(away);
  if (got !== judged || (got === undefined && !(await olderThan(away, now, staleMs)))) {
    const free = await stat(dir).then(
      () => false,
      () => true,
    );
    if (free) await rename(away, dir).catch(() => undefined);
    await rm(away, { recursive: true, force: true });
    return false;
  }
  await rm(away, { recursive: true, force: true });
  return true;
}

async function takeLocks(folder: string, ids: readonly string[], options: LockOptions = {}): Promise<HeldLocks> {
  const host = options.host ?? hostname();
  const pid = options.pid ?? process.pid;
  const now = options.now ?? (() => new Date());
  const staleMs = (options.staleMin ?? 1) * 60_000;
  const waitMs = options.waitMs ?? 10_000;
  const me = ownerLine(host, pid, now());
  const dirOf = (id: string) => join(folder, `.lock-${id}`);
  const held: string[] = [];
  const owns = async (id: string) => (await readOwner(dirOf(id))) === me;
  const release = async () => {
    for (const id of [...held].reverse()) {
      if (!(await owns(id))) continue;
      await rm(join(dirOf(id), 'owner'), { force: true });
      await rmdir(dirOf(id)).catch(() => undefined);
    }
    held.length = 0;
  };

  async function takeOne(id: string): Promise<void> {
    const dir = dirOf(id);
    const deadline = Date.now() + waitMs;
    for (let turn = 0; ; turn++) {
      try {
        await mkdir(dir);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        if (turn % 10 === 0) {
          const judged = await readOwner(dir);
          const t = now().getTime();
          if ((await isOrphan(dir, judged, host, t, staleMs)) && (await steal(dir, judged, pid, t, staleMs))) continue;
        }
        if (Date.now() >= deadline) throw new LockBusy(id);
        await sleep(100);
        continue;
      }
      held.push(id);
      const temp = join(dir, `owner.plan-relay-${randomBytes(4).toString('hex')}.tmp`);
      await writeFile(temp, `${me}\n`, 'utf8');
      await rename(temp, join(dir, 'owner'));
      if (!(await owns(id))) throw new LockBusy(id);
      return;
    }
  }

  try {
    for (const id of ids) await takeOne(id);
  } catch (e) {
    await release();
    throw e;
  }
  return { owns, release };
}

async function writeAll(
  folder: string,
  files: ReadonlyMap<string, string>,
  before: ReadonlyMap<string, string>,
  stillOwned: (rel: string) => Promise<boolean>,
): Promise<void> {
  const suffix = `.plan-relay-${randomBytes(4).toString('hex')}.tmp`;
  const pairs = [...files].map(([rel, text]) => ({
    destination: join(folder, rel),
    temp: join(folder, rel) + suffix,
    rel,
    text,
  }));
  const written: string[] = [];
  try {
    for (const p of pairs) {
      await mkdir(dirname(p.temp), { recursive: true });
      await writeFile(p.temp, p.text, 'utf8');
      written.push(p.temp);
    }
  } catch (e) {
    await Promise.allSettled(written.map((c) => rm(c, { force: true })));
    throw e;
  }
  const doneItems: typeof pairs = [];
  try {
    for (const p of pairs) {
      if (!(await stillOwned(p.rel))) throw new LockLost(p.rel);
      await rename(p.temp, p.destination);
      doneItems.push(p);
    }
  } catch (e) {
    if (e instanceof LockLost) {
      await Promise.allSettled(pairs.filter((p) => !doneItems.includes(p)).map((p) => rm(p.temp, { force: true })));
      throw e;
    }
    const states = new Map<string, FileState>();
    const errors = new Map<string, string>();
    for (const p of doneItems) {
      const oldItem = before.get(p.rel);
      if (oldItem === undefined) {
        try {
          await rm(p.destination, { force: true });
          states.set(p.rel, 'restored');
        } catch (restoreError) {
          states.set(p.rel, 'replaced');
          errors.set(p.rel, errorMessage(restoreError));
        }
        continue;
      }
      try {
        await writeFile(p.temp, oldItem, 'utf8');
        await rename(p.temp, p.destination);
        states.set(p.rel, 'restored');
      } catch (restoreError) {
        await Promise.allSettled([rm(p.temp, { force: true })]);
        states.set(p.rel, 'replaced');
        errors.set(p.rel, errorMessage(restoreError));
      }
    }
    await Promise.allSettled(pairs.filter((p) => !doneItems.includes(p)).map((p) => rm(p.temp, { force: true })));
    const failedRel = pairs[doneItems.length]?.rel ?? '';
    for (const p of pairs.slice(doneItems.length)) states.set(p.rel, 'untouched');
    throw [...states.values()].includes('replaced')
      ? new RewriteStuck(failedRel, errorMessage(e), states, errors)
      : new RewriteFailed(failedRel, errorMessage(e));
  }
}

interface PlanToEdit {
  status: PlanStatus;
  strings: Map<string, string>;
}

export interface EditFailure {
  error: string;
  refusal?: Refusal | InboxRefusal;
}

export interface GiveUpPreviewResult {
  plan: string;
  planName: string;
  preview: GiveUpPreview;
  phases: Record<string, string>;
}

export interface ReopenPreviewTask {
  id: string;
  title: string;
  status: string;
  phase: string;
  file: string;
}

export interface ReopenPreviewResult {
  plan: string;
  planName: string;
  root: string;
  tasks: ReopenPreviewTask[];
  phases: Record<string, string>;
}

export interface ResolveDecisionApplyResult {
  ok: true;
  decisionId: string;
  targetFile: string;
  choice: string;
  reason: string;
  finished: string;
}

export interface UpdateHumanApplyResult {
  ok: true;
  checkedCount: number;
  totalCount: number;
  closed: boolean;
  finished: string | null;
}

export interface ApplyEditOptions {
  expectedIds?: readonly string[];
  lockWaitMs?: number;
  now?: Date;
}

export function refusalText(r: Refusal | InboxRefusal, folder: string, strings: Strings): string {
  return r.key === 'task.notFound' ? strings.t(r.key, ...r.args, folder) : strings.t(r.key, ...r.args);
}

function writeInLanguage(language: string): Write {
  const { t } = stringsFor(language);
  return (key, ...args) => t(key, ...args);
}

function phaseTitles(phases: PlanStatus['phases']): Record<string, string> {
  return Object.fromEntries(phases.map((f) => [f.dir, f.title]));
}

function phaseOfFile(file: string): string {
  const slash = file.indexOf('/');
  return slash < 0 ? '' : file.slice(0, slash);
}

async function readPlanToEdit(folder: string, uiStrings: Strings, extraFiles: readonly string[] = []): Promise<PlanToEdit | EditFailure> {
  const status = await readStatus(nodeFiles, folder);
  if ('error' in status) return { error: errorText(status.error, uiStrings) };
  const map = new Map<string, string>();
  for (const t of status.tasks) {
    const text = await nodeFiles.read(nodeFiles.join(folder, t.file));
    if (text === undefined) return { error: uiStrings.t('edit.failed', t.file) };
    map.set(t.file, text);
  }
  for (const rel of extraFiles) {
    const text = await nodeFiles.read(nodeFiles.join(folder, rel));
    if (text !== undefined) map.set(rel, text);
  }
  return { status, strings: map };
}

function sameIdOrder(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((v, i) => v === expected[i]);
}

function formatWriteError(err: unknown, tasks: readonly TaskStatus[], uiStrings: Strings): string {
  const idOf = (rel: string) => tasks.find((x) => x.file === rel)?.id ?? rel;
  if (err instanceof RewriteStuck) {
    const lines = [...err.states].map(([rel, state]) => uiStrings.t(STATE_KEY[state], idOf(rel)));
    return uiStrings.t('edit.failed', [uiStrings.t('task.rewriteStuck', idOf(err.rel)), ...lines].join('\n'));
  }
  if (err instanceof RewriteFailed) {
    return uiStrings.t('edit.failed', uiStrings.t('task.rewriteFailed', idOf(err.rel)));
  }
  return uiStrings.t('edit.failed', errorMessage(err));
}

type GenericEdit = { files: Map<string, string> } | { refusal: Refusal | InboxRefusal };

async function applyUnderLocks(
  planDir: string,
  id: string,
  uiStrings: Strings,
  compute: (plan: PlanToEdit) => { edit: GenericEdit; currentIds?: readonly string[] },
  options: ApplyEditOptions = {},
  extraFiles: readonly string[] = [],
): Promise<{ ok: true } | EditFailure> {
  const planned = await readPlanToEdit(planDir, uiStrings, extraFiles);
  if ('error' in planned) return planned;
  const first = compute(planned);
  if ('refusal' in first.edit && first.edit.refusal.key === 'task.notFound') {
    return { error: refusalText(first.edit.refusal, planDir, uiStrings), refusal: first.edit.refusal };
  }
  const firstFiles = 'refusal' in first.edit ? undefined : first.edit.files;
  const matchedTaskIds = firstFiles ? planned.status.tasks.filter((x) => firstFiles.has(x.file)).map((x) => x.id) : [];
  const lockedIds = matchedTaskIds.length > 0 ? matchedTaskIds : [id];

  let locks: HeldLocks;
  try {
    locks = await takeLocks(planDir, lockedIds, options.lockWaitMs !== undefined ? { waitMs: options.lockWaitMs } : {});
  } catch (e) {
    if (e instanceof LockBusy) {
      return { error: uiStrings.t('task.lockBusy', e.id, planDir, `.lock-${e.id}`) };
    }
    return { error: uiStrings.t('edit.failed', errorMessage(e)) };
  }

  try {
    const current = await readPlanToEdit(planDir, uiStrings, extraFiles);
    if ('error' in current) return current;
    const { edit, currentIds } = compute(current);
    if ('refusal' in edit) {
      return { error: refusalText(edit.refusal, planDir, uiStrings), refusal: edit.refusal };
    }
    if (options.expectedIds && currentIds && !sameIdOrder(currentIds, options.expectedIds)) {
      return { error: uiStrings.t('giveup.changed', uiStrings.t('giveup.graphChanged')) };
    }
    const tasks = current.status.tasks;
    const grew = tasks.find((x) => edit.files.has(x.file) && !lockedIds.includes(x.id));
    if (grew) {
      return { error: uiStrings.t('task.lockBusy', grew.id, planDir, `.lock-${grew.id}`) };
    }
    const taskFiles = new Set(tasks.map((x) => x.file));
    const inOrder = new Map<string, string>();
    for (const [rel, text] of edit.files) {
      if (!taskFiles.has(rel)) inOrder.set(rel, text);
    }
    for (const task of tasks) {
      const next = edit.files.get(task.file);
      if (next !== undefined) inOrder.set(task.file, next);
    }
    const primaryLockId = lockedIds[0] ?? id;
    const ownerIdOf = (rel: string) => tasks.find((x) => x.file === rel)?.id ?? primaryLockId;
    try {
      await writeAll(planDir, inOrder, current.strings, (rel) => locks.owns(ownerIdOf(rel)));
    } catch (e) {
      if (e instanceof LockLost) {
        const lostId = ownerIdOf(e.rel);
        return { error: uiStrings.t('task.lockBusy', lostId, planDir, `.lock-${lostId}`) };
      }
      return { error: formatWriteError(e, tasks, uiStrings) };
    }
    return { ok: true };
  } finally {
    await locks.release();
  }
}

/** Computes the give-up closure and phase titles without writing to disk. */
export async function previewGiveUp(planDir: string, id: string, uiStrings: Strings): Promise<GiveUpPreviewResult | EditFailure> {
  const status = await readStatus(nodeFiles, planDir);
  if ('error' in status) return { error: errorText(status.error, uiStrings) };
  const preview = giveUpClosure(status.tasks, id);
  if ('refusal' in preview) {
    return { error: refusalText(preview.refusal, planDir, uiStrings), refusal: preview.refusal };
  }
  return {
    plan: planDir,
    planName: status.name,
    preview,
    phases: phaseTitles(status.phases),
  };
}

/** Validates the reason and applies `giveUp` atomically under task locks, writing `## Log` in the plan language. */
export async function applyGiveUp(
  planDir: string,
  id: string,
  reason: string,
  uiStrings: Strings,
  options: ApplyEditOptions = {},
): Promise<{ ok: true } | EditFailure> {
  if (!isValidReason(reason)) {
    const refusal: Refusal = { key: 'task.invalidReason', args: [] };
    return { error: refusalText(refusal, planDir, uiStrings), refusal };
  }
  return applyUnderLocks(
    planDir,
    id,
    uiStrings,
    (plan) => {
      const preview = giveUpClosure(plan.status.tasks, id);
      const edit = giveUp(plan.status.tasks, plan.strings, id, reason, writeInLanguage(plan.status.language));
      return {
        edit,
        ...('refusal' in preview ? {} : { currentIds: preview.falls.map((q) => q.id) }),
      };
    },
    options,
  );
}

/** Computes the reopen closure without writing to disk. */
export async function previewReopen(planDir: string, id: string, uiStrings: Strings): Promise<ReopenPreviewResult | EditFailure> {
  const status = await readStatus(nodeFiles, planDir);
  if ('error' in status) return { error: errorText(status.error, uiStrings) };
  const returning = reopenClosure(status.tasks, id);
  if ('refusal' in returning) {
    return { error: refusalText(returning.refusal, planDir, uiStrings), refusal: returning.refusal };
  }
  return {
    plan: planDir,
    planName: status.name,
    root: id,
    tasks: returning.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      phase: phaseOfFile(t.file),
      file: t.file,
    })),
    phases: phaseTitles(status.phases),
  };
}

/** Applies `reopen` atomically under task locks, writing `## Log` in the plan language. */
export async function applyReopen(
  planDir: string,
  id: string,
  uiStrings: Strings,
  options: ApplyEditOptions = {},
): Promise<{ ok: true } | EditFailure> {
  return applyUnderLocks(
    planDir,
    id,
    uiStrings,
    (plan) => {
      const returning = reopenClosure(plan.status.tasks, id);
      const edit = reopen(plan.status.tasks, plan.strings, id, writeInLanguage(plan.status.language));
      return {
        edit,
        ...('refusal' in returning ? {} : { currentIds: returning.map((t) => t.id) }),
      };
    },
    options,
  );
}

/** Resolves an actionable `decision` task atomically under task lock in pure TypeScript. */
export async function applyResolveDecision(
  planDir: string,
  id: string,
  input: ResolveDecisionInput,
  uiStrings: Strings,
  options: ApplyEditOptions = {},
): Promise<ResolveDecisionApplyResult | EditFailure> {
  let latest: Omit<ResolveDecisionApplyResult, 'ok'> | undefined;
  const res = await applyUnderLocks(
    planDir,
    id,
    uiStrings,
    (plan) => {
      const out = resolveDecision(
        {
          name: plan.status.name,
          language: plan.status.language,
          profile: plan.status.profile,
          tasks: plan.status.tasks,
        },
        plan.strings,
        id,
        input,
        options.now,
      );
      if ('refusal' in out) {
        return { edit: { refusal: out.refusal } };
      }
      latest = {
        decisionId: out.decisionId,
        targetFile: out.targetFile,
        choice: out.choice,
        reason: out.reason,
        finished: out.finished,
      };
      return { edit: { files: out.files } };
    },
    options,
    ['spec/decisions.md', 'PLAN.md'],
  );
  if ('error' in res) return res;
  if (!latest) return { error: uiStrings.t('edit.failed', id) };
  return { ok: true, ...latest };
}

/** Updates `## Done when` checkboxes and optionally closes an actionable `human` task under lock in pure TypeScript. */
export async function applyUpdateHuman(
  planDir: string,
  id: string,
  input: UpdateHumanInput,
  uiStrings: Strings,
  options: ApplyEditOptions = {},
): Promise<UpdateHumanApplyResult | EditFailure> {
  let latest: Omit<UpdateHumanApplyResult, 'ok'> | undefined;
  const res = await applyUnderLocks(
    planDir,
    id,
    uiStrings,
    (plan) => {
      const out = updateHuman(
        {
          name: plan.status.name,
          language: plan.status.language,
          profile: plan.status.profile,
          tasks: plan.status.tasks,
        },
        plan.strings,
        id,
        input,
        options.now,
      );
      if ('refusal' in out) {
        return { edit: { refusal: out.refusal } };
      }
      latest = {
        checkedCount: out.checkedCount,
        totalCount: out.totalCount,
        closed: out.closed,
        finished: out.finished,
      };
      return { edit: { files: out.files } };
    },
    options,
  );
  if ('error' in res) return res;
  if (!latest) return { error: uiStrings.t('edit.failed', id) };
  return { ok: true, ...latest };
}
