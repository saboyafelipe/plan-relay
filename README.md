**English** | [Português](README.pt-BR.md)

# plan-relay

[![CI](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml) [![Visual Studio Marketplace version](https://img.shields.io/visual-studio-marketplace/v/saboyafelipe.plan-relay)](https://marketplace.visualstudio.com/items?itemName=saboyafelipe.plan-relay) [![License: MIT](https://img.shields.io/github/license/saboyafelipe/plan-relay)](LICENSE)

Work plans split into tasks, run by coding agents, one task per session. You write a plan (or map one from a document); the agent runs it task by task, resumes where it stopped and, on autopilot, drives the whole plan and stops when it needs you.

Today plan-relay ships adapters and panels for **Claude Code** + **VS Code** (`hosts/vscode/`, `agents/claude-code/`) and **Antigravity** (`hosts/antigravity/`, `agents/antigravity/` — an MCP App control panel, skills, `worker` subagent, lifecycle hooks, and optional `run_workflow` autopilot).

![The plan-relay panel in VS Code, showing a sample plan](docs/panel.png)

## Requirements

- **Claude Code** or **Antigravity**, where the plugin's skills run.
- **`jq`** on the PATH. The panel footer warns you when it is missing.
- **On Windows,** Git Bash or WSL: the scripts are `sh`. Task files saved with CRLF line endings are read like LF ones, but CI runs only on macOS and Linux: Windows is not tested there.
- **Node** for the Antigravity plugin, which runs its MCP server with it; **Node and npm** to build either package from a clone.

## Install, update and remove

[`install.sh`](install.sh) installs, updates, removes and lists Plan Relay on each host, from the released packages. It needs no clone:

```sh
curl -fsSL https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh | sh -s -- <host> <action>
```

To read it before it runs, download it first: `curl -fsSLO https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh`, then `sh install.sh <host> <action>`. The examples below use that form.

| Action | Claude Code | Antigravity | VS Code |
|---|---|---|---|
| Install | `sh install.sh claude-code install` | `sh install.sh antigravity install` | `sh install.sh vscode install` |
| Update | `sh install.sh claude-code update` | `sh install.sh antigravity update` | `sh install.sh vscode update` |
| Remove | `sh install.sh claude-code uninstall` | `sh install.sh antigravity uninstall` | `sh install.sh vscode uninstall` |
| What is installed, from where, and its skills | `sh install.sh claude-code status` | `sh install.sh antigravity status` | `sh install.sh vscode status` |
| Install or rebuild from a clone | `sh install.sh claude-code install --from <clone>` | `sh install.sh antigravity install --from <clone>` | `sh install.sh vscode install --from <clone>` |

- **Claude Code:** adds the marketplace at the `claude-code-stable` branch, which holds the last released version, and installs `plan-relay` (skills in English) or `plan-relay-pt-br` (skills in Brazilian Portuguese, commands `/plan-relay-pt-br:…`). The package follows `$LANG`; `--lang en` or `--lang pt-BR` picks it. Install one of the two, not both. `--scope project` installs it in the current project instead of for your user. Open a new session after an install or an update.
- **Antigravity:** downloads the bundle of the latest `antigravity-v*` release, checks it against the release's `SHA256SUMS` and extracts it to `~/.gemini/config/plugins/plan-relay/`, where Antigravity finds it; `--version X.Y.Z` picks a release. A failed check installs nothing and keeps the copy you had. The plugin needs `node` and `jq` on the `PATH`. Restart Antigravity, or open a new conversation, to load it.
- **VS Code:** installs `saboyafelipe.plan-relay` from the marketplace with the editor's CLI; `--editor cursor` (or `codium`…) for another editor. While only a pre-release exists, it installs the pre-release. The extension can also install the Claude Code plugin from its panel.

**From a clone,** to try what is not released yet: `--from <clone>` works with `install` and `update` on every host. Run `npm ci --ignore-scripts` in the clone first (and `npm ci --ignore-scripts --prefix hosts/mcp-app` for Antigravity); the script says what is missing.

- **Claude Code:** the marketplace becomes the clone, which Claude Code reads on every session; `update --from` rebuilds its `dist/` (`tools/build.sh`) after a change in `core/` or `agents/`. A marketplace already added from another origin stays until you add `--switch`, which removes the plugin from every scope and installs it again in `--scope`.
- **Antigravity:** builds the plugin from the clone into the same folder. It is a copy, so run `update --from` after each change. `status` says where each copy came from (`release …` or `local <clone> @ <commit>`), and `install` without `--from` replaces a local copy with the release, even at the same version.
- **VS Code:** packages the clone's `.vsix` and installs it over the store's. Turn off auto-update for the extension, or the store's next version replaces it.

By hand, the same steps are:

- **Claude Code:** `claude plugin marketplace add saboyafelipe/plan-relay#claude-code-stable` and `claude plugin install plan-relay@plan-relay`; `claude plugin marketplace update plan-relay` and `claude plugin update plan-relay@plan-relay`; `claude plugin uninstall plan-relay@plan-relay` and `claude plugin marketplace remove plan-relay`; `claude plugin list`. A marketplace added without `#claude-code-stable` reads `main`, the development state: remove it and add it again.
- **Antigravity:** download `plan-relay-antigravity-<version>.tar.gz` and `SHA256SUMS` from the release, `sha256sum -c SHA256SUMS`, then `tar -xzf plan-relay-antigravity-<version>.tar.gz -C ~/.gemini/config/plugins`; remove the `plan-relay` folder to uninstall. With the Antigravity CLI, `agy plugin list` and `agy plugin uninstall plan-relay` also work. [hosts/antigravity/README.md](hosts/antigravity/README.md) has the details.
- **VS Code:** `code --install-extension saboyafelipe.plan-relay` (`--pre-release` while only a pre-release exists), `--force` to update, `code --uninstall-extension saboyafelipe.plan-relay`, `code --list-extensions --show-versions`.

## First use

1. Install the Claude Code plugin and the VS Code extension, as in the section above: `sh install.sh claude-code install` and `sh install.sh vscode install`.
2. In a Claude Code session at the root of your project, map a document: `/plan-relay:map <document>.md`. The skill designs the tasks, waits for your approval and writes the plan to `agent_plans/<name>/`.
3. Open the project in VS Code, trust the workspace when asked, open the panel ("Plan Relay" icon in the secondary side bar) and click "Run" on a free task, or "Run plan" for autopilot.
4. If something is missing from your environment, `/plan-relay:check` tells you what it is and how to fix it.

Using **Antigravity** instead of Claude Code + VS Code? `sh install.sh antigravity install` installs the multilingual plugin (panel, skills, worker and hooks); [hosts/antigravity/README.md](hosts/antigravity/README.md) describes it.

## The pane in Claude Code

Claude Code itself shows the plans too, in a "Plan Relay" pane that the plugin brings, with the same tabs as the VS Code panel (Now, Plans, History, Ideas).

- **Where it appears:** it opens by itself in the terminal (when the window has 144 columns or more) and in the Code tab of the Desktop app, whenever the project has `agent_plans/` at its root. In VS Code it does not open, because the extension already shows the panel there. `/plan-relay-panel` reopens it on any surface, even in a project without `agent_plans/`. In the Desktop app, while the pane is closed in a project with `agent_plans/`, an «Open Plan Relay» button in the band above the prompt reopens it with a click, since no menu of the app can open a plugin's pane.
- **Minimum version:** Claude Code 2.1.337 or newer. `/plan-relay:check` warns you when the installed one is older, and only the pane is left out: the skills keep working.
- **Actions:** the buttons that need the agent (run a task, run the plan, map or refine an idea) run the skill in the current session. Giving up a task, reopening it and deleting a plan are done by the pane itself, after a confirmation, with the plan's own `task.sh`. A deleted plan goes to `agent_plans/_trash/`, where you can recover it (in VS Code it goes to the system trash).
- **What differs from the VS Code panel:** a short list, in [docs/claude-code-pane.md](docs/claude-code-pane.md).

## From a finished plan to the archive

The panel has four tabs. Now and Plans show only the active plans, those with a task that is not yet `done`, `cancelled` or `abandoned`. A plan whose tasks are all finished leaves them and goes to History.

1. **Finished.** The plan is still in `agent_plans/<plan>/`. History lists it at the top, under "Done, to archive", with an "Archive" button.
2. **Archive.** "Archive" (or `/plan-relay:archive <plan>`) runs the `archive` skill. It refuses a plan with an open task, writes the plan's `SUMMARY.md`, offers to harvest what is worth keeping, and, in the Desktop app, offers to archive the sessions the tasks ran in (Antigravity: use "Archive completed" in the panel). It also cleans up leftover worktrees and local branches, asking before anything that is not safe, and ends with `sh agent_plans/<plan>/task.sh archive --yes`.
3. **Archived.** The whole folder is now in `agent_plans/_archive/<plan>/`, which is not a plan for anything that looks for active plans. A name that is taken becomes `<plan>-2`, `-3`… History lists the archived plans below the finished ones, the most recent first.

The `SUMMARY.md` has two halves. The data half is generated from the task headers, the autopilot journals and the timeline: the dates, the time range of each phase, the tasks done, cancelled and abandoned, the subtasks, the escalations, the runs, the tokens and the link to the plan's pull request. The narrative half is text the agent writes under the title: what was delivered, the decisions that matter and the lessons. Each session's tokens are summed into a `Tokens:` line of the task header by a hook, and the events of the plan (claims, closes, runs, handoffs) are appended to `notes/timeline.tsv`.

In History, an archived plan has a card with its duration, tasks, a strip of its phases in time, the tokens and the pull request link. A click opens the summary screen. A task's detail shows its goal, its tokens and its timeline, and the panel can draw the dependency graph of a plan with its critical path.

## In the Claude Desktop app

In the Code tab of the Claude Desktop app, the plugin uses what the app offers on top of the pane:

- **Screens in the conversation:** the plugin's MCP server draws three read-only screens: the plan graph, the run summary (the totals, the phases with a table of tasks with result, level · model, time, tokens and escalation, what is left for you, the telemetry per model and the commits waiting for a push) and the full steps and checklist of a `human` task. Ask for them in words ("show the graph of `<plan>`") or use the pane's "View graph", "View run summary" and "Full steps ›" buttons. The server needs `node` on the PATH.
- **Pane with "Waiting on you" and run review:** the first tab, Now, opens with the `decision` and `human` tasks that wait on you and takes your answer, and each plan card has the "Last run" section of its newest autopilot journal.
- **Workflow mode of `/plan-relay:run`:** the autopilot runs as a deterministic script (`Workflow` tool) that launches one worker per free task, each in its own git worktree, checks each report, relaunches once on a stronger model when a worker fails, and has a reviewer at the end of each phase. Without the tool, the run is the same autopilot with background subagents.
- **One session per task:** `/plan-relay:plan <plan>` can open the chosen task in a new session of the app, with a title, nested under the current one in the sidebar, when you choose "New session" in the briefing card. The new session claims the task itself.
- **Plan mode and previews:** `/plan-relay:map` submits the design for your approval before writing anything, and `map` and `refine` show the options of a question side by side.
- **Scheduling:** `/plan-relay:schedule` shows a card (title, time, folder, model and the exact prompt) and, after your yes, creates the scheduled task that writes the daily summary of your plans (read only). It tells you which permission mode the task was saved with.
- **Lifecycle hooks:** a task header's `Status:` cannot be written outside `task.sh`; a session with a task in progress does not end without its `Next step:` in the `## Log`; compacting the context keeps the tasks in progress and their next steps; and a worker's report is checked against the shape the autopilot expects.

## When a feature is missing

Each native feature is used when the session has it, and has a fallback when it does not. No minimum version of Claude Code is declared. `/plan-relay:check` tests each one and says which is missing and what falls back; when a call fails or is refused in the middle of a skill, the skill uses the fallback in that step, says so in one line and does not retry.

| Feature | With it | Without it |
|---|---|---|
| Session tools of the app | Each task runs in its own session | The task runs in the current session |
| Plan mode | `map` submits the design and writes only after your approval | `map` shows the design as text and waits for your answer in the conversation |
| Previews in question cards | `map` and `refine` show the options side by side | Text before the card |
| Workflow | `run` uses the deterministic script | `run` uses the conductor with background subagents. `check` also warns when Workflow is turned off in the settings or by `CLAUDE_CODE_DISABLE_WORKFLOWS` |
| `PreCompact` hook | The summary keeps the tasks in progress and their next steps | The context warning by estimate, which is always on |
| `FileChanged` hook | The pane refreshes when a plan file changes | The pane checks the plan files every minute |
| MCP Apps | Graph, run summary and a `human` task's steps appear as screens | The agent answers in text. `check` warns when `node` is missing |
| Scheduled tasks | `schedule` creates the daily summary | `schedule` says that only the Desktop app has scheduled tasks and gives the command to run by hand: `sh <plugin>/scripts/summary.sh agent_plans/<plan>` |

Hooks cannot be detected: they are always declared, and a version that does not know an event ignores it.

## Reading the plugin folder

The skills read files from the plugin's own folder (`COMMANDS.md`, the autopilot worker's prompt), which is outside your project. In the manual permission mode, Claude Code asks once per session, on the first of those reads, with the "Read outside the working directories" dialog. Auto mode reads without asking, so you see the dialog only outside it. A background worker of `/plan-relay:run` has nobody to answer the dialog, and its read is refused.

A plugin cannot grant itself that read. To never be asked, save an allow rule for the plugin folder in your user settings (`~/.claude/settings.json`). `/plan-relay:check` prints the exact rule with your folder written out; for a plugin installed from the marketplace it looks like this, with the folder above the version so that an update stays covered:

```json
{
  "permissions": {
    "allow": ["Read(//home/dev/.claude/plugins/cache/plan-relay/plan-relay/**)"]
  }
}
```

## A task file

Each task is a Markdown file in a phase folder of the plan, `agent_plans/<plan>/phase-<n>-<slug>/`. The lines above the title are the header that the scripts and the panel read; the sections below it are for the agent and for you. Trimmed:

```markdown
Status: in-progress
Started: 2026-03-02T09:14Z
Type: code
Track: search
Tier: mid
Blocked by: <the ID of the task that writes the recipes>

# <ID> - Ingredient index

## Goal
The build writes `out/index.json`, which maps each ingredient to the recipes that use it.

## Read first
## Deliverables
## Steps

## Done when
- [x] `npm test -- index` passes, with the shared ingredient listing both recipes.
- [ ] `## Log` filled in.

## Log
### 2026-03-02 — session 1
- Done: the index and its test, green.
- Next step: call the index from `build` and check `out/index.json`.
```

`Status:` changes only through the plan's `task.sh` (`claim`, `close`…), and `close` refuses while a `- [ ]` is left under `## Done when`. A session that stops writes its `Next step:` in the `## Log`, and the next one, days later and without memory of this one, resumes from there. The whole file is [fixtures/task-example.md](fixtures/task-example.md); every key is in the [plan contract](core/contract/contract.md).

## Wide plans

When you map a plan, the `map` skill asks «time or cost», next to the profile. With «cost» the plan is cut as before, one delivery after another. With «time» it is cut wide, for many agents at once, and `plan.json` records `"shape": "wide"`. Each phase then has a foundation (the contracts: types, interfaces, stubs and the tests of the contract, red), leaves that run in parallel, an assembly and a verification.

A wide plan adds two header keys to each task:

- **`Owns:`**, the globs of the files the task changes, separated by commas (`Owns: core/parser/**, core/parser.test.ts`). Two tasks with no `Blocked by:` path between them cannot own overlapping files; `map.sh` refuses the pair, and `status.sh` suggests running together only the tasks that do not collide.
- **`Role:`**, one of `contract`, `leaf`, `assembly` or `verify`. Every task of a wide plan has one.

`close` also runs again the commands that prove the task: an item of `## Done when` that is only a command between backticks (``- [x] `npm test` ``) runs with a limit of 300 seconds, and a failure refuses the close and shows the end of its output. Other items are not run. A task whose `Blocked by:` has a fix that is not done yet is shown as paused. How the autopilot runs a wide plan and pauses it is in [docs/autopilot.md](docs/autopilot.md).

## Support levels by agent

| Level | What the agent needs | What it delivers | Who is there |
|---|---|---|---|
| 1. Protocol | read Markdown and run a command | run and resume tasks by following the plan's `README.md` | any agent |
| 2. Commands | installable slash commands, skills or prompts | ideas, mapping, briefing, run by command | Claude Code, Antigravity |
| 3. Autopilot | parallel subagents, hooks, structured questions | drive the plan unsupervised | Claude Code, Antigravity |

Claude Code and Antigravity are proven today across all three levels. Level 1 holds for any agent that reads Markdown and runs `sh`; levels 2 and 3 depend on what the agent offers, and no other agent has been validated.

## Limits

- **5-hour quota:** autopilot in Claude Code can read your subscription usage with a real call to Claude Code. It is off until you turn it on, from the panel's ⋯ menu ("5-hour window gate…") or with `PLAN_RELAY_WINDOW=on`. See [docs/development.md](docs/development.md#5-hour-window) for the costs.
- **Pane in the Desktop app:** "View graph", "View run summary" and "Full steps ›" exist only in the Desktop app's pane, not in the terminal or in VS Code. The "Last run" section of the pane has no telemetry per model, no approve/review of an autopilot decision (the plugin's server is read-only, so that stays in Antigravity), no `git` state of the commits waiting for a push and no button to open the journal; the run summary screen has the telemetry, the time and the tokens of each task, and the `git` state. The tokens come from the journal's `- Tokens:` line, which only the run with background subagents writes. Each answer in "Waiting on you" costs one turn of the agent and waits for the session to be free. More in [docs/claude-code-pane.md](docs/claude-code-pane.md).
- **Workflow mode:** the worktrees live in `<project>-worktrees/<plan>`, outside the project folder. The run integrates and checks finished work by itself. A cherry-pick that conflicts gets a worker that rebases the task's branch onto the plan branch and joins the two sides, and the task is integrated again. Only when the two sides cannot both stand does the task stay `in-progress`, with its commits on the branch `wf/<plan>/<ID>` and the choice for you to make. The journal of an interrupted run, resumed in a new session, is only in the `## Log` of each task. The conductor removes the worktrees, and only the integrated ones.
- **Run without Workflow mode:** the conductor drives the workers from the session's own context. In the Code tab of the Desktop app, the app itself takes about 86k tokens of that context before the run reads the plan (system prompt, tools, connectors and the list of skills), and the context warning comes near 300k (`PLAN_RELAY_CONTEXT_LIMIT`). The session reaches the warning sooner than the size of the plan suggests and hands off; the next session resumes from the journal. Each worker report also reaches the conductor twice, as the agent's message and as the task notification, which the app decides. Workflow mode runs the loop outside the session's context and does not have this limit.
- **Antigravity global session launch:** MCP child processes do not receive Antigravity language-server credentials until an agent turn runs a command and registers them over the in-memory FIFO bridge; until then, actions in `global` view copy prompts to the clipboard cleanly without blocking.

## Accessibility

Accessibility is a requirement of the panel, checked by its tests like any other rule. The VS Code panel guarantees:

- **Keyboard:** each tree (the tasks of a plan, the ideas) is one Tab stop, and the actions of a task or an idea are also in the detail that opens from its tree item.
- **Not only color:** no state is told only by a color or a tooltip. The Now tab says in its name how many tasks wait on you; a dependency still missing says so in its name.
- **Announced changes:** one live region says the host notices and the filter count when they change.
- **System settings:** under forced colors (high-contrast modes of the system), toggled controls take the system highlight and each status keeps its own shape; with reduced motion, nothing spins.
- **Contrast inherited from the theme:** the panel has no color of its own; every color comes from the editor theme, so its contrast is the theme's, and the high-contrast themes of VS Code apply as they are.

How it is tested: `core/panel/src/a11y.test.ts` checks the cases above on the DOM the panel draws, and `core/panel/src/axe.test.ts` runs the WCAG 2.x A and AA rules of axe-core over each view, with a planted violation that proves it fails. Contrast is not measured there: the test DOM has no layout, and the colors are the theme's.

### The pane in Claude Code

The pane draws with the controls of Claude Code, not with a DOM, so the guarantees are not the same:

- **Holds:** every action is a button in the focus ring of the surface, reached with Tab and Enter, and none appears only on hover. No state is told only by a color: each task and idea state has its own text or glyph. Every color is a theme color, so the contrast is the one of your theme.
- **Holds in part:** the tree has one Tab stop per row, because the surface has no roving focus. The system's forced-colors highlight is up to the surface. Nothing animates.
- **Does not hold:** changes are not announced, because there is no live region; notices appear as text in the pane.

How it is tested: `hosts/claude-mod/src/a11y.test.ts` runs four checks over the elements of each view (actions are buttons with a key and a text, states are distinct without color, only theme keys are used, no timer animates).

## Documentation

- [hosts/vscode/README.md](hosts/vscode/README.md): the VS Code extension, its requirements and settings.
- [docs/claude-code-pane.md](docs/claude-code-pane.md): the pane inside Claude Code and how it differs from the VS Code panel.
- [hosts/antigravity/README.md](hosts/antigravity/README.md): the Antigravity MCP App + plugin bundle, requirements and installation.
- [ARCHITECTURE.md](ARCHITECTURE.md): the layers, how they depend on each other and the design principles.
- [core/contract/contract.md](core/contract/contract.md): the plan contract (header, status, log).
- [CONTRIBUTING.md](CONTRIBUTING.md): how to propose a change.
- [docs/autopilot.md](docs/autopilot.md): `/plan-relay:run`, the autopilot that drives a whole plan and stops when it needs you.
- [docs/development.md](docs/development.md): repository layout, plugin build, test suites, the extension in development, state of the scripts.
- [SECURITY.md](SECURITY.md): how to report a vulnerability, in private.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.

## License

MIT. See the [LICENSE](LICENSE) file.

plan-relay is an independent project, not affiliated with or endorsed by Anthropic or Microsoft. Claude Code and Visual Studio Code are trademarks of their respective owners.
