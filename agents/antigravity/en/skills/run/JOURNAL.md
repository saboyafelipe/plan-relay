# The journal

`<folder>/notes/run-<YYYY-MM-DD>.md`, one per run (suffix `-2`, `-3`… if a closed one already exists that day). The headings `## Preflight`, `## Tasks`, `## Closing` and `## Handoff`, the entry `### <HH:MM> <ID> - <RESULT>` and the values `prepare`/`decide` and `inherit`/`share` are contract (`status.sh` and the resume look for them); the text of the lines follows the language of the plan. The journal has at most one `## Handoff`, written by the `handoff` skill, and none after it has `## Closing`.

```
# Autopilot — <folder> — <YYYY-MM-DD>

## Preflight
- Parallelism: <n> · Workspace: inherit|share · Decisions: prepare|decide
- Conductor: [conductor](conversation://<conversation-id>) | —
- Starting progress: <done> of <total> (<pct> %)
- Owner boundary: <ID — expected action>, one per line
- Settled in preflight: <ID — result>

## Tasks
### <HH:MM> <ID> - <RESULT>
- Conversation: [worker <ID>](conversation://<conversation-id>) | —
- Tier: <tier> (<model>)
- Done: …
- Decisions [autopilot]: [autopilot] <decision> — <why>, one after the other | —
- Waiting on owner: … | —
- Commits: …
- Cancelled: <ID → replacement — reason> | —
- Surprises: …
- Escalation: escalated from <tier>: <reason> | —
```

Each decision of the `Decisions [autopilot]:` line starts with the `[autopilot]` marker, and the decisions follow one another separated by `; `. The marker is what separates one decision from the next: a `;` inside a decision stays in it. A line without the marker counts as a single decision.

On resume, if an older `## Preflight` omits `Workspace:`, `inherit` applies. In `share` mode, `- Commits:` records the integrated hashes (or the pending branch/hashes when integration aborts on conflict, together with `Waiting on owner:`). Whenever the conductor's `Conversation ID:` or a `conversationId` returned by `invoke_subagent` is available, record the clickable link `[<label>](conversation://<conversation-id>)` in `## Preflight`, in `## Tasks` entries, and in journal tables (e.g., `[conductor](conversation://<conversation-id>)` or `[worker <ID>](conversation://<conversation-id>)`).

A pause (`SKILL.md`, "Collect", **Pause**) shows in the journal this way: the entry of a paused task has "Waiting on owner: —" (it waits for the fix, not for the owner) and, in "Surprises:", `paused until <fix> closes`; its relaunch after the fix is an entry of its own, with "Escalation: —", because it does not spend the escalation to senior. Under `## Tasks`, the block `#### <HH:MM> Pause (<fix>)` names the paused tasks and the reverify subtasks, `#### <HH:MM> Pause ended (<fix>)` the tasks relaunched, and `#### <HH:MM> Requests outside Owns (<ID>)` each request with the subtask it got. A pause still open at the stop and a request with no subtask go under **Waiting on owner** in the closing, with the action that says to remove the line from `<folder>/.pause` when it has one.
