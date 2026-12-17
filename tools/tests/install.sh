#!/bin/sh
# Proves install.sh: Antigravity install, update, status and uninstall from a release (a fake curl
# serves the GitHub API and the assets), refusing a bundle that does not match SHA256SUMS; the Claude
# Code commands it runs (a fake claude that logs them), with the package by --lang and the stable
# branch; the VS Code commands (a fake code), with the pre-release fallback; and bad usage.
# Usage, from any folder: sh tools/tests/install.sh
# Exits 0 with "all good" when everything passes; needs jq and tar.

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
here=$(cd "$here" && pwd) || exit 2
root=$(dirname "$(dirname "$here")")
script="$root/install.sh"
# shellcheck source=tools/tests/lib.sh
. "$here/lib.sh"
suite_start tools/tests/install.sh 120 jq tar

if [ ! -f "$script" ]; then ko "install.sh exists"; suite_end; fi
mkdir -p "$tmp/bin" "$tmp/www"

# The fake curl: -o <file> <url> copies $tmp/www/<path after github.com/>; the releases API answers
# $tmp/www/releases.json. Every URL is logged.
cat > "$tmp/bin/curl" <<'EOF'
#!/bin/sh
out= url=
while [ "$#" -gt 0 ]; do
  case "$1" in -o) out=$2; shift 2 ;; -*) shift ;; *) url=$1; shift ;; esac
done
printf '%s\n' "$url" >> "$WWW/curl.log"
case "$url" in
  https://api.github.com/repos/*/releases*) cat "$WWW/releases.json" ;;
  https://github.com/*) f="$WWW/${url#https://github.com/}"; [ -f "$f" ] || exit 22; cp "$f" "$out" ;;
  *) exit 22 ;;
esac
EOF
chmod +x "$tmp/bin/curl"

sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1; }
# release <version>: a bundle with plugin.json and two skills, its SHA256SUMS, under the tag's path.
release() {
  d="$tmp/www/owner/repo/releases/download/antigravity-v$1"
  mkdir -p "$d" "$tmp/stage/plan-relay/skills/map" "$tmp/stage/plan-relay/skills/plan" || exit 2
  printf '{\n  "name": "plan-relay",\n  "version": "%s"\n}\n' "$1" > "$tmp/stage/plan-relay/plugin.json"
  : > "$tmp/stage/plan-relay/skills/map/SKILL.md"; : > "$tmp/stage/plan-relay/skills/plan/SKILL.md"
  tar -czf "$d/plan-relay-antigravity-$1.tar.gz" -C "$tmp/stage" plan-relay || exit 2
  printf '%s  %s\n' "$(sha "$d/plan-relay-antigravity-$1.tar.gz")" "plan-relay-antigravity-$1.tar.gz" > "$d/SHA256SUMS"
  rm -rf "$tmp/stage"
}
release 0.1.0
release 0.2.0
printf '%s\n' '[{"tag_name":"claude-code-v0.9.0","draft":false},{"tag_name":"antigravity-v0.3.0","draft":true},{"tag_name":"antigravity-v0.2.0","draft":false},{"tag_name":"antigravity-v0.1.0","draft":false}]' > "$tmp/www/releases.json"

dest="$tmp/plugins/plan-relay"
run() { out=$(PATH="$tmp/bin:$PATH" WWW="$tmp/www" PLAN_RELAY_REPO=owner/repo PLAN_RELAY_PLUGIN_DIR="$dest" CLAUDE="$tmp/bin/claude" sh "$script" "$@" 2>&1); rc=$?; }
exits() { if [ "$rc" -eq "$2" ]; then ok "$1"; else ko "$1 (exited $rc, expected $2: $out)"; fi; }
finds() { if printf '%s\n' "$out" | grep -q -F -- "$2"; then ok "$1"; else ko "$1 (no \"$2\" in: $out)"; fi; }
installed_version() { sed -n 's/.*"version": "\(.*\)".*/\1/p' "$dest/plugin.json" 2>/dev/null; }

printf '%s\n' "antigravity"
run antigravity status
finds "status before install: not installed" "antigravity: not installed"
run antigravity update
exits "update before install: exits 1" 1
run antigravity install --version 0.1.0
exits "install a given version: exits 0" 0
check "install a given version: that version" "$(installed_version)" "0.1.0"
run antigravity install
exits "install when another version is there: exits 0" 0
finds "install when another version is there: points to update" "sh install.sh antigravity update"
check "install when another version is there: nothing changes" "$(installed_version)" "0.1.0"
run antigravity status
finds "status: version and folder" "antigravity: plan-relay 0.1.0 $dest"
finds "status: the skills" "skills: map plan"
run antigravity update
exits "update: exits 0" 0
finds "update: from and to (the latest published, not a draft or another package)" "0.1.0 -> 0.2.0"
check "update: the new version is in place" "$(installed_version)" "0.2.0"
run antigravity update
finds "update when current: says so" "0.2.0 is already installed"
printf 'tampered\n' >> "$tmp/www/owner/repo/releases/download/antigravity-v0.1.0/plan-relay-antigravity-0.1.0.tar.gz"
run antigravity install --version 0.1.0
exits "a bundle that does not match SHA256SUMS: exits 1" 1
check "a bundle that does not match: the installed copy stays" "$(installed_version)" "0.2.0"
run antigravity install --version 0.9.9
exits "a release that does not exist: exits 1" 1
printf '%s\n' '[]' > "$tmp/www/releases.json"
rm -rf "$dest"
run antigravity install
exits "no antigravity release yet: exits 1" 1
finds "no antigravity release yet: says so" "no antigravity-v* release yet"
release 0.2.0
printf '%s\n' '[{"tag_name":"antigravity-v0.2.0","draft":false}]' > "$tmp/www/releases.json"
run antigravity install
check "install the latest" "$(installed_version)" "0.2.0"
run antigravity uninstall
exits "uninstall: exits 0" 0
check "uninstall: the folder is gone" "$([ -e "$dest" ] && printf yes || printf no)" "no"
mkdir -p "$dest" && printf '{"name": "other"}\n' > "$dest/plugin.json"
run antigravity uninstall
exits "uninstall of a folder that is not plan-relay: exits 1" 1
check "uninstall of another plugin: left as it is" "$([ -f "$dest/plugin.json" ] && printf yes || printf no)" "yes"

printf '%s\n' "claude-code (fake claude)"
# The fake claude logs each call; `plugin list --json` prints $tmp/claude-list, `plugin marketplace
# list --json` prints $tmp/claude-mk.
cat > "$tmp/bin/claude" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$WWW/claude.log"
case "$*" in
  "plugin list --json") cat "$WWW/claude-list" ;;
  "plugin marketplace list --json") cat "$WWW/claude-mk" ;;
esac
exit 0
EOF
chmod +x "$tmp/bin/claude"
crun() { : > "$tmp/www/claude.log"; run claude-code "$@"; log=$(cat "$tmp/www/claude.log"); }
in_log() { if printf '%s\n' "$log" | grep -q -x -F -- "$2"; then ok "$1"; else ko "$1 (log: $log)"; fi; }
not_in_log() { if printf '%s\n' "$log" | grep -q -F -- "$2"; then ko "$1 (log: $log)"; else ok "$1"; fi; }
printf '[]\n' > "$tmp/www/claude-list"; printf '[]\n' > "$tmp/www/claude-mk"
crun install --lang en
exits "install: exits 0" 0
in_log "install: adds the marketplace at the stable branch" "plugin marketplace add owner/repo#claude-code-stable --scope user"
in_log "install: the English package" "plugin install plan-relay@plan-relay --scope user"
crun install --lang pt-BR --scope project
in_log "install --lang pt-BR --scope project: the pt-BR package in the project" "plugin install plan-relay-pt-br@plan-relay --scope project"
printf '%s\n' '[{"name":"plan-relay","repo":"owner/repo"}]' > "$tmp/www/claude-mk"
crun install --lang en
not_in_log "install with the marketplace added without a ref: does not add it again" "marketplace add"
finds "install with the marketplace added without a ref: says how to switch" "claude plugin marketplace remove plan-relay"
mkdir -p "$tmp/cache/skills/map" && : > "$tmp/cache/skills/map/SKILL.md"
printf '[{"id":"plan-relay@plan-relay","version":"0.2.0","scope":"user","installPath":"%s"},{"id":"other@x","version":"1","scope":"user"}]\n' "$tmp/cache" > "$tmp/www/claude-list"
crun install --lang en
finds "install when installed: points to update" "already installed (user)"
crun update
in_log "update: refreshes the marketplace" "plugin marketplace update plan-relay"
in_log "update: updates the installed package" "plugin update plan-relay@plan-relay"
not_in_log "update: only plan-relay packages" "other@x"
crun status
finds "status: id, version and scope" "claude-code: plan-relay@plan-relay 0.2.0 (user)"
finds "status: the skills" "skills: map"
finds "status: the marketplace source" "marketplace: owner/repo"
crun uninstall
in_log "uninstall: the package in its scope" "plugin uninstall plan-relay@plan-relay --scope user"
in_log "uninstall: the marketplace" "plugin marketplace remove plan-relay"

printf '%s\n' "vscode (fake code)"
# The fake code: --list-extensions prints $tmp/code-list; --install-extension fails without
# --pre-release when CODE_PRE_ONLY is set.
cat > "$tmp/bin/code" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$WWW/code.log"
case "$1" in
  --list-extensions) cat "$WWW/code-list" ;;
  --install-extension) case "$*" in *--pre-release*) ;; *) [ -z "$CODE_PRE_ONLY" ] || exit 1 ;; esac ;;
esac
exit 0
EOF
chmod +x "$tmp/bin/code"
vrun() { : > "$tmp/www/code.log"; out=$(PATH="$tmp/bin:$PATH" WWW="$tmp/www" CODE_PRE_ONLY="$1" sh "$script" vscode "$2" 2>&1); rc=$?; log=$(cat "$tmp/www/code.log"); }
: > "$tmp/www/code-list"
vrun "" install
in_log "install: the extension" "--install-extension saboyafelipe.plan-relay"
vrun 1 install
in_log "install with only a pre-release: falls back to it" "--install-extension saboyafelipe.plan-relay --pre-release"
printf 'saboyafelipe.plan-relay@0.1.0\n' > "$tmp/www/code-list"
vrun "" update
in_log "update: forced reinstall" "--install-extension saboyafelipe.plan-relay --force"
vrun "" status
finds "status: the version" "vscode: saboyafelipe.plan-relay@0.1.0"
vrun "" uninstall
in_log "uninstall" "--uninstall-extension saboyafelipe.plan-relay"

printf '%s\n' "usage"
run zcode install
exits "unknown host: exits 2" 2
run antigravity remove
exits "unknown action: exits 2" 2
run claude-code install --lang fr
exits "unknown language: exits 2" 2
run antigravity install --version 1.0
exits "malformed version: exits 2" 2
run
exits "no arguments: exits 2" 2

suite_end
