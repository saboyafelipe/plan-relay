#!/bin/sh
# Claude Code Stop hook: no task stays in-progress without a filled "- Next step:" in ## Log.
# Silence (exit 0, no output) lets the session end: when jq is missing, stop_hook_active is true
# (a continuation this hook already asked for: no loop), the project has no agent_plans/, or every
# in-progress task has its Next step. Otherwise it blocks with decision "block" and the reason.
# The event does not say which task belongs to the session, so every in-progress task counts: with
# parallel sessions, one session may be told to continue because of another's task.
# A task an open autopilot run handed to a worker is skipped: the worker fills its ## Log, and the
# conductor waits for it without writing there. The run is the plan's latest notes/run-*.md without
# "## Closing"; it holds the task while a "- HH:MM" line launched or relaunched it after its last
# "### HH:MM <ID> - <RESULT>" entry, or, in Workflow mode ("Mode: Workflow" in ## Preflight, where
# the entries arrive only when the run ends), while the journal has no entry of it.

# with_worker <plan dir> <task ID>: exit 0 when the plan's open run still holds the task.
with_worker() {
  # Latest journal by date, then by the numeric suffix (none = 1, then -2, -3, … -10), as status.sh.
  # shellcheck disable=SC2012 # awk drops every name outside the run-YYYY-MM-DD[-N].md pattern
  wk_log=$(ls -1 "$1"/notes/run-*.md 2>/dev/null | awk '{ n = split($0, ps, "/"); b = ps[n]
    if (b !~ /^run-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9](-[0-9]+)?\.md$/) next
    s = substr(b, 15); sub(/\.md$/, "", s); sub(/^-/, "", s)
    printf "%s %09d %s\n", substr(b, 5, 10), (s == "" ? 1 : s + 0), $0 }' | sort | tail -1 | cut -d" " -f3-)
  [ -n "$wk_log" ] && [ -f "$wk_log" ] || return 1
  awk -v id="$2" '
    BEGIN { sect = ""; closed = 0; workflow = 0; entry = 0; held = 0 }
    /^## / {
      sect = $0
      if (sect ~ /^## Closing/) closed = 1
      next
    }
    sect ~ /^## Preflight/ {
      if ($0 ~ /^[-*][ \t]+(Mode|Modo):[ \t]*Workflow/) workflow = 1
      next
    }
    /^### / {
      if ($3 == id) { entry = 1; held = 0 }
      next
    }
    /^[-*][ \t]+[0-9][0-9]:[0-9][0-9][ \t]/ {
      nseg = split($0, segs, ";")
      for (s = 1; s <= nseg; s++) {
        nw = split(segs[s], w, /[ \t,()]+/)
        launching = 0
        for (i = 1; i <= nw; i++) {
          t = w[i]
          sub(/[.:]$/, "", t)
          lw = tolower(t)
          sub(/^re/, "", lw)
          # The pt-BR launch verbs: the cedilla is one character or two bytes, depending on the locale.
          if (lw == "launched" || lw ~ /^lan[^a-z]+(ou|ad[ao]s?)$/) {
            launching = 1
          } else if (launching && t == id) {
            held = 1
          }
        }
      }
    }
    END {
      if (closed) exit 1
      if (held || (workflow && !entry)) exit 0
      exit 1
    }
  ' "$wk_log" 2>/dev/null
}

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

active=$(printf '%s\n' "$payload" | jq -r 'if .stop_hook_active == true then "true" else "false" end' 2>/dev/null)
[ "$active" = "false" ] || exit 0

ws=$(printf '%s\n' "$payload" | jq -r '(.cwd // empty) | select(type == "string" and length > 0)' 2>/dev/null)
if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then
  ws=$CLAUDE_PROJECT_DIR
fi
if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then
  exit 0
fi

missing=""
for task_file in "$ws"/agent_plans/*/phase-[0-9]*/F[0-9]*.md; do
  [ -f "$task_file" ] || continue
  if awk '
    BEGIN {
      in_hdr = 1
      status = ""
      in_log = 0
      seen_entry = 0
      next_step = ""
    }
    in_hdr {
      if ($0 ~ /^[ \t\r]*$/ || $0 ~ /^# /) {
        in_hdr = 0
      } else if ($0 ~ /^Status:[ \t]*/) {
        status = $0
        sub(/^Status:[ \t]*/, "", status)
        sub(/[ \t\r]+$/, "", status)
      }
    }
    !in_hdr {
      if ($0 ~ /^## Log[ \t]*\r?$/) {
        in_log = 1
        next
      }
      if (in_log && $0 ~ /^## /) {
        in_log = 0
        next
      }
      if (in_log) {
        if ($0 ~ /^### /) {
          seen_entry = 1
          next_step = ""
        } else if (seen_entry && $0 ~ /^[ \t]*([-*][ \t]+)?Next step:[ \t]*/) {
          v = $0
          sub(/^[ \t]*([-*][ \t]+)?Next step:[ \t]*/, "", v)
          sub(/[ \t\r]+$/, "", v)
          if (v != "" && v != "..." && v != "…") {
            next_step = v
          }
        }
      }
    }
    END {
      if (status == "in-progress" && (!seen_entry || next_step == "")) {
        exit 0
      }
      exit 1
    }
  ' "$task_file" 2>/dev/null; then
    base_name=${task_file##*/}
    task_id=$(printf '%s\n' "$base_name" | sed -n 's/^\(F[0-9][0-9]*-[0-9][0-9]*\(\.[0-9][0-9]*\)*\).*/\1/p')
    [ -n "$task_id" ] || task_id=$base_name
    if with_worker "${task_file%/phase-*}" "$task_id"; then
      continue
    fi
    if [ -z "$missing" ]; then
      missing=$task_id
    else
      missing="$missing, $task_id"
    fi
  fi
done

if [ -n "$missing" ]; then
  reason="Tasks still in-progress without a non-empty '- Next step:' after the last '### ' entry in ## Log: $missing. Record '- Next step: <concrete step>' in ## Log or close the task with task.sh close before stopping."
  jq -n --arg reason "$reason" '{"decision":"block","reason":$reason}' 2>/dev/null
fi
exit 0
