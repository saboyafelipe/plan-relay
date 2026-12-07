#!/bin/sh
# Claude Code PreToolUse hook: guards plan task and idea headers and owner-only task.sh commands.
# - Denies direct edits to the "Status:" line of agent_plans/*/phase-*/F*.md (use task.sh), except
#   promoting a draft task to ready during a phase review; and to the "Status:" and
#   "Open questions:" lines of agent_plans/_ideas/*.md (use idea.sh).
# - Denies "task.sh giveup --yes" and "task.sh reopen" to a subagent or an autopilot worker.
# Silence (exit 0, no output) allows the call: that is also the answer when jq is missing or the
# payload is empty or invalid. A denial is hookSpecificOutput.permissionDecision "deny".

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

allow() {
  exit 0
}

deny() {
  jq -n --arg reason "$1" '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$reason}}' 2>/dev/null
  exit 0
}

field() {
  printf '%s\n' "$payload" | jq -r "($1 // \"\") | select(type == \"string\")" 2>/dev/null
}

# Header lines of a text (up to the first blank line or "# " title) that match $pat.
header_lines_text() {
  printf '%s\n' "$1" | awk -v pat="$pat" '
    /^[ \t]*$/ || /^# / { exit }
    $0 ~ pat { sub(/[ \t\r]+$/, ""); print }
  '
}

header_lines_file() {
  awk -v pat="$pat" '
    /^[ \t]*$/ || /^# / { exit }
    $0 ~ pat { sub(/[ \t\r]+$/, ""); print }
  ' "$1" 2>/dev/null
}

# Lines of a text, anywhere, that match $pat.
any_lines_text() {
  printf '%s\n' "$1" | awk -v pat="$pat" '$0 ~ pat { sub(/[ \t\r]+$/, ""); print }'
}

resolve_path() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *)
      base_dir=$(field '.cwd')
      if [ -n "$base_dir" ]; then
        printf '%s\n' "$base_dir/$1"
      else
        printf '%s\n' "$1"
      fi
      ;;
  esac
}

is_task_file() {
  printf '%s\n' "$1" | grep -Eq '(^|/)agent_plans/[^/]+/phase-[0-9][^/]*/F[0-9][^/]*\.md$'
}

is_idea_file() {
  printf '%s\n' "$1" | grep -Eq '(^|/)agent_plans/_ideas/[^/]+\.md$'
}

msg_task="Do not edit Status: directly in task files. Use task.sh (claim, close, release, cancel, giveup, reopen) to change task status."
msg_idea="Do not edit Status: or Open questions: directly in an idea header. Use idea.sh to change them."

# A draft task promoted to ready by an edit during a phase review: old text says draft, new says
# ready, and the file (when it exists) is still a draft. $1 old lines, $2 new lines, $3 path.
is_promotion() {
  [ "$1" = "Status: draft" ] && [ "$2" = "Status: ready" ] || return 1
  resolved=$(resolve_path "$3")
  if [ -f "$resolved" ] && [ "$(header_lines_file "$resolved")" != "Status: draft" ]; then
    return 1
  fi
  return 0
}

# check_text <path> <old text> <new text>: an edit of a piece of a file.
check_text() {
  if [ -n "$(any_lines_text "$2")$(any_lines_text "$3")" ]; then
    if [ "$kind" = task ] && is_promotion "$(any_lines_text "$2")" "$(any_lines_text "$3")" "$1"; then
      allow
    fi
    deny "$msg"
  fi
}

tool_name=$(field '.tool_name')
[ -n "$tool_name" ] || allow

case "$tool_name" in
  Edit|MultiEdit|Write)
    target_path=$(field '.tool_input.file_path')
    if is_task_file "$target_path"; then
      kind=task
      pat='^Status:'
      msg=$msg_task
    elif is_idea_file "$target_path"; then
      kind=idea
      pat='^(Status|Open questions):'
      msg=$msg_idea
    else
      allow
    fi
    ;;
  Bash)
    kind=bash
    ;;
  *)
    allow
    ;;
esac

case "$tool_name" in
  Edit)
    check_text "$target_path" "$(field '.tool_input.old_string')" "$(field '.tool_input.new_string')"
    allow
    ;;
  MultiEdit)
    count=$(printf '%s\n' "$payload" | jq -r '(.tool_input.edits // []) | length' 2>/dev/null)
    i=0
    while [ -n "$count" ] && [ "$i" -lt "$count" ]; do
      old=$(printf '%s\n' "$payload" | jq -r "(.tool_input.edits[$i].old_string // \"\") | select(type == \"string\")" 2>/dev/null)
      new=$(printf '%s\n' "$payload" | jq -r "(.tool_input.edits[$i].new_string // \"\") | select(type == \"string\")" 2>/dev/null)
      check_text "$target_path" "$old" "$new"
      i=$((i + 1))
    done
    allow
    ;;
  Write)
    content=$(field '.tool_input.content')
    resolved=$(resolve_path "$target_path")
    new_lines=$(header_lines_text "$content")
    if [ -f "$resolved" ]; then
      old_lines=$(header_lines_file "$resolved")
      [ "$old_lines" = "$new_lines" ] && allow
      if [ "$kind" = task ] && [ "$old_lines" = "Status: draft" ] && [ "$new_lines" = "Status: ready" ]; then
        allow
      fi
      deny "$msg"
    fi
    # a new file: a task can only start as ready or draft; a new idea is free
    if [ "$kind" = task ] && [ -n "$new_lines" ]; then
      if [ "$new_lines" != "Status: ready" ] && [ "$new_lines" != "Status: draft" ]; then
        deny "New task files can only start as Status: ready or Status: draft; use task.sh to transition states."
      fi
    fi
    allow
    ;;
  Bash)
    cmd=$(field '.tool_input.command')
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
      is_worker=0
      # a subagent (the worker runs as one) carries agent_id; its transcript is the one to read
      agent_id=$(field '.agent_id')
      tx_path=$(field '.transcript_path')
      [ -n "$agent_id" ] && is_worker=1
      if [ "$is_worker" -eq 0 ] && [ -n "$tx_path" ] && [ -r "$tx_path" ]; then
        if sed -n '1,15p' "$tx_path" 2>/dev/null | grep -Eq '(trabalhador do piloto autom|worker of the autopilot|autopilot worker|reclamada pela condutora|claimed by the conductor)'; then
          is_worker=1
        fi
      fi
      if [ "$is_worker" -eq 1 ]; then
        deny "task.sh giveup --yes and task.sh reopen are reserved for the plan owner and cannot be run autonomously by an autopilot worker or subagent."
      fi
    fi
    allow
    ;;
esac
exit 0
