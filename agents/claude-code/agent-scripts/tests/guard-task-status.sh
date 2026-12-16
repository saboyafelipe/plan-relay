#!/bin/sh
# Tests guard-task-status.sh, the plugin's PreToolUse hook.
# Usage: sh agents/claude-code/agent-scripts/tests/guard-task-status.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
hook_sh="$scripts/guard-task-status.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/guard-task-status.sh 60 jq

printf '%s\n' "guard-task-status.sh"

proj="$tmp/proj"
mkdir -p "$proj/agent_plans/p/phase-0-x" "$proj/agent_plans/_ideas"
task="$proj/agent_plans/p/phase-0-x/F0-01-a.md"
idea="$proj/agent_plans/_ideas/i.md"
printf 'Status: draft\nType: code\n\n# F0-01\n\nbody\n' > "$task"
printf 'Status: open\nOpen questions: 2\n\n# Idea\n' > "$idea"

# run <json>: the hook's answer
run() { printf '%s\n' "$1" | sh "$hook_sh"; }
# verdict <json>: deny or allow
verdict() { if [ "$(run "$1" | jq -r '.hookSpecificOutput.permissionDecision' 2>/dev/null)" = deny ]; then printf deny; else printf allow; fi; }
# edit <path> <old> <new>
edit() { jq -n --arg p "$1" --arg o "$2" --arg n "$3" --arg c "$proj" '{tool_name:"Edit",cwd:$c,tool_input:{file_path:$p,old_string:$o,new_string:$n}}'; }
write() { jq -n --arg p "$1" --arg t "$2" --arg c "$proj" '{tool_name:"Write",cwd:$c,tool_input:{file_path:$p,content:$t}}'; }
bash_call() { jq -n --arg m "$1" --arg c "$proj" '{tool_name:"Bash",cwd:$c,tool_input:{command:$m}}'; }

check "task: changing Status: is denied" "$(verdict "$(edit "$task" 'Status: draft' 'Status: done')")" "deny"
check "task: the denial is a hookSpecificOutput for PreToolUse" "$(run "$(edit "$task" 'Status: draft' 'Status: done')" | jq -r '.hookSpecificOutput.hookEventName')" "PreToolUse"
check "task: the denial carries a reason" "$(run "$(edit "$task" 'Status: draft' 'Status: done')" | jq -r '.hookSpecificOutput.permissionDecisionReason' | grep -c task.sh)" "1"
check "task: the denial has no obsolete top-level decision" "$(run "$(edit "$task" 'Status: draft' 'Status: done')" | jq -r 'has("decision")')" "false"
check "task: a relative path is resolved by cwd" "$(verdict "$(edit agent_plans/p/phase-0-x/F0-01-a.md 'Status: ready' 'Status: done')")" "deny"
check "task: an edit of the body passes" "$(verdict "$(edit "$task" 'body' 'new body')")" "allow"
check "task: promoting a draft to ready passes" "$(verdict "$(edit "$task" 'Status: draft' 'Status: ready')")" "allow"
printf 'Status: in-progress\nType: code\n\n# F0-01\n' > "$tmp/ip.md"
cp "$tmp/ip.md" "$proj/agent_plans/p/phase-0-x/F0-02-b.md"
check "task: promoting in-progress text to ready is denied" "$(verdict "$(edit "$proj/agent_plans/p/phase-0-x/F0-02-b.md" 'Status: draft' 'Status: ready')")" "deny"
check "outside agent_plans/ an edit of Status: passes" "$(verdict "$(edit "$proj/README.md" 'Status: draft' 'Status: done')")" "allow"
check "a phase file is not a task" "$(verdict "$(edit "$proj/agent_plans/p/phase-0-x/PHASE.md" 'Status: draft' 'Status: done')")" "allow"

check "MultiEdit: a Status: chunk is denied" "$(verdict "$(jq -n --arg p "$task" --arg c "$proj" '{tool_name:"MultiEdit",cwd:$c,tool_input:{file_path:$p,edits:[{old_string:"body",new_string:"b"},{old_string:"Status: draft",new_string:"Status: done"}]}}')")" "deny"
check "MultiEdit: chunks in the body pass" "$(verdict "$(jq -n --arg p "$task" --arg c "$proj" '{tool_name:"MultiEdit",cwd:$c,tool_input:{file_path:$p,edits:[{old_string:"body",new_string:"b"}]}}')")" "allow"

check "Write: the same content passes" "$(verdict "$(write "$task" "$(cat "$task")")")" "allow"
check "Write: a changed Status: is denied" "$(verdict "$(write "$task" 'Status: done
Type: code

# F0-01')")" "deny"
check "Write: a changed body passes" "$(verdict "$(write "$task" 'Status: draft
Type: code

# F0-01

other')")" "allow"
check "Write: a draft promoted to ready passes" "$(verdict "$(write "$task" 'Status: ready
Type: code

# F0-01')")" "allow"
check "Write: a new task as done is denied" "$(verdict "$(write "$proj/agent_plans/p/phase-0-x/F0-03-c.md" 'Status: done

# F0-03')")" "deny"
check "Write: a new task as ready passes" "$(verdict "$(write "$proj/agent_plans/p/phase-0-x/F0-03-c.md" 'Status: ready

# F0-03')")" "allow"

check "idea: changing Status: is denied" "$(verdict "$(edit "$idea" 'Status: open' 'Status: closed')")" "deny"
check "idea: changing Open questions: is denied" "$(verdict "$(edit "$idea" 'Open questions: 2' 'Open questions: 1')")" "deny"
check "idea: the denial points to idea.sh" "$(run "$(edit "$idea" 'Status: open' 'Status: closed')" | jq -r '.hookSpecificOutput.permissionDecisionReason' | grep -c idea.sh)" "1"
check "idea: an edit of the body passes" "$(verdict "$(edit "$idea" '# Idea' '# Idea two')")" "allow"
check "idea: Write with another header is denied" "$(verdict "$(write "$idea" 'Status: closed
Open questions: 2

# Idea')")" "deny"
check "idea: a new idea passes" "$(verdict "$(write "$proj/agent_plans/_ideas/new.md" 'Status: open

# New')")" "allow"

# the shell: task.sh and idea.sh run by Bash are not an edit
check "Bash: task.sh claim passes" "$(verdict "$(bash_call 'sh agent_plans/p/task.sh claim F0-01')")" "allow"
check "Bash: idea.sh passes" "$(verdict "$(bash_call 'sh agent_plans/_ideas/idea.sh sync i')")" "allow"
check "Bash: giveup --yes in the conductor passes" "$(verdict "$(bash_call 'sh agent_plans/p/task.sh giveup F0-01 --reason "x y" --yes')")" "allow"
sub_call() { jq -n --arg m "$1" --arg c "$proj" '{tool_name:"Bash",cwd:$c,agent_id:"a1",agent_type:"general-purpose",tool_input:{command:$m}}'; }
check "Bash: giveup --yes in a subagent is denied" "$(verdict "$(sub_call 'sh agent_plans/p/task.sh giveup F0-01 --reason "x y" --yes')")" "deny"
check "Bash: reopen in a subagent is denied" "$(verdict "$(sub_call 'sh agent_plans/p/task.sh reopen F0-01')")" "deny"
check "Bash: the giveup preview in a subagent passes" "$(verdict "$(sub_call 'sh agent_plans/p/task.sh giveup F0-01')")" "allow"
check "Bash: claim in a subagent passes" "$(verdict "$(sub_call 'sh agent_plans/p/task.sh claim F0-01')")" "allow"
tr="$tmp/tr.jsonl"
printf '{"type":"user","message":{"content":"You are a worker of the autopilot of the plan x"}}\n' > "$tr"
tr_call() { jq -n --arg m "$1" --arg c "$proj" --arg t "$2" '{tool_name:"Bash",cwd:$c,transcript_path:$t,tool_input:{command:$m}}'; }
check "Bash: reopen in a session whose transcript opens as a worker is denied" "$(verdict "$(tr_call 'sh agent_plans/p/task.sh reopen F0-01' "$tr")")" "deny"
printf '{"type":"user","message":{"content":"hello"}}\n' > "$tr"
check "Bash: reopen in an ordinary session passes" "$(verdict "$(tr_call 'sh agent_plans/p/task.sh reopen F0-01' "$tr")")" "allow"

# the event Claude Code sends for a Bash call of a background general-purpose subagent, as recorded
real_event() {
  jq -n --arg m "$1" '{session_id:"a3e30b65-d1c9-474c-a1c1-2b6ebad26774",transcript_path:"/home/dev/.claude/projects/-home-dev-projeto/a3e30b65-d1c9-474c-a1c1-2b6ebad26774.jsonl",cwd:"/home/dev/projeto",prompt_id:"5c5fd903-0132-4f6d-97f4-d7628bea5435",permission_mode:"default",agent_id:"a4a1a37cc0288cdec",agent_type:"general-purpose",effort:{level:"medium"},hook_event_name:"PreToolUse",tool_name:"Bash",tool_input:{command:$m,description:"Run the exact giveup command"},tool_use_id:"toolu_01XWjamRqoswxHL8JS5h9wFw"}'
}
check "Bash: the recorded subagent event (giveup --yes; echo) is denied" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05 --reason "probe" --yes; echo EXIT=$?')")" "deny"
check "Bash: giveup --yes followed by && in a subagent is denied" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05 --reason "x y" --yes&&echo ok')")" "deny"
check "Bash: giveup --yes piped in a subagent is denied" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05 --reason "x y" --yes|cat')")" "deny"
check "Bash: giveup --yes in a subshell of a subagent is denied" "$(verdict "$(real_event '(sh agent_plans/p/task.sh giveup F1-05 --reason "x y" --yes)')")" "deny"
check "Bash: a quoted --yes in a subagent is denied" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05 --reason "x y" "--yes"')")" "deny"
check "Bash: a quoted task.sh in a subagent is denied" "$(verdict "$(real_event 'sh "agent_plans/p/task.sh" giveup F1-05 --reason "x y" --yes')")" "deny"
check "Bash: giveup --yes on a continued line in a subagent is denied" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05 \
  --reason "x y" --yes')")" "deny"
check "Bash: reopen followed by ; in a subagent is denied" "$(verdict "$(real_event 'sh agent_plans/p/task.sh reopen F1-05; echo EXIT=$?')")" "deny"
check "Bash: the giveup preview with ; in a subagent passes" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05; echo EXIT=$?')")" "allow"
check "Bash: giveup --yesterday is not --yes" "$(verdict "$(real_event 'sh agent_plans/p/task.sh giveup F1-05 --yesterday')")" "allow"

# inputs that do not serve
check "other tools pass" "$(verdict '{"tool_name":"Read","tool_input":{"file_path":"x"}}')" "allow"
check "empty stdin → silence" "$(printf '' | sh "$hook_sh")" ""
check "stdin that is not JSON → silence, exit code 0" "$(printf 'junk\n' | sh "$hook_sh" 2>&1; printf 'rc=%s' $?)" "rc=0"
check "an allowed call is silent" "$(run "$(edit "$task" 'body' 'x')")" ""

suite_end
