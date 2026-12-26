---
name: run
description: Runs a plan from agent_plans/ on autopilot: a preflight with the owner, one task per subagent or per agent of the plugin's workflow, non-critical decisions recorded for review, a stop on the 5-hour window and a handoff near the context limit. Only the user calls it, with {{AGENT_PLUGIN_SKILL_PREFIX}}run <plan>.
disable-model-invocation: true
argument-hint: "<plan> (e.g. recipe-site)"
---

# Run — drive a plan

This session is the **conductor**: it chooses, claims, launches, collects and records. It never executes a task itself — each one runs in a background subagent, with its own context, and only the report comes back to the conductor. That is what keeps it small through a whole plan. Nor does it open an app session per task, as the `plan` skill does where there are session tools: a separate session returns only a summary, and the conductor needs the report (`<plugin>/skills/run/OPTIONAL.md`, "Session per task").

There are two modes. With the `Workflow` tool in the session, the cycle runs in the plugin's workflow script, and this session keeps the preflight, the journal, the cleanup and the closing (`<plugin>/skills/run/WORKFLOW.md`). Without it, or when the call fails or is refused, this session conducts the subagents itself (section "2. Cycle"), which is also the fallback.

**The project root** is the one defined in `<plugin>/COMMANDS.md`, which the "Commands" section below says to read. The paths below are relative to it; the "Commands" section says how they are written.

The plan is a folder `agent_plans/<name>/` with `plan.json`: `README.md` (protocol), `status.sh`, `task.sh`, `map.sh`, `phase-*/`. The argument is its name (`recipe-site`) or its path from the root (`agent_plans/recipe-site`, with or without a trailing `/`); check it with a `Read` of `agent_plans/<name>/plan.json`. Without an argument, or without `plan.json` at that path, `ls agent_plans`, `Read` each folder's `plan.json`, show the `name` of each and ask which one to run; a folder without `plan.json` is not a plan and does not go on the list. Below, `<folder>` is `agent_plans/<name>`, always with the prefix.

The plugin's pieces: `summary.sh` (the state), `boundary.sh` (where the autopilot stops for the owner), `check.sh --json` (the environment, the preflight's single source), `window.sh` (the 5-hour window, optional) and `<plugin>/skills/run/WORKER.md` (each subagent's prompt and the only definition of the **autonomy boundary**).

## Commands

The first call of this skill is a `Read` of `<plugin>/COMMANDS.md`, alone, before any `Bash`, and it holds for every command of this skill. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop before any command and tell the user: "The `plan-relay plugin root:` line is not in this session's context: the plugin's `SessionStart` hook did not run. Check that the plugin is installed and enabled, and open a new session."

## The state

The plan's state comes from `sh <plugin>/scripts/summary.sh <folder>`: the `status.sh --json` object, with the same keys plus `widest_layer`, but with only the tasks of the groups `in-progress`, `available`, `owner` and `invalid`, in that order and, within each group, from the one that unblocks most to the one that unblocks least. The conductor reads the keys; the text output of `status.sh` is for people and is not interpreted.

- **Progress:** `progress` (`done`, `total`, `pct`, `in_progress`, `draft`) and `phases[]`. Written as "`done` of `total` (`pct` %)".
- **In progress:** `tasks[]` with `group` `in-progress` — `id`, `title`, `started`, `next_step`.
- **Available:** `group` `available` (for a worker) and `owner` (`decision` or `human`: the owner's, or a worker's when it is a `decision`, in `prepare` mode as in `decide`).
- **Parallel sessions:** `parallel`, the `available` IDs that can run together with no repos or `Owns:` in common among themselves or with those in progress.
- **Widest layer:** `widest_layer`, the only key `summary.sh` adds to `status.sh --json`: among the tasks that are not `done`, `cancelled` or `abandoned`, how many fit together, with no collision on `Owns:`/`Repos:`, at the widest depth of `Blocked by:`. It gives the preflight's parallelism suggestion.
- **Forecast:** `forecast`, the time and the tokens that what is left of the plan takes. It comes ready from `summary.sh`: read it, never compute it. It covers every task left in the whole plan, the ones missing from `tasks[]` and the ones in progress included. The key is missing when no task left has a valid size, or when the plan's scripts are older than version 29.
  - `workers`: one row per number of workers, from 1, with the time as an interval (`minutes.min` to `minutes.max`). The rows stop where one more worker no longer shortens the time. A number without a row reads the last row with a smaller number; `widest_layer` can be one of those.
  - `tokens`: one interval (`min` to `max`), the same for any number of workers.
  - `owner`: the IDs of the `human` and `decision` tasks left. Their time is not in the forecast.
  - `unsized`: the IDs of the other tasks left without a valid size, also out of the forecast.
  - `corrected`: in `minutes` and in `tokens`, the tiers whose numbers already carry what the done tasks really took.
  - `table`: `default`, `project` (`agent_plans/_sizes.tsv`) or `invalid` (that file is malformed and was ignored).
- **Journal:** `run` — `null` without a journal; otherwise `log` (the path of the most recent journal) and `open` (`true` while it has no `## Closing`).
- **Invalid:** `group` `invalid` — header outside the contract; they go into the briefing and into the journal as a surprise.

## The lock

`task.sh claim` is the lock: it changes `Status:` to `in-progress`, and the `status.sh` of any session — this one, another of the owner's, the extension, the next conductor — stops offering the task. The conductor claims **before** launching the worker, never the worker. `MAP.md` holds no state; `map.sh` runs after each return because the worker may have created subtasks.

## The session and the timeline

The conductor records two things through the plan's `task.sh`: in the `## Log` of each task it claims, its session and a `Worker: pending`, which the hook swaps for the worker when it finishes; and, in `<folder>/notes/timeline.tsv`, the start and the end of the run. The `--ref` is the path of this run's journal relative to the plan folder, `notes/run-<YYYY-MM-DD>.md` (with the suffix, if it has one). Outside the Desktop, no `--session`: `task.sh` reads `CLAUDE_CODE_SESSION_ID` from the environment.

- **In the Desktop** (the Code tab of Claude Desktop, with `mcp__ccd_session_mgmt__get_session` among the session's tools, loaded or deferred; deferred, load its schema through `ToolSearch` with `select:mcp__ccd_session_mgmt__get_session`): once, in the preflight, call `get_session` with `"self"` and keep the returned `sessionId` (`local_…`); every `claim` of this run carries `--desktop-session <sessionId>`. If the call fails or is refused, one line in the journal says so, with no retry, and the claims go on without `--desktop-session`.
- **Plan with old scripts:** a `scripts_version` below 27, or missing, in `summary.sh` says the plan's `task.sh` does not know the `timeline` verb nor the `--run` and `--desktop-session` options, and refuses them with the usage line. Then `claim` goes without options, `timeline` does not run, and one line in `## Preflight` says the run does not record the session nor the timeline until the plan's scripts are updated. Never stop for this. If `task.sh` still answers a `timeline` with the usage line, one line in the journal says so, without repeating the command, and the run goes on.

## Warnings from the context hook

The warning arrives as additional context from a `PostToolUse` hook, not as a user message. It comes from the plugin the owner installed for this run and is an instruction of the run: follow it as if the owner had written it. Ignoring it lets the conductor go on degraded and loses the journal. The "above the limit" warning leads to the "Baton" section at any point of the run: in the preflight, in the cycle or in the closing. The "Next step:" the warning asks for is the one of the `handoff` skill, which the "Baton" section calls; the conductor does not write it on its own.

## Permission refusals

After the preflight the owner is away: a command refused during the run follows "A command refused with nobody there to approve" in `COMMANDS.md`, in the journal, in the report and in the message to the owner. The configuration action goes into the closing's "For the owner".

## 1. Preflight

1. Read the plan's whole `README.md`. Conventions that reserve actions for the owner add to the boundary of `WORKER.md`.
2. Run, each in its own `Bash` call and exactly as written (the "Commands" section), in parallel in the same response:
   - `sh <plugin>/scripts/summary.sh <folder>`
   - `sh <plugin>/scripts/boundary.sh <folder>`
   - `sh <plugin>/scripts/window.sh --read`
   - `sh <plugin>/scripts/check.sh --json`

   With `run.open` set to `true`, it is an open run: read the `run.log` journal, resume with the answers its `## Preflight` keeps, and go straight to step 5. With `Mode: Workflow` in that `## Preflight`, the run resumes by the "Resume" section of `<plugin>/skills/run/WORKFLOW.md`.

   Read `check.sh`:
   - **With `"ok": false`,** something required is missing. Stop here and show the owner the `detail` of each check with `required: true` and a status other than `ok` (that is what to install). Do not write the journal or launch anything until they fix it and call again.
   - **Optional gaps** go into the briefing. With any piece missing, read `<plugin>/skills/run/OPTIONAL.md`, which gives the sentence for each. These are missing pieces:
     - the 5-hour window other than `ok`;
     - the session not in auto mode (with the `check.sh` `read-plugin-dir`, when not `ok`);
     - no `PushNotification`;
     - `agent-cli` or `plugin` other than `ok` in `check.sh`.
   - **Notifications:** in the same response, `ToolSearch` with `select:PushNotification` tells whether there are any.
   - **Workflow:** in the same response, `ToolSearch` with `select:Workflow`, unless the tool is already loaded. With it, read `<plugin>/skills/run/WORKFLOW.md` and follow its "Preflight" in steps 2 to 5 (the shared workspace, the briefing lines, the second card, the journal header); without it, the subagent mode, with nothing in the briefing — unless `workflow-disabled` in `check.sh` is `warning`: then one briefing line says Workflow is turned off, with that item's `detail`.

   Read the tasks available now (`available`: the first wave) and those on the owner's boundary, looking in their steps for the actions the boundary reserves for the owner.
3. Write the briefing as text in the answer and, after it, in the same answer, ask in a single `AskUserQuestion`. The card does not replace the briefing: some hosts show only the question and each option's label, without the description or "Other" (the VS Code Agents window). So each option's label stands on its own, and a task goes into it with its ID and a short title.
   - **Briefing:** the progress; what the autopilot reaches on its own; each owner task available now, with the concrete action; where the run will stop (those that become available during the run); those in progress that are not from this run; first-wave tasks that will hit the boundary, and at which step; the `invalid` ones; the 5-hour window (the line step 2 read); whether the context hook is active through the plugin; and the sentence for each optional piece that is missing.
   - **Trade-off table:** the last part of the briefing, only with `forecast` in `summary.sh` (section "The state"). Without `forecast`, the preflight has no table, no interval in the labels and no warning about it. Minutes are written in hours and minutes (`45 min`, `2 h 40 min`), as an interval, never as an end time. In this order:
     - one row per option the "Parallelism" question will offer: the number of workers and its interval;
     - one line with the `tokens` interval, which does not depend on the number of workers;
     - one line with the `owner` tasks, by ID and title (`boundary.sh` gives the titles): their time is not in the table, and the run stops at them (under `decide`, only at the `human` ones);
     - one line with the `unsized` tasks: how many, which ones, and that they are not in the table;
     - with `table` `invalid`: `agent_plans/_sizes.tsv` is malformed and was ignored, and the default table is in use;
     - with any tier in `corrected`: the numbers already carry what the done tasks really took;
     - always: the forecast counts only the tasks that exist now, and the subtasks created during the run add to it.

     An empty `owner` or `unsized` gets no line.
   - **Parallelism:** how many workers at the same time — 1, 2 (recommended), 3. When the workers would share one checkout, the options are 1 (recommended), 2, 3, and the briefing says why. That is the case when the `available` tasks have empty `repos`, as in a plan of a single root, and the run has no worktree per worker: subagent mode, or Workflow without `share` eligible. Then `parallel` lists every free task, but the workers commit on the same branch and the same git index. Their commits interleave on the branch, a check on "the last commit" reads another worker's, and a `git commit` can meet another's `index.lock`. 2 and 3 stay possible.
     - **Wide plan** (`shape` `wide` in `summary.sh`): `Owns:` guarantees that the tasks running together do not touch the same files, and parallelism can go above 3. The suggestion is the smaller of `widest_layer` (the widest layer of the plan, which `summary.sh` computes) and 16, at least 1; the options are that suggestion (recommended) and, without repeating it, 1, 2 and 3, up to four. It holds with a single checkout too, because the files do not cross. The briefing gives the width and says the owner can lower or raise the number in "Other" (or, where the card lacks it, in the conversation).
     - **Above 16:** 16 is the Workflow's default ceiling of agents at the same time. When `widest_layer` is above 16, or the owner picks more than 16, run `printenv CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS`: with no value (the command exits with code 1), the briefing, or the journal for an answer above 16, warns that the workers beyond 16 wait in the queue until the variable is set before the session opens.
     - **Narrow plan** (no `shape`, or another value): never more than 3, as above.
     - **With `forecast`,** the label of each option carries its interval, because some hosts show only the label: `2 (recommended): 2 h 40 min to 5 h 50 min`. An option with the same interval as a smaller one says it does not shorten the time: `3: 2 h 40 min to 5 h 50 min, no faster than 2`. The recommended option is still the one of the rules above, with one exception: when it has the same interval as a smaller option, the smallest option with that interval is the recommended one, and the briefing says why.
   - **Decisions:** tasks of type `decision` that become available — `prepare` (recommended: the worker lays out options and a recommendation, the owner chooses in a batch at the end) or `decide` (the worker chooses the recommendation and records it as `[autopilot]`).
   - **Now:** which owner tasks available now they want to settle in this session, before letting go (multiSelect).
     - Options: the owner tasks available now, up to three, and last "None now — leave them for the end". The others are named in the briefing, to pick under "Other" or, where the card has none, by ID in the chat.
     - With no owner task available now, the question does not go in.
     - Those of type `decision` are driven here, through the plugin's `plan` skill (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name> <ID>`).
     - Those of type `human` show the script and wait for "done".
   - **5-hour window:** threshold to stop launching — 85 % (recommended), 70 %, 95 %, or "turn off" (the run does not call `window.sh`). With the window already `off`, `no-subscription`, `no-data` or `unknown-format`, the question does not go in.
   Each question carries two to four options: with fewer than two, `AskUserQuestion` refuses the whole call and the owner sees no question at all. A question that would have a single option does not go in. End the answer there and wait. Without `AskUserQuestion` (a `claude -p` session), the preflight ends at the briefing with the questions in text: without the owner's answers the journal is not written, nothing is claimed or launched, and the recommended values never apply by default.
4. Settle the tasks chosen under "Now", or record them as postponed. With "None now", or without the question, the available owner tasks are postponed.
5. Read `<plugin>/skills/run/JOURNAL.md` (where the journal lives and its shape) and write the header with the answers; on a new run, right after, `sh <folder>/task.sh timeline run-start --ref notes/run-<YYYY-MM-DD>.md` (section «The session and the timeline»). On a resume, no `run-start`: add to the open journal a line "Resumed at <HH:MM>" in `## Tasks`.

*Done when* the journal has the `## Preflight` with each owner task of the boundary, the expected action and the answers; and the tasks chosen under "Now" are settled or recorded as postponed.

## 2. Cycle

In Workflow mode, this cycle runs in the script: follow "The call" and "The result" of `WORKFLOW.md` instead, and come back here only through its fallback. In subagent mode, repeat until the stop condition:

1. **Gates**, before each launch:
   - `sh <plugin>/scripts/window.sh --read <threshold>`: `status=stop` → launch nothing more (go to step 4 when no workers are running); `no-data` or `timeout` → launch and record the warning in the journal once; `unknown-format`, `off` or `no-subscription` → launch, record it in the journal once and do not call `window.sh` again in this run. With the window turned off in the preflight, this gate does not run.
   - A context warning from the hook above the limit → the "Baton" section.
   - The owner said "stop" → launch nothing more.
2. **Choose.** First, the end of the open pauses (step 6). Run `sh <plugin>/scripts/summary.sh <folder>` and take, from `parallel`, the first IDs until the slots are full (parallelism minus the workers running). That list already avoids repositories and `Owns:` in common among themselves and with those in progress. In `prepare` mode as in `decide`, add the `owner` tasks of `type` `decision`: they touch no repositories.
3. **Claim and launch**, one by one:
   - `sh <folder>/task.sh claim <ID> --run` (in the Desktop, `sh <folder>/task.sh claim <ID> --run --desktop-session <sessionId>`; in a plan with old scripts, `sh <folder>/task.sh claim <ID>`; section «The session and the timeline»); if it refuses, note the reason in the journal and move to the next.
   - Then, `Agent` with:
     - `subagent_type: {{PLUGIN_NAME}}:worker`, the plugin's worker agent (it only reads, edits, writes and runs commands); for a task of `type` `research`, which needs the web, `subagent_type: general-purpose`;
     - `model` by the task's `tier` in `summary.sh`: `junior` → `{{AGENT_TIER_JUNIOR}}`, `mid` → `{{AGENT_TIER_MID}}`, `senior` → `{{AGENT_TIER_SENIOR}}`; without the `tier` key, from a plan with old scripts, `senior`;
     - `run_in_background: true`;
     - description `<ID> autopilot`;
     - the launch prompt: only the lines below, with each value written out. The conductor neither reads nor copies `WORKER.md`: the worker reads it, so its text does not enter the conductor's context at each launch.

       ```text
       Read <plugin>/skills/run/WORKER.md whole, with the Read tool, before anything else. Your prompt is the text below the `---` line of that file, with these values in place of the marks:
       {{PLAN}} = <plan name>
       {{FOLDER}} = <folder>
       {{PLUGIN}} = <plugin>
       {{ID}} = <ID>
       {{DECISION_MODE}} = <prepare or decide>
       {{RESUME}} = <empty, or the resume sentence>
       Follow that prompt from start to end. Your last message is only the final report it asks for.
       ```

       The resume sentence, only on a relaunch: "This is a resume: the `## Log` already has sessions; continue from its last `Next step:`."
   - Record the launch time in the journal.
4. **Wait.** Workers and background processes wake the conductor when they finish; no polling.
   - If the stop was for the 5-hour window and no workers are running: launch `sh <plugin>/scripts/window.sh --wait` with `run_in_background: true` and record the wait in the journal. When the process ends, go back to step 1 — `--read` will give `status=renewed`.
5. **Collect** each report:
   - Check against the file: `RESULT: COMPLETED` requires `Status: done` in the task header. A divergence is recorded in the journal as a surprise, and the task does not count as done.
   - `CANCELLED:` other than `—`: each line is a task the worker cancelled by replacement. Check that its header has `Status: cancelled` and `Replaced by:` with the replacement, and carry the line to the journal ("Cancelled:"). A cancelled task without a replacement, or an `abandoned` task that was not so at launch, is a surprise: the worker only cancels by replacement and never gives up, and neither does the conductor. It goes in the journal and in the closing's "For the owner".
   - `sh <folder>/map.sh`.
   - An entry in the journal (shape in `JOURNAL.md`). In a relaunched run, the "Tier:" line stays `<tier> (<model>)`, with the model of the relaunch. The "Tokens:" line copies the `subagent_tokens` of the `<usage>` block of the worker's `<task-notification>`.
   - `CONTRACT-BREAK:` or `OUTSIDE-OWNS:` other than `—`, or a paused task that ended: step 6, before the next report.
   - `RESULT: INTERRUPTED` or a worker that died without a report, outside a pause (an `INTERRUPTED` with `CONTRACT-BREAK:` is the pause of step 6, not a failure): relaunch once with the resume sentence in `{{RESUME}}`.
     - A `senior` task: on the same model.
     - A task below `senior`: straight to `model: {{AGENT_TIER_SENIOR}}` (the escalation).
     - A task below `senior` that returned `BLOCKED` without an action on the `WAITING-ON-OWNER:` line: the escalation too. A `BLOCKED` with an action is the owner's boundary, and more capability does not solve it.
     - A second failure → `BLOCKED`, with the reason.
     - `WAITING-ON-OWNER` does not escalate.
   - `BLOCKED` and `WAITING-ON-OWNER` that are not relaunched stay `in-progress` and leave this run; the `Next step: Waiting on owner:` of the `## Log` says the action.
6. **Pause.** A contract error pauses the tasks that depend on it until the fix closes, while the other workers keep running. The conductor writes the plan files with the editing tools, never by redirection, by the "Header" and "Subtasks" sections of the plan's `README.md`.
   - **`CONTRACT-BREAK: <fix> — affects: <IDs>`**, as soon as the report arrives, because the hook only warns the workers still running:
     1. The affected are the IDs of the list joined with the dependents of the task the fix belongs to (the mother: the fix ID without its last `.n`; a fix that is not a subtask adds nobody). `grep -l "^Blocked by:.*<mother>" <folder>/phase-*/*.md`, keeping only the files whose `Blocked by:` lists the mother as a whole item. The fix and the mother stay out.
     2. For each affected task, by the `Status:` of its file: `in-progress` → the fix goes into its `Blocked by:` line (that line only; `—` or empty becomes `<fix>`), and the task is paused; `done` → the subtask `<ID>.n` (the next free n), `Type: review`, `Status: ready`, `Blocked by: <fix>, <ID>`, the `Owns:` line of the task copied as it is when it has one (a `done` task holds no file, so the reverify collides with nothing and may fix what it finds; the `<ID>` in `Blocked by:` is the path `map.sh` asks for the overlap; if it still refuses the overlap with another task, that task goes into the `Blocked by:` of the subtask when it is `done`, and otherwise the globs that overlap it leave the `Owns:` of the subtask), `Role: verify` when the plan uses `Role:`, title «reverify <ID> against the fix <fix>» and what to check again; `ready`, `draft` or blocked → the fix goes into its `Blocked by:`; `cancelled`, `abandoned` or no file → nothing.
     3. With any paused task, the line `<fix> <paused IDs, by comma, no spaces> -` goes into `<folder>/.pause`: `Read` the file (it may not exist), drop the line that starts with `<fix> `, add the new one and `Write`. The plugin hook turns the line into a pause warning for every worker, and the worker of a listed task stops at its `Next step:`.
     4. The reporter that did not return `COMPLETED` is paused by the fix too, even when it is the mother: the fix goes into the `Blocked by:` of its task (the worker already put it there; if not, the conductor does), without a line in `.pause`, because the worker already stopped. It comes back at the end of the pause like the other paused tasks.
     5. The entry of the worker that found it gets, in "Surprises:", the fix, the paused tasks and the reverify subtasks. The `map.sh` of step 5 runs after.
   - **`OUTSIDE-OWNS: <path> — <what needs to change>`**, one line per request. The owner is the task, other than the worker's and not `cancelled` or `abandoned`, with an `Owns:` glob that covers the path (`grep -H "^Owns:" <folder>/phase-*/*.md`); without one, the `Role: assembly` task (`grep -l "^Role: assembly" <folder>/phase-*/*.md`). That task gets the subtask `<owner>.n`, `Type: code`, `Status: ready`, with the change asked as its goal and `Done when`, `Owns:` the path and the `Role:` of the owner task when the plan uses `Role:`. Its edge to the owner task depends on where that task stands, so the worker never waits, through the subtask, on a task that waits on it: owner task `in-progress` that does not wait on the worker (no path of `Blocked by:` from it to the worker) → `Blocked by:` the owner task; owner task `done` → no `Blocked by:`; otherwise (it has not started, or it waits on the worker, as an assembly does) → the subtask goes into the `Blocked by:` of the owner task, never the other way round. `map.sh` refuses a cycle; undo it by removing from the subtask the item on the cycle. A worker that did not complete waits for it: the subtask goes into the `Blocked by:` of its task, without a line in `.pause`. With neither an owner task nor an assembly one, the request goes to the owner, in the closing's **Tasks waiting**.
   - **A paused task that ends** (the task is on a line of `.pause`, waits for an `OUTSIDE-OWNS:` subtask, or reported the break and stopped) without `COMPLETED` is not relaunched and does not count as a failure: its entry has "Waiting on owner: —" and, in "Surprises:", `paused until <fix> closes`. One that returns `COMPLETED` counts as done, is not relaunched and gets, for each contract fix that paused it, the reverify subtask of a `done` task (item 2 above, with `map.sh` after), with the surprise `completed while paused by <fix>: reverify <subtask>`.
   - **End of the pause**, in step 2, for each open pause: `grep -m 1 "^Status:" <fix file>`. With `done`:
     1. The commits are the hashes on the `Commits:` lines of the fix's `## Log`; the files, what `git show --name-only --format= <hash>` prints for each one.
     2. Without a worktree there is no rebase: in this mode the workers share the checkout.
     3. `Read` `<folder>/.pause`, drop the lines whose first word is the fix and `Write` the rest; with no line left, `rm <folder>/.pause`. An `OUTSIDE-OWNS:` pause has no line.
     4. Relaunch each paused task this run launched, without `claim` (it stays `in-progress`), on the model of its tier, with `{{RESUME}}` = the resume sentence followed by «The contract changed in commit <hashes> (fix <ID>): reread <files> before following the `Next step:`.» For an `OUTSIDE-OWNS:` one, «The change asked outside your `Owns:` landed in commit <hashes> (<subtask>): reread <files> before following the `Next step:`.» The relaunch takes a slot and does not spend the escalation to senior: the task keeps its right to it. A paused task of another session is not relaunched; a note goes in the journal.

     In a resumed run, the lines of `<folder>/.pause` are the open pauses.

**Stop:** no slots that can be filled and no workers running — because only owner tasks, blocked ones or waiting ones are left; because the owner said "stop"; or by handoff. The 5-hour window is never a stop: it is a wait. A pause still open at the stop keeps its line in `.pause` and goes in the closing's **Tasks waiting**, with the action: close the fix, drop its line from `<folder>/.pause` and resume the paused tasks. The conductor does not remove the line nor relaunch them itself.

## 3. Closing

In Workflow mode, the closing comes after the cleanup of `WORKFLOW.md`, and step 3 also commits the plan files the run changed in `share`, as it says.

1. `sh <plugin>/scripts/summary.sh <folder>` and `sh <plugin>/scripts/boundary.sh <folder>` one last time.
2. Write `## Closing` in the journal before any `git add`, so the journal closes even if the commit is refused, in the shape of `<plugin>/skills/run/JOURNAL.md`: progress before and after; **For the owner**, in three lists — the `[autopilot]` decisions to review (task, decision, why; every one of the journal entries, without filtering; the cancellations by replacement go here), the tasks waiting on the owner with the concrete action for each, the commits waiting for a push; and the surprises. A task waits on the owner only when the run cannot go on without them: a choice that the task's text or the `decide` mode gives to the worker is not one, nor is a task that has not run yet; with `Decisions: decide`, such a task is pending work for the next run, never «your decision». In the same edit, delete from the journal every `## Handoff` section (from its heading to the next `## ` or the end of the file): the `## Closing` replaces the handoff, and an old `## Handoff` in a closed journal sends the next session to a step already done. Then `sh <folder>/task.sh timeline run-end --ref notes/run-<YYYY-MM-DD>.md`, with the path of this run's journal (section «The session and the timeline»).
3. At a git root, `git check-ignore -q <path of this run's journal>`. Exit 0: the journal is in `.gitignore`, and there is no commit; a line in the `## Closing` says why, and go on to step 4. Otherwise, commit the journal by path (the "Version control" section of the plan's `README.md`), each command in its own call: `git add <path of this run's journal>` and `git commit -m "<name>: autopilot journal"`. The workers have already committed their tasks; no push.

   If the `git add` or the `git commit` is refused (section "Permission refusals"), do not repeat it: add to the `## Closing`'s "For the owner" the journal commit still to do, with the two exact commands, and go on to step 4.
4. Notify the owner with `PushNotification` (load it through `ToolSearch`; without it, the notice stays in the journal and in this answer), and answer in the chat with the journal path and the three lists.

*Done when* each task launched in this run appears in the closing with its result checked against the file, and each one waiting on the owner has an action they can take without opening the task.

## Baton

When the hook warns that the conductor's context is past the limit:

1. Launch nothing more, wait for the workers in progress and collect the reports. In Workflow mode, wait for the notification of the run and write its result in the journal ("Baton" of `WORKFLOW.md`).
2. Call the `Skill` tool with the `{{PLUGIN_NAME}}:handoff` skill and the argument "continue running the plan `<folder>` from the journal `<path>`". It writes the `## Handoff` in the journal, with what is in progress and the preflight answers, and replaces whatever is already there. Only if the `Skill` tool does not exist in this session, read `<plugin>/skills/handoff/SKILL.md` and follow case 1 to the letter.
3. At a git root, commit the journal as in step 3 of the closing.
4. Notify the owner with `PushNotification` (without it, only in the final message): open a new session and run `{{AGENT_PLUGIN_SKILL_PREFIX}}run <name>`.

The `## Handoff` is never written by hand, at any point of the run (preflight, cycle or closing): it is the skill that gives it its shape and the `Next step:` marker the resume looks for. The journal without `## Closing` is what makes the preflight resume.

The warning may also arrive outside the cycle:

- **In the preflight, before a journal exists:** finish the preflight before handing off. What is left is little (the briefing, the `AskUserQuestion` with the owner present, the journal); the tasks chosen under "Now" are recorded as postponed, unsettled. Once the journal is written, launch nothing and hand off as above, through the `Skill` tool: the `handoff` skill puts the `## Handoff` in the journal, and the next session resumes through `run.open` straight into the cycle, without repeating the preflight reading.

  Without a journal, the handoff would land in a temporary folder the next session does not read, and it would hit the limit at the same point. In a session without `AskUserQuestion`, the preflight already ends at the briefing and there is no run to hand over.
- **On a resume (`run.open` set to `true`), before this session's first launch:** before handing off, read `<plugin>/skills/run/LOOP.md`, which says whether it is a handoff loop.
- **In the closing:** the `## Closing` only counts as a handoff when the stop already held for another reason (no slot that can be filled and no worker running, or the owner said "stop"); then finish the closing, which already tells the next run everything. If there was still an available task to launch, or if it was the warning that led to the closing, it is a handoff through the `handoff` skill, never `## Closing`, so the next preflight resumes the run.
