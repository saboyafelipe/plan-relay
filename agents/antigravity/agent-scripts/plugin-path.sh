#!/bin/sh
# Antigravity SessionStart hook: injects "plan-relay plugin root: <path>" into the session context
# so skills know the absolute path of the installed plugin without relying on env expansion in SKILL.md,
# records the active workspace from stdin into $PLUGIN_DATA/workspace.json, and injects a 1-line
# summary for each active plan under <workspace>/agent_plans/.

# Read session metadata JSON from stdin.
payload=$(cat 2>/dev/null)

ws=""
if [ -n "$payload" ] && command -v jq >/dev/null 2>&1; then
  ws=$(printf '%s\n' "$payload" | jq -r '(.workspacePaths[0]? // null) | select(type == "string" and length > 0)' 2>/dev/null)
  if [ -z "$ws" ] || [ ! -d "$ws" ]; then
    ws=$(printf '%s\n' "$payload" | jq -r '(.cwd? // null) | select(type == "string" and length > 0)' 2>/dev/null)
  fi
  if [ -n "$ws" ] && [ -d "$ws" ]; then
    ws_abs=$(cd -- "$ws" 2>/dev/null && pwd)
    if [ -n "$ws_abs" ]; then
      ws="$ws_abs"
    fi
  else
    ws=""
  fi
fi

if [ -n "${PLUGIN_DATA-}" ] && [ -n "$ws" ]; then
  if mkdir -p "$PLUGIN_DATA" 2>/dev/null; then
    store="$PLUGIN_DATA/workspace.json"
    tmp_store="$PLUGIN_DATA/workspace.json.tmp.$$"
    if [ -f "$store" ] && jq -e 'type == "object"' "$store" >/dev/null 2>&1; then
      jq --arg ws "$ws" '{active: $ws, recent: (([$ws] + ((.recent // []) | map(select(type == "string" and length > 0)))) | reduce .[] as $x ([]; if index($x) then . else . + [$x] end))[:10]}' "$store" > "$tmp_store" 2>/dev/null
    else
      jq -n --arg ws "$ws" '{active: $ws, recent: [$ws]}' > "$tmp_store" 2>/dev/null
    fi
    if [ -s "$tmp_store" ]; then
      mv -f "$tmp_store" "$store" 2>/dev/null || rm -f "$tmp_store" 2>/dev/null
    else
      rm -f "$tmp_store" 2>/dev/null
    fi
  fi
fi

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac

if [ -n "${ANTIGRAVITY_LS_ADDRESS-}" ] && [ -n "${ANTIGRAVITY_CSRF_TOKEN-}" ] && [ -f "$here/bridge-register.sh" ]; then
  if [ -n "$ws" ]; then
    sh "$here/bridge-register.sh" --workspace "$ws" >/dev/null 2>&1 || true
  else
    sh "$here/bridge-register.sh" >/dev/null 2>&1 || true
  fi
fi

root="${PLUGIN_ROOT-}"
if [ -z "$root" ]; then
  root=$(cd "$here/.." 2>/dev/null && pwd)
fi

if [ -z "$root" ]; then
  printf '{}\n'
  exit 0
fi

summary=""
if [ -n "$ws" ] && [ -d "$ws/agent_plans" ]; then
  for plan_json in "$ws"/agent_plans/*/plan.json; do
    [ -f "$plan_json" ] || continue
    plan_dir=${plan_json%/plan.json}
    plan_name=${plan_dir##*/}
    case "$plan_name" in
      _*|.*) continue ;;
    esac
    set -- "$plan_dir"/phase-[0-9]*/F[0-9]*.md
    [ -f "$1" ] || continue
    plan_line=$(PR_PLAN_NAME="$plan_name" awk '
      function flush_task() {
        if (cur_id == "") return
        if (st != "cancelled" && st != "abandoned") {
          total++
          if (st == "done") done++
          else if (st == "in-progress") {
            inprog++
            inprog_list = (inprog_list == "" ? cur_id : inprog_list ", " cur_id)
          }
        }
      }
      FNR == 1 {
        flush_task()
        n = split(FILENAME, ps, "/")
        cur_id = ps[n]
        if (match(cur_id, /^F[0-9]+-[0-9]+(\.[0-9]+)*/)) cur_id = substr(cur_id, RSTART, RLENGTH)
        in_hdr = 1
        st = ""
      }
      in_hdr {
        sub(/\r$/, "")
        if ($0 ~ /^# /) { in_hdr = 0; next }
        if ($0 ~ /^Status:[ \t]*/) {
          st = $0
          sub(/^Status:[ \t]*/, "", st)
          sub(/[ \t]+$/, "", st)
        }
      }
      END {
        flush_task()
        if (total > 0 && (done < total || inprog > 0)) {
          if (inprog > 0) {
            printf "Plan Relay: %s (%d/%d done, %d in-progress: %s)", ENVIRON["PR_PLAN_NAME"], done + 0, total, inprog, inprog_list
          } else {
            printf "Plan Relay: %s (%d/%d done)", ENVIRON["PR_PLAN_NAME"], done + 0, total
          }
        }
      }
    ' "$@" 2>/dev/null)
    if [ -n "$plan_line" ]; then
      if [ -z "$summary" ]; then
        summary="$plan_line"
      else
        summary="$summary
$plan_line"
      fi
    fi
  done
fi

# Escape backslashes and double quotes for valid JSON.
escaped_root=$(printf '%s' "$root" | sed 's/\\/\\\\/g; s/"/\\"/g')
if [ -n "$summary" ]; then
  escaped_summary=$(PR_SUMMARY="$summary" awk '
    BEGIN {
      for (i = 1; i < 32; i++) esc[sprintf("%c", i)] = sprintf("\\u%04x", i)
      esc["\t"] = "\\t"; esc["\n"] = "\\n"; esc["\r"] = "\\r"; esc["\\"] = "\\\\"; esc["\""] = "\\\""
      s = ENVIRON["PR_SUMMARY"]
      r = ""
      for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        r = r ((c in esc) ? esc[c] : c)
      }
      printf "%s", r
    }
  ' 2>/dev/null)
  if [ -n "$escaped_summary" ]; then
    printf '{"injectSteps":[{"systemMessage":{"systemMessage":"plan-relay plugin root: %s"}},{"systemMessage":{"systemMessage":"%s"}}]}\n' "$escaped_root" "$escaped_summary"
    exit 0
  fi
fi

printf '{"injectSteps":[{"systemMessage":{"systemMessage":"plan-relay plugin root: %s"}}]}\n' "$escaped_root"
