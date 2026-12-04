---
name: plan
description: Entry point of a plan in agent_plans/: progress, what is in progress and what can run in parallel; runs or resumes a task (F1-03…); creates a task or subtask; cancels, gives up and reopens. Use when asked what is next in a plan, when a task is named, or when asked to continue, create, cancel, give up or reopen a task.
---

# Plan

One skill for every plan of the project: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> [ID]`. The plan lives in `agent_plans/<plan>/`; the protocol is in that folder's `README.md` and is the single source. This skill chooses the plan and the branch and sets the protocol going.

## Commands

The first call of this skill is `read_file` of `<plugin>/COMMANDS.md`, and it applies to every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context; without that line, go on anyway, with one literal command per call.

## 0. Choose the plan

The argument is `<plan> [ID]`. `<plan>` is the name of a folder in `agent_plans/` or its path (`agent_plans/<name>`).

- **With `<plan>`:** read `agent_plans/<plan>/plan.json` with `read_file`. If it does not exist, list the existing plans and stop.
- **Only an ID** (`F<n>-<nn>`): choose the plan as in the "no argument" case.
- **No argument:** `ls agent_plans` and `read_file` of each `agent_plans/<folder>/plan.json` in parallel.
  - Only one plan: use it.
  - More than one: run `sh agent_plans/<plan>/status.sh --json` for each in parallel and ask with `{{AGENT_ASK_TOOL}}` which plan to open.
  - None: warn that there is no plan and that a document becomes a plan with `{{AGENT_PLUGIN_SKILL_PREFIX}}map <path of the .md>`.

A request to drive the whole plan on autopilot belongs to the `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plan>` skill.

## The state

The state is always what the plan's scripts say:
- `sh agent_plans/<plan>/status.sh --json` — complete state in JSON (`progress`, `phases[]`, `tasks[]`, `parallel`).
- `sh agent_plans/<plan>/task.sh claim <ID>`, `close <ID>`, `release <ID>`, `cancel <ID>`, `giveup <ID>` or `reopen <ID>` — the only way to change `Status:`.
- `sh agent_plans/<plan>/map.sh` — rewrites `MAP.md` after creating or renaming tasks.

**The options** are the `available` tasks (from the one that unblocks most to the one that unblocks least), followed by the `owner` ones.

Routing:
- Request to **cancel** → Branch 5.
- Request to **give up** / abandon → Branch 6.
- Request to **reopen** → Branch 7.
- With **ID** → Branch 2.
- With "continue" / "resume" without an ID → Branch 3.
- Request to **create** a task or subtask → Branch 4.
- Without any of those → Branch 1.

## Branch 1 — no named task: briefing and choice

1. Run `sh agent_plans/<plan>/status.sh --json` (if `plan-relay plugin root:` is in the context, run `sh <plugin>/scripts/bridge-register.sh` in parallel to feed the panel in RAM).
2. Write the short briefing: Progress, In progress, In parallel (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> <ID>`), Needs you (`owner`), Attention (`invalid` or `(?)`). If the owner asks for a dependency graph or critical path view, call `show_plan_graph` with `plan`; to review a run closing or telemetry, call `show_run_summary` with `plan`; if the panel helps the owner track progress or choose, call `open_plan_relay` with `focusPlan` and `tab: "plans"`.
3. Ask with `{{AGENT_ASK_TOOL}}` which task to start (up to 4 options, first with `(Recommended)`). With no option, say what is in progress/blocked.
4. With the answer, follow Branch 2.

## Branch 2 — named task: execute or resume

1. Read `agent_plans/<plan>/README.md` and the task file with `read_file`.
2. `ready`: run `sh agent_plans/<plan>/task.sh claim <ID>` (if `plan-relay plugin root:` is in the context, run `sh <plugin>/scripts/bridge-register.sh` in parallel); if it refuses, show the reason and go back to Branch 1. After claiming (or when resuming), call `pr_annotate_conversation` with `plan`, `taskId`, and the current session's `conversationId` (`Conversation ID:` in context) when the MCP tool is available to apply the standard title, tags, and plan group. `in-progress`: resume from `Next step:`. `cancelled`: inform and offer `Replaced by:`. `abandoned`: inform that the owner gave it up (reopen only in Branch 7 if requested).
3. Open the session entry in the task's `## Log` with `edit_file` before any other edit (including the clickable link `[session](conversation://<conversation-id>)` using the `Conversation ID:` from the session context, when present) and start `update_steps` in parallel mirroring the `## Done when` items (or the Claim → Implement → Verify → Self-review → Close cycle when there are fewer than 3 items), marking the active step `in_progress`.
4. Follow the "Work session" of `README.md` (Read → Implement/Verify → Self-review), updating `update_focus` at each session phase transition and advancing `update_steps` in parallel with the first call of each step.
5. Close: complete the `## Log`, tick all `- [x]` in `## Done when` that were proven, mark all `update_steps` items `done` and run `sh agent_plans/<plan>/task.sh close <ID>`. If interrupted: write `Next step:` in `## Log` and keep `in-progress`.
6. Run `sh agent_plans/<plan>/status.sh --json` and say what became available (optionally calling `open_plan_relay` with `focusPlan` and `focusTaskId` when the owner benefits from seeing the updated task in the panel).

## Branch 3 — "continue" without an ID

One `in-progress` task: Branch 2 with it. Several: ask with `{{AGENT_ASK_TOOL}}`. None: Branch 1.

## Branch 4 — create a task or subtask

Follow "Subtasks" of the plan's `README.md` (including `Tier:` except `human`), run `sh agent_plans/<plan>/map.sh` and check `sh agent_plans/<plan>/status.sh --json` without `invalid` or `(?)`.

## Branch 5 — cancel a task (only by replacement)

1. Read the task and write the reason in one sentence (with no `$`, backticks or double quotes inside).
2. If the work still needs to be done another way, create the replacement through Branch 4.
3. Run `sh agent_plans/<plan>/task.sh cancel <ID> --reason "<reason>"` (with `--replaced-by <replacement>` when there is one). If it refuses because of live dependents, rewire `Blocked by:` in each named dependent with `edit_file` and run again with `--replaced-by`.
4. Run `sh agent_plans/<plan>/map.sh` and `sh agent_plans/<plan>/status.sh --json`.

## Branch 6 — give up a task (only at the owner's request)

The agent never gives up on its own. Only when the owner explicitly asks:
1. Run the preview: `sh agent_plans/<plan>/task.sh giveup <ID> --json`. If it refuses, show the message and stop.
2. Show the whole graph of `falls` and `abandoned_phases`.
3. Ask for the reason if not yet given and confirm with `{{AGENT_ASK_TOOL}}` ("Yes, give up" / "No").
4. Only with explicit confirmation: `sh agent_plans/<plan>/task.sh giveup <ID> --reason "<reason>"` and `sh agent_plans/<plan>/map.sh`.

## Branch 7 — reopen a give-up (only at the owner's request)

1. Run `sh agent_plans/<plan>/task.sh reopen <ID> --json` (preview) and show the group that comes back.
2. Confirm with `{{AGENT_ASK_TOOL}}` and, with the yes, run `sh agent_plans/<plan>/task.sh reopen <ID>` and `sh agent_plans/<plan>/map.sh`.
