#!/bin/sh
# Delivers ANTIGRAVITY_LS_ADDRESS, ANTIGRAVITY_CSRF_TOKEN, and ANTIGRAVITY_PROJECT_ID
# over the in-memory FIFO IPC bridge when the plan-relay MCP server is listening.
# Supports --hook for Antigravity PreInvocation (reads stdin JSON, emits {} on stdout,
# and throttles redundant invocations unless credentials, workspace, or live pipes change).
# Never prints secrets or writes tokens to regular files; exits 0 quietly on no-op.

hook_mode=0
explicit_ws=""
while [ $# -gt 0 ]; do
  case "$1" in
    --hook)
      hook_mode=1
      shift
      ;;
    --workspace)
      if [ $# -ge 2 ]; then
        explicit_ws=$2
        shift 2
      else
        shift
      fi
      ;;
    --workspace=*)
      explicit_ws=${1#--workspace=}
      shift
      ;;
    *)
      shift
      ;;
  esac
done

finish() {
  if [ "$hook_mode" -eq 1 ]; then
    printf '{}\n'
  fi
  exit 0
}

payload=""
if [ "$hook_mode" -eq 1 ]; then
  payload=$(cat 2>/dev/null)
fi

[ -n "${ANTIGRAVITY_LS_ADDRESS-}" ] && [ -n "${ANTIGRAVITY_CSRF_TOKEN-}" ] || finish
case "$ANTIGRAVITY_LS_ADDRESS" in \$\{*) finish ;; esac
case "$ANTIGRAVITY_CSRF_TOKEN" in \$\{*) finish ;; esac

bridge_dir=${PLAN_RELAY_BRIDGE_DIR-}
if [ -z "$bridge_dir" ]; then
  uid=$(id -u 2>/dev/null || printf 'user')
  bridge_dir="/tmp/plan-relay-$uid"
fi
[ -d "$bridge_dir" ] && [ ! -L "$bridge_dir" ] || finish

has_pipe=0
pipe_sig=""
for p in "$bridge_dir"/bridge-*.pipe; do
  if [ -p "$p" ] && [ ! -L "$p" ]; then
    has_pipe=1
    # shellcheck disable=SC2012 # ls -id is POSIX for reading FIFO inode portably across macOS and Linux
    inode=$(ls -id "$p" 2>/dev/null | awk 'NR==1{print $1}')
    pipe_sig="$pipe_sig:${p##*/}:$inode"
  fi
done
[ "$has_pipe" -eq 1 ] || finish

ws="$explicit_ws"
if [ -z "$ws" ] && [ -n "$payload" ] && command -v jq >/dev/null 2>&1; then
  ws=$(printf '%s\n' "$payload" | jq -r '(.workspacePaths[0]? // null) | select(type == "string" and length > 0)' 2>/dev/null)
  if [ -z "$ws" ] || [ ! -d "$ws" ]; then
    ws=$(printf '%s\n' "$payload" | jq -r '(.cwd? // null) | select(type == "string" and length > 0)' 2>/dev/null)
  fi
fi

cache_file="$bridge_dir/.register-cache"
cred_sig=""
if command -v cksum >/dev/null 2>&1 && command -v awk >/dev/null 2>&1; then
  ws_key=${ws:-$PWD}
  cred_sig=$(printf '%s\n%s\n%s\n%s\n' \
    "$ANTIGRAVITY_LS_ADDRESS" \
    "$ANTIGRAVITY_CSRF_TOKEN" \
    "${ANTIGRAVITY_PROJECT_ID-}" \
    "$ws_key" | cksum 2>/dev/null | awk 'NR==1{print $1 "-" $2}')
fi

if [ "$hook_mode" -eq 1 ] && [ -n "$cred_sig" ] && [ -f "$cache_file" ] && [ ! -L "$cache_file" ]; then
  if grep -qxF "$cred_sig $pipe_sig" "$cache_file" 2>/dev/null; then
    finish
  fi
fi

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
helper="$here/bridge-register.mjs"
[ -f "$helper" ] || finish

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
[ -n "$node_bin" ] || finish

reg_rc=1
if [ -n "$ws" ]; then
  "$node_bin" "$helper" --workspace "$ws" >/dev/null 2>&1
  reg_rc=$?
elif [ "$hook_mode" -eq 1 ] && [ -n "$payload" ]; then
  printf '%s' "$payload" | "$node_bin" "$helper" --stdin-workspace >/dev/null 2>&1
  reg_rc=$?
else
  "$node_bin" "$helper" >/dev/null 2>&1
  reg_rc=$?
fi

if [ "$reg_rc" -eq 0 ] && [ -n "$cred_sig" ] && [ ! -L "$cache_file" ]; then
  tmp_cache="$bridge_dir/.register-cache.tmp.$$"
  if [ ! -L "$tmp_cache" ]; then
    if {
      if [ -f "$cache_file" ]; then
        grep -v "^$cred_sig " "$cache_file" 2>/dev/null | tail -n 15
      fi
      printf '%s %s\n' "$cred_sig" "$pipe_sig"
    } > "$tmp_cache" 2>/dev/null; then
      mv -f "$tmp_cache" "$cache_file" 2>/dev/null || rm -f "$tmp_cache" 2>/dev/null
    else
      rm -f "$tmp_cache" 2>/dev/null
    fi
  fi
fi

finish
