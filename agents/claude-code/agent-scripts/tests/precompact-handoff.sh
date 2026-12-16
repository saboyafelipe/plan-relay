#!/bin/sh
# Tests precompact-handoff.sh, the plugin's PreCompact hook (also run on SessionStart "compact").
# All the state lives in a temporary folder; nothing is read from or written to the real $HOME.
# Usage: sh agents/claude-code/agent-scripts/tests/precompact-handoff.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
hook_sh="$scripts/precompact-handoff.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/precompact-handoff.sh 60 jq
HOME="$tmp/home"; export HOME
mkdir -p "$HOME"
unset CLAUDE_PLUGIN_DATA CLAUDE_PROJECT_DIR XDG_STATE_HOME

printf '%s\n' "precompact-handoff.sh"

proj="$tmp/proj"
mkdir -p "$proj/agent_plans/p/phase-1-x" "$proj/agent_plans/_ideas"
task="$proj/agent_plans/p/phase-1-x/F1-02-a.md"
idea="$proj/agent_plans/_ideas/an-idea.md"
noplan="$tmp/noplan"; mkdir -p "$noplan"
data="$tmp/data"
# mk <status> <log body>
mk() { printf 'Status: %s\nType: code\n\n# F1-02\n\n## Log\n\n%s\n\n## Other\n\n- Next step: not in the log\n' "$1" "$2" > "$task"; }
pre() { printf '{"session_id":"s1","cwd":"%s","hook_event_name":"PreCompact","trigger":"auto","custom_instructions":null}\n' "${1:-$proj}" | sh "$hook_sh" --data "$data"; }
start() { printf '{"session_id":"s1","cwd":"%s","hook_event_name":"SessionStart","source":"%s"}\n' "$proj" "${1:-compact}" | sh "$hook_sh" --data "$data"; }

mk in-progress '### 2026-01-01 — session 1
- Next step: old step
### 2026-01-02 — session 2
- Done: x
- Next step: run the build and fix case Y'
out=$(pre)
check "PreCompact with a task in progress → names the task" "$(printf '%s\n' "$out" | grep -c 'task F1-02')" "1"
check "PreCompact: says where (the task path)" "$(printf '%s\n' "$out" | grep -c 'agent_plans/p/phase-1-x/F1-02-a.md')" "1"
check "PreCompact: the last Next step of the last entry" "$(printf '%s\n' "$out" | grep -c 'last Next step: run the build and fix case Y')" "1"
check "PreCompact: not an older entry nor another section" "$(printf '%s\n' "$out" | grep -c -e 'old step' -e 'not in the log')" "0"
check "PreCompact: plain text for the summary, not JSON" "$(printf '%s\n' "$out" | jq -e . >/dev/null 2>&1 && printf json || printf text)" "text"
check "PreCompact: never blocks" "$(printf '%s\n' "$out" | grep -c -e '"decision"' -e 'block')" "0"
check "PreCompact: cites the handoff skill through the prefix placeholder" "$(printf '%s\n' "$out" | grep -c '{{AGENT_PLUGIN_SKILL_PREFIX}}handoff')" "1"
check "PreCompact: under the 10 000 character ceiling" "$([ "$(printf '%s' "$out" | wc -c)" -lt 10000 ] && printf yes)" "yes"
check "PreCompact: leaves the mark that silences context-hook.sh" "$(ls "$data")" "context-s1-precompact"

mk in-progress '### 2026-01-01 — session 1
- Done: x'
check "task without Next step → says none was recorded" "$(pre | grep -c 'no Next step recorded yet')" "1"

s=$(start)
check "SessionStart compact → additionalContext" "$(printf '%s\n' "$s" | jq -r '.hookSpecificOutput.hookEventName')" "SessionStart"
check "SessionStart compact: names the task path" "$(printf '%s\n' "$s" | jq -r '.hookSpecificOutput.additionalContext' | grep -c 'agent_plans/p/phase-1-x/F1-02-a.md')" "1"
check "SessionStart startup → silence" "$(start startup)" ""
check "SessionStart resume → silence" "$(start resume)" ""

mk 'done' '### 2026-01-01 — session 1
- Next step: —'
rm -rf "$data"
check "nothing in progress → empty output" "$(pre)" ""
check "nothing in progress → nothing written" "$(ls "$data" 2>/dev/null)" ""
check "nothing in progress, SessionStart compact → silence" "$(start)" ""

printf 'Status: refining\nOpen questions: 2\n\n# An idea\n\nBody.\n' > "$idea"
out=$(pre)
check "an idea in refining → names the idea file" "$(printf '%s\n' "$out" | grep -c 'idea agent_plans/_ideas/an-idea.md (refining)')" "1"
check "an idea in refining → points to its Handoff section" "$(printf '%s\n' "$out" | grep -c '## Handoff')" "2"
printf 'Status: mapped\n\n# An idea\n' > "$idea"
check "a mapped idea → silence" "$(pre)" ""

check "outside a project with agent_plans/ → silence" "$(pre "$noplan")" ""
check "CLAUDE_PROJECT_DIR without agent_plans/ → silence" "$(printf '{"hook_event_name":"PreCompact"}\n' | CLAUDE_PROJECT_DIR="$noplan" sh "$hook_sh" --data "$data")" ""
mk in-progress '### 2026-01-01 — session 1
- Next step: go'
check "cwd without plans, CLAUDE_PROJECT_DIR with them → names the task" "$(printf '{"hook_event_name":"PreCompact","cwd":"%s"}\n' "$noplan" | CLAUDE_PROJECT_DIR="$proj" sh "$hook_sh" --data "$data" | grep -c 'task F1-02')" "1"
check "another event → silence" "$(printf '{"hook_event_name":"Stop","cwd":"%s"}\n' "$proj" | sh "$hook_sh" --data "$data")" ""
check "empty stdin → silence" "$(sh "$hook_sh" --data "$data" </dev/null)" ""

# more than 20 items: capped, with a line that says how many were left out
i=1
while [ "$i" -le 25 ]; do
  printf 'Status: in-progress\n\n# F1-%s\n\n## Log\n\n### d\n- Next step: go\n' "$i" > "$proj/agent_plans/p/phase-1-x/F1-$((i + 10))-b.md"
  i=$((i + 1))
done
out=$(pre)
check "more than 20 in progress → 20 lines and a remainder" "$(printf '%s\n' "$out" | grep -c '^- task ')" "20"
check "the remainder line counts the rest" "$(printf '%s\n' "$out" | grep -c 'and 6 more')" "1"

suite_end
