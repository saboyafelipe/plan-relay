# The journal

`<folder>/notes/run-<YYYY-MM-DD>.md`, one per run (suffix `-2`, `-3`… if a closed one already exists that day). The headings `## Preflight`, `## Tasks`, `## Closing` and `## Handoff`, the entry `### <HH:MM> <ID> - <RESULT>`, the launch line `- <HH:MM> launched <ID>, <ID>` (`relaunched` for a relaunch; several launches in one line are separated by `;`), the `Mode: Workflow` of the preflight and the values `prepare`/`decide` are contract (`status.sh`, the resume and the Stop hook look for them: the hook does not ask for a `Next step:` of a task launched and not yet collected); the text of the lines follows the language of the plan. The journal has at most one `## Handoff`, written by the `handoff` skill, and none after it has `## Closing`.

```
# Autopilot — <folder> — <YYYY-MM-DD>

## Preflight
- Parallelism: <n> · Workspace: inherit|share · Decisions: prepare|decide · 5-hour window: <threshold> % | no gate (<status or "turn off">)
- Mode: Workflow (<run ID>) · Review: off|phase|task · Smoke test: <command> | — || subagents (<why: no Workflow tool | the owner's choice | the call failed or was refused>)
- Optional pieces missing: <piece — sentence from the briefing>, one per line | —
- Progress at the start: <done> of <total> (<pct> %)
- Owner boundary: <ID — expected action>, one per line
- Settled in the preflight: <ID — result>

## Tasks
- <HH:MM> launched <ID>, <ID> (<tier>, <model>)
### <HH:MM> <ID> - <RESULT>
- Tier: <tier> (<model>)
- Tokens: <n>
- Done: …
- Decisions [autopilot]: [autopilot] <decision> — <why>, one after the other | —
- Waiting on owner: … | —
- Commits: …
- Cancelled: <ID → replacement — reason> | —
- Surprises: …
- Escalation: escalated from <tier>: <reason> | —
- Review: <verdict> · Findings: … · Fixes: … (Workflow mode, review per task)

#### <HH:MM> Phase review (<phase folder>)
- Review: <verdict>
- Findings: <text (destination)>, one after the other | —
- Fixes: … | —
- Commits: …
- Waiting on owner: … | —

#### <HH:MM> Smoke test regression
- … (where it failed, the commits and the output)
- Fixes: … | —
- Waiting on owner: <action> | — (fixed in round <n>)

## Closing
- Progress: <done> of <total> (<pct> %) → <done> of <total> (<pct> %)

### For the owner
**Decisions [autopilot]**
- <ID> — <decision> — <why>, one per line | —
**Tasks waiting**
- <ID> — <concrete action>, one per line | —
**Commits waiting to be pushed**
- branch <plan/name>: <hash> <first line>, … | —

### Surprises
- …
```

The bold lines and `### Surprises` of the closing are what the run review reads to fill its lists: keep them as written, even when the list under them is only `—`. A cherry-pick conflict the rebase round did not resolve goes under **Tasks waiting**, with its action; the review already reads the conflict from the task entry.

Each decision of the `Decisions [autopilot]:` line starts with the `[autopilot]` marker, and the decisions follow one another separated by `; `. The marker is what separates one decision from the next: a `;` inside a decision stays in it. A line without the marker counts as a single decision.

A decision is a choice between alternatives that the owner may want to review: what, why and the alternative discarded. Following the task, the plan's `README.md` or the worker prompt (committing by path, writing no trailer, using the folder the task names) is not a decision and stays out of the line, which without a decision is `—`. The **Decisions [autopilot]** list of the closing brings every decision of the entries, without filtering them or joining several into one, one per line with the task ID; it is `—` only when every entry has `—`. The mod shows as "to review" what is in the entries: the closing and the final answer to the owner never say less than they do.

The "Tier:" line always has the shape `<tier> (<model>)`, also in a relaunched run: the tier is the task's (the `tier` key of `summary.sh`), and the model is the one this run ran on (`junior (opus)` for a `junior` task relaunched on senior). That it was relaunched, and why, goes only in "Escalation:". The mod and the per-model telemetry read the line in that shape. "Escalation:" is free text.

The "Tokens:" line is a whole number, with no unit and no `k`: the `subagent_tokens` of the `<usage>` block in the `<task-notification>` that brought the worker's report. Each entry carries the tokens of the launch it reports, plus those of a launch of the same task that died without a report before it; a relaunch after an `INTERRUPTED` entry gets an entry of its own, with its own tokens. The run summary sums the entries and shows "—" for an entry without the line. In Workflow mode the script writes it: the plugin's `SubagentStop` hook records the tokens of each agent of the workflow (the same count as `subagent_tokens`) under the task its label names, and each entry carries what the agents of its task spent since the previous read of the state — the worker and the fix, review, rebase and root check agents of that task. The wave agents (read, claim, integration, smoke test) count for no task. Without the hook (an older Claude Code), the entries of the workflow come without the line. A notification without `subagent_tokens` also leaves the line out, never `0` or `—`.

A pause (`WORKFLOW.md`, "The result", step 4; in subagent mode, step 6 of "2. Cycle" in `SKILL.md`) shows in the journal this way: the entry of a paused task has "Waiting on owner: —" (the fix is not the owner) and, in "Surprises:", `paused until <fix> closes`; its relaunch after the fix is an entry of its own, with "Escalation: —", because it does not spend the escalation to senior. Each item of `pauses` and of `outsideOwns` is one line of `### Surprises` in the closing (the fix, the paused tasks and the reverify subtasks; the request and the subtask it got). A pause still open at the stop and a request with no subtask go under **Tasks waiting**, with the action `waitingOnOwner` brings, which says to remove the line from `<folder>/.pause` when it has one. In subagent mode there are no `pauses` nor `outsideOwns`: the conductor takes the same lines from the entries of this run, and from the open lines of `<folder>/.pause`.

In Workflow mode the entries and the notes come ready in the `journal` of the workflow result, and the conductor copies them as written (`WORKFLOW.md`). A `####` note is not a task entry: it closes the entry above it, and its lines never count as that task's. The workspace goes in the preflight line even in subagent mode (`inherit`), because the reader looks for it there.
