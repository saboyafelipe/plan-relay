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
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, '..', 'autopilot.js');
const source = readFileSync(scriptPath, 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const MARKER = '// ---- the loop: everything above is pure ----';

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
  'renderEntry',
  'verifyEntries',
  'languageOf',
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
      if (!group) continue;
      const row = { id: t.id, title: t.id, status: t.status, type: t.type, group, repos: [], file: `${t.phase}/${t.id}-x.md`, unblocks: 0 };
      if (t.tier !== undefined) row.tier = t.tier;
      rows.push(row);
    }
    const order = { 'in-progress': 0, available: 1, owner: 2 };
    rows.sort((x, y) => order[x.group] - order[y.group]);
    const total = plan.tasks.length;
    const doneCount = plan.tasks.filter((t) => t.status === 'done').length;
    return {
      contract: 1,
      name: 'demo',
      language: plan.language,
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
  const agent = async (prompt, o) => {
    calls.push({ prompt, ...o });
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
        if (!prompt.includes(`task.sh claim ${t.id}\``)) continue;
        const refused = (opts.refuseClaim || []).includes(t.id);
        if (!refused) t.status = 'in-progress';
        claims.push({ id: t.id, claimed: !refused, output: refused ? 'already in progress' : `${t.id} in progress` });
      }
      return { claims, refusedCommands: [] };
    }
    const id = o.label.split(' ')[0];
    launches[id] = (launches[id] || 0) + 1;
    const answers = script[id] || [];
    let answer = answers[launches[id] - 1];
    if (typeof answer === 'function') answer = answer(prompt, o);
    if (answer === undefined) answer = null;
    if (answer && answer.result === 'COMPLETED' && !answer.keepStatus) plan.byId(id).status = 'done';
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
    workers: () => calls.filter((c) => !c.label.startsWith('read') && !c.label.startsWith('claim')),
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
check('meta.phases are Read, Claim, Work', P.meta.phases.map((p) => p.title), ['Read', 'Claim', 'Work']);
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
      reportText: '```\n**RESULT:** INTERRUPTED\n- TASK: F1-01\nDONE: x\nAUTOPILOT-DECISIONS:\nSURPRISES: —\nCOMMITS: —\nSUBTASKS: —\nCANCELLED: —\nWAITING-ON-OWNER: —\nNEXT-STEP: y\n```',
    }),
    ctx,
  ),
  [],
);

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
  const again = P.buildWorkerPrompt(cfg, task, { resume: true, reason: 'INTERRUPTED: context' });
  check('relaunch prompt has the resume sentence', again.includes('## Log'), true);
  check('relaunch prompt has the reason of the previous run', again.includes('INTERRUPTED: context'), true);
  check('first prompt has no resume sentence', first.includes('Next step:'), false);
  const reader = P.buildReaderPrompt(cfg, { window: false });
  check('reader runs map.sh, summary.sh and date, literally', ['sh agent_plans/demo/map.sh', 'sh /home/dev/plugin/scripts/summary.sh agent_plans/demo', 'date +%H:%M'].every((c) => reader.includes(c)), true);
  check('reader without the window does not call window.sh', reader.includes('window.sh'), false);
  const readerW = P.buildReaderPrompt({ ...cfg, window: 85 }, { window: true });
  check('reader with the window calls window.sh --read <threshold>', readerW.includes('sh /home/dev/plugin/scripts/window.sh --read 85'), true);
  const claim = P.buildClaimPrompt(cfg, ['F1-01', 'F1-03']);
  check('claim prompt has one literal claim per task', ['sh agent_plans/demo/task.sh claim F1-01', 'sh agent_plans/demo/task.sh claim F1-03'].every((c) => claim.includes(c)), true);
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

if (failures > 0) {
  console.log(`agents/claude-code/workflows/tests/autopilot.mjs: ${failures} failure(s)`);
  process.exit(1);
}
console.log('agents/claude-code/workflows/tests/autopilot.mjs: all good');
