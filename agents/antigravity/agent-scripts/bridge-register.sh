#!/bin/sh
# Delivers ANTIGRAVITY_LS_ADDRESS, ANTIGRAVITY_CSRF_TOKEN, and ANTIGRAVITY_PROJECT_ID
# over the in-memory FIFO IPC bridge when the plan-relay MCP server is listening.
# Never prints secrets or writes tokens to regular files; exits 0 quietly on no-op.

[ -n "${ANTIGRAVITY_LS_ADDRESS-}" ] && [ -n "${ANTIGRAVITY_CSRF_TOKEN-}" ] || exit 0

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
helper="$here/bridge-register.mjs"
[ -f "$helper" ] || exit 0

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
[ -n "$node_bin" ] || exit 0

"$node_bin" "$helper" "$@" >/dev/null 2>&1 || true
exit 0
