#!/bin/sh
# Tests session-tokens.sh: the plugin's Stop and SubagentStop hook that adds the tokens of a turn
# (Stop) or of a worker (SubagentStop) to the Tokens: line of a task, through the plan's task.sh.
# Each project holds a plan with task.sh and status.sh copied from core/template (scripts_version
# 27, the first with the session and tokens verbs). The transcripts are JSON lines in the shape
# of a real one: the usage in message.usage of each assistant line, several lines of one message
# sharing its message.id. CLAUDE_PLUGIN_DATA, where Stop keeps its mark, is a temporary folder.
# Each check folds the tasks that must get nothing into the one that must get the sum, so every
# check fails while the hook does nothing.
# Usage: sh agents/claude-code/agent-scripts/tests/session-tokens.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
hook_sh="$scripts/session-tokens.sh"
root=$(cd "$here/../../../.." && pwd) || exit 2
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/session-tokens.sh 120 jq
unset CLAUDE_PROJECT_DIR CLAUDE_CODE_SESSION_ID CLAUDE_PLUGIN_DATA

printf '%s\n' "session-tokens.sh"

S1=0b6f2c1e-6a1d-4c47-9a57-3f1d8e2b9c10
S9=9d1c4e7a-0000-4b1e-8f3a-000000000009

# plan <project> <name> [version]: a plan folder with task.sh and status.sh from the template,
# the version line of task.sh set to <version> when given; prints the plan folder.
plan() {
  pl="$1/agent_plans/$2"
  mkdir -p "$pl/phase-1-x" "$pl/notes" || return 1
  cp "$root/core/template/status.sh" "$pl/" || return 1
  if [ -n "${3-}" ]; then
    sed "2s/.*/# scripts_version: $3/" "$root/core/template/task.sh" > "$pl/task.sh" || return 1
  else
    cp "$root/core/template/task.sh" "$pl/" || return 1
  fi
  printf '%s\n' "$pl"
}
# task <plan folder> <ID> <status> <started or -> [log line...]: a task file with that header
# and those lines at the end of its ## Log
task() {
  tf="$1/phase-1-x/$2-t.md"
  {
    printf 'Status: %s\n' "$3"
    if [ "$4" != - ]; then printf 'Started: %s\n' "$4"; fi
    if [ "$3" = "done" ]; then printf 'Finished: %s\n' "$4"; fi
    printf 'Type: code\n\n# %s - T\n\n## Done when\n\n- [x] x\n\n## Log\n\n' "$2"
    shift 4
    for l do printf '%s\n' "- $l"; done
  } > "$tf"
}
tok() { sed -n 's/^Tokens: //p' "$1/phase-1-x/$2-t.md"; }
worker() { sed -n 's/^- Worker: //p' "$1/phase-1-x/$2-t.md" | tail -n 1; }
tasks_sum() { cat "$1"/phase-1-x/*.md | cksum; }
# timeline <plan folder> <time> <kind> <task> <session>: one line of notes/timeline.tsv
timeline() { printf '%s\t%s\t%s\t%s\t-\n' "$2" "$3" "$4" "$5" >> "$1/notes/timeline.tsv"; }
# mark <lines> <time>: the mark of the session S1 in $data
mark() {
  mkdir -p "$data/session-tokens"
  printf '%s\t%s\n' "$1" "$2" > "$data/session-tokens/$S1.mark"
}
# user <text> | asst <message id> <input> <cache creation> <cache read> <output>: transcript lines
user() { jq -n -c --arg p "$1" '{type: "user", message: {role: "user", content: $p}}'; }
asst() {
  jq -n -c --arg id "$1" --argjson i "$2" --argjson c "$3" --argjson r "$4" --argjson o "$5" \
    '{type: "assistant", message: {id: $id, role: "assistant", content: [{type: "text", text: "Working."}], usage: {input_tokens: $i, cache_creation_input_tokens: $c, cache_read_input_tokens: $r, output_tokens: $o}}}'
}
# a transcript of 136 tokens: m1 on two lines (10 + 100 + 20, counted once) and m2 (1 + 2 + 3);
# the cache reads (5000, 9000) stay out
transcript_136() { user "$1"; asst m1 10 100 5000 20; asst m1 10 100 5000 20; asst m2 1 2 9000 3; }
stop_payload() {
  jq -n -c --arg s "$S1" --arg tr "$2" --arg cwd "$1" \
    '{session_id: $s, transcript_path: $tr, cwd: $cwd, hook_event_name: "Stop", stop_hook_active: false}'
}
# stop <project> <transcript>: the Stop payload of the session S1, through the hook, with $data
stop() { stop_payload "$1" "$2" | CLAUDE_PLUGIN_DATA="$data" sh "$hook_sh"; }
# substop <project> <agent ID> <agent transcript>: the SubagentStop payload of a worker of S1
substop() {
  jq -n -c --arg s "$S1" --arg id "$2" --arg tr "$3" --arg cwd "$1" --arg main "$tmp/main.jsonl" \
    '{session_id: $s, transcript_path: $main, cwd: $cwd, hook_event_name: "SubagentStop", agent_id: $id, agent_type: "plan-relay:worker", agent_transcript_path: $tr, stop_hook_active: false, last_assistant_message: ""}' |
    CLAUDE_PLUGIN_DATA="$data" sh "$hook_sh"
}
# meta <transcript> <label>: the meta file of a workflow agent beside its transcript
meta() {
  jq -n -c --arg d "$2" '{agentType: "plan-relay:worker", description: $d, workflowPhase: "Work", inWorkflowRun: true}' > "${1%.jsonl}.meta.json"
}

printf '%s\n' "Stop, step 1: the in-progress task of the session"
A="$tmp/a"; data="$tmp/data-a"; a=$(plan "$A" p)
task "$a" F1-01 in-progress 2026-12-16T10:00Z "Session: $S1"
task "$a" F1-02 in-progress 2026-12-16T11:00Z "Session: $S1"
task "$a" F1-03 in-progress 2026-12-16T12:00Z "Session: $S1" "Worker: a7c3e9f1"
task "$a" F1-04 in-progress 2026-12-16T13:00Z "Session: $S1" "Session: $S9"
transcript_136 go > "$tmp/a.jsonl"
out=$(stop "$A" "$tmp/a.jsonl")
check "the first Stop, silent, gives the whole transcript (input + cache creation + output, once per message.id) to the task of the session with the greatest Started:; none to an older one, one with Worker: or one whose current Session: is another" \
  "out=$out F1-01=$(tok "$a" F1-01) F1-02=$(tok "$a" F1-02) F1-03=$(tok "$a" F1-03) F1-04=$(tok "$a" F1-04)" "out= F1-01= F1-02=136 F1-03= F1-04="
asst m3 4 0 100 6 >> "$tmp/a.jsonl"
stop "$A" "$tmp/a.jsonl" >/dev/null
check "a second Stop adds only the delta since the mark" "$(tok "$a" F1-02)" "146"

printf '%s\n' "Stop, step 2: the turn that closed or released a task"
B="$tmp/b"; data="$tmp/data-b"; b=$(plan "$B" p)
task "$b" F1-01 "done" 2026-12-16T10:05Z "Session: $S1"
task "$b" F1-05 "done" 2026-12-16T08:00Z "Session: $S1"
task "$b" F1-06 "done" 2026-12-16T10:45Z "Session: $S9"
task "$b" F1-07 ready - "Session: $S1"
timeline "$b" 2026-12-16T09:00Z close F1-05 "$S1"
timeline "$b" 2026-12-16T10:30Z close F1-01 "$S1"
timeline "$b" 2026-12-16T10:40Z release F1-07 "$S1"
timeline "$b" 2026-12-16T10:50Z close F1-06 "$S9"
{ user go; asst m0 500 0 0 500; asst m1 20 10 999 20; } > "$tmp/b.jsonl"
mark 2 2026-12-16T10:00Z
stop "$B" "$tmp/b.jsonl" >/dev/null
check "no task of the session in progress → the delta (lines after the mark) goes to the task of the last close or release of the session since the mark" \
  "F1-01=$(tok "$b" F1-01) F1-05=$(tok "$b" F1-05) F1-06=$(tok "$b" F1-06) F1-07=$(tok "$b" F1-07)" "F1-01= F1-05= F1-06= F1-07=50"

B2="$tmp/b2"; data="$tmp/data-b2"; b2=$(plan "$B2" p)
task "$b2" F1-08 "done" 2026-12-16T09:30Z "Session: $S1"
timeline "$b2" 2026-12-16T10:00Z close F1-08 "$S1"
{ user go; asst m0 500 0 0 500; asst m1 3 4 999 5; } > "$tmp/b2.jsonl"
mark 2 2026-12-16T10:00Z
stop "$B2" "$tmp/b2.jsonl" >/dev/null
check "a close line of the same minute as the mark counts" "$(tok "$b2" F1-08)" "12"

C="$tmp/c"; data="$tmp/data-c"; c=$(plan "$C" p)
task "$c" F1-05 "done" 2026-12-16T08:00Z "Session: $S1"
task "$c" F1-06 "done" 2026-12-16T08:30Z "Session: $S9"
timeline "$c" 2026-12-16T09:00Z close F1-05 "$S1"
timeline "$c" 2026-12-16T09:30Z close F1-06 "$S9"
{ user go; asst m1 1 2 3000 3; } > "$tmp/c.jsonl"
stop "$C" "$tmp/c.jsonl" >/dev/null
check "no mark (the first Stop of the session) → any close of the session counts, with the whole transcript" \
  "F1-05=$(tok "$c" F1-05) F1-06=$(tok "$c" F1-06)" "F1-05=6 F1-06="

D="$tmp/d"; data="$tmp/data-d"; d=$(plan "$D" p)
task "$d" F1-01 "done" 2026-12-16T09:00Z "Session: $S1"
task "$d" F1-02 in-progress 2026-12-16T10:31Z "Session: $S1"
timeline "$d" 2026-12-16T10:30Z close F1-01 "$S1"
timeline "$d" 2026-12-16T10:31Z claim F1-02 "$S1"
{ user go; asst m0 500 0 0 500; asst m1 30 0 0 10; } > "$tmp/d.jsonl"
mark 2 2026-12-16T10:00Z
stop "$D" "$tmp/d.jsonl" >/dev/null
check "a turn that closes a task and claims another gives the whole delta to the claimed one" \
  "F1-01=$(tok "$d" F1-01) F1-02=$(tok "$d" F1-02)" "F1-01= F1-02=40"

E="$tmp/e"; data="$tmp/data-e"; e=$(plan "$E" p)
task "$e" F1-01 "done" 2026-12-16T09:00Z "Session: $S1" "Worker: pending"
timeline "$e" 2026-12-16T10:30Z close F1-01 "$S1"
{ user go; asst m0 500 0 0 500; asst m1 25 0 0 25; } > "$tmp/e.jsonl"
mark 2 2026-12-16T10:00Z
stop "$E" "$tmp/e.jsonl" >/dev/null
task "$e" F1-02 in-progress 2026-12-16T11:00Z "Session: $S1"
asst m2 3 0 0 4 >> "$tmp/e.jsonl"
stop "$E" "$tmp/e.jsonl" >/dev/null
check "a task with Worker: (even pending) gets nothing from step 2, and the mark moves on: the next Stop gives only its own delta" \
  "F1-01=$(tok "$e" F1-01) F1-02=$(tok "$e" F1-02)" "F1-01= F1-02=7"

printf '%s\n' "SubagentStop: the worker's task"
F="$tmp/f"; data="$tmp/data-f"; f=$(plan "$F" p)
task "$f" F1-02 "done" 2026-12-16T11:00Z "Session: $S1" "Worker: pending"
task "$f" F1-03 in-progress 2026-12-16T11:00Z "Session: $S1" "Worker: pending"
task "$f" F1-04 in-progress 2026-12-16T11:00Z "Session: $S1" "Worker: pending"
wf="$tmp/session/subagents/workflows/wf_abc-123"
mkdir -p "$wf"
transcript_136 "Worker of the plan p (folder agent_plans/p)." > "$wf/agent-w1.jsonl"
meta "$wf/agent-w1.jsonl" "F1-02 worker"
out=$(substop "$F" w1 "$wf/agent-w1.jsonl")
check "Workflow mode: the agent() label names the task → silent, Worker: <agent_id> written (on a done task too) and the whole transcript added" \
  "out=$out worker=$(worker "$f" F1-02) tokens=$(tok "$f" F1-02)" "out= worker=w1 tokens=136"

sub="$tmp/session/subagents"
{ user "Do the next thing."; asst m1 50 0 0 50; } > "$sub/agent-w3.jsonl"
before=$(tasks_sum "$f")
substop "$F" w3 "$sub/agent-w3.jsonl" >/dev/null
unchanged=no
if [ "$(tasks_sum "$f")" = "$before" ]; then unchanged=yes; fi
# shellcheck disable=SC2016 # the backticks are text of the launch prompt
prompt=$(printf '%s\n' 'Read /p/skills/run/WORKER.md whole, with the Read tool, before anything else. Your prompt is the text below the `---` line of that file, with these values in place of the marks:' '{{PLAN}} = p' '{{FOLDER}} = agent_plans/p' '{{PLUGIN}} = /p' '{{ID}} = F1-03' '{{DECISION_MODE}} = prepare' '{{RESUME}} = ' 'Follow that prompt from start to end. Your last message is only the final report it asks for.')
{ user "$prompt"; asst m1 7 0 0 3; asst m2 5 5 100 5; } > "$sub/agent-w2.jsonl"
substop "$F" w2 "$sub/agent-w2.jsonl" >/dev/null
check "subagent mode: a prompt without {{FOLDER}} and {{ID}} changes nothing; one with them gets Worker: <agent_id> and the whole transcript" \
  "unchanged=$unchanged worker=$(worker "$f" F1-03) tokens=$(tok "$f" F1-03) F1-04=$(worker "$f" F1-04)$(tok "$f" F1-04)" "unchanged=yes worker=w2 tokens=25 F1-04=pending"

task "$f" F1-09 ready - "Session: $S1" "Worker: pending"
prompt9=$(printf '%s\n' '{{FOLDER}} = agent_plans/p' '{{ID}} = F1-09')
{ user "$prompt9"; asst m1 4 4 100 4; } > "$sub/agent-w9.jsonl"
substop "$F" w9 "$sub/agent-w9.jsonl" >/dev/null
check "a worker whose task went back to ready: task.sh refuses the Worker: line, and the tokens still go to the task" \
  "worker=$(worker "$f" F1-09) tokens=$(tok "$f" F1-09)" "worker=pending tokens=12"

printf '%s\n' "Stop: the lines of the transcript"
G="$tmp/g"; data="$tmp/data-g"; g=$(plan "$G" p)
task "$g" F1-02 in-progress 2026-12-16T11:00Z "Session: $S1" "Desktop session: local_x"
{ user go; asst m1 1 1 0 1; asst m2 2 2 0 2 | tr -d '\n'; } > "$tmp/g.jsonl"
stop "$G" "$tmp/g.jsonl" >/dev/null
first=$(tok "$g" F1-02)
printf '\n' >> "$tmp/g.jsonl"
stop "$G" "$tmp/g.jsonl" >/dev/null
second=$(tok "$g" F1-02)
{ user go; asst m9 10 0 0 10; } > "$tmp/g.jsonl"
stop "$G" "$tmp/g.jsonl" >/dev/null
check "a last line still being written waits for the next Stop and counts once; a Desktop session: line is not the Session:; a transcript shorter than the mark counts from its start" \
  "$first $second $(tok "$g" F1-02)" "3 9 29"

printf '%s\n' "a plan below scripts_version 27"
H="$tmp/h"; data="$tmp/data-h"; old=$(plan "$H" p 26); new=$(plan "$H" r)
task "$old" F1-01 in-progress 2026-12-16T12:00Z "Session: $S1"
task "$old" F1-05 in-progress 2026-12-16T12:00Z "Session: $S1" "Worker: pending"
task "$new" F1-02 in-progress 2026-12-16T11:00Z "Session: $S1"
before=$(tasks_sum "$old")
transcript_136 go > "$tmp/h.jsonl"
out=$(stop "$H" "$tmp/h.jsonl")
transcript_136 "Worker of the plan p (folder agent_plans/p)." > "$wf/agent-w5.jsonl"
meta "$wf/agent-w5.jsonl" "F1-05 worker"
out="$out$(substop "$H" w5 "$wf/agent-w5.jsonl")"
unchanged=no
if [ "$(tasks_sum "$old")" = "$before" ]; then unchanged=yes; fi
check "a plan at scripts_version 26 stays untouched (Stop and SubagentStop), silently; the task of the session in a plan at 27 gets the turn" \
  "out=$out old=$unchanged new=$(tok "$new" F1-02)" "out= old=yes new=136"

printf '%s\n' "without jq, without CLAUDE_PLUGIN_DATA, a payload that is not one"
I="$tmp/i"; data="$tmp/data-i"; i=$(plan "$I" p)
task "$i" F1-02 in-progress 2026-12-16T11:00Z "Session: $S1"
transcript_136 go > "$tmp/i.jsonl"
nojq="$tmp/nojq"
mkdir -p "$nojq"
for t in sh cat awk sed grep head tail tr wc date mkdir mktemp rm mv cp basename dirname ps env sort cksum; do
  if p=$(tool_path "$t"); then ln -s "$p" "$nojq/$t"; fi
done
shp=$(tool_path sh)
payload=$(stop_payload "$I" "$tmp/i.jsonl")
rc1=$(printf '%s\n' "$payload" | CLAUDE_PLUGIN_DATA="$data" PATH="$nojq" "$shp" "$hook_sh" 2>&1; printf '%s' $?)
rc2=$(printf '%s\n' "$payload" | sh "$hook_sh" 2>&1; printf '%s' $?)
rc3=$(CLAUDE_PLUGIN_DATA="$data" sh "$hook_sh" </dev/null 2>&1; printf '%s' $?)
rc4=$(printf 'junk\n' | CLAUDE_PLUGIN_DATA="$data" sh "$hook_sh" 2>&1; printf '%s' $?)
check "without jq, without CLAUDE_PLUGIN_DATA, with empty stdin and with stdin that is not JSON: silence, exit 0, no sum and no mark, so the next real Stop still sums the whole transcript" \
  "$rc1 $rc2 $rc3 $rc4 $(stop "$I" "$tmp/i.jsonl")tokens=$(tok "$i" F1-02)" "0 0 0 0 tokens=136"

suite_end
