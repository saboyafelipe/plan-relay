export const meta = {
  name: 'autopilot',
  description: 'Runs a plan-relay plan in autopilot: each free task in a worker at the model of its tier, the report checked, one relaunch on senior when a lower tier fails. Started by the run skill, which passes the preflight answers in args.',
  phases: [
    { title: 'Read', detail: 'an agent reads the plan state (summary.sh) and the time' },
    { title: 'Claim', detail: 'an agent claims the tasks of the wave (task.sh claim)' },
    { title: 'Work', detail: 'one worker per task, in parallel' }
  ]
}

// The workflow script of the run skill. The Workflow tool runs this file as the body of an async
// function, with agent(), parallel(), phase(), log() and args in scope. It runs no shell and reads
// no file: the agents it launches do. Each wave: a cheap agent runs map.sh, summary.sh and date
// (and window.sh when the 5-hour gate is on); the script picks the wave, an agent claims it, and
// one worker per task runs in parallel. The headers win: the state is read again every wave.
// There is no clock in a workflow script: every time comes from the reader agent.
//
// args (from the run skill, after its preflight):
//   plan, folder (agent_plans/<name>), plugin (the absolute plugin root), decisionMode
//   (prepare | decide, never a default), parallel (1..n), workerTemplate (the text below the line
//   of skills/run/WORKER.md, with the build markers already filled), and optionally window (the
//   threshold of window.sh --read, or nothing for no gate), git (false outside a git project) and
//   maxWaves (50).
// The result: stop (idle | window | max-waves | bad-args | reader-failed | claim-failed), the
// journal entries (objects and text in the plan language), the launches, what waits for the
// owner, the refused commands and the notes for the journal.
//
// Everything above the loop marker is pure (no agent call), so the tests run it alone.

const MODELS = { junior: '{{AGENT_TIER_JUNIOR}}', mid: '{{AGENT_TIER_MID}}', senior: '{{AGENT_TIER_SENIOR}}' }
const WORKER_AGENT = '{{PLUGIN_NAME}}:worker'
const PACKAGE_LANGUAGE = '{{PACKAGE_LANGUAGE}}'
const RESULTS = ['COMPLETED', 'INTERRUPTED', 'BLOCKED', 'WAITING-ON-OWNER']
const LABELS = ['RESULT', 'TASK', 'DONE', 'AUTOPILOT-DECISIONS', 'SURPRISES', 'COMMITS', 'SUBTASKS', 'CANCELLED', 'WAITING-ON-OWNER', 'NEXT-STEP']
const EMPTY = ['', '—', '-', '--', 'none']

// The sentence of {{RESUME}} on a relaunch, in the language of WORKER.md (the package language).
const RESUME_TEXT = {
  'pt-BR': 'Esta é uma retomada: o `## Log` já tem sessões; continue pelo último `Next step:` dele.',
  en: 'This is a resume: the `## Log` already has sessions; continue from its last `Next step:`.'
}

// The journal lines of JOURNAL.md, in the language of the plan.
const JOURNAL = {
  'pt-BR': {
    tier: 'Nível', done: 'Feito', decisions: 'Decisões [autopilot]', waiting: 'Espera do dono', commits: 'Commits',
    cancelled: 'Canceladas', surprises: 'Imprevistos', escalation: 'Escalada', escalated: 'escalou de'
  },
  en: {
    tier: 'Tier', done: 'Done', decisions: 'Decisions [autopilot]', waiting: 'Waiting on owner', commits: 'Commits',
    cancelled: 'Cancelled', surprises: 'Surprises', escalation: 'Escalation', escalated: 'escalated from'
  }
}

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    result: { type: 'string', enum: RESULTS },
    task: { type: 'string' },
    done: { type: 'string' },
    autopilotDecisions: { type: 'array', items: { type: 'string' } },
    surprises: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    subtasks: { type: 'array', items: { type: 'string' } },
    cancelled: { type: 'array', items: { type: 'string' } },
    waitingOnOwner: { type: 'string' },
    nextStep: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } },
    reportText: { type: 'string' }
  },
  required: ['result', 'task', 'done', 'autopilotDecisions', 'surprises', 'commits', 'subtasks', 'cancelled',
    'waitingOnOwner', 'nextStep', 'refusedCommands', 'reportText']
}

const READER_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'object' },
    time: { type: 'string' },
    window: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['summary', 'time', 'window', 'refusedCommands']
}

const CLAIM_SCHEMA = {
  type: 'object',
  properties: {
    claims: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, claimed: { type: 'boolean' }, output: { type: 'string' } },
        required: ['id', 'claimed', 'output']
      }
    },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['claims', 'refusedCommands']
}

function isText(v) { return typeof v === 'string' && v.trim() !== '' }
function hasValue(v) { return typeof v === 'string' && !EMPTY.includes(v.trim().toLowerCase()) }
function oneLine(v) { return String(v === undefined || v === null ? '' : v).split('\n').map((s) => s.trim()).filter((s) => s !== '').join(' ') }
function fill(text, marks) {
  let out = text
  for (const key of Object.keys(marks)) out = out.split(key).join(marks[key])
  return out
}

function trimSlashes(s) {
  let out = s.trim()
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1)
  return out
}

function checkArgs(a) {
  const problems = []
  const x = a && typeof a === 'object' ? a : {}
  for (const k of ['plan', 'folder', 'plugin', 'workerTemplate']) {
    if (!isText(x[k])) problems.push(`args.${k} is missing`)
  }
  if (x.decisionMode !== 'prepare' && x.decisionMode !== 'decide') problems.push('args.decisionMode must be prepare or decide')
  if (!Number.isInteger(x.parallel) || x.parallel < 1) problems.push('args.parallel must be a whole number from 1 up')
  if (x.window !== undefined && x.window !== null && !(Number.isInteger(x.window) && x.window > 0 && x.window <= 100)) {
    problems.push('args.window must be a threshold from 1 to 100, or left out')
  }
  const cfg = {
    plan: x.plan,
    folder: isText(x.folder) ? trimSlashes(x.folder) : x.folder,
    plugin: x.plugin,
    decisionMode: x.decisionMode,
    parallel: x.parallel,
    workerTemplate: x.workerTemplate,
    window: Number.isInteger(x.window) ? x.window : null,
    git: x.git !== false,
    maxWaves: Number.isInteger(x.maxWaves) && x.maxWaves > 0 ? x.maxWaves : 50
  }
  return { problems, cfg }
}

// The tiers section of the plan README: junior, mid, senior; no key or another value is senior.
function tierOf(task) {
  const t = task && task.tier
  return t === 'junior' || t === 'mid' || t === 'senior' ? t : 'senior'
}
function modelFor(tier) { return MODELS[tier] || MODELS.senior }

function languageOf(summary) {
  const l = summary && typeof summary.language === 'string' ? summary.language.toLowerCase() : ''
  return l === 'pt' || l.startsWith('pt-') || l.startsWith('pt_') ? 'pt-BR' : 'en'
}

function taskPhaseDir(task) {
  const f = String((task && task.file) || '')
  const i = f.indexOf('/')
  return i > 0 ? f.slice(0, i) : 'default'
}

function launchableOwner(task) { return task.group === 'owner' && task.type === 'decision' }

// The wave: the pending relaunches first (still in progress), then the IDs of summary.parallel
// that are available (summary.sh already keeps repositories apart), then the decision tasks of
// the owner group (in prepare the worker prepares and stops, in decide it decides). Never human.
function selectWave(summary, opts) {
  const tasks = Array.isArray(summary && summary.tasks) ? summary.tasks : []
  const byId = new Map(tasks.filter((t) => t && t.id).map((t) => [t.id, t]))
  const picked = []
  const seen = new Set()
  for (const id of [...opts.relaunch.keys()]) {
    const t = byId.get(id)
    if (!t || t.status !== 'in-progress') { opts.relaunch.delete(id); continue }
    if (picked.length >= opts.parallel) continue
    picked.push({ task: t, relaunch: true })
    seen.add(id)
  }
  const free = (t) => t && !seen.has(t.id) && !opts.skipped.has(t.id)
  for (const id of Array.isArray(summary && summary.parallel) ? summary.parallel : []) {
    if (picked.length >= opts.parallel) break
    const t = byId.get(id)
    if (!free(t) || t.group !== 'available') continue
    picked.push({ task: t, relaunch: false })
    seen.add(id)
  }
  for (const t of tasks) {
    if (picked.length >= opts.parallel) break
    if (!free(t) || !launchableOwner(t)) continue
    picked.push({ task: t, relaunch: false })
    seen.add(t.id)
  }
  return picked
}

// A phase still has work for this run: a pending relaunch, a task in progress or free, or a
// decision the run launches. The phase reviewer runs when this turns false.
function isPhaseRunnable(summary, phaseDir, opts) {
  for (const t of Array.isArray(summary && summary.tasks) ? summary.tasks : []) {
    if (!t || taskPhaseDir(t) !== phaseDir) continue
    if (opts.relaunch.has(t.id)) return true
    if (opts.skipped.has(t.id)) continue
    if (t.group === 'available' || t.group === 'in-progress' || launchableOwner(t)) return true
  }
  return false
}

// The line of window.sh --read: launch or not, note it once in the journal, stop calling it.
function windowGate(line) {
  const text = String(line || '')
  const at = text.indexOf('status=')
  let status = 'unknown-format'
  if (at >= 0) {
    const rest = text.slice(at + 7)
    const end = rest.indexOf(' ')
    status = (end >= 0 ? rest.slice(0, end) : rest).trim() || 'unknown-format'
  }
  if (status === 'ok' || status === 'renewed') return { status, launch: true, note: false, stopCalling: false }
  if (status === 'stop') return { status, launch: false, note: false, stopCalling: false }
  if (status === 'no-data' || status === 'timeout') return { status, launch: true, note: true, stopCalling: false }
  if (status !== 'off' && status !== 'no-subscription') status = 'unknown-format'
  return { status, launch: true, note: true, stopCalling: true }
}

// The labels of the final report in reportText, scanned line by line as the report hook does:
// spaces, "- ", "**" and code fences ignored.
function missingLabels(text) {
  const found = new Set()
  for (const raw of String(text || '').split('\n')) {
    let t = raw.trim()
    if (t.startsWith('```')) continue
    if (t.startsWith('- ')) t = t.slice(2).trim()
    while (t.startsWith('**')) t = t.slice(2)
    for (const l of LABELS) {
      if (t.startsWith(`${l}:`) || t.startsWith(`${l}**:`)) { found.add(l); break }
    }
  }
  return LABELS.filter((l) => !found.has(l))
}

// The rules of the report hook, on the structured object: every field of the right type, a known
// RESULT, the task launched, the labels in reportText, and commits on a COMPLETED code task in a
// git project. Any problem makes the run count as a failure.
function checkReport(report, ctx) {
  if (!report || typeof report !== 'object') return ['no report: the agent stopped or hit an error']
  const problems = []
  for (const k of ['result', 'task', 'done', 'surprises', 'waitingOnOwner', 'nextStep', 'reportText']) {
    if (typeof report[k] !== 'string') problems.push(`${k} is not text`)
  }
  for (const k of ['autopilotDecisions', 'commits', 'subtasks', 'cancelled', 'refusedCommands']) {
    if (!Array.isArray(report[k])) problems.push(`${k} is not a list`)
  }
  if (problems.length > 0) return problems
  if (!RESULTS.includes(report.result.trim())) problems.push(`RESULT must be one of ${RESULTS.join(', ')}`)
  const task = report.task.trim().split(' ')[0]
  if (task !== ctx.id) problems.push(`TASK is ${task || 'empty'}, the task launched is ${ctx.id}`)
  const missing = missingLabels(report.reportText)
  if (missing.length > 0) problems.push(`reportText lacks ${missing.map((l) => `${l}:`).join(' ')}`)
  if (report.result.trim() === 'COMPLETED' && ctx.type === 'code' && ctx.git && !report.commits.some(hasValue)) {
    problems.push('COMPLETED on a code task needs its commits')
  }
  return problems
}

// What follows a report. A failure (no report, an invalid one, INTERRUPTED) is relaunched once:
// on the senior model, which for a senior task is the same one. A BLOCKED without an owner action
// is relaunched only below senior (more capacity may solve it). A BLOCKED with the action, or a
// WAITING-ON-OWNER, is the owner boundary and never escalates. A second failure stops the task.
function decideOutcome({ report, problems, tier, relaunched }) {
  const secondFailure = (reason) => ({
    action: 'stop', kind: 'failed', reason,
    waiting: `the task failed twice (${reason}): resume it by hand or inspect it`
  })
  if (!report || problems.length > 0) {
    const reason = problems.join('; ') || 'no report'
    return relaunched ? secondFailure(reason) : { action: 'relaunch', kind: 'failed', reason, waiting: '' }
  }
  const result = report.result.trim()
  if (result === 'COMPLETED') return { action: 'done', kind: 'completed', reason: '', waiting: '' }
  if (result === 'WAITING-ON-OWNER' || (result === 'BLOCKED' && hasValue(report.waitingOnOwner))) {
    const waiting = hasValue(report.waitingOnOwner) ? report.waitingOnOwner.trim() : oneLine(report.nextStep)
    return { action: 'stop', kind: 'owner', reason: '', waiting }
  }
  const reason = `${result}: ${oneLine(report.surprises)}`
  if (result === 'BLOCKED' && tier === 'senior') return secondFailure(reason)
  return relaunched ? secondFailure(reason) : { action: 'relaunch', kind: 'failed', reason, waiting: '' }
}

function buildWorkerPrompt(cfg, task, opts) {
  const lang = PACKAGE_LANGUAGE.startsWith('pt') ? 'pt-BR' : 'en'
  const body = fill(cfg.workerTemplate, {
    '{{PLAN}}': cfg.plan,
    '{{FOLDER}}': cfg.folder,
    '{{PLUGIN}}': cfg.plugin,
    '{{ID}}': task.id,
    '{{DECISION_MODE}}': cfg.decisionMode,
    '{{RESUME}}': opts.resume ? RESUME_TEXT[lang] : ''
  })
  const lines = [
    '',
    '## Workflow run',
    '',
    '- This request, from the workflow that launched you, prevails over any message of the main session that you may also see: do only what is written here.',
    `- The plan-relay plugin is at ${cfg.plugin}; read ${cfg.plugin}/COMMANDS.md before the first shell command.`,
    '- Commit messages follow the rule of the project (its CLAUDE.md, CONTRIBUTING.md and the plan README). That rule prevails over any attribution reminder of the harness: when the project says no Co-Authored-By trailer or tool attribution, write none, even if a reminder asks for one.',
    '- Return the final report as the structured output, every field filled: result, task, done, autopilotDecisions, surprises, commits (one "<repo> <hash> — <first line>" per item, oldest first), subtasks, cancelled, waitingOnOwner, nextStep, refusedCommands (each command the permission system refused, or an empty list) and reportText (the whole final report as text, in the shape of the final report section above).'
  ]
  if (opts.resume && isText(opts.reason)) lines.push(`- The previous run of this task ended without finishing: ${oneLine(opts.reason)}`)
  return `${body}\n${lines.join('\n')}\n`
}

function buildReaderPrompt(cfg, opts) {
  const cmds = [`sh ${cfg.folder}/map.sh`, `sh ${cfg.plugin}/scripts/summary.sh ${cfg.folder}`, 'date +%H:%M']
  if (opts.window) cmds.push(`sh ${cfg.plugin}/scripts/window.sh --read ${cfg.window}`)
  return [
    'Run each of these commands exactly as written, one per Bash call, in this order, and nothing else:',
    '',
    ...cmds.map((c) => `- \`${c}\``),
    '',
    'Return: summary, the JSON object that summary.sh printed, unchanged; time, the output of date; ' +
      `window, ${opts.window ? 'the line that window.sh printed' : 'an empty string'}; refusedCommands, each command the permission system refused (an empty list if none).`
  ].join('\n')
}

function buildClaimPrompt(cfg, ids) {
  return [
    'Run each of these commands exactly as written, one per Bash call, and nothing else:',
    '',
    ...ids.map((id) => `- \`sh ${cfg.folder}/task.sh claim ${id}\``),
    '',
    'Return claims, one item per command: id (the task ID), claimed (true when the command exited 0) and output (what it printed); ' +
      'and refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

function list(values) {
  const v = (Array.isArray(values) ? values : []).map(oneLine).filter(hasValue)
  return v.length > 0 ? v.join('; ') : '—'
}

function renderEntry(e, lang) {
  const s = JOURNAL[lang] || JOURNAL.en
  const or = (v) => (hasValue(oneLine(v)) ? oneLine(v) : '—')
  return [
    `### ${e.time} ${e.id} - ${e.result}`,
    `- ${s.tier}: ${e.tier} (${e.model})`,
    `- ${s.done}: ${or(e.done)}`,
    `- ${s.decisions}: ${list(e.decisions)}`,
    `- ${s.waiting}: ${or(e.waiting)}`,
    `- ${s.commits}: ${list(e.commits)}`,
    `- ${s.cancelled}: ${list(e.cancelled)}`,
    `- ${s.surprises}: ${or(e.surprises)}`,
    `- ${s.escalation}: ${or(e.escalation)}`
  ].join('\n')
}

function addSurprise(e, text) { e.surprises = hasValue(e.surprises) ? `${oneLine(e.surprises)}; ${text}` : text }

// Against the state read after the wave: a COMPLETED task must be gone from the summary (done),
// and a task cancelled by replacement must not be live. A mismatch is a surprise, and the task
// does not count as done.
function verifyEntries(entries, summary) {
  const live = new Map((Array.isArray(summary && summary.tasks) ? summary.tasks : []).filter((t) => t && t.id).map((t) => [t.id, t]))
  for (const e of entries) {
    if (e.result === 'COMPLETED') {
      const t = live.get(e.id)
      e.verified = !t
      if (t) addSurprise(e, `reported COMPLETED but the task header is still ${t.status}: not counted as done`)
    }
    for (const line of Array.isArray(e.cancelled) ? e.cancelled : []) {
      const id = oneLine(line).split(' ')[0]
      const t = live.get(id)
      if (t) addSurprise(e, `${id} reported cancelled but it is still ${t.status}`)
    }
  }
}

// ---- the loop: everything above is pure ----

const checked = checkArgs(args)
if (checked.problems.length > 0) {
  return { stop: 'bad-args', problems: checked.problems }
}
const cfg = checked.cfg

const skipped = new Set()
const relaunch = new Map()
const relaunched = new Set()
const entries = []
const launches = []
const waitingOnOwner = []
const refusedCommands = []
const notes = []
let pending = []
let windowOn = cfg.window !== null
let language = 'en'
let progress = null
let stop = 'max-waves'
let waves = 0

const refused = (from, cmds) => {
  for (const c of Array.isArray(cmds) ? cmds : []) if (isText(c)) refusedCommands.push(`${from}: ${c}`)
}

const flush = () => {
  if (pending.length === 0) return
  log(pending.map((e) => renderEntry(e, language)).join('\n\n'))
  pending = []
}

async function readState(wave) {
  const opts = { window: windowOn }
  for (const attempt of [1, 2]) {
    const r = await agent(buildReaderPrompt(cfg, opts), {
      label: attempt === 1 ? `read state (wave ${wave})` : `read state (wave ${wave}, again)`,
      phase: 'Read',
      model: MODELS.junior,
      schema: READER_SCHEMA
    })
    if (r && r.summary && Array.isArray(r.summary.tasks)) {
      refused('reader', r.refusedCommands)
      return { ...r, usedWindow: opts.window }
    }
  }
  return null
}

for (let wave = 1; wave <= cfg.maxWaves + 1; wave++) {
  phase('Read')
  const state = await readState(wave)
  if (!state) { stop = 'reader-failed'; break }
  const time = isText(state.time) ? state.time.trim() : '??:??'
  language = languageOf(state.summary)
  progress = state.summary.progress || progress
  for (const e of pending) e.time = time
  verifyEntries(pending, state.summary)
  flush()

  if (state.usedWindow && wave <= cfg.maxWaves) {
    const gate = windowGate(state.window)
    if (gate.note) notes.push(`5-hour window: ${gate.status} at ${time}`)
    if (gate.stopCalling) windowOn = false
    if (!gate.launch) { stop = 'window'; notes.push(`5-hour window at stop at ${time}: ${oneLine(state.window)}`); break }
  }

  const picked = selectWave(state.summary, { parallel: cfg.parallel, skipped, relaunch })
  if (picked.length === 0) { stop = 'idle'; break }
  // The read after the last wave only checks it: past maxWaves, nothing more is launched.
  if (wave > cfg.maxWaves) { stop = 'max-waves'; break }
  waves = wave

  const fresh = picked.filter((p) => !p.relaunch).map((p) => p.task.id)
  const claimedIds = new Set()
  if (fresh.length > 0) {
    phase('Claim')
    const c = await agent(buildClaimPrompt(cfg, fresh), {
      label: `claim (wave ${wave})`,
      phase: 'Claim',
      model: MODELS.junior,
      schema: CLAIM_SCHEMA
    })
    if (!c || !Array.isArray(c.claims)) { stop = 'claim-failed'; notes.push(`claim agent gave no answer for ${fresh.join(', ')}`); break }
    refused('claim', c.refusedCommands)
    for (const item of c.claims) {
      if (item && item.claimed === true && fresh.includes(item.id)) claimedIds.add(item.id)
    }
    for (const id of fresh) {
      if (claimedIds.has(id)) continue
      skipped.add(id)
      const item = c.claims.find((x) => x && x.id === id)
      notes.push(`claim refused for ${id}: ${oneLine(item ? item.output : 'no answer')}`)
    }
    if (claimedIds.size === 0 && picked.every((p) => !p.relaunch)) continue
  }

  const runs = picked
    .filter((p) => p.relaunch || claimedIds.has(p.task.id))
    .map((p) => {
      const task = p.task
      const tier = tierOf(task)
      const info = p.relaunch ? relaunch.get(task.id) : null
      if (p.relaunch) { relaunch.delete(task.id); relaunched.add(task.id) }
      const model = p.relaunch ? MODELS.senior : modelFor(tier)
      launches.push({ time, id: task.id, model, relaunch: p.relaunch })
      return { task, tier, model, info, isRelaunch: p.relaunch }
    })

  phase('Work')
  const outcomes = await parallel(runs.map((r) => () => agent(
    buildWorkerPrompt(cfg, r.task, { resume: r.isRelaunch, reason: r.info ? r.info.reason : '' }),
    {
      label: r.isRelaunch ? `${r.task.id} worker (relaunch)` : `${r.task.id} worker`,
      phase: 'Work',
      agentType: r.task.type === 'research' ? 'general-purpose' : WORKER_AGENT,
      model: r.model,
      schema: REPORT_SCHEMA
    }
  )))

  runs.forEach((r, i) => {
    const report = outcomes[i] || null
    const problems = checkReport(report, { id: r.task.id, type: r.task.type, git: cfg.git })
    const out = decideOutcome({ report, problems, tier: r.tier, relaunched: r.isRelaunch })
    const valid = report && problems.length === 0
    if (report) refused(r.task.id, report.refusedCommands)
    const result = report && RESULTS.includes(String(report.result).trim()) ? report.result.trim() : 'INTERRUPTED'
    const escalation = r.isRelaunch && r.tier !== 'senior' && r.info
      ? `${(JOURNAL[language] || JOURNAL.en).escalated} ${r.tier}: ${oneLine(r.info.reason)}`
      : '—'
    const entry = {
      time: '',
      id: r.task.id,
      result,
      tier: r.tier,
      model: r.model,
      done: valid ? report.done : '—',
      decisions: valid ? report.autopilotDecisions : [],
      waiting: out.waiting || (valid && result !== 'COMPLETED' ? report.nextStep : '—'),
      commits: report && Array.isArray(report.commits) ? report.commits : [],
      cancelled: valid ? report.cancelled : [],
      surprises: valid ? report.surprises : out.reason,
      escalation,
      subtasks: valid ? report.subtasks : [],
      reportText: report && typeof report.reportText === 'string' ? report.reportText : '',
      verified: null
    }
    if (valid && out.action === 'relaunch') addSurprise(entry, `relaunched: ${out.reason}`)
    entries.push(entry)
    pending.push(entry)
    if (out.action === 'relaunch') {
      relaunch.set(r.task.id, { reason: out.reason })
    } else {
      skipped.add(r.task.id)
      if (out.action === 'stop') waitingOnOwner.push({ id: r.task.id, action: out.waiting })
    }
  })
}
flush()

return {
  stop,
  waves,
  language,
  progress,
  entries,
  journal: entries.map((e) => renderEntry(e, language)),
  launches,
  waitingOnOwner,
  refusedCommands,
  notes
}
