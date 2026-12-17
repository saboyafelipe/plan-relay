#!/bin/sh
# Tests plan-summary.sh: the data half of SUMMARY.md of a finished plan (header keys, phases,
# counts, escalations in the autopilot logs, tokens, --pr), the title by the language of the plan,
# the refusal of an open plan, and rewriting that keeps the narrative.
# Everything in a temporary directory. Usage: sh core/scripts/tests/plan-summary.sh
# Needs jq. Exits 0 with "all good" when everything passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
scripts=$(dirname "$here")
ps="$scripts/plan-summary.sh"
root=$(dirname "$(dirname "$scripts")")
demo="$root/fixtures/demo-project/agent_plans/site-de-receitas"
# shellcheck source=tools/tests/lib.sh
. "$here/../../../tools/tests/lib.sh"
suite_start core/scripts/tests/plan-summary.sh 60 jq

# the fixture: a finished plan with two phases, a cancelled task, a subtask and two autopilot logs
plan="$tmp/agent_plans/receitas"
mkdir -p "$plan/phase-0-base" "$plan/phase-2-fim" "$plan/notes"
cp "$demo/status.sh" "$plan/status.sh"
printf '{"contract": 1, "name": "receitas", "language": "pt-BR", "shape": "narrow"}\n' > "$plan/plan.json"
printf 'Status: done\nType: code\nStarted: 2026-12-16T21:10Z\nFinished: 2026-12-16T22:00Z\nTokens: 1000\n\n# F0-01 - um\n' > "$plan/phase-0-base/F0-01-a.md"
printf 'Status: done\nType: code\nBlocked by: F0-01\nStarted: 2026-12-16T22:05Z\nFinished: 2026-12-17T02:30Z\nTokens: 5\nTokens: 2500\n\n# F0-02 - dois\n' > "$plan/phase-0-base/F0-02-b.md"
printf 'Status: done\nType: code\nBlocked by: F0-02\nStarted: 2026-12-17T09:00Z\nFinished: 2026-12-18T10:00Z\n\n# F0-02.1 - subtask\n' > "$plan/phase-0-base/F0-02.1-c.md"
printf 'Status: cancelled\nType: code\n\n# F0-03 - cancelada\n' > "$plan/phase-0-base/F0-03-d.md"
printf 'Status: abandoned\nType: human\n\n# F2-01 - saiu\n' > "$plan/phase-2-fim/F2-01-a.md"
printf 'Status: done\nType: code\nStarted: 2026-12-19T09:00Z\nFinished: 2026-12-20T17:45Z\nTokens: 40\n\n# F2-02 - fim\n\nTokens: 999999\n' > "$plan/phase-2-fim/F2-02-b.md"
cat > "$plan/notes/run-2026-12-16.md" <<'EOF'
# Run 2026-12-16

## Preflight

- Escalation: this line is outside the tasks and does not count

## Tasks

### 10:00 F0-01 — COMPLETED
- Tier: mid
- Escalation: —

### 10:30 F0-02 — COMPLETED
- Tier: mid → senior
- Escalation: escalated from mid to senior: the contract was hard

### 11:00 F0-02.1 — COMPLETED
- Tier: junior
- Escalation: não escala

## Closing
EOF
cat > "$plan/notes/run-2026-12-19.md" <<'EOF'
## Tasks

### F2-02 — COMPLETED
- Nível: mid
- Escalada: escalou de mid para senior; o teste não passava

### F2-03 — COMPLETED
- Nível: mid
- Escalada: relançada com senior
EOF
printf 'not a log\n' > "$plan/notes/README.md"

# key <file> <key>: the value of the first "<key>: …" line of the file
key() { sed -n "s/^$2: //p" "$1" | sed -n '1p'; }

printf '%s\n' "plan-summary.sh"
out=$(sh "$ps" "$plan")
check "prints the path written" "$out" "$plan/SUMMARY.md"
s="$plan/SUMMARY.md"
check "Plan: the folder name" "$(key "$s" Plan)" "receitas"
check "Started: the earliest of the tasks" "$(key "$s" Started)" "2026-12-16T21:10Z"
check "Finished: the latest of the tasks" "$(key "$s" Finished)" "2026-12-20T17:45Z"
check "Archived: the time it ran, in UTC" "$(key "$s" Archived | grep -c -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$')" "1"
check "Phase 0: earliest start and latest finish" "$(key "$s" 'Phase 0')" "2026-12-16T21:10Z 2026-12-18T10:00Z"
check "Phase 2 keeps the number of its folder" "$(key "$s" 'Phase 2')" "2026-12-19T09:00Z 2026-12-20T17:45Z"
check "no line for a phase without a done task or invented" "$(grep -c '^Phase ' "$s")" "2"
check "Tasks done:" "$(key "$s" 'Tasks done')" "4"
check "Tasks cancelled:" "$(key "$s" 'Tasks cancelled')" "1"
check "Tasks abandoned:" "$(key "$s" 'Tasks abandoned')" "1"
check "Subtasks: ids with a .<k> part" "$(key "$s" Subtasks)" "1"
check "Escalations: only the entries under Tasks that escalated" "$(key "$s" Escalations)" "3"
check "Runs: only notes/run-*.md" "$(key "$s" Runs)" "2"
check "Tokens: the last Tokens: of each header, summed, none in the body" "$(key "$s" Tokens)" "3540"
check "no PR: without --pr" "$(grep -c '^PR:' "$s")" "0"
check "title in the language of the plan (pt-BR)" "$(grep -c '^# receitas — resumo$' "$s")" "1"
check "header, blank line, title" "$(sed -n '14,15p' "$s" | tr '\n' '|')" "|# receitas — resumo|"

printf '%s\n' "--pr and the narrative"
printf '\nA narrativa fica.\n\n## Detalhe\nMais texto.\n' >> "$s"
sh "$ps" "$plan" --pr https://github.com/o/r/pull/31 > /dev/null
check "--pr writes PR:" "$(key "$s" PR)" "https://github.com/o/r/pull/31"
check "the narrative below the title stays" "$(sed -n '/^# receitas/,$p' "$s" | grep -c -E 'A narrativa fica|Mais texto')" "2"
check "the header is not duplicated" "$(grep -c '^Plan:' "$s")" "1"
sh "$ps" "$plan" > /dev/null
check "rewriting without --pr takes PR: off" "$(grep -c '^PR:' "$s")" "0"
check "and still keeps the narrative" "$(grep -c 'A narrativa fica' "$s")" "1"
check "a trailing slash on the folder works" "$(sh "$ps" "$plan/")" "$plan/SUMMARY.md"
check "--pr without a url → exit 2" "$(sh "$ps" "$plan" --pr >/dev/null 2>&1; printf '%s' $?)" "2"
check "unknown option → exit 2" "$(sh "$ps" "$plan" --x >/dev/null 2>&1; printf '%s' $?)" "2"
check "no argument → exit 2" "$(sh "$ps" >/dev/null 2>&1; printf '%s' $?)" "2"
check "folder without status.sh → exit 1" "$(sh "$ps" "$tmp/none" >/dev/null 2>&1; printf '%s' $?)" "1"

printf '%s\n' "english plan, no log, no tokens"
en="$tmp/agent_plans/recipes"
mkdir -p "$en/phase-0-a"
cp "$demo/status.sh" "$en/status.sh"
printf '{"contract": 1, "name": "recipes", "language": "en", "shape": "narrow"}\n' > "$en/plan.json"
printf 'Status: done\nType: code\nStarted: 2026-12-16T21:10Z\nFinished: 2026-12-16T22:00Z\n\n# F0-01 - one\n' > "$en/phase-0-a/F0-01-a.md"
sh "$ps" "$en" > /dev/null
check "title in English" "$(grep -c '^# recipes — summary$' "$en/SUMMARY.md")" "1"
check "Tokens: 0 when none has one" "$(key "$en/SUMMARY.md" Tokens)" "0"
check "Runs: 0 without notes/" "$(key "$en/SUMMARY.md" Runs)" "0"
check "Escalations: 0 without logs" "$(key "$en/SUMMARY.md" Escalations)" "0"

printf '%s\n' "task files with spaces and glob characters in the name"
sp="$tmp/agent_plans/espacos"
mkdir -p "$sp/phase-0-a"
cp "$demo/status.sh" "$sp/status.sh"
printf 'Status: done\nType: code\nStarted: 2026-12-16T21:10Z\nFinished: 2026-12-16T22:00Z\nTokens: 300\n\n# F0-01 - um\n' > "$sp/phase-0-a/F0-01-a b.md"
printf 'Status: done\nType: code\nStarted: 2026-12-16T22:10Z\nFinished: 2026-12-16T23:00Z\nTokens: 20\n\n# F0-02 - dois\n' > "$sp/phase-0-a/F0-02-x * y.md"
printf 'Status: done\nType: code\nStarted: 2026-12-16T23:10Z\nFinished: 2026-12-16T23:30Z\nTokens: 1\n\n# F0-03 - tres\n' > "$sp/phase-0-a/F0-03-c.md"
sperr=$(sh "$ps" "$sp" 2>&1 >/dev/null)
check "Tokens: summed over names with spaces" "$(key "$sp/SUMMARY.md" Tokens)" "321"
check "nothing on stderr" "$sperr" ""
empty="$tmp/agent_plans/vazio"
mkdir -p "$empty"
cp "$demo/status.sh" "$empty/status.sh"
sh "$ps" "$empty" > /dev/null
check "a plan with no task: no Started:, no Phase" "$(grep -c -E '^(Started|Finished|Phase )' "$empty/SUMMARY.md")" "0"
check "a plan with no task: counts are 0" "$(key "$empty/SUMMARY.md" 'Tasks done')" "0"

printf '%s\n' "a plan with an open task"
op="$tmp/agent_plans/aberto"
mkdir -p "$op/phase-0-a"
cp "$demo/status.sh" "$op/status.sh"
printf 'Status: done\nType: code\n\n# F0-01 - um\n' > "$op/phase-0-a/F0-01-a.md"
printf 'Status: ready\nType: code\n\n# F0-02 - dois\n' > "$op/phase-0-a/F0-02-b.md"
printf 'Status: in-progress\nType: code\n\n# F0-03 - tres\n' > "$op/phase-0-a/F0-03-c.md"
check "refused with exit 1" "$(sh "$ps" "$op" >/dev/null 2>&1; printf '%s' $?)" "1"
check "names the open tasks, in English" "$(sh "$ps" "$op" 2>&1 >/dev/null)" "The plan has tasks that are not done, cancelled or abandoned: F0-02, F0-03. The summary is written only for a finished plan."
check "nothing written" "$([ -f "$op/SUMMARY.md" ] && printf yes || printf no)" "no"

printf '%s\n' "test language (x-test)"
mkdir -p "$tmp/x"
sed "s/^language='{{PACKAGE_LANGUAGE}}'\$/language='x-test'/" "$ps" > "$tmp/x/plan-summary.sh"
check "the source has the language placeholder" "$(grep -c "^language='x-test'" "$tmp/x/plan-summary.sh")" "1"
check "usage in x-test" "$(sh "$tmp/x/plan-summary.sh" 2>&1)" "x-test:plansummary.usage"
check "open tasks in x-test" "$(sh "$tmp/x/plan-summary.sh" "$op" 2>&1 >/dev/null)" "x-test:plansummary.openTasks F0-02, F0-03"
printf '{"contract": 1, "name": "recipes", "language": "x-test", "shape": "narrow"}\n' > "$en/plan.json"
sh "$tmp/x/plan-summary.sh" "$en" > /dev/null
check "title of an x-test plan from the table" "$(grep -c '^# x-test:plansummary.title recipes$' "$en/SUMMARY.md")" "1"

suite_end
