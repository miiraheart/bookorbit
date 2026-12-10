#!/usr/bin/env bash
# Copies indexer plugins from plugins/indexers into a BookOrbit data directory.
# Usage: scripts/install-indexer-plugins.sh <data-dir> <plugin> [<plugin> ...]
#   <data-dir>  the app data directory that holds plugins/indexers (for example /data on the
#               container, or the host folder mounted there)
#   <plugin>    a directory name under plugins/indexers, or "all"
# Each existing index.mjs is kept beside the new one as index.mjs.bak-<UTC timestamp> first.
# The update state file (.update-state.json) is never touched. Restart the app afterwards, or
# install through the settings page, so the running process loads the new file.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_root="$repo_root/plugins/indexers"

if [ "$#" -lt 2 ]; then
  echo "usage: $0 <data-dir> <plugin|all> [<plugin> ...]" >&2
  exit 2
fi

data_dir="$1"
shift
target_root="$data_dir/plugins/indexers"
if [ ! -d "$target_root" ]; then
  echo "no plugin directory at $target_root" >&2
  exit 3
fi

if [ "$1" = "all" ]; then
  set -- $(cd "$source_root" && ls -d */ | tr -d '/')
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
for name in "$@"; do
  case "$name" in
    */* | .* | "") echo "refusing plugin name: $name" >&2; exit 4 ;;
  esac
  source_file="$source_root/$name/index.mjs"
  if [ ! -f "$source_file" ]; then
    echo "no such plugin in the repository: $name" >&2
    exit 5
  fi
  if command -v node >/dev/null && ! node --check "$source_file" 2>/dev/null; then
    echo "syntax check failed for $source_file" >&2
    exit 6
  fi
  target_dir="$target_root/$name"
  mkdir -p "$target_dir"
  if [ -f "$target_dir/index.mjs" ]; then
    if cmp -s "$source_file" "$target_dir/index.mjs"; then
      echo "$name: already up to date"
      continue
    fi
    cp -p "$target_dir/index.mjs" "$target_dir/index.mjs.bak-$stamp"
    echo "$name: previous file kept as index.mjs.bak-$stamp"
  fi
  cp "$source_file" "$target_dir/index.mjs.new-$stamp"
  mv "$target_dir/index.mjs.new-$stamp" "$target_dir/index.mjs"
  echo "$name: installed $(sha256sum "$target_dir/index.mjs" | cut -c1-12)"
done
