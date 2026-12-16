#!/bin/sh
# The tokens of each task in a Workflow run of the autopilot.
#
# As the Claude Code SubagentStop hook (no arguments, the hook payload on stdin): when the agent
# that stopped belongs to a workflow run (its agent-<id>.meta.json, beside the transcript in
# agent_transcript_path, has inWorkflowRun true) and the label of its agent() call (description in
# that meta file) names a task of a plan in the project, it appends one line to the ledger of that
# plan, <plan folder>/.tokens/workflow.tsv:
#   <workflow run>\t<agent ID>\t<task ID>\t<tokens>
# The tokens are those of the agent's last assistant message (input, cache read, cache creation
# and output), the same count as the subagent_tokens of the task notification in subagent mode.
# A word of the label is a task ID when a task file <ID>-*.md exists under
# agent_plans/*/phase-<n>*/; with the same ID in several plans, the plan the agent's prompt (the
# first lines of the transcript) names. The wave agents (read, claim, integrate, smoke) name no
# task and are left out. The ledger folder holds a .gitignore of its own, so git never sees it.
# The hook is always silent and exits 0; without jq it does nothing.
#
# --read <plan folder>: prints the total per task as one JSON object, {"<ID>":<tokens>,...},
# summing the agents of each task once (an agent recorded twice counts its last line), or {}
# without a ledger. The workflow reader agent runs it from the project root.

if [ "${1-}" = --read ]; then
  ledger="${2-}/.tokens/workflow.tsv"
  if [ -z "${2-}" ] || [ ! -f "$ledger" ]; then
    printf '{}\n'
    exit 0
  fi
  awk -F '\t' '
    NF >= 4 && $4 != "" && $4 ~ /^[0-9]+$/ {
      if (!($2 in task)) order[++n] = $2
      task[$2] = $3; tokens[$2] = $4
    }
    END {
      m = 0
      for (i = 1; i <= n; i++) {
        a = order[i]; t = task[a]
        if (!(t in sum)) ids[++m] = t
        sum[t] += tokens[a]
      }
      out = "{"
      for (i = 1; i <= m; i++) out = out (i > 1 ? "," : "") "\"" ids[i] "\":" sum[ids[i]]
      print out "}"
    }' "$ledger"
  exit 0
fi

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

fields=$(printf '%s\n' "$payload" | jq -r '
  def s: if type == "string" then gsub("[\n\r\t]"; " ") else "" end;
  (.agent_id | s), (.agent_transcript_path | s), (.cwd | s)' 2>/dev/null) || exit 0
{ read -r agent_id; read -r transcript; read -r cwd; } <<EOF
$fields
EOF

[ -n "$agent_id" ] && [ -n "$transcript" ] && [ -f "$transcript" ] || exit 0
case $transcript in
  *.jsonl) meta="${transcript%.jsonl}.meta.json" ;;
  *) exit 0 ;;
esac
[ -f "$meta" ] || exit 0
label=$(jq -r 'if .inWorkflowRun == true and (.description | type) == "string"
  then .description | gsub("[\n\r\t]"; " ") else empty end' "$meta" 2>/dev/null)
[ -n "$label" ] || exit 0

ws=$cwd
if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then ws=${CLAUDE_PROJECT_DIR-}; fi
[ -n "$ws" ] && [ -d "$ws/agent_plans" ] || exit 0

# The first word of the label that is the ID of a task file, and the plan folders that have it.
task_id=''
plans=''
for word in $label; do
  word=${word#(}
  word=${word%,}
  word=${word%)}
  case $word in
    ''|-*|.*|*[!A-Za-z0-9._-]*) continue ;;
    *[0-9]*) ;;
    *) continue ;;
  esac
  for f in "$ws"/agent_plans/*/phase-[0-9]*/"$word"-*.md; do
    [ -f "$f" ] || continue
    plan=${f#"$ws"/agent_plans/}
    plan=${plan%%/*}
    case " $plans " in *" $plan "*) ;; *) plans="$plans $plan" ;; esac
  done
  if [ -n "$plans" ]; then task_id=$word; break; fi
done
[ -n "$task_id" ] || exit 0

# shellcheck disable=SC2086 # the list of plans is split on purpose
set -- $plans
if [ $# -gt 1 ]; then
  named=''
  for plan do
    if head -n 5 "$transcript" 2>/dev/null | grep -q -F "agent_plans/$plan"; then named="$named $plan"; fi
  done
  # shellcheck disable=SC2086
  set -- $named
  [ $# -eq 1 ] || exit 0
fi
plan=$1

# The last assistant message with a usage: it is near the end, so the last lines are enough.
tokens=$(tail -n 200 "$transcript" 2>/dev/null | jq -R -s -r '
  [split("\n")[] | fromjson? | select(type == "object" and .type == "assistant")
    | .message.usage? | select(type == "object")] | last
  | if . == null then empty
    else [.input_tokens, .cache_read_input_tokens, .cache_creation_input_tokens, .output_tokens]
      | map(select(type == "number")) | add // 0 | floor
    end' 2>/dev/null)
case $tokens in
  ''|*[!0-9]*) exit 0 ;;
esac
[ "$tokens" -gt 0 ] || exit 0

run=$(basename "$(dirname "$transcript")")
case $run in
  wf_*) ;;
  *) run=- ;;
esac

dir="$ws/agent_plans/$plan/.tokens"
mkdir -p "$dir" 2>/dev/null || exit 0
[ -f "$dir/.gitignore" ] || printf '*\n' > "$dir/.gitignore" 2>/dev/null
printf '%s\t%s\t%s\t%s\n' "$run" "$agent_id" "$task_id" "$tokens" >> "$dir/workflow.tsv" 2>/dev/null
exit 0
