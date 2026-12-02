#!/bin/sh
# Tests the Antigravity adapter scripts:
#   - agents/antigravity/agent-scripts/plugin-path.sh
#   - agents/antigravity/agent-scripts/check-agent.sh via core/scripts/check.sh --json
# Usage: sh agents/antigravity/agent-scripts/tests/antigravity.sh
# Needs jq and git. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
adapter=$(dirname "$scripts")
root=$(cd "$adapter/../.." && pwd) || exit 2
# shellcheck source=tools/tests/lib.sh
. "$root/tools/tests/lib.sh"
suite_start agents/antigravity/agent-scripts/tests/antigravity.sh 90 jq git
jq=$(command -v jq)

hook_sh="$scripts/plugin-path.sh"
hooks_json="$adapter/hooks.json"

bin() {
  d=$1; shift
  mkdir -p "$d"
  for t in "$@"; do
    r=$(tool_path "$t") || { printf '%s\n' "tool missing for the test: $t" >&2; exit 1; }
    ln -sf "$r" "$d/$t"
  done
}
base() { bin "$1" sh uname sed awk; }

extract_root_msg() {
  printf '%s' "$1" | "$jq" -r '.injectSteps[0].systemMessage.systemMessage' 2>/dev/null
}

printf '%s\n' "plugin-path.sh"

out=$(printf '{"workspacePaths":["/tmp"]}\n' | PLUGIN_ROOT=/home/dev/plug sh "$hook_sh" 2>"$tmp/hook.err")
rc=$?
check "with PLUGIN_ROOT and workspacePaths: exit 0" "$rc" "0"
check "with PLUGIN_ROOT and workspacePaths: injectSteps message" "$(extract_root_msg "$out")" "plan-relay plugin root: /home/dev/plug"
check "with PLUGIN_ROOT and workspacePaths: nothing on stderr" "$(cat "$tmp/hook.err")" ""

out=$(printf '{}\n' | env -i HOME="$tmp/home" PATH="$PATH" sh "$hook_sh" 2>"$tmp/hook.err")
rc=$?
check "without PLUGIN_ROOT and without workspacePaths: exit 0" "$rc" "0"
check "without PLUGIN_ROOT: falls back to adapter folder" "$(extract_root_msg "$out")" "plan-relay plugin root: $adapter"
check "without PLUGIN_ROOT: nothing on stderr" "$(cat "$tmp/hook.err")" ""

out=$(printf '{"workspacePaths":["/tmp"],"cwd":"/tmp"}\n' | PLUGIN_ROOT='/home/dev/a "b" c\d' sh "$hook_sh" 2>"$tmp/hook.err")
check "quotes, space and backslash in PLUGIN_ROOT stay valid JSON" "$(extract_root_msg "$out")" 'plan-relay plugin root: /home/dev/a "b" c\d'

out=$(printf '' | PLUGIN_ROOT=/x sh "$hook_sh" 2>"$tmp/hook.err")
check "empty stdin with PLUGIN_ROOT" "$(extract_root_msg "$out")" "plan-relay plugin root: /x"

ws_data="$tmp/plugin-data"
ws_one="$tmp/ws-one"
ws_two="$tmp/ws-two"
mkdir -p "$ws_one" "$ws_two" || exit 2
out=$(printf '{"workspacePaths":["%s"]}\n' "$ws_one" | PLUGIN_ROOT=/plug PLUGIN_DATA="$ws_data" sh "$hook_sh" 2>"$tmp/hook.err")
check "PLUGIN_DATA + workspacePaths: exit and injectSteps ok" "$? $(extract_root_msg "$out")" "0 plan-relay plugin root: /plug"
check "PLUGIN_DATA + workspacePaths: writes workspace.json active and recent" "$("$jq" -c . "$ws_data/workspace.json" 2>/dev/null)" "{\"active\":\"$ws_one\",\"recent\":[\"$ws_one\"]}"

out=$(printf '{"workspacePaths":["/nonexistent/path/xyz"],"cwd":"%s"}\n' "$ws_two" | PLUGIN_ROOT=/plug PLUGIN_DATA="$ws_data" sh "$hook_sh" 2>"$tmp/hook.err")
check "PLUGIN_DATA + cwd fallback: updates active and prepends recent" "$("$jq" -c . "$ws_data/workspace.json" 2>/dev/null)" "{\"active\":\"$ws_two\",\"recent\":[\"$ws_two\",\"$ws_one\"]}"

out=$(printf '{"workspacePaths":["%s"]}\n' "$ws_one" | PLUGIN_ROOT=/plug PLUGIN_DATA="$ws_data" sh "$hook_sh" 2>"$tmp/hook.err")
check "PLUGIN_DATA + repeat workspace: deduplicates and moves to front" "$("$jq" -c . "$ws_data/workspace.json" 2>/dev/null)" "{\"active\":\"$ws_one\",\"recent\":[\"$ws_one\",\"$ws_two\"]}"

nojq_hook="$tmp/nojq-hook"; base "$nojq_hook"
out=$(printf '{"workspacePaths":["%s"]}\n' "$ws_two" | env -i HOME="$tmp/home" PATH="$nojq_hook" PLUGIN_ROOT=/plug PLUGIN_DATA="$tmp/nojq-data" sh "$hook_sh" 2>"$tmp/hook.err")
rc=$?
check "without jq + PLUGIN_DATA: still exits 0 without stderr" "$rc $(cat "$tmp/hook.err")" "0 "

check "hooks.json runs ./scripts/plugin-path.sh on SessionStart" "$("$jq" -r '."plan-relay-root".SessionStart[0].command' "$hooks_json")" "sh ./scripts/plugin-path.sh"

printf '%s\n' "check-agent.sh via core/scripts/check.sh"

pkg="$tmp/package"
mkdir -p "$pkg/scripts" || exit 2
cp "$root/core/scripts/check.sh" "$scripts/check-agent.sh" "$pkg/scripts/" || exit 2
check_sh="$pkg/scripts/check.sh"

run_check() {
  p=$1; shift
  env -i HOME="$tmp/home" PATH="$p" sh "$check_sh" "$@" > "$tmp/out" 2>"$tmp/err"
  rc=$?
}
run_check_ls() {
  p=$1; addr=$2; shift 2
  env -i HOME="$tmp/home" PATH="$p" ANTIGRAVITY_LS_ADDRESS="$addr" sh "$check_sh" "$@" > "$tmp/out" 2>"$tmp/err"
  rc=$?
}
field() { "$jq" -r "$1" "$tmp/out" 2>/dev/null; }
status_of() { field ".checks[] | select(.id == \"$1\") | .status"; }
required_of() { field ".checks[] | select(.id == \"$1\") | .required"; }
detail_of() { field ".checks[] | select(.id == \"$1\") | .detail"; }
valid_json() { if "$jq" -e 'has("ok") and has("checks")' "$tmp/out" >/dev/null 2>&1; then printf yes; else printf no; fi; }

full="$tmp/full"; base "$full"; bin "$full" jq git
nojq="$tmp/nojq"; base "$nojq"; bin "$nojq" git

run_check "$full" --json
check "missing manifest and dist: valid JSON and exit 0" "$(valid_json) $rc $(field .ok)" "yes 0 true"
check "missing manifest and dist: expected check ids" "$(field '[.checks[].id] | join(" ")')" "jq git os shell plugin mcp-app agent-runtime"
check "missing plugin.json -> plugin missing (optional)" "$(status_of plugin) $(required_of plugin)" "missing false"
check "missing dist bundle -> mcp-app warning (optional)" "$(status_of mcp-app) $(required_of mcp-app)" "warning false"
check "local session without ANTIGRAVITY_LS_ADDRESS -> agent-runtime ok" "$(status_of agent-runtime)" "ok"
check "nothing on stderr" "$(cat "$tmp/err")" ""

printf '{\n  "name": "plan-relay",\n  "version": "0.2.3"\n}\n' > "$pkg/plugin.json"
mkdir -p "$pkg/dist" || exit 2
printf '// server\n' > "$pkg/dist/server.mjs"
run_check "$full" --json
check "partial dist (missing panel.html) -> mcp-app warning" "$(status_of plugin) $(status_of mcp-app)" "ok warning"

printf '<html></html>\n' > "$pkg/dist/panel.html"
run_check "$full" --json
check "manifest + full dist -> plugin ok with version, mcp-app ok" "$(status_of plugin) $(status_of mcp-app) $(detail_of plugin | grep -c 'plan-relay 0\.2\.3')" "ok ok 1"

run_check_ls "$full" "127.0.0.1:4321" --json
check "with ANTIGRAVITY_LS_ADDRESS -> agent-runtime ok with address" "$(status_of agent-runtime) $(detail_of agent-runtime | grep -c '127\.0\.0\.1:4321')" "ok 1"

run_check "$nojq" --json
check "without jq: exit 1, ok false, valid JSON, agent checks present" "$rc $(field .ok) $(valid_json) $(status_of plugin)" "1 false yes ok"

run_check "$full"
check "text mode: exit 0 and 7 check lines" "$rc $(grep -c -E '^ *(ok|missing|warning|unknown) ' "$tmp/out")" "0 7"

mkdir -p "$tmp/pkg-x/scripts" || exit 2
sed "s/^language='{{PACKAGE_LANGUAGE}}'\$/language='x-test'/" "$root/core/scripts/check.sh" > "$tmp/pkg-x/scripts/check.sh"
cp "$scripts/check-agent.sh" "$tmp/pkg-x/scripts/" || exit 2
checkx="$tmp/pkg-x/scripts/check.sh"
out=$(env -i HOME="$tmp/home" PATH="$full" sh "$checkx" --json 2>"$tmp/x.err")
rc=$?
check "x-test missing manifest/dist/local -> plugin, mcp-app, agent-runtime details from table" \
  "$rc:$(printf '%s' "$out" | "$jq" -r '[.checks[] | select(.id == "plugin" or .id == "mcp-app" or .id == "agent-runtime") | (.detail | split(" ")[0])] | join(" ")'):$(cat "$tmp/x.err")" \
  "0:x-test:agentcheck.manifestMissing x-test:agentcheck.mcpAppMissing x-test:agentcheck.runtimeLocal:"
printf '{\n  "name": "plan-relay",\n  "version": "0.1.0"\n}\n' > "$tmp/pkg-x/plugin.json"
mkdir -p "$tmp/pkg-x/dist" || exit 2
printf '// s\n' > "$tmp/pkg-x/dist/server.mjs"
printf '<html></html>\n' > "$tmp/pkg-x/dist/panel.html"
out=$(env -i HOME="$tmp/home" PATH="$full" ANTIGRAVITY_LS_ADDRESS="127.0.0.1:4321" sh "$checkx" --json 2>"$tmp/x.err")
rc=$?
check "x-test ready dist + LS address -> mcp-app and agent-runtime details from table" \
  "$rc:$(printf '%s' "$out" | "$jq" -r '[.checks[] | select(.id == "mcp-app" or .id == "agent-runtime") | (.detail | split(" ")[0])] | join(" ")')" \
  "0:x-test:agentcheck.mcpAppReady x-test:agentcheck.runtimeActive"

printf '%s\n' "hooks.json schema"

check "hooks.json is valid JSON" "$("$jq" -e 'type == "object"' "$hooks_json" >/dev/null 2>&1 && printf yes || printf no)" "yes"
check "hooks.json has PreToolUse groups with matcher and hooks" "$("$jq" -r '[."plan-relay-guardrails".PreToolUse[]? | select((.matcher | type == "string") and (.hooks | type == "array") and (.hooks[0].command == "sh ./scripts/guard-task-status.sh"))] | length' "$hooks_json")" "6"
check "hooks.json PreToolUse covers write_file, edit_file, write_to_file, replace_file_content, multi_replace_file_content, run_command" "$("$jq" -r '[."plan-relay-guardrails".PreToolUse[]?.matcher] | join(" ")' "$hooks_json")" "write_file edit_file write_to_file replace_file_content multi_replace_file_content run_command"
check "hooks.json has flat Stop handler running stop-check-next-step.sh" "$("$jq" -r '."plan-relay-guardrails".Stop | (type == "array" and .[0].command == "sh ./scripts/stop-check-next-step.sh" and (.[0] | has("matcher") | not))' "$hooks_json")" "true"

printf '%s\n' "guard-task-status.sh (PreToolUse)"

guard_sh="$scripts/guard-task-status.sh"
guard_ws="$tmp/guard-ws"
task_dir="$guard_ws/agent_plans/demo/phase-1-core"
mkdir -p "$task_dir" || exit 2
cat > "$task_dir/F1-01-setup.md" << 'EOF'
Status: in-progress
Started: 2026-12-02T15:00Z
Type: code
Track: core

# F1-01 - Setup

## Done when
- [ ] First check

## Log

### 2026-12-02 — session 1
- Feito: started
- Next step: finish setup
EOF

run_guard() {
  out=$(printf '%s\n' "$1" | sh "$guard_sh" 2>"$tmp/guard.err")
  rc=$?
}
guard_decision() { printf '%s' "$out" | "$jq" -r '.decision // "pass"' 2>/dev/null; }
guard_reason() { printf '%s' "$out" | "$jq" -r '.reason // ""' 2>/dev/null; }
jq_edit() {
  # shellcheck disable=SC2016 # jq variables ($p, $t, $r), not shell expansion
  "$jq" -nc --arg n "$1" --arg p "$2" --arg t "$3" --arg r "$4" '
    if $n == "edit_file" then {toolCall:{name:$n,args:{Path:$p,Target:$t,Replacement:$r}}}
    else {toolCall:{name:$n,args:{TargetFile:$p,TargetContent:$t,ReplacementContent:$r}}} end
  '
}
jq_write() {
  # shellcheck disable=SC2016 # jq variables ($p, $c, $ow), not shell expansion
  "$jq" -nc --arg n "$1" --arg p "$2" --arg c "$3" --argjson ow "$4" '
    if $n == "write_file" then {toolCall:{name:$n,args:{Path:$p,Overwrite:$ow,Content:$c}}}
    else {toolCall:{name:$n,args:{TargetFile:$p,Overwrite:$ow,CodeContent:$c}}} end
  '
}
jq_cmd() {
  # shellcheck disable=SC2016 # jq variables ($c, $in, $tx), not shell expansion
  "$jq" -nc --arg c "$1" --arg in "$2" --arg tx "$3" '{toolCall:{name:"run_command",args:{CommandLine:$c}},lastUserInput:$in,transcriptPath:$tx}'
}
jq_stop() {
  # shellcheck disable=SC2016 # jq variables ($tr, $ca, $ws, $cwd), not shell expansion
  "$jq" -nc --arg tr "$1" --argjson ca "$2" --arg ws "$3" --arg cwd "$4" '{terminationReason:$tr,continuationActive:$ca,workspacePaths:[$ws],cwd:$cwd}'
}

nojq_guard="$tmp/nojq-guard"; base "$nojq_guard"; bin "$nojq_guard" grep
out=$(printf '{"toolCall":{"name":"edit_file","args":{"Path":"%s","Target":"Status: in-progress","Replacement":"Status: done"}}}\n' "$task_dir/F1-01-setup.md" | env -i HOME="$tmp/home" PATH="$nojq_guard" sh "$guard_sh" 2>"$tmp/guard.err")
rc=$?
check "guard without jq: exit 0, {\"decision\":\"allow\"} and empty stderr" "$rc $out $(cat "$tmp/guard.err")" "0 {\"decision\":\"allow\"} "

run_guard ""
check "guard empty stdin: exit 0 and {\"decision\":\"allow\"}" "$rc $out $(cat "$tmp/guard.err")" "0 {\"decision\":\"allow\"} "

run_guard "$(jq_edit edit_file "$task_dir/F1-01-setup.md" "Status: in-progress" "Status: done")"
check "edit_file changing Status: -> deny" "$rc $(guard_decision)" "0 deny"
check "edit_file deny reason mentions task.sh" "$(guard_reason | grep -c 'task\.sh')" "1"

run_guard "$(jq_edit edit_file "agent_plans/demo/phase-1-core/F1-01-setup.md" "Status: in-progress
Type: code" "Status: done
Type: code")"
check "edit_file multiline touching Status: -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_edit edit_file "$task_dir/F1-01-setup.md" "- [ ] First check" "- [x] First check")"
check "edit_file updating Done when -> allowed ({\"decision\":\"allow\"})" "$rc $out $(cat "$tmp/guard.err")" "0 {\"decision\":\"allow\"} "

run_guard "$(jq_edit edit_file "$task_dir/F1-01-setup.md" "- Next step: finish setup" "- Next step: run tests")"
check "edit_file updating ## Log -> allowed ({\"decision\":\"allow\"})" "$rc $out $(cat "$tmp/guard.err")" "0 {\"decision\":\"allow\"} "

run_guard "$(jq_edit edit_file "$task_dir/PHASE.md" "Status: draft" "Status: ready")"
check "edit_file on PHASE.md (not F*.md) -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_write write_file "$task_dir/F1-01-setup.md" "Status: done
# F1-01 - Setup
" true)"
check "write_file changing existing Status: -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_write write_file "$task_dir/F1-01-setup.md" "Status: in-progress
# F1-01 - Setup

## Log
" true)"
check "write_file keeping existing Status: unchanged -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_write write_file "$task_dir/F1-02-new.md" "Status: done
# F1-02 - New
" false)"
check "write_file new task directly as done -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_write write_file "$task_dir/F1-01.1-sub.md" "Status: ready
# F1-01.1 - Sub
" false)"
check "write_file new subtask with Status: ready -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_write write_to_file "$task_dir/F1-01-setup.md" "Status: done
# F1-01
" true)"
check "write_to_file changing Status: -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_edit replace_file_content "$task_dir/F1-01-setup.md" "Status: in-progress" "Status: done")"
check "replace_file_content changing Status: -> deny" "$rc $(guard_decision)" "0 deny"

# shellcheck disable=SC2016 # jq variable ($p), not shell expansion
p_multi_deny=$("$jq" -nc --arg p "$task_dir/F1-01-setup.md" '{toolCall:{name:"multi_replace_file_content",args:{TargetFile:$p,ReplacementChunks:[{TargetContent:"- [ ] First check",ReplacementContent:"- [x] First check"},{TargetContent:"Status: in-progress",ReplacementContent:"Status: done"}]}}}')
run_guard "$p_multi_deny"
check "multi_replace_file_content touching Status: -> deny" "$rc $(guard_decision)" "0 deny"

# shellcheck disable=SC2016 # jq variable ($p), not shell expansion
p_multi_allow=$("$jq" -nc --arg p "$task_dir/F1-01-setup.md" '{toolCall:{name:"multi_replace_file_content",args:{TargetFile:$p,ReplacementChunks:[{TargetContent:"- [ ] First check",ReplacementContent:"- [x] First check"},{TargetContent:"- Feito: started",ReplacementContent:"- Feito: done"}]}}}')
run_guard "$p_multi_allow"
check "multi_replace_file_content body/log only -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

cat > "$task_dir/F1-03-draft.md" << 'EOF'
Status: draft
Type: code
Track: core

# F1-03 - Draft task

## Log
EOF

run_guard "$(jq_edit edit_file "$task_dir/F1-03-draft.md" "Status: draft
Type: code" "Status: ready
Type: code")"
check "edit_file promoting draft -> ready -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_edit edit_file "$task_dir/F1-03-draft.md" "Status: draft" "Status: in-progress")"
check "edit_file changing draft -> in-progress -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_edit edit_file "$task_dir/F1-01-setup.md" "Status: draft" "Status: ready")"
check "edit_file claiming draft -> ready on non-draft file -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_write write_file "$task_dir/F1-03-draft.md" "Status: ready
Type: code

# F1-03 - Draft task
" true)"
check "write_file promoting draft -> ready -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_write write_file "$task_dir/F1-03-draft.md" "Status: done
# F1-03 - Draft task
" true)"
check "write_file changing draft -> done -> deny" "$rc $(guard_decision)" "0 deny"

# shellcheck disable=SC2016 # jq variable ($p), not shell expansion
p_multi_promote=$("$jq" -nc --arg p "$task_dir/F1-03-draft.md" '{toolCall:{name:"multi_replace_file_content",args:{TargetFile:$p,ReplacementChunks:[{TargetContent:"Status: draft",ReplacementContent:"Status: ready"},{TargetContent:"## Log",ReplacementContent:"## Done when\n- [ ] Added\n\n## Log"}]}}}')
run_guard "$p_multi_promote"
check "multi_replace_file_content promoting draft -> ready -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

worker_transcript="$tmp/worker-transcript.jsonl"
printf '{"step_index":1,"source":"SYSTEM","type":"SYSTEM_MESSAGE","content":"Você é um trabalhador do piloto automático do plano demo."}\n' > "$worker_transcript"
owner_transcript="$tmp/owner-transcript.jsonl"
printf '{"step_index":1,"source":"USER","type":"USER_INPUT","content":"Please give up F1-01"}\n' > "$owner_transcript"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh giveup F1-01 --reason "not needed" --yes' "Você é um trabalhador do piloto automático do plano demo." "")"
check "run_command giveup --yes with worker lastUserInput -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh giveup F1-01 --yes --reason "not needed"' "" "$worker_transcript")"
check "run_command giveup --yes with worker transcript -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh reopen F1-01' "" "$worker_transcript")"
check "run_command reopen in worker context -> deny" "$rc $(guard_decision)" "0 deny"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh giveup F1-01 --json' "" "$worker_transcript")"
check "run_command giveup --json preview in worker context -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh close F1-01' "" "$worker_transcript")"
check "run_command close in worker context -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh giveup F1-01 --reason "owner decision" --yes' "Please give up F1-01" "$owner_transcript")"
check "run_command giveup --yes in owner context -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

run_guard "$(jq_cmd 'sh agent_plans/demo/task.sh reopen F1-01' "Reopen F1-01" "$owner_transcript")"
check "run_command reopen in owner context -> allowed ({\"decision\":\"allow\"})" "$rc $out" "0 {\"decision\":\"allow\"}"

printf '%s\n' "stop-check-next-step.sh (Stop)"

stop_sh="$scripts/stop-check-next-step.sh"
stop_ws="$tmp/stop-ws"
stop_tasks="$stop_ws/agent_plans/demo/phase-1-core"
mkdir -p "$stop_tasks" || exit 2

run_stop() {
  out=$(printf '%s\n' "$1" | sh "$stop_sh" 2>"$tmp/stop.err")
  rc=$?
}
stop_decision() { printf '%s' "$out" | "$jq" -r '.decision // "pass"' 2>/dev/null; }
stop_reason() { printf '%s' "$out" | "$jq" -r '.reason // ""' 2>/dev/null; }

cat > "$stop_tasks/F1-01-missing.md" << 'EOF'
Status: in-progress
Type: code

# F1-01 - Missing next step

## Log

### 2026-12-01 — session 1
- Feito: part 1
- Next step: start part 2

### 2026-12-02 — session 2
- Feito: started part 2
EOF

out=$(printf '{"terminationReason":"NO_TOOL_CALL","continuationActive":false,"workspacePaths":["%s"]}\n' "$stop_ws" | env -i HOME="$tmp/home" PATH="$nojq_guard" sh "$stop_sh" 2>"$tmp/stop.err")
rc=$?
check "stop without jq: exit 0, {} and empty stderr" "$rc $out $(cat "$tmp/stop.err")" "0 {} "

p_stop_missing=$(jq_stop NO_TOOL_CALL false "$stop_ws" "$stop_ws")
run_stop "$p_stop_missing"
check "stop with in-progress task missing Next step after last ### -> continue" "$rc $(stop_decision)" "0 continue"
check "stop continue reason names F1-01" "$(stop_reason | grep -c 'F1-01')" "1"

run_stop "$(jq_stop NO_TOOL_CALL true "$stop_ws" "$stop_ws")"
check "stop with continuationActive true -> {} (no loop)" "$rc $out $(cat "$tmp/stop.err")" "0 {} "

# shellcheck disable=SC2016 # jq variables ($ws, $cwd), not shell expansion
p_stop_bg_wait=$("$jq" -nc --arg ws "$stop_ws" --arg cwd "$stop_ws" '{terminationReason:"NO_TOOL_CALL",continuationActive:false,fullyIdle:false,workspacePaths:[$ws],cwd:$cwd}')
run_stop "$p_stop_bg_wait"
check "stop with fullyIdle false (waiting on background subagents) -> {}" "$rc $out $(cat "$tmp/stop.err")" "0 {} "

# shellcheck disable=SC2016 # jq variables ($ws, $cwd), not shell expansion
p_stop_exec1=$("$jq" -nc --arg ws "$stop_ws" --arg cwd "$stop_ws" '{terminationReason:"NO_TOOL_CALL",continuationActive:false,executionNum:1,fullyIdle:true,workspacePaths:[$ws],cwd:$cwd}')
run_stop "$p_stop_exec1"
check "stop with executionNum > 0 -> {} (no loop)" "$rc $out $(cat "$tmp/stop.err")" "0 {} "

# shellcheck disable=SC2016 # jq variables ($ws, $cwd), not shell expansion
p_stop_idle_true=$("$jq" -nc --arg ws "$stop_ws" --arg cwd "$stop_ws" '{terminationReason:"NO_TOOL_CALL",continuationActive:false,executionNum:0,fullyIdle:true,workspacePaths:[$ws],cwd:$cwd}')
run_stop "$p_stop_idle_true"
check "stop with fullyIdle true and executionNum 0 -> continue" "$rc $(stop_decision)" "0 continue"

run_stop "$(jq_stop USER_CANCELED false "$stop_ws" "$stop_ws")"
check "stop with USER_CANCELED -> {}" "$rc $out" "0 {}"

run_stop "$(jq_stop ERROR false "$stop_ws" "$stop_ws")"
check "stop with ERROR -> {}" "$rc $out" "0 {}"

run_stop "$(jq_stop NO_TOOL_CALL false "/nonexistent/ws" "$stop_ws")"
check "stop falls back to cwd when workspacePaths[0] missing -> continue" "$rc $(stop_decision)" "0 continue"

cat > "$stop_tasks/F1-01-missing.md" << 'EOF'
Status: in-progress
Type: code

# F1-01 - Ellipsis placeholder

## Log

### 2026-12-02 — session 2
- Feito: started part 2
- Next step: …
EOF
run_stop "$p_stop_missing"
check "stop treats ellipsis placeholder as empty -> continue" "$rc $(stop_decision)" "0 continue"

cat > "$stop_tasks/F1-01-missing.md" << 'EOF'
Status: in-progress
Type: code

# F1-01 - Filled next step

## Log

### 2026-12-02 — session 2
- Feito: started part 2
- Next step: Run integration tests
EOF
cat > "$stop_tasks/F1-02-done.md" << 'EOF'
Status: done
Type: code

# F1-02 - Already done

## Log
EOF
run_stop "$p_stop_missing"
check "stop with filled Next step and done task without Log -> {} (allow stop)" "$rc $out $(cat "$tmp/stop.err")" "0 {} "

empty_ws="$tmp/empty-ws"
mkdir -p "$empty_ws" || exit 2
run_stop "$(jq_stop NO_TOOL_CALL false "$empty_ws" "$empty_ws")"
check "stop in workspace without agent_plans/ -> {}" "$rc $out" "0 {}"

printf '%s\n' "run skill (Workspace: share and literal commands)"

run_skill="$adapter/skills/run/SKILL.md"
run_worker="$adapter/skills/run/WORKER.md"
run_journal="$adapter/skills/run/JOURNAL.md"

has_match() { grep -q -F -- "$2" "$1" 2>/dev/null && printf yes || printf no; }

check "run skill offers inherit (Recommended) and share in preflight" "$(has_match "$run_skill" 'inherit (Recommended)')" "yes"
check "run skill documents git preconditions for share" "$(has_match "$run_skill" 'git check-ignore -q')" "yes"
check "run skill handles older journals without Workspace: on resume" "$(grep -F 'Workspace:' "$run_skill" | grep -q 'inherit' && printf yes || printf no)" "yes"
check "run skill picks available tasks regardless of Repos in share mode" "$(grep -F 'available' "$run_skill" | grep -q 'Repos:' && printf yes || printf no)" "yes"
check "run skill commits task claim before launching share worker" "$(grep -F 'task.sh claim' "$run_skill" | grep -q 'share' && printf yes || printf no)" "yes"
check "run skill fills WORKSPACE_MODE marker for WORKER.md" "$(grep -c '{{WORKSPACE_MODE}}' "$run_skill")" "1"
check "run skill integrates worktree commits via cherry-pick or merge --no-ff" "$(grep -F 'git cherry-pick' "$run_skill" | grep -q 'git merge --no-ff' && printf yes || printf no)" "yes"
check "run skill handles conflicts with conflitos-de-merge, abort and Waiting on owner:" "$(has_match "$run_skill" 'git cherry-pick --abort')" "yes"
check "run skill runs smoke tests after concurrent integration" "$(has_match "$run_skill" 'integração concorrente')" "yes"
check "run worker defines WORKSPACE_MODE and share rules without push" "$(has_match "$run_worker" '{{WORKSPACE_MODE}}')" "yes"
check "run worker forbids push and wildcard git add in share mode" "$(grep -F 'git push' "$run_worker" | grep -q 'git add -A' && printf yes || printf no)" "yes"
check "run worker excludes MAP.md and run journal from worker commits" "$(grep -F 'MAP.md' "$run_worker" | grep -q 'notes/run-\*\.md' && printf yes || printf no)" "yes"
check "run worker requires close and chronological COMMITS in share mode" "$(grep -F 'COMMITS:' "$run_worker" | grep -q 'ordem cronológica' && printf yes || printf no)" "yes"
check "run journal keeps contract headings and adds Workspace: inherit|share" "$(has_match "$run_journal" 'Workspace: inherit|share')" "yes"
check "run journal keeps prepare|decide contract marker" "$(has_match "$run_journal" 'prepare|decide')" "yes"

check "run skill documents run_workflow ScriptPath and Args" "$(grep -F 'ScriptPath' "$run_skill" | grep -q 'skills/run/workflow\.py' && grep -F 'Args' "$run_skill" | grep -q 'parallel_limit' && printf yes || printf no)" "yes"
check "run skill documents ask_question preflight before run_workflow" "$(grep -F '{{AGENT_ASK_TOOL}}' "$run_skill" | grep -q 'run_workflow' && printf yes || printf no)" "yes"
check "run worker mentions finish tool for run_workflow" "$(has_match "$run_worker" 'finish')" "yes"

# Verify COMMANDS.md literal-command rule across antigravity run skill and COMMANDS.md.
# shellcheck disable=SC2016 # awk patterns inspect literal $, $( ), backticks, and shell operators in Markdown
literal_findings=$(awk '
  function bad_cmd(c, is_cmd) {
    if (index(c, "$(") || index(c, "&&") || index(c, ";")) return 1
    if (fenced && index(c, "`")) return 1
    if (c ~ /(^|[ \t])for[ \t]/ || c ~ /\$[{A-Za-z_]/) return 1
    if (is_cmd && (index(c, "|") || c ~ /(^|[ \t])[0-9]*>/)) return 1
    return 0
  }
  FNR == 1 { fence = 0; shell = 0; explicit_sh = 0 }
  /^[ \t]*```/ {
    if (!fence) {
      lang = $0; sub(/^[ \t]*```[ \t]*/, "", lang); sub(/[ \t].*$/, "", lang)
      fence = 1
      explicit_sh = (lang ~ /^(sh|bash|shell|zsh)$/)
      shell = (lang == "" || explicit_sh)
    } else { fence = 0; explicit_sh = 0 }
    next
  }
  fence {
    if (shell) {
      fenced = 1
      is_cmd = (explicit_sh || $0 ~ /^[ \t]*(sh|bash|git|ls|cd|cat|jq|date|grep|sed|awk|find|npm|node)( |$)/)
      if (bad_cmd($0, is_cmd)) printf "%s:%d:%s\n", FILENAME, FNR, $0
      fenced = 0
    }
    next
  }
  {
    line = $0
    while ((i = index(line, "`")) > 0) {
      rest = substr(line, i + 1)
      j = index(rest, "`")
      if (j == 0) break
      span = substr(rest, 1, j - 1)
      line = substr(rest, j + 1)
      if (span ~ /^(sh|bash|git|ls|cd|cat|jq|date|grep|sed|awk|find|npm|node)( |$)/ && bad_cmd(span, 1))
        printf "%s:%d:%s\n", FILENAME, FNR, span
    }
  }
' "$adapter/COMMANDS.md" "$adapter/agents/"*.md "$adapter/skills/"*/*.md "$adapter/en/COMMANDS.md" "$adapter/en/agents/"*.md "$adapter/en/skills/"*/*.md)
check "all pt-BR and en adapter skills, worker and COMMANDS.md use only literal single commands" "$literal_findings" ""

printf '%s\n' "bridge-register.sh"

bridge_sh="$scripts/bridge-register.sh"
bridge_ws="$tmp/bridge-ws"
bridge_dir="$tmp/bridge-rt"
mkdir -p "$bridge_ws" "$bridge_dir" || exit 2
chmod 700 "$bridge_dir"

out=$(env -i HOME="$tmp/home" PATH="$PATH" PLAN_RELAY_BRIDGE_DIR="$bridge_dir" sh "$bridge_sh" --workspace "$bridge_ws" 2>"$tmp/bridge.err")
rc=$?
check "bridge-register without ANTIGRAVITY_* exits 0 silently" "$rc:$out:$(cat "$tmp/bridge.err")" "0::"

out=$(env -i HOME="$tmp/home" PATH="$PATH" PLAN_RELAY_BRIDGE_DIR="$tmp/missing-bridge-dir" ANTIGRAVITY_LS_ADDRESS="localhost:52961" ANTIGRAVITY_CSRF_TOKEN="tok-1" sh "$bridge_sh" --workspace "$bridge_ws" 2>"$tmp/bridge.err")
rc=$?
check "bridge-register with missing bridge dir exits 0 silently" "$rc:$out:$(cat "$tmp/bridge.err")" "0::"

fake_pipe="$bridge_dir/bridge-42424.pipe"
printf '' > "$fake_pipe"
chmod 600 "$fake_pipe"
out=$(env -i HOME="$tmp/home" PATH="$PATH" PLAN_RELAY_BRIDGE_DIR="$bridge_dir" ANTIGRAVITY_LS_ADDRESS="localhost:52961" ANTIGRAVITY_CSRF_TOKEN="never-leak-token" ANTIGRAVITY_PROJECT_ID="proj-1" sh "$bridge_sh" --workspace "$bridge_ws" 2>"$tmp/bridge.err")
rc=$?
check "bridge-register refuses regular file disguised as FIFO" "$rc:$(cat "$fake_pipe"):$(cat "$tmp/bridge.err")" "0::"
rm -f "$fake_pipe"

stale_pipe="$bridge_dir/bridge-999998.pipe"
mkfifo -m 0600 "$stale_pipe" || exit 2
out=$(env -i HOME="$tmp/home" PATH="$PATH" PLAN_RELAY_BRIDGE_DIR="$bridge_dir" ANTIGRAVITY_LS_ADDRESS="localhost:52961" ANTIGRAVITY_CSRF_TOKEN="tok-enxio" sh "$bridge_sh" --workspace "$bridge_ws" 2>"$tmp/bridge.err")
rc=$?
check "bridge-register does not block on FIFO with no reader (ENXIO)" "$rc:$out:$(cat "$tmp/bridge.err")" "0::"
rm -f "$stale_pipe"

if command -v node >/dev/null 2>&1; then
  live_pipe="$bridge_dir/bridge-$$.pipe"
  mkfifo -m 0600 "$live_pipe" || exit 2
  rm -f "$tmp/fifo.ready" "$tmp/bridge.out"
  node -e '
    const fs = require("node:fs");
    const [pipePath, readyPath, outPath] = process.argv.slice(1);
    const rd = fs.openSync(pipePath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    fs.writeFileSync(readyPath, "ready");
    const chunk = Buffer.alloc(4096);
    const deadlineAt = Date.now() + 5000;
    let buf = "";
    const poll = () => {
      for (;;) {
        try {
          const n = fs.readSync(rd, chunk, 0, chunk.length, null);
          if (n === 0) break;
          buf += chunk.subarray(0, n).toString("utf8");
          if (buf.includes("\n")) {
            fs.writeFileSync(outPath, buf.split("\n")[0]);
            try { fs.closeSync(rd); } catch {}
            process.exit(0);
          }
        } catch (err) {
          if (err && err.code === "EAGAIN") break;
          try { fs.closeSync(rd); } catch {}
          process.exit(1);
        }
      }
      if (Date.now() >= deadlineAt) {
        try { fs.closeSync(rd); } catch {}
        process.exit(1);
      }
      setTimeout(poll, 20);
    };
    poll();
  ' "$live_pipe" "$tmp/fifo.ready" "$tmp/bridge.out" &
  bg_pid=$!
  n=0
  while [ ! -f "$tmp/fifo.ready" ] && [ "$n" -lt 100 ]; do
    sleep 0.05
    n=$((n + 1))
  done
  out=$(env -i HOME="$tmp/home" PATH="$PATH" PLAN_RELAY_BRIDGE_DIR="$bridge_dir" ANTIGRAVITY_LS_ADDRESS="localhost:52961" ANTIGRAVITY_CSRF_TOKEN="tok-live-123" ANTIGRAVITY_PROJECT_ID="proj-bridge" sh "$bridge_sh" --workspace "$bridge_ws" 2>"$tmp/bridge.err")
  rc=$?
  deadline 8 "$bg_pid"
  bg_rc=$?
  check "bridge-register writes valid JSON to live FIFO silently" "$rc:$bg_rc:$out:$(cat "$tmp/bridge.err")" "0:0::"
  check "bridge-register payload contains address, token, projectId and workspaceDir" "$("$jq" -r '[.address,.token,.projectId,.workspaceDir] | join("|")' "$tmp/bridge.out" 2>/dev/null)" "localhost:52961|tok-live-123|proj-bridge|$bridge_ws"

  # Also verify check-agent.sh invokes bridge-register.sh without polluting check.sh --json stdout/stderr.
  cp "$scripts/bridge-register.sh" "$scripts/bridge-register.mjs" "$pkg/scripts/" || exit 2
  rm -f "$tmp/fifo.ready" "$tmp/bridge.out"
  node -e '
    const fs = require("node:fs");
    const [pipePath, readyPath, outPath] = process.argv.slice(1);
    const rd = fs.openSync(pipePath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    fs.writeFileSync(readyPath, "ready");
    const chunk = Buffer.alloc(4096);
    const deadlineAt = Date.now() + 5000;
    let buf = "";
    const poll = () => {
      for (;;) {
        try {
          const n = fs.readSync(rd, chunk, 0, chunk.length, null);
          if (n === 0) break;
          buf += chunk.subarray(0, n).toString("utf8");
          if (buf.includes("\n")) {
            fs.writeFileSync(outPath, buf.split("\n")[0]);
            try { fs.closeSync(rd); } catch {}
            process.exit(0);
          }
        } catch (err) {
          if (err && err.code === "EAGAIN") break;
          try { fs.closeSync(rd); } catch {}
          process.exit(1);
        }
      }
      if (Date.now() >= deadlineAt) {
        try { fs.closeSync(rd); } catch {}
        process.exit(1);
      }
      setTimeout(poll, 20);
    };
    poll();
  ' "$live_pipe" "$tmp/fifo.ready" "$tmp/bridge.out" &
  bg_pid=$!
  n=0
  while [ ! -f "$tmp/fifo.ready" ] && [ "$n" -lt 100 ]; do
    sleep 0.05
    n=$((n + 1))
  done
  out=$(env -i HOME="$tmp/home" PATH="$PATH" PLAN_RELAY_BRIDGE_DIR="$bridge_dir" ANTIGRAVITY_LS_ADDRESS="localhost:52962" ANTIGRAVITY_CSRF_TOKEN="tok-check-456" ANTIGRAVITY_PROJECT_ID="proj-check" sh "$check_sh" --json 2>"$tmp/check-bridge.err")
  rc=$?
  deadline 8 "$bg_pid"
  bg_rc=$?
  check "check.sh --json triggers bridge-register.sh cleanly with valid JSON stdout" "$rc:$bg_rc:$(printf '%s' "$out" | "$jq" -r '.ok' 2>/dev/null):$(cat "$tmp/check-bridge.err")" "0:0:true:"
  check "check.sh --json delivered bridge payload" "$("$jq" -r '[.address,.token,.projectId] | join("|")' "$tmp/bridge.out" 2>/dev/null)" "localhost:52962|tok-check-456|proj-check"
  rm -f "$live_pipe"
else
  skip "bridge-register live FIFO delivery" "node not on PATH"
fi

printf '%s\n' "install-plugin.mjs (--lang en|pt-BR)"

installer="$root/hosts/antigravity/install-plugin.mjs"
if [ -f "$installer" ] && command -v node >/dev/null 2>&1; then
  fake_dist="$tmp/fake-dist"
  mkdir -p "$fake_dist" || exit 2
  printf '// fake server\n' > "$fake_dist/server.mjs"
  printf '<!DOCTYPE html><html></html>\n' > "$fake_dist/panel.html"

  inst_en="$tmp/inst-en"
  inst_pt="$tmp/inst-pt"
  node "$installer" --lang en --dist-dir "$fake_dist" --dest "$inst_en" >"$tmp/inst-en.out" 2>"$tmp/inst-en.err"
  check "install-plugin.mjs --lang en exits 0 silently on stderr" "$?:$(cat "$tmp/inst-en.err")" "0:"
  check "installed --lang en sets PACKAGE_LANGUAGE=en in check.sh" "$(grep -cx "language='en'" "$inst_en/scripts/check.sh")" "1"
  check "installed --lang en overlays English SKILL.md" "$(has_match "$inst_en/skills/run/SKILL.md" 'conductor')" "yes"
  check "installed --lang en leaves zero {{AGENT_*}} or {{PACKAGE_LANGUAGE}} markers" "$(grep -rn -E '\{\{(AGENT_[A-Z0-9_]*|PACKAGE_LANGUAGE)\}\}' "$inst_en" | wc -l | tr -d ' ')" "0"
  sh "$root/tools/tests/no-pt-in-en.sh" "$inst_en" >"$tmp/nopt.out" 2>&1
  check "installed --lang en passes tools/tests/no-pt-in-en.sh" "$?:$(cat "$tmp/nopt.out")" "0:"

  node "$installer" --lang pt-BR --dist-dir "$fake_dist" --dest "$inst_pt" >"$tmp/inst-pt.out" 2>"$tmp/inst-pt.err"
  check "install-plugin.mjs --lang pt-BR exits 0 silently on stderr" "$?:$(cat "$tmp/inst-pt.err")" "0:"
  check "installed --lang pt-BR sets PACKAGE_LANGUAGE=pt-BR in check.sh" "$(grep -cx "language='pt-BR'" "$inst_pt/scripts/check.sh")" "1"
  check "installed --lang pt-BR keeps pt-BR SKILL.md" "$(has_match "$inst_pt/skills/run/SKILL.md" 'condutora')" "yes"

  node "$installer" --lang fr --dist-dir "$fake_dist" --dest "$tmp/inst-bad" >/dev/null 2>"$tmp/inst-bad.err"
  check "install-plugin.mjs rejects unsupported --lang" "$?" "1"
else
  skip "install-plugin.mjs (--lang en|pt-BR)" "node not on PATH"
fi

printf '%s\n' "run workflow.py (run_workflow orchestrator)"

workflow_py="$adapter/skills/run/workflow.py"
check "workflow.py exists" "$([ -f "$workflow_py" ] && printf yes || printf no)" "yes"

if [ -f "$workflow_py" ] && command -v python3 >/dev/null 2>&1; then
  py_syntax=$(python3 -B -c '
import ast, pathlib, sys
src = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
compile(src, sys.argv[1], "exec", ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
print("ok")
' "$workflow_py" 2>"$tmp/wf-syntax.err")
  check "workflow.py compiles with PyCF_ALLOW_TOP_LEVEL_AWAIT" "$py_syntax:$(cat "$tmp/wf-syntax.err")" "ok:"

  check "workflow.py carries agent.conf tier placeholders and PACKAGE_LANGUAGE" "$(
    grep -q '{{AGENT_TIER_JUNIOR}}' "$workflow_py" &&
    grep -q '{{AGENT_TIER_MID}}' "$workflow_py" &&
    grep -q '{{AGENT_TIER_SENIOR}}' "$workflow_py" &&
    grep -q '{{PACKAGE_LANGUAGE}}' "$workflow_py" &&
    printf yes || printf no
  )" "yes"

  wf_behavior=$(python3 -B - "$workflow_py" "$root" "$tmp" 2>"$tmp/wf-behav.err" << 'PYEOF'
import ast
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys

workflow_path, repo_root, tmp_root = sys.argv[1], sys.argv[2], sys.argv[3]

def load_workflow_module(extra_globals):
    src = open(workflow_path, encoding="utf-8").read()
    # Strip only the final top-level await entrypoint so the module can be loaded cleanly in tests.
    lines = src.splitlines()
    while lines and not lines[-1].strip():
        lines.pop()
    assert lines and lines[-1].strip().startswith("await "), f"Expected final await line, got: {lines[-1] if lines else None}"
    body_src = "\n".join(lines[:-1]) + "\n"
    ns = dict(extra_globals)
    ns["__file__"] = workflow_path
    exec(compile(body_src, workflow_path, "exec"), ns)
    return ns

def make_plugin_dir(base_dir):
    pdir = os.path.join(base_dir, "plugin")
    os.makedirs(os.path.join(pdir, "scripts"), exist_ok=True)
    os.makedirs(os.path.join(pdir, "skills", "run"), exist_ok=True)
    shutil.copy2(os.path.join(repo_root, "core", "scripts", "summary.sh"), os.path.join(pdir, "scripts", "summary.sh"))
    shutil.copy2(os.path.join(repo_root, "core", "scripts", "boundary.sh"), os.path.join(pdir, "scripts", "boundary.sh"))
    for name in ("WORKER.md", "JOURNAL.md"):
        shutil.copy2(os.path.join(repo_root, "agents", "antigravity", "skills", "run", name), os.path.join(pdir, "skills", "run", name))
    return pdir

def make_plan(ws_dir, plan_name="demo", lang="pt-BR"):
    pdir = os.path.join(ws_dir, "agent_plans", plan_name)
    phdir = os.path.join(pdir, "phase-1-core")
    os.makedirs(phdir, exist_ok=True)
    os.makedirs(os.path.join(pdir, "notes"), exist_ok=True)
    with open(os.path.join(pdir, "plan.json"), "w", encoding="utf-8") as fh:
        json.dump({"contract": 1, "name": plan_name, "language": lang}, fh)
    for name in ("status.sh", "task.sh", "map.sh"):
        shutil.copy2(os.path.join(repo_root, "core", "template", name), os.path.join(pdir, name))
    with open(os.path.join(phdir, "PHASE.md"), "w", encoding="utf-8") as fh:
        fh.write("# Phase 1 - Core\n")
    return pdir, phdir

def write_task(phdir, tid, slug, *, status="ready", ttype="code", tier="senior", repos="", blocked_by=""):
    lines = [f"Status: {status}", f"Type: {ttype}", "Track: core", f"Tier: {tier}"]
    if repos:
        lines.append(f"Repos: {repos}")
    if blocked_by:
        lines.append(f"Blocked by: {blocked_by}")
    lines.extend(["", f"# {tid} - Task {tid}", "", "## Done when", f"- [ ] Verify {tid}", "", "## Log", ""])
    with open(os.path.join(phdir, f"{tid}-{slug}.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))

def mark_done_and_close(plan_dir, tid):
    for root_d, _, files in os.walk(plan_dir):
        for fn in files:
            if fn.startswith(tid + "-") and fn.endswith(".md"):
                fp = os.path.join(root_d, fn)
                txt = open(fp, encoding="utf-8").read().replace("- [ ] ", "- [x] ")
                with open(fp, "w", encoding="utf-8") as fh:
                    fh.write(txt)
    r = subprocess.run(["sh", os.path.join(plan_dir, "task.sh"), "close", tid], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr

def make_primitives(ws_dir, handler):
    logs = []
    phases = []
    calls = []

    class FakeAgent:
        def __init__(self, prompt=None, schema=None, role=None, type_name="self", workspace="inherit", model=None):
            self.prompt = prompt
            self.schema = schema
            self.role = role
            self.type_name = type_name
            self.workspace = workspace
            self.model = model
            self._awaited = False

        def __await__(self):
            self._awaited = True
            calls.append({
                "role": self.role,
                "type_name": self.type_name,
                "workspace": self.workspace,
                "model": self.model,
                "schema": self.schema,
                "prompt": self.prompt,
            })
            return handler(self).__await__()

    async def fake_parallel(items, fn):
        coros = [fn(item) for item in items]
        return list(await asyncio.gather(*coros))

    def fake_log(*a):
        logs.append(" ".join(str(x) for x in a))

    def fake_phase(name):
        phases.append(name)

    return {
        "agent": FakeAgent,
        "parallel": fake_parallel,
        "pipeline": None,
        "phase": fake_phase,
        "log": fake_log,
        "WORKSPACES": (ws_dir,),
        "CONVERSATION_ID": "conv-test",
        "STEP_INDEX": 1,
        "args": {},
    }, calls, logs, phases

async def run_tests():
    plugin_dir = make_plugin_dir(os.path.join(tmp_root, "wf-plugin"))

    # Case 1: inherit mode, Repos collision deferral, decision_mode=prepare skips decision/human, unblocks wave 3
    ws1 = os.path.join(tmp_root, "wf-case1")
    plan1, ph1 = make_plan(ws1)
    write_task(ph1, "F1-01", "a", tier="junior", repos="repo-a")
    write_task(ph1, "F1-02", "b", tier="mid", repos="repo-a")
    write_task(ph1, "F1-03", "c", tier="senior", repos="repo-b")
    write_task(ph1, "F1-04", "dec", ttype="decision", tier="senior", blocked_by="F1-01")
    write_task(ph1, "F1-05", "hum", ttype="human", tier="senior")
    write_task(ph1, "F1-06", "d", tier="junior", blocked_by="F1-01, F1-03")

    async def handler1(ag):
        assert ag.type_name == "self"
        assert ag.workspace == "inherit"
        assert ag.schema is not None
        m = re.search(r"(F\d+-\d+(?:\.\d+)?)", ag.role or ag.prompt)
        tid = m.group(1)
        await asyncio.sleep(0.01)
        mark_done_and_close(plan1, tid)
        return {"result": "COMPLETED", "task": tid, "done": f"Completed {tid}", "next_step": "—"}

    g1, calls1, _, _ = make_primitives(ws1, handler1)
    g1["args"] = {
        "plan_folder": "agent_plans/demo",
        "plugin_root": plugin_dir,
        "parallel_limit": 2,
        "workspace_mode": "inherit",
        "decision_mode": "prepare",
    }
    ns1 = load_workflow_module(g1)
    res1 = await ns1["main"]()
    launched1 = [c["role"].split()[0] for c in calls1]
    assert set(launched1) == {"F1-01", "F1-02", "F1-03", "F1-06"}, f"Unexpected launched1: {launched1}"
    assert "F1-04" not in launched1 and "F1-05" not in launched1, "prepare mode must not launch decision or human"
    models1 = {c["role"].split()[0]: c["model"] for c in calls1}
    assert models1["F1-01"] == "flash_lite" and models1["F1-02"] == "flash" and models1["F1-03"] == "pro"
    assert res1["progress"]["done"] == 4, res1

    # Case 2: decision_mode=decide launches decision task with {{DECISION_MODE}} == decide
    ws2 = os.path.join(tmp_root, "wf-case2")
    plan2, ph2 = make_plan(ws2)
    write_task(ph2, "F1-01", "dec", ttype="decision", tier="senior")
    write_task(ph2, "F1-02", "hum", ttype="human", tier="senior")
    async def handler2(ag):
        m = re.search(r"(F\d+-\d+(?:\.\d+)?)", ag.role or ag.prompt)
        tid = m.group(1)
        assert "decide" in ag.prompt
        mark_done_and_close(plan2, tid)
        return {"result": "COMPLETED", "task": tid, "done": "Decided", "next_step": "—"}
    g2, calls2, _, _ = make_primitives(ws2, handler2)
    g2["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2, "workspace_mode": "inherit", "decision_mode": "decide"}
    ns2 = load_workflow_module(g2)
    res2 = await ns2["main"]()
    assert [c["role"].split()[0] for c in calls2] == ["F1-01"], calls2
    assert res2["progress"]["done"] == 1

    # Case 3: fault isolation in parallel() + single escalation to pro + stop after 2nd failure
    ws3 = os.path.join(tmp_root, "wf-case3")
    plan3, ph3 = make_plan(ws3)
    write_task(ph3, "F1-01", "flaky", tier="junior")
    write_task(ph3, "F1-02", "sibling", tier="junior")
    write_task(ph3, "F1-03", "alwaysbad", tier="mid")
    attempts = {}
    async def handler3(ag):
        tid = re.search(r"(F\d+-\d+(?:\.\d+)?)", ag.role or ag.prompt).group(1)
        attempts[tid] = attempts.get(tid, 0) + 1
        if tid == "F1-01" and attempts[tid] == 1:
            raise RuntimeError("429 RESOURCE_EXHAUSTED")
        if tid == "F1-02":
            await asyncio.sleep(0.05)
            mark_done_and_close(plan3, tid)
            return {"result": "COMPLETED", "task": tid, "done": "Sibling survived", "next_step": "—"}
        if tid == "F1-03":
            raise RuntimeError("simulated persistent failure")
        mark_done_and_close(plan3, tid)
        return {"result": "COMPLETED", "task": tid, "done": "Recovered on pro", "next_step": "—"}
    g3, calls3, _, _ = make_primitives(ws3, handler3)
    g3["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 3, "workspace_mode": "inherit", "decision_mode": "prepare"}
    ns3 = load_workflow_module(g3)
    res3 = await ns3["main"]()
    assert attempts == {"F1-01": 2, "F1-02": 1, "F1-03": 2}, attempts
    f101_models = [c["model"] for c in calls3 if c["role"].startswith("F1-01")]
    assert f101_models == ["flash_lite", "pro"], f101_models
    f103_txt = open(os.path.join(ph3, "F1-03-alwaysbad.md"), encoding="utf-8").read()
    assert "Status: in-progress" in f103_txt and "Next step: Waiting on owner:" in f103_txt, f103_txt
    assert res3["progress"]["done"] == 2

    # Case 4: share mode (dirty tree rejection, claim commit, concurrent cherry-pick, conflict abort, empty commits rejection)
    ws4 = os.path.join(tmp_root, "wf-case4")
    plan4, ph4 = make_plan(ws4, lang="en")
    write_task(ph4, "F1-01", "s1", tier="junior", repos="app")
    write_task(ph4, "F1-02", "s2", tier="junior", repos="app")
    write_task(ph4, "F1-03", "conflict", tier="mid", repos="app", blocked_by="F1-01, F1-02")
    write_task(ph4, "F1-04", "afterconflict", tier="junior", blocked_by="F1-03")
    with open(os.path.join(ws4, "shared.txt"), "w", encoding="utf-8") as fh:
        fh.write("base\n")
    subprocess.run(["git", "-C", ws4, "init", "-q"], check=True)
    subprocess.run(["git", "-C", ws4, "config", "user.email", "test@example.com"], check=True)
    subprocess.run(["git", "-C", ws4, "config", "user.name", "Test"], check=True)
    subprocess.run(["git", "-C", ws4, "add", "."], check=True)
    subprocess.run(["git", "-C", ws4, "commit", "-q", "-m", "init"], check=True)

    # 4a: dirty tree rejected cleanly
    with open(os.path.join(ws4, "shared.txt"), "w", encoding="utf-8") as fh:
        fh.write("dirty\n")
    g4_dirty, _, _, _ = make_primitives(ws4, handler1)
    g4_dirty["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2, "workspace_mode": "share", "decision_mode": "prepare"}
    ns4_dirty = load_workflow_module(g4_dirty)
    res4_dirty = await ns4_dirty["main"]()
    assert res4_dirty["status"] == "blocked_dirty_tree", res4_dirty

    # Restore clean tree and run real worktree cherry-pick + conflict abort
    subprocess.run(["git", "-C", ws4, "checkout", "--", "shared.txt"], check=True)
    wt_root = os.path.join(tmp_root, "wf-case4-wts")
    os.makedirs(wt_root, exist_ok=True)

    async def handler4(ag):
        tid = re.search(r"(F\d+-\d+(?:\.\d+)?)", ag.role or ag.prompt).group(1)
        assert ag.workspace == "share"
        wt_dir = os.path.join(wt_root, f"wt-{tid}")
        br = f"wf-{tid}"
        subprocess.run(["git", "-C", ws4, "worktree", "add", "-q", "-b", br, wt_dir, "HEAD"], check=True)
        wt_plan = os.path.join(wt_dir, "agent_plans", "demo")
        if tid in ("F1-01", "F1-02"):
            fname = f"{tid.lower()}.txt"
            with open(os.path.join(wt_dir, fname), "w", encoding="utf-8") as fh:
                fh.write(f"from {tid}\n")
            subprocess.run(["git", "-C", wt_dir, "add", fname], check=True)
            subprocess.run(["git", "-C", wt_dir, "commit", "-q", "-m", f"add {fname}"], check=True)
            h1 = subprocess.run(["git", "-C", wt_dir, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
            mark_done_and_close(wt_plan, tid)
            subprocess.run(["git", "-C", wt_dir, "add", f"agent_plans/demo/phase-1-core/{tid}-{'s1' if tid=='F1-01' else 's2'}.md"], check=True)
            subprocess.run(["git", "-C", wt_dir, "commit", "-q", "-m", f"close {tid}"], check=True)
            h2 = subprocess.run(["git", "-C", wt_dir, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
            if tid == "F1-01":
                # Also introduce a change to shared.txt so F1-03 later conflicts on shared.txt
                with open(os.path.join(wt_dir, "shared.txt"), "w", encoding="utf-8") as fh:
                    fh.write("line from F1-01\n")
                subprocess.run(["git", "-C", wt_dir, "add", "shared.txt"], check=True)
                subprocess.run(["git", "-C", wt_dir, "commit", "-q", "-m", "update shared.txt"], check=True)
                h3 = subprocess.run(["git", "-C", wt_dir, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                return {"result": "COMPLETED", "task": tid, "done": f"Done {tid}", "commits": [h1, h2, h3], "branch": br, "next_step": "—"}
            return {"result": "COMPLETED", "task": tid, "done": f"Done {tid}", "commits": [h1, h2], "branch": br, "next_step": "—"}
        # F1-03 builds on initial root commit (stale base) to trigger a genuine conflict on shared.txt
        root_sha = subprocess.run(["git", "-C", wt_dir, "rev-list", "--max-parents=0", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        subprocess.run(["git", "-C", wt_dir, "reset", "--hard", root_sha, "-q"], check=True)
        with open(os.path.join(wt_dir, "shared.txt"), "w", encoding="utf-8") as fh:
            fh.write("conflicting change from F1-03\n")
        subprocess.run(["git", "-C", wt_dir, "add", "shared.txt"], check=True)
        subprocess.run(["git", "-C", wt_dir, "commit", "-q", "-m", "conflict shared.txt"], check=True)
        hc = subprocess.run(["git", "-C", wt_dir, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        return {"result": "COMPLETED", "task": tid, "done": "Edited shared", "commits": [hc], "branch": br, "next_step": "—"}

    g4, calls4, _, _ = make_primitives(ws4, handler4)
    g4["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2, "workspace_mode": "share", "decision_mode": "prepare"}
    ns4 = load_workflow_module(g4)
    res4 = await ns4["main"]()
    launched4 = [c["role"].split()[0] for c in calls4]
    assert launched4 == ["F1-01", "F1-02", "F1-03"], f"F1-04 must stay blocked on conflict: {launched4}"
    assert os.path.isfile(os.path.join(ws4, "f1-01.txt")) and os.path.isfile(os.path.join(ws4, "f1-02.txt"))
    f103_share = open(os.path.join(ph4, "F1-03-conflict.md"), encoding="utf-8").read()
    assert "Status: in-progress" in f103_share and "Next step: Waiting on owner: resolve conflict and integrate" in f103_share, f103_share
    assert res4["conflicts"], f"Expected conflict recorded: {res4}"
    # Clean git status (only notes/run-*.md journal and MAP.md untracked/modified)
    st = subprocess.run(["git", "-C", ws4, "status", "--short"], capture_output=True, text=True).stdout
    assert "shared.txt" not in st, f"Conflict must be aborted cleanly: {st}"

    # Case 5: share mode rejects COMPLETED without commits and smoke_command failure stops wave
    ws5 = os.path.join(tmp_root, "wf-case5")
    plan5, ph5 = make_plan(ws5)
    write_task(ph5, "F1-01", "nocommit", tier="senior")
    subprocess.run(["git", "-C", ws5, "init", "-q"], check=True)
    subprocess.run(["git", "-C", ws5, "config", "user.email", "test@example.com"], check=True)
    subprocess.run(["git", "-C", ws5, "config", "user.name", "Test"], check=True)
    subprocess.run(["git", "-C", ws5, "add", "."], check=True)
    subprocess.run(["git", "-C", ws5, "commit", "-q", "-m", "init"], check=True)

    async def handler5(ag):
        return {"result": "COMPLETED", "task": "F1-01", "done": "Forgot commit", "commits": [], "next_step": "—"}

    g5, _, _, _ = make_primitives(ws5, handler5)
    g5["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2, "workspace_mode": "share", "decision_mode": "prepare"}
    ns5 = load_workflow_module(g5)
    res5 = await ns5["main"]()
    f101_5 = open(os.path.join(ph5, "F1-01-nocommit.md"), encoding="utf-8").read()
    assert "Status: in-progress" in f101_5 and "Next step: Waiting on owner:" in f101_5, f101_5
    assert res5["progress"]["done"] == 0

    # Case 6: concurrent share smoke_command regression stops wave cleanly
    ws6 = os.path.join(tmp_root, "wf-case6")
    plan6, ph6 = make_plan(ws6)
    write_task(ph6, "F1-01", "c1", tier="junior", repos="app")
    write_task(ph6, "F1-02", "c2", tier="junior", repos="app")
    write_task(ph6, "F1-03", "c3", tier="junior", blocked_by="F1-01, F1-02")
    subprocess.run(["git", "-C", ws6, "init", "-q"], check=True)
    subprocess.run(["git", "-C", ws6, "config", "user.email", "test@example.com"], check=True)
    subprocess.run(["git", "-C", ws6, "config", "user.name", "Test"], check=True)
    subprocess.run(["git", "-C", ws6, "add", "."], check=True)
    subprocess.run(["git", "-C", ws6, "commit", "-q", "-m", "init"], check=True)
    wt6_root = os.path.join(tmp_root, "wf-case6-wts")
    os.makedirs(wt6_root, exist_ok=True)
    async def handler6(ag):
        tid = re.search(r"(F\d+-\d+(?:\.\d+)?)", ag.role or ag.prompt).group(1)
        wt_dir = os.path.join(wt6_root, f"wt-{tid}")
        br = f"wf6-{tid}"
        subprocess.run(["git", "-C", ws6, "worktree", "add", "-q", "-b", br, wt_dir, "HEAD"], check=True)
        fname = f"{tid.lower()}.txt"
        with open(os.path.join(wt_dir, fname), "w", encoding="utf-8") as fh:
            fh.write(f"from {tid}\n")
        subprocess.run(["git", "-C", wt_dir, "add", fname], check=True)
        subprocess.run(["git", "-C", wt_dir, "commit", "-q", "-m", f"add {fname}"], check=True)
        h1 = subprocess.run(["git", "-C", wt_dir, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        mark_done_and_close(os.path.join(wt_dir, "agent_plans", "demo"), tid)
        slug = "c1" if tid == "F1-01" else "c2"
        subprocess.run(["git", "-C", wt_dir, "add", f"agent_plans/demo/phase-1-core/{tid}-{slug}.md"], check=True)
        subprocess.run(["git", "-C", wt_dir, "commit", "-q", "-m", f"close {tid}"], check=True)
        h2 = subprocess.run(["git", "-C", wt_dir, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        return {"result": "COMPLETED", "task": tid, "done": f"Done {tid}", "commits": [h1, h2], "branch": br, "next_step": "—"}

    g6, calls6, _, _ = make_primitives(ws6, handler6)
    g6["args"] = {
        "plan_folder": "agent_plans/demo",
        "plugin_root": plugin_dir,
        "parallel_limit": 2,
        "workspace_mode": "share",
        "decision_mode": "prepare",
        "smoke_command": ["sh", "-c", "echo smoke_boom >&2; exit 1"],
    }
    ns6 = load_workflow_module(g6)
    res6 = await ns6["main"]()
    assert res6["status"] == "stopped_smoke_regression", res6
    assert [c["role"].split()[0] for c in calls6] == ["F1-01", "F1-02"], calls6
    assert res6["regressions"], res6
    f101_6 = open(os.path.join(ph6, "F1-01-c1.md"), encoding="utf-8").read()
    assert "Next step: Waiting on owner: investigar regressão após integrar" in f101_6, f101_6

    print("all_ok")

asyncio.run(run_tests())
PYEOF
  )
  check "workflow.py behavioral suite (inherit, share, decide/prepare, parallel fault isolation, escalation, conflict abort)" "$wf_behavior:$(cat "$tmp/wf-behav.err")" "all_ok:"
else
  skip "workflow.py checks" "python3 or workflow.py missing"
fi

suite_end
