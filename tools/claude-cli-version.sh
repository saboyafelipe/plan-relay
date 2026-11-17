#!/bin/sh
# Fails when the Claude Code pinned for CI (tools/claude-cli/package.json) is older than the minimum
# the mod declares (engines["claude-code"] in hosts/claude-mod/package.json). The pinned CLI is the
# contract the mod is validated against (claude plugin validate and claude plugin test), so it must
# not lag behind the version the mod promises to support.
#
# Usage: sh tools/claude-cli-version.sh [<repository folder>]
# Exits 0 when pinned >= minimum, 1 when it is older, 2 when a version cannot be read.

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
root=$1
[ -n "$root" ] || root=$(cd "$here/.." && pwd) || exit 2

# field <file> <sed expression>: the first version (digits and dots) the expression captures.
pinned=$(sed -n 's/^.*"@anthropic-ai\/claude-code"[ \t]*:[ \t]*"\([0-9][0-9.]*\)".*$/\1/p' "$root/tools/claude-cli/package.json" 2>/dev/null)
minimum=$(sed -n 's/^.*"claude-code"[ \t]*:[ \t]*">=[ \t]*\([0-9][0-9.]*\)".*$/\1/p' "$root/hosts/claude-mod/package.json" 2>/dev/null)
[ -n "$pinned" ] || { printf '%s\n' "claude-cli-version.sh: no exact @anthropic-ai/claude-code version in tools/claude-cli/package.json" >&2; exit 2; }
[ -n "$minimum" ] || { printf '%s\n' "claude-cli-version.sh: no engines[\"claude-code\"] \">=x.y.z\" in hosts/claude-mod/package.json" >&2; exit 2; }

# older <a> <b>: true when version a is lower than version b, comparing numerically field by field.
older() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    na = split(a, x, "."); nb = split(b, y, "."); n = na > nb ? na : nb
    for (i = 1; i <= n; i++) {
      if (x[i] + 0 < y[i] + 0) exit 0
      if (x[i] + 0 > y[i] + 0) exit 1
    }
    exit 1
  }'
}

if older "$pinned" "$minimum"; then
  printf '%s\n' "claude-cli-version.sh: tools/claude-cli pins $pinned, older than engines[\"claude-code\"] >=$minimum of hosts/claude-mod" >&2
  exit 1
fi
printf '%s\n' "claude-cli-version.sh: pinned $pinned >= minimum $minimum"
