#!/bin/sh
# Tests tools/claude-cli-version.sh on copies of the two manifests: equal, newer and older pinned
# versions (numeric, not textual: 2.1.1000 is newer than 2.1.325), and a manifest it cannot read.
#
# Usage, from any folder: sh tools/tests/claude-cli-version.sh
# Exits 0 when every case behaves, 1 otherwise.

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
root=$(cd "$here/../.." && pwd) || exit 2
script=$root/tools/claude-cli-version.sh
tmp=$(mktemp -d) || exit 2
trap 'rm -rf "$tmp"' EXIT
trap 'exit 2' HUP INT TERM

failed=0
# fixture <pinned> <engines>: a repository copy with just the two manifests.
fixture() {
  rm -rf "$tmp/repo"
  mkdir -p "$tmp/repo/tools/claude-cli" "$tmp/repo/hosts/claude-mod"
  printf '{\n  "dependencies": {\n    "@anthropic-ai/claude-code": "%s"\n  }\n}\n' "$1" > "$tmp/repo/tools/claude-cli/package.json"
  printf '{\n  "engines": {\n    "claude-code": "%s"\n  }\n}\n' "$2" > "$tmp/repo/hosts/claude-mod/package.json"
}
# expect <label> <exit code> <pinned> <engines>
expect() {
  fixture "$3" "$4"
  sh "$script" "$tmp/repo" > /dev/null 2>&1
  code=$?
  if [ "$code" -ne "$2" ]; then
    printf '%s\n' "FAILED: $1 (exit $code, wanted $2)"
    failed=1
  fi
}

expect "equal versions pass" 0 2.1.325 ">=2.1.325"
expect "newer patch passes" 0 2.1.400 ">=2.1.325"
expect "newer minor passes" 0 2.2.0 ">=2.1.325"
expect "numeric, not textual, comparison" 0 2.1.1000 ">=2.1.325"
expect "older patch fails" 1 2.1.324 ">=2.1.325"
expect "older minor fails" 1 2.0.999 ">=2.1.325"
expect "older major fails" 1 1.9.9 ">=2.1.325"
expect "a range pin is unreadable" 2 "^2.1.325" ">=2.1.325"
expect "a non-minimum engines is unreadable" 2 2.1.325 "2.1.325"

# The real repository agrees.
sh "$script" "$root" > /dev/null 2>&1 || { printf '%s\n' "FAILED: the repository's own versions"; failed=1; }

[ "$failed" -eq 0 ] && printf '%s\n' "claude-cli-version: ok"
exit "$failed"
