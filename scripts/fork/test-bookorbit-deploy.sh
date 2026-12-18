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
check "probe: image" "$(probe_image <<< "$CONFIG")" "bookorbit-custom:3.12.0"
check "probe: the service networks and only its secret files" "$(probe_args <<< "$CONFIG" | paste -sd' ' -)" \
  "--network bookorbit_internal --network t2_proxy -v /srv/app/secrets/db-pass:/run/secrets/db-pass:ro"
check "probe: database settings only, doubled \$ undone, unset left out" "$(probe_env <<< "$CONFIG" | sort | paste -sd' ' -)" \
  "DATABASE_URL_FILE=/run/secrets/db-url POSTGRES_HOST=bookorbit-db POSTGRES_PASSWORD=pa\$word POSTGRES_USER=book"

# The work hold, with the database replaced by a stand-in that writes down each statement and answers from ANSWERS.
SENT="$SCRATCH/sent.sql"
q() {
  printf '%s\n' "$1" >> "$SENT"
  local pattern
  for pattern in "${!ANSWERS[@]}"; do
    [[ "$1" != *"$pattern"* ]] || { printf '%s\n' "${ANSWERS[$pattern]}"; return 0; }
  done
}
app_probe() { echo "idle"; }
declare -A ANSWERS
: > "$SENT"
ANSWERS=(["to_regclass"]=t)
check "hold: supported when the app has the work_holds table" "$(hold_supported && echo yes)" yes
ANSWERS=(["to_regclass"]=f)
check "hold: an older app without the table is not held" "$(hold_supported && echo yes || echo no)" no

: > "$SENT"
ANSWERS=(["insert into work_holds"]=6f9619ff-8b86-4d01-b42d-00cf4fc964ff)
take_hold
check "hold: taken, with its id kept" "$HOLD" 6f9619ff-8b86-4d01-b42d-00cf4fc964ff
check "hold: a stale active hold is expired first" "$(head -1 "$SENT" | grep -c "set status = 'expired', ended_at = now()")" 1
check "hold: taken for 30 minutes by the deploy" "$(sed -n 2p "$SENT" | grep -c "'bookorbit-deploy', now() + interval '30 minutes'")" 1
ANSWERS=()
check "hold: refused when none comes back (another one is active)" "$(take_hold && echo taken || echo refused)" refused
HOLD=6f9619ff-8b86-4d01-b42d-00cf4fc964ff

ANSWERS=(["update work_holds set expires_at"]=1)
check "hold: renewed while it stands" "$(renew_hold && echo yes)" yes
ANSWERS=(["update work_holds set expires_at"]=0)
check "hold: not renewed once it was lifted" "$(renew_hold && echo yes || echo no)" no
ANSWERS=(["acknowledged_at is not null"]=t)
check "hold: the app's acknowledgement is read" "$(hold_acknowledged && echo yes)" yes

: > "$SENT"
ANSWERS=(["count(*)"]=0)
busy_reason held > /dev/null
check "hold: while held, queued read-aloud jobs are not waited for" "$(grep -c "status = 'queued'" "$SENT")" 0
check "hold: grabbed requests count as in flight" "$(grep -c "'searching','grabbed','downloading','importing'" "$SENT")" 1
: > "$SENT"
busy_reason > /dev/null
check "hold: without it, queued read-aloud jobs are waited for" "$(grep -c "status = 'queued'" "$SENT")" 1

: > "$SENT"
ANSWERS=()
release_hold deployed
check "hold: released with its end and its reason, only while still active" \
  "$(grep -c "set status = 'released', ended_at = now(), end_reason = 'deployed' where id = '6f9619ff-8b86-4d01-b42d-00cf4fc964ff' and status = 'active'" "$SENT")" 1
check "hold: forgotten once released" "$HOLD" ""
: > "$SENT"
release_hold deployed
check "hold: nothing sent when there is no hold" "$(wc -l < "$SENT" | tr -d ' ')" 0
HOLD=6f9619ff-8b86-4d01-b42d-00cf4fc964ff
keep_hold > /dev/null
release_hold stopped
check "hold: kept standing when the app is in doubt" "$(wc -l < "$SENT" | tr -d ' ')" 0

: > "$SENT"
HOLD="" HOLD_ACK_TRIES=1
ANSWERS=(["insert into work_holds"]=a1 ["acknowledged_at is not null"]=f)
out=$(hold_new_work 2>&1)
check "hold: an app that never takes up the hold refuses the deploy" "$(grep -c 'did not take up the work hold' <<< "$out")" 1
check "hold: a refused deploy releases its hold on the way out" "$(grep -c "set status = 'released', ended_at = now(), end_reason = 'stopped' where id = 'a1'" "$SENT")" 1
: > "$SENT"
ANSWERS=(["insert into work_holds"]=a2 ["acknowledged_at is not null"]=t)
(hold_new_work > /dev/null)
check "hold: a deploy that stops anywhere releases its hold" "$(grep -c "end_reason = 'stopped' where id = 'a2'" "$SENT")" 1
: > "$SENT"
STATE="$SCRATCH/deploy.state"
printf 'hold=a3\n' > "$STATE"
ANSWERS=(["update work_holds set expires_at"]=1)
(hold_new_work resume > /dev/null)
check "hold: a resume carries on the interrupted deploy's hold" "$(grep -c "expires_at = now() + interval '30 minutes' where id = 'a3'" "$SENT"):$(grep -c 'insert into work_holds' "$SENT")" 1:0

echo "result failures=$failures"
[ "$failures" = 0 ]
