#!/usr/bin/env bash
# Checks the parts of bookorbit-deploy that run without Docker, on throwaway git repositories.
# Usage: bash scripts/fork/test-bookorbit-deploy.sh
set -euo pipefail
DEPLOY="$(cd "$(dirname "$0")" && pwd)/host/bookorbit-deploy"
SCRATCH=$(cd "$(mktemp -d)" && pwd -P)
export BOOKORBIT_FORK_HOME="$SCRATCH" BOOKORBIT_DEPLOY_FUNCTIONS_ONLY=1
# shellcheck source=host/bookorbit-deploy
. "$DEPLOY" test-tag
set +e
failures=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$3], got [$2]"; failures=$((failures + 1)); fi
}

git init -q -b main "$REPO"
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q --allow-empty -m old
OLDSHA=$(git -C "$REPO" rev-parse HEAD)
echo one > "$REPO/file"
git -C "$REPO" add file
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -m new
SHA=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" branch "$LIVE_BRANCH" "$OLDSHA"

check "not checked out: movable" "$(live_branch_movable && echo yes)" yes
move_live_branch "$SHA"
check "not checked out: branch moved forward" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$SHA"
move_live_branch "$OLDSHA"
check "not checked out: branch moved back" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$OLDSHA"

WT="$SCRATCH/live"
git -C "$REPO" worktree add -q "$WT" "$LIVE_BRANCH"
touch "$WT/untracked-note"
check "clean worktree with an untracked file: movable" "$(live_branch_movable && echo yes)" yes
move_live_branch "$SHA"
check "clean worktree: branch moved forward" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$SHA"
check "clean worktree: its files moved with it" "$(cat "$WT/file" 2>/dev/null)" one
check "clean worktree: untracked file kept" "$([ -f "$WT/untracked-note" ] && echo kept)" kept
move_live_branch "$OLDSHA"
check "clean worktree: branch moved back" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$OLDSHA"
check "clean worktree: its files moved back" "$([ -e "$WT/file" ] && echo present || echo gone)" gone

move_live_branch "$SHA"
echo changed > "$WT/file"
check "worktree with a changed tracked file: refused" "$(live_branch_movable)" "$LIVE_BRANCH is checked out in $WT with uncommitted changes"
move_live_branch "$OLDSHA" 2> /dev/null
check "worktree with a changed tracked file: branch not moved" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$SHA"
check "worktree with a changed tracked file: change kept" "$(cat "$WT/file")" changed

echo "result failures=$failures (scratch $SCRATCH)"
[ "$failures" = 0 ]
