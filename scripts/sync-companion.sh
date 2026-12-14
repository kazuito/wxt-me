#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
output="$root/apps/companion/.output/chrome-mv3"
bundled="$root/packages/wxt-me/dist/companion"

if [[ -n "${WXTME_HOME:-}" ]]; then
  home="$WXTME_HOME"
elif [[ "$(uname)" == "Darwin" ]]; then
  home="$HOME/Library/Application Support/wxt-me"
else
  data="${XDG_DATA_HOME:-}"
  [[ "$data" == /* ]] || data="$HOME/.local/share"
  home="$data/wxt-me"
fi
installed="$home/companion"

(cd "$root" && bun run --filter companion build)

for dir in "$bundled" "$installed"; do
  mkdir -p "$dir"
  rsync -a --delete "$output/" "$dir/"
  echo "Copied Companion to $dir"
done

echo "Reload \"WXT Me Companion\" in chrome://extensions to apply."
