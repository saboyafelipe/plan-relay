#!/bin/sh
# SessionStart and FileChanged hook of the plan-relay plugin: lets the panel mod see a change in
# agent_plans/ within seconds, even one made by a worker or an editor outside the session.
# - SessionStart answers watchPaths with the folders the panel reads: agent_plans/, each plan
#   (not _trash/ nor a dot folder), its phase-* and notes/, and _ideas/. A folder in watchPaths
#   covers the files inside it, the new ones too. Without agent_plans/ it answers nothing.
# - FileChanged, for a path under agent_plans/, writes a stamp into
#   agent_plans/.plan-relay/changed ("<epoch seconds> <process> <path>"), which the mod reads on
#   a short poll; the folder carries a .gitignore that keeps it out of git. A change in that
#   folder is ignored, so the stamp never stamps itself. When the event is not a plain change of
#   a file (a file or folder added or removed, a folder changed), it answers watchPaths again,
#   because a new plan or phase folder needs watching too.
# Project: CLAUDE_PROJECT_DIR (the agent injects it in the hook), else the payload's cwd.
# Only sh, tr and sed: the event comes from stdin through sed and the JSON is written by hand,
# with each path escaped (backslash and double quotes). Silent on failure; always exits 0.

input=$(cat)
line=$(printf '%s' "$input" | tr '\n\r' '  ')
# field <name>: the string value of a top-level key of the payload, empty when missing
field() { printf '%s' "$line" | sed -n 's/.*"'"$1"'" *: *"\([^"]*\)".*/\1/p'; }

event=$(field hook_event_name)
project=${CLAUDE_PROJECT_DIR:-$(field cwd)}
[ -n "$project" ] || exit 0
project=${project%/}
base="$project/agent_plans"
[ -d "$base" ] || exit 0

# folders: the folders to watch, one per line
folders() {
  printf '%s\n' "$base"
  for d in "$base"/*/; do
    [ -d "$d" ] || continue
    d=${d%/}
    case ${d##*/} in
      _ideas) printf '%s\n' "$d"; continue ;;
      _*) continue ;;
    esac
    printf '%s\n' "$d"
    for s in "$d"/phase-*/ "$d"/notes/; do
      [ -d "$s" ] && printf '%s\n' "${s%/}"
    done
  done
}

# answer <event>: the hook's output with watchPaths
answer() {
  list=$(folders | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/.*/"&"/' | tr '\n' ',')
  printf '{"hookSpecificOutput":{"hookEventName":"%s","watchPaths":[%s]}}\n' "$1" "${list%,}"
}

case $event in
  SessionStart)
    answer SessionStart
    ;;
  FileChanged)
    path=$(field file_path)
    case $path in
      "$base/.plan-relay"|"$base/.plan-relay/"*) exit 0 ;;
      "$base"|"$base/"*) ;;
      *) exit 0 ;;
    esac
    stamps="$base/.plan-relay"
    if [ ! -e "$stamps/.gitignore" ]; then
      mkdir -p "$stamps" 2>/dev/null && printf '*\n' 2>/dev/null > "$stamps/.gitignore"
    fi
    # Written beside and moved over, so the mod never reads half a stamp.
    tmpfile="$stamps/changed.tmp.$$"
    if printf '%s %s %s\n' "$(date +%s)" "$$" "$path" 2>/dev/null > "$tmpfile"; then
      mv -f "$tmpfile" "$stamps/changed" 2>/dev/null || rm -f "$tmpfile" 2>/dev/null
    fi
    if [ "$(field event)" != change ] || [ -d "$path" ]; then answer FileChanged; fi
    ;;
esac
exit 0
