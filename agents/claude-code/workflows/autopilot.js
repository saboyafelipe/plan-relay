export const meta = {
  name: 'autopilot',
  description: 'Runs a plan-relay plan in autopilot: each free task in a worker at the model of its tier, the report checked, one relaunch on senior when a lower tier fails. Started by the run skill, which passes the preflight answers in args.',
  phases: [
    { title: 'Prepare', detail: 'share mode: an agent checks the plan branch and the root before the first wave' },
    { title: 'Read', detail: 'an agent reads the plan state (summary.sh) and the time' },
    { title: 'Claim', detail: 'an agent claims the tasks of the wave (task.sh claim)' },
    { title: 'Worktree', detail: 'share mode: an agent creates one worktree per task from the plan branch' },
    { title: 'Work', detail: 'one worker per task, in parallel' },
    { title: 'Integrate', detail: 'share mode: an agent cherry-picks the commits back, in the order the tasks closed' }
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
//   threshold of window.sh --read, or nothing for no gate), git (false outside a git project),
//   maxWaves (50), workspace (inherit | share; inherit by default), root (the absolute repository
//   root, needed by share) and worktrees (the folder of the worktrees; <root>-worktrees/<plan>).
// The result: stop (idle | window | max-waves | bad-args | reader-failed | claim-failed |
// integrate-failed), the journal entries (objects and text in the plan language), the launches,
// what waits for the owner, the refused commands, the notes for the journal, the workspace the
// run used and, in share, the worktrees with their state for the cleanup by the conductor.
//
// share: before the first wave an agent checks that the root is on plan/<plan> with no change
// outside agent_plans/ (if not, the run falls back to inherit and says why in the notes; it never
// creates the branch nor stashes). Each task gets a worktree <worktrees>/<ID> on the branch
// wf/<plan>/<ID>, cut from plan/<plan> by an agent; the worker writes code and commits there, and
// reads and writes the plan only in the plan folder of the root. After the wave, one agent
// cherry-picks the commits of each completed task into the root, in the order the tasks closed;
// a conflict is aborted, the task waits for the owner with its branch kept, and its dependents
// stay out of the waves. Nothing in the workflow removes a worktree or a branch.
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
    cancelled: 'Canceladas', surprises: 'Imprevistos', escalation: 'Escalada', escalated: 'escalou de',
    conflict: 'resolver conflito e integrar'
  },
  en: {
    tier: 'Tier', done: 'Done', decisions: 'Decisions [autopilot]', waiting: 'Waiting on owner', commits: 'Commits',
    cancelled: 'Cancelled', surprises: 'Surprises', escalation: 'Escalation', escalated: 'escalated from',
    conflict: 'resolve conflict and integrate'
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

// share: the worker also returns the branch it committed on.
const SHARE_REPORT_SCHEMA = {
  type: 'object',
  properties: { ...REPORT_SCHEMA.properties, branch: { type: 'string' } },
  required: [...REPORT_SCHEMA.required, 'branch']
}

const PRECONDITION_SCHEMA = {
  type: 'object',
  properties: { head: { type: 'string' }, status: { type: 'string' }, refusedCommands: { type: 'array', items: { type: 'string' } } },
  required: ['head', 'status', 'refusedCommands']
}

const WORKTREE_SCHEMA = {
  type: 'object',
  properties: {
    worktrees: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, created: { type: 'boolean' }, output: { type: 'string' } },
        required: ['id', 'created', 'output']
      }
    },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['worktrees', 'refusedCommands']
}

const INTEGRATE_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          uncommitted: { type: 'string' },
          hashes: { type: 'array', items: { type: 'string' } },
          picked: { type: 'array', items: { type: 'string' } },
          conflict: { type: 'boolean' },
          conflictFiles: { type: 'array', items: { type: 'string' } },
          error: { type: 'string' }
        },
        required: ['id', 'uncommitted', 'hashes', 'picked', 'conflict', 'conflictFiles', 'error']
      }
    },
    rootStatus: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['tasks', 'rootStatus', 'refusedCommands']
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
  if (x.workspace !== undefined && x.workspace !== null && x.workspace !== 'inherit' && x.workspace !== 'share') {
    problems.push('args.workspace must be inherit or share')
  }
  const share = x.workspace === 'share'
  if (share && !isText(x.root)) problems.push('args.root is missing: share needs the absolute repository root')
  if (share && x.git === false) problems.push('args.workspace share needs a git project')
  const root = isText(x.root) ? trimSlashes(x.root) : null
  const cfg = {
    plan: x.plan,
    folder: isText(x.folder) ? trimSlashes(x.folder) : x.folder,
    plugin: x.plugin,
    decisionMode: x.decisionMode,
    parallel: x.parallel,
    workerTemplate: x.workerTemplate,
    window: Number.isInteger(x.window) ? x.window : null,
    git: x.git !== false,
    maxWaves: Number.isInteger(x.maxWaves) && x.maxWaves > 0 ? x.maxWaves : 50,
    workspace: share ? 'share' : 'inherit',
    root,
    worktrees: isText(x.worktrees) ? trimSlashes(x.worktrees) : (root ? `${root}-worktrees/${x.plan}` : null)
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
  // A task waiting for its cherry-pick (a conflict) is done in its header but not in the plan
  // branch: its dependents stay out, since the reader's state does not know it.
  const held = opts.held || new Set()
  const waitsOnHeld = (t) => (Array.isArray(t.blocked_by) ? t.blocked_by : []).some((id) => held.has(id))
  const free = (t) => t && !seen.has(t.id) && !opts.skipped.has(t.id) && !waitsOnHeld(t)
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
  if (opts.spot) {
    const s = opts.spot
    const top = planTop(cfg)
    lines.push(
      `- Shared-workspace run: the code of this task lives in the git worktree ${s.path}, on the branch ${s.branch}, cut from plan/${cfg.plan}. Edit code files there by absolute path and run git there with \`git -C ${s.path}\`. Never edit code in ${cfg.root}, never switch branches, never run \`git push\` or \`git add -A\`.`,
      `- The plan folder is the one of the root, ${cfg.root}/${cfg.folder}: read and write the task, its \`## Log\` and run task.sh there only (the paths of this request are relative to ${cfg.root}). The worktree has no copy of the plan, or an old one: never read nor write it there.`,
      `- Commit your deliverables in the worktree (\`git -C ${s.path} add <file>\`, naming each file, then \`git -C ${s.path} commit\`). Those commits never carry files of ${top}/: the conductor commits the plan in the root. The workflow integrates your commits into plan/${cfg.plan} after you finish. Return branch: ${s.branch}.`
    )
  }
  if (opts.resume && isText(opts.reason)) lines.push(`- The previous run of this task ended without finishing: ${oneLine(opts.reason)}`)
  return `${body}\n${lines.join('\n')}\n`
}

// The first segment of the plan folder (agent_plans): changes there never stop a share run, and
// the worktree commits never carry it.
function planTop(cfg) {
  const f = String(cfg.folder || '')
  const i = f.indexOf('/')
  return i > 0 ? f.slice(0, i) : f
}

function shareSpot(cfg, id) {
  return { id, path: `${cfg.worktrees}/${id}`, branch: `wf/${cfg.plan}/${id}` }
}

function buildPreconditionPrompt(cfg) {
  return [
    'Run each of these commands exactly as written, one per Bash call, in this order, and nothing else:',
    '',
    `- \`git -C ${cfg.root} rev-parse --abbrev-ref HEAD\``,
    `- \`git -C ${cfg.root} status --porcelain\``,
    '',
    'Return: head, the output of the first command; status, the output of the second, unchanged (an empty string when it printed nothing); ' +
      'refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// The path of a git status --porcelain line ("XY path", or "XY old -> new").
function porcelainPath(line) {
  let p = line.length > 3 ? line.slice(3).trim() : ''
  const arrow = p.indexOf(' -> ')
  if (arrow >= 0) p = p.slice(arrow + 4).trim()
  if (p.startsWith('"') && p.endsWith('"') && p.length > 1) p = p.slice(1, -1)
  return p
}

function statusLines(text) {
  return String(text || '').split('\n').filter((l) => l.trim() !== '')
}

// _check_share_preconditions: the root on plan/<plan>, no change outside the plan top folder.
function judgePreconditions(answer, cfg) {
  if (!answer || !isText(answer.head) || typeof answer.status !== 'string') {
    return { ok: false, reason: 'the precondition check gave no answer' }
  }
  const head = answer.head.trim()
  const want = `plan/${cfg.plan}`
  if (head !== want) return { ok: false, reason: `the root is on ${head}, not on ${want}` }
  const top = `${planTop(cfg)}/`
  const dirty = statusLines(answer.status).map(porcelainPath).filter((p) => p !== '' && !p.startsWith(top))
  if (dirty.length > 0) {
    return { ok: false, reason: `the root has uncommitted changes outside ${top}: ${dirty.slice(0, 5).join(', ')}` }
  }
  return { ok: true, reason: '' }
}

function buildWorktreePrompt(cfg, spots) {
  return [
    'Run each of these commands exactly as written, one per Bash call, and nothing else:',
    '',
    ...spots.map((s) => `- \`git -C ${cfg.root} worktree add ${s.path} -b ${s.branch} plan/${cfg.plan}\``),
    '',
    'Return worktrees, one item per command: id (the last segment of the worktree path, the task ID), created (true when the command exited 0) and output (what it printed); ' +
      'and refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// items: { id, path, branch, integrate }, in the order the tasks closed.
function buildIntegratePrompt(cfg, items) {
  const r = cfg.root
  const lines = [
    `You integrate the work of the tasks below into the branch plan/${cfg.plan}, which is checked out in ${r}. ` +
      'Run only the commands written here, one per Bash call, with <hash> replaced by each hash. Go through the tasks in this order, finishing one before starting the next.',
    ''
  ]
  for (const it of items) {
    lines.push(`### ${it.id}`, '', `- \`git -C ${it.path} status --porcelain\` — its output is uncommitted (an empty string when it printed nothing).`)
    if (it.integrate) {
      lines.push(
        `- \`git -C ${r} log --reverse --format=%H plan/${cfg.plan}..${it.branch}\` — its lines are hashes, oldest first.`,
        `- For each hash, in that order: \`git -C ${r} cherry-pick <hash>\`.`,
        `  - When it exits 0: \`git -C ${r} log -1 --format=%h%x20%s\`, and add its output to picked.`,
        `  - When it fails: \`git -C ${r} diff --name-only --diff-filter=U\` (its lines are conflictFiles), then \`git -C ${r} cherry-pick --abort\`; set conflict to true and error to the message of the failed cherry-pick, skip the remaining hashes of this task and go on to the next task.`
      )
    } else {
      lines.push('- Nothing else for this task: hashes and picked are empty lists.')
    }
    lines.push('')
  }
  lines.push(
    `At the end: \`git -C ${r} status --porcelain\` — its output is rootStatus.`,
    '',
    'Return tasks, one item per task in the same order: id, uncommitted, hashes, picked, conflict (false unless a cherry-pick failed), conflictFiles and error (empty when none); ' +
      'rootStatus; and refusedCommands, each command the permission system refused (an empty list if none).'
  )
  return lines.join('\n')
}

// Unmerged paths in a git status --porcelain: the root was left in the middle of a cherry-pick.
function hasUnmerged(status) {
  const codes = ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']
  return statusLines(status).some((l) => codes.includes(l.slice(0, 2)))
}

// What the integration agent said about one task. state: integrated | nothing (no commit to
// integrate) | conflict | partial | unknown | empty (commits reported, none on the branch) |
// uncommitted (integrated, but the worktree has changes) | kept (not integrated: the task stopped
// or waits for a relaunch). hold keeps the dependents out of the waves; removable tells the
// conductor it may remove the worktree and the branch; anything else is recorded.
function integrationOutcome(item, got, cfg, lang, reported) {
  const s = JOURNAL[lang] || JOURNAL.en
  const out = { state: 'kept', removable: false, hold: false, uncommitted: false, picked: [], conflictFiles: [], waiting: '', surprise: '' }
  const notes = []
  if (!got || typeof got !== 'object') {
    out.state = item.integrate ? 'unknown' : 'kept'
    out.hold = item.integrate
    out.waiting = item.integrate ? `integrate ${item.branch} into plan/${cfg.plan} by hand: the integration gave no answer for it` : ''
    out.surprise = item.integrate ? `not integrated: no answer from the integration (pending: ${item.branch})` : ''
    return out
  }
  const dirty = statusLines(got.uncommitted)
  out.uncommitted = dirty.length > 0
  out.picked = (Array.isArray(got.picked) ? got.picked : []).map(oneLine).filter(isText)
  const hashes = (Array.isArray(got.hashes) ? got.hashes : []).filter(isText)
  if (item.integrate) {
    if (got.conflict === true) {
      out.state = 'conflict'
      out.hold = true
      out.conflictFiles = (Array.isArray(got.conflictFiles) ? got.conflictFiles : []).map(oneLine).filter(isText)
      const what = out.conflictFiles.length > 0 ? out.conflictFiles.join(', ') : oneLine(got.error) || 'cherry-pick failed'
      out.waiting = `${s.conflict} ${item.branch}`
      notes.push(`merge conflict in ${what} (pending: ${item.branch})`)
    } else if (hashes.length === 0) {
      out.state = reported ? 'empty' : 'nothing'
      if (reported) notes.push(`commits reported but none on ${item.branch} beyond plan/${cfg.plan}: nothing integrated`)
    } else if (out.picked.length < hashes.length) {
      out.state = 'partial'
      out.hold = true
      out.waiting = `integrate the rest of ${item.branch} into plan/${cfg.plan} by hand`
      notes.push(`only ${out.picked.length} of ${hashes.length} commits integrated (pending: ${item.branch})`)
    } else {
      out.state = 'integrated'
    }
  }
  if (out.uncommitted) {
    if (out.state === 'integrated' || out.state === 'nothing') out.state = 'uncommitted'
    notes.push(`uncommitted changes left in ${item.path}: ${dirty.map((l) => l.trim()).slice(0, 5).join(', ')}`)
  }
  out.removable = out.state === 'integrated' || out.state === 'nothing'
  out.surprise = notes.join('; ')
  return out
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

// share: the worktree of each task (created once, reused by its relaunch), the tasks held by a
// conflict, and the stop the integration asks for after the next read.
let workspace = cfg.workspace
const spots = new Map()
const held = new Set()
let halt = null

if (workspace === 'share') {
  phase('Prepare')
  const pre = await agent(buildPreconditionPrompt(cfg), {
    label: 'preconditions',
    phase: 'Prepare',
    model: MODELS.junior,
    schema: PRECONDITION_SCHEMA
  })
  if (pre) refused('preconditions', pre.refusedCommands)
  const verdict = judgePreconditions(pre, cfg)
  if (!verdict.ok) {
    workspace = 'inherit'
    notes.push(`workspace share refused, the run works in the root (inherit): ${verdict.reason}`)
  }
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
  if (halt) { stop = halt; break }

  if (state.usedWindow && wave <= cfg.maxWaves) {
    const gate = windowGate(state.window)
    if (gate.note) notes.push(`5-hour window: ${gate.status} at ${time}`)
    if (gate.stopCalling) windowOn = false
    if (!gate.launch) { stop = 'window'; notes.push(`5-hour window at stop at ${time}: ${oneLine(state.window)}`); break }
  }

  const picked = selectWave(state.summary, { parallel: cfg.parallel, skipped, relaunch, held })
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

  const chosen = picked.filter((p) => p.relaunch || claimedIds.has(p.task.id))

  // share: one agent creates the worktrees the wave still lacks. A claimed task without its
  // worktree is not launched and waits for the owner (it stays in progress).
  if (workspace === 'share') {
    const wanted = chosen.filter((p) => !spots.has(p.task.id)).map((p) => shareSpot(cfg, p.task.id))
    if (wanted.length > 0) {
      phase('Worktree')
      const w = await agent(buildWorktreePrompt(cfg, wanted), {
        label: `worktrees (wave ${wave})`,
        phase: 'Worktree',
        model: MODELS.junior,
        schema: WORKTREE_SCHEMA
      })
      if (w) refused('worktrees', w.refusedCommands)
      for (const s of wanted) {
        const item = w && Array.isArray(w.worktrees) ? w.worktrees.find((x) => x && x.id === s.id) : null
        if (item && item.created === true) {
          spots.set(s.id, { ...s, state: 'kept', uncommitted: false, integrated: [], removable: false })
          continue
        }
        skipped.add(s.id)
        const why = oneLine(item ? item.output : 'no answer from the worktree agent')
        waitingOnOwner.push({
          id: s.id,
          action: `the worktree ${s.path} was not created (${why}): create it from plan/${cfg.plan}, or release the task with sh ${cfg.folder}/task.sh release ${s.id}`
        })
        notes.push(`worktree not created for ${s.id}: ${why}`)
      }
    }
  }

  const runs = chosen
    .filter((p) => workspace !== 'share' || spots.has(p.task.id))
    .map((p) => {
      const task = p.task
      const tier = tierOf(task)
      const info = p.relaunch ? relaunch.get(task.id) : null
      if (p.relaunch) { relaunch.delete(task.id); relaunched.add(task.id) }
      const model = p.relaunch ? MODELS.senior : modelFor(tier)
      launches.push({ time, id: task.id, model, relaunch: p.relaunch })
      return { task, tier, model, info, isRelaunch: p.relaunch, spot: workspace === 'share' ? spots.get(task.id) : null }
    })
  if (runs.length === 0) continue

  // The order in which the workers end is the order of the cherry-picks.
  phase('Work')
  const finished = []
  const outcomes = await parallel(runs.map((r, i) => async () => {
    const answer = await agent(
      buildWorkerPrompt(cfg, r.task, { resume: r.isRelaunch, reason: r.info ? r.info.reason : '', spot: r.spot }),
      {
        label: r.isRelaunch ? `${r.task.id} worker (relaunch)` : `${r.task.id} worker`,
        phase: 'Work',
        agentType: r.task.type === 'research' ? 'general-purpose' : WORKER_AGENT,
        model: r.model,
        schema: r.spot ? SHARE_REPORT_SCHEMA : REPORT_SCHEMA
      }
    )
    finished.push(i)
    return answer
  }))

  const waveEntries = []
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
    if (valid && r.spot && oneLine(report.branch) !== r.spot.branch) {
      addSurprise(entry, `the worker reported the branch ${oneLine(report.branch) || '(none)'}, not ${r.spot.branch}`)
    }
    entries.push(entry)
    pending.push(entry)
    waveEntries.push({ entry, integrate: out.action === 'done', reported: entry.commits.some(hasValue) })
    if (out.action === 'relaunch') {
      relaunch.set(r.task.id, { reason: out.reason })
    } else {
      skipped.add(r.task.id)
      if (out.action === 'stop') waitingOnOwner.push({ id: r.task.id, action: out.waiting })
    }
  })

  // share: one agent integrates the completed tasks, in the order they closed, and reads the
  // status of every worktree of the wave. A conflict holds the task (and its dependents).
  if (workspace === 'share') {
    const order = [...finished, ...runs.map((_, i) => i).filter((i) => !finished.includes(i))]
    const items = order.map((i) => ({ ...runs[i].spot, integrate: waveEntries[i].integrate, reported: waveEntries[i].reported, entry: waveEntries[i].entry }))
    phase('Integrate')
    const g = await agent(buildIntegratePrompt(cfg, items), {
      label: `integrate (wave ${wave})`,
      phase: 'Integrate',
      model: MODELS.junior,
      schema: INTEGRATE_SCHEMA
    })
    const answered = !!(g && Array.isArray(g.tasks))
    if (g) refused('integrate', g.refusedCommands)
    for (const it of items) {
      const got = answered ? g.tasks.find((x) => x && x.id === it.id) : undefined
      const o = integrationOutcome(it, got, cfg, language, it.reported)
      const rec = spots.get(it.id)
      rec.state = o.state
      rec.uncommitted = o.uncommitted
      rec.integrated = rec.integrated.concat(o.picked)
      rec.removable = o.removable
      if (o.surprise) addSurprise(it.entry, o.surprise)
      if (o.picked.length > 0) it.entry.commits = o.picked
      if (o.hold) {
        held.add(it.id)
        it.entry.result = 'BLOCKED'
        it.entry.waiting = o.waiting
        waitingOnOwner.push({ id: it.id, action: o.waiting })
      }
    }
    if (!answered) {
      halt = 'integrate-failed'
      notes.push(`the integration agent gave no answer in wave ${wave}: check plan/${cfg.plan} in ${cfg.root} before another run`)
    } else if (hasUnmerged(g.rootStatus)) {
      halt = 'integrate-failed'
      notes.push(`the root was left with unmerged paths after wave ${wave} (${statusLines(g.rootStatus).map((l) => l.trim()).join(', ')}): finish or abort the cherry-pick in ${cfg.root}`)
    }
  }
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
  notes,
  workspace,
  worktrees: [...spots.values()].map((w) => ({
    id: w.id, path: w.path, branch: w.branch, state: w.state, uncommitted: w.uncommitted, integrated: w.integrated, removable: w.removable
  }))
}
