#!/bin/sh
# Tests stop-check-next-step.sh, the plugin's Stop hook.
# Usage: sh agents/claude-code/agent-scripts/tests/stop-check-next-step.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
hook_sh="$scripts/stop-check-next-step.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/stop-check-next-step.sh 60 jq
unset CLAUDE_PROJECT_DIR

printf '%s\n' "stop-check-next-step.sh"

proj="$tmp/proj"
mkdir -p "$proj/agent_plans/p/phase-0-x"
task="$proj/agent_plans/p/phase-0-x/F0-01-a.md"
# task <status> <log body>
mk() { printf 'Status: %s\n\n# F0-01\n\n## Log\n\n%s\n' "$1" "$2" > "$task"; }
input() { printf '{"session_id":"s","cwd":"%s","hook_event_name":"Stop","stop_hook_active":%s,"last_assistant_message":"x"}\n' "$1" "${2:-false}"; }
run() { input "${1:-$proj}" "${2:-false}" | sh "$hook_sh"; }

mk in-progress '### 2026-01-01 — session 1
- Done: x'
check "in-progress without Next step → block" "$(run | jq -r '.decision')" "block"
check "the reason names the task" "$(run | jq -r '.reason' | grep -c F0-01)" "1"
check "the reason says what is missing" "$(run | jq -r '.reason' | grep -c 'Next step:')" "1"
check "no obsolete continue decision" "$(run | jq -r 'has("continue")')" "false"
check "stop_hook_active true → ends, no loop" "$(run "$proj" true)" ""

mk in-progress '### 2026-01-01 — session 1
- Next step:'
check "an empty Next step still blocks" "$(run | jq -r '.decision')" "block"
mk in-progress '### 2026-01-01 — session 1
- Next step: run the build'
check "with Next step → ends" "$(run)" ""
mk in-progress ''
check "in-progress without any log entry → block" "$(run | jq -r '.decision')" "block"
mk 'done' '### 2026-01-01 — session 1
- Done: x'
check "no in-progress task → ends" "$(run)" ""
mk in-progress '### 2026-01-01 — session 1
- Next step: a

### 2026-01-02 — session 2
- Done: y'
check "a Next step of an older entry does not count" "$(run | jq -r '.decision')" "block"

mkdir -p "$tmp/noplan"
check "no agent_plans/ → ends" "$(run "$tmp/noplan")" ""
mk in-progress 'x'
check "no cwd, CLAUDE_PROJECT_DIR with the plan → block" "$(printf '{"stop_hook_active":false}\n' | CLAUDE_PROJECT_DIR="$proj" sh "$hook_sh" | jq -r '.decision')" "block"

check "empty stdin → silence" "$(printf '' | sh "$hook_sh")" ""
check "stdin that is not JSON → silence, exit code 0" "$(printf 'junk\n' | sh "$hook_sh" 2>&1; printf 'rc=%s' $?)" "rc=0"

suite_end
