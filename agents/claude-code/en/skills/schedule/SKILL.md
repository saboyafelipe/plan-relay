---
name: schedule
description: Creates the Claude Desktop scheduled task that writes the daily summary of the plans in agent_plans/ (it only reads; never the autopilot), after showing the user what it will create and only with their yes. Says the permission mode the task was saved in, and how to list and remove it. Only the user calls it, with {{AGENT_PLUGIN_SKILL_PREFIX}}schedule.
disable-model-invocation: true
argument-hint: "[time] (e.g. 09:00, or weekdays at 8:30)"
---

# Schedule — the daily summary as a scheduled task

This skill creates one scheduled task of the Claude Desktop app: once a day, a new session in this project's folder reads the plans in `agent_plans/` and writes the summary of what calls for the owner — tasks the owner can start, tasks in progress for too long, `[autopilot]` decisions waiting for review. The task only reads: it never edits a plan, never commits, never runs the autopilot nor any other skill. It is the only scheduled task of the plugin.

The optional argument may bring the time or the days.

## Commands

The first call of this skill is a `Read` of `<plugin>/COMMANDS.md`, alone, before any `Bash`, and it holds for every command of this skill. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, run nothing and tell the user: "The `plan-relay plugin root:` line is not in this session's context: the plugin's `SessionStart` hook did not run. Check that the plugin is installed and enabled, and open a new session."

## 1. Look for the tool

Look for `mcp__scheduled-tasks__create_scheduled_task` in this session's tool list, loaded or deferred; a deferred one loads with `ToolSearch` and the query `select:mcp__scheduled-tasks__create_scheduled_task`. Another version may give the server another prefix: a tool whose name ends in `__create_scheduled_task` counts too, and its siblings keep the same prefix.

Without it (the terminal CLI, VS Code), create nothing and tell the user: "Scheduled tasks exist only in the Claude Desktop app. To see the summary now, run it by hand." Then give the command for each plan, `sh <plugin>/scripts/summary.sh agent_plans/<plan>`, and offer to run it now, through `{{AGENT_ASK_TOOL}}`.

## 2. Show what will be created

1. Run `git rev-parse --show-toplevel`; its output is `<root>`. The task runs in the folder of the session that creates it: if this session's folder is not `<root>`, or `<root>` has no `agent_plans/` folder, create nothing and say that the skill has to run in a session opened at the root of the project that holds the plans.
2. Settle the schedule: the time and days from the argument; without them, weekdays at 09:00. It goes in `cronExpression`, five fields in the machine's **local** time (`0 9 * * 1-5` is weekdays at 9:00). Never `fireAt`: that is a single run, not a daily summary.
3. The model is the app's default. Pass `model` only when the user named one in this conversation: it changes the cost of every run.
4. Show the card, in one message: the title (`Plan Relay: daily summary`, or the same in the user's language), the `taskId` `plan-relay-daily-summary`, the schedule in words and the cron, the folder (`<root>`), the model, and the exact prompt of section "The task's prompt" with `<root>` replaced. `<plugin>` and `<plan>` stay as written: each run resolves them. Say also that the task runs only with the app open and the computer awake and online; when the app was closed at that time, it runs at the next launch.
5. Ask through `{{AGENT_ASK_TOOL}}`: "Create it" (Recommended), "Change the time or the days", "Do not create". Another time goes back to item 4 with the new card.

Call `create_scheduled_task` only after the yes ("Create it") to this card. Any other answer, or none, creates nothing. The same holds for `update_scheduled_task` and `run_scheduled_task`: this skill never enables nor runs a task without that answer.

## 3. Create, and say the permission mode

1. Call `create_scheduled_task` with `taskId`, `title`, `description` (one line: "Daily summary of the plans in agent_plans/; read only"), `prompt` (the shown text, as it was shown), `cronExpression` and, only if the user named it, `model`.
2. Refused because the `taskId` already exists: do not create another one under a new name (`plan-relay-daily-summary-2`). Say that the daily summary already exists and how to see or change it (section 4).
3. Another failure or refusal: say it in one line, with the command by hand of section 1, without a new try.
4. Created: one line with the **permission mode** the task was saved in. The tool's answer says when it saved the task in Auto (or Bypass) mode because this session is in it; then the run's commands go through without anyone approving. Without that remark, the task asks for approval like a manual session, and with nobody there the run is refused at its first command that matches no permission rule. The user changes the mode by editing the task in the Desktop app. Say this as it applies, in one or two sentences, and where the summary appears: in the task's runs in the app.

## 4. List, change and remove

Tell the user, without doing it:

- **List:** the scheduled tasks list of the Desktop app, or ask in a session to list them (`list_scheduled_tasks`).
- **Change** the time, the days or the permission mode: edit the task in the app, or ask in a session (`update_scheduled_task`).
- **Remove:** in the app, or ask in a session to remove `plan-relay-daily-summary` (`delete_scheduled_task`). The task lives in `~/.claude/scheduled-tasks/plan-relay-daily-summary/`.

This skill never removes a task by itself: `delete_scheduled_task` is called only when the user asks, in the conversation, to remove that task by name.

## The task's prompt

Each run starts from scratch, without this conversation: the prompt says everything. It needs no path of the installed plugin, which changes with each version: the run takes it from its own context, so an update of the plugin does not break the task.

```text
Write the daily summary of the plans of the project at <root>. Read only: do not create, edit or delete files, do not commit, do not run task.sh, map.sh, the autopilot or any skill. The summary is your final message and nothing else.

1. Look in your context for the line that starts with `plan-relay plugin root:`; the absolute path on it is <plugin>. With the line, read <plugin>/COMMANDS.md with the Read tool, alone, before any Bash, and follow it in every command.
2. Run `ls agent_plans`. Each folder with a plan.json is a plan; skip _ideas and _trash.
3. For each plan, run `sh <plugin>/scripts/summary.sh agent_plans/<plan>` and read the JSON. Without the line of step 1, or if that command fails, run `sh agent_plans/<plan>/status.sh --json` instead.
4. For each plan, run `ls agent_plans/<plan>/notes`; when there is a run-*.md, read the most recent one, and in its ## Closing the [autopilot] decisions.
5. Write one block per plan: the progress; the owner tasks that can start now (group owner); the tasks in progress, with how long since their Started:, flagging those started more than 24 hours ago; the invalid tasks; and the [autopilot] decisions of the latest run, for review. A plan with none of these takes one line. End with the command that resumes each item, such as {{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> <ID>.
```

This skill writes no file and makes no commit.
