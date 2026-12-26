# Changelog

The changes of each plan-relay version are listed here, per package. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and the versions follow [Semantic Versioning](https://semver.org/). Each package has its own version and tag: `claude-code-vX.Y.Z` for the Claude Code plugin, `vscode-vX.Y.Z` for the VS Code extension and `antigravity-vX.Y.Z` for the Antigravity plugin.

## [Unreleased]

### Added

- A `Size:` line (`small`, `medium` or `large`) in the header of every task an agent runs, asked for wherever an agent creates a task. A project can replace the default size table with `agent_plans/_sizes.tsv`.
- A forecast of what is left of a plan, in minutes for each number of workers and in tokens (scripts version 29): `status.sh` prints it and `status.sh --json` has it in the optional key `forecast`. Once 5 done tasks of a tier have their time or tokens recorded, the numbers of that tier follow them. It does not count the owner's time or the subtasks created later.
- The preflight of `run` shows a trade-off table before it asks how many workers to run, and each option carries its time.
- A forecast card on an open plan in the Claude Code pane and in the Antigravity panel.

### Fixed

- `task.sh close` no longer leaves a process running when a `## Done when` command hits the time limit while it is starting a child (scripts version 28): the time limit freezes the command and all its descendants with STOP before it sends TERM or KILL, so a child forked between the process listing and the signal is not orphaned.

## [antigravity-v0.1.0] - 2026-12-17

First release of the Antigravity plugin: one multilingual package (English and Brazilian Portuguese, picked from `PLAN_RELAY_LANG`, the plan or the system), with nothing to build.

### Added

- A Plan Relay panel (MCP App) in the conversation side pane and in the workspace view: progress by phase, the tasks in progress, free and waiting on you, the ideas, the History of finished and archived plans with their summaries, the dependency graph, and giving up, reopening and deleting with a preview of what changes.
- The skills `idea`, `refine`, `map`, `plan`, `archive`, `run` (autopilot with background workers, or a deterministic loop through `run_workflow`), `schedule`, `check` and `handoff`, and the `worker` agent.
- Hooks that inject the plugin root at session start, warn before the context runs out, refuse editing a task's `Status:` outside `task.sh` and ask for the `Next step:` of a task in progress.
- Install with no clone: `sh install.sh antigravity install` downloads this release, checks it against `SHA256SUMS` and extracts it to `~/.gemini/config/plugins/plan-relay/`; `update`, `uninstall` and `status` do the rest.

## [claude-code-v0.2.0] - 2026-12-17

### Added

- `install.sh` at the root of the repository installs, updates, removes and lists Plan Relay on Claude Code, Antigravity and VS Code, from the released packages and with no clone (`curl -fsSL …/install.sh | sh -s -- <host> <action>`). `--from <clone>` installs or rebuilds from a clone instead, to try what is not released yet, and `status` says where each copy came from. The README has an "Install, update and remove" section with it and the same steps by hand.
- `/plan-relay:archive` and `task.sh archive --yes` (scripts version 27): archive a finished plan. The skill refuses a plan with an open task, writes a `SUMMARY.md` (a data half generated from the task headers, the journals and the timeline, and a narrative the agent writes), offers to harvest, to archive the Desktop sessions of the tasks and to clean up worktrees and branches, and moves the plan to `agent_plans/_archive/<plan>/`.
- A History tab in the panel and in the Claude Code pane, with the finished plans to archive and the archived ones as cards that open a summary screen; Now and Plans list only active plans. The task detail shows the goal, the tokens and the timeline, and the panel draws the dependency graph with its critical path. `status.sh --json` has the new keys `plan_state`, `goal` and, per task, `tokens`.
- A `Tokens:` line in the task header, summed by a hook from the session transcripts, and the `Session:`, `Desktop session:` and `Worker:` lines the scripts write in the `## Log`; `notes/timeline.tsv` records the claims, closes, runs and handoffs of a plan.
- A "Plan Relay" pane inside Claude Code, in the terminal and in the Code tab of the Desktop app, with the Now, Plans and Ideas tabs of the VS Code panel. It opens by itself when the project has `agent_plans/` (in the terminal, from 144 columns), and the `/plan-relay-panel` command reopens it on any surface. In the Desktop app, an «Open Plan Relay» button in the band above the prompt reopens the closed pane with a click. Its documentation is in `docs/claude-code-pane.md`.
- The pane is drawn in the look of the Desktop: three tabs (the keys 1, 2 and 3 switch them, with a count of what waits on you beside Now), cards with a progress bar and ring, a task's detail right below its line, confirmations inside the card that asked for them, a line that lights up under the pointer, and the key F for the filters. `npm run preview` draws the pane in a browser and `npm run test:drawing` compares each screen with its reference.
- A line `- Tokens: <n>` in the autopilot journal, which the run summary reads for the tokens of each task. The run with background subagents copies it from each worker's notification; in Workflow mode, a new `SubagentStop` hook reads the last usage in the transcript of each workflow agent and records only the task ID and the count, in a `.tokens/` folder of the plan that git ignores.
- Actions in the pane: the buttons run the skills in the current session; giving up a task, reopening it and deleting a plan are done by the pane after a confirmation, with the plan's own `task.sh`.
- `task.sh trash --yes` (scripts version 24): moves a plan to `agent_plans/_trash/<plan>-<UTC stamp>` and puts a `.gitignore` with `*` in `_trash/`.
- `/plan-relay:check` warns when the installed Claude Code is older than the version the pane was tested on (2.1.337), and says that only the pane is left out.
- In the Claude Desktop app, a read-only MCP server (`plan-relay`) that draws three screens in the conversation, in the look of the pane and in the language of the plan: the plan graph with the pane's legend, the run summary in the shape of a workflow screen (totals, phases with the time and tokens of each task, and what is left for you) and the full steps and checklist of a `human` task. It needs `node` on the PATH and registers its tools only when the app can draw screens. The pane has "View graph", "View run summary" and "Full steps ›" buttons for them.
- A "Waiting on you" section at the top of Now, with the `decision` and `human` tasks that wait on you, whose answers go to the agent through the `plan` skill after a confirmation, and a "Last run" section in the plan card, read from the newest autopilot journal.
- Workflow mode of `/plan-relay:run`: when the session has the `Workflow` tool, the autopilot runs as a deterministic script, one worker per free task in its own git worktree, with one relaunch on a stronger model and a reviewer per phase. Without the tool the run keeps using background subagents.
- `/plan-relay:plan` can open a task in a new Desktop session; `/plan-relay:map` submits its design through plan mode and `map` and `refine` show previews in their questions, each when the session has the feature.
- `/plan-relay:schedule` creates, after your confirmation, the Desktop scheduled task that writes the daily summary of your plans.
- New hooks: a guard that refuses writing a task's `Status:` outside `task.sh`, a stop check that asks for the `Next step:` of a task in progress, a `PreCompact` handoff, a check of each worker's report and a `FileChanged` signal that makes the pane refresh when a plan file changes.
- `/plan-relay:check` tests each native feature (the scripts see `node` and a turned-off Workflow, the agent sees the session's tools) and says which one is missing and what falls back. The README has a section on it.

- The wide plan shape (scripts version 26): `/plan-relay:map` asks «time or cost», and «time» cuts the plan for many agents at once, with `"shape": "wide"` in `plan.json`, the header keys `Owns:` and `Role:` on every task, and a foundation, leaves, an assembly and a verification in each phase. `map.sh` refuses two tasks whose `Owns:` overlap with no `Blocked by:` path between them, and a `Blocked by:` cycle in any plan, and `status.sh` suggests tasks to run together by their files, not only by `Repos:`.
- A paused task (scripts version 26): an `in-progress` task whose `Blocked by:` has a fix that is not done is shown as paused, in `status.sh`, the panel and the pane. It holds no files against its own subtasks that it waits on, so they can run while it waits.
- `task.sh close` runs the command of each `## Done when` item that is a single command between backticks, with a limit of 300 seconds, and refuses to close when it fails (scripts version 26). `--cwd` says where it runs.
- A contract error pauses the tasks it affects on autopilot: the worker reports `CONTRACT-BREAK` and `OUTSIDE-OWNS`, the conductor writes a `.pause` marker, a hook warns each worker of the run, and the paused tasks are relaunched after the fix. A request outside `Owns:` never leaves the worker waiting on a task that waits on it, and before stopping for lack of work the run cuts the edge of a subtask that waits on its own parent. Documented in `docs/autopilot.md`.
- The `run` preflight suggests the parallelism from the widest layer of the plan, up to 16, and warns when `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` is not set.

### Changed

- The context warning comes near 300k tokens by default instead of 150k, so a session in the Desktop app, which starts with a large share of its context taken, is not sent to hand off early. `PLAN_RELAY_CONTEXT_LIMIT` still sets another limit.
- Install from the `claude-code-stable` branch: `claude plugin marketplace add saboyafelipe/plan-relay#claude-code-stable`. Each release moves that branch to its tag, so an install gets the last released version instead of the development state of `main`.
- Counts agree with their number in English and in Portuguese («1 task run», «2 tasks run») in the pane, the MCP screens and the panels, instead of writing «task(s)». The "Last run" section counts a relaunched task once. The give-up, reopen and selftest messages of the plan scripts put the count after a label (scripts version 25).

### Fixed

- The context warning now reaches a worker of a Workflow run: the hook measures the worker by its own transcript, not the conductor's.

## [claude-code-v0.1.0] - 2026-11-16

First public release of the Claude Code plugin.

### Added

- Skills: `map` (turns a document into a plan of tasks under `agent_plans/<name>/`), `plan` (briefing, running and resuming a task; cancelling by replacement, giving up at the owner's request after showing the graph, and reopening), `run` (autopilot with parallel workers and baton passing), `handoff`, `check` (what the environment lacks), `idea` and `refine` (ideas still to be mapped, refined by interview).
- Plan contract 1: `plan.json`, task headers, `status.sh --json` with a JSON Schema and a conformance suite, and the `status.sh`, `task.sh` and `map.sh` scripts copied into the plan. `task.sh` covers `claim`, `release`, `close`, `cancel`, `giveup` and `reopen`.
- The plan scripts read a task saved with CRLF line endings like one saved with LF, and a task file name with spaces like any other; `status.sh` and `map.sh` refuse an option they do not know instead of taking it as a filter, and the three scripts print their usage with `--help` or `-h`; a task id that more than one file has is listed on its own, and no verb changes it until the files are renamed.
- Plans in pt-BR or in English: a plan with `language: en` has no fixed Portuguese text in the output of its scripts or in `MAP.md`.
- The plugin ships in two languages from the same marketplace: `plan-relay`, with the skills in English, and `plan-relay-pt-br`, with the skills in Brazilian Portuguese and the `/plan-relay-pt-br:` prefix. Both come in two model profiles, full and lean. The scripts that run outside a plan speak the language of the package.
- Hooks that give the skills the plugin path and warn when the session context is near its limit.
- The autopilot runs in the VS Code Agents window: the briefing comes as text before the questions, a refused command is reported as refused by the permission system and never as the owner's refusal, the journal closes even when the commit is refused, and in a session without a subscription (API key, proxy, Copilot account) the 5-hour window probe is skipped.

## [vscode-v0.1.0] - 2026-11-16

First public release of the VS Code extension.

### Added

- A panel in the secondary sidebar with the plans of the workspace: progress by phase, the tasks in progress, free and waiting for the owner, and the ideas.
- A "Now" tab with what needs action: a card per plan (first the ones with a task for you) with "Run plan" and "Log", and collapsible sections. Clicking a task, even a blocked one, opens its detail; the play button runs or resumes it.
- Actions that open the agent with the prompt ready: run or resume a task, run the plan on autopilot, create tasks from a document, refine an idea.
- Installing the plugin from the panel, in the package of the VS Code language, and a footer that says what the environment lacks.
- Giving up a task from the panel, with a confirmation that shows everything that falls with it, and reopening it.
- The plan state is read in TypeScript, without running scripts from the workspace, with the same rules as the plan scripts (CRLF line endings, file names with spaces, a duplicated task id).
- A user interface in English and in Brazilian Portuguese.
- Public documentation in English, each document with a pt-BR counterpart next to it.

The full list is in `hosts/vscode/CHANGELOG.md`, which is what the store shows.
