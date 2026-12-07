#!/bin/sh
# Antigravity PreToolUse hook: guards plan task files and owner-only task.sh commands.
# - Denies direct edits to the "Status:" line of agent_plans/*/phase-*/F*.md (must use task.sh,
#   except promoting an existing draft task from "draft" to "ready" during phase review).
# - Denies "task.sh giveup --yes" and "task.sh reopen" in autopilot/worker subagent contexts.
# Returns {"decision":"allow"} when jq is unavailable, payload is empty/invalid, or the call is allowed.

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  printf '{"decision":"allow"}\n'
  exit 0
fi

allow() {
  printf '{"decision":"allow"}\n'
  exit 0
}

deny() {
  jq -n --arg reason "$1" '{"decision":"deny","reason":$reason}' 2>/dev/null || printf '{"decision":"allow"}\n'
  exit 0
}

has_status_line() {
  printf '%s\n' "$1" | awk '/^Status:/ { found=1; exit } END { exit !found }'
}

status_values() {
  printf '%s\n' "$1" | awk '
    /^Status:[ \t]*/ {
      v = $0
      sub(/^Status:[ \t]*/, "", v)
      sub(/[ \t\r]+$/, "", v)
      print v
    }
  '
}

extract_header_status_text() {
  printf '%s\n' "$1" | awk '
    /^[ \t]*$/ || /^# / { exit }
    /^Status:[ \t]*/ {
      v = $0
      sub(/^Status:[ \t]*/, "", v)
      sub(/[ \t\r]+$/, "", v)
      print v
      exit
    }
  '
}

extract_header_status_file() {
  awk '
    /^[ \t]*$/ || /^# / { exit }
    /^Status:[ \t]*/ {
      v = $0
      sub(/^Status:[ \t]*/, "", v)
      sub(/[ \t\r]+$/, "", v)
      print v
      exit
    }
  ' "$1" 2>/dev/null
}

resolve_task_path() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *)
      base_dir=$(printf '%s\n' "$payload" | jq -r '(.cwd // .workspacePaths[0]? // "") | select(type == "string")' 2>/dev/null)
      if [ -n "$base_dir" ]; then
        printf '%s\n' "$base_dir/$1"
      else
        printf '%s\n' "$1"
      fi
      ;;
  esac
}

is_draft_to_ready_allowed() {
  [ "$(status_values "$1")" = "draft" ] && [ "$(status_values "$2")" = "ready" ] || return 1
  resolved_path=$(resolve_task_path "$3")
  if [ -f "$resolved_path" ] && [ "$(extract_header_status_file "$resolved_path")" != "draft" ]; then
    return 1
  fi
  return 0
}

is_task_file() {
  printf '%s\n' "$1" | grep -Eq '(^|/)agent_plans/[^/]+/phase-[0-9][^/]*/F[0-9][^/]*\.md$'
}

tool_name=$(printf '%s\n' "$payload" | jq -r '(.toolCall.name // "") | select(type == "string")' 2>/dev/null)
if [ -z "$tool_name" ]; then
  allow
fi

case "$tool_name" in
  edit_file|replace_file_content)
    target_path=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.Path // .toolCall.args.TargetFile // .toolCall.args.path // .toolCall.args.target_file // .toolCall.args.file_path // "") | select(type == "string")' 2>/dev/null)
    is_task_file "$target_path" || allow
    target_text=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.Target // .toolCall.args.TargetContent // "") | select(type == "string")' 2>/dev/null)
    repl_text=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.Replacement // .toolCall.args.ReplacementContent // "") | select(type == "string")' 2>/dev/null)
    if has_status_line "$target_text" || has_status_line "$repl_text"; then
      is_draft_to_ready_allowed "$target_text" "$repl_text" "$target_path" && allow
      deny "Do not edit Status: directly in task files. Use task.sh (claim, close, release, cancel, giveup, reopen) to change task status."
    fi
    allow
    ;;
  multi_replace_file_content)
    target_path=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.TargetFile // .toolCall.args.Path // .toolCall.args.path // "") | select(type == "string")' 2>/dev/null)
    is_task_file "$target_path" || allow
    # shellcheck disable=SC2016 # jq variables ($t, $r, $tv, $rv), not shell expansion
    chunk_modes=$(printf '%s\n' "$payload" | jq -r '
      def svals: [split("\n")[] | select(test("^Status:")) | sub("^Status:[ \t]*"; "") | sub("[ \t\r]+$"; "")];
      .toolCall.args.ReplacementChunks[]?
      | (if (.TargetContent | type) == "string" then .TargetContent else "" end) as $t
      | (if (.ReplacementContent | type) == "string" then .ReplacementContent else "" end) as $r
      | ($t | svals) as $tv
      | ($r | svals) as $rv
      | select(($tv | length) > 0 or ($rv | length) > 0)
      | if $tv == ["draft"] and $rv == ["ready"] then "promote" else "deny" end
    ' 2>/dev/null)
    if [ -n "$chunk_modes" ]; then
      if [ "$chunk_modes" = "promote" ]; then
        resolved_path=$(resolve_task_path "$target_path")
        if [ ! -f "$resolved_path" ] || [ "$(extract_header_status_file "$resolved_path")" = "draft" ]; then
          allow
        fi
      fi
      deny "Do not edit Status: directly in task files. Use task.sh (claim, close, release, cancel, giveup, reopen) to change task status."
    fi
    allow
    ;;
  write_file|write_to_file)
    target_path=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.Path // .toolCall.args.TargetFile // .toolCall.args.path // .toolCall.args.target_file // .toolCall.args.file_path // "") | select(type == "string")' 2>/dev/null)
    is_task_file "$target_path" || allow
    content_text=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.Content // .toolCall.args.CodeContent // .toolCall.args.content // "") | select(type == "string")' 2>/dev/null)
    is_append=$(printf '%s\n' "$payload" | jq -r 'if .toolCall.args.Append == true then "true" else "false" end' 2>/dev/null)
    if [ "$is_append" = "true" ]; then
      if has_status_line "$content_text"; then
        deny "Do not append Status: directly to task files. Use task.sh (claim, close, release, cancel, giveup, reopen) to change task status."
      fi
      allow
    fi
    resolved_path=$(resolve_task_path "$target_path")
    if [ -f "$resolved_path" ]; then
      old_status=$(extract_header_status_file "$resolved_path")
      new_status=$(extract_header_status_text "$content_text")
      if [ -n "$old_status" ] && [ "$new_status" != "$old_status" ]; then
        if [ "$old_status" = "draft" ] && [ "$new_status" = "ready" ]; then
          allow
        fi
        deny "Do not change Status: directly in existing task files. Use task.sh (claim, close, release, cancel, giveup, reopen) to change task status."
      fi
      if [ -z "$old_status" ] && has_status_line "$content_text"; then
        deny "Do not set Status: directly in existing task files. Use task.sh to change task status."
      fi
      allow
    fi
    is_overwrite=$(printf '%s\n' "$payload" | jq -r 'if .toolCall.args.Overwrite == true then "true" else "false" end' 2>/dev/null)
    if [ "$is_overwrite" = "true" ] && has_status_line "$content_text"; then
      deny "Do not overwrite Status: directly in task files. Use task.sh (claim, close, release, cancel, giveup, reopen) to change task status."
    fi
    if has_status_line "$content_text"; then
      new_status=$(extract_header_status_text "$content_text")
      if [ "$new_status" != "ready" ] && [ "$new_status" != "draft" ]; then
        deny "New task files can only start as Status: ready or Status: draft; use task.sh to transition states."
      fi
    fi
    allow
    ;;
  run_command)
    cmd=$(printf '%s\n' "$payload" | jq -r '(.toolCall.args.CommandLine // .toolCall.args.command // "") | select(type == "string")' 2>/dev/null)
    [ -n "$cmd" ] || allow
    # The shell sees through quotes and line continuations, so the match does too: quotes go,
    # continued lines join, and a word ends at any character that cannot belong to it (";", "&",
    # "|", ")" as much as a blank), since an agent often appends "; echo $?" to the command.
    if printf '%s\n' "$cmd" | tr -d "\"'" | awk '
      { if (sub(/\\$/, "")) { text = text $0; next } text = text $0 " " }
      END {
        if (text ~ /(^|[^A-Za-z0-9_-])task\.sh[ \t]+reopen([^A-Za-z0-9_-]|$)/) found = 1
        if (text ~ /(^|[^A-Za-z0-9_-])task\.sh[ \t]+giveup([ \t].*)?[ \t]--yes([^A-Za-z0-9_-]|$)/) found = 1
        exit !found
      }
    '; then
      is_pilot=0
      last_input=$(printf '%s\n' "$payload" | jq -r '(.lastUserInput // "") | select(type == "string")' 2>/dev/null)
      tx_path=$(printf '%s\n' "$payload" | jq -r '(.transcriptPath // "") | select(type == "string")' 2>/dev/null)
      if printf '%s\n' "$last_input" | grep -Eq '(trabalhador do piloto autom|worker of the autopilot|autopilot worker|reclamada pela condutora|claimed by the conductor|^/plan-relay:run([[:space:]]|$))'; then
        is_pilot=1
      elif [ -n "$tx_path" ] && [ -r "$tx_path" ]; then
        if sed -n '1,15p' "$tx_path" 2>/dev/null | grep -Eq '(trabalhador do piloto autom|worker of the autopilot|autopilot worker|reclamada pela condutora|claimed by the conductor)'; then
          is_pilot=1
        fi
      fi
      if [ "$is_pilot" -eq 1 ]; then
        deny "task.sh giveup --yes and task.sh reopen are reserved for the plan owner and cannot be run autonomously by an autopilot worker or subagent."
      fi
    fi
    allow
    ;;
  *)
    allow
    ;;
esac
