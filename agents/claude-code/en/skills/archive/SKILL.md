---
name: archive
description: Archives a finished plan from agent_plans/: refuses a plan with an open task, writes the SUMMARY.md (data and narrative), proposes the harvest, offers to archive the recorded sessions where the agent allows it, cleans up the leftover worktrees and branches and runs task.sh archive. Use when asked to archive, wrap up or summarize a plan that is finished.
argument-hint: "name of the plan (optional)"
---

# Archive

A plan whose tasks are all closed leaves the list of active plans through this skill: it checks that no task is open, writes the plan's `SUMMARY.md` (a script gives the data half, the narrative is written here), proposes what to harvest out of the plan and moves only what the person chooses, offers to archive the sessions recorded in the tasks when the agent has a way to, cleans up the leftover worktrees and local branches and ends with `task.sh archive --yes`. The argument, if any, is the name of the plan.
