#!/bin/sh
# The tokens of each task, written in its header (Tokens:) through the plan's own task.sh.
#
# One script for two Claude Code hooks, Stop and SubagentStop (no arguments, the hook payload on
# stdin); the event comes from hook_event_name in the payload. The hook is always silent and
# exits 0. It never edits a task file itself: it runs, from the project root,
#   sh agent_plans/<plan>/task.sh session <ID> --worker <agent ID>   (SubagentStop only)
#   sh agent_plans/<plan>/task.sh tokens <ID> --add <n>
# The project root is the payload's cwd when it has agent_plans/, else CLAUDE_PROJECT_DIR.
# Only plans whose task.sh says scripts_version 27 or above (the line "# scripts_version: <n>")
# are read; an older plan, without the session and tokens verbs, is left untouched.
# Without jq, it does nothing.
#
# The count: for each request of a transcript (JSON lines), deduplicated by message.id (several
# lines of one message carry the same usage; the last line of each id counts),
# input_tokens + cache_creation_input_tokens + output_tokens. cache_read_input_tokens stays out.
# An assistant line with a usage and no message.id counts on its own. A sum of 0 is not written.
#
# Stop (an interactive session): the delta of transcript_path since the mark of the session goes
# whole to one task, chosen in this order:
#   1. the in-progress task whose current Session: (the last "- Session:" line of its ## Log) is
#      the payload's session_id and that has no Worker: line; with several, across every plan,
#      the one with the greatest Started:;
#   2. without one, the task of the last close or release line of notes/timeline.tsv (across
#      plans, the line with the greatest time) whose session is the payload's and whose time is
#      greater than or equal to the time of the mark, if that task has no Worker: line. Without
#      a mark, any close or release line of the session counts;
#   3. without either, no task gets it.
# A task with a Worker: line, even "Worker: pending", never gets anything from Stop: the
# conductor's own tokens stay out of its workers' tasks.
# The mark moves forward in every case, task or not.
#
# The mark: one file per session, $CLAUDE_PLUGIN_DATA/session-tokens/<session_id>.mark, one line
#   <lines of the transcript already summed>\t<YYYY-MM-DDTHH:MMZ of the Stop that wrote it, UTC>
# The delta is the lines after that count; without a mark (the first Stop of the session) it is
# the whole transcript. A session_id with a character outside A-Z a-z 0-9 . _ - gets no mark and
# no sum. Without CLAUDE_PLUGIN_DATA, Stop does nothing: with no mark kept, every turn would sum
# the whole transcript again.
#
# SubagentStop (a worker of the run skill): finds the worker's task, then runs task.sh session
# <ID> --worker <agent_id> and task.sh tokens <ID> --add <the whole agent_transcript_path>. The
# task is found in one of two ways:
#   - Workflow mode: agent-<id>.meta.json beside the transcript has inWorkflowRun true, and the
#     label of the agent() call (its description) has a word that is the ID of a task file
#     agent_plans/*/phase-<n>*/<ID>-*.md; with the same ID in several plans, the plan the first
#     lines of the transcript name (agent_plans/<plan>), as workflow-tokens.sh does;
#   - subagent mode: the first user message of the transcript (the conductor's launch prompt)
#     has the lines "{{FOLDER}} = <folder>" and "{{ID}} = <ID>"; the folder is
#     agent_plans/<plan>, relative to the project root (an absolute path ending in
#     agent_plans/<plan> works too).
# Without a task found (a prompt without those lines, a label that names no task), nothing runs.
# The mark of Stop is not read nor written here.
#
# Stub: the body below does nothing yet; tests/session-tokens.sh holds the cases it must pass.

exit 0
