#!/usr/bin/env bash
# Runs the reader browser checks against a release copy on the server, never against live.
# Usage: run-on-copy.sh <copy app container> <copy database container> <run name> [aids|tapseek|all]
# Needs: the d3-shots browser container on the copy's network, the smoke account credentials file, and a
# narrated EPUB (BOOK, FILE, SECTION; defaults are the one the release checks use).
# Writes facts, console logs and screenshots to the smoke folder (reader-checks/<run name>) and prints a summary.
set -u
APP=${1:?copy app container, for example rel8-app}
DB=${2:?copy database container, for example rel8-db}
RUN=${3:?run name, for example rel8}
WHICH=${4:-all}
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/copy-guard.sh"
copy_guard "$APP" || exit 2
case "$DB" in bookorbit-db | *bookorbit*) echo "refused: $DB is the live database"; exit 2 ;; *-db) ;; *) echo "refused: $DB is not a copy database (expected <name>-db)"; exit 2 ;; esac
BOOK=${BOOK:-6498}; FILE=${FILE:-24283}; SECTION=${SECTION:-30}
SMOKE="${BOOKORBIT_FORK_HOME:-$HOME/forks/bookorbit}/smoke"
WORK=$SMOKE/ui-shots
DIR=$WORK/reader-checks/$RUN
mkdir -p "$WORK/fork-browser" "$DIR"; chmod 777 "$DIR"
cp "$HERE"/lib-browser.js "$HERE"/copy-target.js "$HERE"/check-reading-aids.js "$HERE"/check-tapseek.js "$WORK/fork-browser/"
. "$SMOKE/smoke312b-creds"
# Handed to the browser through the environment, so the password never shows in a process listing.
export WPW="$PW"
psql_copy() { docker exec "$DB" psql -U bookorbit -d bookorbit -At -c "$1" </dev/null; }
WUSER=$(psql_copy "select username from users where id=1")

# The account's epub reader defaults for each case: the reader loads them from the server on open.
declare -A SETTINGS=(
  [lines-scrolled]='{"flow":"scrolled","maxLineChars":30}'
  [lines-paged]='{"flow":"paginated","maxLineChars":30,"maxColumnCount":2}'
  [columns]='{"flow":"paginated","maxLineChars":null,"maxColumnCount":2,"maxInlineSize":600}'
  [ruler]='{"flow":"paginated","readingRuler":true}'
  [follow]='{"flow":"paginated","readAlongScrolledView":true,"readAlongFollow":"middle"}'
  [follow-reduced]='{"flow":"paginated","readAlongScrolledView":true,"readAlongFollow":"middle"}'
)
seed() {
  psql_copy "delete from reader_preferences where user_id = 1 and book_file_id = $FILE" >/dev/null
  psql_copy "delete from reader_default_preferences where user_id = 1 and format_group = 'epub'" >/dev/null
  psql_copy "insert into reader_default_preferences (user_id, format_group, settings) values (1, 'epub', '$1'::jsonb)" >/dev/null
}
# Whether each audio file the engine played arrived whole: its size against the size of an audio entry in the
# book's EPUB on disk (read from the zip directory only, on the host, through the copy app's mounts).
audio_whole() {
  local inside host
  inside=$(psql_copy "select absolute_path from book_files where id = $FILE")
  host=$(docker inspect "$APP" --format '{{range .Mounts}}{{.Destination}}={{.Source}}{{"\n"}}{{end}}' | while IFS== read -r dest src; do
    case "$inside" in "$dest"/*) echo "$src${inside#"$dest"}"; break ;; esac
  done)
  [ -f "$host" ] || { echo "fact audio files arrive whole {\"pass\":false,\"error\":\"book file not found on the host\"}"; return; }
  nice -n 10 python3 - "$host" "$DIR" <<'PY'
import glob, json, sys, zipfile
entries = {i.file_size: i.filename for i in zipfile.ZipFile(sys.argv[1]).infolist() if i.filename.lower().endswith(('.mp4', '.m4a', '.mp3', '.aac', '.ogg', '.opus'))}
for path in sorted(glob.glob(sys.argv[2] + '/facts-tapseek-*.json')):
    facts = json.load(open(path))
    blobs = next((f['value']['blobs'] for f in facts if f['name'] == 'audio files the engine played'), None)
    if not blobs:
        continue
    played = [b['size'] for b in blobs]
    missing = [s for s in played if s not in entries]
    print('fact', path.rsplit('-', 1)[-1][:-5], 'audio files arrive whole', json.dumps({'pass': not missing, 'played': played, 'matched': [entries.get(s) for s in played], 'notInBook': missing}))
PY
}
browse() { # script mode case
  timeout 1800 docker exec -e WUSER="$WUSER" -e WPW -e BASE_URL="http://$APP:3000" -e MODE="$2" -e CASE="${3:-}" -e RUN="$RUN" \
    -e OUTDIR="/work/reader-checks/$RUN" -e BOOK="$BOOK" -e FILE="$FILE" -e SECTION="$SECTION" -e PROFILE="$RUN-$2-${3:-x}-$(date +%s)" \
    -w /work/fork-browser d3-shots node "/work/fork-browser/$1" </dev/null 2>&1 | sed -E "s/$WUSER/<user>/g" | cut -c1-3000
}
{
  echo "=== start $(date -u +%FT%TZ) app=$APP commit=$(docker inspect "$APP" --format '{{index .Config.Labels "fork.commit"}}') load=$(cut -d' ' -f1-3 /proc/loadavg)"
  if [ "$WHICH" = aids ] || [ "$WHICH" = all ]; then
    for m in d m; do
      for c in lines-scrolled lines-paged columns ruler follow follow-reduced; do
        echo "=== aids $m $c"
        seed "${SETTINGS[$c]}"
        browse check-reading-aids.js "$m" "$c"
      done
    done
  fi
  if [ "$WHICH" = tapseek ] || [ "$WHICH" = all ]; then
    for m in d m; do
      echo "=== tapseek $m"
      seed '{"flow":"paginated"}'
      browse check-tapseek.js "$m"
    done
    audio_whole
  fi
  psql_copy "delete from reader_default_preferences where user_id = 1 and format_group = 'epub'" >/dev/null
  echo "=== end $(date -u +%FT%TZ)"
} > "$DIR/run.log" 2>&1
grep -h '^===\|^fact\|^result' "$DIR/run.log" | cut -c1-700 > "$DIR/summary.txt"
cat "$DIR/summary.txt"
echo "evidence: $DIR"
