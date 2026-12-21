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
finds "status: version, folder and origin" "antigravity: plan-relay 0.1.0 ($dest), from release owner/repo antigravity-v0.1.0"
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
exits "install with the marketplace from another origin: exits 1" 1
not_in_log "another origin: touches nothing" "marketplace add"
finds "another origin: says how to switch" "add --switch"
crun install --lang en --switch
exits "--switch: exits 0" 0
in_log "--switch: removes the old marketplace" "plugin marketplace remove plan-relay"
in_log "--switch: adds it at the stable branch" "plugin marketplace add owner/repo#claude-code-stable --scope user"
printf '%s\n' '[{"name":"plan-relay","repo":"owner/repo","ref":"claude-code-stable"}]' > "$tmp/www/claude-mk"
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

printf '%s\n' "--from (a clone)"
# The clone: the marketplace name, a tools/build.sh that logs, node_modules where the builds need
# them, and a git history. The fake node builds the Antigravity plugin at --dest (version 0.9.0);
# the fake npm packages the .vsix of hosts/vscode/package.json's version.
c="$tmp/clone"
mkdir -p "$c/.claude-plugin" "$c/tools" "$c/node_modules" "$c/hosts/mcp-app/node_modules" "$c/hosts/antigravity" "$c/hosts/vscode" || exit 2
printf '{"name": "plan-relay"}\n' > "$c/.claude-plugin/marketplace.json"
cat > "$c/tools/build.sh" <<'EOF'
#!/bin/sh
printf 'built\n' >> "$(dirname "$0")/../build.log"
EOF
: > "$c/hosts/antigravity/esbuild.mjs"; : > "$c/hosts/antigravity/install-plugin.mjs"
printf '{"version": "0.3.0"}\n' > "$c/hosts/vscode/package.json"
printf 'build.log\n' > "$c/.gitignore"
local_git() { git -C "$c" -c user.name=t -c user.email=t@t -c commit.gpgsign=false "$@" >/dev/null 2>&1; }
local_git init -q && local_git add -A && local_git commit -q -m clone
sha_c=$(git -C "$c" rev-parse --short HEAD)
cat > "$tmp/bin/node" <<'EOF'
#!/bin/sh
case "$1" in
  install-plugin.mjs)
    while [ "$#" -gt 0 ]; do [ "$1" = --dest ] && dest=$2; shift; done
    mkdir -p "$dest/skills/map" && : > "$dest/skills/map/SKILL.md"
    printf '{\n  "name": "plan-relay",\n  "version": "0.9.0"\n}\n' > "$dest/plugin.json" ;;
esac
exit 0
EOF
cat > "$tmp/bin/npm" <<'EOF'
#!/bin/sh
[ "$*" = "run package" ] || exit 0
: > "plan-relay-$(jq -r .version package.json).vsix"
EOF
chmod +x "$tmp/bin/node" "$tmp/bin/npm"
origin_of() { cat "$dest/.plan-relay-source" 2>/dev/null; }

rm -rf "$dest"
run antigravity install --from "$c"
exits "antigravity --from: exits 0" 0
check "antigravity --from: the clone's build" "$(installed_version)" "0.9.0"
check "antigravity --from: the origin names the clone and its commit" "$(origin_of)" "local $c @ $sha_c"
run antigravity status
finds "antigravity status: says it is local" "from local $c @ $sha_c"
printf 'x\n' > "$c/dirty"
run antigravity update --from "$c"
exits "antigravity update --from: exits 0, at the same version" 0
check "antigravity update --from: an uncommitted change is marked" "$(origin_of)" "local $c @ $sha_c, uncommitted changes"
rm -f "$c/dirty"
run antigravity install
exits "antigravity install from a release over a local copy: exits 0" 0
check "release over a local copy: replaced" "$(installed_version):$(origin_of)" "0.2.0:release owner/repo antigravity-v0.2.0"
rmdir "$c/hosts/mcp-app/node_modules"
run antigravity update --from "$c"
exits "antigravity --from without hosts/mcp-app/node_modules: exits 2" 2
finds "missing node_modules: says the command" "npm ci --ignore-scripts --prefix hosts/mcp-app"
check "missing node_modules: the installed copy stays" "$(origin_of)" "release owner/repo antigravity-v0.2.0"
mkdir "$c/hosts/mcp-app/node_modules"
run antigravity install --from "$tmp/www"
exits "--from a folder that is not plan-relay: exits 1" 1
run antigravity status --from "$c"
exits "--from with status: exits 2" 2
run antigravity install --from "$c" --version 0.1.0
exits "--from with --version: exits 2" 2

printf '[]\n' > "$tmp/www/claude-mk"
crun install --from "$c" --lang en
exits "claude-code --from: exits 0" 0
in_log "claude-code --from: the marketplace is the clone" "plugin marketplace add $c --scope user"
check "claude-code --from: dist/ rebuilt first" "$(cat "$c/build.log" 2>/dev/null)" "built"
printf '[{"name":"plan-relay","source":"directory","path":"%s"}]\n' "$c" > "$tmp/www/claude-mk"
crun update --from "$c"
exits "claude-code update --from: exits 0" 0
not_in_log "claude-code update --from: no marketplace or plugin update (the folder is read live)" "update"
check "claude-code update --from: dist/ rebuilt" "$(grep -c built "$c/build.log")" "2"
crun update
exits "claude-code update with a local marketplace and no --from: exits 1" 1
finds "local marketplace: says how to rebuild" "update --from $c"
crun status
finds "claude-code status: a local marketplace and its commit" "marketplace: local, $c ($sha_c)"

: > "$tmp/www/code.log"
out=$(PATH="$tmp/bin:$PATH" WWW="$tmp/www" sh "$script" vscode install --from "$c" 2>&1); rc=$?; log=$(cat "$tmp/www/code.log")
exits "vscode --from: exits 0" 0
in_log "vscode --from: installs the clone's .vsix, forced" "--install-extension $c/hosts/vscode/plan-relay-0.3.0.vsix --force"
finds "vscode --from: warns about auto-update" "auto-update"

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
