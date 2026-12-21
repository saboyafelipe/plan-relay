---
name: check
description: Checks the plan-relay environment (jq, git, shell, the agent CLI and login, plugin installed and up to date, node, Workflow, reading the plugin folder) and each native Claude Code resource the skills use, and explains each gap with the way to fix it or the fallback, without installing anything without asking. Use when asked what is missing, whether the plugin is up to date, which native resources this installation has or why the run won't start, and before the first run on a new machine.
argument-hint: "(nothing)"
---

# Check — check the environment

The environment is checked in two parts. The script `<plugin>/scripts/check.sh`, the same source as the `{{AGENT_PLUGIN_SKILL_PREFIX}}run` preflight and the panel, checks what a script can see; this skill runs it, reads the JSON and explains. The section "Native resources (agent only)" checks what only you can see: the tools of this session. The script's checks are not repeated here, and what neither part checks, the skill does not claim.

## Commands

The first call of this skill is a `Read` of `<plugin>/COMMANDS.md`, alone, before any `Bash`, and it holds for every command of this skill. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, run nothing and tell the user: "The `plan-relay plugin root:` line is not in this session's context: the plugin's `SessionStart` hook did not run. Check that the plugin is installed and enabled, and open a new session." It is also a finding of the check: without the line, the plugin is not active in this session.

## Steps

1. Run `sh <plugin>/scripts/check.sh --json` and read the whole output. Exit 0: nothing required is missing; 1: something required is missing; 2: wrong usage (should not happen; show the stderr).
2. Read the object: `ok` and, in `checks[]`, for each item, `id`, `status` (`ok`, `missing`, `warning`, `unknown`), `required` and `detail`. An `id` this skill does not know is shown the same way, through its `detail`: new ids may appear.
3. Check the native resources, by the section "Native resources (agent only)" below.
4. Write the answer as text in the response, whole, before the card of step 5, in this order. The card does not replace it: whoever runs the check came for this list, and some hosts show only the card's question and labels.
   - **A one-line verdict:** "All up to date" when every item is `ok` and every native resource is in the session; "Nothing required is missing, but there are warnings" when `ok` is `true` and some item is not `ok` or some resource is missing; "Something required is missing" when `ok` is `false`.
   - **Missing, and something does not work** (status `missing` or `warning` of every id except `node` and `workflow-disabled`), required first: the `id`, whether it is required or optional, the `detail` (which says how to fix it) and, in one sentence, what stops working without it — from the table "What each check says".
   - **Missing, with a fallback:** each native resource missing from the session and the `node` and `workflow-disabled` ids when not `ok`, one line each: the resource, the `detail` when it comes from the script, and what falls back — from the table of native resources. Nothing breaks here: the plugin works the way it did before the resource.
   - **What could not be known** (status `unknown`): the `id` and the `detail`. `unknown` is never an error: it says the check has no way to answer here (no network, no CLI, no `jq`).
   - **What is up to date:** a single line, with the `ok` ids and the resources found.
   - **Always declared:** the line on hooks from the end of the section of native resources.
5. Only after the answer of step 4 is written: if something is missing and the `detail` carries an install or enable command, ask with `{{AGENT_ASK_TOOL}}` whether the user wants you to run that command now, one item per option, plus "No, I'll handle it". Never install, enable, update or log in without that answer. Login (`agent-auth`) always belongs to the user: show the command and do not run it. After running what they chose, run step 1 again and show only what changed.

## Native resources (agent only)

For each resource, look for its tool in this session's tool list, loaded or deferred. A deferred tool loads with `ToolSearch` and the query in the table; the names can go in a single query (`select:<a>,<b>,…`). Present: the resource is there. Absent (not in the list, and `ToolSearch` does not return it): the resource is missing, and the fallback applies. A name with a server prefix (`mcp__…__`) is also looked for by its suffix, because another client or version may give another prefix; a tool that changed its name entirely is reported as missing. Do not call any of these tools: only check that they exist.

| Resource | Look for | Without it (fallback) |
| :--- | :--- | :--- |
| App session tools | `ToolSearch` `select:mcp__ccd_session__start_session` | `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` runs the task in the current session, without opening a session of its own. |
| App session management | `ToolSearch` `select:mcp__ccd_session_mgmt__get_session,mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__archive_session` | `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` and `{{AGENT_PLUGIN_SKILL_PREFIX}}run` claim without `--desktop-session`, and `{{AGENT_PLUGIN_SKILL_PREFIX}}archive` says there is no session to archive in this agent; only the Code tab of the Desktop app has these tools. |
| Plan mode | `ToolSearch` `select:EnterPlanMode,ExitPlanMode` (both) | `{{AGENT_PLUGIN_SKILL_PREFIX}}map` presents the design as text and waits for the answer in the conversation. |
| Preview in the question cards | `ToolSearch` `select:AskUserQuestion`, and the `preview` field per option in its schema | `{{AGENT_PLUGIN_SKILL_PREFIX}}map` and `{{AGENT_PLUGIN_SKILL_PREFIX}}refine` show the options as text before the card, and `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` puts in the description of each option of a `decision` what the preview would show. |
| Workflow | `ToolSearch` `select:Workflow`; the script's `workflow-disabled` says whether it was turned off | `{{AGENT_PLUGIN_SKILL_PREFIX}}run` uses subagent mode, with workers in the background. Absent with `workflow-disabled` `ok`: the account or the version does not have it (on the Pro plan it is turned on in `/config`). |
| Screens (MCP Apps) | `ToolSearch` `select:mcp__plugin_{{PLUGIN_NAME}}_plan-relay__show_plan_graph,mcp__plugin_{{PLUGIN_NAME}}_plan-relay__show_run_summary`, or a tool whose name ends in `__show_plan_graph` or `__show_run_summary` | the agent answers in text (the plan graph, the run summary). With `node` `missing`, that is the cause; with `node` `ok`, this client does not announce screens (the terminal CLI does not have them). |
| Scheduled tasks | `ToolSearch` `select:mcp__scheduled-tasks__create_scheduled_task` | the daily summary is run by hand (`summary.sh`); only the Desktop app has scheduled tasks. |
| Push notification | `ToolSearch` `select:PushNotification` | the autopilot's warnings stay in the journal and in its final message. |

**Always declared, never detected:** the `PreCompact`, `FileChanged`, `Stop`, `PreToolUse` and `SubagentStop` hooks are in the plugin's `hooks.json` for every version; a version that does not know an event ignores it, and the other hooks run. There is no way to tell from here whether they run, so their fallbacks are always on: the context warning by estimate (in place of `PreCompact`) and the panel's one-minute polling (in place of `FileChanged`). `Stop`, `PreToolUse` and `SubagentStop` are guards: the rules of the skills and of `task.sh` hold with or without them. Say this in one line, without counting it as missing.

## What each check says

| id | Without it |
| :--- | :--- |
| `jq` (required) | `selftest.sh`, `summary.sh` and the 5-hour window do not run; the autopilot does not start. |
| `git` | there are no commits of the plan or of the deliverables. |
| `os`, `shell` | informational; `warning` on `shell` means a system where the scripts were not proven (on Windows, use Git Bash or WSL). |
| `agent-cli` | there is no way to check the plugin or the login, and the 5-hour window has no probe. |
| `panel-version` | the installed Claude Code is older than the minimum the panel needs (the `detail` names both versions): only the Plan Relay panel is left out, the rest of the plugin keeps working. Update with `claude update` and open a new session. `unknown` means the minimum or the version could not be read (outside a built package, for example): nothing to fix. |
| `agent-auth` | the CLI is installed, but a new session (a worker's, an isolated test's) stops at the login prompt. |
| `plugin` | the skills and the context hook are not on this machine; without the hook, the conductor does not get the limit warning. |
| `plugin-current` | the installed version is older than the source folder: the skills in use are not the repository's. After updating, open a new session. Or the version is the same, but the cached copy (the `installPath` in the `detail`) differs from the source folder: the CLI reads the source, the VS Code Agents window reads the copy and shows old skills. `plugin update` does not refresh the copy; reinstalling does, with the two commands in the `detail` (`uninstall` and `install`, in the scope it names). If the check still flags the copy after that, the way out is to delete the `installPath` folder and install again: delete only with the person's confirmation, that folder and no other. |
| `node` | with a fallback: the plugin's MCP server does not start, so the screens (plan graph, run summary) are not there and the agent answers in text. Install Node.js and open a new session. |
| `read-plugin-dir` | the plugin folder is outside the working directories: in manual permission mode, Claude Code asks for approval on the first read there ("Read outside the working directories"), and a background `{{AGENT_PLUGIN_SKILL_PREFIX}}run` worker has that read refused, with nobody to approve it. Auto mode reads without asking. The plugin has no way to declare that read; the `detail` gives the exact rule, with the folder path written out, and the file to save it in (`permissions.allow` of the user settings). Saving it is the user's choice: show the rule, do not edit their settings. `ok` means a settings file already names the folder (or one above it); it is read from the text, without telling `allow` from `deny`. |
| `workflow-disabled` | with a fallback: `warning` means Workflow was turned off (the `detail` says by what: the variable or the settings file); `{{AGENT_PLUGIN_SKILL_PREFIX}}run` uses subagent mode. Turning it back on is the user's choice: show how, do not edit their settings. |

This skill writes no file and makes no commit.
