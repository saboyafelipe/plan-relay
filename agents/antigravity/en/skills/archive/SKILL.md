---
name: archive
description: Archives a finished plan of agent_plans/ in Antigravity: refuses a plan with an open task, writes the SUMMARY.md (data and narrative), proposes the harvest, sends the owner to the panel to archive the conversations, cleans up leftover worktrees and branches and runs task.sh archive. Use when asked to archive, wrap up or summarize a plan that has finished.
---

# Archive (Antigravity)

A plan whose tasks are all closed leaves the list of active plans through this skill: it checks that no task is open, writes the plan's `SUMMARY.md` (the data half comes from a script, the narrative is written here), proposes what to harvest out of the plan and moves only what the owner chooses, sends the owner to the panel to archive the conversations, cleans up the leftover worktrees and local branches and ends with `task.sh archive --yes`. Only at the owner's request.

The argument, if any, is the plan name. Without an argument, list `agent_plans/`, read each `plan.json` and ask with `{{AGENT_ASK_TOOL}}` which one to archive. Below, `<name>` is the plan name and `<folder>` is `agent_plans/<name>`.

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop and tell the owner that the plan-relay plugin is not loaded in this session.

Start `update_steps` with the six steps below (Check the plan → Summary → Harvest → Conversations → Worktrees and branches → Archive), the first one `in_progress`, and update `update_focus` at each step, marking the previous one `done`.

## 1. Check the plan

Run `sh <folder>/status.sh --json` and read `plan_state`:

- **`done`:** go on.
- **`active`:** refuse and list the tasks that are not `done`, `cancelled` or `abandoned`, with the `Status:` of each. Closing them is the work of `{{AGENT_PLUGIN_SKILL_PREFIX}}plan`; giving one up belongs to the owner.
- **`archived`:** say that the plan is already in `agent_plans/_archive/` and stop.
- **Without the key** (a plan with `scripts_version` below 27): work it out from the tasks of the same JSON. Refuse as for `active` if any is not `done`, `cancelled` or `abandoned`. That plan has no `archive` verb: tell the owner that, to archive it, the plan's scripts need to be version 27 or newer (the ones in `<plugin>/template/`), go through steps 2 to 5 and stop before step 6.

## 2. Summary

1. **The PR link.** When `gh --version` answers and the project follows the one-branch-per-plan flow, run `gh pr view plan/<name> --json url,state` and show the URL and the state to the owner, who confirms it or pastes another. Without `gh`, or without a PR, ask the owner, who pastes the URL or says there is none.
2. **The data.** With a URL: `sh <plugin>/scripts/plan-summary.sh <folder> --pr <url>`. Without one: `sh <plugin>/scripts/plan-summary.sh <folder>`. The script writes the `SUMMARY.md` at the root of the plan; do not edit the header it generated.
3. **The narrative.** Read the `PLAN.md`, the `spec/decisions.md` when it exists, the tasks' `## Log` and the `notes/run-*.md` journals. With `edit_file`, write below the title of the `SUMMARY.md`, in the plan's language: what was delivered, the decisions that matter and the lessons.

## 3. Harvest

Read the decisions, the conventions in the plan's `README.md` and the lessons of the narrative, and pick out what is worth keeping outside the plan: architecture decisions that become an ADR in `docs/`, conventions that go into the project's `AGENTS.md` or `CLAUDE.md`. When `<Artifact Directory Path>` is in the session context, write the Artifact `<Artifact Directory Path>/archive-harvest-<name>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Harvest of plan <name>: what leaves the plan before archiving" }`) with each proposal (what, from where, to where) and the path of the `SUMMARY.md`; without it, present the list in the chat. Ask with `{{AGENT_ASK_TOOL}}` (multi-select, with «Nothing» as the last option: archive without harvesting) what to move, and move only what the owner chooses, with `edit_file` or `write_file`.

## 4. Conversations

One line to the owner: the task conversations are archived from the panel, with «Archive completed», which already filters the conversations of `done` tasks by the plan's tags. This skill archives no conversation: the panel's archive tools answer only to the owner's click. When it helps, call `open_plan_relay` with `focusPlan` and `tab: "plans"`. Go on without waiting.

## 5. Worktrees and branches

Run `git rev-parse --is-inside-work-tree`; outside a git repository, skip this step. Otherwise, `git worktree list --porcelain` and `git branch --list`, each in its own call, and pick out what the plan left behind (worktrees of `run` workers in `share` mode, the `plan/<name>` branch, worktree branches the journal cites):

- **Without asking:** `git worktree remove <path>` on a worktree without changes (git refuses by itself if there is a modified or untracked file); `git branch -d <branch>` on a branch already merged (`-d` refuses the rest); `git branch -D plan/<name>` only when `gh pr view plan/<name> --json url,state` gave `MERGED`.
- **With the owner's yes,** in one `{{AGENT_ASK_TOOL}}` question that lists what each item loses: `git worktree remove --force <path>` on a worktree with changes; `git branch -D <branch>` on a branch with no merged PR and no proven integration.

A command git refuses stays as it is, and goes into the final message.

## 6. Archive

Ask with `{{AGENT_ASK_TOOL}}` whether the owner confirms archiving the plan. Only with a yes: `sh <folder>/task.sh archive --yes`. The script moves the whole folder to `agent_plans/_archive/<name>/` (or `<name>-2`, `-3`… when the name exists) and prints the destination. If it refuses, show its message and stop. Complete `update_steps` (all `done`).

This skill does not commit or push: the owner decides.

## 7. Tell the owner

In a few lines: where the plan went (the output of `task.sh archive`), the `SUMMARY.md`, what was harvested and where to, what is left of the worktrees and branches, and that the plan shows in the panel's History tab.

**Done when** the plan is in `agent_plans/_archive/` with its `SUMMARY.md` (data and narrative), only what the owner chose was moved and no conversation was archived by a tool.
