#!/bin/sh
# Tests the template on the fixture (a throwaway copy): the status.sh --json contract,
# the path in MAP.md and the README.md placeholders.
# Usage: sh core/template/tests/run.sh [old-status.sh]
#   old-status.sh  optional: compares the text output and --options with that script's, byte for byte
# Needs jq. Exits 0 with "all good" when every test passes.

here=$(cd "$(dirname "$0")" && pwd) || exit 2
template=$(dirname "$here")
old=$1
# shellcheck source=tools/tests/lib.sh
. "$here/../../../tools/tests/lib.sh"
suite_start core/template/tests/run.sh 300 jq
# task.sh runs without the session of whoever runs the suite: claim, close and release write it.
unset CLAUDE_CODE_SESSION_ID

# new_plan: a fresh copy of the fixture plan with the template scripts; prints its path.
new_plan() {
  new_plan_dir=$(fresh_plan "$here/fixture/agent_plans/test-plan") || return 1
  cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$new_plan_dir/" || return 1
  printf '%s\n' "$new_plan_dir"
}
p=$(new_plan) || exit 2

json=$(sh "$p/status.sh" --json)
if printf "%s\n" "$json" | jq -e . >/dev/null 2>&1; then ok "--json passes jq"; else ko "--json passes jq"; printf "%s\n" "$json" | head -20; fi
q() { printf "%s\n" "$json" | jq -r "$1" 2>/dev/null; }

check "contract == 1" "$(q .contract)" "1"
check "name" "$(q .name)" "test-plan"
# only the contract vocabulary keys, at any level
check "--json keys" "$(q '[.. | objects | keys[]] | unique | join(",")')" \
  "blocked_by,contract,dir,done,draft,file,finished,group,handoff,id,in_progress,language,log,name,next_step,open,parallel,pct,phases,plan_state,profile,progress,repos,run,scripts_version,started,status,tasks,tier,title,total,track,type,unblocks,waiting_on"

# language, profile and scripts_version at the top of --json.
# The scripts version is the "# scripts_version: N" stamp, the same in the three template scripts;
# plan.json keeps the version of the scripts the plan received; language and profile come from plan.json.
stamp() { sed -n 's/^# scripts_version: \([0-9][0-9]*\)$/\1/p' "$1"; }
version=$(stamp "$template/status.sh")
case "$version" in ''|*[!0-9]*) ko "\"# scripts_version: N\" stamp in the template status.sh — got \"$version\"" ;; *) ok "stamp in the template status.sh: $version" ;; esac
check "task.sh with the same stamp" "$(stamp "$template/task.sh")" "$version"
check "map.sh with the same stamp" "$(stamp "$template/map.sh")" "$version"
check "a single stamp per script" "$(grep -c '^# scripts_version:' "$template/status.sh" "$template/task.sh" "$template/map.sh" | cut -d: -f2 | tr '\n' ' ')" "1 1 1 "
check "fixture plan.json with the stamp version" "$(jq -r .scripts_version "$here/fixture/agent_plans/test-plan/plan.json")" "$version"
demo="$(dirname "$(dirname "$template")")/fixtures/demo-project/agent_plans/site-de-receitas"
check "example plan.json: language, profile and stamp version" "$(jq -r '"\(.language) \(.profile) \(.scripts_version)"' "$demo/plan.json")" "pt-BR full $version"
for s in status.sh task.sh map.sh; do
  if cmp -s "$template/$s" "$demo/$s"; then ok "example $s byte for byte equal to the template"; else ko "example $s byte for byte equal to the template (copy it again)"; fi
done
check "example with the folders the README promises (spec/decisions.md, research/, prototypes/, notes/)" \
  "$(for f in spec/decisions.md research/README.md prototypes/README.md notes/README.md; do [ -f "$demo/$f" ] && printf '%s ' "$f"; done)" \
  "spec/decisions.md research/README.md prototypes/README.md notes/README.md "
check "fixture plan.json: language and profile" "$(jq -r '"\(.language) \(.profile)"' "$here/fixture/agent_plans/test-plan/plan.json")" "pt-BR full"
check "--json: scripts_version is the stamp, as a number" "$(q '.scripts_version | "\(type) \(.)"')" "number $version"
check "--json: language and profile from plan.json" "$(q '"\(.language) \(.profile)"')" "pt-BR full"
cp "$p/plan.json" "$tmp/plan.json.orig"
printf '{\n  "contract": 1,\n  "name": "test-plan",\n  "language": "en",\n  "profile": "lean",\n  "scripts_version": 1\n}\n' > "$p/plan.json"
check "--json: language en and profile lean" "$(sh "$p/status.sh" --json | jq -r '"\(.language) \(.profile)"')" "en lean"
printf '{"contract": 1, "name": "test-plan", "profile": "lean", "language": "en"}\n' > "$p/plan.json"
check "--json: plan.json on a single line, another order" "$(sh "$p/status.sh" --json | jq -r '"\(.language) \(.profile)"')" "en lean"
printf '{\n  "contract": 1,\n  "name": "test-plan",\n  "source": null,\n  "created": "2026-11-14T00:00Z"\n}\n' > "$p/plan.json"
check "--json: no language nor profile means pt-BR and full" "$(sh "$p/status.sh" --json | jq -r '"\(.language) \(.profile)"')" "pt-BR full"
check "--json: scripts_version does not depend on plan.json" "$(sh "$p/status.sh" --json | jq -r .scripts_version)" "$version"
rm "$p/plan.json"
check "--json: no plan.json means pt-BR and full" "$(sh "$p/status.sh" --json | jq -r '"\(.language) \(.profile) \(.scripts_version)"')" "pt-BR full $version"
cp "$tmp/plan.json.orig" "$p/plan.json"

# progress equal to the PROGRESSO line of the text
prog() {
  sed -n 's/^PROGRESSO: \([0-9]*\) de \([0-9]*\) concluídas (\([0-9]*\)%) · \([0-9]*\) em andamento · \([0-9]*\) em rascunho$/\1 \2 \3 \4 \5/p'
}
text=$(sh "$p/status.sh")
check "progress == PROGRESSO line" \
  "$(q '.progress | "\(.done) \(.total) \(.pct) \(.in_progress) \(.draft)"')" \
  "$(printf "%s\n" "$text" | prog)"
check "fixture progress" "$(q '.progress | "\(.done) \(.total) \(.in_progress) \(.draft)"')" "1 9 1 1"

check "one entry per task" "$(q '.tasks | length')" "10"
for pair in F0-01:done F0-02:in-progress F0-03:cancelled F1-01:available F1-02:available F1-03:owner \
           F1-03.1:available F1-04:blocked F1-05:draft F1-06:invalid; do
  id=${pair%%:*}; g=${pair#*:}
  check "group of $id" "$(q ".tasks[] | select(.id == \"$id\") | .group")" "$g"
done
check "task order (the files', as in the text)" "$(q '[.tasks[].id] | join(" ")')" "F0-01 F0-02 F0-03 F1-01 F1-02 F1-03 F1-03.1 F1-04 F1-05 F1-06"

t() { q ".tasks[] | select(.id == \"$1\") | $2"; }
check "waiting_on with (?) for the missing one" "$(t F1-04 '.waiting_on | join(",")')" "F1-01,F9-99(?)"
check "waiting_on empty outside the blocked group" "$(t F1-01 '.waiting_on | length')" "0"
check "blocked_by as an array" "$(t F1-04 '.blocked_by | join(",")')" "F1-01,F9-99"
check "repos as an array" "$(t F0-02 '.repos | join(",")')" "repo-a"
check "empty repos" "$(t F1-03 '.repos | length')" "0"
check "unblocks" "$(t F1-01 .unblocks)" "1"
check "started" "$(t F0-02 .started)" "2026-11-13T10:00Z"
check "finished" "$(t F0-01 .finished)" "2026-11-12T11:30Z"
check "finished null" "$(t F0-02 '.finished == null')" "true"
check "type and track" "$(t F1-03 '"\(.type)/\(.track)"')" "decision/resto"
check "invalid status keeps the text" "$(t F1-06 .status)" "talvez"
check "file" "$(t F1-04 .file)" "phase-1-rest/F1-04-waiting.md"
check "next_step null without a log" "$(t F1-01 '.next_step == null')" "true"

expected=$(sed -n 's/^- Next step: //p' "$p/phase-0-base/F0-02-in-progress.md")
check "next_step with quotes, backslashes and tab intact" "$(t F0-02 .next_step)" "$expected"
check "title with quotes and backslash intact (em dash)" "$(t F1-01 .title)" 'Título com "aspas" e barra \ invertida'
check "title with a hyphen" "$(t F1-02 .title)" "Livre mas com repo ocupado"

check "phases" "$(q '[.phases[] | "\(.dir)|\(.title)|\(.done)|\(.total)|\(.in_progress)"] | join(";")')" \
  "phase-0-base|Fase 0 — Base|1|2|1;phase-1-rest|Fase 1 — Resto|0|7|0"

check "parallel == text section" "$(q '.parallel | join(" ")')" \
  "$(printf "%s\n" "$text" | sed -n 's/^  sessão [0-9]*: \(.*\)$/\1/p' | tr '\n' ' ' | sed 's/ $//')"
check "fixture parallel" "$(q '.parallel | join(" ")')" "F1-01 F1-03.1"

# --options: machine columns
check "--options: id, group, unblocks, type" "$(sh "$p/status.sh" --options | cut -f1-4 | tr '\t\n' ', ' | sed 's/ $//')" \
  "F1-01,available,1,code F1-02,available,0,code F1-03.1,available,0,code F1-03,owner,0,decision"

check "run: most recent log" "$(q .run.log)" "notes/run-2026-11-13.md"
check "run open without ## Closing" "$(q .run.open)" "true"
printf '\n## Closing\n- fim\n' >> "$p/notes/run-2026-11-13.md"
check "run closed with ## Closing" "$(sh "$p/status.sh" --json | jq -r .run.open)" "false"
# run.handoff is the stamp of the last "## Handoff"; with none, null
check "run without ## Handoff: handoff null" "$(sh "$p/status.sh" --json | jq -c .run.handoff)" "null"
printf '\n## Handoff — 2026-11-13 21:30 UTC\n- Next step: x\n\n## Handoff — 2026-11-13 22:05 UTC\n- Next step: y\n' >> "$p/notes/run-2026-11-13.md"
check "run: handoff from the last ## Handoff, without UTC" "$(sh "$p/status.sh" --json | jq -r .run.handoff)" "2026-11-13 22:05"
# the second run of the day is run-<date>-2.md, which name order puts before the unsuffixed one
printf '# Diário\n' > "$p/notes/run-2026-11-13-2.md"
check "run: suffix -2 comes after the unsuffixed one" "$(sh "$p/status.sh" --json | jq -r '"\(.run.log) \(.run.open)"')" "notes/run-2026-11-13-2.md true"
printf '# Diário\n' > "$p/notes/run-2026-11-13-10.md"
check "run: suffix -10 comes after -2" "$(sh "$p/status.sh" --json | jq -r .run.log)" "notes/run-2026-11-13-10.md"
printf '# Diário\n' > "$p/notes/run-2026-11-14.md"
check "run: the next day comes after the suffixes" "$(sh "$p/status.sh" --json | jq -r .run.log)" "notes/run-2026-11-14.md"
rm -rf "$p/notes"
check "run null without a log" "$(sh "$p/status.sh" --json | jq -r '.run == null')" "true"

# plan_state: a plan under agent_plans/_archive/ is archived; the same plan outside it is active
check "plan_state: active for the fixture plan with open tasks" "$(sh "$p/status.sh" --json | jq -r .plan_state)" "active"
ap=$(new_plan) || exit 2
mkdir "$(dirname "$ap")/_archive" && mv "$ap" "$(dirname "$ap")/_archive/test-plan" || exit 2
check "plan_state: archived for a plan in agent_plans/_archive/<plan>/" "$(sh "$(dirname "$ap")/_archive/test-plan/status.sh" --json | jq -r .plan_state)" "archived"

# Each block below starts from a fresh copy of the fixture: no case depends on what an earlier block left.
# the filter applies to --json as to the text
p=$(new_plan) || exit 2
jf=$(sh "$p/status.sh" --json F1)
check "filter F1: only F1 tasks" "$(printf "%s\n" "$jf" | jq -r '[.tasks[].id | select(startswith("F1") | not)] | length')" "0"
check "filter F1: progress == text" \
  "$(printf "%s\n" "$jf" | jq -r '.progress | "\(.done) \(.total) \(.pct) \(.in_progress) \(.draft)"')" \
  "$(sh "$p/status.sh" F1 | prog)"

# control characters in a title
p=$(new_plan) || exit 2
printf 'Status: ready\nType: code\nTrack: resto\n\n# F1-07 - sino\001 e fim\n' > "$p/phase-1-rest/F1-07-controlo.md"
if sh "$p/status.sh" --json | jq -e . >/dev/null 2>&1; then ok "control character escaped: jq accepts it"; else ko "control character escaped: jq accepts it"; fi
check "control character intact after jq -r" "$(sh "$p/status.sh" --json | jq -r '.tasks[] | select(.id == "F1-07") | .title' | od -An -c | tr -s ' ')" \
  "$(printf 'sino\001 e fim\n' | od -An -c | tr -s ' ')"

# only a line starting with "Next step:" counts (after spaces and an optional "- " or "* ");
# quoting the marker in the middle of the text is not the next step.
p=$(new_plan) || exit 2
# shellcheck disable=SC2016 # the backtick is task text, not an expansion
printf 'Status: in-progress\nType: code\nTrack: resto\nStarted: 2026-11-13T10:00Z\n\n# F1-07 - Citada depois\n\n## Log\n\n- Next step: rodar os testes\n- Feito: retomou do `Next step:` do último handoff.\n' > "$p/phase-1-rest/F1-07-citada.md"
printf 'Status: in-progress\nType: code\nTrack: resto\nStarted: 2026-11-13T10:00Z\n\n# F1-08 - Só citada\n\nA sessão lê o Next step: do registro.\n\n## Log\n\n- Feito: retomou do «Next step:» de ontem.\n' > "$p/phase-1-rest/F1-08-so-citada.md"
printf 'Status: in-progress\nType: code\nTrack: resto\nStarted: 2026-11-13T10:00Z\n\n# F1-09 - Recuada e com asterisco\n\n  - Next step: a recuada\n* Next step: a do asterisco\n' > "$p/phase-1-rest/F1-09-formas.md"
jn=$(sh "$p/status.sh" --json)
check "next_step: a quote after the real one does not count" "$(printf "%s\n" "$jn" | jq -r '.tasks[] | select(.id == "F1-07") | .next_step')" "rodar os testes"
check "next_step: only a quote gives null" "$(printf "%s\n" "$jn" | jq -r '.tasks[] | select(.id == "F1-08") | .next_step == null')" "true"
check "next_step: indented and \"* \" count, the last one wins" "$(printf "%s\n" "$jn" | jq -r '.tasks[] | select(.id == "F1-09") | .next_step')" "a do asterisco"
check "text: only the quoted one falls in the no-\"Next step:\" warning" "$(sh "$p/status.sh" | sed -n '/^EM ANDAMENTO SEM/,/^$/p' | grep -c -e 'F1-07' -e 'F1-08' -e 'F1-09')" "1"
check "text: the one in the warning is F1-08" "$(sh "$p/status.sh" | sed -n '/^EM ANDAMENTO SEM/,/^$/p' | grep -c '^  F1-08 ')" "1"

# Tier: outside junior|mid|senior silently means senior in --json;
# the text lists the task, with the written value. human, cancelled and a missing Tier: are left out.
p=$(new_plan) || exit 2
printf 'Status: ready\nType: code\nTrack: resto\nTier: mid\n\n# F1-07 - Mid certo\n' > "$p/phase-1-rest/F1-07-mid.md"
printf 'Status: ready\nType: code\nTrack: resto\n\n# F1-08 - Sem Tier\n' > "$p/phase-1-rest/F1-08-sem.md"
printf 'Status: ready\nType: human\nTrack: resto\nTier: Mid\n\n# F1-09 - Human\n' > "$p/phase-1-rest/F1-09-human.md"
printf 'Status: cancelled\nType: code\nTrack: resto\nTier: Mid\n\n# F1-10 - Cancelada\n' > "$p/phase-1-rest/F1-10-cancelada.md"
printf 'Status: ready\nType: code\nTrack: resto\nTier: senior\n\n# F1-11 - Mid errado\n' > "$p/phase-1-rest/F1-11-mid.md"
js_before=$(sh "$p/status.sh" --json)
check "tier: no unknown one, text without warning" "$(sh "$p/status.sh" | grep -c '^TIER DESCONHECIDO')" "0"
printf 'Status: ready\nType: code\nTrack: resto\nTier: Mid\n\n# F1-11 - Mid errado\n' > "$p/phase-1-rest/F1-11-mid.md"
tx=$(sh "$p/status.sh")
check "tier: Tier: Mid warns, with the ID and the value" "$(printf "%s\n" "$tx" | sed -n '/^TIER DESCONHECIDO (1) — vale senior/,/^$/p' | grep -c '^  F1-11  *Tier: Mid ')" "1"
check "tier: Tier: mid, no Tier:, human and cancelled do not warn" "$(printf "%s\n" "$tx" | sed -n '/^TIER DESCONHECIDO/,/^$/p' | grep -c -e 'F1-07' -e 'F1-08' -e 'F1-09' -e 'F1-10')" "0"
check "tier: --json equal to the one with Tier: senior" "$(sh "$p/status.sh" --json)" "$js_before"

# the old contract is never read: keys, values, folders, run log and verbs
# (the fixture's notes/ goes, so only the old notas/ could give a run log)
p=$(new_plan) || exit 2
rm -rf "$p/notes"
printf 'Estado: pronta\nTipo: codigo\nTrilha: resto\nBloqueado por: F0-01\n\n# F1-08 - Cabeçalho antigo\n' > "$p/phase-1-rest/F1-08-antigo.md"
printf 'Status: pronta\nType: codigo\nTrack: resto\n\n# F1-10 - Valores antigos\n' > "$p/phase-1-rest/F1-10-valores.md"
mkdir -p "$p/fase-2-velha" "$p/notas"
printf 'Status: ready\nType: code\n\n# F2-01 - Pasta antiga\n' > "$p/fase-2-velha/F2-01-velha.md"
printf '# Diário\n' > "$p/notas/piloto-2026-11-20.md"
ja=$(sh "$p/status.sh" --json)
check "old: Estado: is not read (no status, invalid)" "$(printf "%s\n" "$ja" | jq -r '.tasks[] | select(.id == "F1-08") | "\(.status)|\(.type)|\(.track)|\(.group)|\(.blocked_by | length)"')" "|||invalid|0"
check "old: Portuguese values are invalid" "$(printf "%s\n" "$ja" | jq -r '.tasks[] | select(.id == "F1-10") | .group')" "invalid"
check "old: fase-*/ is not read" "$(printf "%s\n" "$ja" | jq -r '[.tasks[] | select(.id == "F2-01")] | length')" "0"
check "old: notas/piloto-*.md is not a run log" "$(printf "%s\n" "$ja" | jq -r '.run == null')" "true"
if sh "$p/task.sh" reclamar F1-01 >/dev/null 2>&1; then ko "old: task.sh reclamar should refuse"; else ok "old: task.sh reclamar refuses"; fi
if sh "$p/status.sh" --opcoes 2>/dev/null | grep -q 'available'; then ko "old: --opcoes is not an option"; else ok "old: --opcoes is not an option"; fi

# phases by the number N of phase-N-<slug> (phase-2 before phase-10), and tasks by the
# numeric value of each part of the ID (F2-9 before F2-10, F2-10.2 before F2-10.10).
o="$tmp/order/agent_plans/order"
mkdir -p "$o/phase-10-dez" "$o/phase-2-dois" "$o/phase-1-um" && cp "$template/status.sh" "$template/map.sh" "$o/" || exit 1
printf '# Fase 10\n' > "$o/phase-10-dez/PHASE.md"
for x in phase-1-um/F1-01-a phase-2-dois/F2-9-b phase-2-dois/F2-10-c phase-2-dois/F2-10.10-d phase-2-dois/F2-10.2-e phase-10-dez/F10-01-f; do
  printf 'Status: ready\nType: code\nTrack: ordem\n\n# %s - t\n' "${x#*/}" > "$o/$x.md"
done
jo=$(sh "$o/status.sh" --json)
check "order: phases by phase number" "$(printf "%s\n" "$jo" | jq -r '[.phases[].dir] | join(" ")')" "phase-1-um phase-2-dois phase-10-dez"
check "order: tasks by phase and by numeric ID" "$(printf "%s\n" "$jo" | jq -r '[.tasks[].id] | join(" ")')" "F1-01 F2-9 F2-10 F2-10.2 F2-10.10 F10-01"
check "order: the text lists the phases in numeric order" "$(sh "$o/status.sh" | sed -n 's/^  \(phase-[^ ]*\) .*/\1/p' | tr '\n' ' ')" "phase-1-um phase-2-dois phase-10-dez "
check "order: the text lists the available ones in numeric order" "$(sh "$o/status.sh" | sed -n '/^LIVRES PARA/,/^$/s/^  \(F[0-9][^ ]*\) .*/\1/p' | tr '\n' ' ')" "F1-01 F2-9 F2-10 F2-10.2 F2-10.10 F10-01 "
sh "$o/map.sh" >/dev/null
check "order: MAP.md with phases and tasks in numeric order" "$(sed -n 's/^| \[\([^]]*\)\].*/\1/p;s/^## \(.*\)/\1/p' "$o/MAP.md" | tr '\n' ' ')" "phase-1-um F1-01 phase-2-dois F2-9 F2-10 F2-10.2 F2-10.10 Fase 10 F10-01 "

# Owns:, Role:, parallel by files and the paused task (scripts version 26)
ow="$tmp/owns-plan/agent_plans/o"
mkdir -p "$ow/phase-1-work" && cp "$template/status.sh" "$ow/"
# task <id> <status> <header lines…>: a task file in the plan, with a log line when it is in progress
task() {
  tid=$1; tst=$2; shift 2
  { printf 'Status: %s\nType: code\nTrack: t\n' "$tst"; for hl in "$@"; do printf '%s\n' "$hl"; done; printf '\n# %s - Task %s\n\n## Log\n\n- Next step: go on\n' "$tid" "$tid"; } > "$ow/phase-1-work/$tid-x.md"
}
par() { sh "$ow/status.sh" --json | jq -r '.parallel | join(" ")'; }
task F1-01 in-progress 'Owns: core/reader/**' 'Role: leaf'
task F1-02 ready 'Owns:  core/reader/src/a.ts , ,	docs/x.md,'
task F1-03 ready 'Owns: core/panel/**'
task F1-04 ready 'Owns: core/panel/src/*.css'
task F1-05 ready
task F1-06 ready 'Owns: DOCS/**'
check "owns: --json passes the list with spaces and empty items cleaned" "$(sh "$ow/status.sh" --json | jq -c '.tasks[1].owns')" '["core/reader/src/a.ts","docs/x.md"]'
check "owns: only on the tasks whose header has it" "$(sh "$ow/status.sh" --json | jq -r '[.tasks[] | has("owns")] | join(" ")')" "true true true true false true"
check "role: passed as written, only when present" "$(sh "$ow/status.sh" --json | jq -r '[.tasks[] | .role // "-"] | join(" ")')" "leaf - - - - -"
check "owns: a narrow plan skips the overlapping ones and keeps the task without Owns:" "$(par)" "F1-03 F1-05 F1-06"
check "owns: no shape key without shape in plan.json" "$(sh "$ow/status.sh" --json | jq 'has("shape")')" "false"
task F1-02 ready 'Owns: '
check "owns: an empty Owns: is no Owns: (no key)" "$(sh "$ow/status.sh" --json | jq '.tasks[1] | has("owns")')" "false"
task F1-02 ready 'Owns: a/[b]'
check "owns: an invalid glob is passed through and the task is not invalid" "$(sh "$ow/status.sh" --json | jq -c '.tasks[1] | [.group, .owns]')" '["available",["a/[b]"]]'
check "owns: a narrow plan lets a task with an invalid Owns: join" "$(par)" "F1-02 F1-03 F1-05 F1-06"
printf '{"language": "en", "shape": "wide"}\n' > "$ow/plan.json"
check "shape: passed through at the top" "$(sh "$ow/status.sh" --json | jq -r .shape)" "wide"
check "owns: a wide plan with a task in progress keeps out the invalid and the unowned" "$(par)" "F1-03 F1-06"
task F1-01 in-progress
check "owns: a wide in-progress task without Owns: holds everything" "$(par)" ""
task F1-01 'done'
for t in F1-02 F1-04 F1-05 F1-06; do rm "$ow/phase-1-work/$t-x.md"; done
check "owns: a wide plan lets a task without Owns: join alone" "$(par)" "F1-03"
task F1-03 ready
task F1-07 ready 'Owns: core/**'
check "owns: in a wide plan the first task without Owns: takes everything" "$(par)" "F1-03"
printf '{"language": "en", "shape": "wide"}\n' > "$ow/plan.json"
task F1-03 ready 'Owns: a/**'
check "owns: a wide plan, two disjoint owners and no unowned one" "$(par)" "F1-03 F1-07"
task F1-07 ready 'Owns: a/b/*.ts'
check "owns: a wide plan skips the overlap" "$(par)" "F1-03"
printf '{"language": "en", "shape": "odd"}\n' > "$ow/plan.json"
check "shape: a value outside the set is passed through and the plan is narrow" "$(sh "$ow/status.sh" --json | jq -r '"\(.shape) \(.parallel | join(" "))"')" "odd F1-03"
rm "$ow/plan.json"

# paused: in progress with a blocker that is not done
for t in F1-03 F1-07; do rm "$ow/phase-1-work/$t-x.md"; done
task F1-01 'done'
task F1-02 in-progress 'Blocked by: F1-01' 'Owns: core/**'
task F1-03 in-progress 'Blocked by: F1-04, F1-09'
task F1-04 ready
task F1-05 ready 'Owns: core/x/*.ts'
task F1-06 in-progress
printf '{"language": "en"}\n' > "$ow/plan.json"
pj=$(sh "$ow/status.sh" --json)
check "paused: only an in-progress task with a blocker that is not done" "$(printf '%s\n' "$pj" | jq -r '[.tasks[] | .paused // false] | join(" ")')" "false false true false false false"
check "paused: the group stays in-progress and waiting_on stays empty" "$(printf '%s\n' "$pj" | jq -c '.tasks[2] | [.group, .waiting_on]')" '["in-progress",[]]'
check "paused: the task still holds its files (a ready task that overlaps is skipped)" "$(printf '%s\n' "$pj" | jq -r '.parallel | join(" ")')" "F1-04"
check "paused: the text says what it waits on" "$(sh "$ow/status.sh" | sed -n 's/^  F1-03 .*\((paused: .*)\)$/\1/p')" "(paused: waiting on F1-04, F1-09(?))"
check "paused: a task that is not paused has no suffix" "$(sh "$ow/status.sh" | grep -c 'F1-06.*paused')" "0"
printf '{"language": "pt-BR"}\n' > "$ow/plan.json"
check "paused: the text in pt-BR" "$(sh "$ow/status.sh" | sed -n 's/^  F1-03 .*\((pausada: .*)\)$/\1/p')" "(pausada: espera F1-04, F1-09(?))"
rm "$ow/plan.json"

# The forecast (contract, "Forecast"; scripts version 29). Its numbers belong to the contract suite; here, the
# default table against the one in the contract, the cheap check before the globs, and the text.
fp="$tmp/forecast-plan/agent_plans/f"
mkdir -p "$fp/phase-1-work" && cp "$template/status.sh" "$fp/"
# sized <id> <status> <type> <header lines…>: a task file of that plan
sized() {
  sid=$1; sst=$2; sty=$3; shift 3
  { printf 'Status: %s\nType: %s\nTrack: t\n' "$sst" "$sty"; for hl in "$@"; do printf '%s\n' "$hl"; done; printf '\n# %s - Task %s\n' "$sid" "$sid"; } > "$fp/phase-1-work/$sid-x.md"
}
# the lines of the forecast in the text: from its heading to the blank line
forecast_of() { sh "$fp/status.sh" "$@" | sed -n -e '/^FORECAST/,/^$/p' -e '/^NO FORECAST/p' | sed '/^$/d'; }
printf '{"language": "en"}\n' > "$fp/plan.json"
# shellcheck disable=SC2016 # the backtick is contract text, not an expansion
contract_table=$(sed -n '/^### The size table/,/^### Which tasks/s/^| `\([a-z]*\)` | \([0-9]*\) | \([0-9]*\) | \([0-9]*\) | \([0-9]*\) |$/\1 \2 \3 \4 \5/p' "$here/../../contract/contract.md")
script_table=$(for s in small medium large; do
  sized F1-01 ready code "Size: $s"
  sh "$fp/status.sh" --json | jq -r --arg s "$s" '.forecast | "\($s) \(.workers[0].minutes | "\(.min) \(.max)") \(.tokens | "\(.min) \(.max)")"'
done)
check "forecast: the contract has a row per size" "$(printf '%s\n' "$contract_table" | cut -d' ' -f1 | tr '\n' ' ')" "small medium large "
check "forecast: the default table is the one in the contract" "$script_table" "$contract_table"
# fc_apart only rules out pairs that do not overlap: none of the pairs of the overlap table that do
# shellcheck disable=SC2016 # an awk program: the $ are awk fields
check "forecast: the cheap check never rules out globs that overlap" "$(jq -r '.pairs[] | select(.overlap == "yes") | "\(.left)\t\(.right)"' "$here/../../contract/conformance/overlap.json" | awk -F'\t' "$(cat "$template/header.awk" "$template/owns.awk" "$template/forecast.awk")"'
function to_epoch(v) { return v }
function tier_of(x) { return x }
function is_owner(x) { return x }
{ gsub(/[ \t]/, "", $1); gsub(/[ \t]/, "", $2); m = split($1, g, ","); n = split($2, h, ","); near = 0; pairs++
  for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) {
    fc_pre[1, 1] = fc_prefix(g[i]); fc_suf[1, 1] = fc_suffix(g[i]); fc_pre[2, 1] = fc_prefix(h[j]); fc_suf[2, 1] = fc_suffix(h[j])
    if (g[i] != "" && h[j] != "" && !fc_apart(1, 1, 2, 1)) near = 1
  }
  if (!near) print $1 " ~ " $2 }
END { if (!pairs) print "no pair read" }')" ""

sized F1-01 ready code
check "forecast: a plan without Size: has no forecast in the text" "$(forecast_of)" ""
sized F1-01 ready code 'Size: Medium'
check "forecast: no valid size, and the one written is named" "$(forecast_of)" "NO FORECAST — no task left has a valid size; Size: takes small, medium or large: F1-01 (Size: Medium)"
check "forecast: size as written in --json, without the forecast key" "$(sh "$fp/status.sh" --json | jq -c '[.tasks[0].size, has("forecast")]')" '["Medium",false]'
sized F1-02 ready code 'Size: large' 'Blocked by: F1-01'
sized F1-03 ready code 'Size: large'
sized F1-04 ready code
sized F1-05 ready decision
sized F1-06 draft human 'Size: small'
# the lines after the heading, whatever the filter
want_forecast='  1 worker: 30 min to 1 h 0 min
  2 workers: 15 min to 30 min  · more workers do not shorten it
  tokens: 350 000 to 700 000
  for the owner, their time not counted: F1-05, F1-06
  without a valid Size:, not counted: F1-01 (Size: Medium), F1-04'
check "forecast: the text by number of workers, tokens, owner tasks and tasks without a size" "$(forecast_of | sed 1d)" "$want_forecast"
check "forecast: the heading says that only the tasks that exist count" "$(forecast_of | sed -n 1p)" "FORECAST OF WHAT IS LEFT — whole plan; counts only the tasks that already exist, not subtasks created later"
check "forecast: the filter does not change it" "$(forecast_of F1-05 | sed 1d)" "$want_forecast"
check "forecast: --options stays without it" "$(sh "$fp/status.sh" --options | cut -f1 | tr '\n' ' ')" "F1-01 F1-03 F1-04 F1-05 "
printf 'small 5 10 75000\n' > "$fp/../_sizes.tsv"
check "forecast: a malformed table is named and the default one used" "$(forecast_of | sed 1d)" "$want_forecast
  agent_plans/_sizes.tsv is malformed: it was ignored whole and the default table is in use"
printf 'large 1500 3000 1000000 2000000\n' > "$fp/../_sizes.tsv"
check "forecast: the table of the project, with days and millions" "$(forecast_of | sed -n -e 2p -e 4p)" "  1 worker: 2 d 2 h to 4 d 4 h
  tokens: 2 000 000 to 4 000 000"
rm "$fp/../_sizes.tsv"
# 5 done tasks of 45 minutes, twice the middle of a large one, and 262500 tokens, its middle
for i in 1 2 3 4 5; do sized "F1-1$i" 'done' code 'Tier: mid' 'Size: large' 'Started: 2026-11-02T08:00Z' 'Finished: 2026-11-02T08:45Z' 'Tokens: 262500'; done
sized F1-03 ready code 'Tier: mid' 'Size: large'
check "forecast: the text names the tiers with a correction" "$(forecast_of | sed -n -e 2,3p -e '/corrected/p')" "  1 worker: 45 min to 1 h 30 min
  2 workers: 30 min to 1 h 0 min  · more workers do not shorten it
  minutes corrected by what the done tasks took, for tier: mid
  tokens corrected by what the done tasks spent, for tier: mid"
printf '{"language": "pt-BR"}\n' > "$fp/plan.json"
check "forecast: the text in pt-BR" "$(sh "$fp/status.sh" | grep -c -e '^PREVISÃO DO QUE FALTA — ' -e '^  1 trabalhador: de 45 min a 1 h 30 min$' -e '^  do dono, com o tempo fora da conta: F1-05, F1-06$')" "3"

# plan without tasks: --json is still a valid object
mkdir -p "$tmp/agent_plans/empty" && cp "$template/status.sh" "$tmp/agent_plans/empty/"
check "empty plan: JSON with total 0" "$(sh "$tmp/agent_plans/empty/status.sh" --json | jq -r '"\(.contract) \(.progress.total) \(.tasks | length)"')" "1 0 0"
printf '{"contract": 1, "name": "empty", "language": "en", "profile": "lean"}\n' > "$tmp/agent_plans/empty/plan.json"
check "empty plan: language, profile and scripts_version" "$(sh "$tmp/agent_plans/empty/status.sh" --json | jq -r '"\(.language) \(.profile) \(.scripts_version)"')" "en lean $version"
# a folder name with a quote still gives valid JSON
mkdir -p "$tmp/agent_plans/a\"b" && cp "$template/status.sh" "$tmp/agent_plans/a\"b/"
check "empty plan: a quote in the folder name is escaped in the JSON" "$(sh "$tmp/agent_plans/a\"b/status.sh" --json | jq -r .name)" 'a"b'

# map.sh: a | in a title does not add a column, and two runs at once both succeed and leave a whole MAP.md
mp="$tmp/map-robust/agent_plans/m"
mkdir -p "$mp/phase-1-x" && cp "$template/map.sh" "$mp/" || exit 1
printf 'Status: ready\nType: code\nTrack: t\n\n# F1-01 - A | B\n' > "$mp/phase-1-x/F1-01-a.md"
sh "$mp/map.sh" >/dev/null
check "MAP.md: a | in a title is escaped" "$(grep -c '^| \[F1-01\](phase-1-x/F1-01-a.md) | A \\| B | code | t |$' "$mp/MAP.md")" "1"
map_race=ok
n=0
while [ "$n" -lt 10 ]; do
  n=$((n + 1))
  sh "$mp/map.sh" >/dev/null 2>&1 & pid_a=$!
  sh "$mp/map.sh" >/dev/null 2>&1 & pid_b=$!
  wait "$pid_a" || map_race="exit 1 in round $n"
  wait "$pid_b" || map_race="exit 1 in round $n"
done
check "map.sh: two at once both exit 0" "$map_race" "ok"
check "map.sh: two at once leave a whole MAP.md and no temporary" "$(grep -c '^| \[F1-01\]' "$mp/MAP.md") $(find "$mp" -name 'MAP.md.*' | wc -l | tr -d ' ')" "1 0"

# map.sh in a wide plan: Role: and Owns: are checked, in a narrow plan nothing is. wide_plan <name> <shape-json> makes
# an empty x-test plan; wide_task <plan> <ID> <header lines…> writes one task of phase 1.
wide_plan() {
  wp="$tmp/wide/$1/agent_plans/$1"
  mkdir -p "$wp/phase-1-w" && cp "$template/map.sh" "$wp/" || exit 1
  printf '{"contract": 1, "name": "%s", "source": null, "created": "2026-12-15T09:00Z", "language": "x-test"%s}\n' "$1" "$2" > "$wp/plan.json"
}
wide_task() {
  wt_plan=$1 wt_id=$2
  shift 2
  { printf 'Status: ready\nType: code\nTrack: t\n'; for h in "$@"; do printf '%s\n' "$h"; done; printf '\n# %s - Task\n' "$wt_id"; } > "$tmp/wide/$wt_plan/agent_plans/$wt_plan/phase-1-w/$wt_id-task.md"
}
map_run() { sh "$tmp/wide/$1/agent_plans/$1/map.sh" 2>"$tmp/wide/$1/err" >"$tmp/wide/$1/out"; map_rc=$?; map_err=$(cat "$tmp/wide/$1/err"); }

wide_plan ov ', "shape": "wide"'
wide_task ov F1-01 'Role: leaf' 'Owns: core/a/**'
wide_task ov F1-02 'Role: leaf' 'Owns: core/a/b.ts'
map_run ov
check "map.sh wide: two tasks with overlapping Owns: and no edge exit 1" "$map_rc" "1"
check "map.sh wide: the overlap is named with the pair of globs" "$map_err" "x-test:map.ownsOverlap F1-01 core/a/** F1-02 core/a/b.ts"
check "map.sh wide: MAP.md is rewritten and lists the problem" "$(grep -c -e '^| \[F1-02\]' -e 'x-test:map.ownsOverlap F1-01 core/a/\*\* F1-02 core/a/b.ts' "$tmp/wide/ov/agent_plans/ov/MAP.md")" "2"
wide_task ov F1-02 'Role: leaf' 'Owns: core/a/b.ts' 'Blocked by: F1-01'
map_run ov
check "map.sh wide: an edge between the two accepts them (exit 0, stderr empty)" "$map_rc|$map_err" "0|"
check "map.sh wide: a clean map has no problems section" "$(grep -c 'x-test:map.problems' "$tmp/wide/ov/agent_plans/ov/MAP.md")" "0"

wide_plan chain ', "shape": "wide"'
wide_task chain F1-01 'Role: leaf' 'Owns: core/**'
wide_task chain F1-02 'Role: leaf' 'Owns: docs/**' 'Blocked by: F1-01'
wide_task chain F1-03 'Role: leaf' 'Owns: core/x.ts' 'Blocked by: F1-02'
map_run chain
check "map.sh wide: A, B, C with A and C overlapping is accepted (a path counts, not only a direct edge)" "$map_rc|$map_err" "0|"

wide_plan sub ', "shape": "wide"'
wide_task sub F1-01 'Role: leaf' 'Owns: core/a/**'
wide_task sub F1-01.1 'Role: leaf' 'Owns: core/a/x.ts'
map_run sub
check "map.sh wide: a subtask that overlaps its parent with no edge is refused" "$map_rc $map_err" "1 x-test:map.ownsOverlap F1-01 core/a/** F1-01.1 core/a/x.ts"

wide_plan gone ', "shape": "wide"'
wide_task gone F1-01 'Role: leaf' 'Owns: core/a/**'
wide_task gone F1-02 'Role: leaf' 'Owns: core/a/b.ts' 'Status: cancelled'
wide_task gone F1-03 'Role: leaf' 'Owns: core/a/c.ts' 'Status: abandoned'
map_run gone
check "map.sh wide: a cancelled or abandoned task is left out of the overlap check" "$map_rc|$map_err" "0|"

wide_plan inv ', "shape": "wide"'
wide_task inv F1-01 'Role: leaf' 'Owns: core/[ab].ts, core/a/**'
wide_task inv F1-02 'Role: leaf' 'Owns: core/a/b.ts'
map_run inv
check "map.sh wide: an invalid glob is refused with its reason, and the task is left out of the overlap check" "$map_rc $map_err" "1 x-test:map.ownsInvalid F1-01 core/[ab].ts unsupported-character"

wide_plan role ', "shape": "wide"'
wide_task role F1-01 'Owns: core/a.ts'
wide_task role F1-02 'Role: Leaf'
wide_task role F1-03 'Role: verify'
map_run role
check "map.sh wide: a missing Role: and one outside the set are refused" "$map_rc $map_err" "1 x-test:map.roleMissing F1-01
x-test:map.roleInvalid F1-02 Leaf"

wide_plan narrow ''
wide_task narrow F1-01 'Role: anything' 'Owns: core/**'
wide_task narrow F1-02 'Owns: core/[x'
map_run narrow
check "map.sh narrow: Role: and Owns: are not checked" "$map_rc|$map_err" "0|"

wide_plan en ', "shape": "wide"'
printf '{"contract": 1, "name": "en", "source": null, "created": "2026-12-15T09:00Z", "language": "en", "shape": "wide"}\n' > "$tmp/wide/en/agent_plans/en/plan.json"
wide_task en F1-01 'Role: leaf' 'Owns: core/a/**'
wide_task en F1-02 'Role: leaf' 'Owns: core/a/b.ts'
map_run en
check "map.sh wide: the problem is in the plan language (en)" "$(printf '%s' "$map_err" | grep -c 'F1-01.*F1-02')" "1"
printf '{"contract": 1, "name": "en", "source": null, "created": "2026-12-15T09:00Z", "language": "pt-BR", "shape": "wide"}\n' > "$tmp/wide/en/agent_plans/en/plan.json"
map_run en
check "map.sh wide: the problem is in the plan language (pt-BR)" "$(printf '%s' "$map_err" | grep -c 'sem')" "1"

# the contract cases of the map, the same way CI runs them
check "map.sh: the contract map cases" "$(sh "$template/../contract/conformance/maps.sh" "$template/map.sh" 2>&1 | tail -1 | cut -c1-25)" "maps: 8 case(s), all good"

# the header is read up to the title, whatever its length, and the run log by name, in a long folder name
long="$tmp/long/agent_plans/a-plan-with-a-folder-name-a-good-deal-longer-than-the-usual-one"
mkdir -p "$long/phase-1-c9" "$long/notes" && cp "$template/status.sh" "$template/task.sh" "$long/" || exit 1
printf '# Fase 1 - C9\n' > "$long/phase-1-c9/PHASE.md"
printf 'Status: ready\nType: code\nTrack: c9\n\n# F1-01 - Base\n' > "$long/phase-1-c9/F1-01-base.md"
# nine lines before the title: Started on line 9
printf 'Status: in-progress\nType: code\nTrack: c9\nExtra-1: a\nExtra-2: b\nExtra-3: c\nExtra-4: d\nExtra-5: e\nStarted: 2026-11-13T10:00Z\n\n# F1-02 - Cabeçalho longo em andamento\n\n## Done when\n\n- [x] feito\n' > "$long/phase-1-c9/F1-02-longa.md"
# Blocked by on line 10
printf 'Status: ready\nType: code\nTrack: c9\nExtra-1: a\nExtra-2: b\nExtra-3: c\nExtra-4: d\nExtra-5: e\nExtra-6: f\nBlocked by: F1-01\n\n# F1-03 - Cabeçalho longo bloqueado\n' > "$long/phase-1-c9/F1-03-bloqueada.md"
# a Started in the log, after the title, is not the header's
printf 'Status: ready\nType: code\nTrack: c9\n\n# F1-04 - Livre\n\nStarted: 2020-01-01T00:00Z\n' > "$long/phase-1-c9/F1-04-livre.md"
printf '# Diário\n' > "$long/notes/run-2026-11-13.md"
printf '# Diário\n' > "$long/notes/run-2026-11-13-10.md"
printf '# Diário\n' > "$long/notes/run-2026-11-13-2.md"
printf '# Não é diário\n' > "$long/notes/run-rascunho.md"
jc=$(sh "$long/status.sh" --json)
check "long header: run log with suffix -10 in a long folder name" "$(printf "%s\n" "$jc" | jq -r .run.log)" "notes/run-2026-11-13-10.md"
check "long header: Started on line 9 gives the duration in the text" "$(sh "$long/status.sh" | grep -c '^  F1-02 .*há ')" "1"
check "long header: Started after the title does not count" "$(sh "$long/status.sh" | grep -c '^  F1-04 .*há ')" "0"
msg=$(sh "$long/task.sh" claim F1-02 2>&1)
check "long header: claim of an in-progress task quotes the Started on line 9" "$(printf "%s\n" "$msg" | grep -c '(2026-11-13T10:00Z)')" "1"
if msg=$(sh "$long/task.sh" claim F1-03 2>&1); then ko "long header: claim with Blocked by on line 10 should refuse"
else check "long header: claim with Blocked by on line 10 refuses" "$msg" "F1-03 ainda espera: F1-01"; fi
sh "$long/task.sh" close F1-02 >/dev/null 2>&1
check "long header: close keeps the Started on line 9" "$(sed -n 's/^Started: //p' "$long/phase-1-c9/F1-02-longa.md")" "2026-11-13T10:00Z"
check "long header: close writes Status: done and Finished:" "$(sed -n '1p;3s/^Finished: .*/Finished:/p' "$long/phase-1-c9/F1-02-longa.md" | tr '\n' '|')" "Status: done|Finished:|"
rm "$long/notes/run-2026-11-13-10.md" "$long/notes/run-2026-11-13-2.md"
check "long header: a name outside the pattern is not a run log" "$(sh "$long/status.sh" --json | jq -r .run.log)" "notes/run-2026-11-13.md"

# Started: is read and turned into a duration inside awk: a value outside YYYY-MM-DDTHH:MMZ
# has no duration, one in the future counts as 0 min, and one from a minute ago as 0 or 1 min.
du="$tmp/duration/agent_plans/d"
mkdir -p "$du/phase-1-d" && cp "$template/status.sh" "$du/" || exit 1
printf 'Status: in-progress\nType: code\nStarted: ontem\n\n# F1-01 - Bad\n' > "$du/phase-1-d/F1-01-bad.md"
printf 'Status: in-progress\nType: code\nStarted: 2999-01-01T00:00Z\n\n# F1-02 - Future\n' > "$du/phase-1-d/F1-02-future.md"
printf 'Status: in-progress\nType: code\nStarted: %s\n\n# F1-03 - Now\n' "$(date -u +%Y-%m-%dT%H:%MZ)" > "$du/phase-1-d/F1-03-now.md"
tdu=$(sh "$du/status.sh")
check "duration: a Started: outside the format has none" "$(printf '%s\n' "$tdu" | grep -c '^  F1-01 .*sem Started:$')" "1"
check "duration: a Started: in the future is 0 min" "$(printf '%s\n' "$tdu" | grep -c '^  F1-02 .*há 0 min (desde 2999-01-01T00:00Z)$')" "1"
check "duration: a Started: from now is 0 or 1 min" "$(printf '%s\n' "$tdu" | grep -c -e '^  F1-03 .*há 0 min (desde' -e '^  F1-03 .*há 1 min (desde')" "1"

# status.sh reads every header in one pass: the processes it starts do not grow with the number
# of tasks. A PATH that wraps sed, head and date counts their calls for 10 and for 1,000 tasks,
# half of them in progress with a Started:.
if path_wins sed; then
  cw="$tmp/count-wrap"
  mkdir -p "$cw" || exit 1
  for t in sed head date; do
    real=$(tool_path "$t") || { ko "count: $t on the PATH"; continue; }
    # shellcheck disable=SC2016 # the $ belong to the wrapper, expanded when it runs
    printf '#!/bin/sh\necho %s >> "$STATUS_CALLS"\nexec "%s" "$@"\n' "$t" "$real" > "$cw/$t" && chmod +x "$cw/$t" || exit 1
  done
  # calls_for <n>: sed, head and date calls of status.sh, text and --json, on a plan of <n> tasks
  calls_for() {
    cdir="$tmp/count-$1/agent_plans/c"
    mkdir -p "$cdir/phase-1-c" && cp "$template/status.sh" "$cdir/" || return 1
    printf '# Phase 1\n' > "$cdir/phase-1-c/PHASE.md"
    i=1
    while [ "$i" -le "$1" ]; do
      if [ $((i % 2)) -eq 0 ]; then
        printf 'Status: in-progress\nType: code\nStarted: 2026-11-13T10:00Z\n\n# F1-%s - T\n' "$i" > "$cdir/phase-1-c/F1-$i-t.md"
      else
        printf 'Status: ready\nType: code\n\n# F1-%s - T\n' "$i" > "$cdir/phase-1-c/F1-$i-t.md"
      fi
      i=$((i + 1))
    done
    : > "$tmp/calls-$1"
    STATUS_CALLS="$tmp/calls-$1" PATH="$cw:$PATH" sh "$cdir/status.sh" >/dev/null 2>&1
    STATUS_CALLS="$tmp/calls-$1" PATH="$cw:$PATH" sh "$cdir/status.sh" --json >/dev/null 2>&1
    wc -l < "$tmp/calls-$1" | tr -d ' '
  }
  c10=$(calls_for 10)
  c1000=$(calls_for 1000)
  check "count: the wrapped tools are called (10 tasks)" "$([ "${c10:-0}" -gt 0 ] && echo yes || echo "no ($c10)")" "yes"
  check "count: sed, head and date calls are the same for 10 and for 1,000 tasks" "$c1000" "$c10"
else
  skip "count: sed, head and date calls do not grow with the tasks" "this sh runs its own sed before the PATH"
fi

# map.sh with the real path
p=$(new_plan) || exit 2
sh "$p/map.sh" >/dev/null
if grep -q 'sh agent_plans/test-plan/map.sh' "$p/MAP.md" && grep -q 'sh agent_plans/test-plan/status.sh' "$p/MAP.md"; then
  ok "MAP.md with sh agent_plans/<name>/ inside agent_plans/"; else ko "MAP.md with sh agent_plans/<name>/ inside agent_plans/"; fi
# the em dash is 3 bytes; an awk that counts bytes (mawk) must not cut it in half
check "MAP.md: title without the em dash" "$(grep -c '](phase-1-rest/F1-01-free.md) | Título com "aspas"' "$p/MAP.md")" "1"
check "MAP.md: title without the hyphen" "$(grep -c '](phase-1-rest/F1-02-free-busy.md) | Livre mas' "$p/MAP.md")" "1"
check "MAP.md: phase title from PHASE.md and new type" "$(grep -c -e '^## Fase 1 — Resto$' -e '| decision | resto |$' "$p/MAP.md")" "2"
check "map.sh leaves no MAPA.md" "$(find "$p" -name 'MAPA.md' | wc -l | tr -d ' ')" "0"
mkdir -p "$tmp/outside" && cp -R "$p" "$tmp/outside/" && sh "$tmp/outside/test-plan/map.sh" >/dev/null
if grep -q 'sh test-plan/map.sh' "$tmp/outside/test-plan/MAP.md" && ! grep -q 'agent_plans/' "$tmp/outside/test-plan/MAP.md"; then
  ok "MAP.md with sh <name>/ outside agent_plans/"; else ko "MAP.md with sh <name>/ outside agent_plans/"; fi

# the scripts copied into each plan print no agent invocation syntax;
# they print the ID and the path, and the skill or the panel builds the invocation.
check "MAP.md without a \"/<name>\" invocation" "$(grep -c "\`/test-plan\`" "$p/MAP.md")" "0"
txt=$(sh "$p/status.sh")
check "status.sh: suggested sessions with the ID only" "$(printf '%s\n' "$txt" | grep -c '^  sessão 1: F[0-9]')" "1"
check "status.sh: no line with \"/test-plan \"" "$(printf '%s\n' "$txt" | grep -c '/test-plan ')" "0"

# the template README.md
if [ "$(grep -c '{{PLAN_PATH}}' "$template/README.md")" -gt 0 ] && ! grep -q -e 'sh {{PLAN_NAME}}/' -e '^{{PLAN_NAME}}/' "$template/README.md"; then
  ok "README.md with {{PLAN_PATH}} and without sh {{PLAN_NAME}}/"; else ko "README.md with {{PLAN_PATH}} and without sh {{PLAN_NAME}}/"; fi

# task.sh: read-check-write under a lock. N simultaneous claims of the same available task
# give exactly one success; the race is rare, so the loop repeats. One case: each round restores the task.
p=$(new_plan) || exit 2
free="$p/phase-1-rest/F1-01-free.md"
cp "$free" "$tmp/F1-01.orig"
rounds=20; n=8; wrong=""
r=1
while [ "$r" -le "$rounds" ]; do
  cp "$tmp/F1-01.orig" "$free"
  pids=""
  i=1
  while [ "$i" -le "$n" ]; do sh "$p/task.sh" claim F1-01 >/dev/null 2>&1 & pids="$pids $!"; i=$((i + 1)); done
  wins=0
  for pid in $pids; do wait "$pid" && wins=$((wins + 1)); done
  [ "$wins" -eq 1 ] || wrong="$wrong r$r:$wins"
  r=$((r + 1))
done
check "concurrent claim: only one wins in $rounds rounds of $n" "${wrong:-none}" "none"
check "concurrent claim: no lock left" "$(find "$p" -name '.lock-*' | wc -l | tr -d ' ')" "0"
check "after the concurrent claim: Status: in-progress and Started: in the header" "$(sed -n '1p;2s/^Started: .*/Started:/p' "$free" | tr '\n' '|')" "Status: in-progress|Started:|"
if sh "$p/task.sh" release F1-01 >/dev/null 2>&1; then ok "after the concurrent claim: release goes through"; else ko "after the concurrent claim: release goes through"; fi
check "after the release: Status: ready without Started:" "$(sed -n '1,/^# /p' "$free" | grep -c -e '^Status: ready$' -e '^Started:')" "1"

# orphan lock of a process killed with SIGKILL (the trap does not run): old, it is removed and the claim goes through
p=$(new_plan) || exit 2
free="$p/phase-1-rest/F1-01-free.md"
(sh -c 'mkdir "$1/.lock-F1-01"; kill -9 $$' _ "$p"; :) 2>/dev/null
touch -t 202001010000 "$p/.lock-F1-01"
if sh "$p/task.sh" claim F1-01 >/dev/null 2>&1; then ok "old orphan lock: claim goes through"; else ko "old orphan lock: claim goes through"; fi
check "old orphan lock: removed" "$(find "$p" -name '.lock-*' | wc -l | tr -d ' ')" "0"
check "old orphan lock: the task is in progress" "$(sed -n 1p "$free")" "Status: in-progress"

# recent lock of another owner: bounded wait, refusal with a message, and the other lock stays
p=$(new_plan) || exit 2
free="$p/phase-1-rest/F1-01-free.md"
mkdir "$p/.lock-F1-01"
msg=$(TASK_LOCK_WAIT=1 sh "$p/task.sh" claim F1-01 2>&1); rc=$?
check "busy lock: refuses" "$rc" "1"
case "$msg" in *".lock-F1-01"*) ok "busy lock: the message names the lock";; *) ko "busy lock: the message names the lock — \"$msg\"";; esac
check "busy lock: status intact" "$(sed -n 1p "$free")" "Status: ready"
if [ -d "$p/.lock-F1-01" ]; then ok "busy lock: the other lock stays"; else ko "busy lock: the other lock stays"; fi
rmdir "$p/.lock-F1-01"

# a lock with an owner: "<host> <pid> <UTC time>". On this machine with a process that is not
# running, it is an orphan even when recent; a running one, or another machine's, is held until
# the owner's time is older than TASK_LOCK_STALE_MIN.
p=$(new_plan) || exit 2
free="$p/phase-1-rest/F1-01-free.md"
host=$(uname -n)
now_s=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sh -c 'exit 0' & dead=$!
wait "$dead"
mkdir "$p/.lock-F1-01"
printf '%s %s %s\n' "$host" "$dead" "$now_s" > "$p/.lock-F1-01/owner"
if TASK_LOCK_WAIT=2 sh "$p/task.sh" claim F1-01 >/dev/null 2>&1; then ok "dead owner: the lock is stolen and the claim goes through"; else ko "dead owner: the lock is stolen and the claim goes through"; fi
check "dead owner: no lock nor stale copy left" "$(find "$p" -name '.lock-*' | wc -l | tr -d ' ')" "0"
sh "$p/task.sh" release F1-01 >/dev/null 2>&1
mkdir "$p/.lock-F1-01"
printf '%s %s %s\n' "$host" "$$" "$now_s" > "$p/.lock-F1-01/owner"
msg=$(TASK_LOCK_WAIT=1 sh "$p/task.sh" claim F1-01 2>&1); rc=$?
check "live owner: refuses" "$rc" "1"
check "live owner: the lock and its owner stay" "$(cat "$p/.lock-F1-01/owner" 2>/dev/null)" "$host $$ $now_s"
check "live owner: status intact" "$(sed -n 1p "$free")" "Status: ready"
printf '%s %s %s\n' "other-$host" "$dead" "$now_s" > "$p/.lock-F1-01/owner"
check "another machine's recent owner: refuses" "$(exit_of env TASK_LOCK_WAIT=1 sh "$p/task.sh" claim F1-01)" "1"
printf '%s %s %s\n' "$host" "$$" "2020-01-01T00:00:00Z" > "$p/.lock-F1-01/owner"
if TASK_LOCK_WAIT=2 sh "$p/task.sh" claim F1-01 >/dev/null 2>&1; then ok "owner time past TASK_LOCK_STALE_MIN: stolen even with a live pid"; else ko "owner time past TASK_LOCK_STALE_MIN: stolen even with a live pid"; fi
check "stale owner: no lock left" "$(find "$p" -name '.lock-*' | wc -l | tr -d ' ')" "0"

# claim killed by TERM while holding the lock: the trap releases it.
# The task is a FIFO: task.sh blocks reading it after taking the lock. Opening the FIFO to
# write blocks until someone opens it to read, so the writer runs in the background and both
# processes get a deadline: if task.sh exits before reading (claim refused, lock busy), the case
# fails instead of holding the suite.
p=$(new_plan) || exit 2
fifo="$p/phase-1-rest/F1-09-fifo.md"
mkfifo "$fifo"
sh "$p/task.sh" claim F1-09 >/dev/null 2>&1 &
pid=$!
i=0; while [ ! -d "$p/.lock-F1-09" ] && [ "$i" -lt 50 ]; do sleep 0.1 2>/dev/null || sleep 1; i=$((i + 1)); done
if [ -d "$p/.lock-F1-09" ]; then ok "claim holding the lock: the lock exists"; else ko "claim holding the lock: the lock exists"; fi
i=0; while [ ! -f "$p/.lock-F1-09/owner" ] && [ "$i" -lt 50 ]; do sleep 0.1 2>/dev/null || sleep 1; i=$((i + 1)); done
check "claim holding the lock: owner is this machine, its pid and a UTC time" \
  "$(sed 's/[0-9]\{4\}-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z$/<time>/' "$p/.lock-F1-09/owner" 2>/dev/null)" "$(uname -n) $pid <time>"
kill -TERM "$pid" 2>/dev/null
(: > "$fifo") 2>/dev/null &
writer=$!
deadline 10 "$pid"; rc=$?
# The writer only ends when task.sh opened the FIFO; a TERM that lands before that leaves it
# waiting, which is fine: it is only killed.
deadline 2 "$writer"
if [ "$rc" -ne 0 ] && [ "$rc" -ne 124 ] && [ ! -d "$p/.lock-F1-09" ]; then ok "claim killed by TERM: exits with an error and releases the lock"
else ko "claim killed by TERM: exits with an error and releases the lock — got exit $rc (124 is a timeout), lock $([ -d "$p/.lock-F1-09" ] && echo left || echo gone)"; fi
rm -f "$fifo"

# two giveups of different roots with a common dependent: each takes the lock of every task it
# writes, so the second one sees the dependent already abandoned. In every round one reports
# 2 tasks and the other 1 (or refuses); without those locks both report 2 and one write is lost.
race="$tmp/race/agent_plans/q"
mkdir -p "$race/phase-1-x"
cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$race/"
printf '# Phase 1\n' > "$race/phase-1-x/PHASE.md"
rounds=20; wrong=""
r=1
while [ "$r" -le "$rounds" ]; do
  printf 'Status: ready\nType: code\n\n# F1-01 - A\n\n## Log\n' > "$race/phase-1-x/F1-01-a.md"
  printf 'Status: ready\nType: code\n\n# F1-02 - B\n\n## Log\n' > "$race/phase-1-x/F1-02-b.md"
  printf 'Status: ready\nType: code\nBlocked by: F1-01, F1-02\n\n# F1-03 - C\n\n## Log\n' > "$race/phase-1-x/F1-03-c.md"
  sh "$race/task.sh" giveup F1-01 --reason "race one" --yes > "$tmp/race-1" 2>&1 &
  a=$!
  sh "$race/task.sh" giveup F1-02 --reason "race two" --yes > "$tmp/race-2" 2>&1 &
  b=$!
  wait "$a"; wait "$b"
  counts=$(sed -n 's/.*; tasks no total: \([0-9][0-9]*\)$/\1/p' "$tmp/race-1" "$tmp/race-2" | sort | tr '\n' ' ')
  logs=$(grep -c '^- ' "$race/phase-1-x/F1-03-c.md")
  case "$counts:$logs" in "1 2 :1"|"2 :1") ;; *) wrong="$wrong r$r:[$counts]logs=$logs" ;; esac
  r=$((r + 1))
done
check "concurrent giveup with a common dependent: one with 2 tasks, the other with 1 or refused, in $rounds rounds" "${wrong:-none}" "none"
check "concurrent giveup: no lock left" "$(find "$race" -name '.lock-*' | wc -l | tr -d ' ')" "0"

# full and lean profiles. profile.sh resolves the {{#full}}…{{/full}} and {{#lean}}…{{/lean}}
# blocks of a template .md, so each plan gets a text without dead branches.
pf="$template/profile.sh"
if [ -f "$pf" ]; then ok "profile.sh in the template"; else ko "profile.sh in the template"; fi
for profile in full lean; do
  for md in README.md PHASE.md _template.md; do
    rm -f "$tmp/$profile-$md"
    if sh "$pf" "$profile" "$template/$md" "$tmp/$profile-$md" 2>/dev/null && [ -f "$tmp/$profile-$md" ]; then
      check "profile $profile, $md: no block marker left" "$(grep -c '{{[#/]' "$tmp/$profile-$md")" "0"
    else ko "profile.sh $profile $md writes the file"; fi
  done
done
# count_of <file> <text>: lines with the text ("no file" when the file is missing)
count_of() { if [ -f "$1" ]; then grep -c -F -e "$2" "$1"; else echo "no file"; fi; }
# shellcheck disable=SC2016 # the backtick is README text, not an expansion
for x in 'spec/' 'research/' 'prototypes/' 'test-first' 'Toda fase fecha com um `review`'; do
  if [ "$(count_of "$tmp/full-README.md" "$x")" -gt 0 ] 2>/dev/null; then ok "full: README mentions \"${x}\""; else ko "full: README mentions \"${x}\""; fi
  check "lean: README without \"${x}\"" "$(count_of "$tmp/lean-README.md" "$x")" "0"
done
# shellcheck disable=SC2016 # the backtick is README text, not an expansion
for x in 'notes/' '{{PLAN_PATH}}' '{{CONVENTIONS}}' '«Decisões» do `PLAN.md`'; do
  if [ "$(count_of "$tmp/lean-README.md" "$x")" -gt 0 ] 2>/dev/null; then ok "lean: README mentions \"${x}\""; else ko "lean: README mentions \"${x}\""; fi
done
# whoever details the task writes the Tier:, by the criteria of the «Níveis» section.
for profile in full lean; do
  check "$profile: _template.md with the Tier: line pointing to the «Níveis» section" "$(grep '^Tier:' "$tmp/$profile-_template.md" 2>/dev/null | grep -c '«Níveis»')" "1"
  check "$profile: README with Tier: in the «Cabeçalho» list" "$(count_of "$tmp/$profile-README.md" '- **Tier:**')" "1"
  check "$profile: README with the «Níveis» section" "$(grep -c '^### Níveis$' "$tmp/$profile-README.md" 2>/dev/null)" "1"
  # shellcheck disable=SC2016 # the backtick is README text, not an expansion
  for x in '`junior`' '`mid`' '`senior`' 'Na dúvida, `senior`'; do
    if [ "$(sed -n '/^### Níveis$/,/^## /p' "$tmp/$profile-README.md" 2>/dev/null | grep -c -F -e "$x")" -gt 0 ]; then ok "$profile: «Níveis» mentions \"${x}\""; else ko "$profile: «Níveis» mentions \"${x}\""; fi
  done
  n=$(sed -n '/^### Níveis$/,/^## /p' "$tmp/$profile-README.md" 2>/dev/null | sed '1d;$d' | grep -c .)
  if [ "$n" -gt 0 ] && [ "$n" -le 15 ]; then ok "$profile: «Níveis» is short ($n lines, up to 15)"; else ko "$profile: «Níveis» is short — $n lines, expected 1 to 15"; fi
done
# whoever writes the task writes the Size:, by the criteria of the «Faixas» section («Sizes» in en).
for l in pt-BR en; do
  case $l in
    en) md_=en/ sec='Sizes' quoted='"Sizes"' anchor='[Sizes](#sizes)' ;;
    *) md_='' sec='Faixas' quoted='«Faixas»' anchor='[Faixas](#faixas)' ;;
  esac
  for profile in full lean; do
    for shape in narrow wide; do
      f="$profile $shape $l"
      sh "$pf" "$profile" --shape "$shape" "$template/${md_}README.md" "$tmp/size-README.md" 2>/dev/null
      sh "$pf" "$profile" --shape "$shape" "$template/${md_}_template.md" "$tmp/size-_template.md" 2>/dev/null
      check "$f: _template.md with the Size: line pointing to the sizes section" "$(grep '^Size:' "$tmp/size-_template.md" | grep -c -F "$quoted")" "1"
      check "$f: README with Size: in the header list, citing the section" "$(grep -F -e '- **Size:**' "$tmp/size-README.md" | grep -c -F "$anchor")" "1"
      sed -n "/^### $sec\$/,/^## /p" "$tmp/size-README.md" > "$tmp/size-section"
      # shellcheck disable=SC2016 # the backtick is README text, not an expansion
      check "$f: the section gives the three sizes, one criterion each" "$(grep -c -e '^- \*\*`small`:\*\*' -e '^- \*\*`medium`:\*\*' -e '^- \*\*`large`:\*\*' "$tmp/size-section")" "3"
      check "$f: the section sends the numbers to _sizes.tsv" "$(grep -c -F 'agent_plans/_sizes.tsv' "$tmp/size-section")" "1"
      # shellcheck disable=SC2016 # the backtick is README text, not an expansion
      check "$f: the Subtasks section asks for Tier: and Size:" "$(sed -n "/^## Subtasks\$/,/^## [^S]/p" "$tmp/size-README.md" | grep -F '`Tier:`' | grep -c -F '`Size:`')" "1"
      # shellcheck disable=SC2016 # the backtick is README text, not an expansion
      check "$f: whoever details a draft writes Tier: and checks Size:" "$(grep -F '`draft`' "$tmp/size-README.md" | grep -F -e 'escreve o `Tier:` de cada um' -e 'writes the `Tier:` of each' | grep -c -v -F '`Size:`')" "0"
    done
  done
done
# shellcheck disable=SC2016 # the backtick is README text, not an expansion
check "full: «Níveis» says the end-of-phase review classifies the draft" "$(sed -n '/^### Níveis$/,/^## /p' "$tmp/full-README.md" 2>/dev/null | grep -c 'review` de fim de fase ao detalhar um `draft`')" "1"
check "lean: «Níveis» without the end-of-phase review (only map and whoever creates the task)" "$(sed -n '/^### Níveis$/,/^## /p' "$tmp/lean-README.md" 2>/dev/null | grep -c 'fim de fase')" "0"
# shellcheck disable=SC2016 # the backtick is README text, not an expansion
check "full: the end-of-phase review writes the Tier: of the draft it details" "$(grep -F 'Toda fase fecha com um `review`' "$tmp/full-README.md" 2>/dev/null | grep -c 'Tier:')" "1"
check "full: _template.md equal to lean's (no blocks)" "$(cksum < "$tmp/full-_template.md" 2>/dev/null)" "$(cksum < "$tmp/lean-_template.md" 2>/dev/null)"
check "full: README with the template lines outside the lean and wide blocks" \
  "$(sed '/^{{#lean}}$/,/^{{\/lean}}$/d; /^{{#wide}}$/,/^{{\/wide}}$/d; /^{{[#/]full}}$/d; /^{{[#/]narrow}}$/d' "$template/README.md" | cksum)" "$(cksum < "$tmp/full-README.md" 2>/dev/null)"
check "full: PHASE.md with \"Fecha com\"" "$(count_of "$tmp/full-PHASE.md" 'Fecha com')" "1"
check "lean: PHASE.md without \"Fecha com\"" "$(count_of "$tmp/lean-PHASE.md" 'Fecha com')" "0"
if sh "$pf" medio "$template/README.md" "$tmp/x.md" 2>/dev/null || [ -f "$tmp/x.md" ]; then ko "profile.sh refuses an unknown profile without writing"; else ok "profile.sh refuses an unknown profile without writing"; fi
printf 'a\n{{#full}}\nb\n' > "$tmp/unclosed.md"
if sh "$pf" lean "$tmp/unclosed.md" "$tmp/y.md" 2>/dev/null || [ -f "$tmp/y.md" ]; then ko "profile.sh refuses an unclosed block"; else ok "profile.sh refuses an unclosed block"; fi
printf '{{#full}}\n{{#lean}}\nb\n{{/lean}}\n{{/full}}\n' > "$tmp/nested.md"
if sh "$pf" full "$tmp/nested.md" "$tmp/z.md" 2>/dev/null || [ -f "$tmp/z.md" ]; then ko "profile.sh refuses a block inside a block"; else ok "profile.sh refuses a block inside a block"; fi

# The shape is a second axis, orthogonal to the profile: --shape wide|narrow resolves the
# {{#wide}}…{{/wide}} and {{#narrow}}…{{/narrow}} blocks, which may hold profile blocks or sit
# inside one. Without --shape, narrow: the plans and skills of today do not change.
printf 'a\n{{#wide}}\nb\n{{#full}}\nc\n{{/full}}\n{{#lean}}\nd\n{{/lean}}\n{{/wide}}\n{{#narrow}}\ne\n{{/narrow}}\n{{#lean}}\n{{#wide}}\nf\n{{/wide}}\n{{/lean}}\n' > "$tmp/shape.md"
for c in "full wide:a b c" "lean wide:a b d f" "full narrow:a e" "lean narrow:a e"; do
  args=${c%%:*} want=${c#*:}
  sp=${args% *} ss=${args#* }
  rm -f "$tmp/shape-out.md"
  if sh "$pf" "$sp" --shape "$ss" "$tmp/shape.md" "$tmp/shape-out.md" 2>/dev/null; then
    check "profile.sh $sp --shape $ss: kept lines" "$(tr '\n' ' ' < "$tmp/shape-out.md" | sed 's/ $//')" "$want"
  else ko "profile.sh $sp --shape $ss writes the file"; fi
done
rm -f "$tmp/shape-out.md"
sh "$pf" lean "$tmp/shape.md" "$tmp/shape-out.md" 2>/dev/null
check "profile.sh without --shape is narrow" "$(tr '\n' ' ' < "$tmp/shape-out.md" 2>/dev/null | sed 's/ $//')" "a e"
for md in README.md PHASE.md _template.md; do
  for l in "" en/; do
    for profile in full lean; do
      rm -f "$tmp/def.md" "$tmp/nar.md" "$tmp/wid.md"
      sh "$pf" "$profile" "$template/$l$md" "$tmp/def.md" 2>/dev/null
      sh "$pf" "$profile" --shape narrow "$template/$l$md" "$tmp/nar.md" 2>/dev/null
      check "$l$md $profile: no --shape equals --shape narrow" "$(cksum < "$tmp/def.md" 2>/dev/null)" "$(cksum < "$tmp/nar.md" 2>/dev/null)"
      if sh "$pf" "$profile" --shape wide "$template/$l$md" "$tmp/wid.md" 2>/dev/null; then
        check "$l$md $profile wide: no block marker left" "$(grep -c '{{[#/]' "$tmp/wid.md")" "0"
      else ko "profile.sh $profile --shape wide $l$md writes the file"; fi
      cp "$tmp/wid.md" "$tmp/$profile-wide-${l%/}$md" 2>/dev/null
      cp "$tmp/nar.md" "$tmp/$profile-narrow-${l%/}$md" 2>/dev/null
    done
  done
done
# what each shape says: Owns:, Role:, the test pyramid, the verification that absorbs the review
for profile in full lean; do
  # shellcheck disable=SC2016 # the backticks are README text, not an expansion
  for x in '- **Owns:**' '- **Role:**' '`contract`' '`leaf`' '`assembly`' '`verify`' 'dependência real' 'captura de tela'; do
    if [ "$(count_of "$tmp/$profile-wide-README.md" "$x")" -gt 0 ] 2>/dev/null; then ok "$profile wide: README mentions \"${x}\""; else ko "$profile wide: README mentions \"${x}\""; fi
    check "$profile narrow: README without \"${x}\"" "$(count_of "$tmp/$profile-narrow-README.md" "$x")" "0"
  done
  check "$profile wide: README with the «Pirâmide de testes» section" "$(grep -c '^## Pirâmide de testes$' "$tmp/$profile-wide-README.md" 2>/dev/null)" "1"
  check "$profile narrow: README without the «Pirâmide de testes» section" "$(grep -c '^## Pirâmide de testes$' "$tmp/$profile-narrow-README.md" 2>/dev/null)" "0"
  check "$profile wide: en README with the «Test pyramid» section" "$(grep -c '^## Test pyramid$' "$tmp/$profile-wide-enREADME.md" 2>/dev/null)" "1"
  check "$profile wide: _template.md with the Owns: line" "$(grep -c '^Owns:' "$tmp/$profile-wide-_template.md" 2>/dev/null)" "1"
  check "$profile wide: _template.md with the Role: line" "$(grep -c '^Role:' "$tmp/$profile-wide-_template.md" 2>/dev/null)" "1"
  check "$profile wide: en _template.md with Owns: and Role:" "$(grep -c -e '^Owns:' -e '^Role:' "$tmp/$profile-wide-en_template.md" 2>/dev/null)" "2"
  check "$profile narrow: _template.md without Owns: nor Role:" "$(grep -c -e '^Owns:' -e '^Role:' "$tmp/$profile-narrow-_template.md" 2>/dev/null)" "0"
  check "$profile wide: PHASE.md with the four roles" "$(grep -c -e 'Role: contract' -e 'Role: leaf' -e 'Role: assembly' -e 'Role: verify' "$tmp/$profile-wide-PHASE.md" 2>/dev/null)" "4"
  check "$profile wide: en PHASE.md with the four roles" "$(grep -c -e 'Role: contract' -e 'Role: leaf' -e 'Role: assembly' -e 'Role: verify' "$tmp/$profile-wide-enPHASE.md" 2>/dev/null)" "4"
  check "$profile narrow: PHASE.md without Role:" "$(grep -c 'Role:' "$tmp/$profile-narrow-PHASE.md" 2>/dev/null)" "0"
done
# shellcheck disable=SC2016 # the backtick is README text, not an expansion
check "full wide: README without the narrow end-of-phase review rule" "$(count_of "$tmp/full-wide-README.md" 'Toda fase fecha com um `review`')" "0"
# both shapes: the form of a Done when item that close runs, and the .pause in «Estrutura»
for f in full-narrow full-wide lean-narrow lean-wide; do
  check "$f: README with .pause in «Estrutura»" "$(sed -n '/^## Estrutura$/,/^## /p' "$tmp/$f-README.md" 2>/dev/null | grep -c -F '.pause')" "1"
  # shellcheck disable=SC2016 # the backtick is README text, not an expansion
  check "$f: README says close runs a Done when item that is only a command" "$(count_of "$tmp/$f-README.md" 'o `task.sh close` roda')" "1"
  check "$f: en README with .pause in «Layout»" "$(sed -n '/^## Layout$/,/^## /p' "$tmp/$f-enREADME.md" 2>/dev/null | grep -c -F '.pause')" "1"
done
# the shape errors: unknown shape, --shape without a value, a block inside one of the same axis,
# blocks that cross, an unclosed shape block; none of them writes the destination
if sh "$pf" full --shape tall "$template/README.md" "$tmp/s1.md" 2>/dev/null || [ -f "$tmp/s1.md" ]; then ko "profile.sh refuses an unknown shape without writing"; else ok "profile.sh refuses an unknown shape without writing"; fi
check "profile.sh: unknown shape exits 2" "$(sh "$pf" full --shape tall "$template/README.md" "$tmp/s1.md" >/dev/null 2>&1; echo $?)" "2"
check "profile.sh: --shape without a value exits 2" "$(sh "$pf" full --shape >/dev/null 2>&1; echo $?)" "2"
check "profile.sh: --shape with a missing destination exits 2" "$(sh "$pf" full --shape wide "$template/README.md" >/dev/null 2>&1; echo $?)" "2"
printf '{{#wide}}\n{{#narrow}}\nb\n{{/narrow}}\n{{/wide}}\n' > "$tmp/s-same.md"
check "profile.sh refuses a shape block inside a shape block" "$(sh "$pf" full --shape wide "$tmp/s-same.md" "$tmp/s2.md" >/dev/null 2>&1; echo "$?"; test -f "$tmp/s2.md" && echo written)" "1"
printf '{{#wide}}\n{{#full}}\nb\n{{/wide}}\n{{/full}}\n' > "$tmp/s-cross.md"
check "profile.sh refuses blocks that cross" "$(sh "$pf" full --shape wide "$tmp/s-cross.md" "$tmp/s3.md" >/dev/null 2>&1; echo "$?"; test -f "$tmp/s3.md" && echo written)" "1"
printf 'a\n{{#narrow}}\nb\n' > "$tmp/s-open.md"
check "profile.sh refuses an unclosed shape block" "$(sh "$pf" lean "$tmp/s-open.md" "$tmp/s4.md" >/dev/null 2>&1; echo "$?"; test -f "$tmp/s4.md" && echo written)" "1"
printf 'a\n{{/wide}}\n' > "$tmp/s-close.md"
check "profile.sh refuses a shape close without an opening" "$(sh "$pf" lean "$tmp/s-close.md" "$tmp/s5.md" >/dev/null 2>&1; echo "$?"; test -f "$tmp/s5.md" && echo written)" "1"
# in place, the way map resolves the _template.md that copy.sh put in the plan
cp "$template/_template.md" "$tmp/inplace.md"
sh "$pf" full --shape wide "$tmp/inplace.md" "$tmp/inplace.md" 2>/dev/null
check "profile.sh resolves in place (source = destination)" "$(cksum < "$tmp/inplace.md")" "$(cksum < "$tmp/full-wide-_template.md" 2>/dev/null)"

# copy.sh copies the template files into the plan byte for byte, called with sh,
# because a cp from outside the project is refused by the agent's permissions.
cs="$template/copy.sh"
if [ -f "$cs" ]; then ok "copy.sh in the template"; else ko "copy.sh in the template"; fi
check "copy.sh without a stamp (it does not go into the plan)" "$(grep -c '^# scripts_version:' "$cs" 2>/dev/null)" "0"
cp_dest="$tmp/cp/agent_plans/new"
if sh "$cs" "$cp_dest" >/dev/null 2>&1; then ok "copy.sh creates the folder and exits 0"; else ko "copy.sh creates the folder and exits 0"; fi
for s in status.sh task.sh map.sh; do
  check "copy.sh: $s byte for byte" "$(cmp "$template/$s" "$cp_dest/$s" >/dev/null 2>&1 && echo same)" "same"
done
check "copy.sh: _template.md becomes _template.md" "$(cmp "$template/_template.md" "$cp_dest/_template.md" >/dev/null 2>&1 && echo same)" "same"
check "copy.sh: plan.gitignore becomes .gitignore" "$(cmp "$template/plan.gitignore" "$cp_dest/.gitignore" >/dev/null 2>&1 && echo same)" "same"
check "copy.sh: the plan's .gitignore keeps .pause out of git" "$(grep -c -x '.pause' "$cp_dest/.gitignore" 2>/dev/null)" "1"
check "copy.sh: only the five files" "$(find "$cp_dest" -mindepth 1 2>/dev/null | sed 's|.*/||' | LC_ALL=C sort | tr '\n' ' ')" ".gitignore _template.md map.sh status.sh task.sh "
printf 'mine\n' > "$cp_dest/task.sh"
rm "$cp_dest/status.sh"
if sh "$cs" "$cp_dest" >/dev/null 2>&1; then ko "copy.sh refuses to overwrite (exits 1)"; else ok "copy.sh refuses to overwrite (exits 1)"; fi
check "copy.sh: the refusal leaves the existing file alone" "$(cat "$cp_dest/task.sh")" "mine"
check "copy.sh: the refusal copies nothing (all or nothing)" "$(test -e "$cp_dest/status.sh" && echo copied || echo nothing)" "nothing"
check "copy.sh: the refusal names the file" "$(sh "$cs" "$cp_dest" 2>&1 >/dev/null | grep -c 'task.sh')" "1"
check "copy.sh without an argument exits 2" "$(sh "$cs" >/dev/null 2>&1; echo $?)" "2"
# the single-file form (for the idea skill): copy.sh <template file> <destination>
if sh "$cs" _template.md "$tmp/cp/one/x.md" >/dev/null 2>&1 && cmp -s "$template/_template.md" "$tmp/cp/one/x.md"; then ok "copy.sh <file> <destination> copies one file, creating the folder"; else ko "copy.sh <file> <destination> copies one file, creating the folder"; fi
check "copy.sh <file> <destination> refuses to overwrite" "$(sh "$cs" status.sh "$tmp/cp/one/x.md" >/dev/null 2>&1; echo $?)" "1"
check "copy.sh <file> outside the template exits 2" "$(sh "$cs" ../profile.sh "$tmp/cp/one/y.md" >/dev/null 2>&1; echo $?)" "2"
check "copy.sh <file> missing from the template exits 2" "$(sh "$cs" nada.md "$tmp/cp/one/z.md" >/dev/null 2>&1; echo $?)" "2"
# --lang <language> picks the template text (en/ next to it); the scripts are
# the same in the source (the package adds the English-only ones in en/); without --lang, pt-BR; the
# language follows the contract rule: pt-BR by base language ignoring case, anything else English.
if sh "$cs" --lang en idea.md "$tmp/cp/en/idea.md" >/dev/null 2>&1 && cmp -s "$template/en/idea.md" "$tmp/cp/en/idea.md"; then ok "copy.sh --lang en <file> copies from en/"; else ko "copy.sh --lang en <file> copies from en/"; fi
if sh "$cs" --lang en status.sh "$tmp/cp/en/status.sh" >/dev/null 2>&1 && cmp -s "$template/status.sh" "$tmp/cp/en/status.sh"; then ok "copy.sh --lang en status.sh: the script is the same"; else ko "copy.sh --lang en status.sh: the script is the same"; fi
if sh "$cs" --lang pt-BR idea.md "$tmp/cp/pt/idea.md" >/dev/null 2>&1 && cmp -s "$template/idea.md" "$tmp/cp/pt/idea.md"; then ok "copy.sh --lang pt-BR copies the pt-BR one"; else ko "copy.sh --lang pt-BR copies the pt-BR one"; fi
if sh "$cs" --lang xx _template.md "$tmp/cp/xx/t.md" >/dev/null 2>&1 && cmp -s "$template/en/_template.md" "$tmp/cp/xx/t.md"; then ok "copy.sh --lang with a language that does not exist falls back to English"; else ko "copy.sh --lang with a language that does not exist falls back to English"; fi
if sh "$cs" --lang EN-us idea.md "$tmp/cp/enus/idea.md" >/dev/null 2>&1 && cmp -s "$template/en/idea.md" "$tmp/cp/enus/idea.md"; then ok "copy.sh --lang EN-us copies from en/"; else ko "copy.sh --lang EN-us copies from en/"; fi
if sh "$cs" --lang pt-pt idea.md "$tmp/cp/ptpt/idea.md" >/dev/null 2>&1 && cmp -s "$template/idea.md" "$tmp/cp/ptpt/idea.md"; then ok "copy.sh --lang pt-pt copies the pt-BR one"; else ko "copy.sh --lang pt-pt copies the pt-BR one"; fi
check "copy.sh --lang without a value exits 2" "$(sh "$cs" --lang >/dev/null 2>&1; echo $?)" "2"
# an en plan built the way map builds it: copy.sh --lang en, profile.sh on en/README.md and
# en/PHASE.md, the lean fixture tasks; no hard-coded pt-BR text in what came from the template, and selftest green
accents() { grep -c -e 'á' -e 'à' -e 'â' -e 'ã' -e 'é' -e 'ê' -e 'í' -e 'ó' -e 'ô' -e 'õ' -e 'ú' -e 'ç' -e 'Á' -e 'É' -e 'Ó' -e 'Ç' -e '«' -e '»' "$1"; }
for profile in full lean; do
  pe="$tmp/en-$profile/agent_plans/plan-en"
  if sh "$cs" --lang en "$pe" >/dev/null 2>&1; then ok "en $profile: copy.sh --lang en <folder>"; else ko "en $profile: copy.sh --lang en <folder>"; fi
  mkdir -p "$pe/phase-1-all" "$pe/notes"
  sh "$pf" "$profile" "$template/en/README.md" "$pe/README.md" 2>/dev/null || ko "en $profile: profile.sh en/README.md"
  sh "$pf" "$profile" "$template/en/PHASE.md" "$pe/phase-1-all/PHASE.md" 2>/dev/null || ko "en $profile: profile.sh en/PHASE.md"
  cp "$here"/fixture/agent_plans/lean-plan/phase-1-all/F1-0*.md "$pe/phase-1-all/"
  sh "$pf" "$profile" "$pe/_template.md" "$pe/_template.md" 2>/dev/null || ko "en $profile: profile.sh on the plan's _template.md"
  sed "s/\"language\": \"[^\"]*\"/\"language\": \"en\"/; s/\"lean\"/\"$profile\"/" "$here/fixture/agent_plans/lean-plan/plan.json" > "$pe/plan.json"
  check "en $profile: _template.md is en/_template.md resolved" "$(cksum < "$pe/_template.md" 2>/dev/null)" "$(cksum < "$tmp/$profile-narrow-en_template.md" 2>/dev/null)"
  check "en $profile: the plan's .gitignore" "$(cat "$pe/.gitignore" 2>/dev/null)" ".pause"
  for f in README.md phase-1-all/PHASE.md _template.md; do
    check "en $profile: $f without pt-BR text (accents, «»)" "$(accents "$pe/$f" 2>/dev/null)" "0"
    check "en $profile: $f without block markers" "$(grep -c '{{[#/]' "$pe/$f" 2>/dev/null)" "0"
  done
  check "en $profile: selftest" "$(sh "$template/selftest.sh" "$pe" 2>&1 | tail -1 | cut -c1-21)" "Selftest: all good (c"
  check "en $profile: language en in --json" "$(sh "$pe/status.sh" --json 2>/dev/null | jq -r .language)" "en"
done
check "en: idea.md without pt-BR text (accents, «»)" "$(accents "$template/en/idea.md")" "0"
check "en: idea.md with the marker right below ## Open questions" "$(sed -n '/^## Open questions$/{n;p;}' "$template/en/idea.md")" "<!-- open-questions -->"

# selftest passes on a plan of each profile: the full one is the example
# (site-de-receitas, with spec/, research/ and prototypes/), the lean one is the lean-plan fixture.
# The test-plan fixture has invalid tasks on purpose and does not suit selftest.
st="$tmp/st"
mkdir -p "$st/agent_plans" && cp -R "$here/fixture/agent_plans/lean-plan" "$demo" "$st/agent_plans/" || exit 1
for name in site-de-receitas lean-plan; do
  cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$st/agent_plans/$name/" || exit 1
  check "selftest on $name" "$(sh "$template/selftest.sh" "$st/agent_plans/$name" 2>&1 | tail -1 | cut -c1-21)" "Selftest: all good (c"
done
check "lean fixture plan.json: profile and stamp version" "$(jq -r '"\(.profile) \(.scripts_version)"' "$here/fixture/agent_plans/lean-plan/plan.json")" "lean $version"
check "selftest on lean-plan tests the profile" "$(sh "$template/selftest.sh" "$st/agent_plans/lean-plan" | grep -c -e 'profile lean' -e 'lean profile')" "2"
# a signal in the middle leaves no copy of the plan behind (TMPDIR points at a folder of its own;
# TERM stands for INT, which a background job ignores)
mkdir "$tmp/sig-tmp"
TMPDIR="$tmp/sig-tmp" sh "$template/selftest.sh" "$st/agent_plans/lean-plan" >/dev/null 2>&1 & sig_pid=$!
sig_n=0
while [ -z "$(ls -A "$tmp/sig-tmp")" ] && [ "$sig_n" -lt 20000 ]; do sig_n=$((sig_n + 1)); done
kill -TERM "$sig_pid" 2>/dev/null
wait "$sig_pid" 2>/dev/null
check "selftest: a TERM in the middle leaves no folder in TMPDIR" "$(find "$tmp/sig-tmp" -mindepth 1 | wc -l | tr -d ' ')" "0"
# a plan in another language passes the same (selftest tests the copy in x-test),
# and the real plan.json stays
cp "$st/agent_plans/lean-plan/plan.json" "$tmp/lean.json"
sed 's/"language": "[^"]*"/"language": "x-test"/' "$tmp/lean.json" > "$st/agent_plans/lean-plan/plan.json"
check "selftest on lean-plan in the test language" "$(sh "$template/selftest.sh" "$st/agent_plans/lean-plan" 2>&1 | tail -1 | cut -c1-21)" "Selftest: all good (c"
check "selftest: the real plan.json stays in the test language" "$(jq -r .language "$st/agent_plans/lean-plan/plan.json")" "x-test"
cp "$tmp/lean.json" "$st/agent_plans/lean-plan/plan.json"
mkdir "$st/agent_plans/lean-plan/spec"
if sh "$template/selftest.sh" "$st/agent_plans/lean-plan" >/dev/null 2>&1; then ko "selftest: lean plan with spec/ fails"; else ok "selftest: lean plan with spec/ fails"; fi
rmdir "$st/agent_plans/lean-plan/spec"
sed 's/"lean"/"full"/' "$here/fixture/agent_plans/lean-plan/plan.json" > "$st/agent_plans/lean-plan/plan.json"
check "selftest: full plan without spec/ passes (full does not require the folders)" "$(sh "$template/selftest.sh" "$st/agent_plans/lean-plan" 2>&1 | tail -1 | cut -c1-21)" "Selftest: all good (c"
# a blocker cycle fails selftest: F1-03 already waits on F1-01, and F1-01 now waits on F1-03 too
cyc=$(ls "$st"/agent_plans/site-de-receitas/phase-1-*/F1-01-*.md)
cp "$cyc" "$tmp/cycle-orig.md"
sed 's/^Blocked by: .*/&, F1-03/' "$tmp/cycle-orig.md" > "$cyc"
if out_cyc=$(sh "$template/selftest.sh" "$st/agent_plans/site-de-receitas" 2>&1); then ko "selftest: a blocker cycle fails"; else ok "selftest: a blocker cycle fails"; fi
check "selftest: the cycle comes under the map step in the package language" "$(printf '%s\n' "$out_cyc" | grep -A1 '^  FAIL  map.sh refuses nothing (cycle, Owns:, Role:)$' | grep -c '^        \*\*Blocker cycle\*\* through:')" "1"
cp "$tmp/cycle-orig.md" "$cyc"
# a wide plan whose map.sh refuses fails the map step, named by what it checks, with each reason
# in the package language (English in the source, pt-BR in a pt-BR package), never as a raw test-language key
wd="$st/agent_plans/wide-refused"
cp -R "$st/agent_plans/lean-plan" "$wd" || exit 1
sed 's/"profile"/"shape": "wide", "profile"/' "$here/fixture/agent_plans/lean-plan/plan.json" > "$wd/plan.json"
out_wd=$(sh "$template/selftest.sh" "$wd" 2>&1)
check "selftest wide: a Role: missing fails the map step, named by what it checks" "$(printf '%s\n' "$out_wd" | grep -c '^  FAIL  map.sh refuses nothing (cycle, Owns:, Role:)$')" "1"
# shellcheck disable=SC2016 # the backtick is map.sh text, not an expansion
check "selftest wide: the reason in the package language, under the step" "$(printf '%s\n' "$out_wd" | grep -c '^        F1-02: no `Role:` (contract, leaf, assembly or verify)$')" "1"
check "selftest wide: no raw test-language key" "$(printf '%s\n' "$out_wd" | grep -c 'x-test:')" "0"
check "selftest wide: the real plan.json keeps its language" "$(jq -r .language "$wd/plan.json")" "pt-BR"
mkdir -p "$tmp/ptm"
sed "s/^language='{{PACKAGE_LANGUAGE}}'\$/language='pt-BR'/" "$template/selftest.sh" > "$tmp/ptm/selftest.sh"
out_wdp=$(sh "$tmp/ptm/selftest.sh" "$wd" 2>&1)
# shellcheck disable=SC2016 # the backtick is map.sh text, not an expansion
check "selftest wide in pt-BR: the step and the reason in pt-BR" "$(printf '%s\n' "$out_wdp" | grep -c -e '^  FALHA map.sh sem recusa (ciclo, Owns:, Role:)$' -e '^        F1-02: sem `Role:` (contract, leaf, assembly ou verify)$')" "2"
rm -rf "$wd"
# selftest.sh, copy.sh and profile.sh speak the package language, which the build
# writes in place of the placeholder. A copy with the placeholder replaced by x-test proves nothing is hard-coded.
xm="$tmp/xm"
mkdir -p "$xm"
cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$template/_template.md" "$xm/" || exit 1
for s in selftest.sh copy.sh profile.sh; do sed "s/^language='{{PACKAGE_LANGUAGE}}'\$/language='x-test'/" "$template/$s" > "$xm/$s"; done
check "x-test: the source has the language placeholder in all three" "$(grep -lx "language='x-test'" "$xm"/*.sh | wc -l | tr -d ' ')" "3"
lp=$(fresh_plan "$here/fixture/agent_plans/lean-plan") || exit 2
cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$lp/" || exit 2
out_xm=$(sh "$xm/selftest.sh" "$lp" 2>&1)
check "x-test: selftest in the test language ends on its key" "$(printf '%s\n' "$out_xm" | tail -1)" "x-test:selftest.allGood $lp"
check "x-test: selftest: every test with the table text" "$(printf '%s\n' "$out_xm" | grep -c '^  ok    x-test:selftest\.')" "$(printf '%s\n' "$out_xm" | grep -c '^  ok ')"
check "x-test: selftest: the task.sh refusal does not show raw" "$(printf '%s\n' "$out_xm" | grep -c 'x-test:task\.')" "0"
check "x-test: selftest: usage in the test language" "$(sh "$xm/selftest.sh" 2>&1)" "x-test:selftest.usage"
check "x-test: copy.sh: usage in the test language" "$(sh "$xm/copy.sh" 2>&1)" "x-test:copy.usage"
check "x-test: copy.sh: missing file in the test language" "$(sh "$xm/copy.sh" nada.md "$tmp/xm-dest/nada.md" 2>&1)" "x-test:copy.missing nada.md $xm"
check "x-test: copy.sh: existing destination in the test language" "$(sh "$xm/copy.sh" status.sh "$xm/task.sh" 2>&1)" "x-test:copy.alreadyExists $xm/task.sh"
check "x-test: copy.sh: name with a slash in the test language" "$(sh "$xm/copy.sh" a/b "$tmp/xm-dest/b" 2>&1)" "x-test:copy.notAName a/b"
check "x-test: profile.sh: usage in the test language" "$(sh "$xm/profile.sh" 2>&1)" "x-test:profile.usage"
check "x-test: profile.sh: unknown profile in the test language" "$(sh "$xm/profile.sh" medio "$template/PHASE.md" "$tmp/xm-phase.md" 2>&1)" "x-test:profile.unknown medio"
printf '{{#full}}\nx\n' > "$tmp/xm-unclosed.md"
check "x-test: profile.sh: unclosed block in the test language" "$(sh "$xm/profile.sh" full "$tmp/xm-unclosed.md" "$tmp/xm-out.md" 2>&1)" "x-test:profile.noClose $tmp/xm-unclosed.md full"
printf '{{#full}}\n{{#lean}}\n' > "$tmp/xm-inside.md"
check "x-test: profile.sh: block inside a block in the test language" "$(sh "$xm/profile.sh" full "$tmp/xm-inside.md" "$tmp/xm-out.md" 2>&1)" "x-test:profile.openInside $tmp/xm-inside.md 2 full"
check "x-test: profile.sh: unknown shape in the test language" "$(sh "$xm/profile.sh" full --shape tall "$template/PHASE.md" "$tmp/xm-phase.md" 2>&1)" "x-test:profile.unknownShape tall"
printf '{{#wide}}\n{{#full}}\n{{/wide}}\n' > "$tmp/xm-cross.md"
check "x-test: profile.sh: crossing close in the test language" "$(sh "$xm/profile.sh" full --shape wide "$tmp/xm-cross.md" "$tmp/xm-out.md" 2>&1)" "x-test:profile.closeWithoutOpen $tmp/xm-cross.md 3 {{/wide}}"

# the text output of status.sh and the messages of task.sh and map.sh (MAP.md included)
# follow the plan.json language, with the strings from core/i18n; --json and --options
# do not change. Three identical plans: language pt-BR, no language (means pt-BR) and the test language.
i18n="$(dirname "$template")/i18n"
li="$tmp/languages"
mkdir -p "$li" || exit 1
# the same folder name in all three, so the --json name is the same
for l in pt x0 xt; do
  mkdir "$li/$l" && cp -R "$here/fixture/agent_plans/test-plan" "$li/$l/" && cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$li/$l/test-plan/" || exit 1
done
printf '{"contract": 1, "name": "test-plan", "language": "pt-BR"}\n' > "$li/pt/test-plan/plan.json"
rm -f "$li/x0/test-plan/plan.json"
printf '{"contract": 1, "name": "test-plan", "language": "x-test"}\n' > "$li/xt/test-plan/plan.json"
# fixed fragments of an area's pt-BR strings (what is left between the {n}, 6 characters or more: "repos" and "Task" are also in the fixture titles)
fragments() { jq -r --arg a "$1." 'to_entries[] | select(.key | startswith($a)) | .value | gsub("\\{[0-9]+\\}"; "\n") | split("\n")[] | gsub("^ +| +$"; "") | select(length >= 6)' "$i18n/pt-BR.json"; }
# the lines of <text> with some pt-BR fragment of the area, leaving out the test-language keys
# (x-test:map.taskColumn contains "Task")
with_ptbr() { printf '%s\n' "$2" | sed 's/x-test:[A-Za-z.]*//g' | grep -F "$(fragments "$1")"; }
txt_pt=$(sh "$li/pt/test-plan/status.sh" --all)
txt_xt=$(sh "$li/xt/test-plan/status.sh" --all)
check "languages: status.sh in pt-BR has the pt-BR headings" "$(printf '%s\n' "$txt_pt" | grep -c -e '^PROGRESSO: ' -e '^EM ANDAMENTO (' -e '^LIVRES PARA UMA SESSÃO (' -e '^CONCLUÍDAS (')" "4"
check "languages: status.sh without language equal to pt-BR" "$(sh "$li/x0/test-plan/status.sh" --all | sed 's/há [0-9].*(desde/(desde/')" "$(printf '%s\n' "$txt_pt" | sed 's/há [0-9].*(desde/(desde/')"
check "languages: status.sh in the test language without pt-BR text" "$(with_ptbr status "$txt_xt")" ""
check "languages: status.sh in the test language with its strings" "$(printf '%s\n' "$txt_xt" | grep -c -e '^x-test:status.progress ' -e '^x-test:status.inProgress ' -e '^x-test:status.available ' -e '^x-test:status.legend$')" "4"
check "languages: without a plan, the test language too" "$(mkdir -p "$li/empty" && cp "$template/status.sh" "$li/xt/test-plan/plan.json" "$li/empty/" && sh "$li/empty/status.sh")" "x-test:status.noTasks empty"
check "languages: --json of the test language equal to pt-BR, except language" "$(sh "$li/xt/test-plan/status.sh" --json | jq -c 'del(.language)')" "$(sh "$li/pt/test-plan/status.sh" --json | jq -c 'del(.language)')"
check "languages: --json of the test language names the language" "$(sh "$li/xt/test-plan/status.sh" --json | jq -r .language)" "x-test"
check "languages: --options does not change with the language" "$(sh "$li/xt/test-plan/status.sh" --options)" "$(sh "$li/pt/test-plan/status.sh" --options)"
# task.sh: the success and refusal messages
out_xt=$(sh "$li/xt/test-plan/task.sh" claim F1-01 2>&1; sh "$li/xt/test-plan/task.sh" claim F1-01 2>&1; sh "$li/xt/test-plan/task.sh" release F1-01 2>&1; sh "$li/xt/test-plan/task.sh" release F1-01 2>&1; sh "$li/xt/test-plan/task.sh" close F1-01 2>&1; sh "$li/xt/test-plan/task.sh" claim F9-99 2>&1; sh "$li/xt/test-plan/task.sh" zap F1-01 2>&1; sh "$li/xt/test-plan/task.sh" 2>&1)
check "languages: task.sh in the test language without pt-BR text" "$(with_ptbr task "$out_xt")" ""
check "languages: task.sh in the test language with its strings" "$(printf '%s\n' "$out_xt" | grep -c '^x-test:task\.')" "8"
out_pt=$(sh "$li/pt/test-plan/task.sh" claim F1-01 2>&1; sh "$li/pt/test-plan/task.sh" release F1-01 2>&1)
check "languages: task.sh in pt-BR as before" "$(printf '%s\n' "$out_pt" | sed 's/[0-9T:-]*Z$/<hora>/')" "$(printf 'F1-01 em andamento desde <hora>\nF1-01 voltou a ready')"
# map.sh: MAP.md and the line it prints
out_xt=$(sh "$li/xt/test-plan/map.sh")
check "languages: map.sh in the test language without pt-BR text" "$(with_ptbr map "$out_xt$(cat "$li/xt/test-plan/MAP.md")")" ""
# title, critical path and the table header of each of the two fixture phases
check "languages: MAP.md in the test language with its strings" "$(grep -c -e '^# x-test:map.title$' -e '^x-test:map.criticalPath ' -e '^| ID | x-test:map.taskColumn | x-test:map.typeColumn | x-test:map.trackColumn |$' "$li/xt/test-plan/MAP.md")" "4"
check "languages: MAP.md keeps the task lines" "$(grep -c '^| \[' "$li/xt/test-plan/MAP.md")" "$(sh "$li/pt/test-plan/map.sh" >/dev/null && grep -c '^| \[' "$li/pt/test-plan/MAP.md")"
check "languages: map.sh in pt-BR as before" "$(sh "$li/pt/test-plan/map.sh" | sed 's/[0-9]*//g')" "MAP.md reescrito ( tasks)"
# the same for the en language, which the scripts also embed. The pt-BR fragments the English
# text also contains (file names, "claim|close|…", "phase-*/") do not count as pt-BR text.
with_ptbr_en() {
  while IFS= read -r t; do
    jq -e --arg a "$1." --arg t "$t" '[to_entries[] | select(.key | startswith($a)) | .value | contains($t)] | any' "$i18n/en.json" >/dev/null && continue
    printf '%s\n' "$2" | grep -F -e "$t"
  done <<EOF
$(fragments "$1")
EOF
}
mkdir -p "$li/en" && cp -R "$here/fixture/agent_plans/test-plan" "$li/en/" && cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$li/en/test-plan/" || exit 1
printf '{"contract": 1, "name": "test-plan", "language": "en"}\n' > "$li/en/test-plan/plan.json"
txt_en=$(sh "$li/en/test-plan/status.sh" --all)
check "en: status.sh without pt-BR text" "$(with_ptbr_en status "$txt_en")" ""
check "en: status.sh without accents, « or »" "$(printf '%s\n' "$txt_en" | grep -v -E '^ {2}F[0-9]|^ {12}' | grep -c -E 'á|à|â|ã|é|ê|í|ó|ô|õ|ú|ç|Á|É|Í|Ó|Ú|Ç|«|»')" "0"
check "en: status.sh with the English headings" "$(printf '%s\n' "$txt_en" | grep -c -e '^PROGRESS: ' -e '^IN PROGRESS (' -e '^AVAILABLE FOR A SESSION (' -e '^DONE (')" "4"
# the parallel sessions are kept apart by Owns: too, and the heading says so in both languages
# shellcheck disable=SC2016 # the backtick is status.sh text, not an expansion
check "en: the parallel sessions heading cites Owns:" "$(printf '%s\n' "$txt_en" | grep -c '^SUGGESTED PARALLEL SESSIONS .*repos.*`Owns:`')" "1"
# shellcheck disable=SC2016 # the backtick is status.sh text, not an expansion
check "languages: the parallel sessions heading cites Owns: in pt-BR" "$(printf '%s\n' "$txt_pt" | grep -c '^SESSÕES PARALELAS SUGERIDAS .*repos.*`Owns:`')" "1"
check "en: without a plan, status.sh in en" "$(mkdir -p "$li/empty-en" && cp "$template/status.sh" "$li/en/test-plan/plan.json" "$li/empty-en/" && sh "$li/empty-en/status.sh")" "$(jq -r '.["status.noTasks"]' "$i18n/en.json" | sed 's/{0}/empty-en/')"
check "en: --json equal to pt-BR, except language" "$(sh "$li/en/test-plan/status.sh" --json | jq -c 'del(.language)')" "$(sh "$li/pt/test-plan/status.sh" --json | jq -c 'del(.language)')"
check "en: --json names the language" "$(sh "$li/en/test-plan/status.sh" --json | jq -r .language)" "en"
check "en: --options does not change with the language" "$(sh "$li/en/test-plan/status.sh" --options)" "$(sh "$li/pt/test-plan/status.sh" --options)"
out_en=$(sh "$li/en/test-plan/task.sh" claim F1-01 2>&1; sh "$li/en/test-plan/task.sh" claim F1-01 2>&1; sh "$li/en/test-plan/task.sh" release F1-01 2>&1; sh "$li/en/test-plan/task.sh" release F1-01 2>&1; sh "$li/en/test-plan/task.sh" close F1-01 2>&1; sh "$li/en/test-plan/task.sh" claim F9-99 2>&1; sh "$li/en/test-plan/task.sh" zap F1-01 2>&1; sh "$li/en/test-plan/task.sh" 2>&1; sh "$li/en/test-plan/task.sh" cancel F1-01 --reason x 2>&1; sh "$li/en/test-plan/task.sh" giveup F9-99 2>&1)
check "en: task.sh without pt-BR text" "$(with_ptbr_en task "$out_en")" ""
check "en: task.sh without accents, « or »" "$(printf '%s\n' "$out_en" | grep -c -E 'á|à|â|ã|é|ê|í|ó|ô|õ|ú|ç|Á|É|Í|Ó|Ú|Ç|«|»')" "0"
out_en=$(sh "$li/en/test-plan/task.sh" claim F1-01 2>&1; sh "$li/en/test-plan/task.sh" release F1-01 2>&1)
check "en: task.sh with the English strings" "$(printf '%s\n' "$out_en" | sed 's/[0-9T:-]*Z$/<hora>/')" "$(printf 'F1-01 in progress since <hora>\nF1-01 is back to ready')"
out_en=$(sh "$li/en/test-plan/map.sh")
check "en: map.sh without pt-BR text" "$(with_ptbr_en map "$out_en$(cat "$li/en/test-plan/MAP.md")")" ""
check "en: MAP.md without accents, « or »" "$(grep -v '^| \[' "$li/en/test-plan/MAP.md" | grep -c -E 'á|à|â|ã|é|ê|í|ó|ô|õ|ú|ç|Á|É|Í|Ó|Ú|Ç|«|»')" "0"
check "en: MAP.md with the English heading" "$(grep -c -e "^# $(jq -r '.["map.title"]' "$i18n/en.json")\$" -e '^| ID | Task | Type | Track |$' "$li/en/test-plan/MAP.md")" "3"
# the strings block of the three scripts is up to date with core/i18n
if sh "$(dirname "$(dirname "$template")")/tools/script-strings.sh" --check >/dev/null 2>&1; then ok "languages: script strings up to date with core/i18n"; else ko "languages: script strings up to date with core/i18n (sh tools/script-strings.sh)"; fi

# cancel, giveup and reopen (core/contract/contract.md, "Cancel, give up and reopen"). The 14
# edit cases and the reasons table belong to the contract suite; here that suite runs against the
# template task.sh, and this file tests what it does not cover: usage, the text preview, status.sh
# and map.sh with the new state.
repo_root=$(dirname "$(dirname "$template")")
if sh "$repo_root/core/contract/conformance/edit.sh" "$template/task.sh" > "$tmp/edit.txt" 2>&1; then ok "giveup: contract edit cases and reasons ($(tail -1 "$tmp/edit.txt"))"; else ko "giveup: contract edit cases and reasons"; sed 's/^/        /' "$tmp/edit.txt"; fi
ab="$tmp/giveup/agent_plans/ab"
mkdir -p "$ab/phase-1-base" "$ab/phase-2-win" || exit 1
cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$ab/" || exit 1
printf '{"contract": 1, "name": "ab", "language": "pt-BR"}\n' > "$ab/plan.json"
printf 'Status: done\nType: code\n\n# F1-01 - Base\n' > "$ab/phase-1-base/F1-01-base.md"
printf 'Status: ready\nType: human\nBlocked by: F1-01\n\n# F1-02 - Provar no Windows\n\n## Log\n' > "$ab/phase-1-base/F1-02-windows.md"
printf 'Status: draft\nType: code\nBlocked by: F1-02\n\n# F2-01 - Instalador\n' > "$ab/phase-2-win/F2-01-instalador.md"
printf 'Status: ready\nType: code\nBlocked by: F2-01\n\n# F2-02 - Assinar\n' > "$ab/phase-2-win/F2-02-assinar.md"
usage_ab() { sh "$ab/task.sh" "$@" 2>&1 | cut -c1-4; }
check "giveup: unknown option, giveup --json --yes, cancel --yes and claim --reason give the usage" \
  "$(usage_ab cancel F1-02 --zap; usage_ab giveup F1-02 --json --yes; usage_ab cancel F1-02 --yes --reason ok; usage_ab claim F1-02 --reason ok)" "$(printf 'Uso:\nUso:\nUso:\nUso:')"
before_ab=$(cat "$ab"/phase-*/*.md)
preview=$(sh "$ab/task.sh" giveup F1-02 --reason "ignorado sem yes")
check "giveup: the text preview changes nothing and lists the graph, indented by parent" "$(cat "$ab"/phase-*/*.md)$(printf '%s\n' "$preview" | sed -n '2,4p' | sed 's/  \[.*//')" "$before_ab$(printf '  F1-02  Provar no Windows\n    F2-01  Instalador\n      F2-02  Assinar')"
check "giveup: the preview names the phase that becomes abandoned" "$(printf '%s\n' "$preview" | grep -c '^Fases que ficam abandonadas: phase-2-win$')" "1"
# the preview hint quotes the path from the project root, like MAP.md
check "giveup: the preview hint quotes sh agent_plans/<name>/task.sh inside agent_plans/" "$(printf '%s\n' "$preview" | grep -c 'sh agent_plans/ab/task\.sh giveup F1-02 ')" "1"
mkdir -p "$tmp/outside-ab" && cp -R "$ab" "$tmp/outside-ab/" || exit 1
check "giveup: the preview hint quotes sh <name>/task.sh outside agent_plans/" "$(sh "$tmp/outside-ab/ab/task.sh" giveup F1-02 | grep -c -e 'sh ab/task\.sh giveup F1-02 ' -e 'agent_plans/')" "1"
sh "$ab/task.sh" giveup F1-02 --reason "Sem máquina Windows" --yes >/dev/null
jab=$(sh "$ab/status.sh" --json)
check "giveup: abandoned ones out of the total, the abandoned phase and the give-up keys" \
  "$(printf '%s\n' "$jab" | jq -c '[.progress.total, .progress.done, ([.phases[] | select(.abandoned) | .dir]), ([.tasks[] | select(.group == "abandoned") | .id]), .tasks[1].given_up_by, .tasks[2].given_up_with, (.tasks[0] | has("given_up_by"))]')" \
  '[1,1,["phase-2-win"],["F1-02","F2-01","F2-02"],"owner","F1-02",false]'
check "giveup: the text marks the abandoned phase and --all lists the abandoned tasks" \
  "$(sh "$ab/status.sh" --all | grep -c -e '^  phase-2-win .* (abandonada)$' -e '^ABANDONADAS (3)')" "2"
sh "$ab/map.sh" >/dev/null
check "giveup: the MAP.md critical path does not go through abandoned tasks" "$(sed -n 's/^\*\*Caminho crítico\*\* (a cadeia mais longa de bloqueios): //p' "$ab/MAP.md")" "F1-01"
sh "$ab/task.sh" reopen F1-02 >/dev/null
check "giveup: reopen restores the previous states" "$(awk 'FNR == 1' "$ab"/phase-*/*.md | tr '\n' ' ')" "Status: done Status: ready Status: draft Status: ready "
# the reason reaches awk through the environment: quotes, backslash, &, % and {1} reach the ## Log as written
# shellcheck disable=SC2016 # the $HOME is part of the reason, not an expansion
odd='Sem "aspas" \n c:\dir & 50%s {1} $HOME'
sh "$ab/task.sh" cancel F2-02 --reason "$odd" >/dev/null
check "cancel: reason with quotes, backslashes, & and % written as given" "$(sed -n 's/^- Cancelada\. Motivo: //p' "$ab/phase-2-win/F2-02-assinar.md")" "$odd"
check "giveup: no temporary file nor lock left" "$(find "$ab" -name '*.tmp.*' -o -name '.list*' -o -name '.lock-*' | wc -l | tr -d ' ')" "0"

# A multi-file edit is all-or-nothing (contract, "Write order", step 4). TASK_TEST_FAIL_RENAME=2 makes the
# second rename fail; TASK_TEST_FAIL_RESTORE=1 makes the restores fail too.
rb="$tmp/rollback/agent_plans/rb"
mkdir -p "$rb/phase-1-base" || exit 1
cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$rb/" || exit 1
printf '{"contract": 1, "name": "rb", "language": "pt-BR"}\n' > "$rb/plan.json"
printf 'Status: ready\nType: code\n\n# F1-01 - Um\n\n## Log\n' > "$rb/phase-1-base/F1-01-um.md"
printf 'Status: ready\nType: code\nBlocked by: F1-01\n\n# F1-02 - Dois\n\n## Log\n' > "$rb/phase-1-base/F1-02-dois.md"
printf 'Status: ready\nType: code\nBlocked by: F1-02\n\n# F1-03 - Tres\n\n## Log\n' > "$rb/phase-1-base/F1-03-tres.md"
before_rb=$(cat "$rb"/phase-*/*.md)
out_rb=$(TASK_TEST_FAIL_RENAME=2 sh "$rb/task.sh" giveup F1-01 --reason "forcando a falha" --yes 2>&1); rc_rb=$?
check "rollback: a rename that fails exits 1 with task.rewriteFailed naming the file" "$rc_rb $out_rb" "1 Falhou a reescrita de phase-1-base/F1-02-dois.md; o arquivo ficou como estava."
check "rollback: every file is back to the text it had" "$(cat "$rb"/phase-*/*.md)" "$before_rb"
check "rollback: no temporary, backup, list nor lock left" "$(find "$rb" -name '*.tmp.*' -o -name '.list*' -o -name '.lock-*' | wc -l | tr -d ' ')" "0"
out_rb=$(TASK_TEST_FAIL_RENAME=3 TASK_TEST_FAIL_RESTORE=1 sh "$rb/task.sh" giveup F1-01 --reason "forcando a falha" --yes 2>&1); rc_rb=$?
check "rollback: a restore that fails too exits 1 naming the state of each file" "$rc_rb
$out_rb" "1
Falhou a reescrita de phase-1-base/F1-03-tres.md, e desfazer os arquivos já gravados também falhou. Estado de cada arquivo:
  phase-1-base/F1-01-um.md: trocado (o texto novo ficou)
  phase-1-base/F1-02-dois.md: trocado (o texto novo ficou)
  phase-1-base/F1-03-tres.md: intacto"
check "rollback: after a failed restore no temporary, backup, list nor lock is left" "$(find "$rb" -name '*.tmp.*' -o -name '.list*' -o -name '.lock-*' | wc -l | tr -d ' ')" "0"

# An unknown option is refused, a task name with spaces is a task, and a duplicated id is named and refused.
rr="$tmp/robust/agent_plans/rr"
mkdir -p "$rr/phase-1-a" "$rr/phase-2-b" && cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$rr/" || exit 1
printf '{"contract": 1, "name": "rr", "language": "x-test"}\n' > "$rr/plan.json"
printf 'Status: ready\nType: code\nTrack: t\n\n# F1-01 - Spaced\n' > "$rr/phase-1-a/F1-01 first draft.md"
printf 'Status: ready\nType: code\nTrack: t\nBlocked by: F1-01\n\n# F1-02 - Next\n' > "$rr/phase-1-a/F1-02-next.md"
out_rr=$(sh "$rr/status.sh" --bogus 2>"$tmp/rr-err"); rc_rr=$?
check "status.sh --bogus: exit 1, the option on stderr, nothing on stdout" "$rc_rr|$(cat "$tmp/rr-err")|$out_rr" "1|x-test:status.unknownOption --bogus|"
out_rr=$(sh "$rr/map.sh" --bogus 2>"$tmp/rr-err"); rc_rr=$?
check "map.sh --bogus: exit 1, the option on stderr, no MAP.md" "$rc_rr|$(cat "$tmp/rr-err")|$(test -e "$rr/MAP.md" && echo MAP.md)" "1|x-test:map.unknownOption --bogus|"
# --help (or -h) prints the usage on stdout and exits 0, before any other argument is judged.
out_rr=$(sh "$rr/status.sh" --help 2>"$tmp/rr-err"); rc_rr=$?
check "status.sh --help: the usage on stdout, exit 0, nothing on stderr" "$rc_rr|$(cat "$tmp/rr-err")|$out_rr" "0||x-test:status.usage agent_plans/rr
x-test:status.helpFilter
x-test:status.helpAll
x-test:status.helpOptions
x-test:status.helpJson"
check "status.sh -h, and --help after an unknown option: the same usage, exit 0" "$(sh "$rr/status.sh" -h 2>&1; echo "rc=$?")|$(sh "$rr/status.sh" --bogus --help 2>&1; echo "rc=$?")" "$out_rr
rc=0|$out_rr
rc=0"
out_rr=$(sh "$rr/map.sh" --help 2>"$tmp/rr-err"); rc_rr=$?
check "map.sh --help: the usage on stdout, exit 0, no MAP.md" "$rc_rr|$(cat "$tmp/rr-err")|$out_rr|$(test -e "$rr/MAP.md" && echo MAP.md)" "0||x-test:map.usage agent_plans/rr|"
check "map.sh -h: the same usage" "$(sh "$rr/map.sh" -h 2>&1)" "$out_rr"
out_rr=$(sh "$rr/task.sh" --help 2>"$tmp/rr-err"); rc_rr=$?
check "task.sh --help: the usage and one line per verb on stdout, exit 0" "$rc_rr|$(cat "$tmp/rr-err")|$out_rr" "0||x-test:task.usage agent_plans/rr
x-test:task.helpClaim
x-test:task.helpClose
x-test:task.helpRelease
x-test:task.helpCancel
x-test:task.helpGiveup
x-test:task.helpReopen
x-test:task.helpSession
x-test:task.helpTokens
x-test:task.helpTimeline
x-test:task.helpTrash
x-test:task.helpArchive"
check "task.sh -h: the same usage" "$(sh "$rr/task.sh" -h 2>&1)" "$out_rr"
check "task.sh with no arguments: still the usage on stderr, exit 1" "$(sh "$rr/task.sh" 2>&1 >/dev/null; echo "rc=$?")" "x-test:task.usage agent_plans/rr
rc=1"
check "name with spaces: status.sh reads it" "$(sh "$rr/status.sh" --json | jq -r '[.tasks[] | "\(.id) \(.group)"] | join(",")')" "F1-01 available,F1-02 blocked"
sh "$rr/map.sh" >/dev/null
check "name with spaces: MAP.md links it with %20" "$(grep -c '^| \[F1-01\](phase-1-a/F1-01%20first%20draft.md) | Spaced |' "$rr/MAP.md")" "1"
check "name with spaces: claim finds it by its id" "$(sh "$rr/task.sh" claim F1-01 >/dev/null 2>&1; echo $?) $(sed -n 1p "$rr/phase-1-a/F1-01 first draft.md")" "0 Status: in-progress"
sh "$rr/task.sh" release F1-01 >/dev/null 2>&1
printf 'Status: done\nType: code\nTrack: t\n\n# F1-01 - Again\n' > "$rr/phase-2-b/F1-01-again.md"
txt_rr=$(sh "$rr/status.sh")
check "duplicated id: a section of its own with the id and each file" "$(printf '%s\n' "$txt_rr" | sed -n '/^x-test:status.duplicateId 2$/,/^$/p' | sed -n '2,3p')" "  F1-01     phase-1-a/F1-01 first draft.md
  F1-01     phase-2-b/F1-01-again.md"
check "duplicated id: not in the invalid-status section" "$(printf '%s\n' "$txt_rr" | grep -c 'x-test:status.invalidStatus')" "0"
check "duplicated id: the copy that says done does not unblock F1-02" "$(sh "$rr/status.sh" --json | jq -r '.tasks[] | select(.id == "F1-02") | "\(.group) \(.waiting_on | join(","))"')" "blocked F1-01"
out_rr=$(sh "$rr/task.sh" claim F1-01 2>&1); rc_rr=$?
check "duplicated id: claim refuses naming both files, and nothing changes" "$rc_rr|$out_rr|$(sed -n 1p "$rr/phase-1-a/F1-01 first draft.md")" "1|x-test:task.ambiguousId F1-01 phase-1-a/F1-01 first draft.md, phase-2-b/F1-01-again.md|Status: ready"
out_rr=$(sh "$xm/selftest.sh" "$rr" 2>&1)
check "duplicated id: selftest.sh fails the check without an invalid state" "$(printf '%s\n' "$out_rr" | grep -c 'selftest.statusValid') $(printf '%s\n' "$out_rr" | grep -c '^  ok .*selftest.statusValid')" "1 0"

# trash: the plan verb that moves the whole plan folder to agent_plans/_trash/<plan>-<UTC stamp>, only
# with --yes, under the lock of every task; a task in progress does not hold it back, a live lock does.
tr_root="$tmp/trash"
tp="$tr_root/agent_plans/tp"
trashed="$tr_root/agent_plans/_trash"
tr_new() {
  rm -rf "$tp"
  mkdir -p "$tp/phase-1-a" && cp "$template/status.sh" "$template/task.sh" "$template/map.sh" "$tp/" || exit 2
  printf '{"contract": 1, "name": "tp", "language": "x-test"}\n' > "$tp/plan.json"
  printf 'Status: ready\nType: code\n\n# F1-01 - One\n' > "$tp/phase-1-a/F1-01-one.md"
  printf 'Status: in-progress\nStarted: 2026-11-17T09:00Z\nType: code\n\n# F1-02 - Two\n' > "$tp/phase-1-a/F1-02-two.md"
}
tr_new
usage_tp() { sh "$tp/task.sh" "$@" 2>&1; echo "rc=$?"; }
check "trash: without --yes, with --json, --reason or an id, the usage and exit 1" \
  "$(usage_tp trash; usage_tp trash --yes --json; usage_tp trash --yes --reason ok; usage_tp trash F1-01 --yes)" \
  "$(printf 'x-test:task.usage agent_plans/tp\nrc=1\nx-test:task.usage agent_plans/tp\nrc=1\nx-test:task.usage agent_plans/tp\nrc=1\nx-test:task.usage agent_plans/tp\nrc=1')"
check "trash: a refused usage moves nothing" "$(test -d "$tp" && echo kept)|$(test -e "$trashed" && echo trash)" "kept|"
out_tr=$(TASK_TEST_NOW=2026-11-17T09:31Z sh "$tp/task.sh" trash --yes 2>"$tmp/tr-err"); rc_tr=$?
check "trash --yes: exit 0, the destination from the project root on stdout, nothing on stderr" "$rc_tr|$out_tr|$(cat "$tmp/tr-err")" "0|agent_plans/_trash/tp-20261117T093100Z|"
check "trash: the plan left agent_plans/ and is whole in _trash/, a task in progress included" \
  "$(test -e "$tp" && echo left)|$(find "$trashed/tp-20261117T093100Z/phase-1-a" -type f | sed 's|.*/||' | sort | tr '\n' ' ')$(sed -n 1p "$trashed/tp-20261117T093100Z/phase-1-a/F1-02-two.md")" \
  "|F1-01-one.md F1-02-two.md Status: in-progress"
check "trash: no lock nor temporary left in the moved plan" "$(find "$trashed" -name '.lock-*' -o -name '*.tmp.*' | wc -l | tr -d ' ')" "0"
check "trash: _trash/ created with a .gitignore that ignores everything in it" "$(cat "$trashed/.gitignore" 2>/dev/null)" "*"
if git -C "$tr_root" init -q 2>/dev/null; then
  check "trash: in a repository that versions agent_plans/, git sees nothing in _trash/" "$(git -C "$tr_root" status --porcelain --untracked-files=all)" ""
else ko "trash: git init for the .gitignore case"; fi
check "trash: the moved plan's own scripts still read it from _trash/" "$(sh "$trashed/tp-20261117T093100Z/status.sh" --json | jq -r '.tasks | length')" "2"
tr_new
printf 'kept\n' > "$trashed/.gitignore"
check "trash: the same stamp gets -2, and an existing .gitignore is not rewritten" \
  "$(TASK_TEST_NOW=2026-11-17T09:31Z sh "$tp/task.sh" trash --yes 2>&1)|$(cat "$trashed/.gitignore")" "agent_plans/_trash/tp-20261117T093100Z-2|kept"
tr_new
check "trash: then -3, never overwriting" "$(TASK_TEST_NOW=2026-11-17T09:31Z sh "$tp/task.sh" trash --yes 2>&1)|$(find "$trashed" -mindepth 1 -maxdepth 1 -name 'tp-*' | sed 's|.*/||' | sort | tr '\n' ' ')" \
  "agent_plans/_trash/tp-20261117T093100Z-3|tp-20261117T093100Z tp-20261117T093100Z-2 tp-20261117T093100Z-3 "
tr_new
check "trash: without TASK_TEST_NOW the stamp is the current UTC time to the second" \
  "$(sh "$tp/task.sh" trash --yes 2>&1 | sed 's/[0-9]\{8\}T[0-9]\{6\}Z$/<stamp>/')" "agent_plans/_trash/tp-<stamp>"
tr_new
mkdir "$tp/.lock-F1-02"
# A fresh time: $now_s is from the start of the suite, and a lock older than TASK_LOCK_STALE_MIN is an orphan.
now_tr=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '%s %s %s\n' "$host" "$$" "$now_tr" > "$tp/.lock-F1-02/owner"
out_tr=$(TASK_LOCK_WAIT=1 sh "$tp/task.sh" trash --yes 2>&1); rc_tr=$?
check "trash: a live lock refuses naming the task, exit 1, and nothing moves" \
  "$rc_tr|$out_tr|$(test -d "$tp/phase-1-a" && echo kept)|$(cat "$tp/.lock-F1-02/owner")|$(find "$tp" -name '.lock-F1-01' | wc -l | tr -d ' ')" \
  "1|x-test:task.lockBusy F1-02 agent_plans/tp .lock-F1-02 agent_plans/tp .lock-F1-02|kept|$host $$ $now_tr|0"
printf '%s %s %s\n' "$host" "$dead" "$now_s" > "$tp/.lock-F1-02/owner"
out_tr=$(TASK_TEST_NOW=2026-11-17T10:00Z TASK_LOCK_WAIT=2 sh "$tp/task.sh" trash --yes 2>&1); rc_tr=$?
check "trash: an orphan lock is stolen and the plan moves, with no lock left" \
  "$rc_tr|$out_tr|$(find "$trashed/tp-20261117T100000Z" -name '.lock-*' | wc -l | tr -d ' ')" "0|agent_plans/_trash/tp-20261117T100000Z|0"
tr_new
out_tr=$(TASK_TEST_FAIL_RENAME=1 TASK_TEST_NOW=2026-11-17T11:00Z sh "$tp/task.sh" trash --yes 2>&1); rc_tr=$?
check "trash: a move that fails exits 1 with task.trashFailed, the plan stays and no lock is left" \
  "$rc_tr|$out_tr|$(test -d "$tp/phase-1-a" && echo kept)|$(find "$tp" -name '.lock-*' | wc -l | tr -d ' ')" \
  "1|x-test:task.trashFailed agent_plans/tp agent_plans/_trash/tp-20261117T110000Z|kept|0"
mkdir -p "$tmp/outside-tp" && cp -R "$tp" "$tmp/outside-tp/" || exit 2
out_tr=$(sh "$tmp/outside-tp/tp/task.sh" trash --yes 2>&1); rc_tr=$?
check "trash: a plan outside agent_plans/ is refused with task.trashOutside, nothing moves" \
  "$rc_tr|$out_tr|$(test -d "$tmp/outside-tp/tp" && echo kept)|$(test -e "$tmp/outside-tp/_trash" && echo trash)" "1|x-test:task.trashOutside tp|kept|"
out_tr=$(sh "$trashed/tp-20261117T093100Z/task.sh" trash --yes 2>&1); rc_tr=$?
check "trash: a plan already in _trash/ is refused the same way" "$rc_tr|$out_tr" "1|x-test:task.trashOutside tp-20261117T093100Z"

# The checked close: task.sh close runs again each Done when item that is only a command between
# backticks, in --cwd (or the caller's folder), under a time limit, and refuses to close when one fails.
# The tests shorten the limit through TASK_TEST_LIMIT, which is for tests only: there is no public flag.
# shellcheck disable=SC2016,SC2009 # the items in single quotes are text for the task file; ps -A -o args= is the POSIX way to list processes
{
cc_root="$tmp/checked-close"
cc_plan="$cc_root/agent_plans/cc"
cc_work="$cc_root/work"
mkdir -p "$cc_plan/phase-1-a" "$cc_work/sub" "$cc_root/elsewhere" || exit 2
printf '{"contract": 1, "name": "cc", "source": null, "created": "2026-11-15T09:00Z", "language": "x-test"}\n' > "$cc_plan/plan.json"
cp "$template/task.sh" "$cc_plan/" || exit 2
cc_file="$cc_plan/phase-1-a/F1-01-only.md"
# cc_write <Done when line>…: an in-progress task whose Done when section has the given lines
cc_write() {
  { printf 'Status: in-progress\nType: code\nStarted: 2026-11-15T09:00Z\n\n# F1-01 - Only\n\n## Done when\n\n'
    for cc_line do printf '%s\n' "$cc_line"; done
    printf '\n## Log\n'; } > "$cc_file"
  cp "$cc_file" "$cc_root/before.md"
}
# cc_close [args…]: closes F1-01 from the work folder; stderr in $cc_root/err, exit code in $cc_rc
cc_close() {
  (cd "$cc_work" && sh "$cc_plan/task.sh" close F1-01 "$@" > "$cc_root/out" 2> "$cc_root/err")
  cc_rc=$?
}
cc_unchanged() { if cmp -s "$cc_file" "$cc_root/before.md"; then echo unchanged; else echo changed; fi; }

# 1. a command that passes closes the task, and it ran in the caller's folder, not in the plan's
rm -f "$cc_work/ran" "$cc_plan/ran"
cc_write '- [x] `touch ran`' '- [x] `test -f ran`'
cc_close
check "checked close: commands that pass close the task, run in the caller's folder" \
  "$cc_rc|$(sed -n 1p "$cc_file")|$(test -f "$cc_work/ran" && echo caller)|$(test -f "$cc_plan/ran" && echo plan)" "0|Status: done|caller|"

# 2. a command that fails refuses: the id, the code, the command and the last 20 lines; the file does not change
cc_write '- [x] `true`' '- [x] `i=1; while [ $i -le 25 ]; do echo "n $i"; i=$((i + 1)); done; echo oops >&2; exit 3`' '- [x] `touch never`'
cc_close
check "checked close: a failing command refuses with code 3, the command and the last 20 lines of output" \
  "$cc_rc|$(sed -n 1p "$cc_root/err")|$(sed -n 2p "$cc_root/err")|$(sed -n '$p' "$cc_root/err")|$(wc -l < "$cc_root/err" | tr -d ' ')" \
  '1|x-test:task.doneWhenFailed F1-01 3 i=1; while [ $i -le 25 ]; do echo "n $i"; i=$((i + 1)); done; echo oops >&2; exit 3|n 7|oops|21'
check "checked close: a refusal leaves the task as it was and runs no later command" \
  "$(cc_unchanged)|$(test -f "$cc_work/never" && echo ran)" "unchanged|"

# 3. a command past the limit: 124, and the whole process tree is stopped
cc_write '- [x] `sleep 31 & sleep 32`'
cc_start=$(date +%s)
TASK_TEST_LIMIT=1; export TASK_TEST_LIMIT
cc_close
unset TASK_TEST_LIMIT
cc_secs=$(($(date +%s) - cc_start))
check "checked close: a command past the limit refuses with 124" \
  "$cc_rc|$(sed -n 1p "$cc_root/err")|$(cc_unchanged)|$([ "$cc_secs" -le 8 ] && echo in-time)" \
  "1|x-test:task.doneWhenFailed F1-01 124 sleep 31 & sleep 32|unchanged|in-time"
sleep 1
check "checked close: the processes of a command past the limit are gone" "$(ps -A -o args= | grep -c '[s]leep 3[12]')" "0"

# 4. an item with text beyond the command does not run
cc_write '- [x] proved by hand; `false` would fail' '- [x] `false` or `false`' '- [x] ```false```' '  - [x] `false`' '- [X] `false`'
cc_close
check "checked close: items that are not only one code span do not run" "$cc_rc|$(sed -n 1p "$cc_file")" "0|Status: done"

# 5. --cwd: an absolute and a relative folder (taken from the caller's), and one that does not exist
: > "$cc_root/elsewhere/marker"
: > "$cc_work/sub/relative"
cc_write '- [x] `test -f marker`'
cc_close --cwd "$cc_root/elsewhere"
check "checked close: --cwd with an absolute folder" "$cc_rc|$(sed -n 1p "$cc_file")" "0|Status: done"
cc_write '- [x] `test -f relative`'
cc_close --cwd sub
check "checked close: --cwd with a folder relative to the caller's" "$cc_rc|$(sed -n 1p "$cc_file")" "0|Status: done"
cc_write '- [x] `true`'
cc_close --cwd "$cc_root/no-such-folder"
check "checked close: --cwd that is not a folder refuses with task.cwdNotFound" \
  "$cc_rc|$(cat "$cc_root/err")|$(cc_unchanged)" "1|x-test:task.cwdNotFound $cc_root/no-such-folder|unchanged"
cc_write '- [x] `true`'
cc_close --cwd
check "checked close: --cwd without a value is a usage error" "$cc_rc|$(sed -n 1p "$cc_root/err" | cut -c1-26)|$(cc_unchanged)" "1|x-test:task.usage agent_pl|unchanged"
check "checked close: --cwd belongs to close only" "$(cd "$cc_work" && sh "$cc_plan/task.sh" release F1-01 --cwd . 2>&1 | cut -c1-26)" "x-test:task.usage agent_pl"

# 6. the open box is refused before any command runs, and without the lock held past the commands
cc_write '- [ ] `touch never-box`' '- [x] `touch never-box`'
cc_close
check "checked close: an open box refuses before any command runs" \
  "$cc_rc|$(sed -n 1p "$cc_root/err")|$(test -f "$cc_work/never-box" && echo ran)" "1|x-test:task.doneWhenUnchecked F1-01|"

# 7. the limit function under the shell of the system (dash on Ubuntu)
if sh "$here/check-timeout.sh" /bin/sh > "$tmp/check-timeout.out" 2>&1; then ok "checked close: the time limit under /bin/sh"
else ko "checked close: the time limit under /bin/sh"; sed 's/^/        /' "$tmp/check-timeout.out"; fi
}

# The verbs of the plan history (archive, tokens, session, timeline) have a suite of their own.
if sh "$here/history.sh" > "$tmp/history.out" 2>&1; then ok "history verbs (history.sh)"
else ko "history verbs (history.sh)"; sed 's/^/        /' "$tmp/history.out"; fi

# text and --options equal to the old status.sh's
if [ -n "$old" ]; then
  p=$(new_plan) || exit 2
  cp "$old" "$p/status-old.sh"
  # "há N min" changes with the clock: a difference is retried once before it counts as a failure.
  # shellcheck disable=SC2086 # $1 carries zero, one or two arguments ("resto --all")
  same_text() { [ "$(sh "$p/status.sh" $1)" = "$(sh "$p/status-old.sh" $1)" ]; }
  for args in "" "--all" "--options" "F1" "resto --all"; do
    if same_text "$args" || same_text "$args"; then ok "text equal to the old one: \"${args}\""; else ko "text equal to the old one: \"${args}\""; fi
  done
fi

suite_end
