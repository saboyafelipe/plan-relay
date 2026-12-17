#!/bin/sh
# Tests the verbs of the plan history of the template task.sh (scripts version 27): archive, tokens,
# session, timeline, and what claim, close and release write besides the header. The contract edit cases
# (core/contract/conformance/edits/) cover each verb on one example; these cover the options, the refusals
# and the paths that a case does not reach. run.sh runs this suite too.
# Usage: sh core/template/tests/history.sh
# Needs nothing but sh and the POSIX tools. Exits 0 with "all good" when every test passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
template=$(dirname "$here")
# shellcheck source=tools/tests/lib.sh
. "$here/../../../tools/tests/lib.sh"
suite_start core/template/tests/history.sh 120
# The suite runs task.sh without the session of whoever runs it, except in the tests of the session.
unset CLAUDE_CODE_SESSION_ID

root="$tmp/hist"
hp="$root/agent_plans/hp"
# hist_new: a plan with three tasks (done, ready, in-progress) in the language x-test.
hist_new() {
  if [ -n "${KEEP_ARCHIVE:-}" ]; then rm -rf "$hp"; else rm -rf "$root"; fi
  mkdir -p "$hp/phase-1-a" || exit 2
  cp "$template/task.sh" "$hp/" || exit 2
  printf '{"contract": 1, "name": "hp", "language": "x-test"}\n' > "$hp/plan.json"
  printf 'Status: done\nStarted: 2026-11-17T08:00Z\nFinished: 2026-11-17T08:30Z\nType: code\n\n# F1-01 - One\n' > "$hp/phase-1-a/F1-01-one.md"
  printf 'Status: ready\nType: code\nBlocked by: F1-01\n\n# F1-02 - Two\n\n## Log\n\n- Session: s0-old\n' > "$hp/phase-1-a/F1-02-two.md"
  printf 'Status: in-progress\nStarted: 2026-11-17T09:00Z\nType: code\n\n# F1-03 - Three\n\n## Log\n' > "$hp/phase-1-a/F1-03-three.md"
}
# run_tp <args>: task.sh output (stdout and stderr) and "rc=<code>", with the clock fixed.
run_tp() { TASK_TEST_NOW=2026-11-17T10:00Z sh "$hp/task.sh" "$@" 2>&1; echo "rc=$?"; }
usage_line="x-test:task.usage agent_plans/hp
rc=1"
task_text() { cat "$hp/phase-1-a/$1"; }

# --- usage: each verb takes only its own options --------------------------------------------------
hist_new
check "usage: tokens without --add" "$(run_tp tokens F1-03)" "$usage_line"
check "usage: tokens with an option of another verb" "$(run_tp tokens F1-03 --add 1 --session s1)" "$usage_line"
check "usage: --add without a value" "$(run_tp tokens F1-03 --add)" "$usage_line"
check "usage: --add with an empty value" "$(run_tp tokens F1-03 --add '')" "$usage_line"
check "usage: --add given twice" "$(run_tp tokens F1-03 --add 1 --add 2)" "$usage_line"
check "usage: --session given twice" "$(run_tp session F1-03 --session a --session b)" "$usage_line"
check "usage: a value with a tab" "$(run_tp session F1-03 --session "a$(printf '\t')b")" "$usage_line"
check "usage: a value with a line break" "$(run_tp session F1-03 --session "a
b")" "$usage_line"
check "usage: a value with a carriage return" "$(run_tp session F1-03 --session "a$(printf '\r')b")" "$usage_line"
check "usage: --run given twice" "$(run_tp claim F1-02 --run --run)" "$usage_line"
check "usage: claim takes no --worker" "$(run_tp claim F1-02 --worker w1)" "$usage_line"
check "usage: close takes no --session" "$(run_tp close F1-03 --session s1)" "$usage_line"
check "usage: release takes no --run" "$(run_tp release F1-03 --run)" "$usage_line"
check "usage: session takes no --run" "$(run_tp session F1-03 --session s1 --run)" "$usage_line"
check "usage: timeline without a kind" "$(run_tp timeline)" "$usage_line"
check "usage: timeline takes no --worker" "$(run_tp timeline handoff --worker w1)" "$usage_line"
check "usage: archive without --yes" "$(run_tp archive)" "$usage_line"
check "usage: archive with an id" "$(run_tp archive F1-01 --yes)" "$usage_line"
check "usage: archive --yes with --json" "$(run_tp archive --yes --json)" "$usage_line"
check "usage: trash takes no new option" "$(run_tp trash --yes --session s1)" "$usage_line"
check "usage: nothing changed by any of them" "$(task_text F1-03-three.md | sed -n 1p)|$(test -e "$hp/notes" && echo notes)|$(test -d "$root/agent_plans/_archive" && echo archive)" "Status: in-progress||"
check "--help lists the new verbs" "$(sh "$hp/task.sh" --help | grep -c 'task.helpSession\|task.helpTokens\|task.helpTimeline\|task.helpArchive')" "4"
check "an unknown verb names the new ones" "$(run_tp nothing F1-01 | sed -n 1p)" "x-test:task.unknownAction nothing"

# --- tokens ---------------------------------------------------------------------------------------
hist_new
check "tokens: creates the line after Started: on an in-progress task" "$(run_tp tokens F1-03 --add 10 | tail -1)|$(task_text F1-03-three.md | sed -n 1,4p | tr '\n' '/')" "rc=0|Status: in-progress/Started: 2026-11-17T09:00Z/Tokens: 10/Type: code/"
check "tokens: adds to the line, which stays where it is" "$(run_tp tokens F1-03 --add 5 | tail -1)|$(task_text F1-03-three.md | grep -c '^Tokens: 15$')" "rc=0|1"
check "tokens: a done task takes tokens and stays done" "$(run_tp tokens F1-01 --add 7 | tail -1)|$(task_text F1-01-one.md | sed -n 1,5p | tr "\n" "/")" "rc=0|Status: done/Started: 2026-11-17T08:00Z/Finished: 2026-11-17T08:30Z/Tokens: 7/Type: code/"
check "tokens: a ready task takes tokens too" "$(run_tp tokens F1-02 --add 0 | tail -1)|$(task_text F1-02-two.md | sed -n 2p)" "rc=0|Tokens: 0"
check "tokens: --add 0 on an existing line changes nothing" "$(run_tp tokens F1-03 --add 0 | tail -1)|$(task_text F1-03-three.md | grep -c '^Tokens: 15$')" "rc=0|1"
check "tokens: leading zeros and a big sum are written in base 10" "$(run_tp tokens F1-03 --add 0000000001999999985 | tail -1)|$(task_text F1-03-three.md | grep '^Tokens:')" "rc=0|Tokens: 2000000000"
check "tokens: a sign, a point and a space are refused with the id and the value" "$(run_tp tokens F1-03 --add +5 | sed -n 1p)|$(run_tp tokens F1-03 --add 1.5 | sed -n 1p)|$(run_tp tokens F1-03 --add '1 2' | sed -n 1p)" "x-test:task.tokensInvalid F1-03 +5|x-test:task.tokensInvalid F1-03 1.5|x-test:task.tokensInvalid F1-03 1 2"
check "tokens: nothing goes to the ## Log" "$(task_text F1-03-three.md | sed -n '/^## Log/,$p' | wc -l | tr -d ' ')" "1"
check "tokens: an unknown task is task.notFound" "$(run_tp tokens F9-99 --add 1 | sed -n 1p)" "x-test:task.notFound F9-99 agent_plans/hp"
printf 'Status: ready\r\nType: code\r\n\r\n# F1-04 - Four\r\n' > "$hp/phase-1-a/F1-04-four.md"
run_tp tokens F1-04 --add 3 >/dev/null
check "tokens: a CRLF task stays CRLF, the new line included" "$(od -c "$hp/phase-1-a/F1-04-four.md" | sed -n 1,3p | tr -s ' ' | tr -d '\n')" "$(printf 'Status: ready\r\nTokens: 3\r\nType: code\r\n\r\n# F1-04 - Four\r\n' | od -c | sed -n 1,3p | tr -s ' ' | tr -d '\n')"
printf 'Tokens: 5\nTokens: 7\nStatus: ready\n\n# F1-05 - Five\n' > "$hp/phase-1-a/F1-05-five.md"
run_tp tokens F1-05 --add 1 >/dev/null
check "tokens: the last repeated line is the one rewritten" "$(task_text F1-05-five.md | sed -n 1,2p | tr '\n' '/')" "Tokens: 5/Tokens: 8/"
rm -f "$hp/phase-1-a/F1-04-four.md" "$hp/phase-1-a/F1-05-five.md"

# --- Tokens: survives claim, close, release and reopen ---------------------------------------------
hist_new
run_tp tokens F1-02 --add 40 >/dev/null
run_tp claim F1-02 >/dev/null
check "claim keeps Tokens:" "$(task_text F1-02-two.md | grep -c '^Tokens: 40$')|$(task_text F1-02-two.md | sed -n 1p)" "1|Status: in-progress"
run_tp release F1-02 >/dev/null
check "release keeps Tokens:" "$(task_text F1-02-two.md | grep -c '^Tokens: 40$')|$(task_text F1-02-two.md | sed -n 1p)" "1|Status: ready"
run_tp claim F1-02 >/dev/null
printf '\n## Done when\n\n- [x] done\n' >> "$hp/phase-1-a/F1-02-two.md"
run_tp close F1-02 >/dev/null
check "close keeps Tokens:" "$(task_text F1-02-two.md | grep -c '^Tokens: 40$')|$(task_text F1-02-two.md | sed -n 1p)" "1|Status: done"
printf 'Status: abandoned\nGiven up by: owner\nTokens: 9\nType: code\n\n# F1-06 - Six\n' > "$hp/phase-1-a/F1-06-six.md"
run_tp reopen F1-06 >/dev/null
check "reopen keeps Tokens:" "$(task_text F1-06-six.md | sed -n 1,3p | tr '\n' '/')" "Status: ready/Tokens: 9/Type: code/"
rm -f "$hp/phase-1-a/F1-06-six.md"

# --- claim, session -------------------------------------------------------------------------------
hist_new
check "claim: no session, no markers, and the line has - as session" "$(run_tp claim F1-02 | tail -1)|$(task_text F1-02-two.md | grep -c 'Session: \(s\|$\)')|$(tail -1 "$hp/notes/timeline.tsv")" "rc=0|1|2026-11-17T10:00Z	claim	F1-02	-	-"
hist_new
check "claim: --session wins over the environment" "$(CLAUDE_CODE_SESSION_ID=from-env run_tp claim F1-02 --session from-option | tail -1)|$(task_text F1-02-two.md | tail -2 | tr '\n' '/')|$(cut -f4 "$hp/notes/timeline.tsv")" "rc=0|- Session: s0-old/- Session: from-option/|from-option"
hist_new
check "claim --run: Worker: pending goes last, after Session: and Desktop session:" "$(run_tp claim F1-02 --session s1 --desktop-session local_1 --run | tail -1)|$(task_text F1-02-two.md | tail -3 | tr '\n' '/')" "rc=0|- Session: s1/- Desktop session: local_1/- Worker: pending/"
check "claim: the same session twice in a row is not written twice" "$(run_tp release F1-02 | tail -1)|$(run_tp claim F1-02 --session s1 | tail -1)|$(task_text F1-02-two.md | grep -c '^- Session: s1$')" "rc=0|rc=0|1"
check "claim: a refusal appends nothing to the timeline" "$(run_tp claim F1-01 | sed -n 1p)|$(wc -l < "$hp/notes/timeline.tsv" | tr -d ' ')" "x-test:task.claimOnlyReady F1-01 done|3"

hist_new
check "session: the environment gives the session of a task in progress" "$(CLAUDE_CODE_SESSION_ID=s-env run_tp session F1-03 | tail -1)|$(task_text F1-03-three.md | tail -1)" "rc=0|- Session: s-env"
check "session: the same value again leaves the file as it was" "$(cksum < "$hp/phase-1-a/F1-03-three.md")|$(CLAUDE_CODE_SESSION_ID=s-env run_tp session F1-03 | tail -1)|$(cksum < "$hp/phase-1-a/F1-03-three.md")" "$(cksum < "$hp/phase-1-a/F1-03-three.md")|rc=0|$(cksum < "$hp/phase-1-a/F1-03-three.md")"
check "session --worker: the environment is not read" "$(CLAUDE_CODE_SESSION_ID=s-env run_tp session F1-03 --worker w1 | tail -1)|$(task_text F1-03-three.md | tail -2 | tr '\n' '/')" "rc=0|- Session: s-env/- Worker: w1/"
check "session --worker with --session writes both, in the order of the contract" "$(run_tp session F1-03 --worker w2 --session s2 --desktop-session local_2 | tail -1)|$(task_text F1-03-three.md | tail -3 | tr '\n' '/')" "rc=0|- Session: s2/- Desktop session: local_2/- Worker: w2/"
check "session: nothing to write is a usage error" "$(run_tp session F1-03)" "$usage_line"
check "session: a ready task is refused with the id and the status" "$(run_tp session F1-02 --session s1 | sed -n 1p)" "x-test:task.sessionNotInProgress F1-02 ready"
check "session: a done task is refused without --worker" "$(run_tp session F1-01 --session s1 | sed -n 1p)" "x-test:task.sessionNotInProgress F1-01 done"
check "session --worker: a ready task is refused" "$(run_tp session F1-02 --worker w1 | sed -n 1p)" "x-test:task.sessionNotInProgress F1-02 ready"
check "session: a task without a ## Log gets one at the end" "$(run_tp session F1-01 --worker w9 | tail -1)|$(task_text F1-01-one.md | tail -3 | tr '\n' '/')" "rc=0|## Log//- Worker: w9/"
check "session: no header line changed" "$(task_text F1-03-three.md | sed -n 1,3p | tr '\n' '/')" "Status: in-progress/Started: 2026-11-17T09:00Z/Type: code/"

# --- timeline -------------------------------------------------------------------------------------
hist_new
check "timeline: every field, spaces and empty ids dropped, notes/ created" "$(run_tp timeline run-start --tasks 'F1-01 , F1-02,,' --ref notes/run-2026-11-17.md --session s1 | tail -1)|$(cat "$hp/notes/timeline.tsv")" "rc=0|2026-11-17T10:00Z	run-start	F1-01,F1-02	s1	notes/run-2026-11-17.md"
check "timeline: a second line is appended and the first one stays" "$(run_tp timeline run-end | tail -1)|$(cat "$hp/notes/timeline.tsv")" "rc=0|2026-11-17T10:00Z	run-start	F1-01,F1-02	s1	notes/run-2026-11-17.md
2026-11-17T10:00Z	run-end	-	-	-"
check "timeline: the session from the environment" "$(CLAUDE_CODE_SESSION_ID=s-env run_tp timeline handoff | tail -1)|$(tail -1 "$hp/notes/timeline.tsv")" "rc=0|2026-11-17T10:00Z	handoff	-	s-env	-"
check "timeline: only run-start, run-end and handoff are written" "$(run_tp timeline close --tasks F1-01 | sed -n 1p)|$(run_tp timeline release | sed -n 1p)|$(run_tp timeline other | sed -n 1p)|$(wc -l < "$hp/notes/timeline.tsv" | tr -d ' ')" "x-test:task.timelineKind close|x-test:task.timelineKind release|x-test:task.timelineKind other|3"
check "timeline: no task file changed" "$(task_text F1-03-three.md | sed -n 1p)|$(find "$hp" -maxdepth 1 -name '.lock-*' | wc -l | tr -d ' ')" "Status: in-progress|0"
hist_new
check "close and release: the session comes from the environment only" "$(CLAUDE_CODE_SESSION_ID=s-env run_tp release F1-03 | tail -1)|$(run_tp claim F1-03 --session s-opt | tail -1)|$(sed 's/^[^	]*	//' "$hp/notes/timeline.tsv" | tr '\n' '/')" "rc=0|rc=0|release	F1-03	s-env	-/claim	F1-03	s-opt	-/"

# --- archive --------------------------------------------------------------------------------------
# A finished plan: done, cancelled and abandoned tasks. archive moves the whole folder to _archive/.
arch_new() {
  KEEP_ARCHIVE=$1 hist_new
  printf 'Status: done\nType: code\n\n# F1-02 - Two\n' > "$hp/phase-1-a/F1-02-two.md"
  printf 'Status: cancelled\nType: code\n\n# F1-03 - Three\n' > "$hp/phase-1-a/F1-03-three.md"
  printf 'Status: abandoned\nType: code\n\n# F1-04 - Four\n' > "$hp/phase-1-a/F1-04-four.md"
  mkdir -p "$hp/notes" "$hp/.tokens"
  printf 'x\n' > "$hp/.gitignore"
  printf 'x\n' > "$hp/.tokens/mark"
  printf 'x\n' > "$hp/notes/timeline.tsv"
  printf '# Summary\n' > "$hp/SUMMARY.md"
}
archived="$root/agent_plans/_archive"
arch_new
out_ar=$(sh "$hp/task.sh" archive --yes 2>"$tmp/ar-err"); rc_ar=$?
check "archive: exit 0, the destination from the project root on stdout, nothing on stderr" "$rc_ar|$out_ar|$(cat "$tmp/ar-err")" "0|agent_plans/_archive/hp|"
check "archive: the plan left agent_plans/ and is whole in _archive/, hidden files included" \
  "$(test -e "$hp" && echo left)|$(cd "$archived/hp" && find . -type f | sort | tr '\n' ' ')" \
  "|./.gitignore ./.tokens/mark ./SUMMARY.md ./notes/timeline.tsv ./phase-1-a/F1-01-one.md ./phase-1-a/F1-02-two.md ./phase-1-a/F1-03-three.md ./phase-1-a/F1-04-four.md ./plan.json ./task.sh "
check "archive: no .gitignore written in _archive/, and no lock or temporary left" "$(test -e "$archived/.gitignore" && echo gitignore)|$(find "$archived" -name '.lock-*' -o -name '*.tmp.*' | wc -l | tr -d ' ')" "|0"
check "archive: the plan's own .gitignore is as it was" "$(cat "$archived/hp/.gitignore")" "x"
check "archive: the moved plan's task.sh still reads it" "$(sh "$archived/hp/task.sh" timeline run-start --session s1 >/dev/null 2>&1; echo $?)" "0"
arch_new 1
check "archive: the same name gets -2" "$(sh "$hp/task.sh" archive --yes 2>&1)" "agent_plans/_archive/hp-2"
arch_new 1
check "archive: then -3, never overwriting" "$(sh "$hp/task.sh" archive --yes 2>&1)|$(find "$archived" -mindepth 1 -maxdepth 1 | sed 's|.*/||' | sort | tr '\n' ' ')" "agent_plans/_archive/hp-3|hp hp-2 hp-3 "
check "archive: the first plan was not touched by the others" "$(find "$archived/hp" -type f | wc -l | tr -d ' ')" "10"

arch_new 1
printf 'Status: ready\nType: code\n\n# F1-05 - Five\n' > "$hp/phase-1-a/F1-05-five.md"
printf 'Status: in-progress\nType: code\n\n# F1-06 - Six\n' > "$hp/phase-1-a/F1-06-six.md"
printf 'Status: draft\nType: code\n\n# F1-07 - Seven\n' > "$hp/phase-1-a/F1-07-seven.md"
printf 'Type: code\n\n# F1-08 - Eight\n' > "$hp/phase-1-a/F1-08-eight.md"
check "archive: ready, in-progress, draft and invalid tasks refuse it, ids in plan order" "$(run_tp archive --yes)" "x-test:task.archiveOpen F1-05, F1-06, F1-07, F1-08
rc=1"
check "archive: a refused archive moves nothing and leaves no lock" "$(test -d "$hp" && echo kept)|$(find "$archived" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')|$(find "$hp" -maxdepth 1 -name '.lock-*' | wc -l | tr -d ' ')" "kept|3|0"
rm -f "$hp/phase-1-a/F1-05-five.md" "$hp/phase-1-a/F1-06-six.md" "$hp/phase-1-a/F1-07-seven.md" "$hp/phase-1-a/F1-08-eight.md"
mkdir "$hp/.lock-F1-04"
printf '%s %s %s\n' "$(uname -n)" "$$" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$hp/.lock-F1-04/owner"
out_ar=$(TASK_LOCK_WAIT=1 sh "$hp/task.sh" archive --yes 2>&1); rc_ar=$?
check "archive: a live lock refuses naming the task, and nothing moves" "$rc_ar|$(printf '%s\n' "$out_ar" | sed 's/ agent_plans.*//')|$(test -d "$hp" && echo kept)" "1|x-test:task.lockBusy F1-04|kept"
rm -rf "$hp/.lock-F1-04"
out_ar=$(TASK_TEST_FAIL_RENAME=1 sh "$hp/task.sh" archive --yes 2>&1); rc_ar=$?
check "archive: a move that fails exits 1 with task.archiveFailed, the plan stays and no lock is left" \
  "$rc_ar|$out_ar|$(test -d "$hp" && echo kept)|$(find "$hp" -maxdepth 1 -name '.lock-*' | wc -l | tr -d ' ')" \
  "1|x-test:task.archiveFailed agent_plans/hp agent_plans/_archive/hp-4|kept|0"
mkdir -p "$tmp/outside-hp"
cp -R "$hp" "$tmp/outside-hp/hp"
out_ar=$(sh "$tmp/outside-hp/hp/task.sh" archive --yes 2>&1); rc_ar=$?
check "archive: a plan outside agent_plans/ is refused with task.archiveOutside, nothing moves" "$rc_ar|$out_ar|$(test -d "$tmp/outside-hp/hp" && echo kept)|$(test -e "$tmp/outside-hp/_archive" && echo archive)" "1|x-test:task.archiveOutside hp|kept|"
out_ar=$(sh "$archived/hp/task.sh" archive --yes 2>&1); rc_ar=$?
check "archive: a plan already in _archive/ is refused the same way" "$rc_ar|$out_ar" "1|x-test:task.archiveOutside hp"
mkdir -p "$tmp/empty/agent_plans/ep"
cp "$template/task.sh" "$tmp/empty/agent_plans/ep/"
printf '{"contract": 1, "name": "ep", "language": "x-test"}\n' > "$tmp/empty/agent_plans/ep/plan.json"
check "archive: a plan without tasks is accepted" "$(sh "$tmp/empty/agent_plans/ep/task.sh" archive --yes 2>&1)" "agent_plans/_archive/ep"

suite_end
