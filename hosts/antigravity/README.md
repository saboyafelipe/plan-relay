**English** | [Português](README.pt-BR.md)

# Plan Relay for Antigravity

Control panel (MCP App), skills (`idea`, `refine`, `map`, `plan`, `run`, `schedule`, `check`, `handoff`, `archive`), `worker` subagent, and lifecycle hooks for running task-based work plans (`agent_plans/`) inside Antigravity.

For what plan-relay is and the shared plan contract, see the [main README](../../README.md).

## Requirements

- **Antigravity** (IDE or CLI) with MCP App and plugin support.
- **Node.js 24+** (matches `.nvmrc`) to build the MCP App bundle and run the installer from a clone.
- **`jq`** on the PATH (used by the plan scripts and lifecycle hooks).
- **Git**, needed for versioned plans and `Workspace: share` worktree isolation in autopilot.
- **Python 3.10+** (optional), used when running deterministic autopilot loops through `run_workflow`.

## Install

### With install.sh (recommended)

From any folder, with no clone:

```sh
curl -fsSL https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh | sh -s -- antigravity install
```

It downloads the bundle of the latest `antigravity-v*` release, checks it against the release's `SHA256SUMS` and extracts it to `~/.gemini/config/plugins/plan-relay/`. The same script takes `update`, `uninstall` and `status` (version, folder and skills) in place of `install`, `--version X.Y.Z` for a given release, `--scope project` for `.agents/plugins/plan-relay/` of the current project, and `--from <clone>` to build from a clone instead (what is not released yet); `PLAN_RELAY_PLUGIN_DIR` changes the folder. `status` says where the copy came from: a release, or a clone and its commit. Restart Antigravity, or open a new conversation, after an install or an update.

### Antigravity Marketplace

Plan Relay is not listed yet. Listing goes through Google's partner intake, which has no publishing API, so it is a manual step outside the release. Once it is listed, the plugin opens at `antigravity://plugin/plan-relay?marketplace=antigravity-plugins-partners`.

### From a GitHub Release

Download the unified multilingual bundle `plan-relay-antigravity-<version>.tar.gz` and `SHA256SUMS` from the latest `antigravity-v*` GitHub Release, check the bundle and extract it into Antigravity's plugins folder:

```sh
sha256sum -c SHA256SUMS            # macOS: shasum -a 256 -c SHA256SUMS
gh attestation verify plan-relay-antigravity-<version>.tar.gz --repo saboyafelipe/plan-relay
mkdir -p ~/.gemini/config/plugins
tar -xzf plan-relay-antigravity-<version>.tar.gz -C ~/.gemini/config/plugins
```

`gh attestation verify` is optional: it proves the bundle was built by the release workflow, at the tag.

Antigravity discovers `~/.gemini/config/plugins/plan-relay/` automatically (requires `node` and `jq` on the `PATH`, with no build step).

### From a clone

From the repository root, install dependencies and run the installer for your preferred skill language:

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix hosts/mcp-app
npm ci --ignore-scripts --prefix hosts/antigravity
npm run install-plugin --prefix hosts/antigravity
```

The default (`--lang auto`) installs a single multilingual package (`en` and `pt-BR` bundled under `locales/pt-BR/`, with dynamic language detection via `PLAN_RELAY_LANG`, `plan.json`, host locale, or system locale). To force a single language in local dev installs, run `npm run install-plugin:en --prefix hosts/antigravity` or `npm run install-plugin:pt-br --prefix hosts/antigravity`.

By default, the installer writes the unified plugin to `~/.gemini/config/plugins/plan-relay/`. Pass `--dest <dir>` (or set `PLAN_RELAY_PLUGIN_DIR`) to target a custom location, or `--portable` to write `"node"` instead of the current Node binary path in `mcp_config.json`.

## What gets installed

- **MCP server and panel (`dist/server.mjs`, `dist/panel.html`):** exposes `open_plan_relay` with entrypoints for the conversation side pane (`aux_pane`) and the global workspace view (`global`), backed by `ui://plan-relay/panel.html` and app-only tools for workspace switching, persisted UI state, safe file URI resolution, plan deletion, give-up/reopen cascade previews and edits, and live session management (`pr_conversations_status`, `pr_start_conversation`).
- **Skills, `COMMANDS.md`, and localization:** `idea`, `refine`, `map`, `plan`, `run` (with `WORKER.md`, `JOURNAL.md`, and `workflow.py`), `schedule`, `check`, `handoff`, and `archive` — bundled with bilingual frontmatter and `locales/pt-BR/` in the default `--lang auto` build (or single-language under `--lang en|pt-BR`).
- **Plan template and scripts:** copies `core/template/` (including `template/en/`), `core/scripts/`, and Antigravity scripts (`plugin-path.sh`, `check-agent.sh`, `guard-task-status.sh`, `stop-check-next-step.sh`, `context-hook.sh`, `post-task-sync.sh`, `bridge-register.sh`, `bridge-register.mjs`), plus `plugin.json`, `mcp_config.json`, `hooks.json`, `assets/logo.svg`, and `LICENSE`.
- **Hooks (`hooks.json`):** `SessionStart` injects `plan-relay plugin root: <path>` and updates `$PLUGIN_DATA/workspace.json`; `PreInvocation` monitors context limits via `context-hook.sh` (`PLAN_RELAY_CONTEXT_LIMIT`); `PreToolUse` guards task `Status:` headers and owner-only give-up commands; `Stop` verifies an explicit `Next step:` before ending a session on an `in-progress` task.

## Features and limits

- **Conversation view (`aux_pane`):** attaches task, idea, or plan context to the next chat message (`updateModelContext`), opens task and idea files in the auxiliary pane, and dispatches prompts directly through `app.sendMessage` (optionally targeting a new background session).
- **Global view (`global`):** switches workspaces persisted in `$PLUGIN_DATA/workspace.json`, shows live `RUN_STATE_RUNNING` pills on active tasks and plans, and starts background Antigravity sessions via `ConversationService` (`junior` → `flash_lite`, `mid` → `flash`, `senior` → `pro`).
- **Four tabs and the archive:** the panel has Now, Plans, History and Ideas. Now and Plans list only active plans; History lists the finished ones with an "Archive" action, which sends the `archive` skill, and the archived ones with their summary screen. The skill does not archive Antigravity conversations by tool: its sessions step tells you to use "Archive completed" in the panel, which filters the conversations of `done` tasks by their tags.
- **In-memory credential bridge:** because MCP child processes do not inherit Antigravity language-server environment variables, agent commands register credentials in RAM over a private per-user FIFO (`0600` under `/tmp/plan-relay-<uid>`); tokens and server addresses are never written to disk. Until an agent turn runs a command in the current MCP server session, actions in `global` fall back gracefully to copying prompts to the clipboard.
- **Read-only panel:** the panel computes plan state directly with `@plan-relay/reader` without executing workspace scripts, and serializes explicit edits through per-task `.lock-<ID>` locks.
- **Autopilot:** see [docs/autopilot.md](../../docs/autopilot.md) for `workflow` (`run_workflow`) vs conversational wave loops and `Workspace: share` worktree integration.

## Development

```sh
npm test --prefix hosts/antigravity        # Vitest unit tests (server, bridge, conversation client, webview)
npm run build --prefix hosts/antigravity   # esbuild bundle -> dist/server.mjs and dist/panel.html
npm run typecheck                          # Root tsc -b across core and hosts (including hosts/antigravity)
npm run lint                               # Root ESLint across core, vscode, and antigravity (isolates webview/)
npm run format:check                       # Prettier check
sh agents/antigravity/agent-scripts/tests/antigravity.sh
```

See [docs/development.md](../../docs/development.md) for the full repository layout and CI gates.
