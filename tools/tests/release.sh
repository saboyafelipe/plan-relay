#!/bin/sh
# Proves tools/release.sh: `info` for a tag of each package (pre-release by an odd minor only on
# the extension), `notes` taken from the CHANGELOG (middle section, last section, missing version,
# empty section), `github` with a fake gh (creates the release with a SHA256SUMS, or only re-uploads
# when it already exists), `bump` (manifests and CHANGELOG, refusals that write nothing), `stable`
# against a local bare remote, `verify` with a fake gh, curl and vsce, and the refused tags (wrong version, malformed). Runs on
# a copy of the manifests.
# Usage, from any folder: sh tools/tests/release.sh
# Exits 0 with "all good" when everything passes; needs jq.

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
here=$(cd "$here" && pwd) || exit 2
root=$(dirname "$(dirname "$here")")
script="$root/tools/release.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/lib.sh"
suite_start tools/tests/release.sh 120 jq

if [ ! -f "$script" ]; then ko "tools/release.sh exists"; suite_end; fi

r="$tmp/r"

# The copy: the manifests of tools/versions.sh, versions.sh itself and sample CHANGELOGs.
sh "$root/tools/versions.sh" --manifests | cut -f2 | sort -u | while IFS= read -r f; do
  mkdir -p "$r/$(dirname "$f")" && cp "$root/$f" "$r/$f" || exit 2
done
mkdir -p "$r/tools" && cp "$root/tools/versions.sh" "$r/tools/versions.sh" || exit 2

# set_version <package> <X.Y.Z>: puts the version in every manifest of the package, on the copy.
set_version() {
  sh "$root/tools/versions.sh" --manifests | while IFS="$(printf '\t')" read -r p f filter; do
    [ "$p" = "$1" ] || continue
    jq "($filter) = \"$2\"" "$r/$f" > "$tmp/new.json" && mv "$tmp/new.json" "$r/$f" || exit 2
  done
}
set_version vscode 0.3.0
set_version claude-code 0.2.0
set_version antigravity 0.2.0

cat > "$r/hosts/vscode/CHANGELOG.md" <<'EOF'
# Changelog

Texto de abertura.

## [Unreleased]

- Nothing yet.

## [0.3.0] - 2026-12-01

### Adicionado

- Painel novo.

## [0.2.0] - 2026-11-20

- Seção do meio, sem subtítulo.

## [0.1.0]

- A última seção do arquivo.
- Segunda linha.
EOF
cat > "$r/CHANGELOG.md" <<'EOF'
# Changelog

## [Unreleased]

## [claude-code-v0.2.0] - 2026-12-01

### Adicionado

- Skill nova.

## [antigravity-v0.2.0] - 2026-12-02

### Added

- Antigravity MCP App host and plugin bundle.

## [vscode-v0.3.0] - 2026-12-01

- Ver hosts/vscode/CHANGELOG.md.

## [claude-code-v0.1.0]

EOF

# run_release <args…>: keeps the output in $out and the code in $rc.
run_release() { out=$(sh "$script" --root "$r" "$@" 2>&1); rc=$?; }
# has_line <label> <text>: the last output contains the text, as a whole line.
has_line() { if printf '%s\n' "$out" | grep -q -x -F -- "$2"; then ok "$1"; else ko "$1 (no \"$2\" in: $out)"; fi; }
lacks() { if printf '%s\n' "$out" | grep -q -F -- "$2"; then ko "$1 (\"$2\" in: $out)"; else ok "$1"; fi; }
# finds <label> <text>: the last output contains the text somewhere.
finds() { if printf '%s\n' "$out" | grep -q -F -- "$2"; then ok "$1"; else ko "$1 (no \"$2\" in: $out)"; fi; }
exits() { if [ "$rc" -eq "$2" ]; then ok "$1"; else ko "$1 (exited $rc, expected $2: $out)"; fi; }
# equals <label> <text>: the last output is exactly the text.
equals() { if [ "$out" = "$2" ]; then ok "$1"; else ko "$1 (got: $out)"; fi; }
# in_log / not_in_log <label> <regex>: the fake gh log has (or lacks) a matching line.
in_log() { if printf '%s\n' "$log" | grep -q -e "$2"; then ok "$1"; else ko "$1 ($log)"; fi; }
not_in_log() { if printf '%s\n' "$log" | grep -q -e "$2"; then ko "$1 ($log)"; else ok "$1"; fi; }

printf '%s\n' "info"
run_release info vscode-v0.3.0
exits "vscode-v0.3.0: exits 0" 0
has_line "vscode: package" "package=vscode"
has_line "vscode: version" "version=0.3.0"
has_line "vscode: an odd minor is a pre-release" "pre_release=true"
has_line "vscode: the .vsix" "vsix=plan-relay-0.3.0.vsix"
set_version vscode 0.4.0
run_release info vscode-v0.4.0
has_line "vscode 0.4.0: an even minor is not a pre-release" "pre_release=false"
set_version vscode 1.1.7
run_release info vscode-v1.1.7
has_line "vscode 1.1.7: the minor is the middle number" "pre_release=true"
set_version vscode 0.3.0
run_release info claude-code-v0.2.0
exits "claude-code-v0.2.0: exits 0" 0
has_line "claude-code: package" "package=claude-code"
has_line "claude-code: version" "version=0.2.0"
has_line "claude-code: no pre-release" "pre_release=false"
lacks "claude-code: no .vsix" "vsix="
run_release info antigravity-v0.2.0
exits "antigravity-v0.2.0: exits 0" 0
has_line "antigravity: package" "package=antigravity"
has_line "antigravity: version" "version=0.2.0"
has_line "antigravity: no pre-release" "pre_release=false"
has_line "antigravity: tarball" "tarball=plan-relay-antigravity-0.2.0.tar.gz"
lacks "antigravity: no .vsix" "vsix="
run_release info vscode-v9.9.9
exits "wrong version: exits 1" 1
lacks "wrong version: nothing for GITHUB_OUTPUT" "package="
run_release info v0.3.0
exits "tag without a package: exits 1" 1
run_release info vscode-0.3.0
exits "tag without the v: exits 1" 1
run_release info
exits "no tag: exits 1" 1

printf '%s\n' "notes"
run_release notes vscode-v0.3.0
exits "vscode-v0.3.0: exits 0" 0
equals "vscode-v0.3.0: only the section body, without the heading and the blank lines at the ends" "$(printf '%s\n' '### Adicionado' '' '- Painel novo.')"
set_version vscode 0.1.0
run_release notes vscode-v0.1.0
equals "last section of the file" "$(printf '%s\n' '- A última seção do arquivo.' '- Segunda linha.')"
set_version vscode 0.2.0
run_release notes vscode-v0.2.0
equals "middle section, without a subheading" "- Seção do meio, sem subtítulo."
set_version vscode 0.5.0
run_release notes vscode-v0.5.0
exits "version missing from the CHANGELOG: exits 1" 1
finds "missing version: names the file" "hosts/vscode/CHANGELOG.md"
set_version vscode 0.3.0
run_release notes claude-code-v0.2.0
equals "claude-code: section [claude-code-v0.2.0] of the root CHANGELOG.md" "$(printf '%s\n' '### Adicionado' '' '- Skill nova.')"
run_release notes antigravity-v0.2.0
equals "antigravity: section [antigravity-v0.2.0] of the root CHANGELOG.md" "$(printf '%s\n' '### Added' '' '- Antigravity MCP App host and plugin bundle.')"
set_version claude-code 0.1.0
run_release notes claude-code-v0.1.0
exits "empty section: exits 1" 1
set_version claude-code 0.2.0
run_release notes vscode-v9.9.9
exits "notes for a tag with a wrong version: exits 1" 1

printf '%s\n' "github (fake gh)"
mkdir -p "$tmp/bin"
# The fake gh: logs every call; `release view` answers by GH_EXISTS; create and upload copy the
# SHA256SUMS they get to GH_SUMS; `release download` copies GH_ASSETS/* to --dir; `api` answers a
# commit lookup with GH_TAG_SHA (refs/tags/…) or GH_STABLE_SHA (refs/heads/…).
cat > "$tmp/bin/gh" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$GH_LOG"
case "$1 $2" in
  "release view") [ -n "$GH_EXISTS" ] ;;
  "release create"|"release upload")
    for a in "$@"; do case "$a" in */SHA256SUMS) [ -z "$GH_SUMS" ] || cp "$a" "$GH_SUMS" ;; esac; done ;;
  "release download")
    [ -n "$GH_ASSETS" ] || exit 1
    while [ "$#" -gt 0 ]; do [ "$1" = --dir ] && dir=$2; shift; done
    cp "$GH_ASSETS"/* "$dir"/ ;;
  api*)
    case "$2" in
      */commits/refs/tags/*) [ -n "$GH_TAG_SHA" ] && printf '%s\n' "$GH_TAG_SHA" ;;
      */commits/refs/heads/*) [ -n "$GH_STABLE_SHA" ] && printf '%s\n' "$GH_STABLE_SHA" ;;
      *) exit 1 ;;
    esac ;;
  *) exit 0 ;;
esac
EOF
chmod +x "$tmp/bin/gh"
touch "$tmp/plan-relay-0.3.0.vsix"
touch "$tmp/plan-relay-antigravity-0.2.0.tar.gz"
run_gh() {
  : > "$tmp/gh.log"
  gh_exists=$1 gh_tag=$2; shift 2
  out=$(PATH="$tmp/bin:$PATH" GH_LOG="$tmp/gh.log" GH_EXISTS="$gh_exists" GH_SUMS="$tmp/sums" GITHUB_REPOSITORY=owner/repo sh "$script" --root "$r" github "$gh_tag" "$@" 2>&1); rc=$?
  log=$(cat "$tmp/gh.log")
}
run_gh "" vscode-v0.3.0 "$tmp/plan-relay-0.3.0.vsix"
exits "new release: exits 0" 0
in_log "new release: create with the .vsix and --prerelease (odd minor)" "^release create vscode-v0.3.0 $tmp/plan-relay-0.3.0.vsix .*--prerelease"
in_log "new release: --repo from GITHUB_REPOSITORY" "--repo owner/repo"
in_log "new release: notes from a file" "--notes-file"
run_gh 1 vscode-v0.3.0 "$tmp/plan-relay-0.3.0.vsix"
exits "existing release: exits 0" 0
in_log "existing release: only re-uploads the .vsix and SHA256SUMS" "^release upload vscode-v0.3.0 $tmp/plan-relay-0.3.0.vsix [^ ]*/SHA256SUMS --clobber"
not_in_log "existing release: does not create it again" "^release create"
run_gh "" claude-code-v0.2.0 ""
exits "plugin: exits 0" 0
in_log "plugin: create without an asset" "^release create claude-code-v0.2.0 --repo"
not_in_log "plugin: no --prerelease" "--prerelease"
run_gh "" antigravity-v0.2.0 "$tmp/plan-relay-antigravity-0.2.0.tar.gz"
exits "antigravity: exits 0" 0
in_log "antigravity: create with tarball and SHA256SUMS" "^release create antigravity-v0.2.0 $tmp/plan-relay-antigravity-0.2.0.tar.gz [^ ]*/SHA256SUMS --repo"
not_in_log "antigravity: no --prerelease" "--prerelease"
run_gh 1 antigravity-v0.2.0 "$tmp/plan-relay-antigravity-0.2.0.tar.gz"
exits "antigravity existing release: exits 0" 0
in_log "antigravity existing release: re-uploads tarball and SHA256SUMS" "^release upload antigravity-v0.2.0 $tmp/plan-relay-antigravity-0.2.0.tar.gz [^ ]*/SHA256SUMS --clobber"
run_gh "" vscode-v9.9.9 ""
exits "github with a wrong version: exits 1" 1
not_in_log "github with a wrong version: does not call gh" "."
run_gh "" vscode-v0.3.0 "$tmp/missing.vsix"
exits "github with a missing asset: exits 1" 1
run_gh "" antigravity-v0.2.0 "$tmp/plan-relay-antigravity-0.2.0.tar.gz"
sums=$(cat "$tmp/sums" 2>/dev/null)
check "SHA256SUMS: one line per asset, by file name" "${sums#*  }" "plan-relay-antigravity-0.2.0.tar.gz"
if printf '%s\n' "${sums%%  *}" | grep -q '^[0-9a-f]\{64\}$'; then ok "SHA256SUMS: a sha256 digest"; else ko "SHA256SUMS: a sha256 digest ($sums)"; fi

printf '%s\n' "bump"
# bump_copy: a fresh copy of the manifests at the repository's versions, with an [Unreleased] body.
bump_copy() {
  b="$tmp/b"; rm -rf "$b"
  sh "$root/tools/versions.sh" --manifests | cut -f2 | sort -u | while IFS= read -r f; do
    mkdir -p "$b/$(dirname "$f")" && cp "$root/$f" "$b/$f" || exit 2
  done
  printf '%s\n' '# Changelog' '' '## [Unreleased]' '' '- Something new.' '' '## [claude-code-v0.0.1] - 2026-01-01' '' '- Old.' > "$b/CHANGELOG.md"
  printf '%s\n' '# Changelog' '' '## [Unreleased]' '' '## [0.0.1] - 2026-01-01' '' '- Old.' > "$b/hosts/vscode/CHANGELOG.md"
}
run_bump() { out=$(sh "$script" --root "$b" bump "$@" 2>&1); rc=$?; }
version_of() { sh "$root/tools/versions.sh" --root "$1" --version "$2"; }
bump_copy
before=$(version_of "$b" antigravity)
run_bump antigravity-v9.0.0 --date 2026-12-20
exits "antigravity: exits 0" 0
check "antigravity: every manifest has the new version" "$(version_of "$b" antigravity)" "9.0.0"
check "antigravity: the other packages are untouched" "$(version_of "$b" claude-code)" "$(version_of "$root" claude-code)"
check "antigravity: [Unreleased] is empty and the body moved under the version" \
  "$(sed -n 3,7p "$b/CHANGELOG.md")" "$(printf '%s\n' '## [Unreleased]' '' '## [antigravity-v9.0.0] - 2026-12-20' '' '- Something new.')"
out=$(sh "$script" --root "$b" notes antigravity-v9.0.0 2>&1)
equals "antigravity: notes reads the new section" "- Something new."
run_bump antigravity-v9.0.1
exits "empty [Unreleased]: exits 1" 1
finds "empty [Unreleased]: says why" "nothing to release"
check "empty [Unreleased]: the version stays" "$(version_of "$b" antigravity)" "9.0.0"
bump_copy
run_bump vscode-v9.0.0
exits "vscode with an empty [Unreleased] in its CHANGELOG: exits 1" 1
check "vscode refused: no manifest written" "$(version_of "$b" vscode)" "$(version_of "$root" vscode)"
run_bump claude-code-v0.0.1
exits "a section that already exists: exits 1" 1
run_bump "antigravity-v$before"
exits "the current version: exits 1" 1
run_bump zcode-v1.0.0
exits "unknown package: exits 1" 1
run_bump antigravity-v1.0
exits "malformed version: exits 1" 1
run_bump antigravity-v9.0.0 --date 20-12-2026
exits "malformed date: exits 1" 1
bump_copy
run_bump claude-code-v9.0.0
exits "claude-code: exits 0" 0
check "claude-code: both marketplace entries" "$(jq -r '[.plugins[].version] | join(" ")' "$b/.claude-plugin/marketplace.json")" "9.0.0 9.0.0"
finds "claude-code: says to rebuild dist/" "tools/build.sh"

printf '%s\n' "stable (a local git remote)"
if command -v git >/dev/null 2>&1; then
  # The copy as a repository with two commits, the tag on the second, and a bare remote.
  g="$tmp/g"; cp -R "$r" "$g" || exit 2
  gitq() { git -C "$g" -c user.name=t -c user.email=t@t -c commit.gpgsign=false -c tag.gpgsign=false "$@" >/dev/null 2>&1; }
  gitq init -q && gitq add -A && gitq commit -q -m one && first=$(git -C "$g" rev-parse HEAD)
  printf 'x\n' > "$g/two" && gitq add two && gitq commit -q -m two && gitq tag claude-code-v0.2.0
  second=$(git -C "$g" rev-parse HEAD)
  git init -q --bare "$tmp/remote.git" && gitq remote add origin "$tmp/remote.git"
  remote_stable() { git -C "$tmp/remote.git" rev-parse -q --verify refs/heads/claude-code-stable; }
  run_stable() { out=$(sh "$script" --root "$g" stable "${1:-claude-code-v0.2.0}" 2>&1); rc=$?; }
  run_stable
  exits "no branch yet: exits 0" 0
  check "no branch yet: created at the tag's commit" "$(remote_stable)" "$second"
  run_stable
  exits "already there: exits 0" 0
  git -C "$tmp/remote.git" update-ref refs/heads/claude-code-stable "$first"
  run_stable
  exits "behind: exits 0" 0
  check "behind: moved to the tag's commit" "$(remote_stable)" "$second"
  gitq checkout -q --orphan other && printf 'y\n' > "$g/three" && gitq add three && gitq commit -q -m unrelated
  git -C "$g" push -q --force origin HEAD:refs/heads/claude-code-stable >/dev/null 2>&1
  unrelated=$(remote_stable)
  run_stable
  exits "not a fast-forward: exits 1" 1
  check "not a fast-forward: the branch stays" "$(remote_stable)" "$unrelated"
  gitq tag -d claude-code-v0.2.0
  run_stable
  exits "a tag that exists nowhere: exits 1" 1
else
  skip "stable" "git not on PATH"
fi
out=$(sh "$script" --root "$r" stable vscode-v0.3.0 2>&1); rc=$?
exits "stable on a vscode tag: exits 1" 1

printf '%s\n' "verify (fake gh, curl, vsce)"
# The fake stores: Open VSX answers OPENVSX_VERSION (a 404 when empty), the Marketplace lists MARKET_VERSION.
cat > "$tmp/bin/curl" <<'EOF'
#!/bin/sh
[ -n "$OPENVSX_VERSION" ] || exit 22
printf '{"version":"%s"}\n' "$OPENVSX_VERSION"
EOF
cat > "$tmp/bin/vsce" <<'EOF'
#!/bin/sh
printf '{"versions":[{"version":"%s"},{"version":"0.0.1"}]}\n' "$MARKET_VERSION"
EOF
chmod +x "$tmp/bin/curl" "$tmp/bin/vsce"
mkdir -p "$tmp/assets"
cp "$tmp/plan-relay-0.3.0.vsix" "$tmp/assets/"
(cd "$tmp/assets" && if command -v sha256sum >/dev/null 2>&1; then sha256sum plan-relay-0.3.0.vsix; else shasum -a 256 plan-relay-0.3.0.vsix; fi) > "$tmp/SHA256SUMS"
mv "$tmp/SHA256SUMS" "$tmp/assets/SHA256SUMS"
run_verify() {
  out=$(PATH="$tmp/bin:$PATH" GH_LOG="$tmp/gh.log" GH_EXISTS="$1" GH_ASSETS="$2" OPENVSX_VERSION="$3" MARKET_VERSION="$4" \
    GH_TAG_SHA="$5" GH_STABLE_SHA="$6" VSCE=vsce VERIFY_ATTEMPTS=2 VERIFY_WAIT=0 GITHUB_REPOSITORY=owner/repo \
    sh "$script" --root "$r" verify "$7" 2>&1); rc=$?
}
run_verify 1 "$tmp/assets" 0.3.0 0.3.0 "" "" vscode-v0.3.0
exits "vscode shipped everywhere: exits 0" 0
finds "vscode: the checksum is checked" "matches SHA256SUMS: ok"
finds "vscode: Open VSX" "Open VSX serves saboyafelipe.plan-relay 0.3.0: ok"
finds "vscode: the Marketplace" "the Marketplace serves saboyafelipe.plan-relay 0.3.0: ok"
run_verify 1 "$tmp/assets" "" 0.3.0 "" "" vscode-v0.3.0
exits "Open VSX without the version: exits 1" 1
finds "Open VSX missing: says after how many attempts" "not yet after 2 attempts"
run_verify 1 "$tmp/assets" 0.3.0 0.2.0 "" "" vscode-v0.3.0
exits "the Marketplace without the version: exits 1" 1
run_verify "" "$tmp/assets" 0.3.0 0.3.0 "" "" vscode-v0.3.0
exits "no GitHub Release: exits 1" 1
printf 'tampered\n' > "$tmp/assets/plan-relay-0.3.0.vsix"
run_verify 1 "$tmp/assets" 0.3.0 0.3.0 "" "" vscode-v0.3.0
exits "an asset that does not match SHA256SUMS: exits 1" 1
finds "tampered asset: says so" "does not match the SHA256SUMS"
run_verify 1 "" "" "" aaa aaa claude-code-v0.2.0
exits "claude-code with the stable branch at the tag: exits 0" 0
finds "claude-code: the stable branch" "claude-code-stable is at claude-code-v0.2.0: ok"
run_verify 1 "" "" "" bbb aaa claude-code-v0.2.0
exits "claude-code with the stable branch behind: exits 1" 1

suite_end
