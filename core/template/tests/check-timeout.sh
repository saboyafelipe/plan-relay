#!/bin/sh
# shellcheck disable=SC2009 # "ps -A -o args=" is the POSIX way to list processes; pgrep is not everywhere
# Exercises the time limit of "task.sh close" under the given shell (default /bin/sh) and prints one
# line per check. The limit is plain sh because macOS has no timeout(1), and it has to behave the same
# under bash-as-sh (macOS) and dash (Ubuntu, where the CI runs this): no job control, which dash
# refuses without a terminal. The suite core/template/tests/run.sh runs this file with /bin/sh.
# Usage: sh core/template/tests/check-timeout.sh [shell]
# Exits 0 when every check passes, 1 when one fails.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
SH=${1:-/bin/sh}
tmp=$(mktemp -d) || exit 2
trap 'rm -rf "$tmp"' EXIT
fail=0

# A plan in the test language, with one task whose Done when is the command under test.
mkdir -p "$tmp/agent_plans/t/phase-1-a" "$tmp/work" || exit 2
printf '{"contract": 1, "name": "t", "source": null, "created": "2026-11-15T09:00Z", "language": "x-test"}\n' > "$tmp/agent_plans/t/plan.json"
cp "$here/../task.sh" "$tmp/agent_plans/t/task.sh" || exit 2

check() { # <name> <result of a test: 0 is ok>
  if [ "$2" = 0 ]; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi
}

# run_close <limit in seconds> <command>: closes the task whose only item is the command.
# $code is the exit code that task.sh reports for the command (0 when it closed), $secs the time spent,
# $out the output after the first line of the refusal.
run_close() {
  # shellcheck disable=SC2016 # the backticks are the markdown of the Done when item, not a command
  printf 'Status: in-progress\nType: code\n\n# F1-01 - T\n\n## Done when\n\n- [x] `%s`\n\n## Log\n' "$2" > "$tmp/agent_plans/t/phase-1-a/F1-01-t.md"
  start=$(date +%s)
  (cd "$tmp/work" && TASK_TEST_LIMIT=$1 "$SH" "$tmp/agent_plans/t/task.sh" close F1-01 > "$tmp/stdout" 2> "$tmp/stderr")
  rc=$?
  secs=$(($(date +%s) - start))
  if [ "$rc" = 0 ]; then code=0; else code=$(sed -n '1s/^x-test:task.doneWhenFailed F1-01 \([0-9]*\) .*/\1/p' "$tmp/stderr"); fi
  out=$(sed '1d' "$tmp/stderr")
}

# 1. the limit is hit: about 2 s, code 124
run_close 2 'sleep 10'
if [ "$code" = 124 ] && [ "$secs" -ge 1 ] && [ "$secs" -le 5 ]; then r=0; else r=1; fi; check "sleep 10 under 2 s: code $code, ${secs}s" "$r"

# 2. finishes in time: closes, with no waiting for the limit
run_close 5 'true'
if [ "$code" = 0 ] && [ "$secs" -le 2 ]; then r=0; else r=1; fi; check "true under 5 s: code $code, ${secs}s" "$r"

# 3. the command's own exit code is kept
run_close 5 'exit 7'
if [ "$code" = 7 ]; then r=0; else r=1; fi; check "exit 7 kept: code $code" "$r"

# 4. stdout and stderr are shown, in the order written
run_close 5 'echo out; echo err >&2; exit 1'
if [ "$out" = "out
err" ]; then r=0; else r=1; fi; check "output kept: $(echo "$out" | tr '\n' ' ')" "$r"

# 5. output written before the limit survives the kill
run_close 1 'echo before; sleep 10; echo after'
if [ "$code" = 124 ] && [ "$out" = "before" ]; then r=0; else r=1; fi; check "output before the kill kept: $out" "$r"

# 6. grandchildren die with the command, no orphan sleep
run_close 1 'sleep 37 & sleep 37; wait'
sleep 1
n=$(ps -A -o args= | grep -c '[s]leep 37')
if [ "$n" = 0 ]; then r=0; else r=1; fi; check "no grandchild left: $n" "$r"

# 7. the watcher does not outlive a fast command
run_close 41 'true'
sleep 1
n=$(ps -A -o args= | grep -c '[s]leep 41')
if [ "$n" = 0 ]; then r=0; else r=1; fi; check "no watcher left: $n" "$r"

# 8. a command that ignores TERM is killed after the grace period. Its own sleep length, so that the count
# sees only this case.
run_close 1 'trap "" TERM; sleep 38'
if [ "$code" = 124 ] && [ "$secs" -le 6 ]; then r=0; else r=1; fi; check "TERM ignored, KILL after grace: code $code, ${secs}s" "$r"
sleep 1
n=$(ps -A -o args= | grep -c '[s]leep 38')
if [ "$n" = 0 ]; then r=0; else r=1; fi; check "nothing left after KILL: $n" "$r"

# 9. a command that keeps forking: a child born between the ps and the kill of the limit is not left
# behind when its parent dies
# shellcheck disable=SC2016 # $p belongs to the command under test, not to this script
run_close 1 'while :; do sleep 39 & p=$!; sleep 0.01; kill $p; done'
sleep 1
n=$(ps -A -o args= | grep -c '[s]leep 39')
if [ "$n" = 0 ]; then r=0; else r=1; fi; check "no child of a forking command left: $n" "$r"

exit "$fail"
