#!/bin/sh
# The tokens of each task, written in its header (Tokens:) through the plan's own task.sh.
#
# One script for two Claude Code hooks, Stop and SubagentStop (no arguments, the hook payload on
# stdin); the event comes from hook_event_name in the payload. The hook is always silent and
# exits 0. It never edits a task file itself: it runs, from the project root,
#   sh agent_plans/<plan>/task.sh session <ID> --worker <agent ID>   (SubagentStop only)
#   sh agent_plans/<plan>/task.sh tokens <ID> --add <n>
# The project root is the payload's cwd when it has agent_plans/, else CLAUDE_PROJECT_DIR.
# Only plans whose task.sh says scripts_version 27 or above (the line "# scripts_version: <n>")
# are read; an older plan, without the session and tokens verbs, is left untouched.
# Without jq, it does nothing.
#
# The count: for each request of a transcript (JSON lines), deduplicated by message.id (several
# lines of one message carry the same usage; the last line of each id counts),
# input_tokens + cache_creation_input_tokens + output_tokens. cache_read_input_tokens stays out.
# An assistant line with a usage and no message.id counts on its own. A sum of 0 is not written.
#
# Stop (an interactive session): the delta of transcript_path since the mark of the session goes
# whole to one task, chosen in this order:
#   1. the in-progress task whose current Session: (the last "- Session:" line of its ## Log) is
#      the payload's session_id and that has no Worker: line; with several, across every plan,
#      the one with the greatest Started:;
#   2. without one, the task of the last close or release line of notes/timeline.tsv (across
#      plans, the line with the greatest time) whose session is the payload's and whose time is
#      greater than or equal to the time of the mark, if that task has no Worker: line. Without
#      a mark, any close or release line of the session counts;
#   3. without either, no task gets it.
# A task with a Worker: line, even "Worker: pending", never gets anything from Stop: the
# conductor's own tokens stay out of its workers' tasks.
# The mark moves forward in every case, task or not.
#
# The mark: one file per session, $CLAUDE_PLUGIN_DATA/session-tokens/<session_id>.mark, one line
#   <lines of the transcript already summed>\t<YYYY-MM-DDTHH:MMZ of the Stop that wrote it, UTC>
# The delta is the lines after that count; without a mark (the first Stop of the session) it is
# the whole transcript. Only complete lines count: a last line without its line break waits for
# the next Stop. A transcript with fewer lines than the mark is a new one and counts from its
# start. A session_id with a character outside A-Z a-z 0-9 . _ - gets no mark and
# no sum. Without CLAUDE_PLUGIN_DATA, Stop does nothing: with no mark kept, every turn would sum
# the whole transcript again.
#
# SubagentStop (a worker of the run skill): finds the worker's task, then runs task.sh session
# <ID> --worker <agent_id> and task.sh tokens <ID> --add <the whole agent_transcript_path>. The
# task is found in one of two ways:
#   - Workflow mode: agent-<id>.meta.json beside the transcript has inWorkflowRun true, and the
#     label of the agent() call (its description) has a word that is the ID of a task file
#     agent_plans/*/phase-<n>*/<ID>-*.md; with the same ID in several plans, the plan the first
#     lines of the transcript name (agent_plans/<plan>), as workflow-tokens.sh does;
#   - subagent mode: the first user message of the transcript (the conductor's launch prompt)
#     has the lines "{{FOLDER}} = <folder>" and "{{ID}} = <ID>"; the folder is
#     agent_plans/<plan>, relative to the project root (an absolute path ending in
#     agent_plans/<plan> works too).
# Without a task found (a prompt without those lines, a label that names no task), nothing runs.
# The mark of Stop is not read nor written here. The tokens are added even when task.sh refuses
# the session verb (a task released back to ready): what the worker spent stays on its task.
#
# Tests: tests/session-tokens.sh.

payload=$(cat 2>/dev/null)
if [ -z "$payload" ] || ! command -v jq >/dev/null 2>&1; then
  exit 0
fi

fields=$(printf '%s\n' "$payload" | jq -r '
  def s: if type == "string" then gsub("[\n\r\t]"; " ") else "" end;
  (.hook_event_name | s), (.session_id | s), (.transcript_path | s), (.cwd | s),
  (.agent_id | s), (.agent_transcript_path | s)' 2>/dev/null) || exit 0
{ read -r event; read -r session; read -r transcript; read -r cwd; read -r agent_id; read -r agent_transcript; } <<EOF
$fields
EOF

ws=$cwd
if [ -z "$ws" ] || [ ! -d "$ws/agent_plans" ]; then ws=${CLAUDE_PROJECT_DIR-}; fi
if [ -n "$ws" ] && [ ! -d "$ws/agent_plans" ]; then ws=''; fi

# safe_word <text>: true when the text is a word safe to pass on (a session, an agent, a plan).
safe_word() {
  case $1 in
    ''|-*|.*|*[!A-Za-z0-9._-]*) return 1 ;;
  esac
  return 0
}

# plan_ok <plan folder>: true when its task.sh is at scripts_version 27 or above.
plan_ok() {
  [ -f "$1/task.sh" ] || return 1
  pv=$(sed -n '1,5s/^# scripts_version: \([0-9][0-9]*\)[[:space:]]*$/\1/p' "$1/task.sh" 2>/dev/null | head -n 1)
  case $pv in
    ''|*[!0-9]*) return 1 ;;
  esac
  [ "$pv" -ge 27 ]
}

# count <transcript> <first line> <last line>: the tokens of the requests on those lines.
count() {
  sed -n "$2,$3p" "$1" 2>/dev/null | jq -R -s -r '
    [split("\n")[] | fromjson? | select(type == "object" and .type == "assistant")
      | .message | select(type == "object" and (.usage | type) == "object")]
    | reduce .[] as $m ({ids: {}, anon: 0};
        ($m.usage | [.input_tokens, .cache_creation_input_tokens, .output_tokens]
          | map(select(type == "number")) | add // 0) as $t
        | if ($m.id | type) == "string" then .ids[$m.id] = $t else .anon += $t end)
    | ([.ids[]] | add // 0) + .anon | floor' 2>/dev/null
}

# lines <file>: the number of complete lines of a file.
lines() {
  ln=$(wc -l < "$1" 2>/dev/null | tr -d ' ')
  case $ln in
    ''|*[!0-9]*) ln=0 ;;
  esac
  printf '%s\n' "$ln"
}

# add_tokens <plan> <ID> <n>: adds n to the Tokens: of the task, when n > 0.
add_tokens() {
  case $3 in
    ''|*[!0-9]*) return 0 ;;
  esac
  [ "$3" -gt 0 ] || return 0
  sh "$ws/agent_plans/$1/task.sh" tokens "$2" --add "$3" >/dev/null 2>&1
}

if [ "$event" = SubagentStop ]; then
  [ -n "$ws" ] || exit 0
  safe_word "$agent_id" || exit 0
  [ -n "$agent_transcript" ] && [ -f "$agent_transcript" ] || exit 0
  task_id=''
  plan=''

  # Workflow mode: the label of the agent() call names the task.
  case $agent_transcript in
    *.jsonl) meta="${agent_transcript%.jsonl}.meta.json" ;;
    *) meta='' ;;
  esac
  label=''
  if [ -n "$meta" ] && [ -f "$meta" ]; then
    label=$(jq -r 'if .inWorkflowRun == true and (.description | type) == "string"
      then .description | gsub("[\n\r\t]"; " ") else empty end' "$meta" 2>/dev/null)
  fi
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
      p=${f#"$ws"/agent_plans/}
      p=${p%%/*}
      case " $plans " in *" $p "*) ;; *) plans="$plans $p" ;; esac
    done
    if [ -n "$plans" ]; then task_id=$word; break; fi
  done
  if [ -n "$task_id" ]; then
    # shellcheck disable=SC2086 # the list of plans is split on purpose
    set -- $plans
    if [ $# -gt 1 ]; then
      named=''
      for p do
        if head -n 5 "$agent_transcript" 2>/dev/null | grep -q -F "agent_plans/$p"; then named="$named $p"; fi
      done
      # shellcheck disable=SC2086
      set -- $named
    fi
    if [ $# -eq 1 ]; then plan=$1; else task_id=''; fi
  fi

  # Subagent mode: the {{FOLDER}} and {{ID}} lines of the launch prompt.
  if [ -z "$task_id" ]; then
    prompt=$(head -n 50 "$agent_transcript" 2>/dev/null | jq -R -s -r '
      [split("\n")[] | fromjson? | select(type == "object" and .type == "user")] | first
      | .message.content? // empty
      | if type == "string" then .
        elif type == "array" then map(select(type == "object" and .type == "text") | .text | strings) | join("\n")
        else empty end' 2>/dev/null)
    folder=$(printf '%s\n' "$prompt" | sed -n 's/^{{FOLDER}} = \(.*\)$/\1/p' | head -n 1)
    pid=$(printf '%s\n' "$prompt" | sed -n 's/^{{ID}} = \(.*\)$/\1/p' | head -n 1)
    folder=${folder%"${folder##*[! ]}"}
    folder=${folder%/}
    pid=${pid%"${pid##*[! ]}"}
    case $folder in
      agent_plans/*|*/agent_plans/*) p=${folder##*agent_plans/} ;;
      *) p='' ;;
    esac
    if safe_word "$p" && safe_word "$pid"; then
      for f in "$ws/agent_plans/$p"/phase-[0-9]*/"$pid"-*.md; do
        if [ -f "$f" ]; then plan=$p; task_id=$pid; break; fi
      done
    fi
  fi

  [ -n "$task_id" ] && [ -n "$plan" ] || exit 0
  plan_ok "$ws/agent_plans/$plan" || exit 0
  n=$(count "$agent_transcript" 1 '$')
  sh "$ws/agent_plans/$plan/task.sh" session "$task_id" --worker "$agent_id" >/dev/null 2>&1
  add_tokens "$plan" "$task_id" "$n"
  exit 0
fi

[ "$event" = Stop ] || exit 0
data=${CLAUDE_PLUGIN_DATA-}
[ -n "$data" ] || exit 0
safe_word "$session" || exit 0
[ -n "$transcript" ] && [ -f "$transcript" ] || exit 0

markf="$data/session-tokens/$session.mark"
done_lines=0
since=''
if [ -f "$markf" ]; then
  IFS='	' read -r mk_lines mk_time < "$markf"
  case $mk_lines in
    ''|*[!0-9]*) ;;
    *) done_lines=$mk_lines; since=${mk_time-} ;;
  esac
fi
total=$(lines "$transcript")
# A transcript shorter than the mark is a new one: it counts from its start.
if [ "$total" -lt "$done_lines" ]; then done_lines=0; since=''; fi
now=$(date -u +%Y-%m-%dT%H:%MZ)

target=''
if [ -n "$ws" ] && [ "$total" -gt "$done_lines" ]; then
  rows=''
  timelines=''
  for d in "$ws"/agent_plans/*/; do
    d=${d%/}
    p=${d##*/}
    case $p in _archive|_trash|_ideas) continue ;; esac
    plan_ok "$d" || continue
    set --
    for f in "$d"/phase-[0-9]*/*.md; do
      [ -f "$f" ] && set -- "$@" "$f"
    done
    if [ $# -gt 0 ]; then
      r=$(awk -v plan="$p" '
        function emit(   n, parts, b) {
          n = split(fn, parts, "/"); b = parts[n]
          if (match(b, /^F[0-9]+-[0-9]+(\.[0-9]+)*/))
            printf "%s\t%s\t%s\t%s\t%s\t%s\n", plan, substr(b, RSTART, RLENGTH), st, sd, cs, wk
        }
        function val(line) { sub(/^[A-Za-z ]+:[ \t]*/, "", line); sub(/[ \t\r]+$/, "", line); return line }
        FNR == 1 { if (fn != "") emit(); fn = FILENAME; hdr = 1; st = ""; sd = ""; cs = ""; wk = 0; lg = 0 }
        hdr && /^[ \t\r]*$/ { hdr = 0 }
        hdr && /^Status:/ { st = val($0) }
        hdr && /^Started:/ { sd = val($0) }
        /^## / { lg = ($0 ~ /^## Log[ \t\r]*$/); next }
        lg {
          l = $0; sub(/^[ \t]*/, "", l); sub(/^[-*] /, "", l)
          if (l ~ /^Session:/) cs = val(l)
          else if (l ~ /^Worker:/) wk = 1
        }
        END { if (fn != "") emit() }' "$@" 2>/dev/null)
      [ -z "$r" ] || rows="$rows$r
"
    fi
    if [ -f "$d/notes/timeline.tsv" ]; then timelines="$timelines$d/notes/timeline.tsv
"
    fi
  done
  if [ -n "$rows" ]; then
    set --
    old_ifs=$IFS
    IFS='
'
    for t in $timelines; do set -- "$@" "$t"; done
    IFS=$old_ifs
    target=$(printf '%s' "$rows" | awk -F '\t' -v s="$session" -v since="$since" '
      FNR == 1 { file++ }
      file == 1 {
        if ($3 == "in-progress" && $5 == s && $6 == "0" && (!f1 || $4 > best)) { f1 = 1; best = $4; t1 = $1 "\t" $2 }
        wk[$1 SUBSEP $2] = $6
        next
      }
      NF >= 4 && ($2 == "close" || $2 == "release") && $4 == s &&
        $1 ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]Z$/ &&
        (since == "" || $1 >= since) && (bt == "" || $1 >= bt) {
        n = split(FILENAME, parts, "/"); bt = $1; tp = parts[n - 2]; tid = $3
      }
      END {
        if (f1) print t1
        else if (tp != "" && ((tp SUBSEP tid) in wk) && wk[tp SUBSEP tid] == "0") print tp "\t" tid
      }' - "$@" 2>/dev/null)
  fi
fi

if [ -n "$target" ]; then
  t_plan=${target%%	*}
  t_id=${target#*	}
  n=$(count "$transcript" $((done_lines + 1)) "$total")
  add_tokens "$t_plan" "$t_id" "$n"
fi

mkdir -p "$data/session-tokens" 2>/dev/null || exit 0
printf '%s\t%s\n' "$total" "$now" > "$markf.tmp" 2>/dev/null && mv "$markf.tmp" "$markf" 2>/dev/null
exit 0
