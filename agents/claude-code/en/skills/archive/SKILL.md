---
name: archive
description: Archives a finished plan from agent_plans/: refuses a plan with an open task, writes the SUMMARY.md (data and narrative), proposes the harvest, offers to archive the recorded sessions where the agent allows it, cleans up the leftover worktrees and branches and runs task.sh archive. Use when asked to archive, wrap up or summarize a plan that is finished.
argument-hint: "name of the plan (optional)"
---

# Archive

A plan whose tasks are all closed leaves the list of active plans through this skill: it checks that no task is open, writes the plan's `SUMMARY.md` (a script gives the data half, the narrative is written here), proposes what to harvest out of the plan and moves only what the person chooses, offers to archive the sessions recorded in the tasks when the agent has a way to, cleans up the leftover worktrees and local branches and ends with `task.sh archive --yes`. The argument, if any, is the name of the plan.

Archiving belongs to the owner: this skill runs only when they ask, and each step that changes anything besides the `SUMMARY.md` waits for the yes on a card.

## Commands

The first call of this skill is a `Read` of `<plugin>/COMMANDS.md`, alone, before any `Bash`, and it applies to each of its commands. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop and tell the user that the plan-relay plugin is not loaded in this session: the data of the `SUMMARY.md` only comes out of its script.

In the commands below, `<plan>` is the name of the plan folder, and the paths start at the project root.

**Cards.** Each question to the owner goes through the ask-the-user tool (`{{AGENT_ASK_TOOL}}`), with the header the step gives, in the language of the conversation. **Without a card** (an agent without the tool): ask in the conversation, in a message that reads on its own, and accept only an explicit "yes"; any other answer is "no".

## 1. Find the plan and refuse an open task

- With an argument: `agent_plans/<plan>/`. Without the folder, say the plan does not exist and stop.
- Without an argument: `ls agent_plans`; each folder that does not start with `_` or `.` and has a `status.sh` is a plan. Run `sh agent_plans/<plan>/status.sh --json` for each (parallel calls) and keep the finished ones (below). Only one: go on with it. More than one: card `Plan`, "Which plan do you want to archive?", one option per plan (up to four; the others named in the reply, to choose under "Other"). None: say there is no finished plan to archive and stop.

With the plan chosen, run `sh agent_plans/<plan>/status.sh --json` (if not run yet) and read `plan_state`, `scripts_version`, `language` and `tasks`:

- **`done`:** go on.
- **`active`:** refuse. Name each task whose `status` is not `done`, `cancelled` or `abandoned`, with its status, and say the plan is archived once they are all closed (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan>` to carry on). Write nothing.
- **`archived`:** say the plan is already in `agent_plans/_archive/` and stop.
- **No `plan_state`** (scripts with a `scripts_version` below 27): work it out from the `tasks` the same way: refuse as in `active` if any is not `done`, `cancelled` or `abandoned`, or if there is no task; otherwise, go on. Such a plan has no `archive` verb: keep that for step 6.

## 2. `SUMMARY.md`

**The PR link.** Run `gh pr view plan/<plan> --json url,state`.

- With the URL: card `PR`, "Is this the PR of the plan <plan>? <url> (<state>)", options "Use this link (Recommended)" and "No PR"; another URL comes in through "Other".
- The command failed (no `gh`, not logged in, no PR on that branch, the project does not use one branch per plan): ask in the conversation, in one line, for the person to paste the PR URL or say there is none.

**The data.** With the URL, `sh <plugin>/scripts/plan-summary.sh agent_plans/<plan> --pr <url>`; without one, `sh <plugin>/scripts/plan-summary.sh agent_plans/<plan>`. The script writes `agent_plans/<plan>/SUMMARY.md` (the header and the title) and prints the path; if it refuses, show its message and stop.

**The narrative.** Read the `PLAN.md`, the plan's decisions (`spec/decisions.md`, or the "Decisions" section of the `PLAN.md`), the `Decisions:` and `Surprises:` lines (in a pt-BR plan, `Decisões:` and `Imprevistos:`) of the tasks' `## Log` and the run logs `notes/run-*.md`, if any. With the editing tool, write below the title of the `SUMMARY.md`, in the plan's language (`language`): what was delivered, the decisions that matter and the lessons, in a few paragraphs. Never touch the header or the title: they belong to the script. If there was already a narrative (an earlier run), revise it instead of writing another.

## 3. Harvest

From what the plan decided and learned, set apart what holds after it:

- **ADRs in `docs/`:** each architecture decision that still holds for the project. Follow the ADR folder and format the project already uses (`ls docs`); without any, `docs/adr/<NNNN>-<slug>.md`, numbered from the highest there is.
- **Conventions in `CLAUDE.md`:** each rule from the "Project conventions" ("Convenções do projeto", in a pt-BR plan) of the plan's `README.md`, or from the decisions, that holds for all future work in the repository, not only for this plan.

Show the proposal on a card `Harvest`, "What to take from the plan <plan> into the project?", multiple choice: one option per item (up to four; the others named in the reply, to choose under "Other"), a short label and the destination in the description. Nothing to propose: one line saying so, and go on.

Write only what the owner checked, at the destination in the description, adapted to read outside the plan: no task ID, decision number or `agent_plans/` path. The plan loses nothing: its copy goes to the archive with the folder. Nothing checked, nothing changes outside the plan.

## 4. Sessions

**How it is detected.** Look for `mcp__ccd_session_mgmt__list_sessions` and `mcp__ccd_session_mgmt__archive_session` among the session's tools, loaded or deferred; deferred, load the schemas through `ToolSearch` (`select:mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__archive_session`). The decision goes by the tool, not by an environment variable.

**Without the tools** (CLI, VS Code): say in one line "there is no session to archive in this agent" and go on to step 5.

**In the Desktop:**

1. `grep -r -h -o "Desktop session: local_[A-Za-z0-9_-]*" agent_plans/<plan>` gives the sessions recorded in the tasks; keep the distinct IDs. None: say no task recorded a Desktop session and go on.
2. Call `list_sessions` (with whatever the schema asks to include the archived ones) and keep only the sessions that exist, are not archived, are not working and are not pinned. Leave out the session of this conversation too. Each session left out gets its reason in one line (pinned, working, already archived, no longer exists).
3. With any left: card `Sessions`, "Archive the <n> sessions of the tasks of the plan <plan>?", with the list (title and ID) in the question, options "Yes, archive" and "No". With the yes, `archive_session` one at a time, with the reason "plan <plan> archived". Never with `"self"`. A call that is refused or fails becomes one line in the reply, with no retry, and the skill goes on with the others.

The Desktop setting `auto_archive_on_pr_close` archives the sessions when the PR closes: mention it in one line as an alternative for the next plans, without turning it on.

## 5. Worktrees and branches

Run `git worktree list --porcelain` and `git branch --list "plan/<plan>" "wf/<plan>/*"`. Each worktree whose branch is `plan/<plan>` or starts with `wf/<plan>/`, and each of those branches, falls into one of these cases:

| Case | Command | Without asking? |
|---|---|---|
| Worktree without changes (`git -C <worktree> status --porcelain` empty) | `git worktree remove <worktree>` | Yes: git refuses on its own if there is a modified or untracked file. |
| Worktree with changes | `git worktree remove --force <worktree>` | No: a card with the list of what is lost. |
| Branch `wf/<plan>/<ID>` whose commits are all in `plan/<plan>` (each line of `git cherry plan/<plan> wf/<plan>/<ID>` starts with `-`) | `git branch -D wf/<plan>/<ID>` | Yes: the cherry-pick leaves the branch unmerged, hence `-D`. |
| Branch `plan/<plan>` with the PR `MERGED` (the `state` from step 2) | `git branch -D plan/<plan>` | Yes: the squash gives another hash on `main`. |
| Branch merged by an ordinary merge | `git branch -d <branch>` | Yes: `-d` refuses what is not merged. |
| Any other branch (a commit with no proven destination) | `git branch -D <branch>` | No: a card with the commits that are lost (`git log --oneline plan/<plan>..<branch>`, or `main..<branch>` without `plan/<plan>`). |

Order: the worktrees before their branches, and the `wf/<plan>/*` before `plan/<plan>`, because the cherry-pick proof needs it. A branch that is checked out somewhere is not deleted: say which one and that the person switches branches first, if they want.

What is safe runs without asking, each command in its own call. What is not goes on a single card `Cleanup`, multiple choice, one option per worktree or branch with what is lost in the description; only what is checked runs. Nothing left over: one line saying so. GitHub deletes the remote branches on merge; this skill does not touch them.

## 6. Archive

**A plan with a `scripts_version` below 27:** it has no `archive` verb. Tell the owner the plan has `scripts_version` <n>, that archiving arrived in 27 and that the plan's scripts need updating (`status.sh`, `task.sh` and `map.sh`, to the version this plugin carries) before running `{{AGENT_PLUGIN_SKILL_PREFIX}}archive <plan>` again; the `SUMMARY.md` stays, and the next run keeps the narrative. Stop here.

Otherwise: card `Archive`, "Archive the plan <plan> into agent_plans/_archive/?", options "Yes, archive" and "No". With the yes, `sh agent_plans/<plan>/task.sh archive --yes`: the script moves the whole folder to `agent_plans/_archive/<plan>/` (`-2`, `-3`… when the name already exists) and prints the destination. If it refuses, show its message and stop. Without the yes, the plan stays where it is, with the `SUMMARY.md` ready.

This skill does not commit: `agent_plans/` may be outside git, and the user decides.

## 7. Tell the user

In a few lines: where the plan went (the output of `task.sh archive`), the path of the `SUMMARY.md`, what was harvested and where to, the sessions archived and the ones left, the worktrees and branches removed and the ones left, and that the plan now shows in the panel's History.

**Done when** the plan has left `agent_plans/<plan>/` for `agent_plans/_archive/` with a complete `SUMMARY.md` (data and narrative), nothing outside the plan changed without the owner's yes, and no session or branch was archived or deleted outside the rules above; or the skill stopped at one of the points that say stop, with the reason told to the user.
