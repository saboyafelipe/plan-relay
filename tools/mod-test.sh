#!/bin/sh
# Runs the Claude Code mod kit tests (hosts/claude-mod/kit/*.test.ts) with `claude plugin test`.
# The tests need a plugin folder with the mod, so the script copies dist/claude-code-en/ and the kit into a temporary
# folder and runs the command there: the kit never lands in dist/, and vitest never sees it.
#
# Usage, from any folder: sh tools/mod-test.sh
# The Claude Code is the one pinned in tools/claude-cli/ (npm ci --ignore-scripts --prefix tools/claude-cli), as the
# plugin-validate job uses it: the native binary of the platform, because the wrapper is not linked after
# --ignore-scripts. A `claude` on the PATH is used when that one is missing (the CI job puts the native binary there).
# Exits with the code of `claude plugin test`; 2 when there is no Claude Code or no package to copy.

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
root=$(cd "$here/.." && pwd) || exit 2
package="$root/dist/claude-code-en"
kit="$root/hosts/claude-mod/kit"
[ -f "$package/hooks/hooks.json" ] || { printf '%s\n' "mod-test.sh: dist/claude-code-en/ is missing; run sh tools/build.sh" >&2; exit 2; }
[ -d "$kit" ] || { printf '%s\n' "mod-test.sh: hosts/claude-mod/kit/ is missing" >&2; exit 2; }

claude=
for candidate in "$root"/tools/claude-cli/node_modules/@anthropic-ai/claude-code-*/claude; do
  [ -x "$candidate" ] && claude=$candidate
done
if [ -z "$claude" ]; then
  claude=$(command -v claude) || { printf '%s\n' "mod-test.sh: no Claude Code; run npm ci --ignore-scripts --prefix tools/claude-cli" >&2; exit 2; }
fi

tmp=$(mktemp -d) || exit 2
trap 'rm -rf "$tmp"' EXIT
trap 'exit 2' HUP INT TERM
cp -R "$package/." "$tmp/" || exit 2
mkdir "$tmp/kit" && cp "$kit"/*.test.ts "$tmp/kit/" || exit 2
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 "$claude" plugin test "$tmp"
