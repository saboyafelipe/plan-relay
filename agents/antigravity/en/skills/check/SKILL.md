---
name: check
description: Checks the plan-relay environment in Antigravity (jq, git, shell, installed plugin, MCP App) and explains each gap with the way to fix it, without installing anything without asking. Use when asked what is missing, whether the plugin is up to date or why the autopilot will not start.
---

# Check — check the environment

The environment is checked by a single script, `<plugin>/scripts/check.sh`, the same source as the `{{AGENT_PLUGIN_SKILL_PREFIX}}run` preflight and the panel. This skill runs the script, reads the JSON and explains. The checks are not repeated here: what the script does not check, the skill does not claim.

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, run nothing and tell the user: "The `plan-relay plugin root:` line is not in this session's context: the plugin's `SessionStart` hook did not run. Check that the plugin is installed and enabled and open a new session."

## Steps

1. Run `sh <plugin>/scripts/check.sh --json` with `run_command` and read the whole output. Exit 0: nothing required is missing; 1: something required is missing; 2: wrong usage.
2. Read the object: `ok` and, in `checks[]`, for each item, `id`, `status` (`ok`, `missing`, `warning`, `unknown`), `required` and `detail`.
3. Answer, in this order:
   - **A one-line verdict:** "All up to date" when every item is `ok`; "Nothing required is missing, but there are warnings" when `ok` is `true` and some item is not `ok`; "Something required is missing" when `ok` is `false`.
   - **What is missing** (`missing` or `warning`), required first: the `id`, whether it is required or optional, the `detail` and what stops working without it.
   - **What could not be known** (`unknown`): the `id` and the `detail`.
   - **What is up to date:** one line only, with the `ok` ids.
4. If something is missing and the `detail` carries an install or fix command, ask with `{{AGENT_ASK_TOOL}}` whether the user wants you to run that command now, one item per option, plus "No, I'll handle it". Never install or change anything without confirmation. After running what they chose, repeat step 1 and show what changed.

## What each check says

| id | Without it |
| :--- | :--- |
| `jq` (required) | `selftest.sh` and `summary.sh` do not run; the autopilot does not start. |
| `git` | there are no commits of the plan or of the deliverables. |
| `os`, `shell` | informational; `warning` on `shell` means a system where the scripts were not proven. |
| `plugin` | the `plan-relay` plugin is not properly installed. |
| `mcp-app` | the visual panel in Antigravity needs to be built/reinstalled (`npm run install-plugin --prefix hosts/antigravity`). |
| `agent-runtime` | informational about the Antigravity session. |

This skill writes no file and makes no commit.
