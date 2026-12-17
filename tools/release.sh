#!/bin/sh
# Release by tag: the logic that .github/workflows/release.yml calls, testable here
# (tools/tests/release.sh). Every subcommand except bump first checks the tag with tools/versions.sh --tag.
#
# Usage, from any folder:
#   sh tools/release.sh bump <tag> [--date YYYY-MM-DD]
#                                                 raises every manifest of the tag's package to the tag's
#                                                 version and turns the CHANGELOG's [Unreleased] body into
#                                                 the version's section (date: today, UTC); refuses before
#                                                 writing anything when [Unreleased] is empty or the section
#                                                 already exists
#   sh tools/release.sh info <tag>                key=value lines for GITHUB_OUTPUT: package, version,
#                                                 pre_release (true when the extension's minor is odd) and,
#                                                 for the extension, vsix (the file name vsce package gives)
#   sh tools/release.sh notes <tag>               the body of the version's CHANGELOG section, without the
#                                                 heading; exits 1 when the section is missing or empty
#   sh tools/release.sh github <tag> [asset…]     creates the tag's GitHub Release with the notes, the assets
#                                                 and a SHA256SUMS of the assets; if it already exists, only
#                                                 re-uploads (--clobber), to redo a publication that failed midway
#   sh tools/release.sh stable <tag>              claude-code only, run by the owner after the tag push: moves
#                                                 the claude-code-stable branch to the tag's commit with git push
#                                                 (fast-forward only), creating it the first time
#   sh tools/release.sh verify <tag>              checks what the tag shipped, from outside: the Release has
#                                                 its assets and their SHA256SUMS match; for the extension,
#                                                 Open VSX and the Marketplace serve the version (retried while
#                                                 the stores index it); for the Claude Code plugin,
#                                                 claude-code-stable is at the tag and, with CLAUDE set, both
#                                                 plugins install the version from it in an empty HOME
#   --root <folder>, before the subcommand, changes the root (the suites use it on a copy)
# Exits 0 on success, 1 when the tag does not match or something is missing, 2 without jq.
#
# Where the notes come from: the extension, from hosts/vscode/CHANGELOG.md (section "## [X.Y.Z]", the
# one the store shows); the plugins, from the root CHANGELOG.md (sections "## [claude-code-vX.Y.Z]" and
# "## [antigravity-vX.Y.Z]").
# Pre-release: an odd minor on the extension (0.1.x, 0.3.x) ships as a pre-release on both stores
# and on the GitHub Release; an even minor ships as a regular release. The plugins have no pre-release.
#
# stable reads RELEASE_REMOTE (the git remote; default origin). verify reads GITHUB_REPOSITORY
# (owner/repo; default the public repository), CLAUDE (a claude CLI for the install check; skipped when empty), VSCE (the vsce to run;
# default vsce on the PATH), VERIFY_ATTEMPTS (default 20) and VERIFY_WAIT (seconds between attempts,
# default 30).

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
versions="$here/versions.sh"

fail() { printf 'release.sh: %s\n' "$1" >&2; exit 1; }

root=
if [ "${1-}" = --root ]; then
  [ -n "${2-}" ] || fail "--root needs a folder"
  root=$2; shift 2
fi
[ -n "$root" ] || root=$(git -C "$here" rev-parse --show-toplevel 2>/dev/null) || root=$(cd "$here/.." && pwd)

mode=${1-}
[ -n "$mode" ] || fail "usage: sh tools/release.sh [--root <folder>] bump|info|notes|github|stable|verify <tag> [asset…]"
tag=${2-}
[ -n "$tag" ] || fail "$mode needs a tag (<package>-v<X.Y.Z>)"
shift 2
command -v jq >/dev/null 2>&1 || { echo "release.sh: jq not found" >&2; exit 2; }

package=${tag%-v*}
version=${tag##*-v}
if [ "$mode" = bump ]; then
  # The tag does not match the manifests yet: only its form and its package are checked here.
  if [ "$package" = "$tag" ] || ! printf '%s\n' "$version" | grep -q '^[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*$' \
    || ! sh "$versions" --manifests | cut -f1 | grep -q -x -F -- "$package"; then
    fail "the tag $tag is not of the form <package>-v<X.Y.Z> with a known package"
  fi
else
  # Checks the tag; versions.sh says what diverges. From here on, package and version are right.
  sh "$versions" --root "$root" --tag "$tag" >/dev/null || exit $?
fi

pre_release=false
case "$package" in
  vscode)
    minor=${version#*.}; minor=${minor%%.*}
    [ $((minor % 2)) -eq 1 ] && pre_release=true
    changelog=hosts/vscode/CHANGELOG.md section=$version title="Plan Relay for VS Code $version" ;;
  claude-code)
    changelog=CHANGELOG.md section=$tag title="Plan Relay for Claude Code $version" ;;
  antigravity)
    changelog=CHANGELOG.md section=$tag title="Plan Relay for Antigravity $version" ;;
  *) fail "the package $package has no release defined" ;;
esac

# The release assets of each package, by file name (SHA256SUMS comes with any of them).
assets=
case "$package" in
  vscode) assets="plan-relay-$version.vsix" ;;
  antigravity) assets="plan-relay-antigravity-$version.tar.gz" ;;
esac

repo_flag() { [ -z "${GITHUB_REPOSITORY-}" ] || printf '%s\n' --repo "$GITHUB_REPOSITORY"; }
# The repository the API calls and the install check use: the workflow's, or the public one.
repository=${GITHUB_REPOSITORY:-saboyafelipe/plan-relay}
# The branch the Claude Code marketplace is added at (README, the VS Code extension's default source).
stable=claude-code-stable

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}

# notes: the body of the "## [<section>]" section (with or without " - date" after it), up to the
# next "## ", without the blank lines at the ends.
notes() {
  [ -f "$root/$changelog" ] || fail "$changelog is missing"
  body=$(awk -v s="## [$section]" '
    index($0, "## ") == 1 { if (inside) exit; if (index($0, s) == 1) { inside = 1; next } }
    inside { lines[++n] = $0 }
    END {
      i = 1; while (i <= n && lines[i] ~ /^[ \t]*$/) i++
      f = n; while (f >= i && lines[f] ~ /^[ \t]*$/) f--
      for (k = i; k <= f; k++) print lines[k]
    }' "$root/$changelog")
  [ -n "$body" ] || fail "$changelog has no \"## [$section]\" section, or it is empty"
  printf '%s\n' "$body"
}

# bump: every check first, then the writes, so a refusal leaves the tree as it was.
bump() {
  date=$(date -u +%Y-%m-%d)
  if [ "${1-}" = --date ]; then
    [ -n "${2-}" ] || fail "--date needs YYYY-MM-DD"
    printf '%s\n' "$2" | grep -q '^[0-9]\{4\}-[0-9][0-9]-[0-9][0-9]$' || fail "the date $2 is not YYYY-MM-DD"
    date=$2
  fi
  current=$(sh "$versions" --root "$root" --version "$package") || exit 1
  [ "$current" != "$version" ] || fail "the package $package is already at $version"
  [ -f "$root/$changelog" ] || fail "$changelog is missing"
  grep -q -x -F '## [Unreleased]' "$root/$changelog" || fail "$changelog has no \"## [Unreleased]\" section"
  if grep -q -F "## [$section]" "$root/$changelog"; then fail "$changelog already has a \"## [$section]\" section"; fi
  unreleased=$(awk '
    index($0, "## ") == 1 { if (inside) exit; if ($0 == "## [Unreleased]") { inside = 1; next } }
    inside && $0 !~ /^[ \t]*$/ { print }' "$root/$changelog")
  [ -n "$unreleased" ] || fail "the [Unreleased] section of $changelog is empty: nothing to release"

  work=$(mktemp -d) || exit 1
  trap 'rm -rf "$work"' EXIT
  n=0
  sh "$versions" --manifests | while IFS="$(printf '\t')" read -r p file filter; do
    [ "$p" = "$package" ] || continue
    n=$((n + 1))
    jq --indent 2 "($filter) = \"$version\"" "$root/$file" > "$work/$n.json" || exit 1
    # jq writes a final newline; keep the file's own, so the diff is only the version.
    cat "$work/$n.json" > "$root/$file" || exit 1
  done || fail "could not write the manifests of $package"
  awk -v s="## [$section] - $date" '
    $0 == "## [Unreleased]" && !done { print; print ""; print s; done = 1; skip = 1; next }
    skip && $0 ~ /^[ \t]*$/ { next }
    skip { print ""; skip = 0 }
    { print }' "$root/$changelog" > "$work/changelog" || fail "could not read $changelog"
  cat "$work/changelog" > "$root/$changelog" || fail "could not write $changelog"
  sh "$versions" --root "$root" --tag "$tag" >/dev/null || exit 1
  printf '%s: %s -> %s, %s has "## [%s] - %s"\n' "$package" "$current" "$version" "$changelog" "$section" "$date"
  case "$package" in
    claude-code) printf '%s\n' "Next: sh tools/build.sh (the dist/ copies), then review the CHANGELOG section." ;;
    vscode) printf '%s\n' "Next: add the [$tag] summary section to the root CHANGELOG.md, then review both." ;;
    *) printf '%s\n' "Next: review the CHANGELOG section; entries of another package go back to [Unreleased]." ;;
  esac
}

# retry <label> <command…>: runs the command until it succeeds, VERIFY_ATTEMPTS times, VERIFY_WAIT apart.
retry() {
  label=$1; shift
  attempts=${VERIFY_ATTEMPTS:-20} i=1
  while :; do
    if "$@"; then printf 'release.sh: %s: ok\n' "$label"; return 0; fi
    [ "$i" -lt "$attempts" ] || { printf 'release.sh: %s: not yet after %s attempts\n' "$label" "$attempts" >&2; return 1; }
    i=$((i + 1))
    sleep "${VERIFY_WAIT:-30}"
  done
}

openvsx_has() {
  curl -fsS "https://open-vsx.org/api/$publisher/$name/$version" 2>/dev/null \
    | jq -e --arg v "$version" '.version == $v' >/dev/null 2>&1
}
marketplace_has() {
  "${VSCE:-vsce}" show "$publisher.$name" --json 2>/dev/null \
    | jq -e --arg v "$version" 'any(.versions[]?; .version == $v)' >/dev/null 2>&1
}

verify() {
  rc=0
  # The Release and its assets, downloaded and checked against the SHA256SUMS it carries.
  # shellcheck disable=SC2046 # repo_flag prints zero or two words
  if ! gh release view "$tag" $(repo_flag) >/dev/null 2>&1; then
    printf 'release.sh: the GitHub Release %s does not exist\n' "$tag" >&2; return 1
  fi
  printf 'release.sh: GitHub Release %s: ok\n' "$tag"
  if [ -n "$assets" ]; then
    work=$(mktemp -d) || exit 1
    trap 'rm -rf "$work"' EXIT
    # shellcheck disable=SC2046
    if ! gh release download "$tag" $(repo_flag) --dir "$work" --pattern "$assets" --pattern SHA256SUMS >/dev/null 2>&1; then
      printf 'release.sh: could not download %s and SHA256SUMS from %s\n' "$assets" "$tag" >&2; return 1
    fi
    if [ ! -f "$work/SHA256SUMS" ] || ! (cd "$work" && grep -F "  $assets" SHA256SUMS | sha256 -c - >/dev/null 2>&1); then
      printf 'release.sh: %s does not match the SHA256SUMS of %s\n' "$assets" "$tag" >&2; return 1
    fi
    printf 'release.sh: %s matches SHA256SUMS: ok\n' "$assets"
  fi
  case "$package" in
    vscode)
      publisher=$(jq -r .publisher "$root/hosts/vscode/package.json")
      name=$(jq -r .name "$root/hosts/vscode/package.json")
      retry "Open VSX serves $publisher.$name $version" openvsx_has || rc=1
      retry "the Marketplace serves $publisher.$name $version" marketplace_has || rc=1 ;;
    claude-code)
      # The owner moves the branch after the tag (stable): wait for it as for the stores.
      if ! retry "$stable is at $tag" stable_at_tag; then
        printf 'release.sh: %s is at %s, not at %s (%s); run: sh tools/release.sh stable %s\n' \
          "$stable" "${stable_sha:-nothing}" "$tag" "${tag_sha:-?}" "$tag" >&2
        rc=1
      fi
      # A real install from the stable branch, in an empty HOME, when a claude CLI is given.
      if [ -n "${CLAUDE-}" ]; then
        home=$(mktemp -d) || exit 1
        if ! HOME=$home "$CLAUDE" plugin marketplace add "$repository#$stable" --scope user >/dev/null 2>&1; then
          printf 'release.sh: claude plugin marketplace add %s#%s failed\n' "$repository" "$stable" >&2; rc=1
        else for plugin in plan-relay plan-relay-pt-br; do
          HOME=$home "$CLAUDE" plugin install "$plugin@plan-relay" --scope user >/dev/null 2>&1
          got=$(HOME=$home "$CLAUDE" plugin list --json 2>/dev/null | jq -r --arg id "$plugin@plan-relay" '.[] | select(.id == $id) | .version')
          if [ "$got" = "$version" ]; then printf 'release.sh: %s@plan-relay installs %s: ok\n' "$plugin" "$version"
          else printf 'release.sh: %s@plan-relay installs %s, not %s\n' "$plugin" "${got:-nothing}" "$version" >&2; rc=1; fi
        done; fi
        rm -rf "$home"
      fi ;;
  esac
  return "$rc"
}

# commit_of <refs/heads/x | refs/tags/x>: the commit a ref points to on GitHub (an annotated tag is peeled), or nothing.
commit_of() {
  gh api "repos/$repository/commits/$1" --jq .sha 2>/dev/null
}

# stable_at_tag: claude-code-stable and the tag point to the same commit on GitHub.
stable_at_tag() {
  tag_sha=$(commit_of "refs/tags/$tag") stable_sha=$(commit_of "refs/heads/$stable")
  [ -n "$tag_sha" ] && [ "$tag_sha" = "$stable_sha" ]
}

# stable: moves the Claude Code marketplace branch to the tag's commit with a plain git push (never
# --force, so only a fast-forward goes through); creates it when it does not exist. Users add the
# marketplace at this branch (owner/repo#claude-code-stable), so they install what the last claude-code
# tag shipped, never the unreleased dist/ of main. The owner runs it after pushing the tag: the tag's
# commits change .github/workflows/, and a workflow token can never move a ref over such commits.
stable() {
  [ "$package" = claude-code ] || fail "stable only applies to claude-code tags"
  remote=${RELEASE_REMOTE:-origin}
  git -C "$root" fetch -q "$remote" "refs/tags/$tag:refs/tags/$tag" 2>/dev/null || true
  sha=$(git -C "$root" rev-parse -q --verify "refs/tags/$tag^{commit}") || fail "the tag $tag does not exist here or on $remote"
  git -C "$root" push -q "$remote" "$sha:refs/heads/$stable" || fail "could not move $stable to $tag on $remote (not a fast-forward?)"
  printf 'release.sh: %s -> %s (%s)\n' "$stable" "$tag" "$sha"
}

case "$mode" in
  bump)
    bump "$@" ;;
  info)
    printf 'package=%s\nversion=%s\npre_release=%s\n' "$package" "$version" "$pre_release"
    [ "$package" = vscode ] && printf 'vsix=%s\n' "plan-relay-$version.vsix"
    [ "$package" = antigravity ] && printf 'tarball=%s\n' "plan-relay-antigravity-$version.tar.gz"
    exit 0 ;;
  notes)
    notes ;;
  github)
    for asset in "$@"; do
      [ -z "$asset" ] || [ -f "$asset" ] || fail "the asset $asset does not exist"
    done
    work=$(mktemp -d) || exit 1
    trap 'rm -rf "$work"' EXIT
    notes > "$work/notes" || exit 1
    # Empty assets (the plugin passes "") are dropped from the list.
    for asset in "$@"; do shift; [ -z "$asset" ] || set -- "$@" "$asset"; done
    # SHA256SUMS, by file name, as `sha256sum -c` reads it after a download to one folder.
    if [ "$#" -gt 0 ]; then
      for asset in "$@"; do
        (cd "$(dirname "$asset")" && sha256 "$(basename "$asset")") || exit 1
      done > "$work/SHA256SUMS"
      set -- "$@" "$work/SHA256SUMS"
    fi
    # shellcheck disable=SC2046
    if gh release view "$tag" $(repo_flag) >/dev/null 2>&1; then
      printf 'release.sh: the release %s already exists; only the assets are uploaded again\n' "$tag"
      # shellcheck disable=SC2046
      [ "$#" -eq 0 ] || gh release upload "$tag" "$@" --clobber $(repo_flag)
    else
      [ "$pre_release" = true ] && set -- "$@" --prerelease
      # shellcheck disable=SC2046
      gh release create "$tag" "$@" $(repo_flag) --verify-tag --title "$title" --notes-file "$work/notes"
    fi ;;
  stable)
    stable ;;
  verify)
    verify ;;
  *)
    fail "unknown subcommand: $mode (bump, info, notes, github, stable or verify)" ;;
esac
