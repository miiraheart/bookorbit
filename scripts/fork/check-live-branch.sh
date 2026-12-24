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
# Only files the commit holds: git grep in a checkout, plain grep in the exported copy the server gate judges.
if git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  hits=$(git grep -nE "$pattern" -- . ':!scripts/fork/host/live-branch.sh' ':!scripts/fork/check-live-branch.sh'
    git grep -nE "$bare" -- scripts/fork/host ':!scripts/fork/host/live-branch.sh')
else
  hits=$(grep -rInE "$pattern" . \
    --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=coverage \
    --exclude=live-branch.sh --exclude=check-live-branch.sh
    grep -rInE "$bare" scripts/fork/host --exclude=live-branch.sh)
fi
if [ -n "$hits" ]; then
  echo "The live branch or tag is written out here; read it from scripts/fork/host/live-branch.sh instead:"
  echo "$hits" | sort -u
  exit 1
fi
echo "live branch named once: scripts/fork/host/live-branch.sh"
