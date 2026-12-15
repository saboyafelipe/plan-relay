#!/bin/sh
# Claude Code SubagentStop hook: checks the final report of a plan-relay run worker before the
# conductor trusts it. The report is the message of the last SubagentHandback call in the
# subagent's transcript (agent_transcript_path); without one (Claude Code before the tool existed),
# the text of the last assistant message there, else last_assistant_message from the stdin.
# It asks for every label of the worker prompt's final report (RESULT, TASK, DONE,
# AUTOPILOT-DECISIONS, SURPRISES, COMMITS, SUBTASKS, CANCELLED, CONTRACT-BREAK, OUTSIDE-OWNS,
# WAITING-ON-OWNER, NEXT-STEP), a
# known RESULT value, and, when RESULT is COMPLETED and the task is of type code in a git
# project, at least one commit under COMMITS. What is missing goes back with decision "block",
# which keeps the subagent running so it sends the report again.
# Silence (exit 0, no output) lets the subagent end: when jq is missing, the subagent is not a
# plan-relay worker (decided from agent_type before the transcript is read), stop_hook_active is
# true (a continuation this hook already asked for: no loop), background_tasks has a workflow
# running (the worker of a workflow script, whose report the script checks), or the report is
# complete.
# The report is scanned line by line from the start, without regex.

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

fields=$(printf '%s\n' "$payload" | jq -r '
  def s: if type == "string" then gsub("[\n\r\t]"; " ") else "" end;
  (.agent_type | s), (if .stop_hook_active == true then "true" else "false" end),
  (.agent_transcript_path | s), (.cwd | s),
  (if (.background_tasks | type) == "array"
      and any(.background_tasks[]; type == "object" and .type == "workflow" and .status == "running")
   then "true" else "false" end)' 2>/dev/null) || exit 0
{ read -r agent_type; read -r active; read -r transcript; read -r cwd; read -r in_workflow; } <<EOF
$fields
EOF

# The worker agent of either package: the English plugin name, or it with a language suffix.
case $agent_type in
  plan-relay:worker|plan-relay-*:worker) ;;
  *) exit 0 ;;
esac
[ "$active" = false ] || exit 0
# A worker launched by a workflow script: it answers through the structured output (its last
# message is the StructuredOutput call, with no report text), and the script checks that object.
[ "$in_workflow" = false ] || exit 0

report=''
if [ -n "$transcript" ] && [ -f "$transcript" ]; then
  # The report is at the end: the last lines are enough, and a big transcript stays cheap.
  report=$(tail -n 200 "$transcript" 2>/dev/null | jq -R -s -r '
    [split("\n")[] | fromjson? | select(type == "object" and .type == "assistant")
      | .message.content? | select(type == "array")] as $msgs
    | ([$msgs[][] | select(type == "object" and .type == "tool_use" and .name == "SubagentHandback")
        | .input.message? | select(type == "string")] | last) as $handback
    | if $handback != null then $handback
      else ([$msgs[] | [.[] | select(type == "object" and .type == "text") | .text | select(type == "string")]
        | select(length > 0) | join("\n")] | last) // ""
      end' 2>/dev/null)
fi
if [ -z "$report" ]; then
  report=$(printf '%s\n' "$payload" | jq -r '(.last_assistant_message // "") | select(type == "string")' 2>/dev/null)
fi

# scan: "<label>\t<value>" for each label at the start of a line (spaces, "- ", "**" and code
# fences ignored); a value goes on in the lines that follow, up to the next label.
scan=$(printf '%s\n' "$report" | awk '
  function trim(s) {
    while (length(s) > 0 && index(" \t\r", substr(s, 1, 1)) > 0) s = substr(s, 2)
    while (length(s) > 0 && index(" \t\r", substr(s, length(s), 1)) > 0) s = substr(s, 1, length(s) - 1)
    return s
  }
  function flush() { if (cur != "") printf "%s\t%s\n", cur, val }
  BEGIN {
    n = split("RESULT TASK DONE AUTOPILOT-DECISIONS SURPRISES COMMITS SUBTASKS CANCELLED CONTRACT-BREAK OUTSIDE-OWNS WAITING-ON-OWNER NEXT-STEP", names, " ")
    cur = ""; val = ""
  }
  {
    t = trim($0)
    if (substr(t, 1, 3) == "```") next
    if (substr(t, 1, 2) == "- ") t = trim(substr(t, 3))
    while (substr(t, 1, 2) == "**") t = substr(t, 3)
    found = ""
    for (i = 1; i <= n; i++) {
      L = names[i]
      if (substr(t, 1, length(L) + 1) == L ":" || substr(t, 1, length(L) + 3) == L "**:") { found = L; break }
    }
    if (found != "") {
      flush()
      cur = found
      v = substr(t, length(found) + 2)
      if (substr(v, 1, 2) == "*:") v = substr(v, 3)
      val = trim(v)
    } else if (cur != "" && t != "") {
      val = (val == "") ? t : val " " t
    }
  }
  END { flush() }
')

value_of() { printf '%s\n' "$scan" | awk -F '\t' -v k="$1" '$1 == k { v = $2; f = 1 } END { if (f) print v; else print "\001" }'; }

missing=''
add() { if [ -z "$missing" ]; then missing=$1; else missing="$missing; $1"; fi; }

if [ -z "$report" ]; then
  add "no report found (neither a SubagentHandback call nor a final message)"
else
  for label in RESULT TASK DONE AUTOPILOT-DECISIONS SURPRISES COMMITS SUBTASKS CANCELLED CONTRACT-BREAK OUTSIDE-OWNS WAITING-ON-OWNER NEXT-STEP; do
    [ "$(value_of "$label")" = "$(printf '\001')" ] && add "the $label: line is missing"
  done
  result=$(value_of RESULT)
  result=${result%% *}
  case $result in
    COMPLETED|INTERRUPTED|BLOCKED|WAITING-ON-OWNER) ;;
    "$(printf '\001')") ;;
    *) add "RESULT: must be one of COMPLETED, INTERRUPTED, BLOCKED, WAITING-ON-OWNER (the final state of the task)" ;;
  esac
  if [ "$result" = COMPLETED ]; then
    commits=$(value_of COMMITS)
    case $commits in
      ''|'—'|'-'|'--'|'none'|"$(printf '\001')") no_commits=yes ;;
      *) no_commits=no ;;
    esac
    task_id=$(value_of TASK)
    task_id=${task_id%% *}
    ws=$cwd
    if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then ws=${CLAUDE_PROJECT_DIR-}; fi
    if [ "$no_commits" = yes ] && [ -n "$ws" ] && [ -d "$ws/agent_plans" ] && [ -e "$ws/.git" ] && [ -n "$task_id" ]; then
      # the task file of that ID; with the same ID in several plans, the one whose plan the
      # worker prompt (the first lines of the transcript) names, else the type they all share
      types=''
      named=''
      for f in "$ws"/agent_plans/*/phase-[0-9]*/"$task_id"-*.md; do
        [ -f "$f" ] || continue
        type=$(awk '
          substr($0, 1, 5) == "Type:" { v = substr($0, 6); while (substr(v, 1, 1) == " ") v = substr(v, 2); sub(/[ \t\r]+$/, "", v); print v; exit }
          $0 == "" || substr($0, 1, 2) == "# " { exit }' "$f")
        plan=${f#"$ws"/agent_plans/}
        plan=${plan%%/*}
        if [ -f "$transcript" ] && head -n 5 "$transcript" 2>/dev/null | grep -q -F "agent_plans/$plan"; then
          named="$named $type"
        fi
        types="$types $type"
      done
      # shellcheck disable=SC2086 # the lists of types are split on purpose
      set -- $named
      task_type=''
      if [ $# -eq 1 ]; then
        task_type=$1
      else
        # shellcheck disable=SC2086
        set -- $types
        task_type=${1-}
        for t do [ "$t" = "$task_type" ] || task_type=''; done
      fi
      if [ "$task_type" = code ]; then
        add "RESULT: COMPLETED on a code task needs its commits under COMMITS: (repo, hash and first line, one per line)"
      fi
    fi
  fi
fi

if [ -n "$missing" ]; then
  reason="The plan-relay worker report is incomplete: $missing. Send the whole final report again, in the shape of the final report section of your prompt, through SubagentHandback (or as your last message if that tool is missing)."
  jq -n --arg reason "$reason" '{"decision":"block","reason":$reason}' 2>/dev/null
fi
exit 0
