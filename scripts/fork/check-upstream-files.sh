#!/usr/bin/env bash
# The files a change takes, byte for byte, from an upstream release it merges: one per line, path, tab, tag. Such a gate
# file is upstream's change, not the fork's (check-guard-changes.mjs). A release counts only when
#   - upstream-releases.txt of the base (the live branch) names its tag and commit,
#   - that tag, as the runner fetched it from upstream's own repository into refs/upstream-tags, is that commit,
#   - the change merges that commit, and the base does not hold it yet.
# A file counts only when the fork had not changed it: taking upstream's version of a file the fork edited drops the
# fork's own rules. A file the change deletes never counts.
# Usage: check-upstream-files.sh <repository> <base commit> <head of the change> [commit of the judged tree]
# The tree is the head's own, or the merge of the head into the base, which a shallow checkout shows without its parents.
set -euo pipefail
repo=$1 base=$2 head=$3 tree=${4:-$3}
git() { command git -C "$repo" "$@"; }
entry() { git ls-tree "$1" -- ":(literal,top)$2" | cut -f1; }
list=scripts/fork/upstream-releases.txt
[ -n "$(git ls-tree "$base" -- "$list")" ] || exit 0
releases=$(git show "$base:$list")
while read -r tag commit _; do
  case "$tag" in '' | '#'*) continue ;; esac
  [ "$(git rev-parse --verify --quiet "refs/upstream-tags/$tag^{commit}" || true)" = "$commit" ] ||
    { echo "upstream $tag does not count: its tag is not at the accepted commit $commit" >&2; continue; }
  git merge-base --is-ancestor "$commit" "$head" || continue
  ! git merge-base --is-ancestor "$commit" "$base" || continue
  before=$(git merge-base "$base" "$commit")
  while IFS= read -r -d '' file; do
    case "$file" in *$'\t'* | *$'\n'*) continue ;; esac
    [ "$(entry "$tree" "$file")" = "$(entry "$commit" "$file")" ] || continue
    [ "$(entry "$base" "$file")" = "$(entry "$before" "$file")" ] || continue
    printf '%s\t%s\n' "$file" "$tag"
  done < <(git diff --name-only -z --no-renames --no-relative --diff-filter=d "$base" "$tree")
done <<< "$releases"
