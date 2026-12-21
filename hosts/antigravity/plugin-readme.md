# Plan Relay

Task-based work plans for Antigravity. A plan lives in `agent_plans/` of your project: a document mapped into phases and tasks, each task small enough for one agent session, with its status, dependencies and log in plain Markdown files.

## What you get

- **A control panel** (MCP App) with the plans of the workspace: progress by phase, what is in progress, what is free to start and what waits on you.
- **Skills:** `idea` (note an idea), `refine` (grill it until nothing is left open), `map` (turn a document into a plan), `plan` (progress and the next task), `run` (autopilot: free tasks in parallel workers), `schedule` (a daily summary), `check` (what the environment lacks) and `handoff` (continue in a new session).
- **A `worker` agent** for the autopilot, and lifecycle hooks that keep each task's status consistent.
- **English and Brazilian Portuguese** in one package: the language follows `PLAN_RELAY_LANG`, the plan or your system.

## Requirements

`node` and `jq` on the `PATH`. Git for versioned plans and for worktree isolation in the autopilot. Python 3.10+ only for the deterministic autopilot loop.

## Start

Ask the agent to open the Plan Relay panel, or run `/plan-relay:check`, then `/plan-relay:map` on a document.

## More

Documentation, the plan contract, the changelog and issues: <https://github.com/saboyafelipe/plan-relay>. License: MIT (`LICENSE` in this folder).
