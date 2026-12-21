**English** | [Português](autopilot.pt-BR.md)

# Autopilot

`/plan-relay:run <plan>` drives a whole plan on its own in **Claude Code** or **Antigravity**: one session, the conductor, picks the free tasks and hands each one to a background agent, records what happened in a journal and stops when only work that needs you is left. `<plan>` is the folder name under `agent_plans/` (`recipe-site`) or its path (`agent_plans/recipe-site`).

## How to use

1. Open a session at the repository root. In **Claude Code**, use **auto mode** (a background agent's permission request waits for someone who is away, and the run stops there; in the VS Code Agents window auto mode is required). In **Antigravity**, sandboxed `run_command` steps run automatically without prompting.
2. Run `/plan-relay:run <plan>`. The preflight shows what needs you and asks all its questions at once: how many agents at the same time, whether `decision` tasks are only prepared for you or decided on the spot, which of your own tasks you want to settle before letting go, plus (in Claude Code) the 5-hour window threshold or (in Antigravity) the execution mode (`workflow` via `run_workflow` vs conversational `conversa`) and worktree isolation (`inherit` vs `share` when the plan folder is tracked in git). After that it is autopilot.
3. Follow along, if you like, through the journal `agent_plans/<plan>/notes/run-<YYYY-MM-DD>.md`, or through `sh agent_plans/<plan>/status.sh`.
4. To stop, say "stop". The conductor stops launching, waits for the agents in progress and closes the journal.
5. To resume (another day, after a handoff, after deciding what was left waiting), run `/plan-relay:run <plan>` again. The preflight finds the open journal and continues it.

## Wide plans: parallelism and the pause

A plan mapped for time (`"shape": "wide"`, see [the README](../README.md)) is cut so that many tasks can run at once.

- **How many at the same time.** The preflight suggests the smaller of the plan's widest layer and 16. The widest layer is the depth, counted by `Blocked by:`, that has the most tasks that do not collide on `Owns:` or `Repos:`. 16 is the default ceiling of the Claude Code Workflow, which no script reads: above it, the extra workers wait in a queue, and the preflight says so when `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` is not set. Antigravity uses the same 16. You may lower or raise the number; go above 3 only when `Owns:` guarantees that the tasks do not touch each other.
- **A contract error pauses the tasks it affects.** A worker sorts an error into local (fixed in its own task), in the contract but only adding (a fix subtask, no pause), or in the contract and breaking a form, name, type or meaning the leaves already use (a pause); when in doubt, it is a break. It creates the fix subtask and reports `CONTRACT-BREAK: <fix ID> — affects: <IDs>`. A change it needs outside its own `Owns:` goes in the report as `OUTSIDE-OWNS: <path> — <what must change>`.
- **How the pause travels.** The conductor adds the fix to the `Blocked by:` of the affected tasks and writes one line per fix in `agent_plans/<plan>/.pause` (the fix, the affected IDs, the fix commit or `-`). The file is outside git, through the `.gitignore` the plan template puts in the plan folder. While it exists, a hook tells each worker of the run, once, that a pause was requested; the worker stops only if its own task is on the list: it closes the step it is in, writes the `Next step:` and returns `INTERRUPTED`. A paused task shows as `in-progress` with «paused: waiting on <IDs>».
- **Relaunch.** When the fix is closed (and, with `share`, integrated), the conductor removes the line from `.pause` and relaunches each paused task from its `Next step:`, telling it which commit changed the contract. A pause relaunch does not spend the single escalation to a stronger model. A task already `done` on top of the broken contract gets a review subtask to verify it again against the fix.
- **A known limit.** A pause done by hand, outside the run (editing `Blocked by:` and the `## Log` in a manual session), does not reach a worker that an open run is executing: only the `.pause` file triggers the warning. Pause through the conductor while a run is open.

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
