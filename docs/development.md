# Developing plan-relay

Repository layout, installing from a clone, building the plugin, the test suites, the extension in development and the execution details. For what plan-relay is and how to start using it, see the [README](../README.md). The paths below start at the repository root.

## Layout

```
.claude-plugin/marketplace.json         ← the `plan-relay` marketplace: plan-relay → dist/claude-code-en, plan-relay-pt-br → dist/claude-code
core/                                   ← single source, with nothing about any agent or editor
  contract/                             ← contract.md, schema/ (JSON Schema) and conformance/ (conformance suite)
  template/                             ← the task map template the skill copies (protocol, status.sh, task.sh, map.sh, selftest.sh) and the idea one (idea.md), with template/en/ (the English text) and template/tests/
  scripts/                              ← boundary.sh, summary.sh, check.sh, idea.sh, with scripts/tests/
  i18n/                                 ← the @plan-relay/i18n package: the short texts per language (pt-BR.json, en.json, x-test.json), read by the panel and embedded in the plan and plugin scripts
  reader/                               ← the @plan-relay/reader package, TypeScript with no host API: finds the plans and computes the state of status.sh --json without running it, with conformance over core/contract/conformance (the tests run in the root vitest)
  panel/                                ← the @plan-relay/panel package, TypeScript with no host or Node API: view model, render, CSS and panel messages
agents/                                 ← the adapter for each coding agent
  claude-code/                          ← what only Claude Code uses
    .claude-plugin/plugin.json          ← name, version, description, author; .claude-plugin/icon.png, the icon
    agent.conf                          ← the values of the {{AGENT_…}} markers of core/ (skill prefix, question tool, model of each Tier:)
    agents/worker.md                    ← the plan-relay:worker agent, the worker of /plan-relay:run
    en/                                 ← the skills, COMMANDS.md and worker.md in English, laid over the pt-BR ones in the dist/claude-code-en/ package
    i18n/                               ← the per-language texts of the adapter scripts (context-hook.sh, window.sh, check-agent.sh), embedded like those of core/i18n
    COMMANDS.md                         ← how shell commands are written; the skills and the workers read it before the first one
    skills/map/SKILL.md                 ← /plan-relay:map: a plan in agent_plans/<name>/
    skills/plan/SKILL.md                ← /plan-relay:plan <plan> [ID]: briefing, execution or resumption of a task
    skills/run/SKILL.md                 ← /plan-relay:run: autopilot for a plan
    skills/run/WORKER.md                ← prompt and autonomy boundary of each worker
    skills/run/WORKFLOW.md              ← the run's Workflow mode: preflight choices, the call of plan-relay:autopilot, the journal, the worktree cleanup, the fallback to the subagent cycle and the resume
    workflows/autopilot.js              ← the run's workflow script (Workflow tool): each wave an agent reads the plan state, the script launches one worker per free task at its tier's model, checks the structured report and relaunches once on senior; the plugin serves it as `plan-relay:autopilot`; in tests/, its Node suite, left out of the package
    skills/handoff/SKILL.md             ← /plan-relay:handoff: hands over the baton
    skills/check/SKILL.md               ← /plan-relay:check: checks the environment through check.sh and says how to fix each gap
    skills/idea/SKILL.md                ← /plan-relay:idea: an idea in agent_plans/_ideas/<slug>.md, counted by scripts/idea.sh
    skills/refine/SKILL.md              ← /plan-relay:refine: sharpens an idea by questioning, in rounds, until it is ready
    skills/schedule/SKILL.md            ← /plan-relay:schedule: creates, after the owner's yes, the Claude Desktop scheduled task that writes the daily summary of the plans (read only)
    hooks/hooks.json                    ← SessionStart and SubagentStart → scripts/plugin-path.sh; PostToolUse → scripts/context-hook.sh; PreToolUse → scripts/guard-task-status.sh; Stop → scripts/stop-check-next-step.sh; PreCompact and SessionStart `compact` → scripts/precompact-handoff.sh; SubagentStop → scripts/worker-report-check.sh and scripts/workflow-tokens.sh; SessionStart and FileChanged → scripts/watch-plans.sh; `modules` → the Claude Code mod bundle that tools/build.sh puts beside it
    agent-scripts/                      ← window.sh, context-hook.sh, guard-task-status.sh, stop-check-next-step.sh, precompact-handoff.sh, worker-report-check.sh, workflow-tokens.sh (SubagentStop: records the tokens of each agent of a Workflow run under the task its label names, in a ledger of the plan that git ignores; with --read, the total per task for the workflow reader), watch-plans.sh, plugin-path.sh, check-agent.sh, integrated.sh (run by the workflow after a share integration: rewrites the worktree hashes in a task log and marks the Done when items proven in the root); in tests/, the suites, scenario-map.md and scenario-idea.md (validation scenarios for the map, idea and refine skills), left out of the package
    .mcp.json                           ← declares the `plan-relay` MCP server: `node ${CLAUDE_PLUGIN_ROOT}/mcp/plan-relay-mcp.mjs`, the bundle that tools/build.sh puts in mcp/
  antigravity/                          ← what Antigravity uses
    agent.conf                          ← values of the {{AGENT_…}} markers for Antigravity
    agents/worker.md                    ← background worker role definition
    en/                                 ← English overlay for COMMANDS.md, worker.md and skills/ (used by --lang en and the unified --lang auto bundle)
    i18n/                               ← per-language texts for Antigravity adapter scripts (check-agent.sh)
    COMMANDS.md                         ← literal shell command rules read before the first run_command
    skills/                             ← idea, refine, map, plan, run (including WORKER.md, JOURNAL.md, workflow.py), check, handoff
    hooks.json                          ← SessionStart -> plugin-path.sh; PreToolUse -> guard-task-status.sh; Stop -> stop-check-next-step.sh
    agent-scripts/                      ← plugin-path.sh, check-agent.sh, guard-task-status.sh, stop-check-next-step.sh, bridge-register.{sh,mjs}, and tests/antigravity.sh
dist/claude-code/                       ← the installable `plan-relay-pt-br` plugin (skills in pt-BR), generated by tools/build.sh (do not edit)
dist/claude-code-en/                    ← the installable `plan-relay` plugin, the same with the skills in English, also generated
tools/build.sh                          ← generates dist/claude-code/ and dist/claude-code-en/ from core/ + agents/claude-code/; --check verifies
tools/mod-test.sh                       ← runs the kit tests of hosts/claude-mod/kit/ with `claude plugin test`, on a temporary copy of dist/claude-code-en/ (the kit never goes into dist/)
tools/script-strings.sh                 ← rewrites the texts of core/i18n, agents/claude-code/i18n and agents/antigravity/i18n embedded in the scripts (the targets list names script, area and folder), and the task header reader and writer of core/template/header.awk; --check verifies
tools/versions.sh                       ← checks the version of each package in its manifests and a tag against it
install.sh                              ← the user installer at the root: install, update, uninstall and status of each host from the released packages, or from a clone with --from (README, "Install, update and remove"); tools/tests/install.sh proves it
tools/release.sh                        ← the release logic: bump a package (manifests and CHANGELOG), and for release.yml check the tag, take the notes, create the GitHub Release with SHA256SUMS and verify what shipped; for the owner, move claude-code-stable to a claude-code tag
tools/publish/                          ← package.json and package-lock.json with only vsce and ovsx, the store CLIs of the publishing jobs
tools/claude-cli/                       ← package.json and package-lock.json with only the Claude Code CLI of the plugin-validate CI job
tools/ci-tools.sh                       ← installs the CI linters (shellcheck, actionlint, zizmor, lychee) at fixed versions, each checked by sha256
tools/tests/                            ← the suites of tools/ (build, languages, versions, release, pt-BR, internal pointers, header, CI gates), shellcheck.sh, links.sh (local Markdown links, with lychee) and linux.sh (the suites in an Ubuntu container)
hosts/                                  ← one package per panel host (editor or app)
  mcp-app/                              ← the shared MCP App server that app hosts build on (own package-lock.json outside root workspaces); imports from no other host
    package.json, package-lock.json     ← vitest script + MCP SDK/ext-apps/zod runtime dependencies, the only copy the app hosts bundle
    tsconfig*.json, vitest.config.mts   ← solution project references (server, webview without Node types, tests)
    src/server/                         ← createMcpAppServer and its extension hooks, plan-relay:// resources, watcher, plan edits, graph, run summary and human task, and generic-server.suite.ts (the contract tests each host runs on its composed server); main.ts is the stdio entry of the Claude Code plugin (profile `screens`: only show_plan_graph, show_run_summary and show_human_task, and only for a client that announces the MCP Apps extension)
    src/webview/                        ← the browser side; sdk.ts reexports the MCP Apps SDK for the hosts' webviews
    esbuild.mjs                         ← `node hosts/mcp-app/esbuild.mjs` bundles main.ts and the three screens into dist/ (versioned); `--check` rebuilds in memory and fails when a file is stale, which `sh tools/build.sh --check` runs when `npm ci` and `npm ci --prefix hosts/mcp-app` have been done
    dist/                               ← plan-relay-mcp.mjs, graph.html, run-summary.html and human-task.html, copied by tools/build.sh into mcp/ of each Claude Code package
  antigravity/                          ← Antigravity MCP App + unified plugin installer (own package-lock.json outside root workspaces, with no dependency of its own)
    package.json, package-lock.json     ← build, vitest, and install-plugin{,:en,:pt-br} scripts; the MCP SDK comes through hosts/mcp-app
    tsconfig*.json, vitest.config.mts   ← solution project references (server, webview without Node types, tests)
    esbuild.mjs, install-plugin.mjs     ← bundles dist/{server.mjs,panel.html,graph.html,run-summary.html} and installs the Antigravity plugin (--lang auto|en|pt-BR; defaults to unified multilingual auto)
    src/                                ← TypeScript of the server extension (FIFO bridge, ConversationService client, sidecars, diagnostics, the Google-only tools) and webview/
    media/                              ← webview-specific CSS layered over core/panel
  vscode/                               ← the `plan-relay` extension for VS Code (and compatible forks)
    package.json                        ← manifest and scripts of the extension (build, watch, test:integration, package); imports the core by the @plan-relay/* names
    tsconfig.json                       ← the extension's TypeScript, with references to the core packages
    src/                                ← TypeScript of the extension and the webview, with the tests (*.test.ts) and, in src/integration/, the integration test
    media/                              ← icon and CSS of the panel
    .vscode/                            ← launch.json and dev-host.code-workspace of the Extension Development Host
    .vscodeignore                       ← what stays out of the .vsix
  claude-mod/                           ← the Claude Code hooks module (the pane inside Claude Code), TypeScript with no DOM and no Node API
    src/                                ← the module and its vitest tests
    esbuild.mjs                         ← `npm run build --workspace=hosts/claude-mod` bundles one self-contained file per language into dist/ (versioned); `--check` rebuilds in memory and fails when a bundle is stale, which `sh tools/build.sh --check` runs when `npm ci` has been done
    dist/                               ← plan-relay-mod.<language>.js, copied by tools/build.sh into hooks/ of each package, next to plan-relay-mod.min-version (the engines["claude-code"] number, one line)
    kit/                                ← the `claude plugin test` tests (`claude-code/testing` only exists inside the binary), outside vitest, tsconfig and dist/
    preview/                            ← a development tool outside the bundle: draws the pane's element tree as HTML per surface (render.ts, css.ts; measures and colors in theme.ts), drives the mod's own hooks without Claude Code (session.ts, page.ts) and serves the page on the loopback (server/, the only part on Node), with its vitest tests; drawings/ holds the drawing test's references ("The drawing test")
    preview.mjs                         ← `npm run preview` bundles preview/src/server/ into preview/out/ (ignored by git) and starts it ("Preview the pane in a browser")
package.json, package-lock.json         ← root npm workspaces (core/i18n, core/reader, core/panel, hosts/vscode, hosts/claude-mod) and shared scripts (typecheck, lint, format, test, coverage, build, test:integration, package); hosts/mcp-app and hosts/antigravity stay outside workspaces so root npm audit only audits .vsix runtime dependencies, while root typecheck/lint/format include them
tsconfig.json, tsconfig.base.json       ← the `tsc -b` solution (references across core/, hosts/vscode, hosts/claude-mod, hosts/mcp-app and hosts/antigravity) and the shared options; each core package has its own composite tsconfig.json and a tsconfig.test.json for the tests
eslint.config.mjs, vitest.config.mts    ← ESLint (typescript-eslint and the import boundary of each layer) and root vitest
docs/                                   ← this guide, the autopilot guide (autopilot.md, with its pt-BR pair) and the panel screenshots of the READMEs
fixtures/demo-project/                  ← test fixture: a project with a plan, used by the tests and opened by the Extension Development Host
.github/workflows/ci.yml                ← GitHub Actions: the CI gates (docs/development.md, "CI gates"); actions pinned by SHA; release.yml calls it too
.github/workflows/release.yml           ← release by package tag: the CI at the tag, then GitHub Release, Open VSX and Marketplace, and a final check (logic in tools/release.sh)
.github/workflows/codeql.yml            ← CodeQL over the TypeScript and the workflows, once the repository is public
.github/dependabot.yml                  ← weekly PRs for npm (the workspaces, tools/publish and tools/claude-cli) and the actions
.prettierrc.json, .prettierignore       ← Prettier, at the root so it covers core/ and hosts/
```

The layers, the direction of the dependencies, the flow from the plan files to the panel and the design principles are in [ARCHITECTURE.md](../ARCHITECTURE.md).

A plugin reads only files from its own folder, which is why the installable is generated: `sh tools/build.sh` joins `core/template/` and `core/scripts/` (without the `tests/`) to the `agents/claude-code/` adapter (skills, `COMMANDS.md`, hooks, manifest, the agent's own scripts in `agent-scripts/` and, in `agent.conf`, the values of the `{{AGENT_…}}` markers that `core/` uses in place of the invocation syntax) into `dist/claude-code/` (pt-BR) and `dist/claude-code-en/` (English), which are versioned so the marketplace reads the repository as it is. The marketplace serves the English package as `plan-relay`, the name a user installs without choosing, and the pt-BR one as `plan-relay-pt-br`. The build writes each package's name into its `plugin.json` and, through the `{{PLUGIN_NAME}}` marker that `AGENT_PLUGIN_SKILL_PREFIX` carries, into the skill prefix: `/plan-relay:plan` in English, `/plan-relay-pt-br:plan` in pt-BR. Another coding agent gets its adapter in `agents/<agent>/` and another panel host gets its folder in `hosts/<host>/`.

The plugin version lives in `agents/claude-code/.claude-plugin/plugin.json` and is repeated in both `.claude-plugin/marketplace.json` entries; they go up together. The extension version lives in `hosts/vscode/package.json`.

## Install the plugin from a clone

`sh install.sh <claude-code|antigravity|vscode> install --from <clone>` does the steps below for each host, and `update --from <clone>` rebuilds after a change (README, "Install, update and remove"). By hand:

The marketplace is the root of this repository and is registered by its **absolute** path. The root `.claude/settings.json` is not versioned: whoever clones the repository registers the marketplace with the commands below.

In a project scope (writes to that project's `.claude/settings.json`), from the project root:

```sh
claude plugin marketplace add /absolute/path/to/plan-relay --scope project
claude plugin install plan-relay@plan-relay --scope project
```

For the skills in pt-BR, install `plan-relay-pt-br@plan-relay` in place of `plan-relay@plan-relay`, here and below. Install one of the two: with both, both sets of hooks run.

In the user scope (writes to `~/.claude/settings.json`):

```sh
claude plugin marketplace add /absolute/path/to/plan-relay --scope user
claude plugin install plan-relay@plan-relay --scope user
```

Check with `claude plugin list --json`: the `plan-relay@plan-relay` entry has `enabled: true` and `readFromFolder` points to `dist/claude-code-en` (`plan-relay-pt-br@plan-relay` points to `dist/claude-code`).

The VS Code extension installs through the same commands, with the package of the VS Code display language: `plan-relay-pt-br` for Portuguese, `plan-relay` otherwise. It recognizes either one as installed and opens the prompts with the prefix of the one it found. The source comes from the `planRelay.marketplace` setting (a folder, `owner/repo` or a git URL); when empty, it comes from the open folder if that is a clone of this repository, otherwise from the `plan-relay` marketplace that Claude Code already knows, otherwise from the public repository over git at the `claude-code-stable` branch (`saboyafelipe/plan-relay#claude-code-stable`), which the CLI clones as it is. A known marketplace keeps the ref it was added at.

Uninstall:

```sh
claude plugin uninstall plan-relay@plan-relay --scope project
claude plugin marketplace remove plan-relay
```

The uninstall leaves `"enabledPlugins": {}` in the settings and the copy in `~/.claude/plugins/cache/plan-relay/`; delete both by hand.

## Develop

Edit the source (`core/`, `agents/claude-code/`), never `dist/`, and generate both packages again:

```sh
sh tools/build.sh
```

The two bundles the build copies are versioned, so the build needs no Node. After a change in their sources, rebuild them first: `npm run build --workspace=hosts/claude-mod` for the mod (`hosts/claude-mod/src/`, `core/`), and `node hosts/mcp-app/esbuild.mjs` for the MCP server and its screens (`hosts/mcp-app/src/`, `core/`); `sh tools/build.sh --check` names the stale one.

The installed plugin reads its package (`dist/claude-code-en/` or `dist/claude-code/`) straight from the folder: after the build, the change reaches the next Claude Code session without `plugin update`. A session that is already open does not see the change; open a new one. CI rejects an outdated package (`sh tools/build.sh --check`).

Validate before testing, at the repository root:

```sh
claude plugin validate --strict .
claude plugin validate --strict dist/claude-code
claude plugin validate --strict dist/claude-code-en
```

Tests of the core scripts (`boundary.sh`, `summary.sh`, `idea.sh`, the general part of `check.sh`):

```sh
sh core/scripts/tests/run.sh
```

Tests of the Claude Code adapter scripts (`window.sh`, `integrated.sh`, the `context-hook.sh`, `plugin-path.sh`, `precompact-handoff.sh`, `worker-report-check.sh`, `workflow-tokens.sh` and `watch-plans.sh` hooks, `check.sh` with `check-agent.sh`), of the run's workflow script (`workflows/tests/autopilot.mjs`, with Node: the script runs as the body of an async function with fake `agent`, `parallel`, `phase`, `log` and `args`), of the skill bodies free of agent variables and of the shape of the commands in them (no `$VAR`, `$(…)`, `;`, `&&`), without calling `claude`:

```sh
sh agents/claude-code/agent-scripts/tests/run.sh
sh agents/antigravity/agent-scripts/tests/antigravity.sh
```

Tests of the task map template (`status.sh` in text and `--json` over the `core/template/tests/fixture/` fixture, `map.sh`, `README.md` markers):

```sh
sh core/template/tests/run.sh
```

Test of the build (generated tree, `--check`, equal `# scripts_version:` stamps, `{{AGENT_…}}` markers filled in, `core/` without the agent's name):

```sh
sh tools/tests/build.sh
```

The four end in `all good`. The contract conformance suite is `sh core/contract/conformance/run.sh core/template/status.sh` the edit cases are `sh core/contract/conformance/edit.sh core/template/task.sh` and the map cases are `sh core/contract/conformance/maps.sh core/template/map.sh`; with `--self-test` in front of the script path, each one also proves it fails on copies broken on purpose, which is how CI runs them. Shellcheck over every `.sh` is `sh tools/tests/shellcheck.sh`, and the local links of every versioned `.md` are `sh tools/tests/links.sh` (offline: links to the web are not followed); both exit 2 when the tool is not installed. CI also lints the workflows with `actionlint` and `zizmor --offline .github/workflows`. CI takes shellcheck, actionlint, zizmor and lychee from `tools/ci-tools.sh`, at the versions written there; locally, the same versions avoid a finding that only one side sees.

### Preview the pane in a browser

The pane of Claude Code, drawn from the mod's own tree, in a browser, without opening Claude Code:

```sh
npm run preview -- fixtures/demo-project
```

It prints the address, `http://127.0.0.1:<port>/`; Ctrl+C stops it. Without a folder it shows the plans of the working folder; `--port <n>` fixes the port and `--lang pt-BR` draws the texts in pt-BR. The bar at the top picks the surface (Desktop, VS Code, terminal), the pane's width in cells (98, the Desktop's, by default; 60 and 144 are the other two it is checked at) and the theme. A press, a text typed, an Enter, a choice in a select and a key that is a Button's `hotkey` (with the focus on the pane) reach the mod's handlers, and the page draws the pane again. The bar's «Screen», or `/?screen=pieces` in the address (with the same `surface`, `columns` and `theme`), shows the pieces the tabs are drawn from instead of the pane: the card, the section row and the task line, each in its states; a press there only goes to the debug log.

The preview reads the folder's files and writes nothing. What the pane would send to the agent (`$.command.run`, `$.prompt.submit`), a process (`$.process.run`, the plan's `task.sh`) or the clipboard (`$.ui.copy`) goes to the strip beside the pane instead, and each call waits there for an answer the page gives: ran or refused, taken or dropped, exit 0 or exit 1. That is how a notice, a refusal in a confirmation or the end of a give-up can be seen. The chosen tab and filters live while the server runs. The pane reads the plans again on its «Refresh» button, on the stamp of the plugin's `FileChanged` hook when it exists in the folder, and on the minute poll, as in Claude Code; nothing else of the session (turn ends, tool calls) reaches it.

The server listens on `127.0.0.1` only and answers only requests from the loopback that name it (`127.0.0.1` or `localhost` with its port) as the host; an event also has to come from its own page. The finish of each surface is an approximation (`hosts/claude-mod/preview/src/theme.ts`); the structure is the tree Claude Code receives.

### The drawing test

Each screen of the pane (Now, Plans with the card closed and open, with its last run, a task's detail, a confirmation, Ideas and the idea's detail), and the pieces screen too, has a reference in `hosts/claude-mod/preview/drawings/`, one file per screen and surface: the Desktop at 98 and 60 columns and the terminal at 112: the HTML the preview draws for an example plan held in memory, one element per line with its attributes in order. The test draws each screen again and compares:

```sh
npm run test:drawing
```

It runs apart from `npm test`, as its own CI step. The clock is still, the time zone UTC and the language English, so a reference changes only when the drawing does. A failure shows the lines that changed. When the new drawing is the point of the commit, rewrite the references and commit them with the change, so the pull request's diff shows the drawing:

```sh
npm run test:drawing -- -u
```

Never rewrite them to make an unintended change pass. A screen with no reference yet gets one from the first local run; CI never writes one, so a reference left out of the commit fails there. A reference whose screen was removed fails the test until it is deleted.

### The sh test harness

The sh suites share `tools/tests/lib.sh`, which each one sources by a path relative to itself. It gives `ok`, `ko` and `check <case> <got> <expected>` (a failure prints the case, what it got and what it expected), `exit_of`, `fresh_plan` (a new copy of a fixture plan for each block of cases, so no case depends on what an earlier one left), `deadline <seconds> <pid>` (a background child that does not end in time is killed and the case fails), and `suite_start <name> <seconds> [tool…]`, which refuses with `<name>: needs <tool> on the PATH` (exit 2) when a tool is missing and starts a watchdog that ends a hung suite after `<seconds>`.

`suite_start` also exports a prelude, `TZ=UTC`, `LC_ALL=C.UTF-8` and `HOME` set to an empty folder inside the suite's temporary one, so no case depends on the machine's time zone, locale or home.

Linux is covered in CI without `tools/tests/linux.sh`: the `Plugin` job runs the sh suites on `ubuntu-24.04` as well as `macos-26`. On `macos-26` it runs only the suites of the scripts that run on the user's machine (the plugin, plan and Antigravity scripts, the contract suites that drive them, and `install.sh`); the repository's own checks behave the same on both systems and run on Ubuntu only, since macOS runners are scarcer. `linux.sh` stays as the local way to reproduce a Linux failure in an Ubuntu container.

For the suites that build a test `PATH` out of links and fake tools, it also gives `tool_path <tool>` (the file on the `PATH`, never the bare name `command -v` prints for a builtin), `path_wins <tool>` and `skip <case> <why>`.

BusyBox needs those last ones. Ubuntu's `busybox-static` builds its `sh` to run its own applets (`uname`, `cat`, `find`…) before it searches the `PATH`, and `command -v cat` prints `cat` instead of a path. So a case that puts a fake `uname` on the `PATH`, or leaves `find` off it, cannot set up what it means to test there. Such a case checks `path_wins <tool>` first and skips with the reason when it is false. The `check.sh` suites skip their system cases and the "without find/cmp" case this way under BusyBox, and still run everything on macOS and on Ubuntu with dash.

BusyBox is checked by hand, not in the CI matrix. Install `busybox-static` and `jq` in an `ubuntu:24.04` container, link the applets you want tested (`awk`, `sed`, `grep`, `date`, `cp`, `sort`, `find`…) to `/bin/busybox` in a folder, put that folder first on the `PATH` and run `sh core/template/tests/run.sh`. The last check (the template suite, scripts_version 20, BusyBox 1.36.1) passed with every case green; the plan scripts read `Started:` in awk, so they do not depend on what the BusyBox `date` accepts. The macOS and Ubuntu runs of the CI stay the promise; BusyBox is only known to work.

The harness is home-made on purpose: the plugin scripts run with `sh`, the POSIX tools and `jq`, and their tests need nothing more, so a contributor runs them on any machine where the plugin runs, and CI installs nothing but `jq` (and `git`, which the `check.sh` suites put on their test `PATH`). The harness itself uses no GNU-only option and runs under dash, bash and BusyBox `sh`. A test framework would be one more dependency to install, pin and keep in step on macOS, Linux and in a container.

**No coverage figure for the sh code.** The tools that measure it, kcov and bashcov, trace a script through bash's `xtrace`: they measure it under bash, not under the dash, macOS `sh` and BusyBox `sh` it runs on, and they bring a toolchain outside the lockfiles (a native build for kcov, Ruby for bashcov). So the sh code has no floor like the TypeScript one. What stands in for it: the conformance suite and the edit cases run against the plan scripts, and `--self-test` proves each one fails on copies broken on purpose, so a suite that stopped checking does not stay green.

CI runs more than these: the whole list, with each command as CI runs it, is in [CI gates](#ci-gates).

Changed a text in `core/i18n/`? Run `sh tools/script-strings.sh` without `--check` to rewrite the blocks and, if the text belongs to `status.sh`, `task.sh` or `map.sh`, bump the `# scripts_version:` stamp of the three scripts.

The task header is read and rewritten in one place, `core/template/header.awk`: functions that `tools/script-strings.sh` embeds as `HEADER_AWK` between `# >>> header` and `# <<< header` in `status.sh`, `task.sh`, `map.sh` and `boundary.sh`, whose awk programs start with `"$HEADER_AWK"`. The copies in a plan stay self-contained. A change there means running `sh tools/script-strings.sh` and bumping the stamp; `tools/tests/header.sh` fails when a script reads `Status:` outside the block.

The plugin scripts that run outside a plan (`check.sh`, `boundary.sh`, `idea.sh`, `summary.sh`, `selftest.sh`, `copy.sh`, `profile.sh` and the adapter ones) speak the package's language. In the source they have the line `language='{{PACKAGE_LANGUAGE}}'`, which `tools/build.sh` replaces with `pt-BR` in `dist/claude-code/` and with `en` in `dist/claude-code-en/`. For Antigravity, `hosts/antigravity/install-plugin.mjs` defaults to `--lang auto` (emitting a unified multilingual package that bundles `locales/pt-BR/`, resolves `context-hook.sh` and `workflow.py` dynamically from `PLAN_RELAY_LANG`/`plan.json`/system locale, and embeds dynamic locale resolution in the installed helper shell scripts) while keeping `--lang en|pt-BR` for single-language local installs (overlaying `agents/antigravity/en/` for English). A new text in one of these scripts goes into `core/i18n/` (or into `agents/claude-code/i18n/` / `agents/antigravity/i18n/`), in all three languages, under an English key name (`tools/tests/no-pt-in-code.sh` checks it), and comes out through the script's `msg <key>`; `tools/tests/no-pt-in-en.sh`, run by `tools/tests/build.sh` and `agents/antigravity/agent-scripts/tests/antigravity.sh`, flags pt-BR text outside comments in the scripts of the English package. To prove nothing was left hardcoded, the tests run a copy with `language='x-test'`.

Quick check, in a new session of the project where it is installed: `/plan-relay:map <plan.md>` presents the task map design and waits for approval before writing. `/plan-relay:run agent_plans/<name>` runs the preflight (`summary.sh`, `boundary.sh`, `window.sh --read`, `check.sh --json`) and stops at the briefing with the questions to the owner. `/plan-relay:check` shows what the environment lacks (jq, git, CLI, login, plugin up to date) and how to fix it.

### CI gates

The single list of what CI runs (`.github/workflows/ci.yml`), job by job, each command as the workflow runs it from the repository root. `sh tools/tests/gates.sh` fails when the workflow runs a command that is not here or this list names one it does not run; the pull request template points here. Before a pull request, run what your change touches; CI runs it all.

To run the whole list in one go, after `npm ci --ignore-scripts`, `npm ci --ignore-scripts --prefix hosts/mcp-app` and `npm ci --ignore-scripts --prefix hosts/antigravity`:

```
sh tools/gates.sh
```

It runs each command below from the repository root, in order, and prints one line per gate, with the seconds it took: `ok`, `FAILED` (with the end of its output) or `skipped` (with the missing tool and how to get it). It exits 0 only when every gate passed. A missing shellcheck, actionlint, zizmor or lychee is fetched with `tools/ci-tools.sh` (the pinned version, checked by sha256, for Linux x86-64 and macOS) into a temporary folder, so nothing is installed; on macOS, or with a display already set, the integration run goes without `xvfb-run`. Any other missing tool (`claude`, for example) skips its gates, and a skip fails the run unless you pass `--allow-skip`.

Each gate belongs to a layer, the tag its comment starts with, and `--layer` runs one layer and the ones below it. CI always runs them all.

| Layer | Tag | What it holds | When to run it |
|---|---|---|---|
| `fast` | `# [fast]` | typecheck, lint, Prettier, vitest, the core script suite, the contract conformance, the generated-text and language checks; about a minute | before closing each change: `sh tools/gates.sh --layer fast` |
| `full` | no tag | everything but the end-to-end gates: the template, adapter, Antigravity and build suites, the drawing and coverage runs, the packages, shellcheck, the workflows and the links | before a pull request, or at the review of a plan phase: `sh tools/gates.sh --layer full --jobs 4` |
| `e2e` | `# [e2e]` | a real VS Code (the integration run) and the `claude` CLI (`plugin validate`, the mod kit tests) | before a release, or when the extension host or the plugin manifest changes: `sh tools/gates.sh` |

`--jobs <n>` runs up to `n` of the `sh` suites at once, after the other gates have run one by one; each suite works in its own temporary folder, and the lines come out in the order of the list. A few suites check time limits (the template's checked close, the adapter's window probe), and a machine under heavy load can make one of them fail: run that suite alone before treating the failure as real. A gate tagged `[fast]` should take no more than about fifteen seconds on a laptop; a slower check goes untagged, in `full`.

```sh
# Extension (typecheck, tests, .vsix), after npm ci --ignore-scripts and npm ci --ignore-scripts --prefix hosts/{mcp-app,antigravity}
npm run typecheck                       # [fast] tsc -b over the project references
npm run lint                            # [fast] ESLint, with the import boundary of each layer
npm run format:check                    # [fast] Prettier
npm test                                # [fast] vitest
npm run test:drawing                    # each screen of the Claude Code pane against its reference
npm run coverage                        # the same suite with the coverage floors
npm audit --omit=dev --audit-level=low  # advisories in what the .vsix bundles
npm run package                         # the .vsix, kept as a workflow artifact

# Antigravity (tests, bundle), after npm ci --ignore-scripts and npm ci --ignore-scripts --prefix hosts/{mcp-app,antigravity}
npm test --prefix hosts/mcp-app         # shared MCP App server vitest suite
npm test --prefix hosts/antigravity     # Antigravity vitest suite (server, bridge, webview)
npm run build --prefix hosts/antigravity # esbuild bundle -> dist/{server.mjs,panel.html}
npm run package --prefix hosts/antigravity # unified portable multilingual plugin tarball, kept as a workflow artifact

# Extension (integration in a real VS Code)
xvfb-run -a npm run test:integration    # [e2e]

# Plugin (sh suites): the scripts users run, on macOS and Ubuntu
sh core/scripts/tests/run.sh            # [fast]
sh agents/claude-code/agent-scripts/tests/run.sh
sh core/template/tests/run.sh
sh agents/antigravity/agent-scripts/tests/antigravity.sh
sh tools/tests/install.sh               # [fast] install.sh: Antigravity from a release (SHA256SUMS), and the claude and code commands it runs
sh core/contract/conformance/run.sh --self-test core/template/status.sh  # [fast]
sh core/contract/conformance/edit.sh --self-test core/template/task.sh   # [fast]
sh core/contract/conformance/maps.sh --self-test core/template/map.sh    # [fast]
# Plugin (sh suites): the repository checks, on Ubuntu only
sh tools/tests/build.sh
sh tools/tests/languages.sh             # every pt-BR text has its English pair in the en/ folders
sh tools/tests/versions.sh              # every package has the same version in all manifests (tools/versions.sh)
sh tools/tests/claude-cli-version.sh    # [fast] the Claude Code pinned in tools/claude-cli/ is not older than engines["claude-code"] of hosts/claude-mod
sh tools/tests/release.sh               # the release logic (tools/release.sh) with a fake gh and a local git remote
sh tools/build.sh --check               # [fast] dist/ is the build of core/ and agents/claude-code/
sh tools/script-strings.sh --check      # [fast] the texts of core/i18n, agents/claude-code/i18n and agents/antigravity/i18n, and core/template/header.awk, embedded in the scripts are up to date
sh tools/tests/header.sh                # [fast] no reader of the task header outside the block generated from header.awk
sh tools/tests/pt-br.sh --self-test     # [fast] no pt-PT form in the repository text
sh tools/tests/internal-pointers.sh --self-test  # no pointer to a document that is not in the repository
sh tools/tests/no-pt-in-tests.sh --self-test  # [fast] no Portuguese identifier, comment or error message in the tests and the integration run
sh tools/tests/no-pt-in-code.sh --self-test   # [fast] no Portuguese name, literal or comment in the production code, string-table keys or issue-form ids
sh tools/tests/no-pt-in-en.sh --self-test     # the English package gate fails on a planted pt-BR script and placeholder
sh tools/tests/gates.sh --self-test     # [fast] this list and ci.yml agree
sh core/contract/conformance/validate.sh core/template/status.sh dist/claude-code/scripts/check.sh  # JSON Schema, after npm ci --ignore-scripts

# Shellcheck (every versioned .sh)
sh tools/tests/shellcheck.sh --self-test
sh tools/tests/shellcheck.sh

# Workflows (actionlint, zizmor)
actionlint
zizmor --offline .github/workflows

# Links (local, offline)
sh tools/tests/links.sh

# Plugin (claude plugin validate)
claude plugin validate --strict .       # [e2e]
claude plugin validate --strict dist/claude-code     # [e2e]
claude plugin validate --strict dist/claude-code-en  # [e2e]
sh tools/mod-test.sh                    # [e2e] the mod kit tests (claude plugin test) on a copy of dist/claude-code-en
```

Around the list: `tools/ci-tools.sh` installs shellcheck, actionlint, zizmor and lychee for those jobs, at the versions it pins; `.github/workflows/codeql.yml` runs CodeQL (`javascript-typescript` and `actions`) on `main` and on pull requests once the repository is public; and `release.yml` calls this whole workflow at the tag before it publishes anything.

## Extension

The `plan-relay` VS Code extension (`hosts/vscode/`) reads the plans in `agent_plans/*/plan.json` of each workspace folder and shows them in a panel in the secondary sidebar (on the right). Users install it from the marketplace as `saboyafelipe.plan-relay` (see the [README](../README.md#first-use)); to try a change from a clone, build and install a local `.vsix` as below. The two share the extension ID, so uninstall one before installing the other.

### Install the extension from a clone

At the repository root, with the Node version in `.nvmrc` (`nvm use`; CI reads the same file, and `engines.node` in the root `package.json` matches it):

```sh
npm install
npm run package
code --install-extension hosts/vscode/plan-relay-<version>.vsix
```

`npm install` installs the npm workspaces (the core packages and the extension) in a single `node_modules` at the root. `npm run package` compiles and writes `hosts/vscode/plan-relay-<version>.vsix` (the version is the one in `package.json`) with the `package.json`, `dist/` and `media/`; it runs without prompts.

Uninstall:

```sh
code --uninstall-extension saboyafelipe.plan-relay
```

### Use

The panel opens by itself the first time a workspace with plans activates the extension; after that, through the «Plan Relay» icon in the secondary sidebar or through «Plan Relay: Show panel». In a folder without plans it does not open by itself: open it through those two ways (for example, to install the plugin before creating the first plan). It refreshes when the task files change, every `planRelay.refreshIntervalMinutes` (5 by default; 0 turns it off) and through the «Refresh» icon in the view's title bar.

**In the Agents window** (`code --agents`), which does not show extension views, the panel opens as an editor tab, the first time and through «Plan Relay: Show panel»: the extension declares `capabilities.agentsWindow.supported` and, without the `workbench.view.extension.plan-relay` command, uses a `createWebviewPanel` with the same page (`hosts/vscode/src/surface.ts`). The key is in the `capabilities` schema from VS Code 1.146, the `engines.vscode` floor; the Agents window itself reached Stable, as a preview, in the May 2026 release. «Run» and «Run plan» still rely on the official Claude Code extension, which does not exist in that window.

- **View title bar:** «Search», «Refresh» and, on the Plans tab, «Collapse all». Its «⋯» menu holds «Plugin status…» (the state of the `plan-relay` plugin for the first folder of the workspace and the time of the last refresh), «Install the plugin» (you choose the scope: project or user), «Uninstall the plugin» and «5-hour window gate…».
- **Top:** only when something needs you: the plugin missing, outdated, installing or failing (with «Install» when it is missing; while it installs, the button reads «Installing…»), or a notice from the extension. With everything in order there is no top.
- **Tabs:** «Now», «Plans» and «Ideas», each with a counter.
- **Now:** across plans, the tasks in progress («Resume»), those waiting on you, the free ones («Run», with a mark when one can run in another session) and what unblocks next. Its counter is highlighted when a task waits on you.
- **Plans:** one card per plan, with name, badge (`done`, `run open`, `needs you`, `in progress`, `idle`), a stacked progress bar with a legend, «Run plan» and «Map» (and «Log» while a run has one), and a «⋯» menu with «Open PLAN.md», «Open MAP.md», «Open README.md», «Copy run command» and «Delete plan…». Below, the [forecast](autopilot.md#forecast) of what is left, when the plan has one and no filter is on, and the phases (completed and abandoned ones folded into blocks of their own) or, switched in the filters, the tasks by state.
- **Ideas:** `agent_plans/_ideas/` by state, with «Refine», «Create tasks», «New idea» and «Open folder».
- **Search and filters:** each tab has a search box; «Plans» filters by track and tier, «Now» by plan. With a filter on, only what matches stays, and clearing it brings back what was open.
- **Task detail:** clicking a task opens a dialog with its header fields, next step, «Depends on» and «Unblocks» (each ID clickable) and the actions.
- **Footer:** what the environment lacks (`jq`, the CLI…) or what needs attention, with the detail in the «Plan Relay» output channel.
- **Create tasks from a document:** right-click a `.md` in the explorer outside `agent_plans/`, «Create tasks from this plan» (or the same command from the palette, with the `.md` in the editor). If that file already produced a plan, the extension offers to open it or to delete it and map again.

Each action puts a prompt in the agent's box (today, Claude Code), without sending it: «Run» and «Resume» open `/plan-relay:plan <plan> <ID>`, «Run plan» opens `/plan-relay:run agent_plans/<plan>`, and «Create tasks» opens `/plan-relay:map <path of the .md>`. Without the official Claude Code extension (`anthropic.claude-code`), the prompt goes to the clipboard and a notification asks you to paste it. «Delete plan…» moves the plan folder to the trash, after a warning. The three actions need the plugin: without it, the extension offers to install it first. What belongs to the agent (detecting it, installing the plugin, opening with a prompt, building the prompt) lives in a provider, in `hosts/vscode/src/agents/`; the Claude Code one is in `agents/claude-code/`.

Warnings:

- **Trust the workspace.** The extension reads the plans' state in TypeScript (`core/reader`), without running `status.sh`, but it runs the Claude Code binary from the workspace folders, so it does not run in restricted mode: the panel only appears after you trust the workspace («Restricted Mode» in the status bar, or the dialog on opening). The official Claude Code extension also only loads in a trusted workspace.
- **Claude Code adds the active editor to the context.** The conversation the action opens receives the file open in the editor (or the last visible one); close what you do not want before clicking, so it is not carried along.
- **With several folders, the session opens in the first.** Claude Code opens the session in the first workspace folder; a plan in another folder gets a warning, because the prompt's paths may not exist there. To work on that plan, open its folder as the first (or only) one.

### Develop

At the repository root, with the Node version in `.nvmrc` (`nvm use`; CI reads the same file, and `engines.node` in the root `package.json` matches it):

```sh
npm test             # vitest, the pure modules and the webview, of the extension and the core
npm run coverage     # the same suite with v8 coverage; fails below the floor of any package
npm run typecheck    # TypeScript 7, tsc -b over the project references
npm run lint         # ESLint (typescript-eslint, recommended with type information, and the boundary of each layer) in hosts/vscode/src and in the core
npm run format:check # Prettier; npm run format rewrites
npm run build        # esbuild → dist/extension.js and dist/webview.js
npm run test:integration # a real VS Code with the extension (below)
```

**Coverage floors.** `vitest.config.mts` sets a floor per package (lines/branches/functions), equal to what was measured and rounded down: `core/i18n` 100/100/100, `core/reader` 99/91/100, `core/panel` 99/94/99, `hosts/vscode` 92/87/86. The CI job `extension` runs `npm run coverage` and prints the summary. To raise a floor, edit `coverage.thresholds` in `vitest.config.mts` to the new measured value (rounded down) in the same change that adds the tests; never lower one to make a change pass. The tests run with `isolate: false`, so a test must not leave state in a module for the next file.

**The host in the unit tests.** The `vscode` module only exists inside the editor, so `vitest.config.mts` aliases it to `hosts/vscode/src/testing/vscode.ts`: a fake of the slice of the API the host uses, which records what the host did (messages shown, commands registered, the webviews and what was posted to them) and lets a test answer the questions (`fake.answer`, `fake.pick`). It is one instance for the whole run: `fake.reset()` starts over.

`activate` composes the host (strings, output channel, alerter, sound) and creates nothing on import, so `activateHost()` in `testing/context.ts` starts a fresh host on the fake, and a test drives it as VS Code would: `fake.resolveView(VIEW)` shows the sidebar view, `fake.run('planRelay.show')` runs a command, `view.webview.receive(message)` is a message from the page. The fake is outside the coverage count.

**Integration test.** `npm run test:integration` compiles the extension and `src/integration/` (into `out/integration/`, outside the `.vsix` and vitest), downloads with `@vscode/test-electron` the VS Code at the minimum version of `engines.vscode` into `.vscode-test/` (~150 MB the first time) and opens it with the extension in development over a temporary copy of `fixtures/demo-project/agent_plans/`, in two rounds: the copy as it is and the copy in a `git init` with `agent_plans/` in `.gitignore` (the search of a `workspaceContains` with a glob respects the ignore files and `files.exclude`; `workspaceContains:agent_plans`, without a glob, is checked without a search).

In each round, the suite (`src/integration/suite.ts`) checks that the extension activates by itself through `workspaceContains`, that the public commands exist and that «Run» on a task of the example hands `/plan-relay:plan <plan> <ID>` to the agent. The agent is simulated without changing the extension: `planRelay.claudePath` points to a fake `claude`, which only answers `plugin list --json` (active plugin), and the suite registers the command of the official Claude Code extension, which is not installed in the test VS Code.

On macOS it opens a window for a few seconds; on a Linux without a display, `xvfb-run -a npm run test:integration` (which is what the CI job `integration` runs). The runner clears `ELECTRON_RUN_AS_NODE`, so it also runs from a VS Code terminal. Raising `engines.vscode` raises the test version and the CI cache key. It also raises `@types/vscode` to the same minor (`vsce package` refuses types newer than the floor) and, when that VS Code runs a newer Node.js major, `@types/node` to it: the extension host's Node.js, not the one used for development. Dependabot ignores both (`.github/dependabot.yml`).

**The core boundary.** `core/i18n`, `core/reader` and `core/panel` are npm workspaces (`@plan-relay/i18n`, `@plan-relay/reader`, `@plan-relay/panel`): the extension imports each by name, and the `exports` of each `package.json` says what is public (`@plan-relay/reader/node` is the Node side of the reader; `@plan-relay/reader/testing`, the test fixture; `@plan-relay/panel/model` is the panel view model and state without the HTML render or the DOM, a boundary `core/panel/src/model.test.ts` holds). Each package is a `composite` project with references only to the packages it depends on, so a core file that imports from `hosts/` or from an undeclared package does not compile (TS6307), and `core/panel` and `core/i18n` compile without the Node types.

`eslint.config.mjs` completes it with `no-restricted-imports` per layer: `vscode` forbidden in all of core, `hosts/mcp-app/src/` and `hosts/antigravity/src/`; `hosts/antigravity` forbidden in `hosts/mcp-app/src/`, which other hosts build on; Node modules (`node:*` and the bare built-ins) and `@plan-relay/reader/node` forbidden in the code of `core/panel`, `core/i18n`, `hosts/mcp-app/src/webview/` and `hosts/antigravity/src/webview/` (the tests run in Node and may read files); in `core/reader`, Node modules only in `src/node.ts` and the test fixture in `src/testing/`, so the rest of the reader stays importable in the browser. `hosts/vscode/src/architecture.test.ts` proves the rule with refused and accepted cases, and covers what it does not see: `import('vscode')` and `require('vscode')`, as well as dynamic/relative boundary checks in `core/` and `hosts/antigravity/src/webview/`.

Lint and format cover `hosts/vscode/src`, `hosts/mcp-app/src`, `hosts/mcp-app/*.mts`, `hosts/antigravity/src`, `hosts/antigravity/*.{mjs,mts}`, `hosts/antigravity/media` and the core's TypeScript, running from the root; Prettier reads the root `.prettierrc.json` and `.prettierignore` (code only: `.md` and `.json` stay out). CI runs both in the `extension` job (which installs `hosts/mcp-app/node_modules`, the MCP SDK the Antigravity code imports through it, alongside root `node_modules`). Style belongs to Prettier alone; ESLint has no style rule.

- **Two TypeScripts.** `typecheck` uses TypeScript 7 (the `typescript-7` package, an alias of `typescript@7`). The name `typescript` points to `@typescript/typescript6`, because `typescript-eslint` still needs the TypeScript 6 JavaScript API, which 7 does not have (its peer range is `typescript >=4.8.4 <6.1.0`, rechecked with `npm view typescript-eslint peerDependencies` at 8.72.2; the type-aware lint runs on that 6); that is why `npx tsc` gives 6. When `typescript-eslint` accepts 7, the alias goes away and `typescript` becomes 7 again.
- **CLI version in CI.** The `plugin-validate` job installs `@anthropic-ai/claude-code` from its own lockfile, `tools/claude-cli/`, with `npm ci --ignore-scripts`, and puts the folder of the Linux x86-64 native binary on the `PATH`: the package's install script only links that binary over a stub, so skipping it loses nothing. Dependabot opens the PR that raises the version; before merging it, run `claude plugin validate --strict .`, `claude plugin validate --strict dist/claude-code` and `claude plugin validate --strict dist/claude-code-en` with the new version (locally: `npm ci --ignore-scripts --prefix tools/claude-cli`, then the `claude` in the `@anthropic-ai/claude-code-<platform>` folder of `tools/claude-cli/node_modules/`). The version is exact so that a new `--strict` warning does not break CI without a change in the repository.
- **Linter versions in CI.** `tools/ci-tools.sh` pins shellcheck, actionlint, zizmor and lychee by version and sha256, and Dependabot does not see them. To raise one, change the version and the digest together (the command that lists the digests of a release is in the script's header), then run the gate with the new version locally.
- **Security advisories.** CI fails on any advisory in the dependencies that reach the `.vsix` (`npm audit --omit=dev --audit-level=low`); the development ones are left to Dependabot alerts, so an advisory in a build tool does not block CI or a release. The root `package.json` and `tools/publish/package.json` override `minimatch` to `^11.0.1`: `@vscode/vsce` 4.1.1 and `typescript-eslint` 8.72.2 still ask for `^10`, which has GHSA-g3hv-75wg-m249. Proved with lint, `npm run package` (the same 15 files in the `.vsix`) and `npm audit` at 0. When both parents ask for 11 by themselves, the override goes away. Do not run `npm audit fix --force`: its fix is to downgrade both parents by a major.

The Extension Development Host opens through `launch.json` (F5 in VS Code, with the `hosts/vscode/` folder open), which compiles and opens `.vscode/dev-host.code-workspace`, pointing at the demo project fixture in `fixtures/demo-project/`. Outside VS Code:

```sh
code --extensionDevelopmentPath=<extension> --new-window <extension>/.vscode/dev-host.code-workspace
```

With the normal profile, a folder already open in another window does not open in the host; the workspace is another identity and opens. In an environment with `ELECTRON_RUN_AS_NODE` set (a terminal that inherits it from VS Code), VS Code does not start: run `env -u ELECTRON_RUN_AS_NODE code …`. What the extension does goes to the «Plan Relay» output channel.

## Antigravity

The Antigravity MCP App host (`hosts/antigravity/`) and adapter (`agents/antigravity/`) package the interactive panel (`ui://plan-relay/panel.html`), stdio MCP server (`dist/server.mjs`), skills (`idea`, `refine`, `map`, `plan`, `run`, `check`, `handoff`), `worker` agent, lifecycle hooks, and optional `run_workflow` script into one unified plugin folder (default `~/.gemini/config/plugins/plan-relay/`).

`hosts/antigravity` builds its server on the shared `hosts/mcp-app` (`createMcpAppServer` with an extension that adds the bridge, the ConversationService client, the sidecars and the Google-only tools) and takes the MCP SDK through it. Both keep their own `package-lock.json` outside the root `workspaces` so `npm audit --omit=dev --audit-level=low` continues auditing only the `.vsix` runtime closure, while root `tsconfig.json`, `eslint.config.mjs`, `lint`, and `format`/`format:check` validate their server, webview, and tests together with `core/`. See [hosts/antigravity/README.md](../hosts/antigravity/README.md) for install and development commands.

## Publish a version

The repository has three packages, each with its own version and its own tag:

| Package | Tag | Manifests with the version |
|---|---|---|
| `vscode` (the extension) | `vscode-vX.Y.Z` | `hosts/vscode/package.json` and the root `package-lock.json` (in `packages["hosts/vscode"]`) |
| `claude-code` (the Claude Code plugin) | `claude-code-vX.Y.Z` | `agents/claude-code/.claude-plugin/plugin.json`, the copies in `dist/claude-code/` and `dist/claude-code-en/`, `plugins[].version` of both `.claude-plugin/marketplace.json` entries (`plan-relay` and `plan-relay-pt-br`), and the hooks module `hosts/claude-mod/package.json` with its entry in the root `package-lock.json` |
| `antigravity` (the Antigravity plugin) | `antigravity-vX.Y.Z` | `hosts/antigravity/package.json` and `hosts/antigravity/package-lock.json` (root `.version` and `packages[""].version`) |

The plugin version is not the `scripts_version` of the plan scripts: that one goes up only when `status.sh`, `task.sh` or `map.sh` change.

1. On a branch cut from `main`, run `sh tools/release.sh bump <package>-vX.Y.Z` (`--date YYYY-MM-DD` to pick the date; today, UTC, by default). It raises every manifest of the package that `tools/versions.sh --manifests` lists, and turns the body of the CHANGELOG's `## [Unreleased]` into the version's section, leaving an empty `[Unreleased]` above it. It refuses, writing nothing, when `[Unreleased]` is empty, the section already exists or the version is the current one. For Claude Code, run `sh tools/build.sh` afterwards for the `dist/` copies. By hand, the same is: `npm version X.Y.Z --no-git-tag-version --workspace=hosts/vscode` for the extension; `agents/claude-code/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `npm version X.Y.Z --no-git-tag-version --workspace=hosts/claude-mod` and `sh tools/build.sh` for Claude Code; `npm version X.Y.Z --no-git-tag-version --prefix hosts/antigravity` for Antigravity.
2. Review the CHANGELOG section `bump` wrote. The root `[Unreleased]` can hold entries of more than one package: move the ones of another package back. The extension uses `## [X.Y.Z] - YYYY-MM-DD` in `hosts/vscode/CHANGELOG.md` (which is what the store shows); the Claude Code and Antigravity plugins use `## [claude-code-vX.Y.Z] - YYYY-MM-DD` and `## [antigravity-vX.Y.Z] - YYYY-MM-DD` in the root `CHANGELOG.md`, and the extension's part of that file goes to a `## [vscode-vX.Y.Z]` section. The GitHub Release notes are the body of that section, and the release refuses when it is missing or empty.
3. Check: `sh tools/versions.sh` exits 0 and lists the version of each package; when something diverges, it says which manifest and with what value. `sh tools/release.sh notes vscode-vX.Y.Z` (or `claude-code-vX.Y.Z`, `antigravity-vX.Y.Z`) prints the notes the release will use.
4. Commit with the manifests and the CHANGELOG, open the PR and squash it.
5. Tag the squash commit on `main`, checked beforehand: after `git pull`, `sh tools/versions.sh --tag vscode-vX.Y.Z` (or `claude-code-vX.Y.Z`, `antigravity-vX.Y.Z`) exits 0, and then `git tag <tag>` and the tag push. Push one tag at a time. For a `claude-code-vX.Y.Z` tag, then run `sh tools/release.sh stable claude-code-vX.Y.Z`, which moves `claude-code-stable` to it (see below).

`sh tools/versions.sh --version <package>` prints the package version, for scripts and workflows.

### What the tag triggers

Pushing the tag runs `.github/workflows/release.yml`; no other workflow fires on a tag.

- **`vscode-vX.Y.Z`:** the `check` job runs `sh tools/release.sh info` (well-formed tag, version equal to the manifests', pre-release or not) and `notes`; the `ci` job calls `ci.yml` at the tag, the same workflow and gates as a pull request, with no npm or VS Code cache, and its extension job packages the `.vsix` (as a pre-release when the minor is odd); then, in parallel, `github` creates the GitHub Release with the `.vsix` and the notes, `marketplace` publishes to the Visual Studio Marketplace and `openvsx` publishes to Open VSX. The two store jobs install `vsce` and `ovsx` from `tools/publish/` with `npm ci --ignore-scripts`, nothing else.
- **`claude-code-vX.Y.Z`:** `check`, the same `ci` job, `github`, which creates the release with the notes only, and `verify`. There is no store: users add the marketplace at the `claude-code-stable` branch (`claude plugin marketplace add saboyafelipe/plan-relay#claude-code-stable`, the README and the VS Code extension's default), so moving that branch to the tag is what ships the plugin. The owner moves it right after the tag push, with `sh tools/release.sh stable claude-code-vX.Y.Z`: a plain `git push` of the tag's commit to the branch, never forced, so only a fast-forward goes through. No job does it, because the workflow token never has the `workflows` permission and GitHub refuses to move a ref over commits that change `.github/workflows/`. A marketplace added without a ref reads `main`, whose `dist/` already holds unreleased work under the released version number.
- **`antigravity-vX.Y.Z`:** `check`, the same `ci` job (whose `antigravity` job packages the unified portable multilingual `.tar.gz` bundle as the `antigravity-plugin` artifact) and `github`, which attests the tarball (`actions/attest` when the repository is public) and creates the GitHub Release with the tarball and the notes from the root `CHANGELOG.md`.

- **Every tag, last:** `verify` (`sh tools/release.sh verify`) checks from outside what the tag shipped. It downloads the Release assets and checks them against the `SHA256SUMS` the `github` job attaches; for the extension it waits, up to 20 attempts 30 seconds apart, until Open VSX (its API) and the Marketplace (`vsce show`) serve the version; for Claude Code it waits, with the same attempts, until `claude-code-stable` is at the tag, and installs both plugins from it with the pinned CLI of `tools/claude-cli/`, in an empty `HOME`, expecting the tag's version. It runs when no earlier job failed, and a red `verify` publishes nothing and removes nothing: it says what did not arrive.

Nothing publishes unless every CI job is green at the tag.

The `github` job also attests the build provenance of the `.vsix` (`actions/attest`; only when the repository is public, since attestations need it). Whoever downloads the file from the Release checks that it came from this workflow, at this tag, with `gh attestation verify <file>.vsix --repo <owner>/<repo>`.

**Pre-release: odd minor.** The Marketplace accepts only `X.Y.Z`, with no suffix such as `-rc.1`; the pre-release is a flag on the `.vsix` (`vsce package --pre-release`). For the extension, a version with an odd minor (`0.1.x`, `0.3.x`, `1.1.x`) goes out as a pre-release on both stores and on the GitHub Release; an even minor (`0.2.x`, `1.0.x`) goes out as a normal version. This is the VS Code documentation's recommendation; whoever picks «Switch to Pre-Release Version» on the extension page starts receiving the pre-releases. A normal version and a pre-release never share the same number. The first publication, `vscode-v0.1.0`, goes out as a pre-release; the first normal one will be `0.2.0`. The plugin has no pre-release.

**Credentials.** The Marketplace keeps no token: the publisher has a Trusted Publishing policy that trusts this repository's `release.yml`, in the `release` environment, and the job exchanges the GitHub OIDC token for a 15-minute credential (`vsce publish --oidc`). Open VSX uses the `OVSX_PAT` secret of the `release` environment; without it, `ovsx` tries Open VSX's trusted publishing. Open VSX only registers a trusted publisher for an extension that already has a version published with a token, so the first publication needs `OVSX_PAT`; after it, the secret can go. The names are in the comment at the top of the workflow.

**`claude-code-stable` on GitHub.** The ruleset «claude-code-stable: forward only» blocks its deletion and any non-fast-forward update, so `sh tools/release.sh stable` can advance it and nothing can rewind it. A wrong release is fixed with a new patch tag, which moves the branch forward.

**Antigravity Marketplace.** It has no publishing API, CLI or trusted publishing: a listing goes through Google's partner intake form, by hand, after a release. The form asks for a plugin that passes `agy plugin validate --strict` and a complete `plugin.json` (`name`, `displayName`, `description`, `version`, `logo`, `author`, `suggestedPrompts`), a `README.md` and the logo in the bundle. `agents/antigravity/agent-scripts/tests/antigravity.sh` checks the bundle for the `README.md` (from `hosts/antigravity/plugin-readme.md`) and the `plugin.json` fields; run `agy plugin validate --strict` on the extracted tarball before submitting it. Once listed, the plugin opens at `antigravity://plugin/plan-relay?marketplace=antigravity-plugins-partners`.

### Redo a publication that failed

One store may fail and the other not (for example, Open VSX published and the Marketplace refused). After fixing the cause (credential, policy, name), run the workflow by hand on that same tag: in the Actions tab, «Release» → «Run workflow» → «Use workflow from» = the tag `vscode-vX.Y.Z` and `tag` = `vscode-vX.Y.Z`, or `gh workflow run release.yml --ref vscode-vX.Y.Z -f tag=vscode-vX.Y.Z`. Run it on the tag, not on `main`: the `release` environment only allows the `vscode-v*` tags, and it checks the ref the run was started on, not the `tag` input.

The workflow redoes the check, the CI and the `.vsix` from the tag (run on the tag, the workflow files are the tag's too); each store skips the version it already has (`--skip-duplicate`), and the GitHub Release that already exists only receives the `.vsix` again. For a `claude-code-v*` tag, `sh tools/release.sh stable <tag>` can run again (nothing changes when the branch is already at the tag), and every redo ends with `verify`. If the cause was in the code, it is not redone: raise the version and a new tag goes out (a published version cannot be replaced in the stores).

## 5-hour window

The autopilot (`/plan-relay:run`) can stop launching when the subscription's 5-hour quota passes the threshold chosen at preflight, and wait for it to renew. This is opt-in: the probe is off until you set `PLAN_RELAY_WINDOW=on` in the Claude Code environment, for example `"env": {"PLAN_RELAY_WINDOW": "on"}` in `settings.json`.

The extension does it for a project: «Plan Relay: 5-hour window gate…», in the panel's «⋯» menu, shows the value it reads from `.claude/settings.local.json` of the first workspace folder and, on your choice, writes `env.PLAN_RELAY_WINDOW` there (`"on"`) or removes it, keeping every other key; a file that is not valid JSON is left untouched. It writes nothing on its own, and the change applies to Claude Code sessions opened afterwards (`hosts/vscode/src/agents/claude-code/window-gate.ts`).

Without the variable, `window.sh` answers `status=off` without calling anything. To know the usage, `window.sh` makes a real call to Claude Code (`claude -p --model haiku`, with no tools, MCP, plugins or skills, and a one-line system prompt; the reply is two letters) at most every 5 minutes, and reads the `rate_limit_event` that comes in the stream. Each probe counts against the quota: about a thousand input tokens and 4 output tokens.

It only makes sense for those who use Claude Code through a subscription (Pro, Max); with an API key there is no 5-hour window, and the probe only spends. So, with `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` set in the environment (an API key, a proxy, or the VS Code Agents window, which uses the Copilot account), `window.sh` does not probe and answers `status=no-subscription`; the value of those variables is never read.

The call is killed after 60 seconds (`PLAN_RELAY_WINDOW_TIMEOUT`, in seconds) and `window.sh` answers `status=timeout`. The event is not documented: if the format changes, or the cached `resetsAt` is not a number, `window.sh` answers `status=unknown-format` instead of data, and the autopilot goes on without the gate. To turn it off again, choose «Off» in that action, remove the variable, or choose «off» at the preflight window question. When off, the briefing warns that the run goes without this gate.

## State of the scripts

`window.sh`, `context-hook.sh` and `precompact-handoff.sh` (its `context-<session>-precompact` mark, which silences the estimate of `context-hook.sh` for that session) keep their state in the directory given by `--data <dir>`, otherwise in `CLAUDE_PLUGIN_DATA`, otherwise in the default folder `${XDG_STATE_HOME:-~/.local/state}/plan-relay/`. The hook receives the variable in its environment and writes to `~/.claude/plugins/data/plan-relay-plan-relay/`; a skill's `Bash` calls do not inherit it, and the skill runs `window.sh` without `--data`, which is why the window cache lives in the default folder.

No skill cites `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}` or `${CLAUDE_SKILL_DIR}` in its body: Claude Code substitutes them, but another agent (ZCode, see [ARCHITECTURE.md](../ARCHITECTURE.md)) leaves them literal. The plugin path arrives through the `plugin-path.sh` hook, which runs on `SessionStart` (also after a compaction) and on `SubagentStart` and puts the line `plan-relay plugin root: <path>` in the context; the skills write `<plugin>` where that path goes. Without the line, `map`, `run`, `check`, `idea` and `refine` stop and ask for a new session with the plugin enabled; `plan` and `handoff` go on anyway, one literal command per call, because they only need the scripts the plan carries.

- `window.sh`: cache in `<data>/window.json`.
- `context-hook.sh`: only acts in a project with `agent_plans/` (in the session's `cwd` or in `CLAUDE_PROJECT_DIR`); in the others it exits right away, without reading the transcript or creating a file. Marks `<data>/context-<session>-<level>`, with the level `near` or `over-<n>`, and those older than 7 days are deleted when the hook writes a new one. It also passes on the run conductor's pauses: when a plan folder has a `.pause` file (one line per pause, `<fix ID> <affected IDs by comma> <fix commit or ->`, kept out of git), every subagent gets each line once as «Pause requested by <fix> for <IDs>», in the same `additionalContext` as the context warning, and the hook writes `<data>/pause-<session>-<agent_id>-<fix>`, deleted with the `context-*` marks. The main session gets nothing, and without a `.pause` file the check costs one glob. The Antigravity `context-hook.sh` does the same in `PreInvocation`, through `injectSteps` without `metadata`: a worker is a conversation whose `rootConversationId` is not its own `conversationId`, and its mark is `<data>/pause-<root>-<conversation>-<fix>`.

  The limit in tokens comes from `PLAN_RELAY_CONTEXT_LIMIT`, 300000 by default; warning at 90 % and then every 50k above. For another limit (a smaller window, or a later handoff in a 1M one), set the variable in the Claude Code environment, for example `"env": {"PLAN_RELAY_CONTEXT_LIMIT": "500000"}` in `settings.json`. The hook's JSON is read with `jq`, and with `sed` when there is no `jq`.

## Plans in a git repository

When the project root is a git repository, the plan is versioned with the code (the «Version control» section of `core/template/README.md`): the `map` skill makes the first commit of the plan folder, each work session commits the plan files it changed apart from the deliverables, and the conductor commits the journal at closing and at the handoff. Always by named paths; never a push.
