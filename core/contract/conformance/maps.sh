#!/bin/sh
# Map cases of contract 1 (core/contract/contract.md, "map.sh checks"): runs a map.sh against each case
# in maps/ and compares its exit code and stderr with the expected.
#
# Usage: sh core/contract/conformance/maps.sh <map.sh> [case…]
#   case…  only these cases (folder names in maps/); with none, all of them
#
# Each case is a folder maps/<case>/ with:
#   agent_plans/<plan>/…  a single plan, without the scripts; plan.json has "language": "x-test"
#   exit                  the expected exit code: 0 or 1
#   stderr                optional: the expected stderr; without it, stderr must be empty
#   since                 the lowest scripts version that implements the case; a map.sh with a lower
#                         stamp skips the case (and says so), one without a stamp runs them all
# map.sh is copied into the plan folder of a throwaway copy of the case and runs from there, under
# LC_ALL=C. Stderr is compared without the trailing line feed on either side; MAP.md and stdout are
# for people and are not compared.
# Exits 0 when every case that ran matches (also when all were skipped), 1 when any diverges, 2 on
# wrong usage.

usage() { echo "Usage: sh maps.sh <map.sh> [case…]" >&2; exit 2; }

target=${1-}
if [ -z "$target" ] || [ ! -f "$target" ]; then usage; fi
shift

LC_ALL=C
export LC_ALL

here=$(cd "$(dirname "$0")" && pwd) || exit 2
tmp=$(mktemp -d) || exit 2
trap 'rm -rf "$tmp"' EXIT

stamp=$(sed -n 's/^# scripts_version: \([0-9][0-9]*\)$/\1/p' "$target" | head -1)

found=0
n=0
failures=0
skipped=0
for dir in "$here"/maps/*/; do
  [ -d "$dir" ] || continue
  cname=$(basename "$dir")
  if [ $# -gt 0 ]; then
    wanted=0
    for c in "$@"; do [ "$c" = "$cname" ] && wanted=1; done
    [ "$wanted" = 1 ] || continue
  fi
  found=$((found + 1))
  if [ -n "$stamp" ] && [ -f "$dir/since" ] && [ "$stamp" -lt "$(cat "$dir/since")" ]; then
    echo "  skip  $cname (since $(cat "$dir/since"), map.sh with stamp $stamp)"
    skipped=$((skipped + 1))
    continue
  fi
  n=$((n + 1))
  rm -rf "$tmp/case"
  mkdir "$tmp/case" || exit 2
  cp -R "$dir/agent_plans" "$tmp/case/" || exit 2
  plan=""
  for p in "$tmp"/case/agent_plans/*/; do plan=${p%/}; done
  cp "$target" "$plan/map.sh" || exit 2
  sh "$plan/map.sh" > "$tmp/stdout" 2> "$tmp/stderr"
  rc=$?
  ok=1
  expected=$(cat "$dir/exit")
  if [ "$rc" != "$expected" ]; then echo "  FAIL  $cname: exited with $rc, expected $expected"; ok=0; fi
  want=""
  [ ! -f "$dir/stderr" ] || want=$(cat "$dir/stderr")
  if [ "$(cat "$tmp/stderr")" != "$want" ]; then
    echo "  FAIL  $cname: stderr differs (--- expected, +++ got)"
    printf '%s\n' "$want" > "$tmp/want"
    diff -u "$tmp/want" "$tmp/stderr" | sed 's/^/        /'
    ok=0
  fi
  if [ "$ok" = 1 ]; then echo "  ok    $cname"; else failures=$((failures + 1)); fi
done

[ "$found" -gt 0 ] || { echo "maps.sh: no case found" >&2; exit 2; }
skip_note=""
[ "$skipped" -eq 0 ] || skip_note=" ($skipped skipped by since)"
if [ "$failures" -eq 0 ]; then echo "maps: $n case(s), all good$skip_note"; else echo "maps: $failures of $n case(s) diverge$skip_note"; exit 1; fi
