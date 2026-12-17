#!/bin/sh
# Installs, updates, removes and lists Plan Relay on each host, from the released packages:
#
#   claude-code  the plugin from the claude-code-stable branch (what the last claude-code tag shipped),
#                through `claude plugin`; plan-relay (English skills) or plan-relay-pt-br
#   antigravity  the bundle of the latest antigravity-v* GitHub Release, checked against its SHA256SUMS
#                and extracted to ~/.gemini/config/plugins/plan-relay/ (no clone, no build, no agy)
#   vscode       the extension saboyafelipe.plan-relay, through the editor's CLI (code by default)
#
# Usage, with no clone:
#   curl -fsSL https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh | sh -s -- <host> <action> [options]
# or, from a clone or a downloaded copy:
#   sh install.sh <host> <action> [options]
#
# Actions:
#   install    installs the released version (does nothing when it is already installed)
#   update     moves an installed copy to the released version
#   uninstall  removes it
#   status     what is installed, where, at which version, and its skills
# Options:
#   --lang en|pt-BR       claude-code: which package (default: pt-BR when $LANG starts with pt, else en)
#   --scope user|project  claude-code: where to install (default user; project writes .claude/settings.json)
#   --version X.Y.Z       antigravity: a given release instead of the latest
#   --editor <cli>        vscode: the editor CLI (default code; cursor, codium…)
# Environment: PLAN_RELAY_REPO (owner/repo), PLAN_RELAY_PLUGIN_DIR (the Antigravity plugin folder),
# CLAUDE (the claude CLI).
# Needs: sh, and per host claude / curl, tar and jq / the editor CLI. Exits 0 on success, 1 on failure,
# 2 on bad usage or a missing tool.

repo=${PLAN_RELAY_REPO:-saboyafelipe/plan-relay}
stable='claude-code-stable'
extension='saboyafelipe.plan-relay'

say() { printf 'plan-relay: %s\n' "$*"; }
fail() { printf 'plan-relay: %s\n' "$*" >&2; exit 1; }
usage() {
  printf '%s\n' "usage: sh install.sh <claude-code|antigravity|vscode> <install|update|uninstall|status> [--lang en|pt-BR] [--scope user|project] [--version X.Y.Z] [--editor <cli>]" >&2
  exit 2
}
need() { command -v "$1" >/dev/null 2>&1 || { printf 'plan-relay: needs %s on the PATH\n' "$1" >&2; exit 2; }; }

host=${1-}; action=${2-}
[ -n "$host" ] && [ -n "$action" ] || usage
shift 2
case "$action" in install|update|uninstall|status) ;; *) usage ;; esac

lang='' scope=user want='' editor=code
while [ "$#" -gt 0 ]; do
  case "$1" in
    --lang) lang=${2-}; shift 2 ;;
    --scope) scope=${2-}; shift 2 ;;
    --version) want=${2-}; shift 2 ;;
    --editor) editor=${2-}; shift 2 ;;
    *) usage ;;
  esac
done
[ -n "$lang" ] || case "${LANG-}" in pt*) lang=pt-BR ;; *) lang=en ;; esac
case "$lang" in en|pt-BR) ;; *) usage ;; esac
case "$scope" in user|project) ;; *) usage ;; esac
[ -z "$want" ] || printf '%s\n' "$want" | grep -q '^[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*$' || usage

# skills_of <plugin folder>: the skill names, one line, or nothing.
skills_of() {
  [ -d "$1/skills" ] || return 0
  for d in "$1"/skills/*/; do [ -f "$d/SKILL.md" ] && basename "$d"; done | paste -s -d ' ' -
}

# ---------- Claude Code ----------
claude_code() {
  claude=${CLAUDE:-claude}
  need "$claude"; need jq
  plugin=plan-relay
  [ "$lang" = en ] || plugin=plan-relay-pt-br
  installed() { "$claude" plugin list --json 2>/dev/null | jq -c '.[] | select(.id | endswith("@plan-relay"))'; }
  case "$action" in
    install)
      if installed | jq -e --arg id "$plugin@plan-relay" --arg s "$scope" 'select(.id == $id and .scope == $s)' >/dev/null 2>&1; then
        say "$plugin@plan-relay is already installed ($scope); to move to the released version: sh install.sh claude-code update"
        return 0
      fi
      known=$("$claude" plugin marketplace list --json 2>/dev/null | jq -r '.[] | select(.name == "plan-relay") | "\(.repo // .url // .path)#\(.ref // "")"')
      if [ -z "$known" ]; then
        "$claude" plugin marketplace add "$repo#$stable" --scope "$scope" || fail "claude plugin marketplace add $repo#$stable failed"
      elif [ "$known" != "$repo#$stable" ]; then
        say "the plan-relay marketplace is already added from ${known%#}; it stays (to switch to the released version: claude plugin marketplace remove plan-relay, then run this again)"
      fi
      "$claude" plugin install "$plugin@plan-relay" --scope "$scope" || fail "claude plugin install $plugin@plan-relay failed"
      say "installed $plugin@plan-relay ($scope); open a new Claude Code session, then /$plugin:check" ;;
    update)
      ids=$(installed | jq -r '.id' | sort -u)
      [ -n "$ids" ] || fail "no plan-relay plugin is installed; run: sh install.sh claude-code install"
      "$claude" plugin marketplace update plan-relay || fail "claude plugin marketplace update plan-relay failed"
      for id in $ids; do "$claude" plugin update "$id" || fail "claude plugin update $id failed"; done
      say "updated: $ids; open a new session (or /reload-plugins) to load it" ;;
    uninstall)
      rows=$(installed | jq -r '"\(.id) \(.scope)"' | sort -u)
      if [ -z "$rows" ]; then say "no plan-relay plugin is installed"; else
        printf '%s\n' "$rows" | while read -r id sc; do
          "$claude" plugin uninstall "$id" --scope "$sc" || fail "claude plugin uninstall $id --scope $sc failed"
        done || exit 1
      fi
      if "$claude" plugin marketplace list --json 2>/dev/null | jq -e 'any(.[]; .name == "plan-relay")' >/dev/null; then
        "$claude" plugin marketplace remove plan-relay || fail "claude plugin marketplace remove plan-relay failed"
      fi
      say "removed; the plugin's data stays in ~/.claude/plugins/data/ until you delete it" ;;
    status)
      rows=$(installed)
      if [ -z "$rows" ]; then say "claude-code: not installed"; return 0; fi
      printf '%s\n' "$rows" | while IFS= read -r row; do
        id=$(printf '%s' "$row" | jq -r .id) v=$(printf '%s' "$row" | jq -r .version)
        sc=$(printf '%s' "$row" | jq -r .scope) path=$(printf '%s' "$row" | jq -r '.installPath // ""')
        say "claude-code: $id $v ($sc) $path"
        [ -z "$path" ] || say "  skills: $(skills_of "$path")"
      done
      src=$("$claude" plugin marketplace list --json 2>/dev/null | jq -r '.[] | select(.name == "plan-relay") | "\(.repo // .url // .path)\(if .ref then "#" + .ref else "" end)"')
      say "  marketplace: ${src:-none}" ;;
  esac
}

# ---------- Antigravity ----------
antigravity() {
  dest=${PLAN_RELAY_PLUGIN_DIR:-$HOME/.gemini/config/plugins/plan-relay}
  current=
  [ -f "$dest/plugin.json" ] && current=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$dest/plugin.json" | head -n 1)
  case "$action" in
    uninstall)
      if [ ! -d "$dest" ]; then say "antigravity: not installed ($dest)"; return 0; fi
      grep -q '"name": *"plan-relay"' "$dest/plugin.json" 2>/dev/null || fail "$dest is not the plan-relay plugin; left as it is"
      rm -rf "$dest" || fail "could not remove $dest"
      say "removed $dest; restart Antigravity (or open a new conversation)"
      return 0 ;;
    status)
      if [ -z "$current" ]; then say "antigravity: not installed ($dest)"; return 0; fi
      say "antigravity: plan-relay $current $dest"
      say "  skills: $(skills_of "$dest")"
      return 0 ;;
  esac
  need curl; need tar; need jq
  if [ -n "$want" ]; then tag=antigravity-v$want; else
    tag=$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=100" \
      | jq -r '[.[] | select(.draft | not) | select(.tag_name | startswith("antigravity-v"))][0].tag_name // empty') \
      || fail "could not read the releases of $repo"
    [ -n "$tag" ] || fail "$repo has no antigravity-v* release yet"
  fi
  version=${tag#antigravity-v}
  [ "$action" = update ] && [ -z "$current" ] && fail "antigravity: not installed; run: sh install.sh antigravity install"
  if [ "$current" = "$version" ]; then say "antigravity: plan-relay $version is already installed ($dest)"; return 0; fi
  [ "$action" = install ] && [ -n "$current" ] && [ -z "$want" ] \
    && { say "antigravity: plan-relay $current is installed; to move to $version: sh install.sh antigravity update"; return 0; }

  work=$(mktemp -d) || exit 1
  trap 'rm -rf "$work"' EXIT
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
  [ -f "$work/x/plan-relay/plugin.json" ] || fail "$file has no plan-relay/plugin.json"

  # Swap in one move, so a failure leaves the old copy in place.
  mkdir -p "$(dirname "$dest")" || fail "could not create $(dirname "$dest")"
  if [ -d "$dest" ]; then mv "$dest" "$work/old" || fail "could not move the old copy aside"; fi
  if ! mv "$work/x/plan-relay" "$dest"; then
    [ ! -d "$work/old" ] || mv "$work/old" "$dest"
    fail "could not write $dest"
  fi
  if [ -n "$current" ]; then say "antigravity: plan-relay $current -> $version ($dest)"
  else say "antigravity: plan-relay $version installed in $dest"; fi
  say "needs node and jq on the PATH; restart Antigravity (or open a new conversation) to load it"
}

# ---------- VS Code ----------
vscode() {
  need "$editor"
  current=$("$editor" --list-extensions --show-versions 2>/dev/null | grep -i "^$extension@" | head -n 1)
  case "$action" in
    install|update)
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
