#!/usr/bin/env bash
# Takes the screenshots of one page list on a release copy, on the server.
# Usage: bash scripts/fork/browser/run-shots.sh <copy app container, e.g. rel8-app> <page list name, e.g. pr131-file-problems> <run name>
# Shots land in smoke/ui-shots/<run>; nothing runs against the live app (copy-guard.sh), and it signs in as the copy's
# first account, which carries the test password of smoke/smoke312b-creds on every copy. The check runs inside the d3-shots container, which reaches the copies.
set -euo pipefail
APP="${1:?copy app container, e.g. rel8-app}"
LIST="${2:?page list name in scripts/fork/browser/pages}"
RUN="${3:?run name}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SMOKE="${BOOKORBIT_SMOKE_HOME:-$HOME/forks/bookorbit/smoke}"
WORK="$SMOKE/ui-shots"
case "$RUN" in *[!a-z0-9-]* | "") echo "refused: run name: lowercase letters, digits and dashes"; exit 2 ;; esac
[ -f "$HERE/pages/$LIST.json" ] || { echo "refused: no page list $HERE/pages/$LIST.json"; exit 2; }
# shellcheck source=copy-guard.sh
. "$HERE/copy-guard.sh"
copy_guard "$APP" || exit 2
DB="${APP%-app}-db"
[ "$(docker inspect "$DB" --format '{{.State.Running}}' 2> /dev/null)" = true ] || { echo "refused: the copy's database $DB is not running"; exit 2; }
docker inspect d3-shots --format '{{.State.Running}}' 2> /dev/null | grep -qx true || { echo "refused: the d3-shots container is not running"; exit 2; }

# shellcheck disable=SC1091
. "$SMOKE/smoke312b-creds"
WUSER=$(docker exec "$DB" psql -U bookorbit -d bookorbit -Atc "select username from users where id = 1")
OUT="$WORK/$RUN"
SCRIPTS="$WORK/fork-browser/$RUN"
mkdir -p "$OUT" "$SCRIPTS"
# One run per name at a time, each with its own copy of the scripts: two branches may shoot at once.
exec 9>> "$WORK/$RUN.lock"
flock -n 9 || { echo "refused: a run named $RUN is going on"; exit 2; }
chmod 777 "$OUT"
cp "$HERE"/lib-browser.js "$HERE"/copy-target.js "$HERE"/shot-spec.js "$HERE"/shoot.js "$HERE"/shot-run.js "$HERE"/navigation.js "$HERE/pages/$LIST.json" "$SCRIPTS/"

echo "shooting $LIST on $APP into $OUT"
# The limit runs inside the container: around docker exec it would end only the client and leave the browser going. The
# account goes through the environment, never the command line, which every user of the host can read.
export WUSER WPW="$PW"
docker exec -e WUSER -e WPW -e BASE_URL="http://$APP:3000" -e OUTDIR="/work/$RUN" \
  -e PROFILE="$RUN-$(date +%s)" -e SPEC="/work/fork-browser/$RUN/$LIST.json" -w /work d3-shots timeout -k 10 3600 node "/work/fork-browser/$RUN/shoot.js" 2>&1 \
  | hide_text "$WUSER" | tee "$OUT/run.log"
exit "${PIPESTATUS[0]}"
