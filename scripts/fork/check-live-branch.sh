#!/usr/bin/env bash
# The live branch and the live image tag are named once, in scripts/fork/host/live-branch.sh. A copy written out
# anywhere else goes stale on the next release line, so the gate fails on one: a fork branch (audibox/1.2.3), a
# port branch (port/1.2.3-...), a live image (bookorbit-custom:1.2.3) or an example tag (1.2.3-gate1).
# In the host commands a bare 1.2.3 counts too: there it can only be the live tag. Upstream release tags such as
# v3.12.0 name upstream, not the fork, and are not matched.
set -u
cd "$(dirname "$0")/../.."
pattern='audibox/[0-9]+\.[0-9]+|port/[0-9]+\.[0-9]+\.[0-9]+|bookorbit-custom:[0-9]+\.[0-9]+|[0-9]+\.[0-9]+\.[0-9]+-gate[0-9]'
bare='(^|[^v0-9.])[0-9]+\.[0-9]+\.[0-9]+([^0-9.]|$)'
# Finding nothing is exit 1; anything above is a search that did not read everything (an unreadable file, a folder
# that is gone), which must never pass for a clean tree.
search() {
  "$@"
  [ $? -le 1 ] || exit 2
}
# git grep reads the tracked files of a checkout. The copy the server gate judges has no usable git folder: there plain
# grep reads everything but installed packages and build output, and the two files that hold the names are left out by
# their exact path, as git grep does.
if git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  hits=$(search git grep -nE "$pattern" -- . ':!scripts/fork/host/live-branch.sh' ':!scripts/fork/check-live-branch.sh'
    search git grep -nE "$bare" -- scripts/fork/host ':!scripts/fork/host/live-branch.sh')
else
  hits=$(search grep -rInE "$pattern" . --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=coverage
    search grep -rInE "$bare" ./scripts/fork/host)
fi
[ $? = 0 ] || { echo "[FAIL] the search for the live branch and tag did not read every file"; exit 2; }
[ -s scripts/fork/host/live-branch.sh ] || { echo "[FAIL] no scripts/fork/host/live-branch.sh"; exit 2; }
hits=$(printf '%s' "$hits" | grep -vE '^\./scripts/fork/(host/live-branch|check-live-branch)\.sh:')
if [ -n "$hits" ]; then
  echo "The live branch or tag is written out here; read it from scripts/fork/host/live-branch.sh instead:"
  echo "$hits" | sort -u
  exit 1
fi
echo "live branch named once: scripts/fork/host/live-branch.sh"
