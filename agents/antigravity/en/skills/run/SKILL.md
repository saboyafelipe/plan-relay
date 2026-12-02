---
name: run
description: Runs a plan from agent_plans/ on autopilot in Antigravity: preflight with the owner, one task per background subagent (invoke_subagent), non-critical decisions recorded for review and handoff when needed. Use when the user asks to run a plan on autopilot.
---

# Run — drive a plan (Antigravity)

This session is the **conductor**: it chooses, claims, launches, collects and records. It never executes a task itself — each task runs in a background subagent via `invoke_subagent`, and only the final report comes back to the conductor.

The plan is a folder `agent_plans/<name>/` with `plan.json`. Without an argument, list `agent_plans/`, read each `plan.json` and ask with `{{AGENT_ASK_TOOL}}` which one to run. Below, `<folder>` is `agent_plans/<name>`.

The plugin pieces: `summary.sh` (state), `boundary.sh` (where the autopilot stops for the owner), `check.sh --json` (environment), `<plugin>/skills/run/workflow.py` (deterministic orchestrator for `run_workflow`), `<plugin>/skills/run/WORKER.md` (subagent prompt) and `<plugin>/skills/run/JOURNAL.md` (journal shape).

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop and warn that the plugin's `SessionStart` hook did not run.

## The lock

`sh <folder>/task.sh claim <ID>` is the lock. The conductor claims **before** launching the worker, never the worker. In `share` mode, the conductor commits the `claim` before launching the worktree and integrates the worker's commits before accepting `Status: done` (so no dependent task unblocks on the main branch before the code arrives). After each return, run `sh <folder>/map.sh` because the worker may have created subtasks.

## 1. Preflight

1. Read `agent_plans/<name>/README.md` with `read_file`.
2. Run in parallel (one `run_command` call per literal command):
   - `sh <plugin>/scripts/summary.sh <folder>`
   - `sh <plugin>/scripts/boundary.sh <folder>`
   - `sh <plugin>/scripts/check.sh --json`
   - `git rev-parse --is-inside-work-tree`
   - `git check-ignore -q <folder>`
   - `git status --short`
   If `run.open` is `true`, read the `run.log` journal, resume with the answers from `## Preflight` (`Parallel`/`Paralelo`, `Workspace:` — default `inherit` if omitted in older journals — and `Decisions`/`Decisões`) and go to step 5.
   If `check.sh` returns `"ok": false`, stop and show the `detail` of each required check that failed.
3. Read the free tasks (`available`) of the first wave and those on the owner's boundary. Check `Workspace: "share"` eligibility: requires a valid git repository (`true`) and `<folder>` outside `.gitignore` (`git check-ignore -q <folder>` with non-zero exit). If `git status --short` has pending changes, warn in the briefing that `share` requires a clean working tree before launching (worktrees start from `HEAD` and local edits block `cherry-pick`).
4. Write the short briefing in the chat (including whether `share` is eligible or why only `inherit` applies, and how many reachable tasks remain) and ask in a single `{{AGENT_ASK_TOOL}}` call:
   - **Execution:** `workflow` (`run_workflow` via `<plugin>/skills/run/workflow.py` — recommended for large plans with 6 or more remaining tasks, keeping the loop out of the LLM context window) or `conversation` (`invoke_subagent` wave by wave in chat — recommended for short plans or step-by-step tracking). Always answer `{{AGENT_ASK_TOOL}}` before calling `run_workflow`, since workflows cannot ask the owner.
   - **Parallelism:** how many subagents at the same time — `2 (Recommended)`, `1`, `3`.
   - **Isolation (`Workspace`):** `inherit (Recommended)` (safe default by `Repos:`, without worktrees) or `share` (one isolated worktree per worker sharing the local repository; allows parallelizing tasks in the same repo and integrates commits in the conductor). Include this question only when `share` is eligible from step 3; otherwise, assume `inherit`.
   - **Decisions (`type: decision`):** `prepare (Recommended)` (lays out options for the owner to decide at the end) or `decide` (picks the recommendation and records with `[autopilot]`).
   - **Now:** if there are free `owner` tasks now, which ones to settle before letting go (multi-select, with last option "None now — leave them for the end").
   End the turn and wait for the owner's answer.
5. Settle or postpone the tasks chosen under "Now". If the owner chose `share` with a dirty working tree (non-empty `git status --short`), ask them to commit or clean before continuing (without `git add -A` or discarding work) or confirm switching to `inherit`.
6. Read `<plugin>/skills/run/JOURNAL.md` and create/update the journal at `<folder>/notes/run-<YYYY-MM-DD>.md` with `## Preflight` recording `Parallelism`, `Workspace: inherit|share` and `Decisions`.

## 2. Cycle

If the owner chose **`workflow`** in the preflight (or in large plans with 6 or more reachable tasks after preflight):

1. Call `run_workflow` once with:
   - `ScriptPath`: `"<plugin>/skills/run/workflow.py"`
   - `Description`: `"Drive <folder> in <inherit|share> mode"`
   - `Args`: JSON object with `plan_folder` (`"<folder>"`), `plugin_root` (`"<plugin>"`), `parallel_limit` (integer from preflight), `workspace_mode` (`"inherit"` or `"share"`), `decision_mode` (`"prepare"` or `"decide"`), and optionally `smoke_command` (e.g., `["npm", "test"]` when there is a fast smoke suite to validate concurrent integrations in `share`).
2. End the turn and wait for the `run_workflow` notification. The script runs the deterministic loop outside the LLM context (`summary.sh` → `task.sh claim` + initial entry in `## Log` for `Stop` hook compatibility → `parallel` with `type_name="self"` and `finish` schema, isolating exceptions with `try/except` and escalating once to `{{AGENT_TIER_SENIOR}}` → `cherry-pick` integration in `share` with `--abort` on conflicts → `map.sh` → entries in `notes/run-*.md`). In `decision_mode: "prepare"`, `decision` tasks (as well as `human` and blocked ones) remain on the owner boundary without being launched; in `"decide"`, they are launched normally.
3. On receiving the JSON summary from `run_workflow`: check any `conflicts` (which can be resolved manually with the owner or via `conflitos-de-merge` if trivial), `regressions`, `blocked_dirty_tree` and `waiting_on_owner`, and go to `3. Closing`.

If the owner chose **`conversation`** (or when resuming a step-by-step manual run), repeat until the stop condition:

1. **Choose.** Run `sh <plugin>/scripts/summary.sh <folder>` and take up to filling the slots (parallel limit minus active workers):
   - In `inherit` mode: take the first IDs from `parallel` (avoids `Repos:` shared among themselves and with `in-progress` tasks).
   - In `share` mode: take the first tasks from `tasks[]` whose `group` is `available` (already sorted by highest `unblocks`), **even if they share `Repos:`**.
   - In both modes, when `Decisions` is `prepare` or `decide`, include `owner` tasks of `type` `decision`.
2. **Claim and launch**, one by one:
   - `sh <folder>/task.sh claim <ID>` in the main workspace (if it refuses, note it in the journal and move to the next). In `share` mode, commit that `claim` locally on the active branch before creating the worktree so the worker already sees `Status: in-progress` and the main branch stays clean for integration (`git add <task-file>` and `git commit -m "<plan>: claim <ID>"`, in separate calls; if refused by the permission system, stop with `Waiting on owner:`).
   - Launch subagent via `invoke_subagent`:
     - `TypeName`: `"research"` for `type: research` tasks that need the web; `"self"` for all others (`code`, `prototype`, `decision`, `review`).
     - `Model`: by the task's `tier` — `junior` → `{{AGENT_TIER_JUNIOR}}`, `mid` → `{{AGENT_TIER_MID}}`, `senior` (or missing) → `{{AGENT_TIER_SENIOR}}`.
     - `Role`: `<ID> Worker`
     - `Workspace`: `"inherit"` or `"share"` (per `## Preflight`).
     - `Prompt`: the content of `<plugin>/skills/run/WORKER.md` below the `---` line, with `{{PLAN}}`, `{{FOLDER}}`, `{{PLUGIN}}`, `{{ID}}`, `{{DECISION_MODE}}`, `{{WORKSPACE_MODE}}` and `{{RESUME}}` filled in.
   - Record the launch in the journal.
3. **Wait.** End the turn without calling more tools: Antigravity wakes the conductor automatically when each subagent responds. Never poll in a loop.
4. **Collect** each report:
   - **In `share` mode, integrate deliverables before checking `Status: done`:**
     - If `RESULT: COMPLETED` comes with empty `COMMITS:` (`—`), do not accept it as done (the work stayed off the main branch): record a surprise in the journal and relaunch once or stop with `Waiting on owner:`.
     - With hashes in `COMMITS:` (in `COMPLETED`, or valid partial commits from `INTERRUPTED`/`BLOCKED`/`WAITING-ON-OWNER`), integrate locally on the active branch without push: run `git cherry-pick <hash>` for each commit in chronological order (or `git merge --no-ff <branch>` when the worker reports a dedicated worktree branch).
     - **If there is a conflict on `cherry-pick` or `merge`:** inspect `git status --short` and the source commits (`git show <hash>`). Resolve **only** trivial/mechanical conflicts within scope (such as independent additions at the end of `spec/decisions.md` or adjacent imports without logical overlap), preserving both intentions per `conflitos-de-merge` (`{{AGENT_PROJECT_SKILLS_DIR}}/conflitos-de-merge/SKILL.md` when it exists in the project), validate affected tests and finish with `git add <file>` and `git cherry-pick --continue` (or `git commit`). If there is any ambiguity of intent or test failure after reconciliation, abort with `git cherry-pick --abort` (or `git merge --abort`), record the pending branch/hashes and conflicted files in the journal, update the task's `## Log` with `Next step: Waiting on owner: resolve conflict and integrate <branch-or-hashes>` and stop that task without relaunching or unblocking dependents.
     - If there was a concurrent integration (another worker already integrated commits on the branch while this task was running), run the task's or project's smoke tests after integrating; if they fail, record the regression and the hashes in the journal, write `Next step: Waiting on owner: investigate regression after integrating <hashes>` in the task's `## Log` and do not launch dependents.
   - Check the task header in the main workspace with `read_file`: `RESULT: COMPLETED` requires `Status: done`.
   - Check `CANCELLED:` (if other than `—`): `Status: cancelled` + `Replaced by:`.
   - Run `sh <folder>/map.sh`.
   - Record the entry in the journal (`### <HH:MM> <ID> - <RESULT>`).
   - **Resume / escalation:** if `RESULT: INTERRUPTED`, or if `BLOCKED` without an action in `WAITING-ON-OWNER:` on a task below `senior`, relaunch once in resume mode escalating `Model` to `{{AGENT_TIER_SENIOR}}`. In `share`, integrate clean partial commits or copy `NEXT-STEP` into `## Log` (with a commit of the task file) before relaunching, so the new worktree does not start over from scratch; with a pending conflict, do not relaunch. Second failure → `BLOCKED`.
   - Final `WAITING-ON-OWNER` and `BLOCKED` stay `in-progress` with `Next step: Waiting on owner:` in the main workspace's `## Log` and leave this run (in `share`, if the `## Log` update did not arrive via an integrated commit, write it to the task file in the main workspace to stay consistent with the `Stop` hook).

**Stop:** no fillable slots and no active subagents (only owner tasks, blocked ones or all done remain), or when the owner says to stop.

## 3. Closing

1. Run `sh <plugin>/scripts/summary.sh <folder>` and `sh <plugin>/scripts/boundary.sh <folder>`.
2. Write `## Closing` in the journal (progress before/after, **For the owner**: `[autopilot]` decisions, tasks waiting on the owner with concrete action, commits waiting for a push, any `share` worktree branches/hashes with a pending conflict, and surprises) and remove any old `## Handoff` from the journal.
3. If the panel is open, call `open_plan_relay` to refresh the view, and deliver the final summary to the owner.
