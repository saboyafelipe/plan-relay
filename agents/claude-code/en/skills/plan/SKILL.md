---
name: plan
description: Entry point of a plan in agent_plans/: progress, what is in progress and what can run in parallel; runs or resumes a task (F1-03…); creates a task or subtask; cancels, gives up and reopens. Use when asked what is next in a plan, when a task is named, or when asked to continue, create, cancel, give up or reopen a task.
argument-hint: "<plan> [ID]"
---

# Plan

One skill for every plan of the project: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> [ID]`. The plan lives in `agent_plans/<plan>/`; the protocol is in that folder's `README.md` and is the only source. This skill picks the plan and the branch and sets the protocol going.

**The project root** is the one defined in `<plugin>/COMMANDS.md`, which the "Commands" section below says to read. The paths below are relative to it.

## Commands

The first call of this skill is a `Read` of `<plugin>/COMMANDS.md`, alone, before any `Bash`, and it holds for every command in it. In practice: each `Bash` call is a single command, copied from a step below with `<plan>` written out; a file is read with `Read`. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context; without that line, go on anyway, with one literal command per call. `<plan>` is replaced by the folder name before running, written out in each call.

## 0. Choose the plan

The argument is `<plan> [ID]`; after the ID may come the owner's answer to that task (section "Owner's answer in the argument"). `<plan>` is the name of a folder in `agent_plans/` (`recipe-site`) or its path (`agent_plans/recipe-site`, with or without a trailing `/`); a plan is a folder with `plan.json`.

- **With `<plan>`:** read `agent_plans/<plan>/plan.json` with `Read`. If it does not exist, say the plan was not found, list the ones that exist (as in the "no argument" case) and stop.
- **Only an ID** (the first argument has the form `F<n>-<nn>`, like `F1-03` or `F1-03.1`, and is not a folder of `agent_plans/`): it is the ID of a task; the plan is chosen as in the "no argument" case.
- **No argument:** `ls agent_plans` in one call and, for each folder, `Read` of `agent_plans/<folder>/plan.json`, in parallel calls; a folder without `plan.json` is not a plan.
  - A single plan: use it.
  - More than one: run `sh agent_plans/<plan>/status.sh --json` for each (parallel calls) and ask with the user question tool (`{{AGENT_ASK_TOOL}}`), header `Plan`, "Which plan do you want to open?": one option per plan (up to four; the others named in the answer, to pick under "Other"), label the `name` from `plan.json`, description `done`/`total` (`pct` %) and how many tasks are `in-progress`. Without the tool, see "No card".
  - None: say the project has no plan and that a document becomes a plan with `{{AGENT_PLUGIN_SKILL_PREFIX}}map <path of the .md>`; stop.

Below, `<plan>` is the name of the chosen folder.

A request to drive the plan on its own, on autopilot, is not for this skill: say it is `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plan>`, which only the user calls, and stop.

*Done when* there is a chosen plan with `plan.json`, or the skill stopped saying why.

## The state

The state is what the plan's scripts say, never what memory or the conversation says:
- `sh agent_plans/<plan>/status.sh --json` — the whole state in one JSON object, read by its keys (the text output, without `--json`, is for people and is not interpreted):
  - `progress` — `done`, `total`, `pct`, `in_progress`, `draft`; `phases[]` with `dir`, `title`, `done`, `total` and, only on a phase that became abandoned, `abandoned: true`.
  - `shape` — `wide` or `narrow` (absent, or any other value, is `narrow`). A wide plan gives each task the files it changes (`Owns:`) and its role (`Role:`).
  - `tasks[]` — `id`, `title`, `status`, `type`, `group`, `unblocks`, `started`, `next_step`, `waiting_on`, `file`; only when the header has the key, `replaced_by`, `given_up_by`, `given_up_with`, `owns` and `role`; only when true, `paused`: the task is `in-progress` and an ID of its `Blocked by:` is not `done`, so it waits on a fix. The `group` says what to do with the task: `in-progress`, `available` (free for a session), `owner` (free, but `decision` or `human`: it needs you), `blocked`, `draft`, `done`, `cancelled` (replaced by another), `abandoned` (the owner gave it up), `invalid`.
  - `parallel` — the IDs that can run in sessions at the same time, with no repos and no `Owns:` in common among themselves or with those in progress, paused ones included.
- `sh agent_plans/<plan>/task.sh claim <ID>`, `close <ID>`, `release <ID>`, `cancel <ID>`, `giveup <ID>` or `reopen <ID>` — the only way to change `Status:`.
- `sh agent_plans/<plan>/task.sh session <ID>` — adds this conversation's session to the `## Log` of an `in-progress` task being resumed, without changing `Status:` (section «The session in the `## Log`»).
- `sh agent_plans/<plan>/map.sh` — rewrites `MAP.md` after creating or renaming tasks.

**The options** are the tasks with `group` `available`, from the one that unblocks most (`unblocks`) to the one that unblocks least, followed by the `owner` ones, in the same order.

**No card:** where the question tool does not exist, the same question goes in text, with the same options in a numbered list, in the given order, the first marked as recommended; the choice comes by ID (or by plan name) in the chat. Nothing goes in the list that the card would not have.

With a request to cancel a task, branch 5; to give it up or abandon it, branch 6; to reopen it or undo the give-up, branch 7. Otherwise: with an ID in the argument, branch 2; with "continue", «continua» or «retoma» without an ID, branch 3; with a request to create a task or subtask, branch 4; with none of these, branch 1.

## Branch 1 — no named task: briefing and choice

1. Run `sh agent_plans/<plan>/status.sh --json`.
2. Write the briefing, short, as text in the answer, before the card. The card does not replace it: some hosts show only the question and each option's label, without the description or "Other" (the VS Code Agents window).
   - **Progress:** `done` of `total` (`pct` %), and one line per phase with `done`/`total`.
   - **In progress:** each `in-progress` task, for how long (since `started`) and its `next_step`. One without `started` or with a null `next_step` is a warning. One with `paused` stays in this list, with "paused: waiting on <ids>": the IDs of its `Blocked by:` (`grep -m 1 "^Blocked by:" <file>`) whose `status` is not `done`.
   - **In parallel:** the IDs in `parallel`, with the prompts `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> <ID>` for other sessions.
   - **Needs you:** each `owner` task, with the concrete action taken from its goal.
   - **Attention:** each `invalid` task (header outside the contract) and each ID in `waiting_on` marked `(?)`, which does not exist as a file.
3. Show the choice card with the user question tool (`{{AGENT_ASK_TOOL}}`): a single-choice question, header `Task`, "Which task do you want to start in this session?".
   - Language: each header, question and label of the card goes in the language of the conversation; the texts quoted here are English, and in a conversation in another language they go in that language, the "(Recommended)" mark too.
   - Options: the first four options, in the order above; the first with " (Recommended)" at the end of its label.
   - Label: `<ID>` and a short title, on every option, the recommended one too (`F1-01 Ingredient index (Recommended)`): the label stands on its own without the description. Description: the full title, `unblocks <n>`, the type, and "needs you" when the group is `owner`.
   - More than four options: name the rest in the briefing; they are picked under "Other" or, where the card has none, by ID in the chat.
   - No option: no card; say what is in progress and what unblocks next.
   - With the session tool (section "Session per task"): a second question in the same call, header `Session`, "Where should the chosen task run?", options "New session (Recommended)" (description: a session of its own, with a title, nested under this one in the sidebar) and "Do it here". Without the tool, the question stays out.
   - Without the question tool: see "No card".
4. With the answer: "New session", section "Session per task"; otherwise, branch 2.

*Done when* the briefing covers each `in-progress` task and each option, and a choice was made (or there was nothing to choose).

## Session per task

Where the app has session tools (the Code tab of Claude Desktop), a task chosen in the branch 1 card can run in a session of its own, which the owner opens, follows and archives in the sidebar. The tools are outside the public docs and their names may change; that is why the session per task is optional, with a fallback.

**Detection.** Before the branch 1 card, look for `mcp__ccd_session__start_session` among the session's tools, loaded or deferred; deferred, load its schema with `ToolSearch` (`select:mcp__ccd_session__start_session`). Read in the schema the fields for the brief, the title, the worktree, the model and the one that says whose initiative it is.

**Fallback.** Without the tool, the task runs in this session, as always. With it, but the call fails or is refused: say so in one line, do not try again and follow branch 2 in this session, in the same step.

**When one opens.** Only when the owner chose "New session" in the card: asking to run a task is not, by itself, asking for a new session. With the ID in the argument, the task runs here, without a question: that is how the opened session receives the brief, and opening another from there would be a loop.

1. Do not claim the task here: the new session claims it, in its branch 2, because the lock belongs to whoever works.
2. Call `start_session` with:
   - a brief (today the `prompt` field) that is only the task's command, `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> <ID>`, with no summary or context from this conversation: the task is self-contained, and the new session reads the plan's `README.md` and the task, like any session;
   - a fresh context, with no copy of this conversation (today `context: "fresh"`); when the schema asks for a background text with it (today `background`, 80 characters or more), one fixed sentence, with nothing from this conversation: "Run task <ID> of plan <plan> in this repository; the plan's README.md and the task file say everything needed.";
   - no worktree of its own (today `use_worktree` left out), so the task runs on the plan's branch in this folder; `task.sh claim` keeps two sessions off the same task;
   - the default model (the model field left out);
   - in the initiative field, the one for a request already made (today `initiation: "user_asked"`), because the owner chose "New session" on the card; never the one that draws its own accept card (today `offer`), which would ask again.
3. Title `<plan> <ID> — <task title>`, under 60 characters (the task title cut when it runs over): in `start_session`, if the schema has the field (today `title`); otherwise, with `mcp__ccd_session_mgmt__set_session_title` and the session ID it returned. The title is an extra: a failure becomes one line in the answer, with no new attempt, and the session stays open.
4. No sidebar group: the app already shows the new session nested under this one, and moves a nested session only together with its parent.
5. Tell the owner the title of the opened session and that the task is claimed and run there, and end. This session does not run the task nor wait for the other one.

**What this skill never does on its own:** archive, delete, pin or mark as completed a session, nor dismiss a suggested task. Archiving is always at the owner's request.

*Done when* the new session is open with the brief and the owner knows its title, or the task followed branch 2 here.

## The session in the `## Log`

`claim` and `session` record in the task's `## Log` the session that works on it: the tokens hook adds what the session spends to that task, and archiving finds the task's sessions. Outside the Desktop, no extra option: `task.sh` reads `CLAUDE_CODE_SESSION_ID` from the environment.

- **In the Desktop** (the Code tab of Claude Desktop, with `mcp__ccd_session_mgmt__get_session` among the session's tools, loaded or deferred; deferred, load its schema through `ToolSearch` with `select:mcp__ccd_session_mgmt__get_session`): before `claim` or `session`, call `get_session` with `"self"` and pass the returned `sessionId` (`local_…`) in `--desktop-session <sessionId>`. If the call fails or is refused, one line in the answer says so, with no retry, and the command goes on without `--desktop-session`.
- **Plan with old scripts:** a `scripts_version` below 27, or missing, in `sh agent_plans/<plan>/status.sh --json` says the plan's `task.sh` does not know the `session` verb nor the `--session`, `--desktop-session` and `--run` options, and refuses them with the usage line. Then `claim` goes without options, `session` does not run, and one line in the answer says the plan does not record the session until its scripts are updated. Never stop for this. If `task.sh` still answers one of these commands with the usage line, say so in one line and go on with the task without it, without repeating it.

## Branch 2 — named task: execute or resume

1. Read the whole `agent_plans/<plan>/README.md` and the task.
2. `ready`: `sh agent_plans/<plan>/task.sh claim <ID>` (in the Desktop, `sh agent_plans/<plan>/task.sh claim <ID> --desktop-session <sessionId>`, by the section «The session in the `## Log`»); if it refuses, show the reason and go back to branch 1. `in-progress`: resume from the `Next step:`; if the `## Log` is not from this line of work, ask before continuing. When resuming, before any other work, `sh agent_plans/<plan>/task.sh session <ID>` (in the Desktop, `sh agent_plans/<plan>/task.sh session <ID> --desktop-session <sessionId>`), except in a plan with old scripts. A paused task (`paused` in `sh agent_plans/<plan>/status.sh --json`) is not resumed while an ID of its `Blocked by:` is not `done`: say which fix it waits on and, if the fix is `available`, offer it (branch 2 with the fix's ID, here or in another session with `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plan> <fix>`); otherwise say what holds the fix, and stop. A task whose `Next step:` waits on a fix that is now `done` resumes after reading what the fix changed: the commits are the hashes of the `Commits:` lines in the fix's `## Log`, the files what `git show --name-only --format= <hash>` shows for each, and the session starts from «The contract changed in commit <hashes> (fix <ID>): reread <files> before following the `Next step:`.» `cancelled`: say it was cancelled and, with `Replaced by:`, offer the replacement. `abandoned`: say the owner gave it up and that reopening is branch 7, only if they ask.
3. Open the session entry in the task's `## Log`, as the "Claim" step of the README's "Work session" says, before any other edit.
4. Follow the README's "Work session", from "Read" to "Self-review"; in a wide plan, with the rules of section "Wide plan: the task's files and a contract error"; with an owner's answer after the ID, also the section "Owner's answer in the argument".
5. "Close": complete the `## Log` entry and run `sh agent_plans/<plan>/task.sh close <ID>`. Interrupted session: `Next step:` in the `## Log`, `Status:` as it is.
6. Run `sh agent_plans/<plan>/status.sh --json` and say what became available because of this task.

**The options of a `decision` task go in the task before the question.** If the session stops at the card, the owner inbox of the pane reads the options from the file and offers the same ones. Write an `## Options` section before `## Done when` (replace it if one is already there): one item per option, the recommended one first and marked inside the bold, with what it does, `Cost:` and `Consequence:`; then a `Recommendation:` line with the label and why. The label is the same one the card shows, short and without a dash, because the inbox answer (`answer: <label>`) brings it back. In the `## Log`, the `Done:` line says the options are in `## Options`; no `Options:` line, which the inbox would read in place of the section. The shape:

```markdown
## Options

- **Light polling (recommended).** The panel rereads the file every 500 ms. Cost: low. Consequence: up to 500 ms of delay.
- **File watcher.** The panel reacts to each change. Cost: medium. Consequence: one more dependency.

Recommendation: Light polling, the cheaper one that already does the job.
```

**The question of a `decision` task.** The options go in a `{{AGENT_ASK_TOOL}}` card, the recommended one first. When the tool's schema has the `preview` field per option and an option is better understood by seeing the result (a file excerpt, a folder tree, a header, a schema), each option carries its preview. The card shows the previews one at a time, the one of the marked option, under it, and renders the markdown: the file excerpt, the tree and the indented piece go in a fenced code block, because outside it the indentation is lost and a `## Heading` of the file becomes a heading of the preview. Each preview is short and reads alone, without counting on the other options'. Without the field, the consequence goes in the description of each option.

*Done when* `task.sh close` accepted, or the task is `in-progress` with a concrete `Next step:`.

## Owner's answer in the argument

The owner inbox of the agent's pane answers a `decision` or `human` task by calling this skill with the answer after the ID. The pane writes nothing: this session writes, by the plan's rules.

- **Forms:** `<plan> <ID> answer: <choice>`, with ` — reason: <reason>` at the end when the owner wrote one; `<plan> <ID> done`. The pt-BR package sends `resposta:`, `motivo:` and `feita`; both languages hold in either package. The choice is the label of one of the task's options or a decision the owner wrote.
- **Only for `decision` and `human`**, in `ready` or `in-progress`. Another type or another status: say the answer does not apply, with the status, and follow branch 2 without it.
- **It is the owner's word:** do not ask for the choice again or for a confirmation; the pane confirmed before sending. On an `in-progress` task whose `Next step:` waits on the owner, the answer is what it waited for: go on without the question of step 2 of branch 2.
- **`decision`:** record the choice and the reason (with none: "chosen by the owner in the pane") where the plan's README keeps decisions (`spec/decisions.md`, or the decisions section of `PLAN.md` in a plan without `spec/`), in the shape of the entries already there, and in the `## Log`, under "Decisions:". A choice that is not one of the task's options holds as the owner wrote it. Then the rest of the task as always: what the decision says to change and the items of `## Done when`.
- **`human`:** check what can be checked without seeing secrets and with no effect outside the machine (a file, a command's output); mark `[x]` on each item of `## Done when`, on the owner's word, and write in the `## Log` "Done: the owner marked the task done in the pane", with what was checked. An item the check contradicts stays `[ ]`, and the `## Log` says why.
- **Close** by step 5 of branch 2. If `task.sh close` refuses (a `- [ ]` is left), `Next step:` with what is missing, and tell the owner.

## Wide plan: the task's files and a contract error

In a wide plan (`shape` `wide`), a session that works a task by hand follows the same rules as a worker of the autopilot.

- **The task's files.** The task's `Owns:` lists, in comma-separated globs, the files it may change (paths from the repository root; `*` and `?` inside a segment, `**` for any number of segments, a glob without `/` is from the root). Change nothing outside the task's `Owns:`, not one line; the plan folder (the task, its `## Log`, the subtasks) is outside this rule. What has to change outside becomes a subtask, by branch 4, of the task that owns the file: the one, not `cancelled` or `abandoned`, with an `Owns:` glob that covers the path (`grep -H "^Owns:" agent_plans/<plan>/phase-*/*.md`); with none, the `Role: assembly` one (`grep -l "^Role: assembly" agent_plans/<plan>/phase-*/*.md`). The subtask has the change as its goal and `Done when`, the path as its `Owns:` and the owner in `Blocked by:` when the owner is not `done`. If the task can still end without the change, end it; if not, the subtask goes into its `Blocked by:` and the `Next step:` waits on it. With neither owner nor assembly task, ask the owner.
- **A contract error.** The contract is what other tasks already use: a shared type, schema, interface, route, fixture or contract test. Before fixing an error found there, classify it:
  - **Local:** the error is in the task's own code or in something only it uses. Fix it in the task.
  - **Only adds:** the fix adds something new to the contract (a field, a function, an optional parameter, a test case) and changes nothing other tasks already use. Create the fix subtask by branch 4 and go on.
  - **Breaks:** the fix changes the shape, name, type or meaning of something other tasks already use. When in doubt, it breaks.
- **On a break, the pause by hand:**
  1. Create the fix subtask by branch 4, with full content: what is wrong, what changes, which files.
  2. Find the affected tasks: `grep -l "^Blocked by:.*<ID of the task that made the contract>" agent_plans/<plan>/phase-*/*.md`, and of those the ones not `cancelled` or `abandoned` that use what changes. `ready`, `draft` or blocked: the fix goes into the `Blocked by:` line (that line only). `in-progress`: the same, plus a last line in its `## Log`, `- Next step: paused by <fix>; after it closes, reread its commits and resume from the previous Next step.`, and the task is paused. `done`: the subtask `<ID>.n`, `Type: review`, `Role: verify`, `Blocked by: <fix>, <ID>` and the `Owns:` of the task copied when it has one (the `<ID>` in `Blocked by:` is the path `map.sh` asks for the overlap; another task that still overlaps with no path goes into the `Blocked by:` when it is `done`, and otherwise the globs that overlap it leave the `Owns:`), to reverify the task against the fix and fix what it finds.
  3. If this session's task needs what breaks, it is affected too: the fix in its `Blocked by:`, the `Next step:` that waits on the fix, and stop with `Status:` as it is.
  4. Record the fix and the paused tasks in the `## Log`, run `map.sh` and tell the owner.

  The pause by hand writes no `.pause`: that file only warns the workers of an autopilot run, and its conductor keeps it. The pause is the `Blocked by:`, which `status.sh` reads.

## Branch 3 — "continue" without an ID

One `in-progress` task: branch 2 with it. Several: a card with the `in-progress` ones (up to four, label with the ID and for how long; without the tool, "No card"). None: branch 1.

## Branch 4 — create a task or subtask

Follow "Subtasks" in the plan's README; a new task that is not a subtask goes into the right phase with the next free number. The new task, unless `human`, gets `Tier:` and `Size:` by the criteria of the "Tiers" and "Sizes" sections of the plan's README (in a `pt-BR` plan, «Níveis» and «Faixas»; a section missing from a plan mapped before it existed is read in `<plugin>/template/en/README.md` or, for a `pt-BR` plan, in `<plugin>/template/README.md`). Tasks that already existed without `Size:` stay as they are. In a `wide` plan, the new task also gets `Role:` (`contract`, `leaf`, `assembly` or `verify`; a subtask usually takes its parent's) and `Owns:` (the globs of the files it changes, comma-separated). If its `Owns:` overlaps that of the parent or of another task with no `Blocked by:` path between the two, in either direction, one gets the other in `Blocked by:` (the subtask the parent, or the parent the subtask) or the `Owns:` narrows until it no longer overlaps; `map.sh` refuses the overlap and a glob outside the dialect, with the reason, and the task is fixed until it accepts. Finish with `map.sh` and with `status.sh --json` without an `invalid` task or an ID marked `(?)` in `waiting_on`.

## Cancel, give up and reopen

Two acts with different owners:
- **Cancelling** belongs to the agent: it swaps one task for another without losing work. Result: `cancelled`.
- **Giving up** belongs to the owner: it takes the task out of the plan together with everything that depended on it, in cascade. Result: `abandoned`.

The reason goes in double quotes, in a literal command (`--reason "No Windows machine available"`), with no `$`, backticks or double quotes inside. `task.sh` is what checks the reason: one that does not qualify is refused with "The reason is not valid.", changing nothing; then ask for another reason.

## Branch 5 — cancel a task

When the task no longer makes sense as written: the work changed shape, was absorbed by another task, or its premise fell. Cancelling is not giving up: if the owner does not want the work done, it is branch 6.

1. Read the task and write the reason in one sentence.
2. Decide whether the work still needs doing in another form. If it does, create the replacement through branch 4, with the corrected goal; it usually inherits the old `Blocked by:`.
3. Run `sh agent_plans/<plan>/task.sh cancel <ID> --reason "<reason>"`, with `--replaced-by <replacement>` when there is one. Refusals:
   - **live dependents** (the message names them): the verb never cancels in cascade. Without a replacement, create it through branch 4. In each named dependent, swap the old ID for the replacement's in `Blocked by:` (with `Edit`, that line only). Run again with `--replaced-by`;
   - **invalid reason:** rewrite the reason;
   - **any other refusal** (the task is `done`, `cancelled` or `abandoned`; the replacement does not qualify): show the message and stop.
4. `sh agent_plans/<plan>/map.sh` and `sh agent_plans/<plan>/status.sh --json`, without an `invalid` task or a `(?)` in `waiting_on`.
5. Say what was cancelled, the replacement and the dependents rewired.

*Done when* `task.sh cancel` accepted and each dependent that cited the task cites the replacement.

## Branch 6 — give up a task (only at the owner's request)

The agent never gives up on its own and never proposes giving up as its own step: if it thinks a task should leave the plan, it says why, and the owner decides. This branch runs only when the owner asked, in this conversation, to give up a named task.

1. Run `sh agent_plans/<plan>/task.sh giveup <ID> --json`. It is the preview: it changes nothing. Refused (the root is not `ready` or `draft`, or tasks that already started or finished would fall): show the message and stop.
2. Show the whole graph, drawn from the JSON and not from the text output:
   - **highlighted, at the top:** the total, which is the number of items in `falls` ("Giving up F4-07 abandons 6 tasks"), and each phase in `abandoned_phases` ("phase `phase-9-zcode` becomes wholly abandoned");
   - **one line per item of `falls`, in the given order:** two spaces of indent per `depth`, `<id> — <title> (<phase>)`, "draft" when `status` is `draft`, and "also depends on X, Y" when `also_depends_on` is not empty.
3. Ask for the reason, if the request did not bring one.
4. Ask for the "yes" with the user question tool (`{{AGENT_ASK_TOOL}}`), header `Give up`. The question reads on its own: "Give up <ID> and <n> more tasks (<abandoned phases, if any>), with the reason "<reason>"?". Options: "Yes, give up" and "No". Without the tool, ask in the conversation and accept only an explicit "yes". Any other answer: stop without changing anything.
5. Run `sh agent_plans/<plan>/task.sh giveup <ID> --reason "<reason>" --yes`. If it refuses the reason, go back to step 3; the "yes" holds for the same graph. Any other refusal: the plan changed after the preview; go back to step 1.
6. `sh agent_plans/<plan>/map.sh` and `sh agent_plans/<plan>/status.sh --json`, and say what fell and how to undo it (branch 7).

*Done when* the owner saw the graph, said "yes" and `task.sh giveup --yes` accepted; or the skill stopped without changing anything.

## Branch 7 — reopen a give-up

Reopening undoes a decision of the owner: only at their request. A `cancelled` task is not reopened.

1. Run `sh agent_plans/<plan>/status.sh --json`. The task must be `abandoned`. With `given_up_with`, it fell together with another: say that the root (the value of `given_up_with`) is what gets reopened, and go on with it if the owner confirms.
2. Show what comes back: the root and each task whose `given_up_with` is the root. Those that were cancelled or abandoned before stay as they are.
3. Ask for the "yes" with `{{AGENT_ASK_TOOL}}`, header `Reopen`: "Reopen <ID> and <n> more tasks?", options "Yes, reopen" and "No". `reopen` has no preview and no `--yes`: this is the confirmation.
4. Run `sh agent_plans/<plan>/task.sh reopen <ID>`; then `map.sh` and `status.sh --json`, and say what went back to `ready` or `draft`.

*Done when* `task.sh reopen` accepted, or the skill stopped without changing anything.
