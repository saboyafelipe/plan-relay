**English** | [Português](autopilot.pt-BR.md)

# Autopilot

`/plan-relay:run <plan>` drives a whole plan on its own in **Claude Code** or **Antigravity**: one session, the conductor, picks the free tasks and hands each one to a background agent, records what happened in a journal and stops when only work that needs you is left. `<plan>` is the folder name under `agent_plans/` (`recipe-site`) or its path (`agent_plans/recipe-site`).

## How to use

1. Open a session at the repository root. In **Claude Code**, use **auto mode** (a background agent's permission request waits for someone who is away, and the run stops there; in the VS Code Agents window auto mode is required). In **Antigravity**, sandboxed `run_command` steps run automatically without prompting.
2. Run `/plan-relay:run <plan>`. The preflight shows what needs you and asks all its questions at once: how many agents at the same time, whether `decision` tasks are only prepared for you or decided on the spot, which of your own tasks you want to settle before letting go, plus (in Claude Code) the 5-hour window threshold or (in Antigravity) the execution mode (`workflow` via `run_workflow` vs conversational `conversa`) and worktree isolation (`inherit` vs `share` when the plan folder is tracked in git). After that it is autopilot.
3. Follow along, if you like, through the journal `agent_plans/<plan>/notes/run-<YYYY-MM-DD>.md`, or through `sh agent_plans/<plan>/status.sh`.
4. To stop, say "stop". The conductor stops launching, waits for the agents in progress and closes the journal.
5. To resume (another day, after a handoff, after deciding what was left waiting), run `/plan-relay:run <plan>` again. The preflight finds the open journal and continues it.

## What you get at the end

The journal's `## Closing` lists what needs you: the decisions the autopilot took on its own, to review; the tasks waiting on you, each with the concrete action; the commits still to push (the autopilot never pushes); and the surprises. When the plan folder is in `.gitignore`, the journal is not committed, and the closing says so.

## Optional pieces

None of these stops a run; the preflight briefing says which ones are missing and what changes without them.

- **5-hour window gate (Claude Code):** off by default, because each probe is a real call that spends quota. See [the 5-hour window](development.md#5-hour-window) to turn it on.
- **Context warning (Claude Code and Antigravity):** in Claude Code, the hook warns near 150k tokens (or `PLAN_RELAY_CONTEXT_LIMIT`); in Antigravity, the `PreInvocation` hook (`context-hook.sh`) applies a hybrid threshold (`transcript.jsonl >= 600 KB` or `invocationNum >= 40`, configurable via `PLAN_RELAY_CONTEXT_LIMIT` in KB, e.g. `1200`, `<size>:<invocations>` such as `1200KB:80`, or `:<invocations>`), and injects a `systemMessage` guiding `/plan-relay:handoff`. The step carries no `metadata`: Antigravity drops an injection whose `metadata` holds a string.
- **Workflow mode (Claude Code):** when the session has the `Workflow` tool, the run drives the plan with the plugin's deterministic script: one worker per free task, each in its own git worktree under `<project>-worktrees/<plan>`, a structured report checked by the script, one relaunch on a stronger model, and a reviewer at the end of each phase. Without the tool, or with Workflow turned off, the run uses background subagents as before; `/plan-relay:check` says which. See [the pane's known limits](claude-code-pane.md) for what to expect when a cherry-pick conflicts.
- **Notifications (Claude Code):** with the `PushNotification` tool, warnings reach you outside the session; without it, they stay in the journal and the final message.
- **Deterministic workflow and worktree isolation (Antigravity):** when a plan has 6+ tasks left, Antigravity can drive waves through `run_workflow` (`skills/run/workflow.py`) outside the LLM context window, and `Workspace: share` runs tasks in parallel git worktrees (even when sharing `Repos:`) and cherry-picks worker commits locally in the conductor; see [hosts/antigravity/README.md](../hosts/antigravity/README.md).
- **Browser visual verification (Antigravity):** UI tasks can include an optional `## Done when` item marked with `[browser]` (or `browser:`, or a local URL such as `http://localhost:...`) without adding any new header keys (`contract: 1`). When present, the autopilot worker starts any needed local server (`IsDaemon: true`), delegates the check to the `browser` subagent, confirms the outcome and screenshot path in `BROWSER_HOST_FACTS`, and records that evidence in `## Log` (or an Artifact), while `workflow.py` includes the visual checklist and evidence in the reviewer prompt and run summary.
