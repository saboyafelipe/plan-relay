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

# An open autopilot run: a task a worker still holds is not the session's to fill in.
notes="$proj/agent_plans/p/notes"
mkdir -p "$notes"
# journal <file name> <preflight mode line> <tasks body> [closing]
journal() {
  {
    printf '# Autopilot — agent_plans/p — 2026-01-01\n\n## Preflight\n- Parallelism: 2\n%s\n\n## Tasks\n%s\n' "$2" "$3"
    [ -z "$4" ] || printf '\n## Closing\n- Progress: 0 of 1 (0 %%) → 0 of 1 (0 %%)\n'
  } > "$notes/$1"
}
sub_mode='- Mode: subagents (no Workflow tool)'
mk in-progress '### 2026-01-01 — session 1 (autopilot)
- Done: x'

journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-01, F0-02 (junior, haiku)'
check "open run launched the task, no entry yet → ends" "$(run)" ""
journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-01 (junior, haiku)

### 00:36 F0-01 - INTERRUPTED
- Done: x'
check "open run already collected the task → block" "$(run | jq -r '.decision')" "block"
journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-01 (junior, haiku)

### 00:36 F0-01 - INTERRUPTED
- Done: x

- 00:38 relaunched F0-01 in resume mode (opus); launched F0-03 (junior, haiku)'
check "relaunched after its entry → ends" "$(run)" ""
journal run-2026-01-01.md "$sub_mode" '- 00:35 relançou F0-01 (sênior, opus)'
check "launch line in pt-BR → ends" "$(run)" ""
journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-02 (junior, haiku)
- 00:36 F0-03 held back while F0-01 runs'
check "a line that names the task without launching it → block" "$(run | jq -r '.decision')" "block"
journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-011 (junior, haiku)'
check "another task whose ID starts with this one → block" "$(run | jq -r '.decision')" "block"
journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-01 (junior, haiku)' closed
check "closed run → block" "$(run | jq -r '.decision')" "block"

journal run-2026-01-01.md "$sub_mode" '- 00:35 launched F0-01 (junior, haiku)'
journal run-2026-01-02.md "$sub_mode" '- 00:35 launched F0-02 (junior, haiku)'
check "only the latest journal counts → block" "$(run | jq -r '.decision')" "block"
journal run-2026-01-02-2.md "$sub_mode" '- 00:35 launched F0-01 (junior, haiku)'
check "the -2 journal of a day is later than the plain one → ends" "$(run)" ""
journal run-2026-01-02-10.md "$sub_mode" '- 00:35 launched F0-02 (junior, haiku)'
check "the -10 journal is later than the -2 → block" "$(run | jq -r '.decision')" "block"
rm -f "$notes"/run-*.md

journal run-2026-01-01.md '- Mode: Workflow (wf_abc) · Review: off · Smoke test: —' '- 00:35 Workflow run started'
check "open Workflow run without the task entry → ends" "$(run)" ""
journal run-2026-01-01.md '- Modo: Workflow (wf_abc) · Revisão: off · Teste de fumaça: —' ''
check "open Workflow run, pt-BR mode line → ends" "$(run)" ""
journal run-2026-01-01.md '- Mode: Workflow (wf_abc)' '### 00:50 F0-01 - BLOCKED
- Done: x'
check "Workflow run with the task entry → block" "$(run | jq -r '.decision')" "block"
journal run-2026-01-01.md '- Mode: Workflow (wf_abc)' '' closed
check "closed Workflow run → block" "$(run | jq -r '.decision')" "block"
rm -f "$notes"/run-*.md
check "no journal → block" "$(run | jq -r '.decision')" "block"

check "empty stdin → silence" "$(printf '' | sh "$hook_sh")" ""
check "stdin that is not JSON → silence, exit code 0" "$(printf 'junk\n' | sh "$hook_sh" 2>&1; printf 'rc=%s' $?)" "rc=0"

suite_end
