# Workflow mode

With the `Workflow` tool in the session, the cycle of section "2. Cycle" of `<plugin>/skills/run/SKILL.md` runs in a script the plugin ships, `{{PLUGIN_NAME}}:autopilot`: each wave, an agent reads the state, another claims the tasks, one worker per task runs in parallel, and the script checks each report, relaunches and escalates as section 2 does, with a reviewer and a smoke test the subagent conductor does not have. The loop runs outside this session's context. This session does what the script cannot: the preflight with the owner, the journal, the cleanup of the worktrees, the commits and the message to the owner.

The owner typed `{{AGENT_PLUGIN_SKILL_PREFIX}}run`, and this skill says to call `Workflow`: that is the owner asking for the workflow.

## Detection and fallback

- **Detection.** Look for `Workflow` among the session's tools, loaded or deferred; deferred, load its schema with `ToolSearch` (`select:Workflow`, step 2 of the preflight). Absent: the subagent conductor of section "2. Cycle", without asking, and the second card below does not go in.
- **Turned off.** The item `workflow-disabled` of `check.sh --json` (read in step 2 of the preflight) with status `warning` means Workflow was turned off by the variable or by the settings: the same as absent, even if the tool shows up. The briefing says it in one line, with the item's `detail`, and the second card does not go in.
- **Fallback.** A `Workflow` call that fails or is refused, or a result with `stop` `bad-args`: say so in one line (in the answer and in `## Tasks`), do not try again and go on with section "2. Cycle" of `SKILL.md` in this session, in the same step, with the preflight answers already given.

## Preflight

1. **Shared workspace.** At a git root, each in its own call: `git rev-parse --show-toplevel` (the absolute root), `git branch --show-current` and `git status --porcelain`. `share` is eligible only on the branch `plan/<name>` with no change outside the top folder of the plan (`agent_plans/`). The script checks it again before the first wave and falls back to `inherit`, saying why; it never creates the branch nor stashes.
2. **Briefing**, in the text of step 3 of `SKILL.md` (with `workflow-disabled` in `warning`, only the line "Workflow: turned off (<detail>); the run uses subagent mode" and none of the lines below):
   - the mode: the script runs the loop out of this session's context, with a reviewer and, in `share`, a smoke test after each integration;
   - without auto mode, the app may ask for approval of each `Workflow` call; the call after a 5-hour wait comes with nobody there;
   - the size of the run: each wave launches a reader and a claim agent (in `share`, also a worktree agent, an integration agent and a check agent per task that left a command for the root), one worker per task and the reviewers. The runtime runs up to 16 agents at the same time by default (fewer on a machine with few CPUs), and only the variable `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` changes that ceiling; above it, the agents wait in the queue, without breaking the run. The "Dynamic workflow size" of `/config` is not a ceiling: it is advice for the workflows Claude writes, and it need not change for this script;
   - fix rounds: one per review and per smoke regression.
3. **Second card.** After the answers to the first, one more `AskUserQuestion`, with the same rules (labels that stand on their own, two to four options, a question with a single option does not go in):
   - **Mode:** Workflow (recommended) or subagents (section "2. Cycle", one background subagent per task).
   - **Workspace,** only when `share` is eligible: `inherit` (recommended: the workers in the root, parallel only between tasks with no repositories or `Owns:` in common) or `share` (one worktree per worker, cut from `plan/<name>` under `<root>-worktrees/<name>`, and its commits cherry-picked into the root in the order the workers finished; the task closes only after that). When the `available` tasks have empty `repos` and the parallelism is above 1, the options are `share` (recommended: each worker commits in its own worktree) and `inherit` (the workers share the root's checkout, with the risks the "Parallelism" question of `SKILL.md` names).
   - **Review:** `phase` (the reviewer at the end of each phase), `task` (each completed task, before its integration) or `off`; recommended is `off` in a plan with `profile` `lean` and `phase` in the others.
   - **Smoke test,** only when `share` is eligible and the plan's `README.md` names the project's checks in its conventions: "none" and up to two of those commands, each as one line, as it runs from the root.

   The answers go in the journal header (`JOURNAL.md`). With the subagent mode chosen, the rest of the card does not apply.

## The call

1. Read `<plugin>/skills/run/WORKER.md`: the text below the `---` line, whole, is the `workerTemplate`.
2. `Workflow` with `name`: `{{PLUGIN_NAME}}:autopilot` and `args`:
   - `plan`: the `name` from `plan.json`;
   - `folder`: `<folder>`;
   - `plugin`: `<plugin>`, written out;
   - `decisionMode`: `prepare` or `decide`, the answer (never a default);
   - `parallel`: the parallelism answer, a number;
   - `workerTemplate`: the text of step 1;
   - `window`: the threshold of the 5-hour window, a number; left out with the gate off or without data;
   - `git`: `false` outside a git root; left out otherwise;
   - `workspace`: `inherit` or `share`;
   - `root`: the output of `git rev-parse --show-toplevel`, required by `share`;
   - `reviewMode`: `off`, `phase` or `task`;
   - `profile`: the `profile` from `plan.json`;
   - `maxReviewRounds`: `1`;
   - `smokeCommand`: the chosen command, only in `share`; left out with "none".

   No time goes into `args`: the script has no clock, and the times of the journal come from its agents.
3. The call returns at once, with the run ID (`wf_…`). Write it in the journal header, end the answer and wait for the notification with the result: no polling and no `Agent` launch. The owner follows the run in `/workflows`.

**The session and the timeline** (the section of the same name in `SKILL.md`): `run-start` and `run-end` stay with the conductor, at the same points of the journal as in subagent mode, step 5 of the preflight and step 2 of the closing. The script's claim agent claims with `--run` when the summary's `scripts_version` is 27 or more, and without it below that; it carries no `--desktop-session`, which belongs to the conductor's session and not to the agent.

## The result

The notification brings an object: `stop`, `journal` (texts in the language of the plan), `entries`, `waitingOnOwner`, `refusedCommands`, `notes`, `reviews`, `regressions`, `rootChecks`, `conflicts`, `pauses`, `outsideOwns`, `workspace`, `worktrees` and `progress`.

1. **Journal.** Append each text of `journal` to `## Tasks`, in order and as written: the task entries in the shape of `JOURNAL.md` and the review and smoke notes (`#### <HH:MM> …`). Each line of `notes` goes to the closing's surprises; a `workspace` other than the one asked for is one of them, with the reason the notes give.
2. **Cancelled.** The script checks each `COMPLETED` against the header, but it does not see the cancelled tasks. For each entry with "Cancelled:" other than `—`, `Read` the header of the cancelled task: `Status: cancelled` and `Replaced by:` with the replacement. Otherwise it is a surprise, as in step 5 of section 2.
3. **Refusals.** Each item of `refusedCommands` follows the "Permission refusals" section of `SKILL.md`.
4. **Pause.** The script already did it; the conductor only reports it. A worker that returns `CONTRACT-BREAK: <fix> — affects: <IDs>` gets, as soon as it ends and while the others still run, an agent that adds the fix to the `Blocked by:` of the tasks in progress that depend on the contract (by the edges of the task the fix belongs to, joined with the worker's list), writes the line `<fix> <IDs> -` in `<folder>/.pause` (the plugin hook turns it into a pause warning for every worker, and the worker of a listed task stops at its `Next step:`) and creates, for each `done` one, the subtask `<ID>.n` of type `review` «reverify against the fix <fix>», blocked by the fix and by the task itself and with its `Owns:`. The worker that reported and did not complete waits for the fix too, with it in its `Blocked by:` and without a line in `.pause`: it is neither relaunched as a failure nor escalated. A paused task that ends is neither relaunched nor stopped; one that completes gets the same reverify subtask as a `done` one. When the fix leaves the summary (closed, and in `share` integrated), an agent rebases the worktrees of the paused tasks onto `plan/<name>` (`share`; a conflict goes to the senior rebase worker), removes the line from `.pause` (the file goes away when empty) and the script relaunches each one with «The contract changed in commit <hash> (fix <ID>): reread <files> before following the `Next step:`»; this relaunch does not spend the escalation to senior. Each `OUTSIDE-OWNS:` request becomes a subtask of the task whose `Owns:` covers the path, or of the `Role: assembly` task; a worker that did not complete waits for it the same way, without a line in `.pause`. `pauses` (fix, kind, reporter, paused IDs, reverify subtasks, state `open`, `resumed`, `stuck` or `none`) and `outsideOwns` (one item per request, with its subtask) go to the closing's surprises, one line each. A pause still `open` or `stuck` at the stop keeps its line in `.pause` and comes in `waitingOnOwner`: the conductor does not remove the line nor relaunch the tasks itself.
5. **Stop.** By the value of `stop`:

- `idle` — nothing left to launch: the closing. Before stopping this way, the script looks for `Blocked by:` cycles among the open tasks and, for each one, an agent cuts one edge (first that of a subtask waiting on its own parent) and the wave reads the state again; a cycle with no edge the run may cut goes to `waitingOnOwner`, and the cuts go to `notes`.
- `window` — the 5-hour window reached the threshold: `sh <plugin>/scripts/window.sh --wait` with `run_in_background: true`, the wait in the journal, and when it ends a new call (step 2 of "The call") with the same `args`, without `resumeFromRunId`: a resumed run gives back the same stop.
- `max-waves` — the wave limit: the closing, and "For the owner" says to run the plan again.
- `bad-args` — the call was wrong: the fallback above, with the problems from `notes` in the journal.
- `reader-failed` — the agent that reads the state did not answer: the closing, with the note.
- `claim-failed` — the claim agent did not answer: the closing, with the note.
- `integrate-failed` — the integration stopped, and the root may be in the middle of a cherry-pick: `git status --porcelain` once, and the closing says to the owner what the note says to check. The conductor does not abort nor resolve it.
- `smoke-regression` — the smoke test still fails after the fix rounds: the closing, and "For the owner" says to fix the regression on `plan/<name>` (the note has the output).

6. **Cleanup** (`share`). For each item of `worktrees` with `removable` `true`, each command in its own call: `git worktree remove <path>`, then `git branch -D <branch>` (after a cherry-pick the branch is never merged, so `-d` refuses). Never the others: each one goes to the closing's "For the owner" with its `state`, `path` and `branch`. In `share` the worker does not close its task: the integration closes it, after the cherry-pick, and at each cherry-pick the `## Log` of the task comes to cite the hash on `plan/<name>`. A `Done when` item the worker could not prove in the worktree does not stop the task: it returns the command in `rootChecks`, and the script runs it in the root after integrating, marks the items and closes; a command that fails gets a fix worker before the task stops (`rootChecks` in the result says what ran and in which round it passed). A cherry-pick that conflicts does not stop the task either: a senior worker rebases its branch onto `plan/<name>`, in the worktree, joining the two sides, and the integration runs again (`conflicts` in the result says the files, whether it was resolved and in which round). Integrating and checking finished work never goes to the owner. A task in `conflict` is one the rebase did not resolve, because the two sides want things that cannot both stand or because the rounds ran out: it stays `in-progress`, and "For the owner" brings the reason the worker gave, which is the decision to make, and the branch. A task in `conflict` or `unclosed` keeps the `Next step: Waiting on owner:` the worker left: after the owner's decision, the branch is integrated (`git log --reverse plan/<name>..<branch>` gives the commits to cherry-pick) and `sh <folder>/task.sh close <ID>` runs. A task in `unverified` is already integrated, but a command of the root still fails after the fix round: it stays `in-progress`, and "For the owner" brings the command that fails and the `task.sh close`, with no cherry-pick. "For the owner" says this, never `task.sh reopen`, which only undoes a give-up. A refused command goes to "For the owner" with the exact command.
7. **Closing:** section "3. Closing" of `SKILL.md`. In `share` the workers do not commit the plan files: in step 3, unless `git check-ignore -q` said the plan is ignored, `git status --porcelain <folder>` gives the files of the plan this run changed, and they go in the journal's commit, each one named in the `git add`.

## Resume

The journal without `## Closing` and with `Mode: Workflow (<run ID>)` in its `## Preflight` is a run in Workflow mode. At step 2 of the preflight, where `run.open` sends the run straight to step 5:

- **This conversation has the `Workflow` call of that run ID** (the same session, also after `claude --resume`): `Workflow` with `resumeFromRunId` set to that run ID and the same `args`. The agents already done give back their stored result, and only the rest runs.
- **Otherwise,** a new run, from step 1 of "The call": the task headers win over what the old run kept. The entries of the old run did not reach the journal; a line in `## Tasks` says so and that they are in the `## Log` of each task. The tasks it left `in-progress` show in the briefing as in progress from another session.

## Session per task

The Workflow mode does not open an app session per task either: the worker is an `agent()` of the script, which gives back the report in a fixed shape for the script to check, relaunch or escalate. A separate session returns only a summary.

## Baton

A context warning while the workflow runs: wait for the notification, write the journal and only then follow the "Baton" section of `SKILL.md`. There is no worker of this session to wait for, and the run ID stays in the journal header.
