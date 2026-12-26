export const meta = {
  name: 'autopilot',
  description: 'Runs a plan-relay plan in autopilot: each free task in a worker at the model of its tier, the report checked, one relaunch on senior when a lower tier fails. Started by the run skill, which passes the preflight answers in args.',
  phases: [
    { title: 'Prepare', detail: 'share mode: an agent checks the plan branch and the root before the first wave' },
    { title: 'Read', detail: 'an agent reads the plan state (summary.sh) and the time' },
    { title: 'Claim', detail: 'an agent claims the tasks of the wave (task.sh claim)' },
    { title: 'Worktree', detail: 'share mode: an agent creates one worktree per task from the plan branch' },
    { title: 'Work', detail: 'one worker per task, in parallel' },
    { title: 'Pause', detail: 'a contract break pauses the tasks in progress that depend on it (.pause) until its fix closes, then they resume from their Next step; a request outside Owns becomes a subtask of the owner' },
    { title: 'Review', detail: 'a senior reviewer per task or per finished phase; fix workers for its findings, within the round limit' },
    { title: 'Integrate', detail: 'share mode: an agent cherry-picks the commits back, in the order the workers ended, then closes each task; a conflict gets a rebase worker and a second integration; the checks a worker left for the root run there first' },
    { title: 'Smoke', detail: 'share mode: a cheap agent runs the smoke command after each integration; a fix worker on a regression' }
  ]
}

// The workflow script of the run skill. The Workflow tool runs this file as the body of an async
// function, with agent(), parallel(), phase(), log() and args in scope. It runs no shell and reads
// no file: the agents it launches do. Each wave: a cheap agent runs map.sh, summary.sh, date and
// workflow-tokens.sh --read (the tokens per task that the plugin's SubagentStop hook recorded,
// which become the Tokens line of the journal entries) and window.sh when the 5-hour gate is on;
// the script picks the wave, an agent claims it, and
// one worker per task runs in parallel. The headers win: the state is read again every wave.
// There is no clock in a workflow script: every time comes from the reader agent.
//
// args (from the run skill, after its preflight):
//   plan, folder (agent_plans/<name>), plugin (the absolute plugin root), decisionMode
//   (prepare | decide, never a default), parallel (1..n), workerTemplate (the text below the line
//   of skills/run/WORKER.md, with the build markers already filled), and optionally window (the
//   threshold of window.sh --read, or nothing for no gate), git (false outside a git project),
//   maxWaves (50), workspace (inherit | share; inherit by default), root (the absolute repository
//   root, needed by share) and worktrees (the folder of the worktrees; <root>-worktrees/<plan>),
//   reviewMode (off | phase | task; without it, off in a lean plan and phase otherwise), profile
//   (full | lean, the profile of plan.json), maxReviewRounds (fix rounds per review and per smoke
//   regression, 0 to 2, 1 by default) and smokeCommand (one command line, run as written in the
//   session directory after each integration of share mode; absolute paths when it needs others).
// The result: stop (idle | window | max-waves | bad-args | reader-failed | claim-failed |
// integrate-failed | smoke-regression), the journal entries (objects), the journal (text in the
// plan language: the entries and the review and smoke notes, in order), the launches, what waits
// for the owner, the refused commands, the notes for the journal, the reviews, the smoke
// regressions and the root checks, the pauses and the requests outside Owns, the workspace the run used and, in share, the worktrees with their state for the
// cleanup by the conductor.
//
// review: a senior reviewer (the plugin worker agent, with a schema) reads what the workers
// delivered and gives each finding a destination: relaunch (a fix worker gets the finding, up to
// maxReviewRounds rounds, and the reviewer looks again), subtask (the reviewer creates it by the
// plan README) or journal (only recorded). phase: once a phase has nothing left to run in this
// run (and no task held by a conflict), the reviewer reads the commits of the phase by itself;
// the note goes to the journal. task: each completed task is reviewed before its cherry-pick (in
// share, on the worker branch); a rejection left open blocks the task and holds its dependents.
// smoke (share only): after each integration that picked commits, a cheap agent runs
// smokeCommand; a failure is a journal note, a fix worker in the root gets it (same round limit),
// and if it still fails the run stops before the next wave.
//
// share: before the first wave an agent checks that the root is on plan/<plan> with no change
// outside agent_plans/ (if not, the run falls back to inherit and says why in the notes; it never
// creates the branch nor stashes). Each task gets a worktree <worktrees>/<ID> on the branch
// wf/<plan>/<ID>, cut from plan/<plan> by an agent; the worker writes code and commits there, and
// reads and writes the plan only in the plan folder of the root. After the wave, one agent
// cherry-picks the commits of each completed task into the root, in the order the workers ended,
// and only then closes the task (the worker leaves it in progress); after each pick a plugin
// script rewrites the worktree hash in the log of the task to the one of the plan branch; a conflict is aborted, the
// task stays in progress and waits for the owner with its branch kept, and its dependents stay
// out of the waves. Nothing in the workflow removes a worktree or a branch.
// A check of the Done when that the worker could not prove in its worktree (the dependencies are
// installed in the root only, the command runs over the current folder) is not an owner
// boundary: the worker returns COMPLETED with the command in rootChecks, and after the
// integration an agent runs it in the root, marks the items left and closes the task. A check
// that fails gets a fix worker in the root (same round limit); still failing, the task stays in
// progress with its commits integrated, and the owner gets the command, never a cherry-pick.
//
// pause: a worker that reports CONTRACT-BREAK gets, as soon as it ends and while the others still
// run, an agent that adds the fix to the Blocked by of the tasks in progress that depend on the
// contract (by the edges and by the worker's list), writes the line of agent_plans/<plan>/.pause
// (which the plugin hook turns into a pause warning for every worker) and creates a review
// subtask for each done one. A paused task that ends is neither relaunched nor stopped. When the
// fix leaves the summary (done, and in share integrated), an agent rebases the worktrees of the
// paused tasks (share), removes the line and the tasks are relaunched with the commit of the fix;
// this relaunch does not spend the escalation to senior. A request in OUTSIDE-OWNS becomes a
// subtask of the task that owns the path (or of the assembly task); a worker that did not
// complete waits for it the same way, without a line in .pause.
// unstick: a wave with nothing to launch and a blocker cycle among the open tasks gets an agent that
// cuts one edge of each cycle (a subtask waiting on its own parent first), and the wave reads again;
// a cycle with no such edge goes to the owner.
//
// Everything above the loop marker is pure (no agent call), so the tests run it alone.

const MODELS = { junior: '{{AGENT_TIER_JUNIOR}}', mid: '{{AGENT_TIER_MID}}', senior: '{{AGENT_TIER_SENIOR}}' }
const WORKER_AGENT = '{{PLUGIN_NAME}}:worker'
const PACKAGE_LANGUAGE = '{{PACKAGE_LANGUAGE}}'
const RESULTS = ['COMPLETED', 'INTERRUPTED', 'BLOCKED', 'WAITING-ON-OWNER']
const LABELS = ['RESULT', 'TASK', 'DONE', 'AUTOPILOT-DECISIONS', 'SURPRISES', 'COMMITS', 'SUBTASKS', 'CANCELLED',
  'CONTRACT-BREAK', 'OUTSIDE-OWNS', 'WAITING-ON-OWNER', 'NEXT-STEP']
const EMPTY = ['', '—', '-', '--', 'none']

// The sentence of {{RESUME}} on a relaunch, in the language of WORKER.md (the package language).
const RESUME_TEXT = {
  'pt-BR': 'Esta é uma retomada: o `## Log` já tem sessões; continue pelo último `Next step:` dele.',
  en: 'This is a resume: the `## Log` already has sessions; continue from its last `Next step:`.'
}

// The sentence added to {{RESUME}} when a paused task is relaunched, in the package language:
// contract, after the fix of a contract break; outside, after the subtask a request outside the
// Owns of the task got. {hash}, {fix} and {files} are filled by resumeSentence.
const PAUSE_TEXT = {
  'pt-BR': {
    contract: 'O contrato mudou no commit {hash} (fix {fix}): releia {files} antes de seguir o `Next step:`.',
    outside: 'A mudança pedida fora do seu `Owns:` entrou no commit {hash} ({fix}): releia {files} antes de seguir o `Next step:`.'
  },
  en: {
    contract: 'The contract changed in commit {hash} (fix {fix}): reread {files} before following the `Next step:`.',
    outside: 'The change asked outside your `Owns:` landed in commit {hash} ({fix}): reread {files} before following the `Next step:`.'
  }
}

// The journal lines of JOURNAL.md, in the language of the plan.
const JOURNAL = {
  'pt-BR': {
    tier: 'Nível', done: 'Feito', decisions: 'Decisões [autopilot]', waiting: 'Espera do dono', commits: 'Commits',
    cancelled: 'Canceladas', surprises: 'Imprevistos', escalation: 'Escalada', escalated: 'escalou de',
    conflict: 'resolver conflito e integrar',
    review: 'Revisão', findings: 'Achados', fixes: 'Correções', round: 'rodada',
    phaseReview: 'Revisão de fase', smoke: 'Regressão nos testes de fumaça',
    approved: 'aprovado', approvedAfter: 'aprovado após {n} rodada(s) de correção', rejected: 'rejeitado após {n} rodada(s)',
    reviewError: 'erro do revisor', waitingReview: 'revisar pendências apontadas pelo revisor em',
    waitingPhase: 'revisar pendências da fase {dir}', waitingRegression: 'investigar regressão após integrar',
    smokeFixed: 'corrigida na rodada', noAnswer: 'sem resposta',
    dest: { relaunch: 'relançar', subtask: 'subtask', journal: 'diário' }
  },
  en: {
    tier: 'Tier', done: 'Done', decisions: 'Decisions [autopilot]', waiting: 'Waiting on owner', commits: 'Commits',
    cancelled: 'Cancelled', surprises: 'Surprises', escalation: 'Escalation', escalated: 'escalated from',
    conflict: 'resolve conflict and integrate',
    review: 'Review', findings: 'Findings', fixes: 'Fixes', round: 'round',
    phaseReview: 'Phase review', smoke: 'Smoke test regression',
    approved: 'approved', approvedAfter: 'approved after {n} fix round(s)', rejected: 'rejected after {n} round(s)',
    reviewError: 'reviewer error', waitingReview: 'resolve reviewer findings on',
    waitingPhase: 'resolve phase {dir} review findings', waitingRegression: 'investigate regression after integrating',
    smokeFixed: 'fixed in round', noAnswer: 'no answer',
    dest: { relaunch: 'relaunch', subtask: 'subtask', journal: 'journal' }
  }
}

const REVIEW_MODES = ['off', 'phase', 'task']
const DESTINATIONS = ['relaunch', 'subtask', 'journal']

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
    contractBreak: { type: 'string' },
    outsideOwns: { type: 'array', items: { type: 'string' } },
    waitingOnOwner: { type: 'string' },
    nextStep: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } },
    reportText: { type: 'string' }
  },
  required: ['result', 'task', 'done', 'autopilotDecisions', 'surprises', 'commits', 'subtasks', 'cancelled',
    'contractBreak', 'outsideOwns', 'waitingOnOwner', 'nextStep', 'refusedCommands', 'reportText']
}

const READER_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'object' },
    time: { type: 'string' },
    window: { type: 'string' },
    tokens: { type: 'object' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['summary', 'time', 'window', 'tokens', 'refusedCommands']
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

// share: the worker also returns the branch it committed on and the checks of its Done when that
// only run in the root (one command line each), which the workflow runs after the integration.
const SHARE_REPORT_SCHEMA = {
  type: 'object',
  properties: { ...REPORT_SCHEMA.properties, branch: { type: 'string' }, rootChecks: { type: 'array', items: { type: 'string' } } },
  required: [...REPORT_SCHEMA.required, 'branch', 'rootChecks']
}

const PRECONDITION_SCHEMA = {
  type: 'object',
  properties: {
    head: { type: 'string' },
    status: { type: 'string' },
    printedNothing: { type: 'boolean' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['head', 'status', 'printedNothing', 'refusedCommands']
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
          error: { type: 'string' },
          closed: { type: 'boolean' },
          closeOutput: { type: 'string' }
        },
        required: ['id', 'uncommitted', 'hashes', 'picked', 'conflict', 'conflictFiles', 'error', 'closed', 'closeOutput']
      }
    },
    rootStatus: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['tasks', 'rootStatus', 'refusedCommands']
}

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    approved: { type: 'boolean' },
    summary: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          task: { type: 'string' },
          text: { type: 'string' },
          destination: { type: 'string', enum: DESTINATIONS },
          subtask: { type: 'string' }
        },
        required: ['task', 'text', 'destination', 'subtask']
      }
    },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['approved', 'summary', 'findings', 'refusedCommands']
}

const FIX_SCHEMA = {
  type: 'object',
  properties: {
    result: { type: 'string', enum: ['FIXED', 'NOT-FIXED'] },
    done: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    surprises: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['result', 'done', 'commits', 'surprises', 'refusedCommands']
}

const SHARE_FIX_SCHEMA = {
  type: 'object',
  properties: { ...FIX_SCHEMA.properties, branch: { type: 'string' } },
  required: [...FIX_SCHEMA.required, 'branch']
}

const ROOT_CHECK_SCHEMA = {
  type: 'object',
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { command: { type: 'string' }, passed: { type: 'boolean' }, output: { type: 'string' } },
        required: ['command', 'passed', 'output']
      }
    },
    closed: { type: 'boolean' },
    closeOutput: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['checks', 'closed', 'closeOutput', 'refusedCommands']
}

const SMOKE_SCHEMA = {
  type: 'object',
  properties: { passed: { type: 'boolean' }, output: { type: 'string' }, refusedCommands: { type: 'array', items: { type: 'string' } } },
  required: ['passed', 'output', 'refusedCommands']
}

// The pause agent: each task it looked at and what it did. action: paused (in progress, the fix
// added to its Blocked by and to the line of .pause), reverify (done, a review subtask created),
// none (anything else).
const PAUSE_SCHEMA = {
  type: 'object',
  properties: {
    fixFile: { type: 'string' },
    affected: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: { type: 'string' },
          action: { type: 'string', enum: ['paused', 'reverify', 'none'] },
          subtask: { type: 'string' }
        },
        required: ['id', 'status', 'action', 'subtask']
      }
    },
    pauseLine: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['fixFile', 'affected', 'pauseLine', 'refusedCommands']
}

const REVERIFY_SCHEMA = {
  type: 'object',
  properties: {
    subtask: { type: 'string' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['subtask', 'refusedCommands']
}

const UNPAUSE_SCHEMA = {
  type: 'object',
  properties: {
    fixStatus: { type: 'string' },
    hashes: { type: 'array', items: { type: 'string' } },
    files: { type: 'array', items: { type: 'string' } },
    rebases: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, rebased: { type: 'boolean' }, conflictFiles: { type: 'array', items: { type: 'string' } }, output: { type: 'string' } },
        required: ['id', 'rebased', 'conflictFiles', 'output']
      }
    },
    removed: { type: 'boolean' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['fixStatus', 'hashes', 'files', 'rebases', 'removed', 'refusedCommands']
}

const OUTSIDE_SCHEMA = {
  type: 'object',
  properties: {
    requests: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          request: { type: 'string' },
          owner: { type: 'string' },
          subtask: { type: 'string' },
          file: { type: 'string' },
          why: { type: 'string' }
        },
        required: ['request', 'owner', 'subtask', 'file', 'why']
      }
    },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['requests', 'refusedCommands']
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
  const given = (v) => v !== undefined && v !== null
  if (given(x.reviewMode) && !REVIEW_MODES.includes(x.reviewMode)) problems.push('args.reviewMode must be off, phase or task, or left out')
  if (given(x.profile) && x.profile !== 'full' && x.profile !== 'lean') problems.push('args.profile must be full or lean, or left out')
  if (given(x.maxReviewRounds) && !Number.isInteger(x.maxReviewRounds)) problems.push('args.maxReviewRounds must be a whole number (0 to 2), or left out')
  if (given(x.smokeCommand) && typeof x.smokeCommand !== 'string') problems.push('args.smokeCommand must be one command line, or left out')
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
    worktrees: isText(x.worktrees) ? trimSlashes(x.worktrees) : (root ? `${root}-worktrees/${x.plan}` : null),
    // The default of the Antigravity workflow: phase in a full plan, off in a lean one.
    reviewMode: REVIEW_MODES.includes(x.reviewMode) ? x.reviewMode : (x.profile === 'lean' ? 'off' : 'phase'),
    maxReviewRounds: Number.isInteger(x.maxReviewRounds) ? Math.max(0, Math.min(2, x.maxReviewRounds)) : 1,
    smokeCommand: isText(x.smokeCommand) ? x.smokeCommand.trim() : null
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
  // A task waiting for its cherry-pick (a conflict) is not in the plan branch: in share it stays
  // in progress, and a held task of a phase fix is done in its header. Its dependents stay out.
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
// decision the run launches, or a task held by a conflict or an open review (not in the plan
// branch). The phase reviewer runs when this turns false.
function isPhaseRunnable(summary, phaseDir, opts) {
  if (opts.held instanceof Map) {
    for (const dir of opts.held.values()) if (dir === phaseDir) return true
  }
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
  for (const k of ['result', 'task', 'done', 'surprises', 'contractBreak', 'waitingOnOwner', 'nextStep', 'reportText']) {
    if (typeof report[k] !== 'string') problems.push(`${k} is not text`)
  }
  for (const k of ['autopilotDecisions', 'commits', 'subtasks', 'cancelled', 'outsideOwns', 'refusedCommands']) {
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

// The contractBreak field of a report, "<fix ID> — affects: <IDs>": the fix and the IDs, or null
// for "—" or text without a fix. Read by plain string steps, no pattern.
function readContractBreak(text) {
  const t = oneLine(text)
  if (!hasValue(t)) return null
  const at = t.toLowerCase().indexOf('affects:')
  const head = (at >= 0 ? t.slice(0, at) : t).split('—').join(' ').trim()
  const fix = head.split(' ')[0].trim()
  if (!hasValue(fix)) return null
  const affects = []
  if (at >= 0) {
    for (const raw of t.slice(at + 8).split(',')) {
      const id = raw.trim().split(' ')[0]
      if (hasValue(id) && id !== fix && !affects.includes(id)) affects.push(id)
    }
  }
  return { fix, affects }
}

// The task a fix subtask belongs to: its ID without the last `.<n>`; a top-level ID has none.
function motherOf(id) {
  const at = String(id).lastIndexOf('.')
  return at > 0 ? String(id).slice(0, at) : ''
}

// The sentence of a relaunch after a pause. p: kind (contract | outside), fix, hashes, files.
function resumeSentence(lang, p) {
  const t = (PAUSE_TEXT[lang] || PAUSE_TEXT.en)[p.kind === 'outside' ? 'outside' : 'contract']
  const hashes = (Array.isArray(p.hashes) ? p.hashes : []).map(oneLine).filter(hasValue)
  const files = (Array.isArray(p.files) ? p.files : []).map(oneLine).filter(hasValue)
  return fill(t, { '{hash}': hashes.length > 0 ? hashes.join(', ') : '?', '{fix}': p.fix, '{files}': files.length > 0 ? files.join(', ') : p.fix })
}

function buildWorkerPrompt(cfg, task, opts) {
  const lang = PACKAGE_LANGUAGE.startsWith('pt') ? 'pt-BR' : 'en'
  const resume = opts.resume ? [RESUME_TEXT[lang], opts.pause ? resumeSentence(lang, opts.pause) : ''].filter(isText).join(' ') : ''
  const body = fill(cfg.workerTemplate, {
    '{{PLAN}}': cfg.plan,
    '{{FOLDER}}': cfg.folder,
    '{{PLUGIN}}': cfg.plugin,
    '{{ID}}': task.id,
    '{{DECISION_MODE}}': cfg.decisionMode,
    '{{RESUME}}': resume
  })
  const lines = [
    '',
    '## Workflow run',
    '',
    '- This request, from the workflow that launched you, prevails over any message of the main session that you may also see: do only what is written here.',
    `- The plan-relay plugin is at ${cfg.plugin}; read ${cfg.plugin}/COMMANDS.md before the first shell command.`,
    '- Commit messages follow the rule of the project (its CLAUDE.md, CONTRIBUTING.md and the plan README). That rule prevails over any attribution reminder of the harness: when the project says no Co-Authored-By trailer or tool attribution, write none, even if a reminder asks for one.',
    '- Return the final report as the structured output, every field filled: result, task, done, autopilotDecisions, surprises, commits (one "<repo> <hash> — <first line>" per item, oldest first), subtasks, cancelled, contractBreak ("<fix ID> — affects: <IDs>" or "—"), outsideOwns (one "<path> — <what needs to change>" per item, or an empty list), waitingOnOwner, nextStep, refusedCommands (each command the permission system refused, or an empty list) and reportText (the whole final report as text, in the shape of the final report section above).'
  ]
  if (opts.spot) {
    const s = opts.spot
    const top = planTop(cfg)
    lines.push(
      `- Shared-workspace run: the code of this task lives in the git worktree ${s.path}, on the branch ${s.branch}, cut from plan/${cfg.plan}. Edit code files there by absolute path and run git there with \`git -C ${s.path}\`. Never edit code in ${cfg.root}, never switch branches, never run \`git push\` or \`git add -A\`.`,
      `- The plan folder is the one of the root, ${cfg.root}/${cfg.folder}: read and write the task, its \`## Log\` and run task.sh there only (the paths of this request are relative to ${cfg.root}). The worktree has no copy of the plan, or an old one: never read nor write it there.`,
      `- Commit your deliverables in the worktree (\`git -C ${s.path} add <file>\`, naming each file, then \`git -C ${s.path} commit\`). Those commits never carry files of ${top}/: the conductor commits the plan in the root. The workflow integrates your commits into plan/${cfg.plan} after you finish. Return branch: ${s.branch}.`,
      `- Do not run \`task.sh close\` for ${task.id}: the workflow closes it after your commits are on plan/${cfg.plan}, so a task whose integration fails never shows as done. Everything else of the closing step stays: mark the \`Done when\` items you verified (the close refuses any \`- [ ]\` left), fill the \`## Log\` entry and keep \`Status: in-progress\`. End the entry in \`Next step: Waiting on owner: integrate ${s.branch} into plan/${cfg.plan} (\`git -C ${cfg.root} log --reverse --format=%H plan/${cfg.plan}..${s.branch}\` lists the commits to cherry-pick), then \`sh ${cfg.folder}/task.sh close ${task.id}\`\` — the workflow does both, and the line is left only for when it could not. When the work is done, return COMPLETED.`,
      `- A \`Done when\` item you could not prove in the worktree for a reason of the worktree itself (dependencies installed only in ${cfg.root}, a command that runs over the current folder, the task ID in the worktree path) is not an owner boundary. Do everything else, commit, leave that item \`- [ ]\` and return COMPLETED with rootChecks: the command of each such item, exactly as it runs from ${cfg.root}, one command line per item. After integrating your commits the workflow runs them there, marks the items left and closes the task, and a command that fails gets a fix worker. Every item you leave \`- [ ]\` needs its command in rootChecks; with every item proven, rootChecks is an empty list. Never return BLOCKED or WAITING-ON-OWNER to have someone integrate, cherry-pick or run a check: that is the workflow's work. The owner boundary is only what the owner alone can give (a decision, an access, a secret).`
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
    'Return: head, the output of the first command; status, the output of the second, copied line by line and unchanged — ' +
      'an empty string when it printed nothing, never a description of the output; ' +
      'printedNothing, true when the second command printed nothing; ' +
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

// A git status --porcelain line: two status letters (or spaces), a space, then the path.
const PORCELAIN_CODES = ' MTADRCU?!'
function isPorcelainLine(line) {
  return line.length > 3 && PORCELAIN_CODES.includes(line[0]) && PORCELAIN_CODES.includes(line[1]) && line[2] === ' '
}

// _check_share_preconditions: the root on plan/<plan>, no change outside the plan top folder.
// The agent may describe an empty output in words (it follows the user's language rules): a line
// that is not porcelain counts only when printedNothing is false, and then as unreadable, never as
// a change. A porcelain line always counts, whatever printedNothing says.
function judgePreconditions(answer, cfg) {
  if (!answer || !isText(answer.head) || typeof answer.status !== 'string') {
    return { ok: false, reason: 'the precondition check gave no answer' }
  }
  const head = answer.head.trim()
  const want = `plan/${cfg.plan}`
  if (head !== want) return { ok: false, reason: `the root is on ${head}, not on ${want}` }
  const lines = statusLines(answer.status)
  const unreadable = lines.filter((l) => !isPorcelainLine(l))
  if (unreadable.length > 0 && answer.printedNothing !== true) {
    return { ok: false, reason: `the precondition check gave an unreadable status: ${unreadable[0].trim()}` }
  }
  const top = `${planTop(cfg)}/`
  const dirty = lines.filter(isPorcelainLine).map(porcelainPath).filter((p) => p !== '' && !p.startsWith(top))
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

// items: { id, path, branch, integrate, close, file }, in the order the workers ended. close: the
// task is closed with task.sh after a clean integration (a wave item with no check left for the
// root, not a fix). file: the task file, whose log cites the worktree hashes until each pick.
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
        `  - When it exits 0: \`git -C ${r} log -1 --format=%h%x20%s\`, and add its output to picked.${it.file ? ` Then \`sh ${cfg.plugin}/scripts/integrated.sh commit ${r} ${cfg.folder}/${it.file} <hash>\`, whatever it prints: it makes the task log cite the new hash.` : ''}`,
        `  - When it fails: \`git -C ${r} diff --name-only --diff-filter=U\` (its lines are conflictFiles), then \`git -C ${r} cherry-pick --abort\`; set conflict to true and error to the message of the failed cherry-pick, skip the remaining hashes of this task${it.close ? ' and its close' : ''} and go on to the next task.`
      )
      if (it.close) {
        lines.push(`- Only when no cherry-pick of this task failed (also when it had no hash): \`sh ${cfg.folder}/task.sh close ${it.id}\` — closed is true when it exits 0, and closeOutput is what it printed.`)
      }
    } else {
      lines.push('- Nothing else for this task: hashes and picked are empty lists.')
    }
    if (!it.close) lines.push('- No close for this task: closed is false and closeOutput is empty.')
    lines.push('')
  }
  lines.push(
    `At the end: \`git -C ${r} status --porcelain\` — its output is rootStatus.`,
    '',
    'Return tasks, one item per task in the same order: id, uncommitted, hashes, picked, conflict (false unless a cherry-pick failed), conflictFiles, error (empty when none), closed and closeOutput; ' +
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
// uncommitted (integrated, but the worktree has changes) | unclosed (integrated, but task.sh close
// did not close it) | unverified (integrated, but a check that only runs in the root still fails) | kept (not integrated: the task stopped or waits for a relaunch). hold keeps the dependents out of the waves; removable tells the
// conductor it may remove the worktree and the branch; anything else is recorded.
function integrationOutcome(item, got, cfg, lang, reported) {
  const s = JOURNAL[lang] || JOURNAL.en
  const out = { state: 'kept', removable: false, hold: false, uncommitted: false, picked: [], conflictFiles: [], error: '', waiting: '', surprise: '' }
  const notes = []
  if (!got || typeof got !== 'object') {
    out.state = item.integrate ? 'unknown' : 'kept'
    out.hold = item.integrate
    const close = item.close ? `, then sh ${cfg.folder}/task.sh close ${item.taskId || item.id}` : ''
    out.waiting = item.integrate ? `integrate ${item.branch} into plan/${cfg.plan} by hand${close}: the integration gave no answer for it` : ''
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
      out.error = oneLine(got.error)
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
  // share: the integration closes the task. Integrated but not closed, it stays in progress and
  // waits for the owner, its dependents held, like a conflict.
  if (item.close && item.integrate && !out.hold && got.closed !== true) {
    const why = oneLine(got.closeOutput) || 'no output'
    const id = item.taskId || item.id
    out.state = 'unclosed'
    out.hold = true
    out.waiting = `close ${id} by hand: sh ${cfg.folder}/task.sh close ${id} (it did not close after the integration: ${why})`
    notes.push(`integrated, but task.sh close ${id} did not close it: ${why}`)
  }
  out.removable = out.state === 'integrated' || out.state === 'nothing'
  out.surprise = notes.join('; ')
  return out
}

function buildReaderPrompt(cfg, opts) {
  const cmds = [`sh ${cfg.folder}/map.sh`, `sh ${cfg.plugin}/scripts/summary.sh ${cfg.folder}`, 'date +%H:%M',
    `sh ${cfg.plugin}/scripts/workflow-tokens.sh --read ${cfg.folder}`]
  if (opts.window) cmds.push(`sh ${cfg.plugin}/scripts/window.sh --read ${cfg.window}`)
  return [
    'Run each of these commands exactly as written, one per Bash call, in this order, and nothing else:',
    '',
    ...cmds.map((c) => `- \`${c}\``),
    '',
    'Return: summary, the JSON object that summary.sh printed, unchanged; time, the output of date; ' +
      'tokens, the JSON object that workflow-tokens.sh printed, unchanged (an empty object if it printed none); ' +
      `window, ${opts.window ? 'the line that window.sh printed' : 'an empty string'}; refusedCommands, each command the permission system refused (an empty list if none).`
  ].join('\n')
}

// The claim of a run writes `Worker: pending` in the task's `## Log` (`--run`), which the
// SubagentStop hook swaps for the worker. task.sh knows the option from scripts_version 27 on;
// an older plan refuses it with the usage line, so its claims go without it.
function claimsRun(summary) {
  return !!summary && typeof summary.scripts_version === 'number' && summary.scripts_version >= 27
}

function buildClaimPrompt(cfg, ids, opts = {}) {
  const run = opts.run === true ? ' --run' : ''
  return [
    'Run each of these commands exactly as written, one per Bash call, and nothing else:',
    '',
    ...ids.map((id) => `- \`sh ${cfg.folder}/task.sh claim ${id}${run}\``),
    '',
    'Return claims, one item per command: id (the task ID), claimed (true when the command exited 0) and output (what it printed); ' +
      'and refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

function list(values) {
  const v = (Array.isArray(values) ? values : []).map(oneLine).filter(hasValue)
  return v.length > 0 ? v.join('; ') : '—'
}

// The journal reader splits a decisions line at each [autopilot] marker, so every decision carries one.
const DECISION_MARKER = '[autopilot]'
function markDecision(d) {
  const text = oneLine(d)
  return !hasValue(text) || text.toLowerCase().startsWith(DECISION_MARKER) ? text : `${DECISION_MARKER} ${text}`
}

function renderEntry(e, lang) {
  const s = JOURNAL[lang] || JOURNAL.en
  const or = (v) => (hasValue(oneLine(v)) ? oneLine(v) : '—')
  return [
    `### ${e.time} ${e.id} - ${e.result}`,
    `- ${s.tier}: ${e.tier} (${e.model})`,
    // Only with a count: the run summary shows "—" for an entry without the line, never 0.
    ...(isTokenCount(e.tokens) ? [`- Tokens: ${e.tokens}`] : []),
    `- ${s.done}: ${or(e.done)}`,
    `- ${s.decisions}: ${list((Array.isArray(e.decisions) ? e.decisions : []).map(markDecision))}`,
    `- ${s.waiting}: ${or(e.waiting)}`,
    `- ${s.commits}: ${list(e.commits)}`,
    `- ${s.cancelled}: ${list(e.cancelled)}`,
    `- ${s.surprises}: ${or(e.surprises)}`,
    `- ${s.escalation}: ${or(e.escalation)}`,
    // Only with a task review: the line is free text, as Tier and Escalation are.
    ...(hasValue(oneLine(e.review)) ? [`- ${s.review}: ${oneLine(e.review)}`] : [])
  ].join('\n')
}

// A review or smoke note of the journal: a #### heading (never a task entry) and its lines.
function renderNote(n, lang) {
  return [`#### ${n.time} ${n.heading}`, ...n.lines.map((l) => `- ${l}`)].join('\n')
}

function renderBlock(b, lang) { return b.kind === 'note' ? renderNote(b, lang) : renderEntry(b, lang) }

function isTokenCount(n) { return Number.isSafeInteger(n) && n > 0 }

// The tokens of the run, per entry. totals: the object workflow-tokens.sh --read printed (task ID
// → tokens of every workflow agent that named it, in every run of the plan); seen: what an earlier
// read already gave each task (a Map, updated here). The first read only sets seen, so the runs
// before this one stay out. What a task gained since the last read goes to its last entry: the
// worker of the wave, and the fix, review, rebase and root check agents that named it after.
function assignTokens(entries, totals, seen) {
  if (!totals || typeof totals !== 'object' || Array.isArray(totals)) return
  for (const [id, value] of Object.entries(totals)) {
    if (!Number.isSafeInteger(value) || value < 0) continue
    const gained = value - (seen.get(id) || 0)
    seen.set(id, value)
    if (gained <= 0) continue
    const last = entries.filter((e) => e.kind !== 'note' && e.id === id).pop()
    if (last) last.tokens = (isTokenCount(last.tokens) ? last.tokens : 0) + gained
  }
}

function addSurprise(e, text) { e.surprises = hasValue(e.surprises) ? `${oneLine(e.surprises)}; ${text}` : text }

// Against the state read after the wave: a COMPLETED task must be gone from the summary (done),
// and a task cancelled by replacement must not be live. A mismatch is a surprise, and the task
// does not count as done.
function verifyEntries(entries, summary) {
  const live = new Map((Array.isArray(summary && summary.tasks) ? summary.tasks : []).filter((t) => t && t.id).map((t) => [t.id, t]))
  for (const e of entries) {
    if (e.kind === 'note') continue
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

// ---- review and smoke ----

function isHash(t) {
  if (t.length < 7 || t.length > 40) return false
  for (const ch of t.toLowerCase()) if (!'0123456789abcdef'.includes(ch)) return false
  return true
}

// The commit hashes of journal lines ("<repo> <hash> — <subject>" or "<hash> <subject>"): the
// first hex token of each line, once.
function hashesOf(lines) {
  const out = []
  for (const l of Array.isArray(lines) ? lines : []) {
    const h = oneLine(l).split(' ').find(isHash)
    if (h && !out.includes(h)) out.push(h)
  }
  return out
}

// The lines picked by the integration are "<hash> <subject>", from git log -1 --format=%h%x20%s.
function pickedHashes(lines) {
  return (Array.isArray(lines) ? lines : []).map((l) => oneLine(l).split(' ')[0]).filter(isText)
}

// The reviewer answer, checked: a known destination (else journal), a relaunch only for a task
// under review, a subtask only with the ID created. Approved means no finding left to relaunch.
function judgeReview(answer, ids) {
  if (!answer || typeof answer !== 'object' || typeof answer.approved !== 'boolean' || !Array.isArray(answer.findings)) {
    return { ok: false, approved: false, summary: '', findings: [], relaunch: [], error: 'the reviewer gave no answer' }
  }
  const findings = []
  for (const f of answer.findings) {
    if (!f || typeof f !== 'object' || !isText(f.text)) continue
    const task = oneLine(f.task).split(' ')[0]
    const subtask = oneLine(f.subtask).split(' ')[0]
    let destination = DESTINATIONS.includes(f.destination) ? f.destination : 'journal'
    let text = oneLine(f.text)
    if (destination === 'relaunch' && !ids.includes(task)) {
      destination = 'journal'
      text = `${text} (not relaunched: ${task || 'no task'} is not under review)`
    }
    if (destination === 'subtask' && !hasValue(subtask)) {
      destination = 'journal'
      text = `${text} (no subtask was created)`
    }
    findings.push({ task, text, destination, subtask: destination === 'subtask' ? subtask : '' })
  }
  const relaunch = findings.filter((f) => f.destination === 'relaunch')
  return { ok: true, approved: answer.approved === true && relaunch.length === 0, summary: oneLine(answer.summary), findings, relaunch, error: '' }
}

function verdictText(lang, v, rounds) {
  const s = JOURNAL[lang] || JOURNAL.en
  if (!v.ok) return `${s.reviewError}: ${v.error}`
  const summary = v.summary || '—'
  const n = { '{n}': String(rounds) }
  if (v.approved) return rounds > 0 ? `${fill(s.approvedAfter, n)} (${summary})` : `${s.approved} (${summary})`
  return `${fill(s.rejected, n)}: ${summary}`
}

function findingText(lang, f) {
  const s = JOURNAL[lang] || JOURNAL.en
  const round = f.round > 0 ? `(${s.round} ${f.round}) ` : ''
  return `${round}${f.task || '—'} → ${s.dest[f.destination]}${f.subtask ? ` ${f.subtask}` : ''}: ${f.text}`
}

function fixText(lang, fx) {
  const s = JOURNAL[lang] || JOURNAL.en
  const what = fx.answer ? `${oneLine(fx.answer.result)} — ${oneLine(fx.answer.done) || '—'}` : s.noAnswer
  return `${s.round} ${fx.round} ${fx.id}: ${what}`
}

function gitAt(cfg) { return cfg.root ? `git -C ${cfg.root}` : 'git' }

// scope: kind (phase | task), dir and title (phase), items ({ id, file, done, commits }), spot
// (task in share: the worker branch, not integrated yet), round, roundsLeft, previous (the
// findings and fixes of the round before). The reviewer reads the changes by itself, starting
// from the stat: the prompt carries no diff, so a large phase still fits.
function buildReviewerPrompt(cfg, scope) {
  const g = gitAt(cfg)
  const lines = [
    `You are the reviewer of the autopilot workflow of the plan ${cfg.plan} (folder ${cfg.folder}). You are not a task of the plan, and not its \`review\` task: you review what the workers of this run delivered and give each finding a destination. Nobody answers questions during the run.`,
    '',
    '## What you review',
    ''
  ]
  const itemLine = (it) => `- ${it.id} (${cfg.folder}/${it.file}): ${oneLine(it.done) || '—'} — commits: ${it.commits.length > 0 ? it.commits.join(', ') : 'none'}`
  if (scope.kind === 'phase') {
    lines.push(`The phase ${scope.dir} (${scope.title || scope.dir}): every task of it that this run completed.`, ...scope.items.map(itemLine))
  } else {
    lines.push(`The task ${scope.items[0].id}, just completed.`, itemLine(scope.items[0]))
    if (scope.spot) lines.push(`Its commits are on the branch ${scope.spot.branch} (worktree ${scope.spot.path}) and are not integrated into plan/${cfg.plan} yet.`)
  }
  lines.push(
    '',
    '## How',
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call.`,
    `2. Read ${cfg.folder}/README.md (the conventions of the plan) and each task file above: its deliverables, its \`## Done when\` and its \`## Log\`.`,
    '3. Read the changes yourself, with read-only commands, one per Bash call:'
  )
  if (scope.spot) {
    lines.push(
      `   - \`${g} log --reverse --format=%h%x20%s plan/${cfg.plan}..${scope.spot.branch}\``,
      `   - \`${g} diff --stat plan/${cfg.plan}...${scope.spot.branch}\``,
      `   - then \`${g} diff plan/${cfg.plan}...${scope.spot.branch} -- <file>\` only for the files you need, or Read them in ${scope.spot.path}.`
    )
  } else {
    for (const it of scope.items) for (const h of it.commits) lines.push(`   - \`${g} show --stat ${h}\``)
    lines.push(`   - then \`${g} show <hash> -- <file>\` only for the files you need, or Read them. A task without commits: read the files it names.`)
  }
  lines.push(
    '4. Check that each `## Done when` item is really met by what was delivered (not only ticked), that the conventions of the README hold, and that the tests the task asks for exist and were run.'
  )
  if (scope.previous) {
    lines.push('', `## Round ${scope.round}: what was fixed`, '', 'The previous review found:')
    for (const f of scope.previous.findings) lines.push(`- ${f.task} → ${f.destination}: ${f.text}`)
    lines.push('Then a fix worker ran:')
    for (const fx of scope.previous.fixes) lines.push(`- ${fx.id}: ${fx.answer ? `${oneLine(fx.answer.result)} — ${oneLine(fx.answer.done)}` : 'no answer'}`)
    lines.push('Check again: return only the findings still open and the new ones.')
  }
  lines.push(
    '',
    '## Destinations of a finding',
    '',
    `- relaunch: the task gets a fix worker with your finding in its prompt (${scope.roundsLeft} round(s) left${scope.roundsLeft > 0 ? '' : ': a relaunch now goes to the owner'}). For a gap inside the scope of the task: a \`## Done when\` item not met, a broken or missing test, a convention broken.`,
    `- subtask: work outside the scope of the task and larger than an adjustment. Create it yourself, as the "Subtasks" section of ${cfg.folder}/README.md says (a new file from _template.md with \`Status: ready\`, full content, its edges, then map.sh), and give its ID.`,
    '- journal: only recorded in the run journal (a remark, a risk, a detail that needs no work now).',
    '',
    '## You may not',
    '',
    '- edit code or any file other than the new subtask and what map.sh writes, nor commit;',
    '- cancel a task, except by replacement exactly as the plan README says; give up or reopen a task (`task.sh giveup`, `task.sh reopen`); change a `Status:` line other than through task.sh; claim or close a task;',
    '- run `git push`, switch branches, or any git command that writes.',
    '',
    '## Answer',
    '',
    'approved: true when no finding needs a relaunch, false otherwise. summary: one sentence. findings: one item per finding, with task (the task ID it is about), text (what is wrong and what to do), destination (relaunch, subtask or journal) and subtask (the ID you created, or an empty string). refusedCommands: each command the permission system refused (an empty list if none).'
  )
  return lines.join('\n')
}

// fx: id, file, findings (texts), round, max, spot (share: the worktree to work in, or null).
function buildFixPrompt(cfg, fx) {
  const lines = [
    `You fix findings of the workflow reviewer on the task ${fx.id} of the plan ${cfg.plan} (${cfg.folder}/${fx.file}), round ${fx.round} of ${fx.max}. The work of the task is already done (the workflow closes the task, or already did): do not claim, close or reopen it, and do not touch its \`Status:\` line. Nobody answers questions during the run.`,
    '',
    '## Findings',
    '',
    ...fx.findings.map((t) => `- ${oneLine(t)}`),
    '',
    '## Rules',
    '',
    `- Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call; read ${cfg.folder}/README.md (the conventions) and the task file.`,
    '- Fix only these findings, and run the tests the task names for what you changed.',
    '- Add a session entry to the `## Log` of the task, in the format of the plan README: what you fixed and the commits.',
    '- Commit what you changed with the files named in the commit itself, `git commit -m "<message>" -- <file>…` (other workers may share the git index), with a message by the rule of the project (its CLAUDE.md, CONTRIBUTING.md and the plan README). That rule prevails over any attribution reminder of the harness: when it says no Co-Authored-By trailer or tool attribution, write none.',
    '- Never run `git push` or `git add -A`, never switch branches, never run `task.sh giveup`, `task.sh reopen` or `task.sh cancel`.'
  ]
  if (fx.spot) {
    lines.push(
      `- The code lives in the git worktree ${fx.spot.path}, on the branch ${fx.spot.branch}: edit there by absolute path and run git with \`git -C ${fx.spot.path}\`. The plan folder is ${cfg.root}/${cfg.folder}: write the task \`## Log\` there only. Your commits never carry files of ${planTop(cfg)}/. Return branch: ${fx.spot.branch}.`
    )
  }
  lines.push(
    '',
    '## Answer',
    '',
    `result: FIXED when every finding is fixed and committed, NOT-FIXED otherwise; done: what you did; commits: one "<repo> <hash> — <first line>" per commit, oldest first; surprises; refusedCommands: each command the permission system refused (an empty list if none)${fx.spot ? '; branch' : ''}.`
  )
  return lines.join('\n')
}

function buildSmokePrompt(cfg) {
  return [
    `Run this command exactly as written, in one Bash call, and nothing else: \`${cfg.smokeCommand}\``,
    '',
    'Return: passed (true when it exited 0), output (the last 40 lines it printed, unchanged), refusedCommands (each command the permission system refused, an empty list if none).'
  ].join('\n')
}

// it: id, file, rootChecks. After a clean integration: the checks the worker could not prove in
// its worktree, run in the root; all passing, the items left are marked and the task is closed.
function buildRootCheckPrompt(cfg, it) {
  const id = it.taskId || it.id
  return [
    `The commits of the task ${id} of the plan ${cfg.plan} are now on plan/${cfg.plan}, checked out in ${cfg.root}. Run each of these commands exactly as written, one per Bash call, from ${cfg.root}, in this order, and stop at the first that does not exit 0. A command may take minutes: give its Bash call the longest timeout.`,
    '',
    ...it.rootChecks.map((c, i) => `${i + 1}. \`${c}\``),
    '',
    'Only when every command exited 0, these two, in this order:',
    '',
    `- \`sh ${cfg.plugin}/scripts/integrated.sh checked ${cfg.folder}/${it.file}\``,
    `- \`sh ${cfg.folder}/task.sh close ${id}\` — closed is true when it exits 0, and closeOutput is what it printed.`,
    '',
    'Run nothing else, and fix nothing: a failure is an answer. Return checks, one item per command you ran, in order: command, passed (true when it exited 0) and output (the last 40 lines it printed, unchanged); ' +
      'closed (false when the close did not run) and closeOutput (empty when it did not run); and refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// s: output, commits (the hashes the integration picked), round, max.
function buildSmokeFixPrompt(cfg, s) {
  return buildRootFixPrompt(cfg, { ...s, command: cfg.smokeCommand, what: 'The smoke test of the project' })
}

// A command that fails in the root after an integration: the smoke test, or a check of the task
// s.id that only runs there. s: command, output, commits, round, max, and what or id.
function buildRootFixPrompt(cfg, s) {
  const what = s.what || `A check of the task ${s.id} that only runs in the root`
  return [
    `${what} failed after the autopilot workflow of the plan ${cfg.plan} integrated these commits into plan/${cfg.plan}, which is checked out in ${cfg.root}: ${s.commits.length > 0 ? s.commits.join(', ') : '(none listed)'}. You fix it, round ${s.round} of ${s.max}. No other worker runs now. Nobody answers questions during the run.`,
    '',
    `Command: \`${s.command}\``,
    '',
    'Output (end):',
    '```',
    String(s.output || '').trim(),
    '```',
    '',
    '## Rules',
    '',
    `- Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call; read ${cfg.folder}/README.md (the conventions).`,
    `- Find the cause in the commits above and fix it in ${cfg.root}, by absolute path, with \`git -C ${cfg.root}\`. When the fix is not clear, revert the commit that caused it: \`git -C ${cfg.root} revert --no-edit <hash>\`.`,
    '- Run the command again to confirm.',
    '- Commit what you changed with the files named in the commit itself, `git commit -m "<message>" -- <file>…` (other workers may share the git index), with a message by the rule of the project (its CLAUDE.md, CONTRIBUTING.md and the plan README). That rule prevails over any attribution reminder of the harness: when it says no Co-Authored-By trailer or tool attribution, write none.',
    '- Never run `git push`, `git add -A`, `git reset` or a branch switch; never edit a task of the plan nor its `Status:` (the workflow writes the journal).',
    '',
    '## Answer',
    '',
    'result: FIXED when the command passes after your commits, NOT-FIXED otherwise; done: what you did; commits: one "<repo> <hash> — <first line>" per commit, oldest first; surprises; refusedCommands: each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// A cherry-pick that conflicted: a senior worker puts the branch of the task on top of the plan
// branch, in the worktree, and the integration runs again. r: id (the task), file, spot (path,
// branch), conflictFiles, error, round, max.
function buildRebasePrompt(cfg, r) {
  const w = r.spot.path
  const git = `git -C ${w}`
  const what = r.conflictFiles.length > 0 ? r.conflictFiles.join(', ') : oneLine(r.error) || (r.pause ? 'the rebase failed' : 'the cherry-pick failed')
  // r.pause (the fix ID): the task was paused by a contract break and resumes after its fix.
  const head = r.pause
    ? `The task ${r.id} of the plan ${cfg.plan} (${cfg.folder}/${r.file}) was paused until ${r.pause} reached plan/${cfg.plan}, which is checked out in ${cfg.root}. Its branch ${r.spot.branch}, in the git worktree ${w}, did not rebase onto plan/${cfg.plan} cleanly: ${what}. You put the branch on top of plan/${cfg.plan} with the work of the task whole, round ${r.round} of ${r.max}; the workflow relaunches the task after you. No other worker runs on this worktree now. Nobody answers questions during the run.`
    : `The commits of the task ${r.id} of the plan ${cfg.plan} (${cfg.folder}/${r.file}) are on the branch ${r.spot.branch}, in the git worktree ${w}. They did not apply on plan/${cfg.plan}, which is checked out in ${cfg.root} and already has the work of other tasks: ${what}. You put the branch on top of plan/${cfg.plan} with the work of the task whole, round ${r.round} of ${r.max}; the workflow integrates it again after you. No other worker runs now. Nobody answers questions during the run.`
  const rebase = r.pause
    ? `3. \`${git} rebase --autostash plan/${cfg.plan}\` (the paused worker may have left changes uncommitted: the autostash keeps them).`
    : `3. \`${git} rebase plan/${cfg.plan}\`. When it refuses to start (uncommitted changes in the worktree), return NOT-FIXED saying so.`
  return [
    head,
    '',
    '## Steps',
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call; read ${cfg.folder}/README.md (the conventions) and the task file: its goal, its deliverables and the tests it names.`,
    `2. \`${git} log --reverse --format=%H%x20%s plan/${cfg.plan}..${r.spot.branch}\` — keep the list: the hashes before.`,
    rebase,
    `4. At each stop, read both sides of every file in conflict (\`${git} diff\`, \`${git} log -3 plan/${cfg.plan} -- <file>\`) and write the result that keeps both intentions: what plan/${cfg.plan} brought from the other tasks and what this task set out to do. Never take one side whole only to make the conflict go away. Then \`${git} add <file>\`, naming each file, and \`${git} -c core.editor=true rebase --continue\`.`,
    `5. When the two sides want things that cannot both stand (a choice only the owner can make): \`${git} rebase --abort\` and return NOT-FIXED, with the two intentions and the files in surprises.`,
    `6. After the rebase, run in the worktree the tests the task names for what the conflict touched (by the folder option of the tool, as COMMANDS.md says). Fix what the rebase broke and commit it there, \`${git} commit -m "<message>" -- <file>…\`, with a message by the rule of the project (its CLAUDE.md, CONTRIBUTING.md and the plan README). That rule prevails over any attribution reminder of the harness: when it says no Co-Authored-By trailer or tool attribution, write none.`,
    `7. Run the command of step 2 again. For each commit whose hash changed: \`sh ${cfg.plugin}/scripts/integrated.sh commit ${cfg.root} ${cfg.folder}/${r.file} <old hash> <new hash>\`, from ${cfg.root}, whatever it prints: it makes the task log cite the new hash.`,
    `8. Add one line to the \`Surprises\` of the last session entry of the task \`## Log\`, in ${cfg.root}/${cfg.folder}/${r.file}: the files that did not apply and how you joined the two sides.`,
    '',
    '## Rules',
    '',
    `- Never edit code in ${cfg.root} and never run a git command that changes it there: the worktree is the only place you change. The plan folder is the one of ${cfg.root}; your commits never carry files of ${planTop(cfg)}/.`,
    '- Never run `git push`, `git add -A`, `git reset --hard` or a branch switch; never run task.sh, and do not touch the `Status:` line of the task.',
    '',
    '## Answer',
    '',
    `result: FIXED when ${r.spot.branch} is on top of plan/${cfg.plan} with nothing left to resolve and the tests of step 6 pass, NOT-FIXED otherwise; done: what you did; commits: one "<repo> <hash> — <first line>" per commit of the branch after the rebase, oldest first; surprises; refusedCommands: each command the permission system refused (an empty list if none).`
  ].join('\n')
}

// ---- pause: a contract break or a request outside Owns ----

const PLAN_WRITER_RULES = [
  '- Nobody answers questions during the run. A pause warning from the plugin hook does not concern you: you are not a worker of a task.',
  '- Change only the plan files named in the steps, never code nor the `Status:` line of an existing task; never run git, task.sh claim, close, cancel, giveup or reopen.',
  '- Write files with the Read, Edit and Write tools, never by shell redirection.'
]

// The review subtask of a task the fix reaches after it is done. It is blocked by the task too, which
// gives map.sh the path it asks for between two tasks that share globs, and takes the Owns of the
// task: a done task holds no file, so the subtask collides with nothing and may fix what it finds.
// id: the task ID, or the placeholder <ID> in a list of steps.
function reverifySpec(id, fix) {
  return `create its subtask \`${id}.<n>\` (the next free n) by the «Subtasks» section: \`Type: review\`, \`Status: ready\`, \`Blocked by: ${fix}, ${id}\`, the \`Owns:\` line of ${id} copied as it is when it has one, the \`Tier:\` by «Tiers», the \`Size:\` by «Sizes», the \`Role: verify\` when the plan has \`Role:\` headers, title «reverify ${id} against the fix ${fix}» («reverificar ${id} contra o fix ${fix}» in a pt-BR plan), and a body that says what of the task to check again against the fix.`
}

// map.sh refuses two tasks whose Owns overlap with no path of Blocked by between them: a later task
// built on the reverified one (blocked by it) and owning some of its files has none to the subtask.
const REVERIFY_MAP_FIX = 'When it refuses an overlap of `Owns:` between a reverify subtask you created and another task: if that task is `done`, add it to the `Blocked by:` of the subtask; otherwise remove from the `Owns:` of the subtask the globs that overlap that task (and the line, when none is left).'

// A worker reported a contract break: an agent applies the pause in the plan folder while the other
// workers still run. b: reporter, fix, mother (the task the fix belongs to, or empty), affects.
function buildPausePrompt(cfg, b) {
  const f = cfg.folder
  const named = b.affects.length > 0 ? b.affects.join(', ') : '—'
  const edges = b.mother
    ? `\`grep -l "^Blocked by:.*${b.mother}" ${f}/phase-*/*.md\` — keep only the files whose \`Blocked by:\` lists ${b.mother} as a whole item (not ${b.mother}.1 nor a longer ID): those tasks depend on the contract the fix corrects.`
    : `The fix ${b.fix} is not a subtask, so the edges add nobody: the affected are the ones the worker named.`
  return [
    `The worker of ${b.reporter}, in the plan ${cfg.plan} (${f}), found a contract break and created the fix task ${b.fix}. Its report says: \`CONTRACT-BREAK: ${b.fix} — affects: ${named}\`. You apply the pause of the run: the tasks in progress that depend on the broken contract stop until the fix closes, and the done ones get a task to check them again. Other workers of the run are still running.`,
    '',
    '## Steps',
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call. Read the sections «Header» and «Subtasks» of ${f}/README.md («Cabeçalho» and «Subtasks» in a pt-BR plan), and its «Tiers» and «Sizes» sections («Níveis» and «Faixas»); one it does not have is read in ${cfg.plugin}/template/en/README.md.`,
    `2. \`grep -l "^Status:" ${f}/phase-*/${b.fix}-*.md\` — the file of the fix; fixFile is its path relative to ${f} (\`<phase>/<file>\`).`,
    `3. ${edges}`,
    `4. The affected are the IDs the worker named united with the ones of step 3, without ${b.fix}${b.mother ? ` and ${b.mother}` : ''}. For each one, read the \`Status:\` of its file:`,
    `   - \`in-progress\`: add ${b.fix} to its \`Blocked by:\` line (Edit, that line only; \`—\` or empty becomes \`${b.fix}\`), unless it is there. action: paused.`,
    `   - \`done\`: ${reverifySpec('<ID>', b.fix)} action: reverify; subtask: the new ID.`,
    `   - \`ready\`, \`draft\` or blocked: add ${b.fix} to its \`Blocked by:\` line, unless it is there. action: none.`,
    '   - anything else (cancelled, abandoned, no file): nothing. action: none.',
    ...(b.stopped
      ? [`   The worker of ${b.reporter} stopped to wait for the fix. When ${b.reporter} is not among the affected above, add ${b.fix} to the \`Blocked by:\` line of its file (\`grep -l "^Status:" ${f}/phase-*/${b.reporter}-*.md\`), unless it is there; it gets no item in affected and no place in the line of .pause, because its worker already stopped.`]
      : []),
    `5. When at least one task is paused: the line \`${b.fix} <the paused IDs, joined by commas, no spaces> -\` goes into ${f}/.pause. Read the file (missing is fine), drop any line that starts with \`${b.fix} \`, add this one, and Write the file. pauseLine is the line written (empty when no task was paused).`,
    `6. When you created a subtask: \`sh ${f}/map.sh\`. If it refuses, fix what its message names in the subtasks you created, and run it again. ${REVERIFY_MAP_FIX}`,
    '',
    '## Rules',
    '',
    ...PLAN_WRITER_RULES,
    '',
    '## Answer',
    '',
    'fixFile; affected, one item per affected task: id, status (as read), action (paused | reverify | none) and subtask (the ID created, or empty); pauseLine; refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// A paused task whose worker completed before the fix closed: an agent gives it the review subtask
// a done task gets from the pause. r: id, fix.
function buildReverifyPrompt(cfg, r) {
  const f = cfg.folder
  return [
    `The task ${r.id} of the plan ${cfg.plan} (${f}) was paused by the fix ${r.fix} of a contract break, and its worker completed it on the contract before the fix. You give it the task that checks it again against the fix, as the pause does for a done task. Other workers of the run are still running.`,
    '',
    '## Steps',
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call. Read the sections «Header» and «Subtasks» of ${f}/README.md («Cabeçalho» and «Subtasks» in a pt-BR plan), and its «Tiers» and «Sizes» sections («Níveis» and «Faixas»); one it does not have is read in ${cfg.plugin}/template/en/README.md.`,
    `2. \`grep -l "^Status:" ${f}/phase-*/${r.id}-*.md\` — the file of ${r.id}; read its header (its \`Status:\` may still be \`in-progress\` when the run closes it at the integration).`,
    `3. For ${r.id}: ${reverifySpec(r.id, r.fix)}`,
    `4. \`sh ${f}/map.sh\`. If it refuses, fix what its message names in the subtask you created, and run it again. ${REVERIFY_MAP_FIX}`,
    '',
    '## Rules',
    '',
    ...PLAN_WRITER_RULES,
    '',
    '## Answer',
    '',
    'subtask: the ID created (empty when none); refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// The fix of a pause is no longer in the summary: an agent checks it is done, reads the files of
// its commits, rebases the worktrees of the paused tasks (share) and removes the line of .pause.
// u: fix, fixFile, hashes (known from the journal, maybe none), marker (a line in .pause), spots.
function buildUnpausePrompt(cfg, u) {
  const f = cfg.folder
  const git = gitAt(cfg)
  const lines = [
    `The task ${u.fix} of the plan ${cfg.plan} (${f}/${u.fixFile}) held other tasks paused. You end that pause. Run only the commands written here, one per Bash call.`,
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command. Then \`grep -m 1 "^Status:" ${f}/${u.fixFile}\` — fixStatus is the value after \`Status:\`. When it is not \`done\`, stop here and answer with empty lists and removed false.`,
    u.hashes.length > 0
      ? `2. hashes: ${u.hashes.join(', ')}.`
      : `2. hashes: the commit hashes cited on the \`Commits:\` lines of the \`## Log\` of ${f}/${u.fixFile} (read it with Read), oldest first.`,
    `3. For each hash: \`${git} show --name-only --format= <hash>\` — files are the paths it printed, each once, in order.`
  ]
  let n = 4
  if (u.spots.length > 0) {
    lines.push(`${n}. For each worktree below: \`git -C <path> rebase --autostash plan/${cfg.plan}\`. When it exits 0, rebased is true. When it fails: \`git -C <path> diff --name-only --diff-filter=U\` (its lines are conflictFiles), then \`git -C <path> rebase --abort\`, and rebased is false; output is what the rebase printed.`)
    for (const s of u.spots) lines.push(`   - ${s.id}: ${s.path}`)
    n += 1
  }
  if (u.marker) {
    lines.push(`${n}. Read ${f}/.pause and drop the lines whose first word is \`${u.fix}\`. When other lines are left, Write the file with them; when none is left, \`rm ${f}/.pause\`. removed is true when no line of ${u.fix} is left.`)
  } else {
    lines.push(`${n}. No marker for this pause: removed is true.`)
  }
  lines.push(
    '',
    `Never change a file${u.marker ? ' other than the marker above' : ''}; never run task.sh nor a git command other than the ones above. A pause warning from the plugin hook does not concern you.`,
    '',
    `Answer: fixStatus; hashes; files; rebases, ${u.spots.length > 0 ? 'one item per worktree above (id, rebased, conflictFiles, output)' : 'an empty list'}; removed; refusedCommands, each command the permission system refused (an empty list if none).`
  )
  return lines.join('\n')
}

// A worker asked for changes outside its Owns: an agent gives each one to the task that owns the
// path, or to the assembly task, as a subtask. o: id, file, asks, stopped (the worker did not
// complete: it waits for the subtasks).
function buildOutsidePrompt(cfg, o) {
  const f = cfg.folder
  return [
    `The worker of ${o.id} (${f}/${o.file}), in the plan ${cfg.plan}, needs changes in files outside its \`Owns:\` and did not touch them. Its requests, one per line:`,
    '',
    ...o.asks.map((a) => `- ${a}`),
    '',
    'You give each request, as a subtask, to the task that owns the path.',
    '',
    '## Steps',
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call. Read the sections «Header» and «Subtasks» of ${f}/README.md («Cabeçalho» and «Subtasks» in a pt-BR plan), and its «Tiers» and «Sizes» sections («Níveis» and «Faixas»); one it does not have is read in ${cfg.plugin}/template/en/README.md.`,
    `2. \`grep -H "^Owns:" ${f}/phase-*/*.md\`, \`grep -H "^Status:" ${f}/phase-*/*.md\` and \`grep -l "^Role: assembly" ${f}/phase-*/*.md\`.`,
    `3. For each request, the owner is the task other than ${o.id}, not cancelled nor abandoned, with a glob of its \`Owns:\` that matches the path (globs relative to the root, \`*\` and \`?\` inside one segment, \`**\` a whole segment, letters without case). With none, the task with \`Role: assembly\` (the one not done first). With neither, owner and subtask are empty and why says so.`,
    `4. Create the subtask \`<owner>.<n>\` (the next free n) by the «Subtasks» section: \`Status: ready\`, \`Type: code\`, the change asked as its goal and its \`Done when\`, \`Owns:\` the path asked (narrower than the owner), the \`Tier:\` by «Tiers», the \`Size:\` by «Sizes», the \`Role:\` of the owner when the plan has \`Role:\` headers. file is its path relative to ${f}. Its edge to the owner comes from where the owner stands, so that ${o.id} never waits, through the subtask, on a task that waits on ${o.id}:`,
    `   - the owner is \`in-progress\` and does not wait on ${o.id} (no path of \`Blocked by:\` from the owner to ${o.id}, through tasks of any status): \`Blocked by:\` the owner, whose worker may be changing those files now;`,
    `   - the owner is \`done\`: no \`Blocked by:\`;`,
    `   - otherwise (the owner has not started, or it waits on ${o.id}, as an assembly or a verification usually does): no \`Blocked by:\` on the owner; add the subtask to the \`Blocked by:\` line of the owner instead (Edit, that line only), so the owner builds on it. Never put the owner, ${o.id}, nor a task that waits on ${o.id} in the \`Blocked by:\` of the subtask.`,
    o.stopped
      ? `5. ${o.id} did not complete and waits for these changes: add each subtask you created to the \`Blocked by:\` line of ${f}/${o.file} (Edit, that line only).`
      : `5. ${o.id} completed: its \`Blocked by:\` does not change.`,
    `6. When you created a subtask: \`sh ${f}/map.sh\`. If it refuses, fix what its message names in the subtasks you created, and run it again. A blocker cycle through a subtask you created is fixed by removing from its \`Blocked by:\` the item on the cycle (and, when that is not enough, the subtask from the \`Blocked by:\` of the owner); never leave a cycle behind.`,
    '',
    '## Rules',
    '',
    ...PLAN_WRITER_RULES,
    '',
    '## Answer',
    '',
    'requests, one item per request in the same order: request (as written above), owner, subtask (the ID created, or empty), file, why (empty when created); refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
}

// ---- unstick: a blocker cycle among the open tasks ----

// The blocker cycles among the tasks that are not done, cancelled nor abandoned, each as the list
// of its IDs in the order of the walk (A waits on B, B on C, …, the last on A). A cycle leaves every
// task on it waiting forever, and a wave with nothing to launch would end the run as idle.
function findCycles(summary) {
  const tasks = Array.isArray(summary && summary.tasks) ? summary.tasks : []
  const open = new Map(tasks.filter((t) => t && t.id && !['done', 'cancelled', 'abandoned'].includes(t.group)).map((t) => [t.id, t]))
  const state = new Map()
  const stack = []
  const cycles = []
  const seen = new Set()
  const walk = (id) => {
    state.set(id, 1)
    stack.push(id)
    for (const b of Array.isArray(open.get(id).blocked_by) ? open.get(id).blocked_by : []) {
      if (!open.has(b)) continue
      if (state.get(b) === 1) {
        const c = stack.slice(stack.indexOf(b))
        const key = [...c].sort().join(',')
        if (!seen.has(key)) { seen.add(key); cycles.push(c) }
      } else if (!state.has(b)) walk(b)
    }
    stack.pop()
    state.set(id, 2)
  }
  for (const id of open.keys()) if (!state.has(id)) walk(id)
  return cycles
}

// The edge to cut in a cycle, as { task, blocker }: the task drops the blocker from its Blocked by.
// First a subtask that waits on a task it belongs to (its ID starts with the blocker's ID and a dot),
// one whose blocker is in progress (paused, waiting on the cycle) before the others: the subtask
// exists to serve that task, which builds on it, so the edge runs the wrong way. Then a
// task that has not started and waits on one in progress. Null when neither: the owner decides.
function cycleCut(cycle, summary) {
  const byId = new Map((Array.isArray(summary && summary.tasks) ? summary.tasks : []).map((t) => [t.id, t]))
  const edges = cycle.map((id, i) => ({ task: id, blocker: cycle[(i + 1) % cycle.length] }))
  const inProgress = (id) => !!byId.get(id) && byId.get(id).group === 'in-progress'
  const subs = edges.filter((e) => e.task.startsWith(`${e.blocker}.`))
  const sub = subs.find((e) => inProgress(e.blocker)) || subs[0]
  if (sub) return sub
  const started = edges.find((e) => !!byId.get(e.task) && !inProgress(e.task) && inProgress(e.blocker))
  return started || null
}

const UNSTICK_SCHEMA = {
  type: 'object',
  properties: {
    cuts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { task: { type: 'string' }, blocker: { type: 'string' }, done: { type: 'boolean' } },
        required: ['task', 'blocker', 'done']
      }
    },
    mapOk: { type: 'boolean' },
    refusedCommands: { type: 'array', items: { type: 'string' } }
  },
  required: ['cuts', 'mapOk', 'refusedCommands']
}

// cuts: { task, blocker, file } — the file of the task, relative to the plan folder.
function buildUnstickPrompt(cfg, cuts) {
  const f = cfg.folder
  return [
    `The autopilot of the plan ${cfg.plan} (${f}) has nothing left to launch, because tasks wait on each other in a cycle of \`Blocked by:\`. You cut one edge of each cycle, as listed:`,
    '',
    ...cuts.map((c) => `- ${f}/${c.file}: remove \`${c.blocker}\` from its \`Blocked by:\` line (when no item is left, remove the line).`),
    '',
    '## Steps',
    '',
    `1. Read ${cfg.plugin}/COMMANDS.md before the first shell command and follow it in every Bash call.`,
    '2. For each file above: Read it, then Edit only its `Blocked by:` line as listed. done is true when the item is gone from the line.',
    `3. \`sh ${f}/map.sh\`. mapOk is true when it exits 0. When it refuses, change nothing else: the workflow reports what it says.`,
    '',
    '## Rules',
    '',
    ...PLAN_WRITER_RULES,
    '',
    '## Answer',
    '',
    'cuts, one item per edge above, in the same order: task, blocker, done; mapOk; refusedCommands, each command the permission system refused (an empty list if none).'
  ].join('\n')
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
const reviews = []
const regressions = []
const rootChecks = []
const conflicts = []
// The journal in order: the task entries and the review and smoke notes.
const blocks = []
// phase review: the completed tasks of each phase waiting for its review (phase dir → items).
const pendingPhase = new Map()
// The tokens per task the last read gave (workflow-tokens.sh --read), so each read adds what is new.
const tokenSeen = new Map()
let fixCount = 0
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
  log(pending.map((b) => renderBlock(b, language)).join('\n\n'))
  pending = []
}

const addBlock = (b) => { blocks.push(b); pending.push(b) }
const strings = () => JOURNAL[language] || JOURNAL.en

// share: the worktree of each task (created once, reused by its relaunch), the tasks held by a
// conflict or by an open review (task ID → phase dir), and the stop asked for after the next read.
let workspace = cfg.workspace
const spots = new Map()
const held = new Map()
let halt = null

// pause: the open and ended pauses (fix ID → pause), the fixes each paused task of this run
// waits for (task ID → Set), the tasks launched by this run (ID → summary row) and the requests
// outside Owns.
const pauses = new Map()
const pausedBy = new Map()
const taskOf = new Map()
const outsides = []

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
if (workspace === 'share' && !cfg.smokeCommand) notes.push('smoke test skipped: no smokeCommand in args')

async function readState(wave, after) {
  const opts = { window: windowOn && !after }
  const tag = after ? `wave ${wave}, after review` : `wave ${wave}`
  for (const attempt of [1, 2]) {
    const r = await agent(buildReaderPrompt(cfg, opts), {
      label: attempt === 1 ? `read state (${tag})` : `read state (${tag}, again)`,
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

// A read stamps the time of what is pending, checks the entries against the headers and logs them.
function absorb(state) {
  const time = isText(state.time) ? state.time.trim() : '??:??'
  language = languageOf(state.summary)
  progress = state.summary.progress || progress
  for (const e of pending) e.time = time
  verifyEntries(pending, state.summary)
  assignTokens(entries, state.tokens, tokenSeen)
  flush()
  return time
}

// share: one agent creates the worktrees; the answer per spot ID.
async function makeWorktrees(wanted, where) {
  phase('Worktree')
  const w = await agent(buildWorktreePrompt(cfg, wanted), {
    label: `worktrees (${where})`,
    phase: 'Worktree',
    model: MODELS.junior,
    schema: WORKTREE_SCHEMA
  })
  if (w) refused('worktrees', w.refusedCommands)
  const out = new Map()
  for (const s of wanted) {
    const item = w && Array.isArray(w.worktrees) ? w.worktrees.find((x) => x && x.id === s.id) : null
    const created = !!(item && item.created === true)
    if (created) spots.set(s.id, { ...s, state: 'kept', uncommitted: false, integrated: [], removable: false })
    out.set(s.id, { created, why: oneLine(item ? item.output : 'no answer from the worktree agent') })
  }
  return out
}

// share: the task waits for the owner and keeps its dependents out of the waves.
function holdItem(it, waiting) {
  const id = it.taskId || it.id
  held.set(id, it.phaseDir || 'default')
  if (it.entry) { it.entry.result = 'BLOCKED'; it.entry.waiting = waiting }
  waitingOnOwner.push({ id, action: waiting })
}

// share: one agent cherry-picks the items (spot, integrate, reported, entry, taskId, phaseDir), in
// the order given, and reads the status of every worktree. A conflict holds the task, unless
// opts.defer: then it comes back in conflicted, for the rebase round.
async function integrateItems(items, where, opts = {}) {
  phase('Integrate')
  const g = await agent(buildIntegratePrompt(cfg, items), {
    label: `integrate (${where})`,
    phase: 'Integrate',
    model: MODELS.junior,
    schema: INTEGRATE_SCHEMA
  })
  const answered = !!(g && Array.isArray(g.tasks))
  if (g) refused('integrate', g.refusedCommands)
  const picked = []
  const surprises = []
  const conflicted = []
  for (const it of items) {
    const got = answered ? g.tasks.find((x) => x && x.id === it.id) : undefined
    const o = integrationOutcome(it, got, cfg, language, it.reported)
    const rec = spots.get(it.id)
    rec.state = o.state
    rec.uncommitted = o.uncommitted
    rec.integrated = rec.integrated.concat(o.picked)
    rec.removable = o.removable
    if (it.integrate) picked.push(...o.picked)
    // The entry cites everything of the task now on the plan branch, also what was picked before
    // a conflict.
    if (o.picked.length > 0 && it.entry) it.entry.commits = rec.integrated
    if (o.state === 'conflict' && opts.defer) { conflicted.push({ it, o }); continue }
    if (o.surprise) {
      if (it.entry) addSurprise(it.entry, o.surprise)
      else surprises.push(`${it.id}: ${o.surprise}`)
    }
    if (o.hold) holdItem(it, o.waiting)
  }
  if (!answered) {
    halt = 'integrate-failed'
    notes.push(`the integration agent gave no answer in ${where}: check plan/${cfg.plan} in ${cfg.root} before another run`)
  } else if (hasUnmerged(g.rootStatus)) {
    halt = 'integrate-failed'
    notes.push(`the root was left with unmerged paths after ${where} (${statusLines(g.rootStatus).map((l) => l.trim()).join(', ')}): finish or abort the cherry-pick in ${cfg.root}`)
  }
  return { answered, picked, surprises, conflicted }
}

// share: a cherry-pick that conflicted. A senior worker rebases the branch of the task onto the
// plan branch in its worktree, joining the two sides, and the integration runs again for that
// task (its close too), within the round limit. Given up by the worker, or conflicting still,
// the task stays in progress, holds its dependents and waits for the owner, with the reason.
async function conflictAfter(it, first, where) {
  const id = it.taskId || it.id
  const out = { picked: [], surprises: [] }
  const note = (text) => { if (it.entry) addSurprise(it.entry, text); else out.surprises.push(`${it.id}: ${text}`) }
  let last = first
  let round = 0
  let solved = false
  let why = ''
  let reason = ''
  while (!solved && !halt && round < cfg.maxReviewRounds) {
    round += 1
    const a = await agent(buildRebasePrompt(cfg, { id, file: it.file, spot: { path: it.path, branch: it.branch }, conflictFiles: last.conflictFiles, error: last.error, round, max: cfg.maxReviewRounds }), {
      label: `rebase ${it.id} (${where}, round ${round})`,
      phase: 'Integrate',
      agentType: WORKER_AGENT,
      model: MODELS.senior,
      schema: FIX_SCHEMA
    })
    if (a) refused(`rebase ${it.id}`, a.refusedCommands)
    if (!a) { why = 'no answer from the rebase worker'; break }
    if (a.result !== 'FIXED') {
      reason = hasValue(a.surprises) ? oneLine(a.surprises) : ''
      why = reason || 'the rebase worker returned NOT-FIXED'
      break
    }
    const g = await integrateItems([it], `${where}, rebase round ${round}`, { defer: true })
    out.picked.push(...g.picked)
    out.surprises.push(...g.surprises)
    if (g.conflicted.length === 0) { solved = true; break }
    last = g.conflicted[0].o
    why = 'the cherry-pick still fails'
  }
  conflicts.push({ id, files: first.conflictFiles, resolved: solved, rounds: round })
  if (solved) {
    // Not the words the journal reader takes for a pending one: this is over.
    const what = first.conflictFiles.length > 0 ? first.conflictFiles.join(', ') : 'its files'
    note(`the integration did not apply cleanly on ${what}; the branch was rebased onto plan/${cfg.plan} in round ${round}`)
    return out
  }
  note(round > 0 ? `${last.surprise}; rebase round ${round} did not resolve it: ${why}` : last.surprise)
  holdItem(it, reason ? `${last.waiting}: ${reason}` : last.waiting)
  return out
}

// share: the integration and, for each task that conflicted, its rebase rounds.
async function integrateAll(items, where) {
  const g = await integrateItems(items, where, { defer: cfg.maxReviewRounds > 0 })
  for (const c of g.conflicted) {
    const more = await conflictAfter(c.it, c.o, where)
    g.picked.push(...more.picked)
    g.surprises.push(...more.surprises)
  }
  return g
}

// share: one agent runs, in the root, the checks a worker could not prove in its worktree and,
// when all pass, marks the Done when items left and closes the task.
async function askRootChecks(it, where) {
  const a = await agent(buildRootCheckPrompt(cfg, it), {
    label: `root checks ${it.id} (${where})`,
    phase: 'Integrate',
    model: MODELS.junior,
    schema: ROOT_CHECK_SCHEMA
  })
  if (a) refused(`root checks ${it.id}`, a.refusedCommands)
  if (!a || !Array.isArray(a.checks)) {
    return { passed: false, command: it.rootChecks[0], output: 'no answer from the check agent', closed: false, closeOutput: '' }
  }
  const failed = a.checks.find((c) => !c || c.passed !== true)
  if (failed || a.checks.length < it.rootChecks.length) {
    const command = failed && isText(failed.command) ? failed.command.trim() : it.rootChecks[a.checks.length]
    return { passed: false, command, output: failed ? String(failed.output || '') : 'the command did not run', closed: false, closeOutput: '' }
  }
  return { passed: true, command: '', output: '', closed: a.closed === true, closeOutput: String(a.closeOutput || '') }
}

// share: after the integration of a completed task that left checks for the root. A check that
// fails gets a fix worker in the root, within the round limit, and the checks run again. Still
// failing, or closed by nobody, the task stays in progress, holds its dependents and waits for
// the owner with the command, never with a cherry-pick: its commits are already integrated.
async function rootChecksAfter(it, where) {
  const id = it.taskId || it.id
  const rec = spots.get(it.id)
  let v = await askRootChecks(it, where)
  const first = v
  let round = 0
  while (!v.passed && round < cfg.maxReviewRounds) {
    round += 1
    const a = await agent(buildRootFixPrompt(cfg, { id, command: v.command, output: v.output, commits: pickedHashes(rec.integrated), round, max: cfg.maxReviewRounds }), {
      label: `fix root checks ${id} (${where}, round ${round})`,
      phase: 'Integrate',
      agentType: WORKER_AGENT,
      model: MODELS.senior,
      schema: FIX_SCHEMA
    })
    if (a) refused(`fix root checks ${id}`, a.refusedCommands)
    if (a && Array.isArray(a.commits) && it.entry) it.entry.commits = it.entry.commits.concat(a.commits.filter(hasValue))
    v = await askRootChecks(it, `${where}, round ${round}`)
  }
  rootChecks.push({ id, commands: it.rootChecks, passed: v.passed, rounds: round })
  if (v.passed && !first.passed && it.entry) addSurprise(it.entry, `root check \`${first.command}\` failed after the integration, fixed in round ${round}`)
  if (v.passed && v.closed) return
  let waiting = ''
  let surprise = ''
  if (v.passed) {
    const why = oneLine(v.closeOutput) || 'no output'
    rec.state = 'unclosed'
    waiting = `close ${id} by hand: sh ${cfg.folder}/task.sh close ${id} (it did not close after the integration: ${why})`
    surprise = `integrated and checked in the root, but task.sh close ${id} did not close it: ${why}`
  } else {
    rec.state = 'unverified'
    waiting = `fix \`${v.command}\` in ${cfg.root} (it fails after integrating ${id}), then sh ${cfg.folder}/task.sh close ${id}`
    surprise = `root check \`${v.command}\` failed after the integration: ${oneLine(v.output.split('\n').slice(-5).join(' ')) || '—'}`
  }
  rec.removable = false
  held.set(id, it.phaseDir || 'default')
  if (it.entry) { it.entry.result = 'BLOCKED'; it.entry.waiting = waiting; addSurprise(it.entry, surprise) }
  waitingOnOwner.push({ id, action: waiting })
}

async function runSmoke(where) {
  phase('Smoke')
  const a = await agent(buildSmokePrompt(cfg), { label: `smoke (${where})`, phase: 'Smoke', model: MODELS.junior, schema: SMOKE_SCHEMA })
  if (a) refused('smoke', a.refusedCommands)
  if (!a || typeof a.passed !== 'boolean') return { passed: false, output: 'no answer from the smoke agent' }
  return { passed: a.passed, output: String(a.output || '') }
}

// share: after an integration that picked commits. A failure is a journal note; a fix worker in
// the root gets it, within the round limit; still failing, the run stops after the next read.
async function smokeAfter(picked, ids, where) {
  if (!cfg.smokeCommand || picked.length === 0) return
  let s = await runSmoke(where)
  if (s.passed) return
  const S = strings()
  const commits = pickedHashes(picked)
  const first = s.output
  const lines = [`${S.commits}: ${commits.length > 0 ? commits.join(', ') : '—'}`, `${S.surprises}: \`${cfg.smokeCommand}\` — ${oneLine(first.split('\n').slice(-5).join(' ')) || '—'}`]
  let round = 0
  while (!s.passed && round < cfg.maxReviewRounds) {
    round += 1
    const a = await agent(buildSmokeFixPrompt(cfg, { output: s.output, commits, round, max: cfg.maxReviewRounds }), {
      label: `fix smoke (${where}, round ${round})`,
      phase: 'Smoke',
      agentType: WORKER_AGENT,
      model: MODELS.senior,
      schema: FIX_SCHEMA
    })
    if (a) refused('fix smoke', a.refusedCommands)
    lines.push(`${S.fixes}: ${fixText(language, { round, id: 'smoke', answer: a })}${a && a.commits ? ` (${list(a.commits)})` : ''}`)
    s = await runSmoke(`${where}, round ${round}`)
  }
  const reg = { where, tasks: ids, commits, output: first, rounds: round, fixed: s.passed }
  regressions.push(reg)
  if (s.passed) {
    lines.push(`${S.waiting}: — (${S.smokeFixed} ${round})`)
  } else {
    const action = `${S.waitingRegression} ${commits.length > 0 ? commits.join(', ') : ids.join(', ')}`
    lines.push(`${S.waiting}: ${action}`)
    waitingOnOwner.push({ id: ids.join(','), action })
    halt = halt || 'smoke-regression'
  }
  addBlock({ kind: 'note', time: '', heading: S.smoke, lines })
}

async function askReviewer(scope, label) {
  phase('Review')
  const a = await agent(buildReviewerPrompt(cfg, scope), {
    label,
    phase: 'Review',
    agentType: WORKER_AGENT,
    model: MODELS.senior,
    schema: REVIEW_SCHEMA
  })
  if (a) refused(label, a.refusedCommands)
  return judgeReview(a, scope.items.map((it) => it.id))
}

async function askFix(item, findings, round, spot) {
  const a = await agent(buildFixPrompt(cfg, { id: item.id, file: item.file, findings, round, max: cfg.maxReviewRounds, spot }), {
    label: `fix ${item.id} (round ${round})`,
    phase: 'Review',
    agentType: WORKER_AGENT,
    model: MODELS.senior,
    schema: spot ? SHARE_FIX_SCHEMA : FIX_SCHEMA
  })
  if (a) refused(`fix ${item.id}`, a.refusedCommands)
  return a || null
}

// The review rounds: review, fix what is to relaunch, review again, up to maxReviewRounds.
// fixWork(byTask, round) runs the fixes and returns [{ id, answer, commits }].
async function reviewCycle(scope, label, fixWork) {
  let v = await askReviewer({ ...scope, round: 0, previous: null, roundsLeft: cfg.maxReviewRounds }, label)
  const findings = v.findings.map((f) => ({ ...f, round: 0 }))
  const fixes = []
  let round = 0
  while (v.ok && !v.approved && v.relaunch.length > 0 && round < cfg.maxReviewRounds) {
    round += 1
    const byTask = new Map()
    for (const f of v.relaunch) byTask.set(f.task, [...(byTask.get(f.task) || []), f.text])
    const done = await fixWork(byTask, round)
    for (const d of done) fixes.push({ round, ...d })
    if (halt) break
    v = await askReviewer({ ...scope, round, previous: { findings: v.findings, fixes: done }, roundsLeft: cfg.maxReviewRounds - round }, `${label} (round ${round})`)
    for (const f of v.findings) findings.push({ ...f, round })
  }
  return { verdict: v, rounds: round, findings, fixes }
}

const openFindings = (r) => (r.verdict.relaunch.length > 0 ? r.verdict.relaunch.map((f) => f.text) : [r.verdict.summary || r.verdict.error || '—'])

// Fixes in the root (inherit) or in the task worktree (task review in share).
function fixInPlace(items, spotOf) {
  return async (byTask, round) => {
    const ids = [...byTask.keys()]
    const answers = await parallel(ids.map((id) => () => askFix(items.find((it) => it.id === id), byTask.get(id), round, spotOf(id))))
    return ids.map((id, i) => ({ id, answer: answers[i] || null, commits: answers[i] && Array.isArray(answers[i].commits) ? answers[i].commits : [] }))
  }
}

// Fixes of a phase review in share: the phase is already integrated, so each fix gets a new
// worktree from plan/<plan>, and its commits are integrated (and smoke-tested) after it.
function fixInNewWorktrees(items, dir) {
  return async (byTask, round) => {
    const wanted = [...byTask.keys()].map((id) => { fixCount += 1; return { ...shareSpot(cfg, `${id}-fix${fixCount}`), taskId: id } })
    const made = await makeWorktrees(wanted, `phase ${dir} fix round ${round}`)
    const ready = wanted.filter((s) => made.get(s.id).created)
    const out = wanted.filter((s) => !made.get(s.id).created).map((s) => ({ id: s.taskId, answer: null, commits: [], why: `worktree not created: ${made.get(s.id).why}` }))
    const answers = await parallel(ready.map((s) => () => askFix(items.find((it) => it.id === s.taskId), byTask.get(s.taskId), round, spots.get(s.id))))
    if (ready.length === 0) return out
    const g = await integrateAll(ready.map((s, i) => ({ ...spots.get(s.id), integrate: !!answers[i], reported: !!(answers[i] && answers[i].commits && answers[i].commits.some(hasValue)), taskId: s.taskId, phaseDir: dir, file: (items.find((x) => x.id === s.taskId) || {}).file })), `phase ${dir} fix round ${round}`)
    ready.forEach((s, i) => out.push({ id: s.taskId, answer: answers[i] || null, commits: spots.get(s.id).integrated, why: g.surprises.filter((x) => x.startsWith(`${s.id}:`)).join('; ') }))
    await smokeAfter(g.picked, ready.map((s) => s.taskId), `phase ${dir} fix round ${round}`)
    return out
  }
}

async function reviewPhase(dir, items, summary) {
  const ph = (Array.isArray(summary.phases) ? summary.phases : []).find((p) => p && p.dir === dir)
  const scope = { kind: 'phase', dir, title: ph && isText(ph.title) ? ph.title : dir, items }
  const fixWork = workspace === 'share' ? fixInNewWorktrees(items, dir) : fixInPlace(items, () => null)
  const r = await reviewCycle(scope, `review ${dir}`, fixWork)
  const S = strings()
  const approved = r.verdict.ok && r.verdict.approved
  const fixCommits = r.fixes.flatMap((fx) => fx.commits)
  const lines = [
    `${S.review}: ${verdictText(language, r.verdict, r.rounds)}`,
    `${S.findings}: ${r.findings.length > 0 ? r.findings.map((f) => findingText(language, f)).join('; ') : '—'}`,
    `${S.fixes}: ${r.fixes.length > 0 ? r.fixes.map((fx) => fixText(language, fx) + (fx.why ? ` (${fx.why})` : '')).join('; ') : '—'}`,
    `${S.commits}: ${list(fixCommits)}`
  ]
  let action = ''
  if (!approved) {
    action = `${fill(S.waitingPhase, { '{dir}': dir })}: ${openFindings(r).join('; ')}`
    waitingOnOwner.push({ id: dir, action })
  }
  lines.push(`${S.waiting}: ${action || '—'}`)
  reviews.push({ scope: 'phase', phase: dir, tasks: items.map((it) => it.id), approved, rounds: r.rounds, summary: r.verdict.summary || r.verdict.error, findings: r.findings, fixes: r.fixes.map((fx) => ({ round: fx.round, id: fx.id, result: fx.answer ? fx.answer.result : null, commits: fx.commits })) })
  addBlock({ kind: 'note', time: '', heading: `${S.phaseReview} (${dir})`, lines })
}

// task review: before the cherry-pick in share (the fix works in the same worktree), right after
// the worker in inherit. Returns the line of the entry and, when left open, the owner action.
async function reviewTask(run, we) {
  const item = { id: run.task.id, file: run.task.file, done: we.entry.done, commits: hashesOf(we.entry.commits) }
  const spot = run.spot || null
  const r = await reviewCycle({ kind: 'task', items: [item], spot }, `review ${item.id}`, fixInPlace([item], () => spot))
  const S = strings()
  const approved = r.verdict.ok && r.verdict.approved
  const parts = [verdictText(language, r.verdict, r.rounds)]
  if (r.findings.length > 0) parts.push(`${S.findings}: ${r.findings.map((f) => findingText(language, f)).join('; ')}`)
  if (r.fixes.length > 0) parts.push(`${S.fixes}: ${r.fixes.map((fx) => fixText(language, fx)).join('; ')}`)
  const action = approved ? '' : `${S.waitingReview} ${item.id}: ${openFindings(r).join('; ')}`
  reviews.push({ scope: 'task', phase: taskPhaseDir(run.task), tasks: [item.id], approved, rounds: r.rounds, summary: r.verdict.summary || r.verdict.error, findings: r.findings, fixes: r.fixes.map((fx) => ({ round: fx.round, id: fx.id, result: fx.answer ? fx.answer.result : null, commits: fx.commits })) })
  return { approved, text: parts.join(' · '), action, fixCommits: r.fixes.flatMap((fx) => fx.commits) }
}

// ---- pause ----

// p: fix, fixFile, kind (contract | outside), marker (a line in .pause), ids (the paused tasks),
// reporter, reverify (the review subtasks). Only the tasks this run launched are relaunched.
function registerPause(p) {
  const old = pauses.get(p.fix)
  const ids = old ? [...new Set([...old.ids, ...p.ids])] : p.ids
  const ours = ids.filter((id) => taskOf.has(id))
  const pause = { ...(old || {}), ...p, ids, ours, reverify: [...new Set([...(old ? old.reverify : []), ...p.reverify])], seen: old ? old.seen : false, state: ids.length > 0 ? 'open' : 'none' }
  pause.marker = !!(p.marker || (old && old.marker))
  pauses.set(p.fix, pause)
  for (const id of ours) {
    if (!pausedBy.has(id)) pausedBy.set(id, new Set())
    pausedBy.get(id).add(p.fix)
    relaunch.delete(id)
  }
  const others = ids.filter((id) => !taskOf.has(id))
  const what = p.kind === 'outside' ? `${p.fix} (asked outside the Owns of ${p.reporter})` : `contract break, fix ${p.fix} (reported by ${p.reporter})`
  notes.push(`pause: ${what}; paused: ${ids.length > 0 ? ids.join(', ') : 'none'}` +
    (p.reverify.length > 0 ? `; to reverify: ${p.reverify.join(', ')}` : '') +
    (others.length > 0 ? `; ${others.join(', ')} not launched by this run: resumed by their own session` : ''))
}

// A reporter that did not complete waits for its fix like a paused task (no line in .pause: its
// worker already stopped), so it is neither relaunched as a failure nor escalated.
async function pauseFor(r, brk, report) {
  const stopped = report.result.trim() !== 'COMPLETED' && r.task.id !== brk.fix
  phase('Pause')
  const a = await agent(buildPausePrompt(cfg, { reporter: r.task.id, fix: brk.fix, mother: motherOf(brk.fix), affects: brk.affects, stopped }), {
    label: `pause ${brk.fix} (${r.task.id})`,
    phase: 'Pause',
    agentType: WORKER_AGENT,
    model: MODELS.mid,
    schema: PAUSE_SCHEMA
  })
  if (a) refused(`pause ${brk.fix}`, a.refusedCommands)
  if (!a || !Array.isArray(a.affected)) {
    notes.push(`the pause of ${brk.fix} (reported by ${r.task.id}) was not applied: no answer from the pause agent`)
    waitingOnOwner.push({ id: brk.fix, action: `apply the pause of ${brk.fix} by hand: add it to the Blocked by of the tasks in progress among ${brk.affects.join(', ') || 'its dependents'}, and write the line "${brk.fix} <IDs> -" in ${cfg.folder}/.pause` })
    // Even without the agent, the reporter that stopped still waits for its fix in this run.
    if (stopped) registerPause({ fix: brk.fix, fixFile: '', kind: 'contract', marker: false, ids: [r.task.id], reporter: r.task.id, reverify: [] })
    return
  }
  const rows = a.affected.filter((x) => x && isText(x.id))
  const paused = rows.filter((x) => x.action === 'paused').map((x) => x.id.trim())
  if (stopped && !paused.includes(r.task.id)) paused.push(r.task.id)
  registerPause({
    fix: brk.fix,
    fixFile: oneLine(a.fixFile),
    kind: 'contract',
    marker: isText(a.pauseLine),
    ids: paused,
    reporter: r.task.id,
    reverify: rows.filter((x) => x.action === 'reverify' && hasValue(x.subtask)).map((x) => x.subtask.trim())
  })
}

// A wave with nothing to launch and a blocker cycle among the open tasks: an agent cuts one edge of
// each cycle, and the wave reads the state again. Each cycle is tried once per run; one with no edge
// to cut, or a cut that failed, goes to the owner. True when an edge was cut.
const triedCycles = new Set()
async function unstick(summary) {
  const fresh = findCycles(summary).filter((c) => !triedCycles.has([...c].sort().join(',')))
  if (fresh.length === 0) return false
  const byId = new Map(summary.tasks.map((t) => [t.id, t]))
  const cuts = []
  for (const c of fresh) {
    triedCycles.add([...c].sort().join(','))
    const cut = cycleCut(c, summary)
    if (!cut || !byId.get(cut.task) || !isText(byId.get(cut.task).file)) {
      notes.push(`blocker cycle with no edge the run may cut: ${c.join(' → ')} → ${c[0]}`)
      waitingOnOwner.push({ id: c.join(','), action: `break the blocker cycle ${c.join(' → ')} → ${c[0]}: remove one item from a Blocked by: on it, then run the plan again` })
      continue
    }
    cuts.push({ ...cut, file: byId.get(cut.task).file })
  }
  if (cuts.length === 0) return false
  phase('Pause')
  const a = await agent(buildUnstickPrompt(cfg, cuts), {
    label: 'unstick',
    phase: 'Pause',
    agentType: WORKER_AGENT,
    model: MODELS.junior,
    schema: UNSTICK_SCHEMA
  })
  if (a) refused('unstick', a.refusedCommands)
  const done = a && Array.isArray(a.cuts) ? a.cuts.filter((x) => x && x.done === true) : []
  for (const c of cuts) {
    const ok = done.some((x) => oneLine(x.task) === c.task && oneLine(x.blocker) === c.blocker)
    notes.push(ok
      ? `blocker cycle broken: ${c.task} no longer waits on ${c.blocker}`
      : `blocker cycle not broken: ${c.task} still waits on ${c.blocker}`)
    if (!ok) waitingOnOwner.push({ id: c.task, action: `remove ${c.blocker} from the Blocked by: of ${c.task} (${cfg.folder}/${c.file}), which closes a blocker cycle, then run the plan again` })
  }
  if (a && a.mapOk === false) notes.push('map.sh still refuses the plan after the cycle cuts')
  return done.length > 0
}

async function outsideFor(r, report, asks) {
  const id = r.task.id
  const stopped = report.result.trim() !== 'COMPLETED'
  phase('Pause')
  const a = await agent(buildOutsidePrompt(cfg, { id, file: r.task.file, asks, stopped }), {
    label: `outside owns ${id}`,
    phase: 'Pause',
    agentType: WORKER_AGENT,
    model: MODELS.mid,
    schema: OUTSIDE_SCHEMA
  })
  if (a) refused(`outside owns ${id}`, a.refusedCommands)
  if (!a || !Array.isArray(a.requests)) {
    notes.push(`the requests outside the Owns of ${id} got no subtask: no answer from the agent`)
    waitingOnOwner.push({ id, action: `create the subtasks for the requests outside the Owns of ${id}: ${asks.join('; ')}` })
    return
  }
  for (const x of a.requests.filter((y) => y && typeof y === 'object')) {
    const made = hasValue(x.subtask)
    outsides.push({ id, request: oneLine(x.request), owner: oneLine(x.owner), subtask: made ? x.subtask.trim() : '', why: oneLine(x.why) })
    if (!made) {
      waitingOnOwner.push({ id, action: `give the request outside the Owns of ${id} to a task: ${oneLine(x.request)} (${oneLine(x.why) || 'no owner found'})` })
      continue
    }
    if (stopped) registerPause({ fix: x.subtask.trim(), fixFile: oneLine(x.file), kind: 'outside', marker: false, ids: [id], reporter: id, reverify: [] })
  }
}

// A paused task that completed before its fix closed gets, for each contract fix that paused it,
// the review subtask a done task gets from the pause. c: entry, id, fixes.
async function reverifyCompleted(c) {
  for (const fix of c.fixes) {
    const p = pauses.get(fix)
    if (!p || p.kind !== 'contract') {
      addSurprise(c.entry, `completed while paused by ${fix}: not checked against the fix`)
      continue
    }
    phase('Pause')
    const a = await agent(buildReverifyPrompt(cfg, { id: c.id, fix }), {
      label: `reverify ${c.id} (${fix})`,
      phase: 'Pause',
      agentType: WORKER_AGENT,
      model: MODELS.mid,
      schema: REVERIFY_SCHEMA
    })
    if (a) refused(`reverify ${c.id}`, a.refusedCommands)
    if (a && hasValue(a.subtask)) {
      const sub = a.subtask.trim()
      p.reverify = [...new Set([...p.reverify, sub])]
      addSurprise(c.entry, `completed while paused by ${fix}: reverify ${sub}`)
      continue
    }
    addSurprise(c.entry, `completed while paused by ${fix}: not checked against the fix`)
    waitingOnOwner.push({ id: c.id, action: `create the review subtask of ${c.id} that checks it again against the fix ${fix} (it completed while paused)` })
  }
}

// As soon as a worker ends, while the others still run: the pause must reach them by the hook.
async function react(r, report) {
  if (!report || checkReport(report, { id: r.task.id, type: r.task.type, git: cfg.git }).length > 0) return
  const brk = readContractBreak(report.contractBreak)
  if (brk) await pauseFor(r, brk, report)
  const asks = report.outsideOwns.map(oneLine).filter(hasValue)
  if (asks.length > 0) await outsideFor(r, report, asks)
}

// share: a paused worktree that did not rebase onto the fix gets one senior rebase worker (none
// with maxReviewRounds 0); given up, the task stays in progress and waits for the owner.
async function rebaseAfterPause(id, p, rb, where) {
  const spot = spots.get(id)
  const task = taskOf.get(id)
  const conflictFiles = rb && Array.isArray(rb.conflictFiles) ? rb.conflictFiles.map(oneLine).filter(isText) : []
  const error = rb ? oneLine(rb.output) : 'no answer for this worktree'
  let why = 'no rebase round allowed (maxReviewRounds 0)'
  if (cfg.maxReviewRounds > 0) {
    const a = await agent(buildRebasePrompt(cfg, { id, file: task.file, spot, conflictFiles, error, round: 1, max: 1, pause: p.fix }), {
      label: `rebase ${id} (resume ${p.fix}, ${where})`,
      phase: 'Pause',
      agentType: WORKER_AGENT,
      model: MODELS.senior,
      schema: FIX_SCHEMA
    })
    if (a) refused(`rebase ${id}`, a.refusedCommands)
    if (a && a.result === 'FIXED') {
      notes.push(`${id}: the worktree did not rebase cleanly onto ${p.fix} (${conflictFiles.join(', ') || error}); the rebase worker joined the two sides`)
      return true
    }
    why = !a ? 'no answer from the rebase worker' : (hasValue(a.surprises) ? oneLine(a.surprises) : 'the rebase worker returned NOT-FIXED')
  }
  held.set(id, taskPhaseDir(task))
  notes.push(`${id} not resumed after ${p.fix}: its worktree did not rebase (${conflictFiles.join(', ') || error}): ${why}`)
  waitingOnOwner.push({ id, action: `rebase ${spot.branch} onto plan/${cfg.plan} in ${spot.path} (${conflictFiles.join(', ') || error}), then relaunch ${id} from its Next step` })
  return false
}

async function unpause(p, where) {
  const mine = [...p.ours]
  const wts = workspace === 'share' ? mine.filter((id) => spots.has(id)).map((id) => spots.get(id)) : []
  const fixEntry = entries.filter((e) => e.kind !== 'note' && e.id === p.fix && e.result === 'COMPLETED').pop()
  const hashes = fixEntry ? hashesOf(fixEntry.commits) : []
  phase('Pause')
  const a = await agent(buildUnpausePrompt(cfg, { fix: p.fix, fixFile: p.fixFile, hashes, marker: p.marker, spots: wts }), {
    label: `unpause ${p.fix} (${where})`,
    phase: 'Pause',
    model: MODELS.junior,
    schema: UNPAUSE_SCHEMA
  })
  if (a) refused(`unpause ${p.fix}`, a.refusedCommands)
  const status = a && typeof a.fixStatus === 'string' ? oneLine(a.fixStatus).toLowerCase() : ''
  if (status !== 'done') {
    p.state = 'stuck'
    const why = a ? `${p.fix} is ${status || 'unreadable'}` : 'no answer from the unpause agent'
    notes.push(`the pause of ${p.fix} did not end (${why}): ${p.ids.join(', ')} stay paused`)
    waitingOnOwner.push({ id: p.fix, action: `finish ${p.fix} (or replace it)${p.marker ? `, remove its line from ${cfg.folder}/.pause` : ''} and relaunch ${p.ids.join(', ')} from their Next step (${why})` })
    return
  }
  if (p.marker && a.removed !== true) notes.push(`the line of ${p.fix} may be left in ${cfg.folder}/.pause: remove it by hand, or the hook keeps pausing ${p.ids.join(', ')}`)
  p.state = 'resumed'
  const files = (Array.isArray(a.files) ? a.files : []).map(oneLine).filter(isText)
  const info = {
    kind: p.kind,
    fix: p.fix,
    hashes: (Array.isArray(a.hashes) && a.hashes.some(isText) ? a.hashes : hashes).map(oneLine).filter(isText),
    files: files.length > 0 ? files : [isText(p.fixFile) ? `${cfg.folder}/${p.fixFile}` : p.fix]
  }
  for (const id of mine) {
    const waits = pausedBy.get(id)
    if (!waits) continue
    waits.delete(p.fix)
    if (waits.size > 0) continue
    pausedBy.delete(id)
    if (wts.some((s) => s.id === id)) {
      const rb = (Array.isArray(a.rebases) ? a.rebases : []).find((x) => x && x.id === id)
      if (!(rb && rb.rebased === true) && !(await rebaseAfterPause(id, p, rb, where))) continue
    }
    relaunch.set(id, { reason: '', pause: info })
  }
}

// At the start of a wave: each open pause whose fix left the summary after being seen there (or
// completed in this run) ends.
async function resumePauses(summary, where) {
  const live = new Set((Array.isArray(summary && summary.tasks) ? summary.tasks : []).filter((t) => t && t.id).map((t) => t.id))
  for (const p of pauses.values()) {
    if (halt || p.state !== 'open') continue
    if (live.has(p.fix)) { p.seen = true; continue }
    const ran = entries.some((e) => e.kind !== 'note' && e.id === p.fix && e.result === 'COMPLETED' && e.verified)
    if (ran || p.seen) await unpause(p, where)
  }
}

// The phases whose review is due: nothing left to run there (or nothing launched at all), and no
// task of the phase held by a conflict.
function phasesDue(summary, waveEmpty) {
  if (cfg.reviewMode !== 'phase') return []
  const heldDirs = new Set(held.values())
  return [...pendingPhase.keys()].filter((dir) => !heldDirs.has(dir) && (waveEmpty || !isPhaseRunnable(summary, dir, { relaunch, skipped, held })))
}

for (let wave = 1; wave <= cfg.maxWaves + 1; wave++) {
  phase('Read')
  let state = await readState(wave)
  if (!state) { stop = 'reader-failed'; break }
  const time = absorb(state)
  if (halt) { stop = halt; break }

  if (state.usedWindow && wave <= cfg.maxWaves) {
    const gate = windowGate(state.window)
    if (gate.note) notes.push(`5-hour window: ${gate.status} at ${time}`)
    if (gate.stopCalling) windowOn = false
    if (!gate.launch) { stop = 'window'; notes.push(`5-hour window at stop at ${time}: ${oneLine(state.window)}`); break }
  }

  // pause: a fix that closed lets its paused tasks resume in this wave.
  if (wave <= cfg.maxWaves) await resumePauses(state.summary, `wave ${wave}`)
  let picked = selectWave(state.summary, { parallel: cfg.parallel, skipped, relaunch, held })
  // phase review: before the next wave, for every phase with nothing left to run; the state is
  // read again after it (a fix, a subtask or a held task changes what the wave can take).
  // Each pass takes phases out of pendingPhase, so this ends.
  let due = phasesDue(state.summary, picked.length === 0)
  while (due.length > 0 && !halt) {
    for (const dir of due) {
      const items = pendingPhase.get(dir)
      pendingPhase.delete(dir)
      await reviewPhase(dir, items, state.summary)
      if (halt) break
    }
    phase('Read')
    state = await readState(wave, true)
    if (!state) break
    absorb(state)
    picked = selectWave(state.summary, { parallel: cfg.parallel, skipped, relaunch, held })
    due = phasesDue(state.summary, picked.length === 0)
  }
  if (!state) { stop = 'reader-failed'; break }
  if (halt) { stop = halt; break }
  if (picked.length === 0 && wave <= cfg.maxWaves && await unstick(state.summary)) {
    phase('Read')
    state = await readState(wave, true)
    if (!state) { stop = 'reader-failed'; break }
    absorb(state)
    picked = selectWave(state.summary, { parallel: cfg.parallel, skipped, relaunch, held })
  }
  if (picked.length === 0) { stop = 'idle'; break }
  // The read after the last wave only checks it: past maxWaves, nothing more is launched.
  if (wave > cfg.maxWaves) { stop = 'max-waves'; break }
  waves = wave

  const fresh = picked.filter((p) => !p.relaunch).map((p) => p.task.id)
  const claimedIds = new Set()
  if (fresh.length > 0) {
    phase('Claim')
    const c = await agent(buildClaimPrompt(cfg, fresh, { run: claimsRun(state.summary) }), {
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
      const made = await makeWorktrees(wanted, `wave ${wave}`)
      for (const s of wanted) {
        if (made.get(s.id).created) continue
        skipped.add(s.id)
        const why = made.get(s.id).why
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
      // A relaunch after a pause is not a failure: it keeps the model and the escalation.
      const pause = info && info.pause ? info.pause : null
      if (p.relaunch) { relaunch.delete(task.id); if (!pause) relaunched.add(task.id) }
      const spent = relaunched.has(task.id)
      const model = spent ? MODELS.senior : modelFor(tier)
      taskOf.set(task.id, task)
      launches.push({ time, id: task.id, model, relaunch: p.relaunch })
      return { task, tier, model, info, pause, spent, isRelaunch: p.relaunch, spot: workspace === 'share' ? spots.get(task.id) : null }
    })
  if (runs.length === 0) continue

  // The order in which the workers end is the order of the cherry-picks.
  phase('Work')
  const finished = []
  const outcomes = await parallel(runs.map((r, i) => async () => {
    const answer = await agent(
      buildWorkerPrompt(cfg, r.task, { resume: r.isRelaunch, reason: r.info ? r.info.reason : '', spot: r.spot, pause: r.pause }),
      {
        label: r.isRelaunch ? `${r.task.id} worker (relaunch)` : `${r.task.id} worker`,
        phase: 'Work',
        agentType: r.task.type === 'research' ? 'general-purpose' : WORKER_AGENT,
        model: r.model,
        schema: r.spot ? SHARE_REPORT_SCHEMA : REPORT_SCHEMA
      }
    )
    finished.push(i)
    await react(r, answer)
    return answer
  }))

  const waveEntries = []
  const completedPaused = []
  runs.forEach((r, i) => {
    const report = outcomes[i] || null
    const problems = checkReport(report, { id: r.task.id, type: r.task.type, git: cfg.git })
    const valid = report && problems.length === 0
    const result = report && RESULTS.includes(String(report.result).trim()) ? report.result.trim() : 'INTERRUPTED'
    // A paused task that ends without completing waits for its fix: no relaunch, no stop.
    const waits = pausedBy.get(r.task.id)
    const paused = !!waits && !(valid && result === 'COMPLETED')
    const out = paused
      ? { action: 'pause', kind: 'paused', reason: '', waiting: '' }
      : decideOutcome({ report, problems, tier: r.tier, relaunched: r.spent })
    if (report) refused(r.task.id, report.refusedCommands)
    const escalation = r.isRelaunch && !r.pause && r.tier !== 'senior' && r.info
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
      waiting: out.waiting || (valid && result !== 'COMPLETED' && !paused ? report.nextStep : '—'),
      commits: report && Array.isArray(report.commits) ? report.commits : [],
      cancelled: valid ? report.cancelled : [],
      surprises: valid ? report.surprises : out.reason,
      escalation,
      subtasks: valid ? report.subtasks : [],
      reportText: report && typeof report.reportText === 'string' ? report.reportText : '',
      verified: null
    }
    // The reason of a valid report is its result and its own surprises, already in the entry.
    if (valid && out.action === 'relaunch') addSurprise(entry, `relaunched after ${result}`)
    if (paused) addSurprise(entry, `paused until ${[...waits].join(', ')} closes`)
    if (waits && !paused) {
      // It completed on the contract before the fix: nothing relaunches it; it gets its reverify.
      completedPaused.push({ entry, id: r.task.id, fixes: [...waits] })
      pausedBy.delete(r.task.id)
    }
    if (valid && r.spot && oneLine(report.branch) !== r.spot.branch) {
      addSurprise(entry, `the worker reported the branch ${oneLine(report.branch) || '(none)'}, not ${r.spot.branch}`)
    }
    entries.push(entry)
    addBlock(entry)
    // share: the checks the worker left for the root, run after its commits are integrated.
    const checks = valid && r.spot && Array.isArray(report.rootChecks) ? report.rootChecks.map(oneLine).filter(hasValue) : []
    waveEntries.push({ entry, integrate: out.action === 'done', reported: entry.commits.some(hasValue), rejected: '', rootChecks: checks })
    if (out.action === 'relaunch') {
      relaunch.set(r.task.id, { reason: out.reason })
    } else if (out.action !== 'pause') {
      skipped.add(r.task.id)
      if (out.action === 'stop') waitingOnOwner.push({ id: r.task.id, action: out.waiting })
    }
  })
  for (const c of completedPaused) await reverifyCompleted(c)

  // task review: each completed task, before its cherry-pick. Left open, the task is not
  // integrated, waits for the owner and holds its dependents.
  if (cfg.reviewMode === 'task') {
    const toReview = runs.map((_, i) => i).filter((i) => waveEntries[i].integrate)
    const verdicts = await parallel(toReview.map((i) => () => reviewTask(runs[i], waveEntries[i])))
    toReview.forEach((i, k) => {
      const rv = verdicts[k]
      const we = waveEntries[i]
      we.entry.review = rv.text
      if (rv.fixCommits.length > 0) {
        we.entry.commits = we.entry.commits.concat(rv.fixCommits)
        we.reported = true
      }
      if (!rv.approved) { we.integrate = false; we.rejected = rv.action }
    })
  }

  // share: one agent integrates the completed tasks, in the order they ended, closes each one
  // integrated cleanly, and reads the
  // status of every worktree of the wave. A conflict gets a rebase worker and a second
  // integration; left unresolved, it holds the task (and its dependents).
  if (workspace === 'share') {
    const order = [...finished, ...runs.map((_, i) => i).filter((i) => !finished.includes(i))]
    // A task that left checks for the root is closed after them, not by the integration.
    const items = order.map((i) => ({ ...runs[i].spot, integrate: waveEntries[i].integrate, close: waveEntries[i].integrate && waveEntries[i].rootChecks.length === 0, reported: waveEntries[i].reported, entry: waveEntries[i].entry, phaseDir: taskPhaseDir(runs[i].task), file: runs[i].task.file, rootChecks: waveEntries[i].rootChecks }))
    const g = await integrateAll(items, `wave ${wave}`)
    for (const it of items) {
      if (halt || !it.integrate || it.rootChecks.length === 0 || held.has(it.id)) continue
      await rootChecksAfter(it, `wave ${wave}`)
    }
    const integratedIds = items.filter((it) => it.integrate && spots.get(it.id).integrated.length > 0).map((it) => it.id)
    if (!halt) await smokeAfter(g.picked, integratedIds, `wave ${wave}`)
  }

  runs.forEach((r, i) => {
    const we = waveEntries[i]
    if (we.rejected) {
      held.set(r.task.id, taskPhaseDir(r.task))
      we.entry.result = 'BLOCKED'
      we.entry.waiting = we.rejected
      waitingOnOwner.push({ id: r.task.id, action: we.rejected })
      return
    }
    // phase review: the completed tasks wait for the review of their phase.
    if (cfg.reviewMode !== 'phase' || !we.integrate || held.has(r.task.id)) return
    const dir = taskPhaseDir(r.task)
    const item = { id: r.task.id, file: r.task.file, done: we.entry.done, commits: hashesOf(we.entry.commits) }
    pendingPhase.set(dir, [...(pendingPhase.get(dir) || []), item])
  })
}
flush()

// What the run leaves without review: a phase with a held task, or a run that stopped first.
for (const [dir, items] of pendingPhase) {
  const ids = [...held.keys()].filter((id) => held.get(id) === dir)
  const why = ids.length > 0 ? `${ids.join(', ')} wait for the owner (conflict or open review)` : `the run stopped (${stop}) first`
  notes.push(`phase review of ${dir} not run: ${why}; tasks completed there: ${items.map((it) => it.id).join(', ')}`)
}

// A pause still open when the run stops: the owner resumes its tasks after the fix.
for (const p of pauses.values()) {
  if (p.state !== 'open' || p.ours.every((id) => !pausedBy.has(id))) continue
  const ids = p.ours.filter((id) => pausedBy.has(id))
  notes.push(`the pause of ${p.fix} is still open at the stop (${stop}): ${ids.join(', ')} wait for it`)
  waitingOnOwner.push({ id: p.fix, action: `when ${p.fix} is done${p.marker ? `, remove its line from ${cfg.folder}/.pause and` : ','} relaunch ${ids.join(', ')} from their Next step` })
}

return {
  stop,
  waves,
  language,
  progress,
  entries,
  journal: blocks.map((b) => renderBlock(b, language)),
  launches,
  waitingOnOwner,
  refusedCommands,
  notes,
  reviewMode: cfg.reviewMode,
  reviews,
  regressions,
  rootChecks,
  conflicts,
  pauses: [...pauses.values()].map((p) => ({ fix: p.fix, kind: p.kind, reporter: p.reporter, ids: p.ids, reverify: p.reverify, state: p.state })),
  outsideOwns: outsides,
  workspace,
  worktrees: [...spots.values()].map((w) => ({
    id: w.id, path: w.path, branch: w.branch, state: w.state, uncommitted: w.uncommitted, integrated: w.integrated, removable: w.removable
  }))
}
