**English** | [Português](autopilot.pt-BR.md)

# Autopilot

`/plan-relay:run <plan>` drives a whole plan on its own in **Claude Code** or **Antigravity**: one session, the conductor, picks the free tasks and hands each one to a background agent, records what happened in a journal and stops when only work that needs you is left. `<plan>` is the folder name under `agent_plans/` (`recipe-site`) or its path (`agent_plans/recipe-site`).

## How to use

1. Open a session at the repository root. In **Claude Code**, use **auto mode** (a background agent's permission request waits for someone who is away, and the run stops there; in the VS Code Agents window auto mode is required). In **Antigravity**, sandboxed `run_command` steps run automatically without prompting.
2. Run `/plan-relay:run <plan>`. The preflight shows what needs you and asks all its questions at once: how many agents at the same time, whether `decision` tasks are only prepared for you or decided on the spot, which of your own tasks you want to settle before letting go, plus (in Claude Code) the 5-hour window threshold or (in Antigravity) the execution mode (`workflow` via `run_workflow` vs conversational `conversa`) and worktree isolation (`inherit` vs `share` when the plan folder is tracked in git). When the tasks have a size, the preflight first shows what each number of agents costs in time (see [Forecast](#forecast)). After that it is autopilot.
3. Follow along, if you like, through the journal `agent_plans/<plan>/notes/run-<YYYY-MM-DD>.md`, or through `sh agent_plans/<plan>/status.sh`.
4. To stop, say "stop". The conductor stops launching, waits for the agents in progress and closes the journal.
5. To resume (another day, after a handoff, after deciding what was left waiting), run `/plan-relay:run <plan>` again. The preflight finds the open journal and continues it.

## Wide plans: parallelism and the pause

A plan mapped for time (`"shape": "wide"`, see [the README](../README.md)) is cut so that many tasks can run at once.

- **How many at the same time.** The preflight suggests the smaller of the plan's widest layer and 16. The widest layer is the depth, counted by `Blocked by:`, that has the most tasks that do not collide on `Owns:` or `Repos:`. 16 is the default ceiling of the Claude Code Workflow, which no script reads: above it, the extra workers wait in a queue, and the preflight says so when `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` is not set. Antigravity uses the same 16. You may lower or raise the number; go above 3 only when `Owns:` guarantees that the tasks do not touch each other.
- **A contract error pauses the tasks it affects.** A worker sorts an error into local (fixed in its own task), in the contract but only adding (a fix subtask, no pause), or in the contract and breaking a form, name, type or meaning the leaves already use (a pause); when in doubt, it is a break. It creates the fix subtask and reports `CONTRACT-BREAK: <fix ID> — affects: <IDs>`. A change it needs outside its own `Owns:` goes in the report as `OUTSIDE-OWNS: <path> — <what must change>`.
- **How the pause travels.** The conductor adds the fix to the `Blocked by:` of the affected tasks and writes one line per fix in `agent_plans/<plan>/.pause` (the fix, the affected IDs, the fix commit or `-`). The file is outside git, through the `.gitignore` the plan template puts in the plan folder. While it exists, a hook tells each worker of the run, once, that a pause was requested; the worker stops only if its own task is on the list: it closes the step it is in, writes the `Next step:` and returns `INTERRUPTED`. A paused task shows as `in-progress` with «paused: waiting on <IDs>».
- **Relaunch.** When the fix is closed (and, with `share`, integrated), the conductor removes the line from `.pause` and relaunches each paused task from its `Next step:`, telling it which commit changed the contract. A pause relaunch does not spend the single escalation to a stronger model. A task already `done` on top of the broken contract gets a review subtask to verify it again against the fix.
- **No deadlock on the plan's own edges.** A request outside a worker's `Owns:` becomes a subtask that never waits on a task that waits on the worker: when the task that owns the path has not started or waits on the worker (an assembly), the subtask goes into its `Blocked by:` instead. A paused task holds no files against its own subtasks that it waits on, so they can run; against anything else, a contract fix included, it still holds them. `map.sh` refuses a cycle of `Blocked by:` in any plan, and before the run stops for lack of work, it cuts the edge of a subtask that waits on its own parent and goes on.
- **A known limit.** A pause done by hand, outside the run (editing `Blocked by:` and the `## Log` in a manual session), does not reach a worker that an open run is executing: only the `.pause` file triggers the warning. Pause through the conductor while a run is open.

## Forecast

The forecast says how long what is left of a plan takes, and how many tokens it spends, for each number of agents working at once. It comes from a `Size:` line in the header of every task an agent runs: `small`, `medium` or `large`. `human` tasks have none.

Before it asks how many agents to run, the preflight shows a trade-off table like this one (the numbers are an example):

| Workers | Time |
| :--- | :--- |
| 1 | 2 h 45 min to 6 h 27 min |
| 2 | 1 h 30 min to 3 h 31 min |
| 3 | 1 h 19 min to 3 h |

Under it come the tokens, which do not depend on the number of agents, your own tasks that are left, the tasks without a size and, when they apply, the notices about the correction and about a malformed size table. The labels of the question carry the same intervals.

- **Reading the interval.** The low end is what the run takes if every task takes the minimum of its size, the high end if every task takes the maximum. It is a duration, not a time of day. A task in progress counts whole. An extra agent does not always help: tasks that wait on each other, or that change the same files or repository, do not run together.
- **What it does not count.** The time of your own tasks (`decision` and `human`), which are listed apart and still hold the tasks that wait for them; tasks without a valid `Size:`, also listed apart; and the subtasks that will be created later, during the run or after it.
- **The correction.** Once 5 done tasks of one tier (`junior`, `mid` or `senior`) have their time recorded, the minutes of the tasks left in that tier follow what those took. The tokens are corrected the same way, from the `Tokens:` of the done tasks.
- **Where it appears.** In the preflight of `run`, in `status.sh` (text and `--json`), and on a card in the Plans tab of the [VS Code panel](../hosts/vscode/README.md), of the [Claude Code pane](claude-code-pane.md) and of the Antigravity panel. The preflight and `status.sh` need the plan's scripts at version 29 or later.

A plan has no forecast when no task left has a valid size.

### The size table

| `Size:` | Minutes | Tokens |
| :--- | :--- | :--- |
| `small` | 5 to 10 | 75,000 to 150,000 |
| `medium` | 8 to 20 | 115,000 to 225,000 |
| `large` | 15 to 30 | 175,000 to 350,000 |

A project whose tasks run faster or slower than this can say so in `agent_plans/_sizes.tsv`, which applies to every plan of the project. Each line is a size, the minimum and maximum minutes, and the minimum and maximum tokens, separated by spaces or tabs:

```
# size   min  max  tokens-min  tokens-max
small    5    10   75000       150000
large    20   45   200000      400000
```

Empty lines and lines that start with `#` do not count. A size without a line keeps the default: above, `medium`. The file is malformed when a line does not have exactly 5 fields, names an unknown size or one already named, has a number that is not a positive integer, or has a minimum above its maximum. A malformed file is ignored whole, its good lines included: the default table applies and the forecast says so.

## What you get at the end

The journal's `## Closing` lists what needs you: the decisions the autopilot took on its own, to review; the tasks waiting on you, each with the concrete action; the commits still to push (the autopilot never pushes); and the surprises. When the plan folder is in `.gitignore`, the journal is not committed, and the closing says so.

## Optional pieces

None of these stops a run; the preflight briefing says which ones are missing and what changes without them.

- **5-hour window gate (Claude Code):** off by default, because each probe is a real call that spends quota. See [the 5-hour window](development.md#5-hour-window) to turn it on.
- **Context warning (Claude Code and Antigravity):** in Claude Code, the hook warns near 300k tokens (or `PLAN_RELAY_CONTEXT_LIMIT`); in Antigravity, the `PreInvocation` hook (`context-hook.sh`) applies a hybrid threshold (`transcript.jsonl >= 600 KB` or `invocationNum >= 40`, configurable via `PLAN_RELAY_CONTEXT_LIMIT` in KB, e.g. `1200`, `<size>:<invocations>` such as `1200KB:80`, or `:<invocations>`), and injects a `systemMessage` guiding `/plan-relay:handoff`. The step carries no `metadata`: Antigravity drops an injection whose `metadata` holds a string.
- **Workflow mode (Claude Code):** when the session has the `Workflow` tool, the run drives the plan with the plugin's deterministic script: one worker per free task, each in its own git worktree under `<project>-worktrees/<plan>`, a structured report checked by the script, one relaunch on a stronger model, and a reviewer at the end of each phase. Without the tool, or with Workflow turned off, the run uses background subagents as before; `/plan-relay:check` says which. See [the pane's known limits](claude-code-pane.md) for what to expect when a cherry-pick conflicts.
- **Notifications (Claude Code):** with the `PushNotification` tool, warnings reach you outside the session; without it, they stay in the journal and the final message.
- **Deterministic workflow and worktree isolation (Antigravity):** when a plan has 6+ tasks left, Antigravity can drive waves through `run_workflow` (`skills/run/workflow.py`) outside the LLM context window, and `Workspace: share` runs tasks in parallel git worktrees (even when sharing `Repos:`) and cherry-picks worker commits locally in the conductor; see [hosts/antigravity/README.md](../hosts/antigravity/README.md).
- **Browser visual verification (Antigravity):** UI tasks can include an optional `## Done when` item marked with `[browser]` (or `browser:`, or a local URL such as `http://localhost:...`) without adding any new header keys (`contract: 1`). When present, the autopilot worker starts any needed local server (`IsDaemon: true`), delegates the check to the `browser` subagent, confirms the outcome and screenshot path in `BROWSER_HOST_FACTS`, and records that evidence in `## Log` (or an Artifact), while `workflow.py` includes the visual checklist and evidence in the reviewer prompt and run summary.
