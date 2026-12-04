#!/bin/sh
# Tests watch-plans.sh, the SessionStart and FileChanged hook that hands Claude Code the folders
# of agent_plans/ to watch (watchPaths) and leaves the stamp the panel mod polls.
# Usage: sh agents/claude-code/agent-scripts/tests/watch-plans.sh (tests/run.sh runs this suite)
# Needs jq. Exits 0 and prints "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
adapter=$(dirname "$scripts")
hook_sh="$scripts/watch-plans.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../../tools/tests/lib.sh"
suite_start agents/claude-code/agent-scripts/tests/watch-plans.sh 60 jq
unset CLAUDE_PROJECT_DIR

p="$tmp/project"
base="$p/agent_plans"
mkdir -p "$base/alpha/phase-0-start" "$base/alpha/phase-1-next" "$base/alpha/notes" "$base/alpha/spec" \
  "$base/beta" "$base/_ideas" "$base/_trash/old-20261101T000000Z/phase-0-x" "$base/.plan-relay"
printf 'x\n' > "$base/README.md"
signal="$base/.plan-relay/changed"

# start <cwd>: a SessionStart payload; changed <path> <event> <cwd>: a FileChanged one
start() { printf '{"session_id":"s1","hook_event_name":"SessionStart","source":"startup","cwd":"%s"}\n' "$1"; }
changed() { printf '{"session_id":"s1","hook_event_name":"FileChanged","file_path":"%s","event":"%s","cwd":"%s"}\n' "$1" "$2" "$3"; }
# paths <output>: "<hookEventName> <watchPaths sorted, one line>", read by jq; empty if not JSON
paths() { printf '%s' "$1" | jq -r '.hookSpecificOutput | .hookEventName + " " + (.watchPaths | sort | join(" "))' 2>/dev/null; }
expected="$base $base/_ideas $base/alpha $base/alpha/notes $base/alpha/phase-0-start $base/alpha/phase-1-next $base/beta"

printf '%s\n' "watch-plans.sh: SessionStart"
check "SessionStart (CLAUDE_PROJECT_DIR): agent_plans/, each plan, its phase-* and notes/, and _ideas/" \
  "$(paths "$(start /elsewhere | CLAUDE_PROJECT_DIR="$p" sh "$hook_sh")")" "SessionStart $expected"
check "SessionStart without the variable: the project is the payload's cwd" \
  "$(paths "$(start "$p" | sh "$hook_sh")")" "SessionStart $expected"
check "SessionStart leaves _trash/, dot folders, other plan folders and files out" \
  "$(start "$p" | sh "$hook_sh" | jq -r '.hookSpecificOutput.watchPaths[]' | grep -c -e _trash -e '\.plan-relay' -e '/spec' -e README)" "0"
check "SessionStart writes no stamp" "$( [ -e "$signal" ] && printf yes || printf no)" "no"
mkdir -p "$tmp/empty"
check "SessionStart in a project without agent_plans/: nothing" "$(start "$tmp/empty" | sh "$hook_sh")" ""
check "SessionStart in a project without agent_plans/: creates nothing" "$(find "$tmp/empty" -mindepth 1 | wc -l | tr -d ' ')" "0"
q="$tmp/a \"b\" c"
mkdir -p "$q/agent_plans"
check "double quotes and a space in the project path" \
  "$(start /x | CLAUDE_PROJECT_DIR="$q" sh "$hook_sh" | jq -r '.hookSpecificOutput.watchPaths[0]')" "$q/agent_plans"

printf '%s\n' "watch-plans.sh: FileChanged"
task="$base/alpha/phase-0-start/F0-01-x.md"
out=$(changed "$task" change "$p" | sh "$hook_sh")
check "a file of agent_plans/ changed: nothing on stdout" "$out" ""
check "a file of agent_plans/ changed: the stamp names it" "$(sed -n 's/^[0-9]* [0-9]* //p' "$signal")" "$task"
check "the stamp is one line: <epoch seconds> <process> <path>" "$(grep -c '^[0-9][0-9]* [0-9][0-9]* /' "$signal")" "1"
check "the stamp folder keeps itself out of git" "$(cat "$base/.plan-relay/.gitignore")" "*"
first=$(cat "$signal")
changed "$task" change "$p" | sh "$hook_sh"
check "the same file changed again in the same second: a different stamp" "$( [ "$(cat "$signal")" != "$first" ] && printf yes || printf no)" "yes"
check "no temporary file left beside the stamp" "$(find "$base/.plan-relay" -mindepth 1 | sed 's|.*/||' | sort | tr '\n' ' ')" ".gitignore changed "

before=$(cat "$signal")
changed "$p/src/index.ts" change "$p" | sh "$hook_sh"
check "a file outside agent_plans/: no stamp" "$(cat "$signal")" "$before"
mkdir -p "$p/agent_plans_old"
changed "$p/agent_plans_old/x.md" change "$p" | sh "$hook_sh"
check "a sibling folder whose name starts with agent_plans: no stamp" "$(cat "$signal")" "$before"
changed "$signal" change "$p" | sh "$hook_sh"
check "the stamp itself changed: no new stamp (no loop)" "$(cat "$signal")" "$before"
changed "$base/.plan-relay/changed.tmp.1" add "$p" | sh "$hook_sh"
check "a file of the stamp folder: no new stamp" "$(cat "$signal")" "$before"
check "a file outside agent_plans/: nothing on stdout" "$(changed "$p/src/index.ts" add "$p" | sh "$hook_sh")" ""
check "FileChanged with CLAUDE_PROJECT_DIR" "$(changed "$task" change /elsewhere | CLAUDE_PROJECT_DIR="$p" sh "$hook_sh"; sed -n 's/^[0-9]* [0-9]* //p' "$signal")" "$task"

mkdir -p "$base/gamma/phase-0-a"
out=$(changed "$base/gamma" add "$p" | sh "$hook_sh")
check "a plan folder born: the stamp names it" "$(sed -n 's/^[0-9]* [0-9]* //p' "$signal")" "$base/gamma"
check "a plan folder born: watchPaths again, with the new plan and its phase" \
  "$(paths "$out")" "FileChanged $base $base/_ideas $base/alpha $base/alpha/notes $base/alpha/phase-0-start $base/alpha/phase-1-next $base/beta $base/gamma $base/gamma/phase-0-a"
mkdir -p "$base/alpha/phase-2-more"
out=$(changed "$base/alpha/phase-2-more" change "$p" | sh "$hook_sh")
check "a folder that changed (whatever the event): watchPaths again" "$(paths "$out" | grep -c 'alpha/phase-2-more')" "1"
out=$(changed "$base/beta/README.md" unlink "$p" | sh "$hook_sh")
check "a file removed: watchPaths again" "$(paths "$out" | sed 's/ .*//')" "FileChanged"
out=$(changed "$base/beta/new.md" add "$p" | sh "$hook_sh")
check "a file added: watchPaths again" "$(paths "$out" | sed 's/ .*//')" "FileChanged"

r="$tmp/readonly"
mkdir -p "$r/agent_plans/x"
chmod 555 "$r/agent_plans"
check "agent_plans/ that cannot be written: exit code 0" "$(changed "$r/agent_plans/x/a.md" change "$r" | sh "$hook_sh" >/dev/null 2>&1; printf '%s' $?)" "0"
check "agent_plans/ that cannot be written: nothing on stderr" "$(changed "$r/agent_plans/x/a.md" change "$r" | sh "$hook_sh" 2>&1 >/dev/null)" ""
chmod 755 "$r/agent_plans"

printf '%s\n' "watch-plans.sh: other input"
check "empty stdin: nothing, exit code 0" "$(printf '' | sh "$hook_sh"; printf '%s' $?)" "0"
check "another event: nothing" "$(printf '{"hook_event_name":"Stop","cwd":"%s"}' "$p" | sh "$hook_sh")" ""
check "FileChanged without file_path: nothing" "$(printf '{"hook_event_name":"FileChanged","cwd":"%s"}' "$p" | sh "$hook_sh")" ""
check "nothing on stderr (SessionStart)" "$(start "$p" | sh "$hook_sh" 2>&1 >/dev/null)" ""

# hooks.json: the script on SessionStart and FileChanged, without a matcher (a FileChanged
# matcher would also name files to watch in the working directory)
h="$adapter/hooks/hooks.json"
for e in SessionStart FileChanged; do
  check "hooks.json: $e runs watch-plans.sh, without a matcher" "$(jq -r --arg e "$e" '[.hooks[$e][]? | select(has("matcher") | not) | .hooks[] | .command] | map(select(. == "sh \"${CLAUDE_PLUGIN_ROOT}\"/scripts/watch-plans.sh")) | length' "$h")" "1"
done

suite_end
