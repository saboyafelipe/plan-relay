---
name: handoff
description: Hands off the baton: records where the session stopped (what was done, what is in progress, the decisions, the next step) so a new session can continue without this conversation. Use when asked to hand off or continue in another session, and when the autopilot says to.
---

# Handoff

The next session does not see this conversation. Everything it needs to continue has to be written in a file it will read, and the user has to know the exact command that opens it. This skill writes that handoff and gives the command.

The argument, if any, is the **focus**: what the next session should continue. Without an argument, the focus is the work in progress in this session.

## Commands

The first call of this skill is `read_file` of `<plugin>/COMMANDS.md`, and it applies to every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context; without that line, go on anyway, with one literal command per call.

## 1. What to record

Before writing, finish the step in progress (a file half edited, a test halfway) or undo it; do not open anything new. Then gather, short and concrete:

- **Done:** what this session finished, with the files touched and the commits (hash and first line), if any.
- **In progress:** what was started and the exact point where it stopped.
- **Decisions:** what was decided and why, including each answer the user gave in this session.
- **Next step:** an action the next session can start without asking anything.
- **Read first:** the files the next session needs to read before acting, if they are not obvious from the destination.

For the files touched and the commits, each in its own `run_command` call: `git status --short` and `git log --oneline -n 10`. No secrets, tokens or passwords in the handoff.

## 2. Where to write

Pick the first case that applies:

1. **Conductor of a plan** (`{{AGENT_PLUGIN_SKILL_PREFIX}}run <folder>`): in the open run journal, `<folder>/notes/run-<YYYY-MM-DD>.md` (the `run.log` of `sh <folder>/status.sh --json` when `run.open` is `true`), in a `## Handoff` section at the end. If the journal already has `## Handoff`, replace it: only the latest handoff counts. Include the workers in progress and the preflight answers.
   - Timeline: once the handoff is written, `sh <folder>/task.sh timeline handoff --tasks <IDs> --ref notes/run-<YYYY-MM-DD>.md`, with the IDs of the tasks in progress separated by commas, without spaces, and the run's journal.
   - Resume: `{{AGENT_PLUGIN_SKILL_PREFIX}}run <folder>`.
2. **Work session on a task of a plan** (`agent_plans/<name>/`): in this session's entry in the task's own `## Log`, in the format of the plan's `README.md`, ending in `- Next step: …`. `Status:` stays `in-progress`; do not run `task.sh close` or `release`. A paused task (`paused` in `sh agent_plans/<name>/status.sh --json`: an ID of its `Blocked by:` is not `done`): the `Next step:` says it waits on the fix, by ID, and where to continue once the fix closes ("Waits on the fix <fix>; after it closes, reread its commits and <action>").
   - Timeline: once the handoff is written, `sh agent_plans/<name>/task.sh timeline handoff --tasks <ID> --ref <path of the task, relative to the plan folder>`.
   - Resume: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name> <ID>`.

In a plan with `scripts_version` below 27, `task.sh` refuses the `timeline` verb with the usage line: say in one line that this plan does not record the timeline and go on, without repeating the command. The handoff counts all the same.
3. **Conversation about an idea** (`agent_plans/_ideas/`): in a `## Handoff` section at the end of the idea's own file (replacing if one already exists).
   - Resume: open a new session and ask "continue the idea `agent_plans/_ideas/<file>.md` from the Handoff section".
4. **None of the three:** in a new folder created with `mktemp -d`, writing `handoff.md` with title, focus and date.
   - Resume: open a new session and ask "continue from `<path>/handoff.md`".

The `## Handoff` section (cases 1, 3 and 4) has this shape:

```
## Handoff — <YYYY-MM-DD HH:MM UTC>
- Focus: …
- Done: …
- In progress: …
- Decisions: …
- Next step: …
- Read first: …
```

This skill makes no commit and no push.

## 3. Tell the user

The last message of the session says, in a few lines:
- where the handoff was left (file path and section);
- the exact command or request the next session uses to resume;
- that this session should stop here and the next one starts from scratch.

**Ready when** the destination file has the handoff with a concrete `Next step:` and the final answer gives the path and the resume command.
