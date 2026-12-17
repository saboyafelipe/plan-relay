#!/bin/sh
# Installs, updates, removes and lists Plan Relay on each host, from the released packages or, with
# --from, from a clone of the repository (to try what is not released yet):
#
#   claude-code  released: the plugin from the claude-code-stable branch (what the last claude-code tag
#                shipped), through `claude plugin`. Local: the marketplace is the clone itself, which
#                Claude Code reads on every session (tools/build.sh refreshes its dist/).
#   antigravity  released: the bundle of the latest antigravity-v* GitHub Release, checked against its
#                SHA256SUMS. Local: built from the clone (hosts/antigravity/install-plugin.mjs). Both go
#                to ~/.gemini/config/plugins/plan-relay/ (or <project>/.agents/plugins/plan-relay/ with
#                --scope project), with a .plan-relay-source file that says where the copy came from.
#   vscode       released: saboyafelipe.plan-relay from the store, through the editor's CLI. Local: the
#                .vsix packaged in the clone.
#
# Usage, with no clone:
#   curl -fsSL https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh | sh -s -- <host> <action> [options]
# or, from a clone or a downloaded copy:
#   sh install.sh <host> <action> [options]
#
# Actions:
#   install    installs (released: does nothing when that version is already installed from a release)
#   update     moves an installed copy to the released version, or rebuilds it from the clone (--from)
#   uninstall  removes it
#   status     what is installed, where, from which origin, at which version, and its skills
# Options:
#   --from <clone>        install or update from a clone of plan-relay instead of the released packages
#   --switch              claude-code: replace a plan-relay marketplace added from another origin (this
#                         removes the plugin from every scope, then installs it in --scope)
#   --lang en|pt-BR       claude-code: which package (default: pt-BR when $LANG starts with pt, else en)
#   --scope user|project  claude-code: where to install (default user; project writes .claude/settings.json);
#                         antigravity: ~/.gemini/config/plugins/ or ./.agents/plugins/ of the current project
#   --version X.Y.Z       antigravity: a given release instead of the latest
#   --editor <cli>        vscode: the editor CLI (default code; cursor, codium…)
# Environment: PLAN_RELAY_REPO (owner/repo), PLAN_RELAY_PLUGIN_DIR (the Antigravity plugin folder),
# CLAUDE (the claude CLI).
# Needs: sh and jq, and per host claude / curl and tar / the editor CLI; with --from, node and npm, and
# the clone's dependencies installed (the script says which). Exits 0 on success, 1 on failure, 2 on bad
# usage or a missing tool.

repo=${PLAN_RELAY_REPO:-saboyafelipe/plan-relay}
stable='claude-code-stable'
extension='saboyafelipe.plan-relay'
marker='.plan-relay-source'

say() { printf 'plan-relay: %s\n' "$*"; }
fail() { printf 'plan-relay: %s\n' "$*" >&2; exit 1; }
usage() {
  printf '%s\n' "usage: sh install.sh <claude-code|antigravity|vscode> <install|update|uninstall|status> [--from <clone>] [--switch] [--lang en|pt-BR] [--scope user|project] [--version X.Y.Z] [--editor <cli>]" >&2
  exit 2
}
need() { command -v "$1" >/dev/null 2>&1 || { printf 'plan-relay: needs %s on the PATH\n' "$1" >&2; exit 2; }; }

host=${1-}; action=${2-}
[ -n "$host" ] && [ -n "$action" ] || usage
shift 2
case "$action" in install|update|uninstall|status) ;; *) usage ;; esac

lang='' scope=user want='' editor=code from='' switch=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --lang) lang=${2-}; shift 2 ;;
    --scope) scope=${2-}; shift 2 ;;
    --version) want=${2-}; shift 2 ;;
    --editor) editor=${2-}; shift 2 ;;
    --from) from=${2-}; [ -n "$from" ] || usage; shift 2 ;;
    --switch) switch=1; shift ;;
    *) usage ;;
  esac
done
[ -n "$lang" ] || case "${LANG-}" in pt*) lang=pt-BR ;; *) lang=en ;; esac
case "$lang" in en|pt-BR) ;; *) usage ;; esac
case "$scope" in user|project) ;; *) usage ;; esac
[ -z "$want" ] || printf '%s\n' "$want" | grep -q '^[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*$' || usage
[ -z "$from" ] || [ -z "$want" ] || usage
need jq

# The clone: an absolute path, and the plan-relay repository (its marketplace says so).
clone=''
if [ -n "$from" ]; then
  case "$action" in install|update) ;; *) usage ;; esac
  clone=$(cd "$from" 2>/dev/null && pwd) || fail "the folder $from does not exist"
  [ "$(jq -r .name "$clone/.claude-plugin/marketplace.json" 2>/dev/null)" = plan-relay ] \
    || fail "$clone is not a clone of plan-relay (no .claude-plugin/marketplace.json named plan-relay)"
fi

# needs_modules <folder…>: each folder of the clone has node_modules, or says how to get them.
needs_modules() {
  need node; need npm
  for m in "$@"; do
    [ -d "$clone/$m/node_modules" ] && continue
    case "$m" in .) cmd="npm ci --ignore-scripts" ;; *) cmd="npm ci --ignore-scripts --prefix $m" ;; esac
    printf 'plan-relay: the clone has no %s/node_modules; run, in %s: %s\n' "$m" "$clone" "$cmd" >&2
    exit 2
  done
}

# clone_ref: "<commit>" of the clone, with ", uncommitted changes" when the tree is not clean.
clone_ref() {
  c=$(git -C "$clone" rev-parse --short HEAD 2>/dev/null) || { printf 'not a git checkout'; return; }
  if [ -n "$(git -C "$clone" status --porcelain 2>/dev/null)" ]; then printf '%s, uncommitted changes' "$c"; else printf '%s' "$c"; fi
}

# skills_of <plugin folder>: the skill names, one line, or nothing.
skills_of() {
  [ -d "$1/skills" ] || return 0
  for d in "$1"/skills/*/; do [ -f "$d/SKILL.md" ] && basename "$d"; done | paste -s -d ' ' -
}

# ---------- Claude Code ----------
claude_code() {
  claude=${CLAUDE:-claude}
  need "$claude"
  plugin=plan-relay
  [ "$lang" = en ] || plugin=plan-relay-pt-br
  installed() { "$claude" plugin list --json 2>/dev/null | jq -c '.[] | select(.id | endswith("@plan-relay"))'; }
  # known: the source of the plan-relay marketplace (a folder, or owner/repo#ref), or nothing.
  known=$("$claude" plugin marketplace list --json 2>/dev/null \
    | jq -r '.[] | select(.name == "plan-relay") | (.path // ((.repo // .url) + (if .ref then "#" + .ref else "" end)))')
  if [ -n "$clone" ]; then wanted=$clone; else wanted=$repo#$stable; fi
  case "$action" in
    install)
      if [ -n "$known" ] && [ "$known" != "$wanted" ]; then
        if [ -z "$switch" ]; then
          fail "the plan-relay marketplace comes from $known; add --switch to replace it with $wanted (this removes plan-relay from every scope first)"
        fi
        "$claude" plugin marketplace remove plan-relay || fail "claude plugin marketplace remove plan-relay failed"
        say "removed the plan-relay marketplace from $known"
        known=''
      fi
      [ -z "$clone" ] || sh "$clone/tools/build.sh" >/dev/null || fail "sh tools/build.sh failed in $clone"
      if [ -z "$known" ]; then
        "$claude" plugin marketplace add "$wanted" --scope "$scope" || fail "claude plugin marketplace add $wanted failed"
      fi
      if installed | jq -e --arg id "$plugin@plan-relay" --arg s "$scope" 'select(.id == $id and .scope == $s)' >/dev/null 2>&1; then
        say "$plugin@plan-relay is already installed ($scope), from $wanted"
      else
        "$claude" plugin install "$plugin@plan-relay" --scope "$scope" || fail "claude plugin install $plugin@plan-relay failed"
        say "installed $plugin@plan-relay ($scope) from $wanted"
      fi
      [ -z "$clone" ] || say "local: Claude Code reads the clone ($(clone_ref)) on every session; after a change in core/ or agents/, run: sh install.sh claude-code update --from $clone"
      say "open a new Claude Code session, then /$plugin:check" ;;
    update)
      ids=$(installed | jq -r '.id' | sort -u)
      [ -n "$ids" ] || fail "no plan-relay plugin is installed; run: sh install.sh claude-code install"
      case "$known" in
        /*)
          [ -n "$clone" ] || fail "the plan-relay marketplace is the folder $known; rebuild it with: sh install.sh claude-code update --from $known"
          [ "$known" = "$clone" ] || fail "the plan-relay marketplace is the folder $known, not $clone; to move it: sh install.sh claude-code install --from $clone --switch"
          sh "$clone/tools/build.sh" >/dev/null || fail "sh tools/build.sh failed in $clone"
          say "rebuilt the dist/ of $clone ($(clone_ref)); open a new session (or /reload-plugins) to load it" ;;
        *)
          [ -z "$clone" ] || fail "the plan-relay marketplace comes from $known; to use the clone: sh install.sh claude-code install --from $clone --switch"
          "$claude" plugin marketplace update plan-relay || fail "claude plugin marketplace update plan-relay failed"
          for id in $ids; do "$claude" plugin update "$id" || fail "claude plugin update $id failed"; done
          say "updated: $ids; open a new session (or /reload-plugins) to load it" ;;
      esac ;;
    uninstall)
      rows=$(installed | jq -r '"\(.id) \(.scope)"' | sort -u)
      if [ -z "$rows" ]; then say "no plan-relay plugin is installed"; else
        printf '%s\n' "$rows" | while read -r id sc; do
          "$claude" plugin uninstall "$id" --scope "$sc" || fail "claude plugin uninstall $id --scope $sc failed"
        done || exit 1
      fi
      if [ -n "$known" ]; then
        "$claude" plugin marketplace remove plan-relay || fail "claude plugin marketplace remove plan-relay failed"
      fi
      say "removed; the plugin's data stays in ~/.claude/plugins/data/ until you delete it" ;;
    status)
      rows=$(installed)
      if [ -z "$rows" ]; then say "claude-code: not installed"; else
        printf '%s\n' "$rows" | while IFS= read -r row; do
          id=$(printf '%s' "$row" | jq -r .id) v=$(printf '%s' "$row" | jq -r .version)
          sc=$(printf '%s' "$row" | jq -r .scope) path=$(printf '%s' "$row" | jq -r '.readFromFolder // .installPath // ""')
          say "claude-code: $id $v ($sc) $path"
          [ -z "$path" ] || say "  skills: $(skills_of "$path")"
        done
      fi
      case "$known" in
        '') say "  marketplace: none" ;;
        /*) clone=$known; say "  marketplace: local, $known ($(clone_ref))" ;;
        *) say "  marketplace: $known" ;;
      esac ;;
  esac
}

# ---------- Antigravity ----------
antigravity() {
  if [ -n "${PLAN_RELAY_PLUGIN_DIR-}" ]; then dest=$PLAN_RELAY_PLUGIN_DIR
  elif [ "$scope" = project ]; then dest=$PWD/.agents/plugins/plan-relay
  else dest=$HOME/.gemini/config/plugins/plan-relay; fi
  current='' origin=''
  if [ -f "$dest/plugin.json" ]; then
    current=$(jq -r '.version // ""' "$dest/plugin.json" 2>/dev/null)
    origin=$(cat "$dest/$marker" 2>/dev/null)
  fi
  case "$action" in
    uninstall)
      if [ ! -d "$dest" ]; then say "antigravity: not installed ($dest)"; return 0; fi
      [ "$(jq -r .name "$dest/plugin.json" 2>/dev/null)" = plan-relay ] || fail "$dest is not the plan-relay plugin; left as it is"
      rm -rf "$dest" || fail "could not remove $dest"
      say "removed $dest; restart Antigravity (or open a new conversation)"
      return 0 ;;
    status)
      if [ -z "$current" ]; then say "antigravity: not installed ($dest)"; return 0; fi
      say "antigravity: plan-relay $current ($dest), from ${origin:-an unknown origin}"
      say "  skills: $(skills_of "$dest")"
      return 0 ;;
  esac
  [ "$action" = update ] && [ -z "$current" ] && fail "antigravity: not installed in $dest; run: sh install.sh antigravity install"

  work=$(mktemp -d) || exit 1
  trap 'rm -rf "$work"' EXIT
  if [ -n "$clone" ]; then
    # Local: always rebuilt, so the copy is what the clone holds now, whatever its version number.
    needs_modules . hosts/mcp-app
    if ! (cd "$clone/hosts/antigravity" && node esbuild.mjs && node install-plugin.mjs --dest "$work/plan-relay") > "$work/build.log" 2>&1; then
      tail -n 20 "$work/build.log" >&2
      fail "could not build the plugin from $clone (cd hosts/antigravity && node esbuild.mjs && node install-plugin.mjs)"
    fi
    version=$(jq -r .version "$work/plan-relay/plugin.json")
    source_line="local $clone @ $(clone_ref)"
  else
    need curl; need tar
    if [ -n "$want" ]; then tag=antigravity-v$want; else
      tag=$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=100" \
        | jq -r '[.[] | select(.draft | not) | select(.tag_name | startswith("antigravity-v"))][0].tag_name // empty') \
        || fail "could not read the releases of $repo"
      [ -n "$tag" ] || fail "$repo has no antigravity-v* release yet"
    fi
    version=${tag#antigravity-v}
    source_line="release $repo $tag"
    # A copy from a release at this version is current; a local copy is replaced even at the same number.
    if [ "$origin" = "$source_line" ]; then say "antigravity: plan-relay $version is already installed ($dest)"; return 0; fi
    if [ "$action" = install ] && [ -n "$current" ] && [ -z "$want" ] && [ "${origin#local }" = "$origin" ] && [ -n "$origin" ]; then
      say "antigravity: plan-relay $current is installed, from $origin; to move to $version: sh install.sh antigravity update"
      return 0
    fi
    file=plan-relay-antigravity-$version.tar.gz
    base=https://github.com/$repo/releases/download/$tag
    curl -fsSL -o "$work/$file" "$base/$file" || fail "could not download $base/$file"
    curl -fsSL -o "$work/SHA256SUMS" "$base/SHA256SUMS" || fail "could not download $base/SHA256SUMS"
    expected=$(awk -v f="$file" '$2 == f { print $1 }' "$work/SHA256SUMS")
    if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$work/$file" | cut -d ' ' -f 1)
    else got=$(shasum -a 256 "$work/$file" | cut -d ' ' -f 1); fi
    if [ -z "$expected" ] || [ "$got" != "$expected" ]; then fail "$file does not match the SHA256SUMS of $tag; nothing installed"; fi
    mkdir -p "$work/x" || exit 1
    tar -xzf "$work/$file" -C "$work/x" || fail "could not extract $file"
    mv "$work/x/plan-relay" "$work/plan-relay" || fail "$file has no plan-relay/ folder"
  fi
  [ -f "$work/plan-relay/plugin.json" ] || fail "the new copy has no plugin.json"
  printf '%s\n' "$source_line" > "$work/plan-relay/$marker"

  # Swap in one move, so a failure leaves the old copy in place.
  mkdir -p "$(dirname "$dest")" || fail "could not create $(dirname "$dest")"
  if [ -d "$dest" ]; then mv "$dest" "$work/old" || fail "could not move the old copy aside"; fi
  if ! mv "$work/plan-relay" "$dest"; then
    [ ! -d "$work/old" ] || mv "$work/old" "$dest"
    fail "could not write $dest"
  fi
  if [ -n "$current" ]; then say "antigravity: plan-relay $current -> $version ($dest), from $source_line"
  else say "antigravity: plan-relay $version installed in $dest, from $source_line"; fi
  [ -z "$clone" ] || say "local: a copy, not a link; after a change in the clone run: sh install.sh antigravity update --from $clone"
  say "needs node and jq on the PATH; restart Antigravity (or open a new conversation) to load it"
}

# ---------- VS Code ----------
vscode() {
  need "$editor"
  current=$("$editor" --list-extensions --show-versions 2>/dev/null | grep -i "^$extension@" | head -n 1)
  case "$action" in
    install|update)
      if [ -n "$clone" ]; then
        needs_modules .
        v=$(jq -r .version "$clone/hosts/vscode/package.json")
        work=$(mktemp -d) || exit 1
        trap 'rm -rf "$work"' EXIT
        if ! (cd "$clone/hosts/vscode" && npm run package) > "$work/build.log" 2>&1; then
          tail -n 20 "$work/build.log" >&2
          fail "npm run package failed in $clone/hosts/vscode"
        fi
        vsix=$clone/hosts/vscode/plan-relay-$v.vsix
        [ -f "$vsix" ] || fail "npm run package did not write $vsix"
        "$editor" --install-extension "$vsix" --force >/dev/null || fail "$editor --install-extension $vsix failed"
        say "vscode: $extension $v installed from $vsix ($(clone_ref)); reload the window to load it"
        say "local: turn off auto-update for this extension, or the store's next version replaces it"
        return 0
      fi
      [ "$action" = update ] && [ -z "$current" ] && fail "vscode: $extension is not installed; run: sh install.sh vscode install"
      [ "$action" = install ] && [ -n "$current" ] && { say "vscode: $current is already installed; to update: sh install.sh vscode update"; return 0; }
      [ "$action" = update ] && set -- --force
      # Only a pre-release exists until the first even minor: fall back to it when the normal install fails.
      "$editor" --install-extension "$extension" "$@" || "$editor" --install-extension "$extension" --pre-release "$@" \
        || fail "$editor --install-extension $extension failed"
      say "vscode: $("$editor" --list-extensions --show-versions 2>/dev/null | grep -i "^$extension@" | head -n 1)" ;;
    uninstall)
      if [ -z "$current" ]; then say "vscode: $extension is not installed"; return 0; fi
      "$editor" --uninstall-extension "$extension" || fail "$editor --uninstall-extension $extension failed"
      say "vscode: removed $extension" ;;
    status)
      say "vscode: ${current:-not installed}" ;;
  esac
}

case "$host" in
  claude-code) claude_code ;;
  antigravity) antigravity ;;
  vscode) vscode ;;
  *) usage ;;
esac
