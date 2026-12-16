#!/bin/sh
# Tests worker-report-check.sh, the plugin's SubagentStop hook.
# The transcripts follow the shape of a real worker transcript: JSON lines, the report in the
# input.message of a SubagentHandback tool_use of an assistant line, or, before that tool existed,
# in the text of the last assistant message.
# Usage: sh agents/claude-code/agent-scripts/tests/worker-report-check.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
hook_sh="$scripts/worker-report-check.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/worker-report-check.sh 60 jq
unset CLAUDE_PROJECT_DIR

printf '%s\n' "worker-report-check.sh"

proj="$tmp/proj"
mkdir -p "$proj/agent_plans/p/phase-1-x" "$proj/agent_plans/q/phase-1-x" "$proj/.git"
printf 'Status: in-progress\nType: code\n\n# F1-02\n' > "$proj/agent_plans/p/phase-1-x/F1-02-a.md"
printf 'Status: in-progress\nType: research\n\n# F1-07\n' > "$proj/agent_plans/p/phase-1-x/F1-07-r.md"
tr="$tmp/agent.jsonl"

full_report() {
  printf 'RESULT: %s\nTASK: %s\nDONE: did the thing\nAUTOPILOT-DECISIONS:\n- a choice — a reason\nSURPRISES: —\nCOMMITS: %s\nSUBTASKS: —\nCANCELLED: —\nCONTRACT-BREAK: —\nOUTSIDE-OWNS: —\nWAITING-ON-OWNER: —\nNEXT-STEP: —' "${1:-COMPLETED}" "${2:-F1-02}" "${3-repo abc1234 — Add the thing}"
}
# prompt line, then an assistant text, then the report in a SubagentHandback call
handback_transcript() {
  {
    jq -n -c --arg p "Run task F1-02 of the plan p (folder agent_plans/p)." '{type: "user", isSidechain: true, message: {role: "user", content: $p}}'
    jq -n -c '{type: "assistant", isSidechain: true, message: {role: "assistant", content: [{type: "text", text: "Working."}], usage: {input_tokens: 1}}}'
    jq -n -c --arg m "$1" '{type: "assistant", isSidechain: true, agentId: "a1", message: {role: "assistant", content: [{type: "tool_use", id: "t1", name: "SubagentHandback", input: {message: $m}}]}}'
    jq -n -c '{type: "user", isSidechain: true, message: {role: "user", content: [{type: "tool_result", tool_use_id: "t1", content: "ok"}]}}'
  } > "$tr"
}
# an older Claude Code: the report is the text of the last assistant message
text_transcript() {
  {
    jq -n -c --arg p "Run task F1-02 of the plan p (folder agent_plans/p)." '{type: "user", message: {role: "user", content: $p}}'
    jq -n -c --arg m "$1" '{type: "assistant", message: {role: "assistant", content: [{type: "text", text: $m}]}}'
  } > "$tr"
}
fence='```'
# run [agent_type] [stop_hook_active] [last_assistant_message]
run() {
  jq -n -c --arg t "${1:-plan-relay:worker}" --argjson a "${2:-false}" --arg tr "$tr" --arg cwd "$proj" --arg last "${3:-Done.}" \
    '{session_id: "s", cwd: $cwd, hook_event_name: "SubagentStop", agent_id: "a1", agent_type: $t, agent_transcript_path: $tr, transcript_path: "/nowhere.jsonl", stop_hook_active: $a, last_assistant_message: $last}' |
    sh "$hook_sh"
}

handback_transcript "$(full_report)"
check "complete report in SubagentHandback → passes" "$(run)" ""
check "the pt-BR package worker → checked too, passes" "$(run plan-relay-pt-br:worker)" ""
handback_transcript "$(printf '%s\n%s\n%s' "$fence" "$(full_report)" "$fence")"
check "complete report inside a code fence → passes" "$(run)" ""

handback_transcript "$(full_report | sed '/^RESULT:/d')"
check "no RESULT line → block" "$(run | jq -r '.decision')" "block"
check "the reason names RESULT" "$(run | jq -r '.reason' | grep -c 'RESULT:')" "1"
handback_transcript "$(full_report MAYBE)"
check "RESULT with an unknown value → block" "$(run | jq -r '.decision')" "block"
check "the reason lists the final states" "$(run | jq -r '.reason' | grep -c 'COMPLETED, INTERRUPTED, BLOCKED, WAITING-ON-OWNER')" "1"

handback_transcript "$(full_report COMPLETED F1-02 —)"
check "code task COMPLETED without commits → block" "$(run | jq -r '.decision')" "block"
check "the reason asks for the commits" "$(run | jq -r '.reason' | grep -c 'COMMITS:')" "1"
handback_transcript "$(full_report COMPLETED F1-02 '' | awk '{ print } $0 == "COMMITS: " { print "- repo abc1234 — Add the thing" }')"
check "commits on the lines after COMMITS: → passes" "$(run)" ""
handback_transcript "$(full_report COMPLETED F1-02 '')"
check "an empty COMMITS: on a code task → block" "$(run | jq -r '.decision')" "block"
handback_transcript "$(full_report INTERRUPTED F1-02 —)"
check "code task INTERRUPTED without commits → passes" "$(run)" ""
handback_transcript "$(full_report COMPLETED F1-07 —)"
check "research task COMPLETED without commits → passes" "$(run)" ""
handback_transcript "$(full_report | sed '/^COMMITS:/d')"
check "no COMMITS line → block" "$(run | jq -r '.reason' | grep -c 'COMMITS:')" "1"
handback_transcript "$(full_report | sed '/^NEXT-STEP:/d')"
check "no NEXT-STEP line → the reason names it" "$(run | jq -r '.reason' | grep -c 'NEXT-STEP:')" "1"
handback_transcript "$(full_report | sed '/^CONTRACT-BREAK:/d')"
check "no CONTRACT-BREAK line → block" "$(run | jq -r '.decision')" "block"
check "the reason names CONTRACT-BREAK" "$(run | jq -r '.reason' | grep -c 'CONTRACT-BREAK:')" "1"
handback_transcript "$(full_report | sed '/^OUTSIDE-OWNS:/d')"
check "no OUTSIDE-OWNS line → block" "$(run | jq -r '.decision')" "block"
check "the reason names OUTSIDE-OWNS" "$(run | jq -r '.reason' | grep -c 'OUTSIDE-OWNS:')" "1"
handback_transcript "$(full_report | sed 's/^CONTRACT-BREAK: —$/CONTRACT-BREAK: F1-03.1 — affects: F1-04, F1-05/')"
check "a contract break naming the fix and the affected tasks → passes" "$(run)" ""
handback_transcript "$(full_report | awk '$0 == "OUTSIDE-OWNS: —" { print "OUTSIDE-OWNS:"; print "- src/routes.ts — register the new route"; print "- src/i18n/en.json — add the label"; next } { print }')"
check "requests outside Owns, one per line → passes" "$(run)" ""

# the same ID in two plans: the plan the prompt names decides the type
printf 'Status: in-progress\nType: research\n\n# F1-02\n' > "$proj/agent_plans/q/phase-1-x/F1-02-b.md"
handback_transcript "$(full_report COMPLETED F1-02 —)"
check "same ID in two plans, the prompt names the code one → block" "$(run | jq -r '.decision')" "block"
rm -f "$proj/agent_plans/q/phase-1-x/F1-02-b.md"

text_transcript "$(full_report)"
check "older Claude Code: complete report in the last message → passes" "$(run)" ""
text_transcript "$(full_report | sed '/^RESULT:/d')"
check "older Claude Code: report without RESULT → block" "$(run | jq -r '.decision')" "block"

rm -f "$tr"
check "no transcript, complete last_assistant_message → passes" "$(run plan-relay:worker false "$(full_report)")" ""
check "no transcript and no report anywhere → block" "$(run plan-relay:worker false "Done." | jq -r '.decision')" "block"

handback_transcript "only a closing line"
check "another subagent type → passes without a check" "$(run general-purpose)" ""
check "a worker of another plugin → passes without a check" "$(run other:worker)" ""
check "stop_hook_active true → passes, no loop" "$(run plan-relay:worker true)" ""
# A worker launched by a workflow script answers through the structured output: its last message
# is the StructuredOutput call, with no report text, and the script checks the object itself.
# The payload of that SubagentStop lists the workflow among the background tasks, running.
# run_bg <background_tasks JSON>
run_bg() {
  jq -n -c --arg tr "$tr" --arg cwd "$proj" --argjson bg "$1" \
    '{session_id: "s", cwd: $cwd, hook_event_name: "SubagentStop", agent_id: "a1", agent_type: "plan-relay:worker", agent_transcript_path: $tr, transcript_path: "/nowhere.jsonl", stop_hook_active: false, last_assistant_message: "", background_tasks: $bg}' |
    sh "$hook_sh"
}
check "a worker of a running workflow (no report text) → passes without a check" "$(run_bg '[{"id":"w1","type":"workflow","status":"running","name":"run"}]')" ""
check "a running workflow among other background tasks → passes without a check" "$(run_bg '[{"id":"b1","type":"bash","status":"running"},{"id":"w1","type":"workflow","status":"running","name":"run"}]')" ""
check "a workflow that is no longer running → checked, block" "$(run_bg '[{"id":"w1","type":"workflow","status":"completed","name":"run"}]' | jq -r '.decision')" "block"
check "only other background tasks running → checked, block" "$(run_bg '[{"id":"b1","type":"bash","status":"running"}]' | jq -r '.decision')" "block"
check "background_tasks that is not a list → checked, block" "$(run_bg '"workflow"' | jq -r '.decision')" "block"
check "empty stdin → silence" "$(sh "$hook_sh" </dev/null)" ""
check "stdin that is not JSON → silence, exit code 0" "$(printf 'junk\n' | sh "$hook_sh" 2>&1; printf 'rc=%s' $?)" "rc=0"

suite_end
