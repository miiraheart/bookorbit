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
check "worktree with a changed tracked file: refused" "$(live_branch_movable)" "$LIVE_BRANCH is checked out in $WT with uncommitted changes: commit them or put them aside"
move_live_branch "$OLDSHA" 2> /dev/null
check "worktree with a changed tracked file: branch not moved" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$SHA"
check "worktree with a changed tracked file: change kept" "$(cat "$WT/file")" changed

echo one > "$WT/file"
move_live_branch "$OLDSHA"
printf 'cache.bin\n' > "$WT/.git-info-exclude-probe"
git -C "$WT" config core.excludesFile "$WT/.git-info-exclude-probe"
git -C "$REPO" switch -q -c with-cache "$SHA"
echo tracked > "$REPO/cache.bin"
git -C "$REPO" add -f cache.bin
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -m cache
CACHESHA=$(git -C "$REPO" rev-parse HEAD)
echo operator-data > "$WT/cache.bin"
check "an ignored file the move would overwrite: refused" "$(live_branch_movable "$CACHESHA")" \
  "$LIVE_BRANCH is checked out in $WT, where moving to ${CACHESHA:0:9} would overwrite ignored files: cache.bin"
move_live_branch "$CACHESHA" 2> /dev/null
check "an ignored file the move would overwrite: branch not moved" "$(git -C "$REPO" rev-parse "$LIVE_BRANCH")" "$OLDSHA"
check "an ignored file the move would overwrite: kept" "$(cat "$WT/cache.bin")" operator-data
check "an ignored file the move does not touch: movable" "$(live_branch_movable "$SHA" && echo yes)" yes

mv "$WT" "$SCRATCH/folder-removed"
check "worktree folder removed but not pruned: refused" "$(live_branch_movable)" "$LIVE_BRANCH is checked out in $WT, which cannot be read (a removed folder needs git worktree prune)"

# A compose configuration as `docker compose config --format json` writes it: every $ of a value doubled.
CONFIG='{"services":{"bookorbit":{"image":"bookorbit-custom:3.12.0","networks":{"default":null,"t2_proxy":null},
  "volumes":[{"type":"bind","source":"/srv/app/secrets/db-pass","target":"/run/secrets/db-pass"},{"type":"bind","source":"/srv/app/data","target":"/data"}],
  "environment":{"POSTGRES_USER":"book","POSTGRES_PASSWORD":"pa$$word","POSTGRES_HOST":"bookorbit-db","POSTGRES_DB":null,"JWT_SECRET":"not-for-the-probe","DATABASE_URL_FILE":"/run/secrets/db-url"}}},
  "networks":{"default":{"name":"bookorbit_internal"},"t2_proxy":{"name":"t2_proxy","external":true}}}'
# The deploy host and the GitHub gate have jq, so there a missing jq fails; the server gate's Node container has none,
# and says so.
if command -v jq > /dev/null; then
  check "probe: image" "$(probe_image <<< "$CONFIG")" "bookorbit-custom:3.12.0"
  check "probe: the service networks and only its secret files" "$(probe_args <<< "$CONFIG" | paste -sd' ' -)" \
    "--network bookorbit_internal --network t2_proxy -v /srv/app/secrets/db-pass:/run/secrets/db-pass:ro"
  check "probe: database settings only, doubled \$ undone, unset left out" "$(probe_env <<< "$CONFIG" | sort | paste -sd' ' -)" \
    "DATABASE_URL_FILE=/run/secrets/db-url POSTGRES_HOST=bookorbit-db POSTGRES_PASSWORD=pa\$word POSTGRES_USER=book"
elif [ -n "${GITHUB_ACTIONS:-}" ]; then
  check "probe: jq is installed on the GitHub gate" missing installed
else
  echo "skip probe checks: jq is not installed here"
fi

echo "result failures=$failures"
[ "$failures" = 0 ]
