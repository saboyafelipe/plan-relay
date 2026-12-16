#!/bin/sh
# Claude Code PreCompact hook (and SessionStart with source "compact"): keeps the plan-relay work
# in progress across a compaction of the conversation.
# PreCompact cannot talk to the model before the compaction, and blocking it would surface the
# context limit error, so the hook never blocks: its stdout (exit 0) becomes an instruction for
# the summary, which names every task in-progress (path and last Next step) and every idea in
# refining, and tells the resumed session to reread them and record where it stopped.
# SessionStart with source "compact" runs right after the compaction and can inject
# additionalContext: the same list goes to the model as a reminder to resume from the ## Log (or
# the idea's ## Handoff section) and to follow the handoff skill if the summary lost detail.
# Silence (exit 0, no output) when jq is missing, the project has no agent_plans/, nothing is in
# progress there, or a SessionStart is not a compaction.
# After a PreCompact that printed something, it writes the mark context-<session><key>-precompact in
# the data folder (--data <dir>, else CLAUDE_PLUGIN_DATA, else the default of context-hook.sh), so
# that context-hook.sh does not repeat its estimate-based warning in that session; context-hook.sh
# also cleans those marks after 7 days.
# The event does not say which task belongs to the session, so every in-progress task counts.

data=
[ "$1" = --data ] && [ -n "$2" ] && data=$2

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

event=$(printf '%s\n' "$payload" | jq -r '(.hook_event_name // "") | select(type == "string")' 2>/dev/null)
case $event in
  PreCompact) ;;
  SessionStart)
    src=$(printf '%s\n' "$payload" | jq -r '(.source // "") | select(type == "string")' 2>/dev/null)
    [ "$src" = compact ] || exit 0 ;;
  *) exit 0 ;;
esac

ws=$(printf '%s\n' "$payload" | jq -r '(.cwd // empty) | select(type == "string" and length > 0)' 2>/dev/null)
if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then
  ws=${CLAUDE_PROJECT_DIR-}
fi
if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then
  exit 0
fi

# header_and_next <file>: prints "<status>\t<last Next step of the last ## Log entry>". Scans the
# header (up to the first blank line or title) and the ## Log line by line, without regex.
header_and_next() {
  awk '
    function trim(s) {
      while (length(s) > 0 && index(" \t\r", substr(s, 1, 1)) > 0) s = substr(s, 2)
      while (length(s) > 0 && index(" \t\r", substr(s, length(s), 1)) > 0) s = substr(s, 1, length(s) - 1)
      return s
    }
    BEGIN { in_hdr = 1; status = ""; in_log = 0; next_step = "" }
    in_hdr {
      t = trim($0)
      if (t == "" || substr($0, 1, 2) == "# ") { in_hdr = 0 }
      else if (substr($0, 1, 7) == "Status:") { status = trim(substr($0, 8)) }
      if (in_hdr) next
    }
    {
      if (trim($0) == "## Log") { in_log = 1; next }
      if (in_log && substr($0, 1, 3) == "## ") { in_log = 0; next }
      if (!in_log) next
      if (substr($0, 1, 4) == "### ") { next_step = ""; next }
      t = trim($0)
      if (substr(t, 1, 2) == "- " || substr(t, 1, 2) == "* ") t = trim(substr(t, 3))
      if (substr(t, 1, 10) == "Next step:") {
        v = trim(substr(t, 11))
        if (v != "" && v != "..." && v != "…") next_step = v
      }
    }
    END {
      if (length(next_step) > 300) next_step = substr(next_step, 1, 300) "…"
      printf "%s\t%s\n", status, next_step
    }
  ' "$1" 2>/dev/null
}

items=""
count=0
add_item() {
  count=$((count + 1))
  # at most 20 lines: the instruction for the summary has a 10 000 character ceiling
  [ "$count" -le 20 ] || return 0
  items="$items
- $1"
}

for task_file in "$ws"/agent_plans/*/phase-[0-9]*/F[0-9]*.md; do
  [ -f "$task_file" ] || continue
  info=$(header_and_next "$task_file")
  status=${info%%"	"*}
  [ "$status" = in-progress ] || continue
  next_step=${info#*"	"}
  base_name=${task_file##*/}
  task_id=$(printf '%s\n' "$base_name" | sed -n 's/^\(F[0-9][0-9]*-[0-9][0-9]*\(\.[0-9][0-9]*\)*\).*/\1/p')
  [ -n "$task_id" ] || task_id=$base_name
  rel=${task_file#"$ws"/}
  if [ -n "$next_step" ]; then
    add_item "task $task_id, $rel (in-progress); last Next step: $next_step"
  else
    add_item "task $task_id, $rel (in-progress); no Next step recorded yet"
  fi
done

for idea_file in "$ws"/agent_plans/_ideas/*.md; do
  [ -f "$idea_file" ] || continue
  info=$(header_and_next "$idea_file")
  [ "${info%%"	"*}" = refining ] || continue
  add_item "idea ${idea_file#"$ws"/} (refining); its ## Handoff section, if any, says where it stopped"
done

[ -n "$items" ] || exit 0
[ "$count" -le 20 ] || items="$items
- and $((count - 20)) more; sh agent_plans/<plan>/status.sh lists them"

if [ "$event" = PreCompact ]; then
  printf '%s\n' "Plan Relay work in progress in this project (keep it in the summary, with the paths and the Next step lines as written):$items
The summary must tell the resumed session to reread the ## Log of each task above (the ## Handoff section of each idea) before going on, and to resume from its Next step: line. If this session did work that is not recorded there yet, the resumed session records it first, following {{AGENT_PLUGIN_SKILL_PREFIX}}handoff."

  session=$(printf '%s\n' "$payload" | jq -r '(.session_id // "") | select(type == "string")' 2>/dev/null | tr -cd 'A-Za-z0-9_-')
  key=$(printf '%s\n' "$payload" | jq -r '(.agent_id // "") | select(type == "string")' 2>/dev/null | tr -cd 'A-Za-z0-9_-')
  [ -n "$key" ] && key=-$key
  if [ -n "$session" ]; then
    [ -n "$data" ] || data=${CLAUDE_PLUGIN_DATA:-${XDG_STATE_HOME:-$HOME/.local/state}/plan-relay}
    mkdir -p "$data" 2>/dev/null && : > "$data/context-$session$key-precompact" 2>/dev/null
  fi
  exit 0
fi

context="The conversation was just compacted. Plan Relay work in progress in this project:$items
Before going on, reread the ## Log of the task you were working on (the ## Handoff section of the idea) and resume from its Next step: line. If the summary lost work that is not recorded there, record it first, following {{AGENT_PLUGIN_SKILL_PREFIX}}handoff."
jq -n --arg c "$context" '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":$c}}' 2>/dev/null
exit 0
