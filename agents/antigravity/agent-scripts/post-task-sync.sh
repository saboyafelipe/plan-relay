#!/bin/sh
# Antigravity PostToolUse hook: strictly scoped to agent_plans/ (D07).
# - Immediate early exit ({}) when payload/target is outside agent_plans/ or tool failed.
# - On task file edits (agent_plans/<plan>/phase-*/F*.md): validates header (Status: on line 1,
#   valid Status: value, non-empty Type:) with stderr warnings and runs map.sh when present.
# - On PHASE.md or plan.json edits: runs map.sh when present.
# - On mutating run_command with task.sh (cancel, giveup --yes, reopen): runs map.sh when present.
# - Sends non-blocking {"type":"refresh","workspace":...} to live MCP bridge FIFO pipes.
# Always emits {} on stdout and exits 0.

silent() {
  printf '{}\n'
  exit 0
}

payload=$(cat 2>/dev/null)
case "$payload" in
  *agent_plans/*) ;;
  *) silent ;;
esac

if ! command -v jq >/dev/null 2>&1; then
  silent
fi

parsed=$(printf '%s\n' "$payload" | jq -r '
  ((.error // "") | if type == "string" then gsub("[\r\n]+"; " ") else "" end),
  ((.toolCall.name // "") | if type == "string" then gsub("[\r\n]+"; "") else "" end),
  ((.toolCall.args.Path // .toolCall.args.TargetFile // .toolCall.args.path // .toolCall.args.target_file // .toolCall.args.file_path // "") | if type == "string" then gsub("[\r\n]+"; "") else "" end),
  ((.toolCall.args.CommandLine // .toolCall.args.command // "") | if type == "string" then gsub("[\r\n]+"; " ") else "" end),
  ((.workspacePaths[0]? // "") | if type == "string" then gsub("[\r\n]+"; "") else "" end),
  ((.cwd? // "") | if type == "string" then gsub("[\r\n]+"; "") else "" end)
' 2>/dev/null) || silent

{
  IFS= read -r tool_err
  IFS= read -r tool_name
  IFS= read -r target_path
  IFS= read -r cmd
  IFS= read -r ws_first
  IFS= read -r cwd_dir
} <<EOF
$parsed
EOF

[ -z "$tool_err" ] || silent

base_dir=""
if [ -n "$ws_first" ] && [ -d "$ws_first" ]; then
  base_dir=$ws_first
elif [ -n "$cwd_dir" ] && [ -d "$cwd_dir" ]; then
  base_dir=$cwd_dir
elif [ -n "$ws_first" ]; then
  base_dir=$ws_first
elif [ -n "$cwd_dir" ]; then
  base_dir=$cwd_dir
fi

validate_task_header() {
  file_path=$1
  display_path=$2
  [ -f "$file_path" ] || return 0
  findings=$(awk '
    BEGIN {
      line_no = 0
      in_hdr = 1
      first_status = 0
      has_status = 0
      status_val = ""
      has_type = 0
      type_val = ""
    }
    {
      sub(/\r$/, "")
      line_no++
      if (!in_hdr) next
      if ($0 ~ /^# /) {
        in_hdr = 0
        next
      }
      if ($0 ~ /^Status:[ \t]*/) {
        v = $0
        sub(/^Status:[ \t]*/, "", v)
        sub(/[ \t]+$/, "", v)
        if (line_no == 1) first_status = 1
        has_status = 1
        status_val = v
      } else if ($0 ~ /^Type:[ \t]*/) {
        v = $0
        sub(/^Type:[ \t]*/, "", v)
        sub(/[ \t]+$/, "", v)
        has_type = 1
        type_val = v
      }
    }
    END {
      if (!has_status) {
        print "missing_status"
      } else if (!first_status) {
        print "status_not_first"
      } else if (status_val !~ /^(draft|ready|in-progress|done|cancelled|abandoned)$/) {
        print "invalid_status:" status_val
      }
      if (!has_type || type_val == "") {
        print "missing_type"
      }
    }
  ' "$file_path" 2>/dev/null)
  [ -n "$findings" ] || return 0
  while IFS= read -r issue; do
    case "$issue" in
      missing_status)
        printf 'post-task-sync: warning: %s header is missing Status:\n' "$display_path" >&2
        ;;
      status_not_first)
        printf 'post-task-sync: warning: %s header should have Status: on the first line\n' "$display_path" >&2
        ;;
      invalid_status:*)
        printf 'post-task-sync: warning: %s has invalid Status: "%s"\n' "$display_path" "${issue#invalid_status:}" >&2
        ;;
      missing_type)
        printf 'post-task-sync: warning: %s header is missing Type:\n' "$display_path" >&2
        ;;
    esac
  done <<EOF
$findings
EOF
}

run_map_if_present() {
  plan_path=$1
  [ -n "$plan_path" ] && [ -f "$plan_path/map.sh" ] || return 0
  sh "$plan_path/map.sh" >/dev/null 2>&1
}

notify_bridge_refresh() {
  ws_target=$1
  bridge_dir=${PLAN_RELAY_BRIDGE_DIR-}
  if [ -z "$bridge_dir" ]; then
    uid=$(id -u 2>/dev/null || printf 'user')
    bridge_dir="/tmp/plan-relay-$uid"
  fi
  [ -d "$bridge_dir" ] && [ ! -L "$bridge_dir" ] || return 0

  has_pipe=0
  for p in "$bridge_dir"/bridge-*.pipe; do
    if [ -p "$p" ] && [ ! -L "$p" ]; then
      has_pipe=1
      break
    fi
  done
  [ "$has_pipe" -eq 1 ] || return 0

  case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
  helper="$here/bridge-register.mjs"
  [ -f "$helper" ] || return 0

  node_bin=${PLAN_RELAY_NODE-}
  if [ -z "$node_bin" ] || [ ! -x "$node_bin" ]; then
    node_bin=$(command -v node 2>/dev/null)
  fi
  if [ -z "$node_bin" ] && [ -x /opt/homebrew/bin/node ]; then
    node_bin=/opt/homebrew/bin/node
  fi
  if [ -z "$node_bin" ] && [ -x /usr/local/bin/node ]; then
    node_bin=/usr/local/bin/node
  fi
  [ -n "$node_bin" ] || return 0

  if [ -n "$ws_target" ]; then
    "$node_bin" "$helper" --refresh --workspace "$ws_target" >/dev/null 2>&1
  else
    "$node_bin" "$helper" --refresh >/dev/null 2>&1
  fi
}

case "$tool_name" in
  write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content)
    case "$target_path" in
      ./*) target_path=${target_path#./} ;;
    esac
    case "$target_path" in
      agent_plans/*)
        rel_in_plans=${target_path#agent_plans/}
        if [ -n "$base_dir" ]; then
          ws_root=$base_dir
          plans_root="$base_dir/agent_plans"
        else
          ws_root=""
          plans_root="agent_plans"
        fi
        ;;
      /*agent_plans/*)
        if [ -n "$base_dir" ]; then
          case "$target_path" in
            "$base_dir"/agent_plans/*) ;;
            "$base_dir"/*) silent ;;
          esac
        fi
        ws_root=${target_path%%/agent_plans/*}
        rel_in_plans=${target_path#"$ws_root/agent_plans/"}
        plans_root="$ws_root/agent_plans"
        ;;
      *)
        silent
        ;;
    esac

    case "$rel_in_plans" in
      ""|.*|*/.*) silent ;;
    esac

    need_map=0
    plan_name=${rel_in_plans%%/*}
    plan_dir="$plans_root/$plan_name"
    resolved_file="$plans_root/$rel_in_plans"

    if printf '%s\n' "$rel_in_plans" | grep -Eq '^[^/]+/phase-[0-9][^/]*/F[0-9][^/]*\.md$'; then
      validate_task_header "$resolved_file" "$target_path"
      need_map=1
    elif printf '%s\n' "$rel_in_plans" | grep -Eq '^[^/]+/(phase-[0-9][^/]*/PHASE\.md|plan\.json)$'; then
      need_map=1
    fi

    if [ "$need_map" -eq 1 ]; then
      run_map_if_present "$plan_dir"
    fi
    notify_bridge_refresh "$ws_root"
    ;;
  run_command)
    case "$cmd" in
      *agent_plans/*) ;;
      *) silent ;;
    esac

    cmd_parsed=$(printf '%s\n' "$cmd" | awk '
      {
        s = $0
        sub(/^[ \t]+/, "", s)
        if (s ~ /^(sh|bash|dash|zsh)[ \t]+/) {
          sub(/^(sh|bash|dash|zsh)[ \t]+/, "", s)
        }
        script_path = ""
        rest = ""
        if (substr(s, 1, 1) == "\"") {
          q = index(substr(s, 2), "\"")
          if (q > 0) {
            script_path = substr(s, 2, q - 1)
            rest = substr(s, q + 2)
          }
        } else if (substr(s, 1, 1) == "\047") {
          q = index(substr(s, 2), "\047")
          if (q > 0) {
            script_path = substr(s, 2, q - 1)
            rest = substr(s, q + 2)
          }
        } else {
          if (match(s, /^[^ \t]+/)) {
            script_path = substr(s, 1, RLENGTH)
            rest = substr(s, RLENGTH + 1)
          }
        }
        if (!match(script_path, /\/(task|map)\.sh$/)) exit
        script_name = substr(script_path, RSTART + 1)
        plan_rel = substr(script_path, 1, RSTART - 1)
        sub(/^\.\//, "", plan_rel)
        if (plan_rel !~ /(^|\/)agent_plans\/[^\/]+$/) exit
        if (rest != "" && rest !~ /^[ \t]/) exit
        sub(/^[ \t]+/, "", rest)
        action = ""
        if (script_name == "map.sh") {
          if (rest !~ /(^|[ \t])(--help|-h)([ \t]|$)/) action = "refresh"
        } else if (script_name == "task.sh") {
          verb = rest
          sub(/[ \t].*$/, "", verb)
          if (verb == "cancel" || verb == "reopen") {
            action = "map_and_refresh"
          } else if (verb == "giveup") {
            if (rest ~ /(^|[ \t])--yes([ \t]|$)/) action = "map_and_refresh"
          } else if (verb == "claim" || verb == "close" || verb == "release") {
            action = "refresh"
          }
        }
        if (action != "") printf "%s\n%s\n", action, plan_rel
      }
    ' 2>/dev/null)
    [ -n "$cmd_parsed" ] || silent

    {
      IFS= read -r action
      IFS= read -r plan_rel
    } <<EOF
$cmd_parsed
EOF
    [ -n "$action" ] && [ -n "$plan_rel" ] || silent

    case "$plan_rel" in
      agent_plans/*)
        ws_root=$base_dir
        if [ -n "$base_dir" ]; then
          plan_dir="$base_dir/$plan_rel"
        else
          plan_dir=$plan_rel
        fi
        ;;
      /*agent_plans/*)
        if [ -n "$base_dir" ]; then
          case "$plan_rel" in
            "$base_dir"/agent_plans/*) ;;
            "$base_dir"/*) silent ;;
          esac
        fi
        ws_root=${plan_rel%%/agent_plans/*}
        plan_dir=$plan_rel
        ;;
      *)
        silent
        ;;
    esac

    if [ "$action" = "map_and_refresh" ]; then
      run_map_if_present "$plan_dir"
    fi
    notify_bridge_refresh "$ws_root"
    ;;
  *)
    silent
    ;;
esac

silent
