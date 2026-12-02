#!/bin/sh
# Antigravity SessionStart hook: injects "plan-relay plugin root: <path>" into the session context
# so skills know the absolute path of the installed plugin without relying on env expansion in SKILL.md,
# and records the active workspace from stdin into $PLUGIN_DATA/workspace.json.

# Read session metadata JSON from stdin.
payload=$(cat 2>/dev/null)

if [ -n "${PLUGIN_DATA-}" ] && [ -n "$payload" ] && command -v jq >/dev/null 2>&1; then
  ws=$(printf '%s\n' "$payload" | jq -r '(.workspacePaths[0]? // null) | select(type == "string" and length > 0)' 2>/dev/null)
  if [ -z "$ws" ] || [ ! -d "$ws" ]; then
    ws=$(printf '%s\n' "$payload" | jq -r '(.cwd? // null) | select(type == "string" and length > 0)' 2>/dev/null)
  fi
  if [ -n "$ws" ] && [ -d "$ws" ]; then
    ws_abs=$(cd -- "$ws" 2>/dev/null && pwd)
    if [ -n "$ws_abs" ]; then
      ws="$ws_abs"
    fi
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
fi

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac

if [ -n "${ANTIGRAVITY_LS_ADDRESS-}" ] && [ -n "${ANTIGRAVITY_CSRF_TOKEN-}" ] && [ -f "$here/bridge-register.sh" ]; then
  if [ -n "${ws-}" ]; then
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

# Escape backslashes and double quotes for valid JSON.
escaped=$(printf '%s' "$root" | sed 's/\\/\\\\/g; s/"/\\"/g')
printf '{"injectSteps":[{"systemMessage":{"systemMessage":"plan-relay plugin root: %s"}}]}\n' "$escaped"
