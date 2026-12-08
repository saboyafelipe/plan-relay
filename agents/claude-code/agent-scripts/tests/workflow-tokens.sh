#!/bin/sh
# Tests workflow-tokens.sh: the plugin's SubagentStop hook that records the tokens of each agent of
# a workflow run under the task its label names, and its --read mode, which the workflow reader
# agent runs to get the total per task.
# The transcripts and meta files follow the shape of a real workflow agent: agent-<id>.jsonl (JSON
# lines, the usage in message.usage of each assistant line) and agent-<id>.meta.json beside it,
# with the label of the agent() call in description and inWorkflowRun true.
# Usage: sh agents/claude-code/agent-scripts/tests/workflow-tokens.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
hook_sh="$scripts/workflow-tokens.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/workflow-tokens.sh 60 jq
unset CLAUDE_PROJECT_DIR

printf '%s\n' "workflow-tokens.sh"

proj="$tmp/proj"
mkdir -p "$proj/agent_plans/p/phase-1-x" "$proj/agent_plans/q/phase-1-x"
printf 'Status: in-progress\nType: code\n\n# F1-02 - A\n' > "$proj/agent_plans/p/phase-1-x/F1-02-a.md"
printf 'Status: in-progress\nType: code\n\n# F1-03 - B\n' > "$proj/agent_plans/p/phase-1-x/F1-03-b.md"
wf="$tmp/session/subagents/workflows/wf_abc-123"
mkdir -p "$wf"
ledger="$proj/agent_plans/p/.tokens/workflow.tsv"

# agent <id> <label> [inWorkflowRun] [prompt]: the meta file and a transcript whose last assistant
# message has input 10, cache read 1000, cache creation 200 and output 30 (1240 in all).
agent() {
  jq -n -c --arg d "$2" --argjson w "${3:-true}" \
    '{agentType: "plan-relay:worker", description: $d, workflowPhase: "Work", inWorkflowRun: $w}' > "$wf/agent-$1.meta.json"
  {
    jq -n -c --arg p "${4:-Worker of the plan p (folder agent_plans/p).}" '{type: "user", message: {role: "user", content: $p}}'
    jq -n -c '{type: "assistant", message: {id: "m1", role: "assistant", content: [{type: "text", text: "Working."}], usage: {input_tokens: 5, cache_read_input_tokens: 500, cache_creation_input_tokens: 100, output_tokens: 20}}}'
    jq -n -c '{type: "user", message: {role: "user", content: [{type: "tool_result", tool_use_id: "t1", content: "ok"}]}}'
    jq -n -c '{type: "assistant", message: {id: "m2", role: "assistant", content: [{type: "tool_use", id: "t2", name: "StructuredOutput", input: {}}], usage: {input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 30}}}'
    jq -n -c '{type: "user", message: {role: "user", content: [{type: "tool_result", tool_use_id: "t2", content: "ok"}]}}'
  } > "$wf/agent-$1.jsonl"
}
# stop <id>: the SubagentStop payload of that agent, through the hook
stop() {
  jq -n -c --arg id "$1" --arg tr "$wf/agent-$1.jsonl" --arg cwd "$proj" \
    '{session_id: "s", cwd: $cwd, hook_event_name: "SubagentStop", agent_id: $id, agent_type: "plan-relay:worker", agent_transcript_path: $tr, stop_hook_active: false, last_assistant_message: ""}' |
    sh "$hook_sh"
}
lines() { if [ -f "$ledger" ]; then wc -l < "$ledger" | tr -d ' '; else printf '0'; fi; }
read_totals() { (cd "$proj" && sh "$hook_sh" --read agent_plans/p); }

check "no ledger yet → --read prints an empty object" "$(read_totals)" "{}"

agent a1 "F1-02 worker"
check "a workflow worker → the hook prints nothing" "$(stop a1)" ""
check "… and records one line: run, agent, task and the last message's tokens" "$(cat "$ledger")" "$(printf 'wf_abc-123\ta1\tF1-02\t1240')"
check "the ledger folder ignores itself in git" "$(cat "$proj/agent_plans/p/.tokens/.gitignore")" "*"

agent a2 "fix F1-02 (round 1)"
stop a2 >/dev/null
agent a3 "rebase F1-03 (wave 2, round 1)"
stop a3 >/dev/null
check "a fix and a rebase name their task → one line each" "$(lines)" "3"
check "--read sums the agents of each task" "$(read_totals)" '{"F1-02":2480,"F1-03":1240}'

stop a1 >/dev/null
check "the same agent stopping twice → counted once" "$(read_totals)" '{"F1-02":2480,"F1-03":1240}'

agent a4 "read state (wave 2)"
stop a4 >/dev/null
agent a5 "integrate (wave 2)"
stop a5 >/dev/null
agent a6 "claim (wave 3)"
stop a6 >/dev/null
check "wave agents (read, integrate, claim) name no task → nothing recorded" "$(lines)" "4"

agent a7 "F1-03 worker" false
stop a7 >/dev/null
check "an agent outside a workflow run → nothing recorded" "$(lines)" "4"
agent a8 "F1-09 worker"
stop a8 >/dev/null
check "a label naming no task of a plan → nothing recorded" "$(lines)" "4"
agent a9 "F1-03 worker"
rm -f "$wf/agent-a9.meta.json"
stop a9 >/dev/null
check "no meta file → nothing recorded" "$(lines)" "4"
agent a10 "F1-03 worker"
jq -n -c '{type: "user", message: {role: "user", content: "only a prompt"}}' > "$wf/agent-a10.jsonl"
stop a10 >/dev/null
check "a transcript without usage → nothing recorded" "$(lines)" "4"

# the same ID in two plans: the plan the prompt names gets the line
printf 'Status: in-progress\nType: code\n\n# F1-02 - Q\n' > "$proj/agent_plans/q/phase-1-x/F1-02-q.md"
agent a11 "F1-02 worker" true "Worker of the plan q (folder agent_plans/q)."
stop a11 >/dev/null
check "same ID in two plans → the line goes to the plan the prompt names" "$(cat "$proj/agent_plans/q/.tokens/workflow.tsv")" "$(printf 'wf_abc-123\ta11\tF1-02\t1240')"
check "… and not to the other one" "$(lines)" "4"

check "empty stdin → silence" "$(sh "$hook_sh" </dev/null)" ""
check "stdin that is not JSON → silence, exit code 0" "$(printf 'junk\n' | sh "$hook_sh" 2>&1; printf 'rc=%s' $?)" "rc=0"
check "--read of a folder without a ledger → an empty object" "$(cd "$proj" && sh "$hook_sh" --read agent_plans/none)" "{}"

suite_end
