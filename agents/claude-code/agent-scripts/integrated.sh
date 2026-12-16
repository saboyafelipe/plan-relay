#!/bin/sh
# Keeps a task file true to the plan branch after the autopilot integrated the task's commits
# from its worktree (shared-workspace run). The workflow's integration agent runs it; nobody
# edits the task by hand.
# Usage: sh integrated.sh commit <root> <task-file> <old-hash> [<new-hash>]
#          Right after `git -C <root> cherry-pick <old-hash>` exited 0: every abbreviation of
#          <old-hash> (7 characters or more) cited under `## Log` becomes the same-length
#          abbreviation of the new commit: <new-hash>, or the HEAD of <root> without it. Does
#          nothing when the new commit is not that pick (another subject line) or when the log
#          does not cite the hash.
#        sh integrated.sh checked <task-file>
#          After the checks that only run in the root passed: every `- [ ]` under `## Done when`
#          becomes `- [x]`.
# Exits 0 when there was nothing to change; 1 on a usage error or a file it cannot read or write.
# Prints one line saying what it changed, in English (the agent copies it, nobody translates it).

usage() {
  printf '%s\n' "Usage: sh integrated.sh commit <root> <task-file> <old-hash> [<new-hash>] | checked <task-file>" >&2
  exit 1
}

# rewrite <task-file> <awk program> [awk -v assignments…]: runs the program over the file and
# replaces it only when the text changed. Prints the number of changes the program reports on
# its last line ("#changes <n>"), which never reaches the file.
rewrite() {
  file=$1
  program=$2
  shift 2
  [ -f "$file" ] && [ -r "$file" ] && [ -w "$file" ] || { printf '%s\n' "integrated.sh: cannot read or write $file" >&2; exit 1; }
  out=$(mktemp "${TMPDIR:-/tmp}/integrated.XXXXXX") || exit 1
  if ! awk "$@" "$program" "$file" > "$out"; then
    rm -f "$out"
    printf '%s\n' "integrated.sh: could not rewrite $file" >&2
    exit 1
  fi
  changes=$(sed -n '$p' "$out")
  changes=${changes#\#changes }
  sed '$d' "$out" > "$out.new" && rm -f "$out"
  if [ "$changes" != "0" ]; then
    cat "$out.new" > "$file" || { rm -f "$out.new"; exit 1; }
  fi
  rm -f "$out.new"
}

[ $# -ge 1 ] || usage
verb=$1
shift

case "$verb" in
  commit)
    [ $# -eq 3 ] || [ $# -eq 4 ] || usage
    root=$1
    file=$2
    old=$3
    new=${4:-HEAD}
    # The whole old hash: the log may cite a longer abbreviation than the one given.
    old_full=$(git -C "$root" rev-parse --verify --quiet "$old^{commit}") || { printf '%s\n' "integrated.sh: $old is not a commit of $root; nothing changed"; exit 0; }
    new_full=$(git -C "$root" rev-parse --verify --quiet "$new^{commit}") || { printf '%s\n' "integrated.sh: $new is not a commit of $root; nothing changed"; exit 0; }
    if [ "$old_full" = "$new_full" ]; then
      printf '%s\n' "integrated.sh: $old and $new are the same commit; nothing changed"
      exit 0
    fi
    if [ "$(git -C "$root" log -1 --format=%s "$old_full")" != "$(git -C "$root" log -1 --format=%s "$new_full")" ]; then
      printf '%s\n' "integrated.sh: $new is not the pick of $old in $root; nothing changed"
      exit 0
    fi
    # shellcheck disable=SC2016 # an awk program, not shell expansion
    rewrite "$file" '
      function hex(c) { return index("0123456789abcdef", c) > 0 }
      function word(c) { return c ~ /[0-9A-Za-z]/ }
      /^## / { in_log = ($0 ~ /^## Log[ \t]*$/) }
      {
        if (!in_log) { print; next }
        line = $0; out = ""; n = length(line); i = 1
        while (i <= n) {
          c = substr(line, i, 1)
          if (!hex(c) || (i > 1 && word(substr(line, i - 1, 1)))) { out = out c; i++; continue }
          j = i
          while (j <= n && hex(substr(line, j, 1))) j++
          token = substr(line, i, j - i)
          if (length(token) >= 7 && (j > n || !word(substr(line, j, 1))) && substr(old, 1, length(token)) == token) {
            out = out substr(new, 1, length(token)); changes++
          } else {
            out = out token
          }
          i = j
        }
        print out
      }
      END { print "#changes " changes + 0 }
    ' -v old="$old_full" -v new="$new_full"
    printf '%s\n' "integrated.sh: $changes citation(s) of $(printf '%s' "$old_full" | cut -c1-7) now $(printf '%s' "$new_full" | cut -c1-7) in $file"
    ;;
  checked)
    [ $# -eq 1 ] || usage
    file=$1
    # shellcheck disable=SC2016 # an awk program, not shell expansion
    rewrite "$file" '
      /^## / { in_done = ($0 ~ /^## Done when[ \t]*$/) }
      in_done && substr($0, 1, 5) == "- [ ]" { $0 = "- [x]" substr($0, 6); changes++ }
      { print }
      END { print "#changes " changes + 0 }
    '
    printf '%s\n' "integrated.sh: $changes item(s) of Done when marked in $file"
    ;;
  *)
    usage
    ;;
esac
