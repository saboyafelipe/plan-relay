// Tests workflows/autopilot.js, the workflow script of the run skill, without Claude Code.
// The script is not a module (it has `return` and `await` at the top, and the Workflow tool runs
// it as the body of an async function with its globals in scope), so it is loaded the same way:
// the text, without `export`, as the body of an AsyncFunction whose parameters are fake `agent`,
// `parallel`, `phase`, `log` and `args`.
// - The pure part (everything above the loop marker) runs alone, with a return of its helpers.
// - The loop runs whole against a small plan simulator: the reader agent gets the summary the
//   simulator computes, the claim agent claims, and each worker answers what the case scripted.
// Usage: node agents/claude-code/workflows/tests/autopilot.mjs (tests/run.sh of the adapter runs it)
// Exits 0 and prints "all good" when every case passes; a failing case prints FAIL.

import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, '..', 'autopilot.js');
const source = readFileSync(scriptPath, 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const MARKER = '// ---- the loop: everything above is pure ----';

// The journal reader of core/reader, loaded from its TypeScript source: Node strips the types, and this hook
// adds the `.ts` its relative imports leave out.
async function loadJournalReader() {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const relative = specifier.startsWith('./') || specifier.startsWith('../');
      if (relative && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
      return nextResolve(specifier, context);
    },
  });
  return import(pathToFileURL(join(here, '..', '..', '..', '..', 'core', 'reader', 'src', 'journal.ts')).href);
}

let failures = 0;
function check(name, got, expected) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(expected);
  if (a === b) {
    console.log(`  ok    ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${name} — got ${a}, expected ${b}`);
  }
}

const PURE = [
  'checkArgs',
  'tierOf',
  'modelFor',
  'selectWave',
  'isPhaseRunnable',
  'windowGate',
  'checkReport',
  'decideOutcome',
  'buildWorkerPrompt',
  'buildReaderPrompt',
  'buildClaimPrompt',
  'claimsRun',
  'renderEntry',
  'assignTokens',
  'verifyEntries',
  'languageOf',
  'shareSpot',
  'judgePreconditions',
  'buildPreconditionPrompt',
  'buildWorktreePrompt',
  'buildIntegratePrompt',
  'hasUnmerged',
  'integrationOutcome',
  'hashesOf',
  'judgeReview',
  'verdictText',
  'buildReviewerPrompt',
  'buildFixPrompt',
  'buildSmokePrompt',
  'buildSmokeFixPrompt',
  'buildRootCheckPrompt',
  'buildRootFixPrompt',
  'buildRebasePrompt',
  'renderNote',
  'readContractBreak',
  'motherOf',
  'resumeSentence',
  'buildPausePrompt',
  'buildReverifyPrompt',
  'buildUnpausePrompt',
  'buildOutsidePrompt',
  'findCycles',
  'cycleCut',
  'buildUnstickPrompt',
  'PRECONDITION_SCHEMA',
  'REPORT_SCHEMA',
];

function loadPure() {
  const cut = source.indexOf(MARKER);
  if (cut < 0) throw new Error(`no loop marker in ${scriptPath}`);
  const body = source.slice(0, cut).replace('export const meta', 'const meta') + `\nreturn { meta, ${PURE.join(', ')} }\n`;
  return new AsyncFunction('args', body)(undefined);
}

function runScript(fakes) {
  const body = source.replace('export const meta', 'const meta');
  const fn = new AsyncFunction('agent', 'parallel', 'phase', 'log', 'args', body);
  return fn(fakes.agent, fakes.parallel, fakes.phase, fakes.log, fakes.args);
}

// ---------------------------------------------------------------------------------------------
// The plan simulator: tasks with id, type, tier, status, blockedBy, phase. summary() gives the
// shape of summary.sh (only the in-progress, available, owner groups; parallel = the available).

function makePlan(language, tasks) {
  const plan = { language, tasks: tasks.map((t) => ({ status: 'ready', blockedBy: [], phase: 'phase-1-a', ...t })) };
  plan.byId = (id) => plan.tasks.find((t) => t.id === id);
  plan.summary = () => {
    const done = (id) => plan.byId(id) && plan.byId(id).status === 'done';
    const rows = [];
    for (const t of plan.tasks) {
      let group = null;
      if (t.status === 'in-progress') group = 'in-progress';
      else if (t.status === 'ready' && t.blockedBy.every(done)) group = t.type === 'decision' || t.type === 'human' ? 'owner' : 'available';
      else if (t.status === 'ready' && plan.showBlocked) group = 'blocked';
      if (!group) continue;
      const row = { id: t.id, title: t.id, status: t.status, type: t.type, group, repos: [], blocked_by: t.blockedBy, file: `${t.phase}/${t.id}-x.md`, unblocks: 0 };
      if (t.tier !== undefined) row.tier = t.tier;
      rows.push(row);
    }
    const order = { 'in-progress': 0, available: 1, owner: 2, blocked: 3 };
    rows.sort((x, y) => order[x.group] - order[y.group]);
    const total = plan.tasks.length;
    const doneCount = plan.tasks.filter((t) => t.status === 'done').length;
    return {
      contract: 1,
      name: 'demo',
      language: plan.language,
      ...(plan.scriptsVersion !== undefined ? { scripts_version: plan.scriptsVersion } : {}),
      progress: { done: doneCount, total, pct: Math.floor((doneCount * 100) / total), in_progress: 0, draft: 0 },
      phases: [{ dir: 'phase-1-a', title: 'Phase 1', done: doneCount, total, in_progress: 0 }],
      tasks: rows,
      parallel: rows.filter((r) => r.group === 'available').map((r) => r.id),
      run: null,
    };
  };
  return plan;
}

function report(id, result, extra = {}) {
  const r = {
    result,
    task: id,
    done: `did ${id}`,
    autopilotDecisions: [],
    surprises: '—',
    commits: result === 'COMPLETED' ? [`repo abc${id} — Do ${id}`] : [],
    subtasks: [],
    cancelled: [],
    contractBreak: '—',
    outsideOwns: [],
    waitingOnOwner: '—',
    nextStep: '—',
    refusedCommands: [],
    ...extra,
  };
  if (r.reportText === undefined) {
    r.reportText = [
      `RESULT: ${r.result}`,
      `TASK: ${r.task}`,
      `DONE: ${r.done}`,
      'AUTOPILOT-DECISIONS:',
      'SURPRISES: —',
      `COMMITS: ${Array.isArray(r.commits) && r.commits.length ? r.commits.join('\n') : '—'}`,
      'SUBTASKS: —',
      'CANCELLED: —',
      `CONTRACT-BREAK: ${r.contractBreak}`,
      `OUTSIDE-OWNS: ${Array.isArray(r.outsideOwns) && r.outsideOwns.length ? r.outsideOwns.join('\n') : '—'}`,
      `WAITING-ON-OWNER: ${r.waitingOnOwner}`,
      `NEXT-STEP: ${r.nextStep}`,
    ].join('\n');
  }
  return r;
}

// fakes(plan, script, opts): script[id] is a list of answers, one per launch of that task; an
// answer is a report object, null (the agent stopped), or a function (prompt, opts) → answer.
// A COMPLETED answer marks the task done in the plan, unless it has keepStatus: true.
function fakes(plan, script, opts = {}) {
  const calls = [];
  const logs = [];
  const phases = [];
  const launches = {};
  const times = opts.times || [];
  let reads = 0;
  let reviews = 0;
  let smokes = 0;
  let rootChecks = 0;
  const integrations = [];
  // The tasks whose branch a rebase worker put on top of the plan branch: a conflictOnce task
  // integrates cleanly from then on; a conflict task conflicts again.
  const rebased = new Set();
  const agent = async (prompt, o) => {
    calls.push({ prompt, ...o });
    if (o.label.startsWith('rebase')) {
      // "rebase <ID> (<where>, round <n>)"
      const id = o.label.split(' ')[1];
      const r = opts.rebase ? await opts.rebase(prompt, o, id) : undefined;
      if (r === null) return null;
      const answer = r || { result: 'FIXED', done: 'rebased', commits: [`repo ccc${id} — Do ${id}`], surprises: '—', refusedCommands: [] };
      if (answer.result === 'FIXED') rebased.add(id);
      return answer;
    }
    // pause: the cases script the plan changes the agents make; the defaults change nothing.
    if (o.label.startsWith('unpause')) {
      // "unpause <fix> (<where>)": the worktrees are the rebase lines of the prompt.
      const fix = o.label.split(' ')[1];
      const r = opts.unpause ? opts.unpause(prompt, fix) : undefined;
      if (r !== undefined) return r;
      const ids = [...prompt.matchAll(/^ {3}- (\S+): \//gm)].map((m) => m[1]);
      return {
        fixStatus: 'done',
        hashes: ['fff1234'],
        files: ['src/contract.ts'],
        rebases: ids.map((id) => {
          const conflict = (opts.pauseConflict || []).includes(id);
          return { id, rebased: !conflict, conflictFiles: conflict ? ['src/contract.ts'] : [], output: conflict ? 'CONFLICT (content)' : 'Successfully rebased' };
        }),
        removed: true,
        refusedCommands: [],
      };
    }
    if (o.label.startsWith('pause')) {
      const r = opts.pause ? opts.pause(prompt, o) : undefined;
      if (r !== undefined) return r;
      return { fixFile: '', affected: [], pauseLine: '', refusedCommands: [] };
    }
    if (o.label.startsWith('reverify')) {
      const r = opts.reverify ? opts.reverify(prompt, o) : undefined;
      if (r !== undefined) return r;
      return { subtask: '', refusedCommands: [] };
    }
    if (o.label.startsWith('unstick')) {
      const r = opts.unstick ? opts.unstick(prompt, o) : undefined;
      if (r !== undefined) return r;
      // the default cuts each edge the prompt lists: "- <folder>/<phase>/<ID>-x.md: remove `<blocker>` …"
      const cuts = [...prompt.matchAll(/^- \S*\/([^/\s]+)-x\.md: remove `([^`]+)`/gm)].map((m) => {
        const t = plan.byId(m[1]);
        if (t) t.blockedBy = t.blockedBy.filter((b) => b !== m[2]);
        return { task: m[1], blocker: m[2], done: !!t };
      });
      return { cuts, mapOk: true, refusedCommands: [] };
    }
    if (o.label.startsWith('outside')) {
      const r = opts.outside ? opts.outside(prompt, o) : undefined;
      if (r !== undefined) return r;
      return { requests: [], refusedCommands: [] };
    }
    if (o.label.startsWith('review')) {
      reviews += 1;
      if (opts.review) {
        const r = await opts.review(prompt, o, reviews);
        if (r !== undefined) return r;
      }
      return { approved: true, summary: 'all good', findings: [], refusedCommands: [] };
    }
    if (o.label.startsWith('fix')) {
      if (opts.fix) {
        const r = await opts.fix(prompt, o);
        if (r !== undefined) return r;
      }
      const r = { result: 'FIXED', done: 'fixed it', commits: ['repo 1234567 — Fix it'], surprises: '—', refusedCommands: [] };
      return o.schema.required.includes('branch') ? { ...r, branch: 'wf/demo/x' } : r;
    }
    if (o.label.startsWith('root checks')) {
      // "root checks <ID> (<where>)": the commands are the numbered lines of the prompt.
      rootChecks += 1;
      const id = o.label.split(' ')[2];
      const r = opts.rootCheck ? opts.rootCheck(prompt, rootChecks, id) : undefined;
      if (r === null) return null;
      const passed = r ? r.passed : true;
      const commands = [...prompt.matchAll(/^\d+\. `(.+)`$/gm)].map((m) => m[1]);
      const closed = passed && prompt.includes(`task.sh close ${id}\``) && !(opts.refuseClose || []).includes(id);
      if (closed) plan.byId(id).status = 'done';
      return {
        checks: commands.map((command) => ({ command, passed, output: r && r.output ? r.output : 'ok' })),
        closed,
        closeOutput: closed ? `${id} done` : '',
        refusedCommands: [],
      };
    }
    if (o.label.startsWith('smoke')) {
      smokes += 1;
      if (opts.smoke) return opts.smoke(prompt, smokes);
      return { passed: true, output: 'ok', refusedCommands: [] };
    }
    if (o.label.startsWith('read')) {
      reads += 1;
      if (opts.reader) {
        const r = opts.reader(reads, prompt);
        if (r !== undefined) return r;
      }
      return {
        summary: plan.summary(),
        time: times[reads - 1] || `10:${String(reads).padStart(2, '0')}`,
        window: opts.window ? opts.window(reads) : '',
        refusedCommands: [],
      };
    }
    if (o.label.startsWith('claim')) {
      const claims = [];
      for (const t of plan.tasks) {
        if (!prompt.includes(`task.sh claim ${t.id}\``) && !prompt.includes(`task.sh claim ${t.id} --run\``)) continue;
        const refused = (opts.refuseClaim || []).includes(t.id);
        if (!refused) t.status = 'in-progress';
        claims.push({ id: t.id, claimed: !refused, output: refused ? 'already in progress' : `${t.id} in progress` });
      }
      return { claims, refusedCommands: [] };
    }
    if (o.label.startsWith('preconditions')) {
      if (opts.precond) return opts.precond(prompt);
      return { head: 'plan/demo', status: '', printedNothing: true, refusedCommands: [] };
    }
    if (o.label.startsWith('worktrees')) {
      if (opts.worktree) return opts.worktree(prompt);
      const ids = [...prompt.matchAll(/worktree add \S+\/([A-Za-z0-9.-]+) -b/g)].map((m) => m[1]);
      return { worktrees: ids.map((id) => ({ id, created: true, output: `Preparing worktree (new branch 'wf/demo/${id}')` })), refusedCommands: [] };
    }
    if (o.label.startsWith('integrate')) {
      const ids = [...prompt.matchAll(/^### (\S+)$/gm)].map((m) => m[1]);
      if (opts.integrate) return opts.integrate(prompt, ids);
      return {
        tasks: ids.map((id) => {
          const conflict = (opts.conflict || []).includes(id) || ((opts.conflictOnce || []).includes(id) && !rebased.has(id));
          const dirty = (opts.dirty || []).includes(id);
          const hashes = [`aaa${id}`];
          // The close runs only after a clean integration, as the prompt says.
          const closed = !conflict && prompt.includes(`task.sh close ${id}\``) && !(opts.refuseClose || []).includes(id);
          if (closed) plan.byId(id).status = 'done';
          integrations.push({ id, conflict });
          return {
            id,
            uncommitted: dirty ? '?? scratch.txt' : '',
            hashes,
            picked: conflict ? [] : [`bbb${id} Do ${id}`],
            conflict,
            conflictFiles: conflict ? ['notes.txt'] : [],
            error: conflict ? 'error: could not apply' : '',
            closed,
            closeOutput: closed ? `${id} done` : (opts.refuseClose || []).includes(id) ? `refused: ${id} has open Done when items` : '',
          };
        }),
        rootStatus: '',
        refusedCommands: [],
      };
    }
    const id = o.label.split(' ')[0];
    launches[id] = (launches[id] || 0) + 1;
    const answers = script[id] || [];
    let answer = answers[launches[id] - 1];
    if (typeof answer === 'function') answer = await answer(prompt, o);
    if (answer === undefined) answer = null;
    // A share worker follows its prompt: it leaves the close to the integration.
    const leavesClose = prompt.includes('Do not run `task.sh close`');
    if (answer && answer.result === 'COMPLETED' && !answer.keepStatus && !leavesClose) plan.byId(id).status = 'done';
    if (answer && answer.keepStatus) {
      answer = { ...answer };
      delete answer.keepStatus;
    }
    return answer;
  };
  const parallel = async (thunks) => Promise.all(thunks.map((t) => t()));
  return {
    agent,
    parallel,
    phase: (t) => phases.push(t),
    log: (m) => logs.push(m),
    calls,
    logs,
    phases,
    launches,
    integrations,
    workers: () => calls.filter((c) => !['read', 'claim', 'preconditions', 'worktrees', 'integrate', 'review', 'fix', 'smoke', 'root checks', 'rebase', 'pause', 'unpause', 'outside', 'unstick'].some((w) => c.label.startsWith(w))),
    by: (w) => calls.filter((c) => c.label.startsWith(w)),
  };
}

const TEMPLATE =
  'Worker of {{PLAN}} ({{FOLDER}}), task {{ID}}. Plugin {{PLUGIN}}. {{RESUME}}\nDecision mode: **{{DECISION_MODE}}**.\nRead {{PLUGIN}}/COMMANDS.md.';

function baseArgs(extra = {}) {
  return {
    plan: 'demo',
    folder: 'agent_plans/demo',
    plugin: '/home/dev/plugin',
    decisionMode: 'prepare',
    parallel: 2,
    workerTemplate: TEMPLATE,
    reviewMode: 'off',
    ...extra,
  };
}

async function run(plan, script, extra = {}, opts = {}) {
  const f = fakes(plan, script, opts);
  f.args = baseArgs(extra);
  const result = await runScript(f);
  return { f, result };
}

// ---------------------------------------------------------------------------------------------

const P = await loadPure();

console.log('autopilot.js: loading and the meta literal');
check('the script declares the workflow name autopilot', P.meta.name, 'autopilot');
check(
  'meta.phases are Prepare, Read, Claim, Worktree, Work, Pause, Review, Integrate, Smoke',
  P.meta.phases.map((p) => p.title),
  ['Prepare', 'Read', 'Claim', 'Worktree', 'Work', 'Pause', 'Review', 'Integrate', 'Smoke'],
);
check('no clock nor dynamic module load in the script', ['Date.now', 'new Date()', 'import('].filter((w) => source.includes(w)), []);
check('the worker agent comes from the package name', source.includes("'{{PLUGIN_NAME}}:worker'"), true);

console.log('arguments');
check('complete arguments → no problem', P.checkArgs(baseArgs()).problems, []);
check(
  'missing plan, folder, plugin, template → one problem each',
  P.checkArgs({ decisionMode: 'decide', parallel: 1 }).problems.length,
  4,
);
check('decision mode other than prepare/decide → problem', P.checkArgs(baseArgs({ decisionMode: 'auto' })).problems.length, 1);
check('decision mode never defaults', P.checkArgs(baseArgs({ decisionMode: undefined })).problems.length, 1);
check('parallel limit from args', P.checkArgs(baseArgs({ parallel: 3 })).cfg.parallel, 3);
check('parallel limit that is not a positive integer → problem', P.checkArgs(baseArgs({ parallel: 0 })).problems.length, 1);
check('window threshold from args', P.checkArgs(baseArgs({ window: 85 })).cfg.window, 85);
check('window off by default', P.checkArgs(baseArgs()).cfg.window, null);
check('git project by default', P.checkArgs(baseArgs()).cfg.git, true);
check('maxWaves default 50', P.checkArgs(baseArgs()).cfg.maxWaves, 50);

console.log('tier and model (the tiers section of the plan README)');
check('junior → junior model mark', P.modelFor(P.tierOf({ tier: 'junior' })), '{{AGENT_TIER_JUNIOR}}');
check('mid → mid model mark', P.modelFor(P.tierOf({ tier: 'mid' })), '{{AGENT_TIER_MID}}');
check('senior → senior model mark', P.modelFor(P.tierOf({ tier: 'senior' })), '{{AGENT_TIER_SENIOR}}');
check('no tier key (older scripts) → senior', P.tierOf({}), 'senior');
check('another value → senior', P.tierOf({ tier: 'expert' }), 'senior');

console.log('selecting a wave');
{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
    { id: 'F1-03', type: 'code' },
    { id: 'F1-04', type: 'human' },
    { id: 'F1-05', type: 'decision' },
    { id: 'F1-06', type: 'research', tier: 'junior' },
  ]);
  const s = plan.summary();
  const ids = (w) => w.map((x) => `${x.task.id}${x.relaunch ? '*' : ''}`);
  check('only free tasks, up to the limit, in the order of parallel', ids(P.selectWave(s, { parallel: 2, skipped: new Set(), relaunch: new Map() })), ['F1-01', 'F1-03']);
  check(
    'decision tasks join after the available ones; human never',
    ids(P.selectWave(s, { parallel: 9, skipped: new Set(), relaunch: new Map() })),
    ['F1-01', 'F1-03', 'F1-06', 'F1-05'],
  );
  check('a skipped task is not picked', ids(P.selectWave(s, { parallel: 9, skipped: new Set(['F1-03', 'F1-05']), relaunch: new Map() })), ['F1-01', 'F1-06']);
  plan.byId('F1-03').status = 'in-progress';
  const s2 = plan.summary();
  check(
    'a relaunch comes first and takes a slot',
    ids(P.selectWave(s2, { parallel: 2, skipped: new Set(), relaunch: new Map([['F1-03', { reason: 'x', tier: 'senior' }]]) })),
    ['F1-03*', 'F1-01'],
  );
  plan.byId('F1-03').status = 'done';
  const relaunch = new Map([['F1-03', { reason: 'x', tier: 'senior' }]]);
  check('a relaunch whose task is no longer in progress is dropped', ids(P.selectWave(plan.summary(), { parallel: 2, skipped: new Set(), relaunch })), ['F1-01', 'F1-06']);
  check('… and leaves the relaunch list', relaunch.size, 0);
  check('nothing free → empty wave', P.selectWave({ tasks: [], parallel: [] }, { parallel: 2, skipped: new Set(), relaunch: new Map() }).length, 0);

  check('phase with an available task is runnable', P.isPhaseRunnable(s, 'phase-1-a', { skipped: new Set(), relaunch: new Map() }), true);
  const onlyOwner = makePlan('en', [{ id: 'F2-01', type: 'human', phase: 'phase-2-b' }, { id: 'F2-02', type: 'decision', phase: 'phase-2-b' }]).summary();
  check('phase with only a decision left is runnable (decision runs in both modes)', P.isPhaseRunnable(onlyOwner, 'phase-2-b', { skipped: new Set(), relaunch: new Map() }), true);
  check('phase with the decision skipped and a human task → not runnable', P.isPhaseRunnable(onlyOwner, 'phase-2-b', { skipped: new Set(['F2-02']), relaunch: new Map() }), false);
  check('phase with a pending relaunch is runnable', P.isPhaseRunnable(onlyOwner, 'phase-2-b', { skipped: new Set(['F2-02']), relaunch: new Map([['F2-02', {}]]) }), true);
}

console.log('the 5-hour window gate (window.sh --read)');
check('ok → launch', P.windowGate('five_hour=40 reset=1 age=3s status=ok'), { status: 'ok', launch: true, note: false, stopCalling: false });
check('stop → do not launch', P.windowGate('five_hour=90 reset=1 age=3s status=stop').launch, false);
check('renewed → launch', P.windowGate('five_hour=1 reset=1 age=3s status=renewed').launch, true);
check('no-data → launch, note once', P.windowGate('five_hour=? reset=? age=? status=no-data'), { status: 'no-data', launch: true, note: true, stopCalling: false });
check('timeout → launch, note once', P.windowGate('status=timeout').note, true);
for (const s of ['unknown-format', 'off', 'no-subscription']) {
  check(`${s} → launch, note, stop calling`, P.windowGate(`five_hour=? status=${s}`), { status: s, launch: true, note: true, stopCalling: true });
}
check('a line without status → unknown-format', P.windowGate('garbage').status, 'unknown-format');

console.log('checking the structured report (the rules of the report hook)');
const ctx = { id: 'F1-01', type: 'code', git: true };
check('complete COMPLETED report on a code task → no problem', P.checkReport(report('F1-01', 'COMPLETED'), ctx), []);
check('null → one problem', P.checkReport(null, ctx).length, 1);
check('unknown RESULT → problem', P.checkReport(report('F1-01', 'MAYBE'), ctx).length > 0, true);
check('another task ID → problem', P.checkReport(report('F1-09', 'COMPLETED'), ctx).length, 1);
check('COMPLETED on a code task without commits → problem', P.checkReport(report('F1-01', 'COMPLETED', { commits: ['—'] }), ctx).length, 1);
check('COMPLETED on a research task without commits → fine', P.checkReport(report('F1-01', 'COMPLETED', { commits: [] }), { ...ctx, type: 'research' }), []);
check('COMPLETED on a code task outside git without commits → fine', P.checkReport(report('F1-01', 'COMPLETED', { commits: [] }), { ...ctx, git: false }), []);
check('INTERRUPTED without commits → fine', P.checkReport(report('F1-01', 'INTERRUPTED'), ctx), []);
check('a field of the wrong type → problem', P.checkReport(report('F1-01', 'INTERRUPTED', { commits: 'abc' }), ctx).length, 1);
check(
  'reportText without the labels → one problem naming them',
  P.checkReport(report('F1-01', 'INTERRUPTED', { reportText: 'RESULT: INTERRUPTED\nTASK: F1-01' }), ctx)[0].includes('NEXT-STEP'),
  true,
);
check(
  'reportText with the labels in bold, bullets and a fence → fine',
  P.checkReport(
    report('F1-01', 'INTERRUPTED', {
      reportText: '```\n**RESULT:** INTERRUPTED\n- TASK: F1-01\nDONE: x\nAUTOPILOT-DECISIONS:\nSURPRISES: —\nCOMMITS: —\nSUBTASKS: —\nCANCELLED: —\nCONTRACT-BREAK: —\nOUTSIDE-OWNS: —\nWAITING-ON-OWNER: —\nNEXT-STEP: y\n```',
    }),
    ctx,
  ),
  [],
);
{
  const lacks = (label) => {
    const r = report('F1-01', 'INTERRUPTED');
    r.reportText = r.reportText.split('\n').filter((l) => !l.startsWith(`${label}:`)).join('\n');
    return P.checkReport(r, ctx);
  };
  check('reportText without CONTRACT-BREAK: → problem naming it', lacks('CONTRACT-BREAK').some((p) => p.includes('CONTRACT-BREAK:')), true);
  check('reportText without OUTSIDE-OWNS: → problem naming it', lacks('OUTSIDE-OWNS').some((p) => p.includes('OUTSIDE-OWNS:')), true);
  const { contractBreak, ...noBreak } = report('F1-01', 'INTERRUPTED');
  check('no contractBreak field → problem', P.checkReport(noBreak, ctx), ['contractBreak is not text']);
  const { outsideOwns, ...noOutside } = report('F1-01', 'INTERRUPTED');
  check('no outsideOwns field → problem', P.checkReport(noOutside, ctx), ['outsideOwns is not a list']);
  check(
    'a contract break with the affected tasks and nothing outside Owns → fine',
    P.checkReport(report('F1-02', 'INTERRUPTED', { contractBreak: 'F1-03.1 — affects: F1-04, F1-05', outsideOwns: [] }), { ...ctx, id: 'F1-02' }),
    [],
  );
  check(
    'requests outside Owns, one per item → fine',
    P.checkReport(report('F1-01', 'COMPLETED', { outsideOwns: ['src/routes.ts — register the new route'] }), ctx),
    [],
  );
  check('REPORT_SCHEMA requires contractBreak and outsideOwns', ['contractBreak', 'outsideOwns'].every((k) => P.REPORT_SCHEMA.required.includes(k)), true);
  check('REPORT_SCHEMA types: contractBreak text, outsideOwns a list', [P.REPORT_SCHEMA.properties.contractBreak?.type, P.REPORT_SCHEMA.properties.outsideOwns?.type], ['string', 'array']);
}

console.log('deciding after a report (escalation)');
const d = (rep, tier, relaunched) => {
  const o = P.decideOutcome({ report: rep, problems: rep ? P.checkReport(rep, ctx) : ['no report'], tier, relaunched });
  return o.action;
};
check('COMPLETED → done', d(report('F1-01', 'COMPLETED'), 'mid', false), 'done');
check('INTERRUPTED below senior → relaunch', d(report('F1-01', 'INTERRUPTED'), 'mid', false), 'relaunch');
check('INTERRUPTED on senior → relaunch once (same model)', d(report('F1-01', 'INTERRUPTED'), 'senior', false), 'relaunch');
check('INTERRUPTED after the relaunch → stop', d(report('F1-01', 'INTERRUPTED'), 'mid', true), 'stop');
check('null below senior → relaunch', d(null, 'junior', false), 'relaunch');
check('null after the relaunch → stop', d(null, 'junior', true), 'stop');
check('invalid report → relaunch like a failure', d(report('F1-01', 'COMPLETED', { commits: [] }), 'mid', false), 'relaunch');
check('BLOCKED without an action below senior → relaunch (escalation)', d(report('F1-01', 'BLOCKED'), 'mid', false), 'relaunch');
check('BLOCKED without an action on senior → stop', d(report('F1-01', 'BLOCKED'), 'senior', false), 'stop');
check('BLOCKED with an action → stop (owner boundary)', d(report('F1-01', 'BLOCKED', { waitingOnOwner: 'run npm login' }), 'mid', false), 'stop');
check('WAITING-ON-OWNER → stop, never escalates', d(report('F1-01', 'WAITING-ON-OWNER', { waitingOnOwner: 'choose A or B' }), 'junior', false), 'stop');
check(
  'the owner action comes from WAITING-ON-OWNER',
  P.decideOutcome({ report: report('F1-01', 'WAITING-ON-OWNER', { waitingOnOwner: 'choose A or B' }), problems: [], tier: 'mid', relaunched: false }).waiting,
  'choose A or B',
);
check(
  'a second failure leaves an action for the owner',
  P.decideOutcome({ report: null, problems: ['no report'], tier: 'mid', relaunched: true }).waiting.length > 0,
  true,
);

console.log('prompts');
{
  const cfg = P.checkArgs(baseArgs({ decisionMode: 'decide' })).cfg;
  const task = { id: 'F1-01', type: 'code', tier: 'mid', file: 'phase-1-a/F1-01-x.md' };
  const first = P.buildWorkerPrompt(cfg, task, { resume: false, reason: '' });
  check('worker prompt fills the template', first.startsWith('Worker of demo (agent_plans/demo), task F1-01. Plugin /home/dev/plugin.'), true);
  check('worker prompt leaves no {{…}} of the template', ['{{PLAN}}', '{{FOLDER}}', '{{ID}}', '{{PLUGIN}}', '{{RESUME}}', '{{DECISION_MODE}}'].filter((m) => first.includes(m)), []);
  check('worker prompt carries the decision mode', first.includes('**decide**'), true);
  check('worker prompt says the request prevails over the main session', first.includes('prevails over any message of the main session'), true);
  check('worker prompt says the project commit rule prevails over the attribution reminder', first.includes('attribution reminder'), true);
  check('worker prompt names the plugin path in full', first.includes('/home/dev/plugin/COMMANDS.md'), true);
  check('worker prompt asks for reportText', first.includes('reportText'), true);
  check('worker prompt asks for contractBreak and outsideOwns', ['contractBreak', 'outsideOwns'].every((f) => first.includes(f)), true);
  const again = P.buildWorkerPrompt(cfg, task, { resume: true, reason: 'INTERRUPTED: context' });
  check('relaunch prompt has the resume sentence', again.includes('## Log'), true);
  check('relaunch prompt has the reason of the previous run', again.includes('INTERRUPTED: context'), true);
  check('first prompt has no resume sentence', first.includes('Next step:'), false);
  const reader = P.buildReaderPrompt(cfg, { window: false });
  check('reader runs map.sh, summary.sh and date, literally', ['sh agent_plans/demo/map.sh', 'sh /home/dev/plugin/scripts/summary.sh agent_plans/demo', 'date +%H:%M'].every((c) => reader.includes(c)), true);
  check('reader without the window does not call window.sh', reader.includes('window.sh'), false);
  check('reader reads the tokens per task, literally', reader.includes('- `sh /home/dev/plugin/scripts/workflow-tokens.sh --read agent_plans/demo`'), true);
  check('reader returns the tokens object unchanged', reader.includes('tokens, the JSON object that workflow-tokens.sh printed, unchanged'), true);
  const readerW = P.buildReaderPrompt({ ...cfg, window: 85 }, { window: true });
  check('reader with the window calls window.sh --read <threshold>', readerW.includes('sh /home/dev/plugin/scripts/window.sh --read 85'), true);
  const claim = P.buildClaimPrompt(cfg, ['F1-01', 'F1-03']);
  check('claim prompt has one literal claim per task', ['sh agent_plans/demo/task.sh claim F1-01', 'sh agent_plans/demo/task.sh claim F1-03'].every((c) => claim.includes(c)), true);
  check('claim prompt without the run option leaves --run out', claim.includes('--run'), false);
  const claimRun = P.buildClaimPrompt(cfg, ['F1-01', 'F1-03'], { run: true });
  check('claim prompt with the run option claims with --run, literally', ['- `sh agent_plans/demo/task.sh claim F1-01 --run`', '- `sh agent_plans/demo/task.sh claim F1-03 --run`'].every((c) => claimRun.includes(c)), true);
  check('claim prompt never passes a desktop session', claimRun.includes('--desktop-session'), false);
  check('claims run with scripts_version 27 or more', [P.claimsRun({ scripts_version: 27 }), P.claimsRun({ scripts_version: 30 })], [true, true]);
  check('claims do not run below 27 or without scripts_version', [P.claimsRun({ scripts_version: 26 }), P.claimsRun({}), P.claimsRun(null), P.claimsRun({ scripts_version: '27' })], [false, false, false, false]);
}

console.log('journal entries (JOURNAL.md)');
{
  const entry = {
    time: '10:42',
    id: 'F1-01',
    result: 'COMPLETED',
    tier: 'mid',
    model: 'sonnet',
    done: 'did it\nin two lines',
    decisions: ['[autopilot] chose A — simpler'],
    waiting: '—',
    commits: ['repo abc — Do it'],
    cancelled: [],
    surprises: '—',
    escalation: 'escalated from mid: INTERRUPTED',
  };
  check('en entry', P.renderEntry(entry, 'en').split('\n'), [
    '### 10:42 F1-01 - COMPLETED',
    '- Tier: mid (sonnet)',
    '- Done: did it in two lines',
    '- Decisions [autopilot]: [autopilot] chose A — simpler',
    '- Waiting on owner: —',
    '- Commits: repo abc — Do it',
    '- Cancelled: —',
    '- Surprises: —',
    '- Escalation: escalated from mid: INTERRUPTED',
  ]);
  const pt = P.renderEntry({ ...entry, escalation: '—' }, 'pt-BR').split('\n');
  check('pt-BR entry labels', pt.map((l) => l.split(':')[0]), ['### 10', '- Nível', '- Feito', '- Decisões [autopilot]', '- Espera do dono', '- Commits', '- Canceladas', '- Imprevistos', '- Escalada']);
  check('an entry with tokens → the Tokens line right after the Tier', P.renderEntry({ ...entry, tokens: 44261 }, 'en').split('\n').slice(1, 3), ['- Tier: mid (sonnet)', '- Tokens: 44261']);
  check('pt-BR keeps the Tokens label', P.renderEntry({ ...entry, tokens: 5 }, 'pt-BR').split('\n')[2], '- Tokens: 5');
  check('tokens 0, negative or not a whole number → no Tokens line', [0, -3, 1.5, '12', null].map((t) => P.renderEntry({ ...entry, tokens: t }, 'en').includes('Tokens')), [false, false, false, false, false]);
  check('language from the summary', [P.languageOf({ language: 'pt-BR' }), P.languageOf({ language: 'en' }), P.languageOf({})], ['pt-BR', 'en', 'en']);
  const entries = [
    { ...entry, id: 'F1-01', surprises: '—', cancelled: ['F1-07 → F1-07.1 — no longer needed'] },
    { ...entry, id: 'F1-02' },
  ];
  P.verifyEntries(entries, { tasks: [{ id: 'F1-01', status: 'in-progress' }, { id: 'F1-07', status: 'ready' }] });
  check('COMPLETED but the header still in progress → surprise, not counted', [entries[0].verified, entries[0].surprises.includes('in-progress')], [false, true]);
  check('a cancelled task still live → surprise', entries[0].surprises.includes('F1-07'), true);
  check('COMPLETED and gone from the summary → verified', entries[1].verified, true);
}

console.log('tokens per task from the ledger of the SubagentStop hook');
{
  const e = (id, extra = {}) => ({ id, result: 'COMPLETED', ...extra });
  const seen = new Map();
  const entries = [];
  P.assignTokens(entries, { 'F1-01': 500 }, seen);
  check('first read → only the baseline (earlier runs stay out)', [seen.get('F1-01'), entries.length], [500, 0]);
  entries.push(e('F1-01'), e('F1-02'), { kind: 'note', id: 'F1-02', lines: [] });
  P.assignTokens(entries, { 'F1-01': 1500, 'F1-02': 700 }, seen);
  check('a read after the wave → what each task gained goes to its entry', entries.map((x) => x.tokens), [1000, 700, undefined]);
  P.assignTokens(entries, { 'F1-01': 1500, 'F1-02': 900 }, seen);
  check('a fix after the entry → added to the last entry of the task', entries.map((x) => x.tokens), [1000, 900, undefined]);
  entries.push(e('F1-01', { result: 'COMPLETED' }));
  P.assignTokens(entries, { 'F1-01': 2100, 'F1-02': 900 }, seen);
  check('a relaunch → its own tokens in its own entry', entries.filter((x) => x.id === 'F1-01').map((x) => x.tokens), [1000, 600]);
  P.assignTokens(entries, { 'F1-03': 50 }, seen);
  check('a task with no entry in this run → nothing to add, baseline kept', [entries.some((x) => x.id === 'F1-03'), seen.get('F1-03')], [false, 50]);
  const before = JSON.stringify(entries);
  for (const bad of [null, undefined, [], 'x', { 'F1-01': 'lots' }, { 'F1-01': -1 }, { 'F1-01': 2.5 }]) P.assignTokens(entries, bad, seen);
  check('a tokens answer that is not an object of whole counts → ignored', JSON.stringify(entries), before);
}

console.log('journal entries read back by the journal reader (core/reader)');
{
  // The reader splits a decisions line at each [autopilot] marker, so the entry must put one before every decision,
  // the ones the worker reported without it too; a ';' inside a decision then stays in it.
  const decisions = ['kept the old flag; the new one breaks the hook — smaller change', '[autopilot] chose A — simpler', '—'];
  const entry = {
    time: '10:42', id: 'F1-01', result: 'COMPLETED', tier: 'mid', model: 'sonnet', done: 'did it',
    decisions, waiting: '—', commits: ['repo abc1234 — Do it'], cancelled: [], surprises: '—', escalation: '—',
  };
  check('every decision carries one marker', P.renderEntry(entry, 'en').split('\n')[3],
    '- Decisions [autopilot]: [autopilot] kept the old flag; the new one breaks the hook — smaller change; [autopilot] chose A — simpler');
  const { parseRunJournal } = await loadJournalReader();
  for (const lang of ['en', 'pt-BR']) {
    const text = ['# Autopilot — agent_plans/demo — 2026-01-02', '', '## Tasks', P.renderEntry(entry, lang), ''].join('\n');
    const read = parseRunJournal(text, 'run-2026-01-02.md');
    check(`${lang}: two decisions, one with a ';', read back as two`, read.decisions.map((d) => [d.taskId, d.text]), [
      ['F1-01', 'kept the old flag; the new one breaks the hook — smaller change'],
      ['F1-01', 'chose A — simpler'],
    ]);
    const withTokens = ['# Autopilot — agent_plans/demo — 2026-01-02', '', '## Tasks', P.renderEntry({ ...entry, tokens: 44261 }, lang), P.renderEntry({ ...entry, id: 'F1-02' }, lang), ''].join('\n');
    check(`${lang}: the Tokens line read back as the count, absent without it`,
      parseRunJournal(withTokens, 'run-2026-01-02.md').entries.map((x) => [x.taskId, x.tokens]), [['F1-01', 44261], ['F1-02', undefined]]);
  }
}

// ---------------------------------------------------------------------------------------------
console.log('the loop, with fake agents');

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const f = fakes(plan, {});
  f.args = { plan: 'demo' };
  const result = await runScript(f);
  check('bad arguments → stop bad-args, no agent launched', [result.stop, f.calls.length], ['bad-args', 0]);
}

{
  // The reader answers the ledger totals of the SubagentStop hook: F1-01 already had 500 from an
  // earlier run; after the wave, the worker of F1-01 added 1000 and the one of F1-02, 700.
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }, { id: 'F1-02', type: 'code', tier: 'mid' }]);
  const ledger = [{ 'F1-01': 500 }, { 'F1-01': 1500, 'F1-02': 700 }];
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, {}, {
    reader: (n) => ({ summary: plan.summary(), time: `10:0${n}`, window: '', tokens: ledger[Math.min(n, ledger.length) - 1], refusedCommands: [] }),
  });
  check('workflow run → each entry carries the tokens its task gained in this run', result.entries.map((e) => [e.id, e.tokens]), [['F1-01', 1000], ['F1-02', 700]]);
  check('… and the journal writes them as the Tokens line', result.journal.map((j) => j.split('\n')[2]), ['- Tokens: 1000', '- Tokens: 700']);
}
{
  // An older plugin, or a run where the hook recorded nothing: no Tokens line.
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, {}, {
    reader: (n) => ({ summary: plan.summary(), time: `10:0${n}`, window: '', tokens: {}, refusedCommands: [] }),
  });
  check('no tokens in the ledger → the entry has no Tokens line', result.journal[0].includes('Tokens'), false);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'junior', blockedBy: ['F1-01'] },
    { id: 'F1-03', type: 'code' },
  ]);
  const { f, result } = await run(plan, {
    'F1-01': [report('F1-01', 'COMPLETED')],
    'F1-02': [report('F1-02', 'COMPLETED')],
    'F1-03': [report('F1-03', 'COMPLETED')],
  });
  const w = f.workers();
  check('a plan runs to the end: stop idle', result.stop, 'idle');
  check('wave 1 runs the free tasks, wave 2 the one they freed', w.map((c) => c.label), ['F1-01 worker', 'F1-03 worker', 'F1-02 worker']);
  check('each worker gets the model of its tier (none → senior)', w.map((c) => c.model), ['{{AGENT_TIER_MID}}', '{{AGENT_TIER_SENIOR}}', '{{AGENT_TIER_JUNIOR}}']);
  check('workers go to the package worker agent', w.every((c) => c.agentType === '{{PLUGIN_NAME}}:worker'), true);
  check('workers carry the report schema', w.every((c) => c.schema && c.schema.required.includes('reportText')), true);
  check('reader and claim agents run on the junior model', f.calls.filter((c) => !w.includes(c)).every((c) => c.model === '{{AGENT_TIER_JUNIOR}}'), true);
  check('three entries, all verified', [result.entries.length, result.entries.every((e) => e.verified)], [3, true]);
  check('entry time is the time of the read after the wave', result.entries.map((e) => e.time), ['10:02', '10:02', '10:03']);
  check('the journal text goes to log() after each wave', f.logs.filter((l) => l.includes('### ')).length, 2);
  check('the result carries the rendered journal', result.journal[0].startsWith('### 10:02 F1-01 - COMPLETED'), true);
  check('the launch times come from the reads', result.launches.map((l) => `${l.time} ${l.id}`), ['10:01 F1-01', '10:01 F1-03', '10:02 F1-02']);
  check('the phases used are the meta ones', [...new Set(f.phases)], ['Read', 'Claim', 'Work']);
  check('the last progress is in the result', result.progress.done, 3);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'junior' },
    { id: 'F1-02', type: 'code', tier: 'junior' },
    { id: 'F1-03', type: 'code', tier: 'junior' },
  ]);
  const { f } = await run(plan, {
    'F1-01': [report('F1-01', 'COMPLETED')],
    'F1-02': [report('F1-02', 'COMPLETED')],
    'F1-03': [report('F1-03', 'COMPLETED')],
  }, { parallel: 1 });
  check('parallel 1 → one worker per wave', f.workers().length === 3 && f.calls.filter((c) => c.label.startsWith('claim')).length, 3);
}
{
  const claimsOf = (f) => f.calls.filter((c) => c.label.startsWith('claim')).map((c) => c.prompt);
  const plan27 = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'junior' }]);
  plan27.scriptsVersion = 27;
  const { f: f27 } = await run(plan27, { 'F1-01': [report('F1-01', 'COMPLETED')] });
  check('scripts_version 27 → the claim agent claims with --run, and the task runs', [claimsOf(f27).every((p) => p.includes('task.sh claim F1-01 --run`')), f27.workers().length], [true, 1]);
  const plan26 = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'junior' }]);
  plan26.scriptsVersion = 26;
  const { f: f26 } = await run(plan26, { 'F1-01': [report('F1-01', 'COMPLETED')] });
  check('scripts_version 26 → the claim agent claims without --run', [claimsOf(f26).some((p) => p.includes('--run')), f26.workers().length], [false, 1]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {
    'F1-01': [report('F1-01', 'INTERRUPTED', { surprises: 'context limit' }), report('F1-01', 'COMPLETED')],
  });
  const w = f.workers();
  check('failure below senior → relaunched once, on the senior model', w.map((c) => c.model), ['{{AGENT_TIER_MID}}', '{{AGENT_TIER_SENIOR}}']);
  check('the relaunch is not claimed again', f.calls.filter((c) => c.label.startsWith('claim')).length, 1);
  check('the relaunch prompt is the resume one', w[1].prompt.includes('This is a resume'), true);
  check('two entries: the failure and the escalated run', result.entries.map((e) => `${e.result} ${e.escalation}`), ['INTERRUPTED —', 'COMPLETED escalated from mid: INTERRUPTED: context limit']);
  check('nothing waits for the owner', result.waitingOnOwner, []);
  check('the failed entry says it was relaunched without repeating its own surprises', result.entries[0].surprises, 'context limit; relaunched after INTERRUPTED');
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'senior' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
    { id: 'F1-03', type: 'code', tier: 'mid' },
    { id: 'F1-04', type: 'code', tier: 'mid', blockedBy: ['F1-03'] },
  ]);
  const { f, result } = await run(plan, {
    'F1-01': [report('F1-01', 'BLOCKED', { surprises: 'tests fail' })],
    'F1-03': [report('F1-03', 'COMPLETED')],
    'F1-04': [report('F1-04', 'COMPLETED')],
  });
  check('failure on senior → the task stops, no relaunch', f.launches['F1-01'], 1);
  check('… its dependent is never launched, the rest goes on', f.workers().map((c) => c.label.split(' ')[0]), ['F1-01', 'F1-03', 'F1-04']);
  check('… and it waits for the owner with a reason', result.waitingOnOwner.map((x) => x.id), ['F1-01']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'senior' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'INTERRUPTED'), report('F1-01', 'INTERRUPTED')] });
  check('INTERRUPTED on senior → one relaunch on the same model, then stop', f.workers().map((c) => c.model), ['{{AGENT_TIER_SENIOR}}', '{{AGENT_TIER_SENIOR}}']);
  check('… the second failure waits for the owner', result.waitingOnOwner.length, 1);
  check('… with no escalation line (same model)', result.entries.map((e) => e.escalation), ['—', '—']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'junior' }]);
  const { f, result } = await run(plan, { 'F1-01': [null, null] });
  check('null from agent() counts as a failure: relaunched once on senior', f.workers().map((c) => c.model), ['{{AGENT_TIER_JUNIOR}}', '{{AGENT_TIER_SENIOR}}']);
  check('… and the entry says no report', result.entries[0].surprises.includes('no report'), true);
  check('… the second null waits for the owner', result.waitingOnOwner.length, 1);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {
    'F1-01': [report('F1-01', 'WAITING-ON-OWNER', { waitingOnOwner: 'approve the deploy' })],
  });
  check('WAITING-ON-OWNER stops the task, no relaunch', f.launches['F1-01'], 1);
  check('… with the action of the report', result.waitingOnOwner, [{ id: 'F1-01', action: 'approve the deploy' }]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f } = await run(plan, {
    'F1-01': [{ ...report('F1-01', 'COMPLETED', { commits: [] }), keepStatus: true }, report('F1-01', 'COMPLETED')],
  });
  check('an invalid report (COMPLETED code without commits) counts as a failure and escalates', f.workers().map((c) => c.model), ['{{AGENT_TIER_MID}}', '{{AGENT_TIER_SENIOR}}']);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'human' },
    { id: 'F1-02', type: 'decision', tier: 'mid' },
  ]);
  const { f, result } = await run(plan, {
    'F1-02': [(prompt) => report('F1-02', 'WAITING-ON-OWNER', { waitingOnOwner: prompt.includes('**prepare**') ? 'choose between A and B' : 'wrong mode' })],
  });
  check('human is never launched; decision is, in prepare mode', f.workers().map((c) => c.label.split(' ')[0]), ['F1-02']);
  check('… the prepared decision waits for the owner', result.waitingOnOwner, [{ id: 'F1-02', action: 'choose between A and B' }]);
  check('… and the run stops idle with only owner tasks left', result.stop, 'idle');
}

{
  const plan = makePlan('en', [{ id: 'F1-02', type: 'decision', tier: 'mid' }]);
  const { f } = await run(plan, { 'F1-02': [(prompt) => report('F1-02', 'COMPLETED', { commits: [], ...(prompt.includes('**decide**') ? {} : { task: 'wrong' }) })] }, { decisionMode: 'decide' });
  check('decide mode reaches the decision worker', f.launches['F1-02'], 1);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [{ ...report('F1-01', 'COMPLETED'), keepStatus: true }] });
  check('COMPLETED while the header is not done → surprise, not verified', [result.entries[0].verified, result.entries[0].surprises.includes('in-progress')], [false, true]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-03', type: 'code', tier: 'mid' },
  ]);
  const { f, result } = await run(plan, { 'F1-03': [report('F1-03', 'COMPLETED')] }, {}, { refuseClaim: ['F1-01'] });
  check('a refused claim → that task is not launched, the others are', f.workers().map((c) => c.label.split(' ')[0]), ['F1-03']);
  check('… and the refusal is noted', result.notes.some((n) => n.includes('F1-01')), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {}, { window: 85 }, { window: () => 'five_hour=90 reset=1 age=1s status=stop' });
  check('window at stop → no worker, stop window', [result.stop, f.workers().length], ['window', 0]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(
    plan,
    { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] },
    { window: 85 },
    { window: () => 'five_hour=? reset=? age=? status=off' },
  );
  const reads = f.calls.filter((c) => c.label.startsWith('read'));
  check('window off → launches, and window.sh is not asked again', [f.workers().length, reads[0].prompt.includes('window.sh'), reads[1].prompt.includes('window.sh')], [2, true, false]);
  check('… noted once', result.notes.filter((n) => n.includes('off')).length, 1);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {}, {}, { reader: () => null });
  check('reader null twice → stop reader-failed, no worker', [result.stop, f.calls.filter((c) => c.label.startsWith('read')).length, f.workers().length], ['reader-failed', 2, 0]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'INTERRUPTED'), report('F1-01', 'INTERRUPTED')] }, { maxWaves: 1 });
  check('maxWaves bounds the loop', [result.stop, result.entries.length], ['max-waves', 1]);
}

{
  const plan = makePlan('pt-BR', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] });
  check('a pt-BR plan gets the journal in pt-BR', result.journal[0].split('\n')[1].startsWith('- Nível: mid'), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'research', tier: 'mid' }]);
  const { f } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { commits: [] })] });
  check('a research task goes to general-purpose (it needs the web)', f.workers()[0].agentType, 'general-purpose');
}

// ---------------------------------------------------------------------------------------------
// share mode: one worktree per task from plan/<name>, the commits cherry-picked back.

const SHARE = { workspace: 'share', root: '/home/dev/projeto' };
const SENIOR_MODEL = P.modelFor('senior');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('share mode: arguments, paths and preconditions');
check('workspace defaults to inherit', P.checkArgs(baseArgs()).cfg.workspace, 'inherit');
check('share with a root → no problem', P.checkArgs(baseArgs(SHARE)).problems, []);
check('share without root → problem', P.checkArgs(baseArgs({ workspace: 'share' })).problems.length, 1);
check('another workspace value → problem', P.checkArgs(baseArgs({ workspace: 'copy' })).problems.length, 1);
check('share outside a git project → problem', P.checkArgs(baseArgs({ ...SHARE, git: false })).problems.length, 1);
check('worktrees folder defaults beside the root, per plan', P.checkArgs(baseArgs(SHARE)).cfg.worktrees, '/home/dev/projeto-worktrees/demo');
check('worktrees folder from args', P.checkArgs(baseArgs({ ...SHARE, worktrees: '/tmp/wt/' })).cfg.worktrees, '/tmp/wt');
{
  const cfg = P.checkArgs(baseArgs(SHARE)).cfg;
  check('the spot of a task: its worktree and its branch', P.shareSpot(cfg, 'F1-02'), { id: 'F1-02', path: '/home/dev/projeto-worktrees/demo/F1-02', branch: 'wf/demo/F1-02' });
  const pre = P.buildPreconditionPrompt(cfg);
  check(
    'the precondition agent reads the current branch and the status of the root',
    [pre.includes('`git -C /home/dev/projeto rev-parse --abbrev-ref HEAD`'), pre.includes('`git -C /home/dev/projeto status --porcelain`')],
    [true, true],
  );
  check('on plan/<name> and clean → share', P.judgePreconditions({ head: 'plan/demo\n', status: '', refusedCommands: [] }, cfg), { ok: true, reason: '' });
  check('changes only under agent_plans/ → still share', P.judgePreconditions({ head: 'plan/demo', status: '?? agent_plans/\n M agent_plans/demo/MAP.md', refusedCommands: [] }, cfg).ok, true);
  check('another branch → refused, says which', P.judgePreconditions({ head: 'main', status: '', refusedCommands: [] }, cfg), { ok: false, reason: 'the root is on main, not on plan/demo' });
  check(
    'a change outside agent_plans/ → refused, names it',
    P.judgePreconditions({ head: 'plan/demo', status: ' M src/app.ts\n?? agent_plans/x', refusedCommands: [] }, cfg),
    { ok: false, reason: 'the root has uncommitted changes outside agent_plans/: src/app.ts' },
  );
  check('no answer → refused', P.judgePreconditions(null, cfg).ok, false);
  const prose = 'status vazio (saída vazia do git status --porcelain); nenhum comando foi recusado';
  check(
    'a description of an empty status, with printedNothing → share',
    P.judgePreconditions({ head: 'plan/demo', status: prose, printedNothing: true, refusedCommands: [] }, cfg),
    { ok: true, reason: '' },
  );
  check(
    'a description of the status without printedNothing → refused as unreadable, not as a change',
    P.judgePreconditions({ head: 'plan/demo', status: prose, printedNothing: false, refusedCommands: [] }, cfg),
    { ok: false, reason: `the precondition check gave an unreadable status: ${prose}` },
  );
  check(
    'printedNothing with a porcelain line outside agent_plans/ → still refused, names it',
    P.judgePreconditions({ head: 'plan/demo', status: ' M src/app.ts', printedNothing: true, refusedCommands: [] }, cfg),
    { ok: false, reason: 'the root has uncommitted changes outside agent_plans/: src/app.ts' },
  );
  check('the precondition prompt asks for printedNothing and forbids describing the output', [pre.includes('printedNothing'), pre.includes('never a description')], [true, true]);
  check('the precondition schema requires printedNothing', P.PRECONDITION_SCHEMA.required.includes('printedNothing'), true);
  check('no commit text tells a fix or review worker to commit without naming the files in git commit', source.includes('naming each file in `git add`'), false);
  check('the fix and review workers commit with the files named in git commit', (source.match(/`git commit -m "<message>" -- <file>…`/g) || []).length, 2);
  const wt = P.buildWorktreePrompt(cfg, [P.shareSpot(cfg, 'F1-01')]);
  check('the worktree is created from plan/<name>', wt.includes('`git -C /home/dev/projeto worktree add /home/dev/projeto-worktrees/demo/F1-01 -b wf/demo/F1-01 plan/demo`'), true);
  const items = [
    { ...P.shareSpot(cfg, 'F1-02'), integrate: true },
    { ...P.shareSpot(cfg, 'F1-01'), integrate: false },
  ];
  const ip = P.buildIntegratePrompt(cfg, items);
  check('the integration lists the branch commits oldest first', ip.includes('`git -C /home/dev/projeto log --reverse --format=%H plan/demo..wf/demo/F1-02`'), true);
  check(
    'a failed cherry-pick is aborted',
    [ip.includes('`git -C /home/dev/projeto cherry-pick <hash>`'), ip.includes('`git -C /home/dev/projeto cherry-pick --abort`'), ip.includes('--diff-filter=U')],
    [true, true, true],
  );
  check('the tasks come in the order given (close order)', ip.indexOf('### F1-02') < ip.indexOf('### F1-01'), true);
  const ipl = P.buildIntegratePrompt(cfg, [{ ...P.shareSpot(cfg, 'F1-02'), integrate: true, file: 'phase-1-a/F1-02-x.md' }]);
  check(
    'after each clean cherry-pick the task log gets the hash of the plan branch',
    [ipl.includes('`sh /home/dev/plugin/scripts/integrated.sh commit /home/dev/projeto agent_plans/demo/phase-1-a/F1-02-x.md <hash>`'), ipl.indexOf('integrated.sh commit') > ipl.indexOf('cherry-pick <hash>'), ip.includes('integrated.sh commit')],
    [true, true, false],
  );
  check('a task not to integrate only has its status read', ip.includes('plan/demo..wf/demo/F1-01'), false);
  check('every worktree has its status read', ip.includes('`git -C /home/dev/projeto-worktrees/demo/F1-01 status --porcelain`'), true);
  check('the integration never removes nor forces', ['worktree remove', 'branch -d', 'branch -D', '--force', 'reset'].filter((w) => ip.includes(w)), []);
  check('unmerged paths in the root status', [P.hasUnmerged('UU notes.txt'), P.hasUnmerged('AA x'), P.hasUnmerged(' M x\n?? y'), P.hasUnmerged('')], [true, true, false, false]);

  const spot = { ...P.shareSpot(cfg, 'F1-03'), integrate: true };
  const clean = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '', hashes: ['a1'], picked: ['b1 Do it'], conflict: false, conflictFiles: [], error: '' }, cfg, 'en', true);
  check('all picked, clean → integrated and removable', [clean.state, clean.removable, clean.hold], ['integrated', true, false]);
  const conf = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '', hashes: ['a1'], picked: [], conflict: true, conflictFiles: ['notes.txt'], error: 'x' }, cfg, 'en', true);
  check(
    'a conflict → held, kept, the waiting and the surprise the reader parses',
    [conf.state, conf.removable, conf.hold, conf.waiting, conf.surprise],
    ['conflict', false, true, 'resolve conflict and integrate wf/demo/F1-03', 'merge conflict in notes.txt (pending: wf/demo/F1-03)'],
  );
  const confPt = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '', hashes: ['a1'], picked: [], conflict: true, conflictFiles: [], error: 'boom' }, cfg, 'pt-BR', true);
  check('… in pt-BR, with the error when git named no file', [confPt.waiting, confPt.surprise], ['resolver conflito e integrar wf/demo/F1-03', 'merge conflict in boom (pending: wf/demo/F1-03)']);
  const dirty = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '?? scratch.txt', hashes: ['a1'], picked: ['b1 Do it'], conflict: false, conflictFiles: [], error: '' }, cfg, 'en', true);
  check('integrated but with uncommitted changes → never removable, recorded', [dirty.state, dirty.removable, dirty.surprise.includes('scratch.txt')], ['uncommitted', false, true]);
  const partial = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '', hashes: ['a1', 'a2'], picked: ['b1 x'], conflict: false, conflictFiles: [], error: '' }, cfg, 'en', true);
  check('fewer picked than listed, no conflict → partial, held', [partial.state, partial.hold, partial.removable], ['partial', true, false]);
  const none = P.integrationOutcome(spot, undefined, cfg, 'en', true);
  check('no answer for a task → unknown, held, waits for the owner', [none.state, none.hold, none.waiting !== ''], ['unknown', true, true]);
  const empty = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '', hashes: [], picked: [], conflict: false, conflictFiles: [], error: '' }, cfg, 'en', true);
  check('commits reported but none on the branch → empty, recorded, not removable', [empty.state, empty.removable, empty.surprise.includes('wf/demo/F1-03')], ['empty', false, true]);
  const nothing = P.integrationOutcome(spot, { id: 'F1-03', uncommitted: '', hashes: [], picked: [], conflict: false, conflictFiles: [], error: '' }, cfg, 'en', false);
  check('no commit reported and none on the branch → nothing to integrate, removable', [nothing.state, nothing.removable], ['nothing', true]);
  const kept = P.integrationOutcome({ ...spot, integrate: false }, { id: 'F1-03', uncommitted: ' M a.txt', hashes: [], picked: [], conflict: false, conflictFiles: [], error: '' }, cfg, 'en', false);
  check('a task not integrated → kept, its uncommitted change recorded', [kept.state, kept.removable, kept.uncommitted], ['kept', false, true]);

  const toClose = { ...spot, close: true };
  const ok = { id: 'F1-03', uncommitted: '', hashes: ['a1'], picked: ['b1 Do it'], conflict: false, conflictFiles: [], error: '' };
  check('closed by the integration → integrated, removable', [P.integrationOutcome(toClose, { ...ok, closed: true, closeOutput: 'done' }, cfg, 'en', true).state], ['integrated']);
  const unclosed = P.integrationOutcome(toClose, { ...ok, closed: false, closeOutput: 'open items' }, cfg, 'en', true);
  check('integrated but not closed → unclosed, held, the close command to the owner', [unclosed.state, unclosed.hold, unclosed.removable, unclosed.waiting.includes('task.sh close F1-03')], ['unclosed', true, false, true]);
  const confClose = P.integrationOutcome(toClose, { id: 'F1-03', uncommitted: '', hashes: ['a1'], picked: [], conflict: true, conflictFiles: ['notes.txt'], error: 'x', closed: false, closeOutput: '' }, cfg, 'en', true);
  check('a conflict on a task to close stays a conflict', [confClose.state, confClose.waiting], ['conflict', 'resolve conflict and integrate wf/demo/F1-03']);
  const ipc = P.buildIntegratePrompt(cfg, [toClose, { ...P.shareSpot(cfg, 'F1-04'), integrate: true }]);
  check('the close comes only for a task to close, and is skipped after a failed cherry-pick', [ipc.includes('`sh agent_plans/demo/task.sh close F1-03`'), ipc.includes('task.sh close F1-04'), ipc.includes('skip the remaining hashes of this task and its close')], [true, false, true]);

  const wp = P.buildWorkerPrompt(cfg, { id: 'F1-01' }, { resume: false, spot: P.shareSpot(cfg, 'F1-01') });
  check(
    'the share worker gets the worktree, its branch and the root plan folder',
    [wp.includes('/home/dev/projeto-worktrees/demo/F1-01'), wp.includes('wf/demo/F1-01'), wp.includes('/home/dev/projeto/agent_plans/demo')],
    [true, true, true],
  );
  check('… and its commits never carry the plan folder', wp.includes('never carry files of agent_plans/'), true);
  check('the inherit worker gets no worktree text', P.buildWorkerPrompt(cfg, { id: 'F1-01' }, { resume: false }).includes('worktree'), false);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
    { id: 'F1-03', type: 'code', tier: 'mid' },
  ]);
  const s = plan.summary();
  const ids = (w) => w.map((x) => x.task.id);
  plan.byId('F1-01').status = 'done';
  check(
    'a held (conflicted) task keeps its dependents out of the wave',
    ids(P.selectWave(plan.summary(), { parallel: 9, skipped: new Set(['F1-01']), relaunch: new Map(), held: new Set(['F1-01']) })),
    ['F1-03'],
  );
  check('without held the dependent is free', ids(P.selectWave(plan.summary(), { parallel: 9, skipped: new Set(), relaunch: new Map() })), ['F1-02', 'F1-03']);
  check('(the first summary had F1-01 and F1-03)', ids(P.selectWave(s, { parallel: 9, skipped: new Set(), relaunch: new Map() })), ['F1-01', 'F1-03']);
}

console.log('share mode: the loop with fake agents');
{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid' },
    { id: 'F1-03', type: 'code', tier: 'mid' },
    { id: 'F1-04', type: 'code', tier: 'mid', blockedBy: ['F1-03'] },
  ]);
  const late = (id, ms) => async () => { await sleep(ms); return report(id, 'COMPLETED', { branch: `wf/demo/${id}` }); };
  const { f, result } = await run(
    plan,
    { 'F1-01': [late('F1-01', 30)], 'F1-02': [late('F1-02', 5)], 'F1-03': [late('F1-03', 15)], 'F1-04': [late('F1-04', 1)] },
    { ...SHARE, parallel: 3 },
    { conflict: ['F1-03'] },
  );
  const order = (c) => c.label.split(' ')[0];
  check('the preconditions run once, before the first read', [f.by('preconditions').length, f.calls[0].label.startsWith('preconditions')], [1, true]);
  check('one worktree agent for the wave, after the claim', f.calls.findIndex((c) => c.label.startsWith('worktrees')) > f.calls.findIndex((c) => c.label.startsWith('claim')), true);
  check('each worker gets its worktree', f.workers().map((c) => [order(c), c.prompt.includes(`/home/dev/projeto-worktrees/demo/${order(c)}`)]), [['F1-01', true], ['F1-02', true], ['F1-03', true]]);
  const ip = f.by('integrate')[0].prompt;
  check('the cherry-picks follow the close order', [ip.indexOf('### F1-02') < ip.indexOf('### F1-03'), ip.indexOf('### F1-03') < ip.indexOf('### F1-01')], [true, true]);
  check('the conflicted task is not launched again, nor its dependent', f.workers().map(order).sort(), ['F1-01', 'F1-02', 'F1-03']);
  const e3 = result.entries.find((e) => e.id === 'F1-03');
  check(
    'the conflict becomes a BLOCKED journal entry with the branch kept',
    [e3.result, e3.waiting, e3.surprises],
    ['BLOCKED', 'resolve conflict and integrate wf/demo/F1-03', 'merge conflict in notes.txt (pending: wf/demo/F1-03); rebase round 1 did not resolve it: the cherry-pick still fails'],
  );
  check('… and waits for the owner', result.waitingOnOwner, [{ id: 'F1-03', action: 'resolve conflict and integrate wf/demo/F1-03' }]);
  check('an integrated entry shows the commits on the plan branch', result.entries.find((e) => e.id === 'F1-02').commits, ['bbbF1-02 Do F1-02']);
  check(
    'the result lists every worktree with its state',
    result.worktrees.map((w) => [w.id, w.branch, w.state, w.removable]),
    [['F1-01', 'wf/demo/F1-01', 'integrated', true], ['F1-02', 'wf/demo/F1-02', 'integrated', true], ['F1-03', 'wf/demo/F1-03', 'conflict', false]],
  );
  check('the run says it shared', [result.workspace, result.stop], ['share', 'idle']);
  check(
    'the conflicted task is not done in the plan state at the end of the run; the integrated ones are',
    ['F1-01', 'F1-02', 'F1-03'].map((id) => plan.byId(id).status),
    ['done', 'done', 'in-progress'],
  );
  check('… so the progress counts only the integrated tasks', result.progress.done, 2);
  check('the share worker is told not to close and what to leave as next step', [f.workers()[0].prompt.includes('Do not run `task.sh close`'), f.workers()[0].prompt.includes('task.sh close F1-0')], [true, true]);
  check('the integration rewrites the log hashes of each task of the wave, in its own file', ['F1-01', 'F1-02', 'F1-03'].map((id) => ip.includes(`integrated.sh commit /home/dev/projeto agent_plans/demo/phase-1-a/${id}-x.md <hash>`)), [true, true, true]);
  check('the integration closes each task to integrate', ['F1-01', 'F1-02', 'F1-03'].map((id) => ip.includes(`\`sh agent_plans/demo/task.sh close ${id}\``)), [true, true, true]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, SHARE, { refuseClose: ['F1-01'] });
  check('integrated but the close refused → in progress, held, waits for the owner with the close command', [plan.byId('F1-01').status, result.waitingOnOwner.length, result.waitingOnOwner[0].action.includes('sh agent_plans/demo/task.sh close F1-01')], ['in-progress', 1, true]);
  check('… its dependent is not launched', f.workers().map((c) => c.label.split(' ')[0]), ['F1-01']);
  check('… the entry is BLOCKED and the refusal recorded', [result.entries[0].result, result.entries[0].surprises.includes('open Done when items')], ['BLOCKED', true]);
  check('… and the worktree is kept', [result.worktrees[0].state, result.worktrees[0].removable], ['unclosed', false]);
}

{
  const { f } = await run(makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]), { 'F1-01': [report('F1-01', 'COMPLETED')] });
  check('the inherit worker still closes its own task', f.workers()[0].prompt.includes('Do not run `task.sh close`'), false);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, SHARE, { dirty: ['F1-01'] });
  const w = result.worktrees[0];
  check('a worktree with uncommitted changes is never marked for removal', [w.state, w.removable, w.uncommitted], ['uncommitted', false, true]);
  check('… and it is recorded in the entry', result.entries[0].surprises.includes('scratch.txt'), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, SHARE, { precond: () => ({ head: 'main', status: '', refusedCommands: [] }) });
  check('preconditions refused → inherit, no worktree, before the first wave', [result.workspace, f.by('worktrees').length, f.by('integrate').length], ['inherit', 0, 0]);
  check('… the worker works in the root', f.workers()[0].prompt.includes('worktree'), false);
  check('… and the reason goes to the notes', result.notes.some((n) => n.includes('the root is on main, not on plan/demo')), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'INTERRUPTED'), report('F1-01', 'COMPLETED')] }, SHARE);
  check('a relaunch reuses the worktree (created once)', f.by('worktrees').length, 1);
  check('… the relaunch works in the same worktree', f.workers().map((c) => c.prompt.includes('/home/dev/projeto-worktrees/demo/F1-01')), [true, true]);
  check('… and is integrated once it completes', result.worktrees.map((w) => w.state), ['integrated']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {}, SHARE, { worktree: () => ({ worktrees: [{ id: 'F1-01', created: false, output: 'fatal: already exists' }], refusedCommands: [] }) });
  check('a worktree not created → no worker, waits for the owner', [f.workers().length, result.waitingOnOwner.length, result.waitingOnOwner[0].action.includes('task.sh release F1-01')], [0, 1, true]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid' },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, SHARE, {
    integrate: (prompt, ids) => ({ tasks: ids.map((id) => ({ id, uncommitted: '', hashes: ['a'], picked: ['b x'], conflict: false, conflictFiles: [], error: '' })), rootStatus: 'UU notes.txt', refusedCommands: [] }),
  });
  check('a root left with unmerged paths → stop integrate-failed, after the read that stamps the entries', [result.stop, f.by('read').length, result.journal.every((j) => !j.startsWith('###  '))], ['integrate-failed', 2, true]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, SHARE, { integrate: () => null });
  check('no answer from the integration → stop integrate-failed, the task waits', [result.stop, result.worktrees[0].state, result.waitingOnOwner.length], ['integrate-failed', 'unknown', 1]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { branch: 'wf/demo/F1-01' })] }, SHARE);
  check('the share worker returns its branch in the report schema', f.workers()[0].schema.required.includes('branch'), true);
}

console.log('share mode: checks that only run in the root');
{
  const cfg = P.checkArgs(baseArgs(SHARE)).cfg;
  const wp = P.buildWorkerPrompt(cfg, { id: 'F1-01' }, { resume: false, spot: P.shareSpot(cfg, 'F1-01') });
  check(
    'the share worker hands a check it cannot prove in the worktree to the workflow, and never to the owner',
    [wp.includes('rootChecks'), wp.includes('is not an owner boundary'), wp.includes('Never return BLOCKED or WAITING-ON-OWNER to have someone integrate')],
    [true, true, true],
  );
  check('the inherit worker gets no root check text', P.buildWorkerPrompt(cfg, { id: 'F1-01' }, { resume: false }).includes('rootChecks'), false);
  const item = { ...P.shareSpot(cfg, 'F1-01'), file: 'phase-1-a/F1-01-x.md', rootChecks: ['sh tools/gates.sh', 'npm test'] };
  const rp = P.buildRootCheckPrompt(cfg, item);
  check('the root check prompt numbers the commands in order', [rp.includes('1. `sh tools/gates.sh`'), rp.includes('2. `npm test`')], [true, true]);
  check(
    '… and only then marks the Done when items left and closes the task',
    [rp.includes('`sh /home/dev/plugin/scripts/integrated.sh checked agent_plans/demo/phase-1-a/F1-01-x.md`'), rp.includes('`sh agent_plans/demo/task.sh close F1-01`'), rp.indexOf('integrated.sh checked') < rp.indexOf('task.sh close F1-01'), rp.includes('Only when every command exited 0')],
    [true, true, true, true],
  );
  const noClose = P.buildIntegratePrompt(cfg, [{ ...item, integrate: true, close: false }]);
  check('a task with root checks is not closed by the integration', noClose.includes('task.sh close F1-01'), false);
  const fp = P.buildRootFixPrompt(cfg, { id: 'F1-01', command: 'sh tools/gates.sh', output: 'FAILED typecheck', commits: ['abc1234'], round: 1, max: 1 });
  check('the root check fix prompt: task, command, output, commits, the root', ['F1-01', '`sh tools/gates.sh`', 'FAILED typecheck', 'abc1234', '/home/dev/projeto'].map((w) => fp.includes(w)), [true, true, true, true, true]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })], 'F1-02': [report('F1-02', 'COMPLETED')] }, SHARE);
  const idx = (w) => f.calls.findIndex((c) => c.label.startsWith(w));
  check('the share worker returns rootChecks in the report schema', f.workers()[0].schema.required.includes('rootChecks'), true);
  check('a completed task with a root check: the integration leaves its close', f.by('integrate')[0].prompt.includes('task.sh close F1-01'), false);
  check('… a cheap agent runs the check in the root after the integration', [f.by('root checks').length, idx('root checks') > idx('integrate'), f.by('root checks')[0].model === P.modelFor('junior'), f.by('root checks')[0].prompt.includes('1. `sh tools/gates.sh`')], [1, true, true, true]);
  check('… the check passed: the task is done, its dependent runs, nobody waits', [plan.byId('F1-01').status, f.workers().map((c) => c.label.split(' ')[0]), result.waitingOnOwner, result.stop], ['done', ['F1-01', 'F1-02'], [], 'idle']);
  check('… the entry stays COMPLETED and the worktree is removable', [result.entries[0].result, result.worktrees[0].state, result.worktrees[0].removable], ['COMPLETED', 'integrated', true]);
  check('… and the result records the root checks', result.rootChecks, [{ id: 'F1-01', commands: ['sh tools/gates.sh'], passed: true, rounds: 0 }]);
  check('a task without root checks is closed by the integration, with no check agent', [f.by('integrate')[1].prompt.includes('`sh agent_plans/demo/task.sh close F1-02`'), f.by('root checks').length], [true, 1]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })], 'F1-02': [report('F1-02', 'COMPLETED')] }, SHARE, {
    rootCheck: (p, n) => (n === 1 ? { passed: false, output: 'FAILED typecheck' } : undefined),
  });
  const fix = f.by('fix root checks')[0];
  check('a root check that fails → a senior fix worker in the root, with the command and its output', [!!fix, fix && fix.model === SENIOR_MODEL, fix && fix.prompt.includes('`sh tools/gates.sh`'), fix && fix.prompt.includes('FAILED typecheck')], [true, true, true, true]);
  check('… the checks run again, pass, the task closes and its dependent runs', [f.by('root checks').length, plan.byId('F1-01').status, f.workers().map((c) => c.label.split(' ')[0]), result.waitingOnOwner], [2, 'done', ['F1-01', 'F1-02'], []]);
  const e = result.entries[0];
  check('… the entry keeps COMPLETED, with the fix commit and what happened', [e.result, e.commits.some((c) => c.includes('1234567')), e.surprises.includes('root check `sh tools/gates.sh` failed after the integration, fixed in round 1')], ['COMPLETED', true, true]);
  check('… and the result says in which round', result.rootChecks[0], { id: 'F1-01', commands: ['sh tools/gates.sh'], passed: true, rounds: 1 });
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })] }, SHARE, {
    rootCheck: () => ({ passed: false, output: 'FAILED typecheck' }),
  });
  check('a root check that still fails after the fix round → in progress, its dependent held', [plan.byId('F1-01').status, f.workers().map((c) => c.label.split(' ')[0]), f.by('fix root checks').length], ['in-progress', ['F1-01'], 1]);
  const w = result.waitingOnOwner;
  check('… the owner gets the command that fails and the close, never a cherry-pick', [w.length, w[0].id, w[0].action.includes('`sh tools/gates.sh`'), w[0].action.includes('sh agent_plans/demo/task.sh close F1-01'), w[0].action.includes('cherry-pick')], [1, 'F1-01', true, true, false]);
  check('… the entry is BLOCKED with the failure, the commits stay integrated', [result.entries[0].result, result.entries[0].surprises.includes('FAILED typecheck'), result.worktrees[0].state, result.worktrees[0].integrated.length], ['BLOCKED', true, 'unverified', 1]);
  check('… and the result records it', [result.rootChecks[0].passed, result.rootChecks[0].rounds, result.stop], [false, 1, 'idle']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })] }, SHARE, { refuseClose: ['F1-01'] });
  check('root checks passed but the close refused → unclosed, the close command to the owner', [result.worktrees[0].state, result.waitingOnOwner[0].action.includes('sh agent_plans/demo/task.sh close F1-01'), plan.byId('F1-01').status], ['unclosed', true, 'in-progress']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })] }, SHARE, { conflict: ['F1-01'] });
  check('a conflict comes before the root checks: none runs', [f.by('root checks').length, result.worktrees[0].state], [0, 'conflict']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })] });
  check('inherit ignores rootChecks: the worker proved its items in the root', f.by('root checks').length, 0);
}

console.log('share mode: a conflict gets a rebase round');
{
  const cfg = P.checkArgs(baseArgs(SHARE)).cfg;
  const p = P.buildRebasePrompt(cfg, { id: 'F1-03', file: 'phase-1-a/F1-03-x.md', spot: P.shareSpot(cfg, 'F1-03'), conflictFiles: ['notes.txt', 'src/a.js'], error: 'could not apply', round: 1, max: 2 });
  check(
    'the rebase prompt: the worktree, the branch, the files, the rebase onto the plan branch and the abort',
    ['/home/dev/projeto-worktrees/demo/F1-03', 'wf/demo/F1-03', 'notes.txt, src/a.js', '`git -C /home/dev/projeto-worktrees/demo/F1-03 rebase plan/demo`', 'rebase --abort', 'round 1 of 2', 'agent_plans/demo/phase-1-a/F1-03-x.md'].map((w) => p.includes(w)),
    [true, true, true, true, true, true, true],
  );
  check('… the task log follows the hashes the rebase changes', p.includes('integrated.sh commit /home/dev/projeto agent_plans/demo/phase-1-a/F1-03-x.md <old hash> <new hash>'), true);
  check('… it never touches the root, the task status nor the remote', ['Never edit code in /home/dev/projeto', 'git push', 'task.sh'].map((w) => p.includes(w)), [true, true, true]);
  check('… and with no file named, the git error stands in', P.buildRebasePrompt(cfg, { id: 'F1-03', file: 'f.md', spot: P.shareSpot(cfg, 'F1-03'), conflictFiles: [], error: 'could not apply abc', round: 1, max: 1 }).includes('could not apply abc'), true);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, SHARE, { conflictOnce: ['F1-01'] });
  const rb = f.by('rebase');
  check('a conflict → one senior rebase worker in the worktree of the task', [rb.length, rb[0] && rb[0].label, rb[0] && rb[0].model === SENIOR_MODEL, rb[0] && rb[0].prompt.includes('/home/dev/projeto-worktrees/demo/F1-01')], [1, 'rebase F1-01 (wave 1, round 1)', true, true]);
  check('… then the integration runs again for that task, with its close', [f.integrations.slice(0, 2), f.by('integrate')[1].prompt.includes('`sh agent_plans/demo/task.sh close F1-01`')], [[{ id: 'F1-01', conflict: true }, { id: 'F1-01', conflict: false }], true]);
  check('… the task is done, its dependent runs, nobody waits', [plan.byId('F1-01').status, f.workers().map((c) => c.label.split(' ')[0]), result.waitingOnOwner, result.stop], ['done', ['F1-01', 'F1-02'], [], 'idle']);
  const e = result.entries[0];
  check('… the entry stays COMPLETED with the commits of the plan branch', [e.result, e.commits, result.worktrees[0].state, result.worktrees[0].removable], ['COMPLETED', ['bbbF1-01 Do F1-01'], 'integrated', true]);
  check('… and says what happened without the words the reader takes for a pending conflict', [e.surprises.includes('rebased onto plan/demo in round 1'), /conflict|conflit|cherry-pick/i.test(`${e.surprises} ${e.waiting}`)], [true, false]);
  check('… the result records the conflict as resolved', result.conflicts, [{ id: 'F1-01', files: ['notes.txt'], resolved: true, rounds: 1 }]);
  const { parseRunJournal } = await loadJournalReader();
  const read = parseRunJournal(['# Autopilot — agent_plans/demo — 2026-01-02', '', '## Tasks', ...result.journal, ''].join('\n'), 'run-2026-01-02.md');
  check('… and the journal reader sees no pending conflict in the run', read.conflicts, []);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { branch: 'wf/demo/F1-01' })] }, SHARE, {
    conflictOnce: ['F1-01'],
    rebase: () => ({ result: 'NOT-FIXED', done: 'aborted the rebase', commits: [], surprises: 'both sides rename the same flag', refusedCommands: [] }),
  });
  check('a rebase worker that gives up → no second integration, the task held', [f.by('integrate').length, plan.byId('F1-01').status, f.workers().map((c) => c.label.split(' ')[0])], [1, 'in-progress', ['F1-01']]);
  check('… the owner gets the conflict with the reason of the worker', result.waitingOnOwner, [{ id: 'F1-01', action: 'resolve conflict and integrate wf/demo/F1-01: both sides rename the same flag' }]);
  const e = result.entries[0];
  check('… the entry is BLOCKED and still reads as a conflict', [e.result, e.surprises, result.worktrees[0].state], ['BLOCKED', 'merge conflict in notes.txt (pending: wf/demo/F1-01); rebase round 1 did not resolve it: both sides rename the same flag', 'conflict']);
  check('… and the result records it', result.conflicts, [{ id: 'F1-01', files: ['notes.txt'], resolved: false, rounds: 1 }]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { ...SHARE, maxReviewRounds: 2 }, { conflict: ['F1-01'] });
  check('a conflict that comes back after each rebase → the round limit, then the owner', [f.by('rebase').length, f.by('integrate').length, result.worktrees[0].state, result.waitingOnOwner.length, result.conflicts[0].rounds], [2, 3, 'conflict', 1, 2]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, SHARE, { conflictOnce: ['F1-01'], rebase: () => null });
  check('a rebase worker with no answer → the owner, no second integration', [f.by('integrate').length, result.entries[0].surprises.includes('did not resolve it: no answer from the rebase worker'), result.waitingOnOwner.length], [1, true, 1]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { branch: 'wf/demo/F1-01' })] }, { ...SHARE, maxReviewRounds: 0 }, { conflictOnce: ['F1-01'] });
  check('no round allowed → no rebase worker, the conflict waits for the owner as before', [f.by('rebase').length, result.entries[0].surprises, result.waitingOnOwner[0].action], [0, 'merge conflict in notes.txt (pending: wf/demo/F1-01)', 'resolve conflict and integrate wf/demo/F1-01']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { rootChecks: ['sh tools/gates.sh'] })] }, SHARE, { conflictOnce: ['F1-01'] });
  check('a resolved conflict goes on to the root checks and the close', [f.by('root checks').length, plan.byId('F1-01').status, result.worktrees[0].state], [1, 'done', 'integrated']);
}

// ---------------------------------------------------------------------------------------------
// The reviewer (per phase or per task) and the smoke test of share mode.

const SENIOR = P.modelFor('senior');
const FINDING = { task: 'F1-01', text: 'b.txt is missing', destination: 'relaunch', subtask: '' };
const reject = (findings = [FINDING]) => ({ approved: false, summary: 'Done when not met', findings, refusedCommands: [] });
const approve = (findings = []) => ({ approved: true, summary: 'all good', findings, refusedCommands: [] });
const noteOf = (result, heading) => result.journal.find((j) => j.startsWith('#### ') && j.split('\n')[0].includes(heading));

console.log('reviewer: arguments, verdicts and prompts');
{
  const without = (extra) => {
    const a = baseArgs(extra);
    delete a.reviewMode;
    return P.checkArgs(a).cfg.reviewMode;
  };
  check('reviewMode defaults to phase (profile full, or none given)', [without({}), without({ profile: 'full' })], ['phase', 'phase']);
  check('… and to off in a lean plan', without({ profile: 'lean' }), 'off');
  check('an explicit reviewMode wins over the profile', P.checkArgs(baseArgs({ reviewMode: 'task', profile: 'lean' })).cfg.reviewMode, 'task');
  check('another reviewMode or profile → one problem each', [P.checkArgs(baseArgs({ reviewMode: 'all' })).problems.length, P.checkArgs(baseArgs({ profile: 'big' })).problems.length], [1, 1]);
  check(
    'review rounds: 1 by default, capped at 2, never below 0',
    [P.checkArgs(baseArgs()).cfg.maxReviewRounds, P.checkArgs(baseArgs({ maxReviewRounds: 5 })).cfg.maxReviewRounds, P.checkArgs(baseArgs({ maxReviewRounds: -3 })).cfg.maxReviewRounds],
    [1, 2, 0],
  );
  check('review rounds that are not a whole number → problem', P.checkArgs(baseArgs({ maxReviewRounds: '2' })).problems.length, 1);
  check(
    'smokeCommand: text kept, empty → none, another type → problem',
    [P.checkArgs(baseArgs({ smokeCommand: ' npm test ' })).cfg.smokeCommand, P.checkArgs(baseArgs({ smokeCommand: '' })).cfg.smokeCommand, P.checkArgs(baseArgs({ smokeCommand: ['npm', 'test'] })).problems.length],
    ['npm test', null, 1],
  );
}
check('commit hashes from journal lines: the first hex token of each', P.hashesOf(['plan-relay 1a2b3c4 — Add x', 'abcdef0 Do y', 'no hash here', 'repo 1a2b3c4 — again']), ['1a2b3c4', 'abcdef0']);
{
  const ids = ['F1-01', 'F1-02'];
  check('approved with no finding → approved', P.judgeReview(approve(), ids), { ok: true, approved: true, summary: 'all good', findings: [], relaunch: [], error: '' });
  const r = P.judgeReview(reject(), ids);
  check('a relaunch finding → not approved, the finding to relaunch', [r.ok, r.approved, r.relaunch.map((f) => f.task)], [true, false, ['F1-01']]);
  check('approved but with a relaunch finding → not approved', P.judgeReview(approve([FINDING]), ids).approved, false);
  const odd = P.judgeReview(approve([{ task: 'F1-01', text: 'x', destination: 'later', subtask: '' }]), ids);
  check('an unknown destination → journal', [odd.findings[0].destination, odd.approved], ['journal', true]);
  const outside = P.judgeReview(reject([{ ...FINDING, task: 'F9-09' }]), ids);
  check('a relaunch of a task not under review → journal, said in the text', [outside.findings[0].destination, outside.findings[0].text.includes('F9-09 is not under review'), outside.relaunch.length], ['journal', true, 0]);
  const noId = P.judgeReview(approve([{ task: 'F1-01', text: 'docs', destination: 'subtask', subtask: '' }]), ids);
  check('a subtask finding without the ID created → journal', [noId.findings[0].destination, noId.findings[0].text.includes('no subtask was created')], ['journal', true]);
  check('no answer → not ok, with the error', [P.judgeReview(null, ids).ok, P.judgeReview(null, ids).error], [false, 'the reviewer gave no answer']);
  const v = (o) => P.judgeReview(o, ids);
  check(
    'verdict text: approved, after fixes, rejected, error (en)',
    [P.verdictText('en', v(approve()), 0), P.verdictText('en', v(approve()), 1), P.verdictText('en', v(reject()), 2), P.verdictText('en', v(null), 0)],
    ['approved (all good)', 'approved after 1 fix round(s) (all good)', 'rejected after 2 round(s): Done when not met', 'reviewer error: the reviewer gave no answer'],
  );
  check('… and in pt-BR', P.verdictText('pt-BR', v(reject()), 1), 'rejeitado após 1 rodada(s): Done when not met');
}
{
  const cfg = P.checkArgs(baseArgs({ root: '/home/dev/projeto' })).cfg;
  const items = [
    { id: 'F1-01', file: 'phase-1-a/F1-01-x.md', done: 'did F1-01', commits: ['1a2b3c4'] },
    { id: 'F1-02', file: 'phase-1-a/F1-02-x.md', done: 'did F1-02', commits: [] },
  ];
  const p = P.buildReviewerPrompt(cfg, { kind: 'phase', dir: 'phase-1-a', title: 'Phase 1', items, round: 0, previous: null, roundsLeft: 1 });
  check(
    'the phase reviewer may relaunch, create a subtask or record',
    ['relaunch:', 'subtask:', 'journal:', 'Subtasks', '1 round(s) left'].map((w) => p.includes(w)),
    [true, true, true, true, true],
  );
  check(
    '… and may not cancel outside replacement, give up, reopen, touch Status:, push',
    ['except by replacement', 'task.sh giveup', 'task.sh reopen', '`Status:`', 'git push'].map((w) => p.includes(w)),
    [true, true, true, true, true],
  );
  check('… it is not the review task of the plan', p.includes('not its `review` task'), true);
  check('… it reads the diff itself: the commit list and a stat command, no diff body', [p.includes('`git -C /home/dev/projeto show --stat 1a2b3c4`'), p.includes('diff --git')], [true, false]);
  check('… each task with its file and what the worker said', [p.includes('agent_plans/demo/phase-1-a/F1-01-x.md'), p.includes('did F1-02')], [true, true]);
  const zero = P.buildReviewerPrompt(cfg, { kind: 'phase', dir: 'phase-1-a', title: 'Phase 1', items, round: 0, previous: null, roundsLeft: 0 });
  check('… with no round left, relaunch is not offered', zero.includes('0 round(s) left'), true);
  const again = P.buildReviewerPrompt(cfg, {
    kind: 'phase', dir: 'phase-1-a', title: 'Phase 1', items, round: 1, roundsLeft: 0,
    previous: { findings: [{ ...FINDING }], fixes: [{ id: 'F1-01', answer: { result: 'FIXED', done: 'added b.txt' } }] },
  });
  check('the follow-up review gets the previous findings and the fixes', [again.includes('b.txt is missing'), again.includes('added b.txt')], [true, true]);
  const share = P.checkArgs(baseArgs(SHARE)).cfg;
  const tp = P.buildReviewerPrompt(share, { kind: 'task', items: [items[0]], spot: P.shareSpot(share, 'F1-01'), round: 0, previous: null, roundsLeft: 1 });
  check(
    'the task reviewer in share reads the worker commits before the cherry-pick',
    [tp.includes('`git -C /home/dev/projeto log --reverse --format=%h%x20%s plan/demo..wf/demo/F1-01`'), tp.includes('`git -C /home/dev/projeto diff --stat plan/demo...wf/demo/F1-01`'), tp.includes('not integrated')],
    [true, true, true],
  );
  const fx = P.buildFixPrompt(cfg, { id: 'F1-01', file: 'phase-1-a/F1-01-x.md', findings: ['b.txt is missing'], round: 1, max: 2, spot: null });
  check(
    'the fix prompt: the finding, the round, the task stays done, the log entry, no push',
    ['b.txt is missing', 'round 1 of 2', 'already done', '## Log', 'git push', 'Co-Authored-By'].map((w) => fx.includes(w)),
    [true, true, true, true, true, true],
  );
  const fxs = P.buildFixPrompt(share, { id: 'F1-01', file: 'phase-1-a/F1-01-x.md', findings: ['x'], round: 1, max: 1, spot: P.shareSpot(share, 'F1-01-fix1') });
  check('… in share it works in the given worktree and returns its branch', [fxs.includes('/home/dev/projeto-worktrees/demo/F1-01-fix1'), fxs.includes('wf/demo/F1-01-fix1')], [true, true]);
  const sp = P.buildSmokePrompt({ ...share, smokeCommand: 'npm test' });
  check('the smoke prompt runs the command as written, nothing else', [sp.includes('`npm test`'), sp.includes('nothing else')], [true, true]);
  const sf = P.buildSmokeFixPrompt({ ...share, smokeCommand: 'npm test' }, { output: 'FAIL x.test', commits: ['abc1234'], round: 1, max: 1 });
  check('the smoke fix prompt: command, output, commits, the root', ['`npm test`', 'FAIL x.test', 'abc1234', '/home/dev/projeto'].map((w) => sf.includes(w)), [true, true, true, true]);
  check(
    'a journal note: #### time heading, then its lines',
    P.renderNote({ kind: 'note', time: '10:05', heading: 'Phase review (phase-1-a)', lines: ['Review: approved (ok)', 'Commits: —'] }, 'en'),
    '#### 10:05 Phase review (phase-1-a)\n- Review: approved (ok)\n- Commits: —',
  );
}
{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  plan.byId('F1-01').status = 'done';
  const s = plan.summary();
  check('a held task keeps its phase runnable (no phase review yet)', P.isPhaseRunnable(s, 'phase-1-a', { relaunch: new Map(), skipped: new Set(), held: new Map([['F1-01', 'phase-1-a']]) }), true);
  check('… a held task of another phase does not', P.isPhaseRunnable(s, 'phase-1-a', { relaunch: new Map(), skipped: new Set(), held: new Map([['F2-01', 'phase-2-b']]) }), false);
}

console.log('reviewer: the loop with fake agents');
{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, { reviewMode: 'phase' });
  const idx = (l) => f.calls.findIndex((c) => c.label.startsWith(l));
  check('phase: one reviewer, after the phase has nothing left to run', [f.by('review').length, idx('review') > idx('F1-02')], [1, true]);
  check('… on the senior model, as a plugin worker, with the review schema', [f.by('review')[0].model, f.by('review')[0].agentType, f.by('review')[0].schema.required.includes('findings')], [SENIOR, "{{PLUGIN_NAME}}:worker", true]);
  check('… the state is read again after the review', f.calls[f.calls.length - 1].label.startsWith('read'), true);
  const note = noteOf(result, 'Phase review (phase-1-a)');
  check('… its note goes to the journal, approved', [!!note, note && note.includes('- Review: approved (all good)')], [true, true]);
  check('… and to the result', result.reviews.map((r) => [r.scope, r.phase, r.approved, r.rounds, r.tasks]), [['phase', 'phase-1-a', true, 0, ['F1-01', 'F1-02']]]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { reviewMode: 'phase' }, { review: (p, o, n) => (n === 1 ? reject() : approve()) });
  check('phase rejected with a relaunch finding → one fix of the task, then the reviewer again', [f.by('fix').length, f.by('review').length], [1, 2]);
  const fix = f.by('fix')[0];
  check('… the fix carries the finding, on the senior model, as a plugin worker', [fix.label.includes('F1-01'), fix.prompt.includes('b.txt is missing'), fix.model, fix.agentType], [true, true, SENIOR, '{{PLUGIN_NAME}}:worker']);
  check('… the second review sees the previous finding and the fix', [f.by('review')[1].prompt.includes('b.txt is missing'), f.by('review')[1].prompt.includes('fixed it')], [true, true]);
  const note = noteOf(result, 'Phase review');
  check(
    '… the note shows the rejection, the relaunch and the final verdict',
    ['- Review: approved after 1 fix round(s) (all good)', 'F1-01 → relaunch: b.txt is missing', 'round 1 F1-01: FIXED — fixed it', '- Commits: repo 1234567 — Fix it'].map((w) => note.includes(w)),
    [true, true, true, true],
  );
  check('… nothing waits for the owner', result.waitingOnOwner, []);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { reviewMode: 'phase' }, { review: () => reject() });
  check('rounds limit (1 by default): one fix, two reviews, then the owner', [f.by('fix').length, f.by('review').length], [1, 2]);
  check('… the phase waits for the owner with the open findings', result.waitingOnOwner, [{ id: 'phase-1-a', action: 'resolve phase phase-1-a review findings: b.txt is missing' }]);
  check('… the note says rejected', noteOf(result, 'Phase review').includes('- Review: rejected after 1 round(s): Done when not met'), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { reviewMode: 'phase', maxReviewRounds: 0 }, { review: () => reject() });
  check('rounds 0: no fix, one review, the owner', [f.by('fix').length, f.by('review').length, result.waitingOnOwner.length], [0, 1, 1]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const review = (p, o, n) => {
    if (n > 1) return approve();
    plan.tasks.push({ id: 'F1-01.1', type: 'code', tier: 'mid', status: 'ready', blockedBy: [], phase: 'phase-1-a' });
    return approve([{ task: 'F1-01', text: 'needs a usage note', destination: 'subtask', subtask: 'F1-01.1' }]);
  };
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-01.1': [report('F1-01.1', 'COMPLETED')] }, { reviewMode: 'phase' }, { review });
  check('a subtask finding: no fix, the subtask the reviewer created runs next', [f.by('fix').length, f.workers().map((c) => c.label.split(' ')[0])], [0, ['F1-01', 'F1-01.1']]);
  check('… the phase is reviewed again once the subtask is done', f.by('review').length, 2);
  check('… the note names the subtask', noteOf(result, 'Phase review').includes('F1-01 → subtask F1-01.1: needs a usage note'), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { reviewMode: 'phase' }, {
    review: () => approve([{ task: 'F1-01', text: 'a long function', destination: 'journal', subtask: '' }]),
  });
  check('a journal finding: only recorded, approved, no fix, no owner', [f.by('fix').length, result.waitingOnOwner.length, noteOf(result, 'Phase review').includes('F1-01 → journal: a long function')], [0, 0, true]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { reviewMode: 'phase' }, { review: () => null });
  check('a reviewer with no answer → error in the note, the phase waits for the owner', [noteOf(result, 'Phase review').includes('reviewer error: the reviewer gave no answer'), result.waitingOnOwner.length], [true, 1]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid' },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, { ...SHARE, reviewMode: 'phase' }, { conflict: ['F1-01'] });
  check('a held (conflicted) task in the phase → no phase reviewer', f.by('review').length, 0);
  check('… and a note says why', result.notes.some((n) => n.includes('phase review of phase-1-a not run') && n.includes('F1-01')), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { ...SHARE, reviewMode: 'phase' }, { review: (p, o, n) => (n === 1 ? reject() : approve()) });
  const wts = f.by('worktrees');
  check('phase fix in share: a fix worktree from plan/<name>', [wts.length, wts[1] && wts[1].prompt.includes('worktree add /home/dev/projeto-worktrees/demo/F1-01-fix1 -b wf/demo/F1-01-fix1 plan/demo')], [2, true]);
  check('… the fix works there and returns its branch', [f.by('fix')[0].prompt.includes('/home/dev/projeto-worktrees/demo/F1-01-fix1'), f.by('fix')[0].schema.required.includes('branch')], [true, true]);
  check('… and its commits are integrated', [f.by('integrate').length, f.by('integrate')[1].prompt.includes('### F1-01-fix1')], [2, true]);
  check('… with the log hashes of the fix rewritten in the task file', f.by('integrate')[1].prompt.includes('integrated.sh commit /home/dev/projeto agent_plans/demo/phase-1-a/F1-01-x.md <hash>'), true);
  check('… the fix worktree is listed for the cleanup', result.worktrees.map((w) => w.id), ['F1-01', 'F1-01-fix1']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { ...SHARE, reviewMode: 'phase' }, { review: (p, o, n) => (n === 1 ? reject() : approve()), conflictOnce: ['F1-01-fix1'] });
  check('a phase fix whose integration conflicts gets the rebase round too', [f.by('rebase').map((c) => c.label), result.worktrees.map((w) => [w.id, w.state]), result.waitingOnOwner], [['rebase F1-01-fix1 (phase phase-1-a fix round 1, round 1)'], [['F1-01', 'integrated'], ['F1-01-fix1', 'integrated']], []]);
  check('… its rebase prompt names the task file, not the fix worktree', f.by('rebase')[0].prompt.includes('agent_plans/demo/phase-1-a/F1-01-x.md'), true);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { reviewMode: 'task' }, { review: (p, o, n) => (n === 1 ? reject() : approve()) });
  check('task: a reviewer per completed task, no phase reviewer', f.by('review').map((c) => c.label), ['review F1-01', 'review F1-01 (round 1)']);
  check('… rejected then fixed → approved, in a Review line of the entry', result.journal[0].includes('- Review: approved after 1 fix round(s) (all good)'), true);
  check('… the fix commits join the entry', result.entries[0].commits, ['repo abcF1-01 — Do F1-01', 'repo 1234567 — Fix it']);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, { reviewMode: 'task', maxReviewRounds: 0 }, { review: () => reject() });
  const e = result.entries[0];
  check('task rejected with no round left → BLOCKED, waits for the owner', [e.result, e.waiting], ['BLOCKED', 'resolve reviewer findings on F1-01: b.txt is missing']);
  check('… and its dependent is not launched', f.workers().map((c) => c.label.split(' ')[0]), ['F1-01']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { branch: 'wf/demo/F1-01' })] }, { ...SHARE, reviewMode: 'task' }, { review: (p, o, n) => (n === 1 ? reject() : approve()) });
  const idx = (l) => f.calls.findIndex((c) => c.label.startsWith(l));
  check('task in share: the reviewer runs before the cherry-pick, on the worker branch', [idx('review') < idx('integrate'), f.by('review')[0].prompt.includes('plan/demo..wf/demo/F1-01')], [true, true]);
  check('… the fix works in the same worktree', [f.by('fix')[0].prompt.includes('/home/dev/projeto-worktrees/demo/F1-01'), f.by('worktrees').length], [true, 1]);
  check('… then it is integrated', result.worktrees.map((w) => w.state), ['integrated']);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { branch: 'wf/demo/F1-01' })] }, { ...SHARE, reviewMode: 'task', maxReviewRounds: 0 }, { review: () => reject() });
  check('task rejected in share → not integrated, the worktree kept, BLOCKED', [f.by('integrate')[0].prompt.includes('plan/demo..wf/demo/F1-01'), result.worktrees[0].state, result.entries[0].result], [false, 'kept', 'BLOCKED']);
}

console.log('smoke test: the loop with fake agents');
{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { ...SHARE, smokeCommand: 'npm test' });
  const idx = (l) => f.calls.findIndex((c) => c.label.startsWith(l));
  check('share with smokeCommand: a cheap agent runs it after the integration', [f.by('smoke').length, idx('smoke') > idx('integrate'), f.by('smoke')[0].model], [1, true, P.modelFor('junior')]);
  check('… the command as written, a schema with passed', [f.by('smoke')[0].prompt.includes('`npm test`'), f.by('smoke')[0].schema.required.includes('passed')], [true, true]);
  check('… passed: no regression, the run goes on', [result.regressions, result.stop], [[], 'idle']);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, { ...SHARE, smokeCommand: 'npm test', maxReviewRounds: 0 }, {
    smoke: () => ({ passed: false, output: 'FAIL notes.test', refusedCommands: [] }),
  });
  check('smoke failed, no fix round → stop smoke-regression, the next wave never starts', [result.stop, f.workers().map((c) => c.label.split(' ')[0])], ['smoke-regression', ['F1-01']]);
  const note = noteOf(result, 'Smoke test regression');
  check(
    '… a regression note in the journal, stamped by the next read',
    [!!note, note && note.startsWith('#### 10:02 '), note && note.includes('- Commits: bbbF1-01'), note && note.includes('FAIL notes.test'), note && note.includes('- Waiting on owner: investigate regression after integrating bbbF1-01')],
    [true, true, true, true, true],
  );
  check('… the owner waits on it, and the result lists it', [result.waitingOnOwner.map((w) => w.id), result.regressions.map((r) => [r.fixed, r.commits])], [['F1-01'], [[false, ['bbbF1-01']]]]);
}

{
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'COMPLETED')] }, { ...SHARE, smokeCommand: 'npm test' }, {
    smoke: (p, n) => (n === 1 ? { passed: false, output: 'FAIL notes.test', refusedCommands: [] } : { passed: true, output: 'ok', refusedCommands: [] }),
  });
  const fix = f.by('fix')[0];
  check('smoke failed → a fix worker in the root before the next wave', [!!fix, fix && fix.prompt.includes('FAIL notes.test'), fix && fix.prompt.includes('`npm test`'), fix && fix.model], [true, true, true, SENIOR]);
  check('… the smoke runs again, passes, and the next wave starts', [f.by('smoke').length, f.workers().map((c) => c.label.split(' ')[0]), result.stop], [3, ['F1-01', 'F1-02'], 'idle']);
  check('… the note says it was fixed', [noteOf(result, 'Smoke test regression').includes('fixed in round 1'), result.regressions[0].fixed, result.waitingOnOwner], [true, true, []]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, SHARE);
  check('share without smokeCommand: no smoke agent, one line for the journal', [f.by('smoke').length, result.notes.filter((n) => n.includes('smoke test skipped')).length], [0, 1]);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')] }, { smokeCommand: 'npm test' });
  check('inherit with smokeCommand: no smoke (only after an integration)', f.by('smoke').length, 0);
}

{
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'senior' }]);
  const { f } = await run(plan, { 'F1-01': [report('F1-01', 'BLOCKED', { waitingOnOwner: 'grant access' })] }, { ...SHARE, smokeCommand: 'npm test' });
  check('nothing integrated in the wave → no smoke', f.by('smoke').length, 0);
}

// ---------------------------------------------------------------------------------------------
console.log('pause: a contract break, its fix and the requests outside Owns');

check('contract break → the fix and the affected', P.readContractBreak('F1-03.1 — affects: F1-04, F1-05'), { fix: 'F1-03.1', affects: ['F1-04', 'F1-05'] });
check('contract break "—" → none', P.readContractBreak('—'), null);
check('contract break without affected → the fix alone', P.readContractBreak('F1-03.1 — affects: —'), { fix: 'F1-03.1', affects: [] });
check('the fix is not among its own affected', P.readContractBreak('F1-03.1 — affects: F1-03.1, F1-04').affects, ['F1-04']);
check('the mother of a fix subtask', [P.motherOf('F1-03.1'), P.motherOf('F1-03.1.2'), P.motherOf('F1-03')], ['F1-03', 'F1-03.1', '']);
check(
  'the relaunch sentence after a contract fix, in English',
  P.resumeSentence('en', { kind: 'contract', fix: 'F1-03.1', hashes: ['abc1234'], files: ['src/a.ts', 'src/b.ts'] }),
  'The contract changed in commit abc1234 (fix F1-03.1): reread src/a.ts, src/b.ts before following the `Next step:`.',
);
check(
  '… and in Portuguese',
  P.resumeSentence('pt-BR', { kind: 'contract', fix: 'F1-03.1', hashes: ['abc1234'], files: ['src/a.ts'] }),
  'O contrato mudou no commit abc1234 (fix F1-03.1): releia src/a.ts antes de seguir o `Next step:`.',
);
check(
  'the relaunch sentence after a request outside Owns',
  P.resumeSentence('en', { kind: 'outside', fix: 'F1-02.1', hashes: ['abc1234'], files: ['src/shared.css'] }),
  'The change asked outside your `Owns:` landed in commit abc1234 (F1-02.1): reread src/shared.css before following the `Next step:`.',
);
{
  const cfg = P.checkArgs(baseArgs()).cfg;
  const wp = P.buildWorkerPrompt(cfg, { id: 'F1-04' }, { resume: true, pause: { kind: 'contract', fix: 'F1-03.1', hashes: ['abc1234'], files: ['src/a.ts'] } });
  check('a relaunch after a pause extends {{RESUME}} with the commit of the fix', wp.includes('continue from its last `Next step:`. The contract changed in commit abc1234 (fix F1-03.1)'), true);
  check('a plain relaunch has no pause sentence', P.buildWorkerPrompt(cfg, { id: 'F1-04' }, { resume: true }).includes('contract changed'), false);
  const pp = P.buildPausePrompt(cfg, { reporter: 'F1-04', fix: 'F1-03.1', mother: 'F1-03', affects: ['F1-05'] });
  check(
    'the pause agent: the edges of the mother, the Blocked by, the review subtask and the line of .pause',
    [pp.includes('`grep -l "^Blocked by:.*F1-03" agent_plans/demo/phase-*/*.md`'), pp.includes('add F1-03.1 to its `Blocked by:` line'), pp.includes('`Type: review`'), pp.includes('`F1-03.1 <the paused IDs, joined by commas, no spaces> -` goes into agent_plans/demo/.pause'), pp.includes('`sh agent_plans/demo/map.sh`')],
    [true, true, true, true, true],
  );
  check(
    'the review subtask of a done task: blocked by the fix and by the task, with the Owns of the task',
    [pp.includes('`Blocked by: F1-03.1, <ID>`'), pp.includes('the `Owns:` line of <ID> copied as it is'), pp.includes('when the plan needs an edge')],
    [true, true, false],
  );
  check(
    'an overlap map.sh refuses: a done task joins the Blocked by, another one narrows the Owns',
    [pp.includes('if that task is `done`, add it to the `Blocked by:` of the subtask; otherwise remove from the `Owns:` of the subtask the globs that overlap that task')],
    [true],
  );
  const rp = P.buildReverifyPrompt(cfg, { id: 'F1-05', fix: 'F1-03.1' });
  check(
    'the reverify agent of a paused task that completed: its file, the same subtask, map.sh',
    [rp.includes('`grep -l "^Status:" agent_plans/demo/phase-*/F1-05-*.md`'), rp.includes('`Blocked by: F1-03.1, F1-05`'), rp.includes('the `Owns:` line of F1-05 copied as it is'), rp.includes('«reverify F1-05 against the fix F1-03.1»'), rp.includes('`sh agent_plans/demo/map.sh`'), rp.includes('if that task is `done`, add it to the `Blocked by:`')],
    [true, true, true, true, true, true],
  );
  check('a fix that is not a subtask: no edge search',P.buildPausePrompt(cfg, { reporter: 'F1-04', fix: 'F9', mother: '', affects: [] }).includes('grep -l "^Blocked by:'), false);
  const share = P.checkArgs(baseArgs(SHARE)).cfg;
  const up = P.buildUnpausePrompt(share, { fix: 'F1-03.1', fixFile: 'phase-1-a/F1-03.1-x.md', hashes: [], marker: true, spots: [P.shareSpot(share, 'F1-05')] });
  check(
    'the unpause agent: the status of the fix, its commits from the log, the rebase of the worktree, then the line of .pause',
    [up.includes('`grep -m 1 "^Status:" agent_plans/demo/phase-1-a/F1-03.1-x.md`'), up.includes('`Commits:` lines'), up.includes('`git -C <path> rebase --autostash plan/demo`'), up.includes('   - F1-05: /home/dev/projeto-worktrees/demo/F1-05'), up.includes('`rm agent_plans/demo/.pause`'), up.indexOf('rebase --autostash') < up.indexOf('.pause and drop')],
    [true, true, true, true, true, true],
  );
  const up2 = P.buildUnpausePrompt(cfg, { fix: 'F1-02.1', fixFile: 'phase-1-a/F1-02.1-x.md', hashes: ['abc1234'], marker: false, spots: [] });
  check('without a marker nor worktrees: no .pause, no rebase, the hashes given', [up2.includes('.pause'), up2.includes('rebase --autostash'), up2.includes('hashes: abc1234.')], [false, false, true]);
  const op = P.buildOutsidePrompt(cfg, { id: 'F1-01', file: 'phase-1-a/F1-01-x.md', asks: ['src/shared.css — add the .card class'], stopped: true });
  check(
    'the outside agent: the request, the Owns and the assembly task, and the Blocked by of the worker that waits',
    [op.includes('- src/shared.css — add the .card class'), op.includes('`grep -H "^Owns:" agent_plans/demo/phase-*/*.md`'), op.includes('`Role: assembly`'), op.includes('to the `Blocked by:` line of agent_plans/demo/phase-1-a/F1-01-x.md')],
    [true, true, true, true],
  );
  check('a worker that completed: its Blocked by does not change', P.buildOutsidePrompt(cfg, { id: 'F1-01', file: 'x.md', asks: ['a — b'], stopped: false }).includes('does not change'), true);
  check(
    'the outside agent: the subtask is blocked by the owner only when it is in progress and does not wait on the worker; otherwise the owner waits on the subtask',
    [op.includes('the owner is `in-progress` and does not wait on F1-01'), op.includes('add the subtask to the `Blocked by:` line of the owner instead'), op.includes('Never put the owner, F1-01, nor a task that waits on F1-01 in the `Blocked by:` of the subtask'), op.includes('`Blocked by:` the owner when it is not done')],
    [true, true, true, false],
  );
  check('the outside agent: map.sh refusing a cycle is fixed, never left behind', op.includes('never leave a cycle behind'), true);
}

{
  // unstick: the cycles among open tasks, and the edge to cut in each.
  const row = (id, group, blocked_by = []) => ({ id, group, blocked_by, file: `phase-1-a/${id}-x.md` });
  const s = {
    tasks: [
      row('F1-07', 'in-progress', ['F1-07.2.1', 'F1-06']),
      row('F1-07.2', 'blocked', ['F1-07']),
      row('F1-07.2.1', 'blocked', ['F1-07.2']),
      row('F1-06', 'done'),
      row('F1-08', 'blocked', ['F1-07']),
      row('F1-09', 'cancelled', ['F1-09']),
    ],
  };
  const cycles = P.findCycles(s);
  check('findCycles: the cycle of the open tasks, in the order of the walk; done and cancelled left out', cycles, [['F1-07', 'F1-07.2.1', 'F1-07.2']]);
  check('cycleCut: a subtask that waits on the task it belongs to', P.cycleCut(cycles[0], s), { task: 'F1-07.2', blocker: 'F1-07' });
  check('findCycles: none in a plan without a cycle', P.findCycles({ tasks: [row('F1-01', 'available'), row('F1-02', 'blocked', ['F1-01'])] }), []);
  const two = { tasks: [row('F1-01', 'in-progress', ['F1-02']), row('F1-02', 'blocked', ['F1-01'])] };
  check('cycleCut: no subtask, a task not started that waits on one in progress', P.cycleCut(P.findCycles(two)[0], two), { task: 'F1-02', blocker: 'F1-01' });
  const both = { tasks: [row('F1-01', 'blocked', ['F1-02']), row('F1-02', 'blocked', ['F1-01'])] };
  check('cycleCut: neither, the owner decides', P.cycleCut(P.findCycles(both)[0], both), null);
  const up = P.buildUnstickPrompt({ plan: 'demo', folder: 'agent_plans/demo', plugin: '/p' }, [{ task: 'F1-07.2', blocker: 'F1-07', file: 'phase-1-a/F1-07.2-x.md' }]);
  check('the unstick agent: the edge to cut, then map.sh', [up.includes('- agent_plans/demo/phase-1-a/F1-07.2-x.md: remove `F1-07` from its `Blocked by:` line'), up.includes('`sh agent_plans/demo/map.sh`')], [true, true]);
}

{
  // A run that would stop idle on a cycle: the assembly waits on its subtask, which waits on it.
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid', blockedBy: ['F1-01.1'] },
    { id: 'F1-01.1', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  plan.showBlocked = true;
  const { f, result } = await run(plan, { 'F1-01.1': [report('F1-01.1', 'COMPLETED')], 'F1-01': [report('F1-01', 'COMPLETED')] });
  check('a blocker cycle: the run cuts the subtask edge and goes on', [f.by('unstick').length, f.workers().map((c) => c.label.split(' ')[0]), result.stop], [1, ['F1-01.1', 'F1-01'], 'idle']);
  check('… the journal notes say which edge', result.notes.includes('blocker cycle broken: F1-01.1 no longer waits on F1-01'), true);
  check('… and nothing waits on the owner', result.waitingOnOwner, []);
}

{
  // A cycle with no edge the run may cut goes to the owner, once.
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid', blockedBy: ['F1-02'] },
    { id: 'F1-02', type: 'code', tier: 'mid', blockedBy: ['F1-01'] },
  ]);
  plan.showBlocked = true;
  const { f, result } = await run(plan, {});
  check('a cycle with no edge to cut: no unstick agent, the owner gets it, the run stops idle', [f.by('unstick').length, result.waitingOnOwner.length, result.stop], [0, 1, 'idle']);
}

// The plan of a contract break: F1-03 is the contract, F1-04 and F1-05 build on it, F1-06 is done.
function breakPlan() {
  return makePlan('en', [
    { id: 'F1-03', type: 'code', status: 'done' },
    { id: 'F1-04', type: 'code', tier: 'mid', blockedBy: ['F1-03'] },
    { id: 'F1-05', type: 'code', tier: 'mid', blockedBy: ['F1-03'] },
    { id: 'F1-06', type: 'code', status: 'done', blockedBy: ['F1-03'] },
  ]);
}
// What the pause agent does to the plan: the fix (here, as the worker created it), the Blocked by
// of the two in progress and the review subtask of the done one.
function pauseAgent(plan, withReverify = true) {
  return () => {
    plan.tasks.push({ id: 'F1-03.1', type: 'code', tier: 'mid', status: 'ready', blockedBy: ['F1-03'], phase: 'phase-1-a' });
    plan.byId('F1-04').blockedBy.push('F1-03.1');
    plan.byId('F1-05').blockedBy.push('F1-03.1');
    const affected = [
      { id: 'F1-04', status: 'in-progress', action: 'paused', subtask: '' },
      { id: 'F1-05', status: 'in-progress', action: 'paused', subtask: '' },
    ];
    if (withReverify) {
      plan.tasks.push({ id: 'F1-06.1', type: 'review', tier: 'junior', status: 'ready', blockedBy: ['F1-03.1'], phase: 'phase-1-a' });
      affected.push({ id: 'F1-06', status: 'done', action: 'reverify', subtask: 'F1-06.1' });
    }
    return { fixFile: 'phase-1-a/F1-03.1-x.md', affected, pauseLine: 'F1-03.1 F1-04,F1-05 -', refusedCommands: [] };
  };
}
const BREAK = { contractBreak: 'F1-03.1 — affects: F1-05, F1-06, F1-04', nextStep: 'wait for F1-03.1, then redo step 2' };
const CONTRACT_SENTENCE = 'The contract changed in commit fff1234 (fix F1-03.1): reread src/contract.ts before following the `Next step:`.';

{
  const plan = breakPlan();
  const { f, result } = await run(plan, {
    'F1-04': [report('F1-04', 'INTERRUPTED', BREAK), report('F1-04', 'COMPLETED')],
    'F1-05': [
      async () => { await sleep(20); return report('F1-05', 'INTERRUPTED', { nextStep: 'resume at step 3' }); },
      report('F1-05', 'INTERRUPTED', { surprises: 'context limit' }),
      report('F1-05', 'COMPLETED'),
    ],
    'F1-03.1': [report('F1-03.1', 'COMPLETED')],
    'F1-06.1': [report('F1-06.1', 'COMPLETED')],
  }, {}, { pause: pauseAgent(plan) });
  const w = f.workers();
  const pa = f.by('pause');
  check('break: one pause agent, at once, on the worker agent and the mid model', [pa.length, pa[0].agentType, pa[0].model, pa[0].label], [1, '{{PLUGIN_NAME}}:worker', '{{AGENT_TIER_MID}}', 'pause F1-03.1 (F1-04)']);
  check('… it gets the break and the mother of the fix', [pa[0].prompt.includes('`CONTRACT-BREAK: F1-03.1 — affects: F1-05, F1-06, F1-04`'), pa[0].prompt.includes('Blocked by:.*F1-03"')], [true, true]);
  check(
    'the paused tasks wait for the fix, which runs alone; then they resume, and the reverify subtask runs',
    w.map((c) => c.label),
    ['F1-04 worker', 'F1-05 worker', 'F1-03.1 worker', 'F1-04 worker (relaunch)', 'F1-05 worker (relaunch)', 'F1-05 worker (relaunch)', 'F1-06.1 worker'],
  );
  check(
    'the relaunch after the pause keeps the tier model; a failure after it still escalates once to senior',
    w.map((c) => c.model),
    ['{{AGENT_TIER_MID}}', '{{AGENT_TIER_MID}}', '{{AGENT_TIER_MID}}', '{{AGENT_TIER_MID}}', '{{AGENT_TIER_MID}}', '{{AGENT_TIER_SENIOR}}', '{{AGENT_TIER_JUNIOR}}'],
  );
  check('the relaunch after the pause says the commit and the files of the fix', [w[3].prompt.includes('This is a resume'), w[3].prompt.includes(CONTRACT_SENTENCE), w[4].prompt.includes(CONTRACT_SENTENCE)], [true, true, true]);
  check('… the escalation relaunch does not repeat it', w[5].prompt.includes(CONTRACT_SENTENCE), false);
  const un = f.by('unpause');
  check('the pause agent writes Tier: and Size: on the reverify subtask', ['`Tier:` by «Tiers»', '`Size:` by «Sizes»', '/template/en/README.md'].map((w) => pa[0].prompt.includes(w)), [true, true, true]);
  check('one unpause agent, after the fix closed, that removes the line of .pause', [un.length, un[0].label, un[0].prompt.includes('`rm agent_plans/demo/.pause`'), un[0].model], [1, 'unpause F1-03.1 (wave 3)', true, '{{AGENT_TIER_JUNIOR}}']);
  const first = result.entries.slice(0, 2);
  check('the paused entries wait for nobody and say why', first.map((e) => [e.waiting, e.surprises.includes('paused until F1-03.1 closes')]), [['—', true], ['—', true]]);
  check('the pause in the result', result.pauses, [{ fix: 'F1-03.1', kind: 'contract', reporter: 'F1-04', ids: ['F1-04', 'F1-05'], reverify: ['F1-06.1'], state: 'resumed' }]);
  check('… and a note for the journal', result.notes.some((n) => n.startsWith('pause: contract break, fix F1-03.1 (reported by F1-04); paused: F1-04, F1-05; to reverify: F1-06.1')), true);
  check('the run ends idle with nothing for the owner', [result.stop, result.waitingOnOwner], ['idle', []]);
  check('the pause escalation line is empty, the failure one names the tier', result.entries.filter((e) => e.id === 'F1-05').map((e) => e.escalation), ['—', '—', 'escalated from mid: INTERRUPTED: context limit']);
}

{
  // The reporter stops on its own break: it waits for its fix like a paused task. No relaunch as a
  // failure, no escalation; it comes back on its tier model, with the commit of the fix.
  const plan = makePlan('en', [{ id: 'F1-05', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {
    'F1-05': [
      () => {
        plan.tasks.push({ id: 'F1-05.1', type: 'code', tier: 'mid', status: 'ready', blockedBy: [], phase: 'phase-1-a' });
        return report('F1-05', 'INTERRUPTED', { contractBreak: 'F1-05.1 — affects: F1-05', nextStep: 'resume after F1-05.1' });
      },
      report('F1-05', 'COMPLETED'),
    ],
    'F1-05.1': [report('F1-05.1', 'COMPLETED')],
  }, {}, {
    pause: (prompt) => {
      if (prompt.includes('The worker of F1-05 stopped to wait for the fix')) plan.byId('F1-05').blockedBy.push('F1-05.1');
      return { fixFile: 'phase-1-a/F1-05.1-x.md', affected: [], pauseLine: '', refusedCommands: [] };
    },
  });
  const w = f.workers();
  check('a reporter that stops waits for its fix: no relaunch before it, no escalation', w.map((c) => `${c.label} ${c.model}`), ['F1-05 worker {{AGENT_TIER_MID}}', 'F1-05.1 worker {{AGENT_TIER_MID}}', 'F1-05 worker (relaunch) {{AGENT_TIER_MID}}']);
  check('… it resumes with the commit of the fix', w[2].prompt.includes('The contract changed in commit fff1234 (fix F1-05.1)'), true);
  check('… the pause agent puts the fix in the Blocked by of the reporter, with no line in .pause', [f.by('pause')[0].prompt.includes('add F1-05.1 to the `Blocked by:` line of its file'), plan.byId('F1-05').blockedBy], [true, ['F1-05.1']]);
  check('… the unpause has no line of .pause to remove', f.by('unpause')[0].prompt.includes('.pause'), false);
  check('… its entry waits for nobody, says why and does not escalate', [result.entries[0].waiting, result.entries[0].surprises.includes('paused until F1-05.1 closes'), result.entries.map((e) => e.escalation)], ['—', true, ['—', '—', '—']]);
  check('… the pause names it', result.pauses, [{ fix: 'F1-05.1', kind: 'contract', reporter: 'F1-05', ids: ['F1-05'], reverify: [], state: 'resumed' }]);
  check('… and the run ends idle with nothing for the owner', [result.stop, result.waitingOnOwner, plan.byId('F1-05').status], ['idle', [], 'done']);
}

{
  // A paused task whose worker completes on the old contract gets its reverify subtask, as a done
  // task reached by the pause does.
  const plan = breakPlan();
  const { f, result } = await run(plan, {
    'F1-04': [report('F1-04', 'INTERRUPTED', BREAK), report('F1-04', 'COMPLETED')],
    'F1-05': [async () => { await sleep(20); return report('F1-05', 'COMPLETED'); }],
    'F1-03.1': [report('F1-03.1', 'COMPLETED')],
    'F1-05.1': [report('F1-05.1', 'COMPLETED')],
  }, {}, {
    pause: pauseAgent(plan, false),
    reverify: (prompt) => {
      plan.tasks.push({ id: 'F1-05.1', type: 'review', tier: 'mid', status: 'ready', blockedBy: ['F1-03.1', 'F1-05'], phase: 'phase-1-a' });
      return { subtask: 'F1-05.1', refusedCommands: [] };
    },
  });
  const rv = f.by('reverify');
  check('a paused task that completes: one reverify agent, on the worker agent and the mid model', rv.map((c) => [c.label, c.agentType, c.model]), [['reverify F1-05 (F1-03.1)', '{{PLUGIN_NAME}}:worker', '{{AGENT_TIER_MID}}']]);
  check('… at once, before the fix; its subtask runs after the fix, and the completed task is not relaunched', f.workers().map((c) => c.label), ['F1-04 worker', 'F1-05 worker', 'reverify F1-05 (F1-03.1)', 'F1-03.1 worker', 'F1-04 worker (relaunch)', 'F1-05.1 worker']);
  check('… the entry names the subtask', result.entries.find((e) => e.id === 'F1-05').surprises.includes('completed while paused by F1-03.1: reverify F1-05.1'), true);
  check('… and the pause lists it', result.pauses.map((p) => p.reverify), [['F1-05.1']]);
  check('… nothing for the owner', [result.stop, result.waitingOnOwner], ['idle', []]);
}

{
  // A paused task that completes and gets no subtask: the owner creates it.
  const plan = breakPlan();
  const { result } = await run(plan, {
    'F1-04': [report('F1-04', 'INTERRUPTED', BREAK), report('F1-04', 'COMPLETED')],
    'F1-05': [async () => { await sleep(20); return report('F1-05', 'COMPLETED'); }],
    'F1-03.1': [report('F1-03.1', 'COMPLETED')],
  }, {}, { pause: pauseAgent(plan, false) });
  check('no reverify subtask → not checked, and the owner gets it', [result.entries.find((e) => e.id === 'F1-05').surprises.includes('completed while paused by F1-03.1: not checked against the fix'), result.waitingOnOwner.map((x) => x.id)], [true, ['F1-05']]);
}

{
  // A reporter that completes is not paused by its fix.
  const plan = makePlan('en', [{ id: 'F1-05', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, {
    'F1-05': [() => {
      plan.tasks.push({ id: 'F1-05.1', type: 'code', tier: 'mid', status: 'ready', blockedBy: [], phase: 'phase-1-a' });
      return report('F1-05', 'COMPLETED', { contractBreak: 'F1-05.1 — affects: F1-06' });
    }],
    'F1-05.1': [report('F1-05.1', 'COMPLETED')],
  });
  check('a reporter that completes: no pause of its own, not told to wait', [f.by('pause')[0].prompt.includes('stopped to wait for the fix'), result.pauses.map((p) => p.ids), f.by('unpause').length], [false, [[]], 0]);
}

{
  // share: the fix is integrated (and closed) before the pause ends; the worktree of F1-05 does
  // not rebase onto it, and the senior rebase worker joins the two sides.
  const plan = breakPlan();
  const { f, result } = await run(plan, {
    'F1-04': [report('F1-04', 'INTERRUPTED', BREAK), report('F1-04', 'COMPLETED')],
    'F1-05': [async () => { await sleep(20); return report('F1-05', 'INTERRUPTED'); }, report('F1-05', 'COMPLETED')],
    'F1-03.1': [report('F1-03.1', 'COMPLETED')],
  }, SHARE, { pause: pauseAgent(plan, false), pauseConflict: ['F1-05'] });
  const un = f.by('unpause');
  check('share: the unpause agent rebases both worktrees onto the plan branch', [un[0].prompt.includes('rebase --autostash plan/demo'), un[0].prompt.includes('   - F1-04: /home/dev/projeto-worktrees/demo/F1-04'), un[0].prompt.includes('   - F1-05: /home/dev/projeto-worktrees/demo/F1-05')], [true, true, true]);
  check('… the fix was integrated before', f.integrations.filter((x) => x.id === 'F1-03.1').length > 0 && f.calls.findIndex((c) => c.label.startsWith('unpause')) > f.calls.findIndex((c) => c.label.startsWith('integrate') && c.prompt.includes('### F1-03.1')), true);
  const rb = f.by('rebase');
  check('a rebase conflict goes to the senior rebase worker, for that task only', rb.map((c) => [c.label, c.model, c.agentType]), [['rebase F1-05 (resume F1-03.1, wave 3)', SENIOR_MODEL, '{{PLUGIN_NAME}}:worker']]);
  check('… which knows it is a pause and keeps what the worker left uncommitted', [rb[0].prompt.includes('was paused until F1-03.1'), rb[0].prompt.includes('rebase --autostash plan/demo'), rb[0].prompt.includes('src/contract.ts')], [true, true, true]);
  check('then both resume from their Next step', f.workers().map((c) => c.label), ['F1-04 worker', 'F1-05 worker', 'F1-03.1 worker', 'F1-04 worker (relaunch)', 'F1-05 worker (relaunch)']);
  check('… and the run ends with both integrated', [result.stop, result.waitingOnOwner, plan.byId('F1-04').status, plan.byId('F1-05').status], ['idle', [], 'done', 'done']);
}

{
  // share, the rebase worker gives up: the task stays paused in progress and waits for the owner.
  const plan = breakPlan();
  const { f, result } = await run(plan, {
    'F1-04': [report('F1-04', 'INTERRUPTED', BREAK), report('F1-04', 'COMPLETED')],
    'F1-05': [async () => { await sleep(20); return report('F1-05', 'INTERRUPTED'); }],
    'F1-03.1': [report('F1-03.1', 'COMPLETED')],
  }, SHARE, { pause: pauseAgent(plan, false), pauseConflict: ['F1-05'], rebase: () => ({ result: 'NOT-FIXED', done: '', commits: [], surprises: 'both sides rename the type', refusedCommands: [] }) });
  check('rebase given up → F1-05 not relaunched', f.workers().filter((c) => c.label.startsWith('F1-05')).length, 1);
  check('… and the owner gets the rebase to do', result.waitingOnOwner.map((x) => x.id), ['F1-05']);
}

{
  // The fix stops for the owner: the paused tasks are still waiting at the stop.
  const plan = breakPlan();
  const { f, result } = await run(plan, {
    'F1-04': [report('F1-04', 'INTERRUPTED', BREAK)],
    'F1-05': [async () => { await sleep(20); return report('F1-05', 'INTERRUPTED'); }],
    'F1-03.1': [report('F1-03.1', 'WAITING-ON-OWNER', { waitingOnOwner: 'choose the field name' })],
  }, {}, { pause: pauseAgent(plan, false) });
  check('a fix that does not close: no unpause, the paused not relaunched', [f.by('unpause').length, f.workers().length], [0, 3]);
  check(
    'the owner gets the fix and the resume of the paused',
    result.waitingOnOwner.map((x) => x.action),
    ['choose the field name', 'when F1-03.1 is done, remove its line from agent_plans/demo/.pause and relaunch F1-04, F1-05 from their Next step'],
  );
}

{
  // OUTSIDE-OWNS: F1-01 needs a change in a file F1-02 owns, and stops; the agent gives F1-02 a
  // subtask and puts it in the Blocked by of F1-01, which resumes after it.
  const plan = makePlan('en', [
    { id: 'F1-01', type: 'code', tier: 'mid' },
    { id: 'F1-02', type: 'code', status: 'done' },
  ]);
  const ask = 'src/shared.css — add the .card class';
  const { f, result } = await run(plan, {
    'F1-01': [report('F1-01', 'BLOCKED', { outsideOwns: [ask], nextStep: 'wait for the .card class' }), report('F1-01', 'COMPLETED')],
    'F1-02.1': [report('F1-02.1', 'COMPLETED')],
  }, {}, {
    outside: () => {
      plan.tasks.push({ id: 'F1-02.1', type: 'code', tier: 'junior', status: 'ready', blockedBy: [], phase: 'phase-1-a' });
      plan.byId('F1-01').blockedBy.push('F1-02.1');
      return { requests: [{ request: ask, owner: 'F1-02', subtask: 'F1-02.1', file: 'phase-1-a/F1-02.1-x.md', why: '' }], refusedCommands: [] };
    },
  });
  const oa = f.by('outside');
  check('outside owns: one agent, on the worker agent, with the request and the Blocked by step', [oa.length, oa[0].agentType, oa[0].prompt.includes(`- ${ask}`), oa[0].prompt.includes('waits for these changes')], [1, '{{PLUGIN_NAME}}:worker', true, true]);
  const w = f.workers();
  check('the BLOCKED worker is not relaunched on senior: it waits for the subtask, then resumes', w.map((c) => `${c.label} ${c.model}`), ['F1-01 worker {{AGENT_TIER_MID}}', 'F1-02.1 worker {{AGENT_TIER_JUNIOR}}', 'F1-01 worker (relaunch) {{AGENT_TIER_MID}}']);
  check('… with the commit of the change', w[2].prompt.includes('The change asked outside your `Owns:` landed in commit fff1234 (F1-02.1): reread src/contract.ts'), true);
  check('… the unpause has no line of .pause to remove', f.by('unpause')[0].prompt.includes('.pause'), false);
  check('the request in the result', result.outsideOwns, [{ id: 'F1-01', request: ask, owner: 'F1-02', subtask: 'F1-02.1', why: '' }]);
  check('nothing waits for the owner', [result.stop, result.waitingOnOwner], ['idle', []]);
}

{
  // A completed worker with a request: the subtask only, no pause.
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED', { outsideOwns: ['README.md — link the new page'] })] }, {}, {
    outside: () => ({ requests: [{ request: 'README.md — link the new page', owner: '', subtask: '', file: '', why: 'no task owns README.md and the plan has no assembly task' }], refusedCommands: [] }),
  });
  check('a request nobody owns → the owner gets it, no pause', [f.by('outside')[0].prompt.includes('does not change'), result.pauses, result.waitingOnOwner.map((x) => x.id)], [true, [], ['F1-01']]);
}

{
  // Regression: without CONTRACT-BREAK nor OUTSIDE-OWNS, nothing of the pause runs.
  const plan = makePlan('en', [{ id: 'F1-01', type: 'code', tier: 'mid' }, { id: 'F1-02', type: 'code', tier: 'mid' }]);
  const { f, result } = await run(plan, { 'F1-01': [report('F1-01', 'COMPLETED')], 'F1-02': [report('F1-02', 'INTERRUPTED'), report('F1-02', 'COMPLETED')] });
  check('no contract break → no pause, unpause or outside agent', [f.by('pause').length, f.by('unpause').length, f.by('outside').length, result.pauses, result.outsideOwns], [0, 0, 0, [], []]);
  check('… and the failure relaunch still goes to senior', f.workers().map((c) => c.model), ['{{AGENT_TIER_MID}}', '{{AGENT_TIER_MID}}', '{{AGENT_TIER_SENIOR}}']);
}

if (failures > 0) {
  console.log(`agents/claude-code/workflows/tests/autopilot.mjs: ${failures} failure(s)`);
  process.exit(1);
}
console.log('agents/claude-code/workflows/tests/autopilot.mjs: all good');
