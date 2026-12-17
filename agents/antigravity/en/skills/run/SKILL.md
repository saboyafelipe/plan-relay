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
   If `run.open` is `true`, read the `run.log` journal, resume with the answers from `## Preflight` (`Parallel`/`Paralelo`, `Workspace:` — default `inherit` if omitted in older journals —, `Decisions`/`Decisões`, and `Review:`/`Revisão:` — default `phase` on `full` and `off` on `lean` if omitted) and go to step 5.
   If `check.sh` returns `"ok": false`, stop and show the `detail` of each required check that failed.
3. Read the free tasks (`available`) of the first wave and those on the owner's boundary. Check `Workspace: "share"` eligibility: requires a valid git repository (`true`) and `<folder>` outside `.gitignore` (`git check-ignore -q <folder>` with non-zero exit). If `git status --short` has pending changes, warn in the briefing that `share` requires a clean working tree before launching (worktrees start from `HEAD` and local edits block `cherry-pick`).
4. When `<Artifact Directory Path>` is present in the session context, create the preflight Artifact `<Artifact Directory Path>/run-preflight-<name>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Autopilot preflight for <name>: eligible waves, models per tier, and execution modes" }`) summarizing eligible waves (`available`), models per `Tier:` (`junior`/`mid`/`senior`), execution modes (`workflow` vs `conversation`, `share` vs `inherit` eligibility and working tree state, `prepare` vs `decide`, `review_mode`: `off | per phase | per task`), and the owner boundary (`owner` tasks/open questions). Write a concise briefing in chat pointing to the Artifact (or presenting the details in chat if `<Artifact Directory Path>` is unavailable), stating how many reachable tasks remain and whether `share` is eligible, and ask in a single `{{AGENT_ASK_TOOL}}` call (so the owner can configure the options and confirm via **"Proceed"** or reply before launching the first wave):
   - **Execution:** `workflow` (`run_workflow` via `<plugin>/skills/run/workflow.py` — recommended for large plans with 6 or more remaining tasks, keeping the loop out of the LLM context window) or `conversation` (`invoke_subagent` wave by wave in chat — recommended for short plans or step-by-step tracking). Always answer `{{AGENT_ASK_TOOL}}` before calling `run_workflow`, since workflows cannot ask the owner.
   - **Parallelism:** how many subagents at the same time — `2 (Recommended)`, `1`, `3`. In a wide plan (`shape` `wide` in `summary.sh`), `Owns:` guarantees that the tasks running together do not touch the same files and parallelism can go above 3: the suggestion is the smaller of `widest_layer` (the widest layer of the plan, which `summary.sh` computes) and 16, at least 1, and the options are `<suggestion> (Recommended)` and, without repeating it, `1`, `2` and `3`. The owner can lower or raise the number in the answer; 16 is the suggested ceiling, the same as Claude Code's Workflow. In a narrow plan, never more than 3.
   - **Isolation (`Workspace`):** `inherit (Recommended)` (safe default by `Repos:`, without worktrees) or `share` (one isolated worktree per worker sharing the local repository; allows parallelizing tasks in the same repo and integrates commits in the conductor). Include this question only when `share` is eligible from step 3; otherwise, assume `inherit`.
   - **Decisions (`type: decision`):** `prepare (Recommended)` (lays out options for the owner to decide at the end) or `decide` (picks the recommendation and records with `[autopilot]`).
   - **Reviewer (`review_mode`, in `workflow`):** `per phase (Recommended)` (default on `full` plans, mapped to `"phase"` — persistent multi-turn reviewer per phase), `per task` (mapped to `"task"` — reviews each completed worker with up to 1 fix round before integrating in `share`), or `off` (default on `lean` plans — no automatic reviewer).
   - **Now:** if there are free `owner` tasks now, which ones to settle before letting go (multi-select, with last option "None now — leave them for the end").
   End the turn and wait for the owner's answer.
5. Settle or postpone the tasks chosen under "Now". If the owner chose `share` with a dirty working tree (non-empty `git status --short`), ask them to commit or clean before continuing (without `git add -A` or discarding work) or confirm switching to `inherit`.
6. Read `<plugin>/skills/run/JOURNAL.md` and create/update the journal at `<folder>/notes/run-<YYYY-MM-DD>.md` with `## Preflight` recording `Parallelism`, `Workspace: inherit|share`, `Decisions`, `Review: off|phase|task`, and the `[conductor](conversation://<conversation-id>)` link from the current session's `Conversation ID:`. If the `pr_annotate_conversation` MCP tool is available, call it with `plan`, `pinned: true`, and the current session's `conversationId` (without `taskId`) to label, group, and pin the conductor conversation.

## 2. Cycle

If the owner chose **`workflow`** in the preflight (or in large plans with 6 or more reachable tasks after preflight):

1. Call `run_workflow` once with:
   - `ScriptPath`: `"<plugin>/skills/run/workflow.py"`
   - `Description`: `"Drive <folder> in <inherit|share> mode"`
   - `Args`: JSON object with `plan_folder` (`"<folder>"`), `plugin_root` (`"<plugin>"`), `parallel_limit` (integer from preflight), `workspace_mode` (`"inherit"` or `"share"`), `decision_mode` (`"prepare"` or `"decide"`), `review_mode` (`"off"`, `"phase"`, or `"task"`, defaulting to `"phase"` on `full` plans and `"off"` on `lean`), and optionally `smoke_command` (e.g., `["npm", "test"]` when there is a fast smoke suite to validate concurrent integrations in `share`).
2. End the turn and wait for the `run_workflow` notification. The script runs the deterministic loop outside the LLM context (`summary.sh` → `task.sh claim` + initial entry in `## Log` for `Stop` hook compatibility → `parallel` with `type_name="self"` and `finish` schema, isolating exceptions with `try/except`, mining errors via `await trajectory(...)` when escalating once to `{{AGENT_TIER_SENIOR}}` or investigating smoke regressions → persistent per-phase `reviewer = agent(...)` with bounded `Worker → Reviewer → Fix` before `cherry-pick` in `share` under `"task"` mode or at each phase end under `"phase"` mode → `map.sh` → entries in `notes/run-*.md`). In `decision_mode: "prepare"`, `decision` tasks (as well as `human` and blocked ones) remain on the owner boundary without being launched; in `"decide"`, they are launched normally.
3. On receiving the JSON summary from `run_workflow`: check any `conflicts` (which can be resolved manually with the owner or via `conflitos-de-merge` if trivial), `regressions`, `reviews`, `pauses`, `outside_owns`, `blocked_dirty_tree` and `waiting_on_owner`, and go to `3. Closing`. `workflow.py` applies by itself the **Pause** described in step 4 of the `conversation` mode: it reads `contract_break` as soon as the worker ends (the others still run), writes `.pause` straight to disk, relaunches each paused task at the start of the wave in which the fix shows `done`, and puts a pause still open at the stop in `waiting_on_owner`.

If the owner chose **`conversation`** (or when resuming a step-by-step manual run), repeat until the stop condition:

1. **Choose.** Run `sh <plugin>/scripts/summary.sh <folder>` and take up to filling the slots (parallel limit minus active workers):
   - In `inherit` mode: take the first IDs from `parallel` (avoids `Repos:` shared among themselves and with `in-progress` tasks).
   - In `share` mode: take the first tasks from `tasks[]` whose `group` is `available` (already sorted by highest `unblocks`), **even if they share `Repos:`**.
   - In both modes, when `Decisions` is `prepare` or `decide`, include `owner` tasks of `type` `decision`.
   - Update `update_focus` with the macro wave state (e.g., active wave and running workers) and `update_steps` reflecting the active wave tasks (marking multiple concurrent tasks as `in_progress` in parallel while running, and immediate queued ones as `pending`).
2. **Claim and launch**, one by one:
   - `sh <folder>/task.sh claim <ID>` in the main workspace (if it refuses, note it in the journal and move to the next). In `share` mode, commit that `claim` locally on the active branch before creating the worktree so the worker already sees `Status: in-progress` and the main branch stays clean for integration (`git add <task-file>` and `git commit -m "<plan>: claim <ID>"`, in separate calls; if refused by the permission system, stop with `Waiting on owner:`).
   - Launch subagent via `invoke_subagent`:
     - `TypeName`: `"research"` for `type: research` tasks that need the web; `"self"` for all others (`code`, `prototype`, `decision`, `review`).
     - `Model`: by the task's `tier` — `junior` → `{{AGENT_TIER_JUNIOR}}`, `mid` → `{{AGENT_TIER_MID}}`, `senior` (or missing) → `{{AGENT_TIER_SENIOR}}`.
     - `Role`: `<ID> Worker`
     - `Workspace`: `"inherit"` or `"share"` (per `## Preflight`).
     - `Prompt`: the content of `<plugin>/skills/run/WORKER.md` below the `---` line, with `{{PLAN}}`, `{{FOLDER}}`, `{{PLUGIN}}`, `{{ID}}`, `{{DECISION_MODE}}`, `{{WORKSPACE_MODE}}` and `{{RESUME}}` filled in.
   - Record the launch in the journal (keeping the `conversationId` returned by `invoke_subagent` to write `[worker <ID>](conversation://<conversation-id>)` in the journal entries and tables).
3. **Wait.** End the turn without calling more tools: Antigravity wakes the conductor automatically when each subagent responds. Never poll in a loop.
4. **Collect** each report:
   - **In `share` mode, integrate deliverables before checking `Status: done`:**
     - If `RESULT: COMPLETED` comes with empty `COMMITS:` (`—`), do not accept it as done (the work stayed off the main branch): record a surprise in the journal and relaunch once or stop with `Waiting on owner:`.
     - With hashes in `COMMITS:` (in `COMPLETED`, or valid partial commits from `INTERRUPTED`/`BLOCKED`/`WAITING-ON-OWNER`), integrate locally on the active branch without push: run `git cherry-pick <hash>` for each commit in chronological order (or `git merge --no-ff <branch>` when the worker reports a dedicated worktree branch).
     - After a clean `cherry-pick`, the commits have new hashes on the active branch (`git log --format=%h%x20%s -n <how many>` shows them): replace with them the worktree hashes the task's `## Log` cites, commit the task file and use the new ones in the journal. `workflow.py` does this by itself after each integration. Integrating and checking finished work belongs to the conductor, never a request to the owner.
     - **If there is a conflict on `cherry-pick` or `merge`:** inspect `git status --short` and the source commits (`git show <hash>`). Resolve **only** trivial/mechanical conflicts within scope (such as independent additions at the end of `spec/decisions.md` or adjacent imports without logical overlap), preserving both intentions per `conflitos-de-merge` (`{{AGENT_PROJECT_SKILLS_DIR}}/conflitos-de-merge/SKILL.md` when it exists in the project), validate affected tests and finish with `git add <file>` and `git cherry-pick --continue` (or `git commit`). If there is any ambiguity of intent or test failure after reconciliation, abort with `git cherry-pick --abort` (or `git merge --abort`), record the pending branch/hashes and conflicted files in the journal, update the task's `## Log` with `Next step: Waiting on owner: resolve conflict and integrate <branch-or-hashes>` and stop that task without relaunching or unblocking dependents.
     - If there was a concurrent integration (another worker already integrated commits on the branch while this task was running), run the task's or project's smoke tests after integrating; if they fail, record the regression and the hashes in the journal, write `Next step: Waiting on owner: investigate regression after integrating <hashes>` in the task's `## Log` and do not launch dependents.
   - Check the task header in the main workspace with `read_file`: `RESULT: COMPLETED` requires `Status: done`.
   - Check `CANCELLED:` (if other than `—`): `Status: cancelled` + `Replaced by:`.
   - Run `sh <folder>/map.sh`.
   - Record the entry in the journal (`### <HH:MM> <ID> - <RESULT>`) including `[worker <ID>](conversation://<conversation-id>)` (using the `conversationId` returned by `invoke_subagent`, also in journal tables when present).
   - Update `update_steps` with the task outcome (`done` when closed, `failed` if blocked/permanently stopped) and `update_focus` when finishing the wave or starting the next one.
   - **Pause** (`CONTRACT-BREAK:` and `OUTSIDE-OWNS:` other than `—`), as soon as the report arrives, before waiting for the other workers:
     - `CONTRACT-BREAK: <fix> — affects: <IDs>`: the affected are the IDs of the report united with the tasks whose `Blocked by:` lists the mother of the fix as a whole item (`grep -l "^Blocked by:.*<mother>" <folder>/phase-*/*.md`; the mother of `F1-03.1` is `F1-03`), without the fix and the mother. Each affected `in-progress` task gets the fix in its `Blocked by:` and goes into the line `<fix> <IDs by comma> -` of `<folder>/.pause` (one line per pause; the hook warns the workers of the run, and each stops only if its own task is on the list). `ready` and `draft` get the fix in their `Blocked by:`. Each `done` one gets the subtask `<ID>.n`, `Type: review`, "reverify <ID> against the fix <fix>", with `Blocked by: <fix>, <ID>`, the `Owns:` of the task copied as it is when it has one (a `done` task holds no file, so the reverify collides with nothing and may fix what it finds; the `<ID>` in `Blocked by:` is the path `map.sh` asks for the overlap; another task that still overlaps with no path goes into the `Blocked by:` of the subtask when it is `done`, and otherwise the globs that overlap it leave the `Owns:` of the subtask) and `Role: verify` when the plan uses `Role:`. In `share`, commit the plan files that changed, naming each one.
     - `OUTSIDE-OWNS: <path> — <what changes>`: each request becomes the subtask `<owner>.n` of the task whose `Owns:` covers the path (or of the `Role: assembly` task), with `Owns:` on the path asked and the `Role:` of the owner task when the plan uses `Role:`; with no owner task, it goes to the owner. The subtask is `Blocked by:` the owner task only when that task is `in-progress` and does not wait on the one that asked; when it has not started or waits on the one that asked (an assembly), the subtask goes into the `Blocked by:` of the owner task instead. Never leave a cycle: `map.sh` refuses it. A worker that did not complete gets the subtask in its `Blocked by:` and stays paused until it closes.
     - The reporter of the `CONTRACT-BREAK:` that did not return `COMPLETED` is paused by the fix too, even when it is the mother: the fix goes into the `Blocked by:` of its task (if the worker did not put it there), without a line in `.pause`, because the worker already stopped. It is not relaunched as a failure and comes back at the end of the pause.
     - A paused task that returns anything but `COMPLETED` is not escalated: its journal entry has "Waiting on owner: —" and `paused until <fix> closes`. One that returns `COMPLETED` is not relaunched and gets, for each contract fix that paused it, the reverify subtask of a `done` task, with `completed while paused by <fix>: reverify <subtask>`.
     - When the fix shows `done` (in `share`, integrated), remove its line from `.pause` (the file goes away when empty) and relaunch each paused task in resume mode, on the `Model` it already had (a relaunch after a pause does not spend the escalation to `{{AGENT_TIER_SENIOR}}`), with `{{RESUME}}` plus "The contract changed in commit <hash> (fix <ID>): reread <files of the commit> before following the `Next step:`". In `share`, a worktree the paused task left is rebased first (`git -C <worktree> rebase --autostash <HEAD of the active branch>`); a conflict is aborted and goes to the owner.
   - **Resume / escalation:** if `RESULT: INTERRUPTED` outside a pause (an `INTERRUPTED` with `CONTRACT-BREAK:` waits for the fix, as above), or if `BLOCKED` without an action in `WAITING-ON-OWNER:` on a task below `senior`, relaunch once in resume mode escalating `Model` to `{{AGENT_TIER_SENIOR}}`. In `share`, integrate clean partial commits or copy `NEXT-STEP` into `## Log` (with a commit of the task file) before relaunching, so the new worktree does not start over from scratch; with a pending conflict, do not relaunch. Second failure → `BLOCKED`.
   - Final `WAITING-ON-OWNER` and `BLOCKED` stay `in-progress` with `Next step: Waiting on owner:` in the main workspace's `## Log` and leave this run (in `share`, if the `## Log` update did not arrive via an integrated commit, write it to the task file in the main workspace to stay consistent with the `Stop` hook).

**Stop:** no fillable slots and no active subagents (only owner tasks, blocked ones or all done remain), or when the owner says to stop.

## 3. Closing

1. Run `sh <plugin>/scripts/summary.sh <folder>` and `sh <plugin>/scripts/boundary.sh <folder>`.
2. Write `## Closing` in the journal (progress before/after, **For the owner**: `[autopilot]` decisions, tasks waiting on the owner with concrete action, commits waiting for a push, any `share` worktree branches/hashes with a pending conflict, and surprises) and remove any old `## Handoff` from the journal.
3. Call `show_run_summary` with `plan` to render the inline closing summary card in chat (before/after progress, `[autopilot]` decisions, owner pending items, and local telemetry), and `show_plan_graph` if the owner asks for a dependency graph view; if the panel is open (or to highlight the updated plan for the owner), call `open_plan_relay` with `focusPlan` and `tab: "plans"` (plus `focusTaskId` when a specific task is waiting on the owner) to refresh the view, and deliver the final summary to the owner.
