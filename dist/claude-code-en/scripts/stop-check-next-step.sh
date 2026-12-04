#!/bin/sh
# Claude Code Stop hook: no task stays in-progress without a filled "- Next step:" in ## Log.
# Silence (exit 0, no output) lets the session end: when jq is missing, stop_hook_active is true
# (a continuation this hook already asked for: no loop), the project has no agent_plans/, or every
# in-progress task has its Next step. Otherwise it blocks with decision "block" and the reason.
# The event does not say which task belongs to the session, so every in-progress task counts: with
# parallel sessions, one session may be told to continue because of another's task.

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
