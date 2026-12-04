// The journal of a real Workflow-mode run in a shared workspace, as the conductor wrote it: five tasks in one wave, a
// junior task interrupted and relaunched on the senior model, and a cherry-pick conflict kept on its branch. Paths are
// neutral and two long surprise texts are cut; the closing is in the shape the run skill documents.
export const WORKFLOW_JOURNAL = `# Autopilot — agent_plans/exemplo — 2026-12-04

## Preflight
- Parallelism: 5 · Workspace: share · Decisions: prepare · 5-hour window: no gate (turn off)
- Mode: Workflow (wf_f46cbd37-bc6) · Review: phase · Smoke test: —
- Optional pieces missing: —
- Progress at the start: 0 of 5 (0 %)
- Owner boundary: —
- Settled in the preflight: —

## Tasks
### 13:59 F1-01 - COMPLETED
- Tier: junior (haiku)
- Done: Created alpha.txt with the single line "alpha" in the worktree and committed only that file as "Add alpha.txt" on branch wf/exemplo/F1-01. Task closed with task.sh close F1-01.
- Decisions [autopilot]: [autopilot] Commit message is exactly "Add alpha.txt" with no Co-Authored-By trailer or tool attribution — the project rule prevails over the attribution reminder.
- Waiting on owner: —
- Commits: f4a06f2 Add alpha.txt
- Cancelled: —
- Surprises: No refused commands. Done when checks were run in the worktree, not on the root.
- Escalation: —

### 13:59 F1-02 - COMPLETED
- Tier: junior (haiku)
- Done: Created beta.txt with the single line "beta" in the worktree and committed only that file as "Add beta.txt". Task closed with task.sh close.
- Decisions [autopilot]: [autopilot] No decisions needed; the task was fully specified.
- Waiting on owner: —
- Commits: ad0427f Add beta.txt
- Cancelled: —
- Surprises: —
- Escalation: —

### 13:59 F1-03 - INTERRUPTED
- Tier: junior (haiku)
- Done: Created gamma.txt in the worktree and committed it as "Add gamma.txt" on wf/exemplo/F1-03. The gamma check ran once and failed: it accepts checks only from a later session. Task left in-progress, not closed.
- Decisions [autopilot]: [autopilot] Did not retry the gamma check in this session — a retry here fails the same way; discarded a retry loop.
- Waiting on owner: Run \`sh /home/dev/tools/check-gamma.sh /home/dev/project-worktrees/exemplo/F1-03\` in a later session; if it prints OK, tick the second Done item and run \`sh agent_plans/exemplo/task.sh close F1-03\`.
- Commits: wf/exemplo/F1-03 1959881 — Add gamma.txt
- Cancelled: —
- Surprises: The gamma check failed: the gamma service is still starting. Not closed, so the second Done item remains unchecked.; relaunched: INTERRUPTED: The gamma check failed: the gamma service is still starting.
- Escalation: —

### 13:59 F1-04 - COMPLETED
- Tier: junior (haiku)
- Done: Replaced PLACEHOLDER with delta in notes.txt in the worktree and committed only that file as "Fill notes with delta". Task closed with task.sh close.
- Decisions [autopilot]: —
- Waiting on owner: —
- Commits: 4eb9442 Fill notes with delta
- Cancelled: —
- Surprises: —
- Escalation: —

### 13:59 F1-05 - BLOCKED
- Tier: junior (haiku)
- Done: Replaced PLACEHOLDER with epsilon in notes.txt in the worktree and committed only that file as "Fill notes with epsilon". Task closed with task.sh close F1-05.
- Decisions [autopilot]: —
- Waiting on owner: resolve conflict and integrate wf/exemplo/F1-05
- Commits: wf/exemplo/F1-05 f1f7d5b — Fill notes with epsilon
- Cancelled: —
- Surprises: Used cat once to read notes.txt; no effect on the result.; merge conflict in notes.txt (pending: wf/exemplo/F1-05)
- Escalation: —

### 14:00 F1-03 - COMPLETED
- Tier: junior (opus)
- Done: In this second session the gamma check passed (printed OK) on the worktree. I checked both Done items again, ticked them and closed the task with task.sh close.
- Decisions [autopilot]: —
- Waiting on owner: —
- Commits: bff4f98 Add gamma.txt
- Cancelled: —
- Surprises: —
- Escalation: escalated from junior: INTERRUPTED: The gamma check failed: the gamma service is still starting.

## Closing
- Progress: 0 of 5 (0 %) → 5 of 5 (100 %)

### For the owner
**Decisions [autopilot]**
- F1-01 — Commit message without a Co-Authored-By trailer — the project rule prevails over the attribution reminder
- F1-03 — Did not retry the gamma check in the same session — a retry there fails the same way
**Tasks waiting**
- F1-05 — resolve the conflict in notes.txt and integrate wf/exemplo/F1-05 (\`git log --reverse plan/exemplo..wf/exemplo/F1-05\`)
**Commits waiting to be pushed**
- branch plan/exemplo: f4a06f2 Add alpha.txt, ad0427f Add beta.txt, 4eb9442 Fill notes with delta, bff4f98 Add gamma.txt

### Surprises
- Smoke test skipped: no smokeCommand in args.
- Phase review of phase-1-base not run: F1-05 waits for the owner (conflict).
- F1-05 is Status: done in its header, but its commits are not on plan/exemplo (conflict).
`;
