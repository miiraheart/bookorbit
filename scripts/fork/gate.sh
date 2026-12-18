#!/usr/bin/env bash
# The fork's gate: every check, on the tree as it stands. Nothing goes live unless this passed on that commit.
# Run inside a Node 24 environment with dependencies installed, as an ordinary user, with name resolution:
# some tests check file permissions and resolve host names. FORK_GATE_OUT names the folder for the step logs.
# FORK_GATE_SKIP and FORK_GATE_WAIVABLE are set by the server runner only (bookorbit-gate); see the server tests step.
# FORK_GATE_PART picks what runs: all (default, the server runner), checks (every step but the e2e specs) or e2e (the
# builds and the e2e specs only). The pull request runner runs checks and e2e as two jobs side by side.
# The e2e specs need E2E_DATABASE_URL: a Postgres server the runner started for this run alone, with a database
# name ending in _e2e. The gate drops and recreates databases on it.
# Usage: scripts/fork/gate.sh [max test workers, default 4]
set -u
cd "$(dirname "$0")/../.."
WORKERS="${1:-4}"
PART="${FORK_GATE_PART:-all}"
case "$PART" in all | checks | e2e) ;; *) echo "FORK_GATE_PART=$PART: use all, checks or e2e"; exit 2;; esac
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=6144}"
export BO_TEST_MAX_WORKERS="$WORKERS"
OUT="${FORK_GATE_OUT:-/tmp/fork-gate-$$}"
mkdir -p "$OUT"
failed=0
n=0
step() {
  name="$1"; dir="$2"; shift 2
  n=$((n + 1))
  log="$OUT/$(printf '%02d' "$n")-$(echo "$name" | tr ' ' '-').log"
  start=$(date +%s)
  prior_failed=$failed
  if (cd "$dir" && "$@") > "$log" 2>&1; then verdict=PASS; else verdict=FAIL; failed=1; fi
  echo "[$verdict] $name ($(( $(date +%s) - start ))s): $(grep -vE '^[[:space:]]*$' "$log" | sed 's/\x1b\[[0-9;]*m//g' | grep -E 'Tests |Test Files |error|Error|problems|warnings and|✖' | tail -2 | tr '\n' ' ' | cut -c1-200)"
  if [ "$verdict" = FAIL ]; then grep -vE '^[[:space:]]*$' "$log" | sed 's/\x1b\[[0-9;]*m//g' | tail -40; fi
}
step "shared types build"      packages/types npx tsc -p tsconfig.json
step "plugin api build"        packages/plugin-api npx tsc -p tsconfig.json
if [ "$PART" != e2e ]; then
step "server lint"             server node ./node_modules/eslint/bin/eslint.js "{src,apps,libs,test}/**/*.ts"
step "server types"            server npx tsc --noEmit -p tsconfig.build.json
step "background work is a job" server npx vitest run --maxWorkers="$WORKERS" src/modules/architecture
# Only the server runner sets FORK_GATE_SKIP: the files of known-upstream-failures.txt in mode skip that its host
# checked are byte for byte the upstream file in the judged commit, with the reviewed list mounted over this copy's.
# Those files do not run here; the pull request runner still runs them. Each one is printed with its reason, every
# run. A name that is not listed in mode skip is not skipped and fails the gate.
skip_args=()
for f in ${FORK_GATE_SKIP:-}; do
  case "$f" in *.e2e-spec.ts) continue ;; esac
  why=$(awk -v f="$f" '$1 == f && $2 == "skip" { $1 = ""; $2 = ""; sub(/^ +/, ""); print; exit }' scripts/fork/known-upstream-failures.txt)
  if [ -n "$why" ]; then
    skip_args+=(--exclude "$f")
    echo "[SKIPPED] server tests: $f not run on this runner (listed upstream test, unchanged): $why"
  else
    echo "[FAIL] server tests: $f was passed to skip but is not listed in mode skip in known-upstream-failures.txt"
    failed=1
  fi
done
step "server tests"            server npx vitest run --maxWorkers="$WORKERS" --exclude test/scanner-scenarios.e2e-spec.ts --exclude test/scanner-file-operations.e2e-spec.ts ${skip_args[@]+"${skip_args[@]}"}
if [ "$verdict" = FAIL ] && [ -n "${FORK_GATE_WAIVABLE:-}" ]; then
  # Only the server runner sets FORK_GATE_WAIVABLE: the files of known-upstream-failures.txt in mode rerun that its
  # host checked are byte for byte the upstream file in the judged commit. They fail now and then on that runner's
  # coarse clock; a change that breaks the code they test makes them fail every time. So a failure only in those files is waived
  # when the files pass on one of three reruns, and it is printed, every time. Everywhere else, the pull request
  # runner included, nothing is waived and nothing is skipped.
  bad=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E '^ FAIL ' | sed -E 's/^ FAIL +([^ ]+).*/\1/' | sort -u)
  unknown=$(for f in $bad; do
    case " $FORK_GATE_WAIVABLE " in *" $f "*) ;; *) echo "$f" ;; esac
  done)
  # Errors thrown outside any test fail the run without naming a file: they are never excused.
  loose=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -cE 'Unhandled (Errors?|Rejection)|^ +Errors +[0-9]+ errors?')
  if [ -n "$bad" ] && [ -z "$unknown" ] && [ "$loose" = 0 ]; then
    waived=0
    for attempt in 1 2 3; do
      # shellcheck disable=SC2086
      if (cd server && npx vitest run --maxWorkers="$WORKERS" $bad) >> "$log.rerun" 2>&1; then
        echo "[LISTED] failed on this runner, unchanged upstream tests, passed on rerun $attempt: $(echo $bad)"
        failed=$prior_failed
        waived=1
        break
      fi
    done
    [ "$waived" = 1 ] || echo "[FAIL] listed upstream tests failed three reruns too, so the code they test is broken: $(echo $bad)"
  fi
fi
step "client wording"          client node ./scripts/validate-locales.mjs
step "client styles"           client node ./scripts/validate-styles.mjs
step "client lint"             client sh -c "npx oxlint src && npx eslint src --max-warnings 0"
# Its own heap, as the client's type-check script sets: NODE_OPTIONS above is sized for the other steps.
step "client types"            client node --max-old-space-size=8192 ./node_modules/vue-tsc/bin/vue-tsc.js --build
step "ui registry"             client npx vitest run --maxWorkers="$WORKERS" src/__tests__/ui-registry.spec.ts
step "client tests"            client npx vitest run --maxWorkers="$WORKERS"
fi

if [ "$PART" != checks ]; then
  # Specs the gate never runs, with why. They are named here, in the reviewed gate.sh, so the judged commit cannot shrink
  # the run: every other server/test/*.e2e-spec.ts runs, each on a fresh database, and one that runs no test fails.
  E2E_NOT_RUN='
test/mergerfs-inode.e2e-spec.ts needs a MergerFS mount and skips itself without one
test/overlap-repro.e2e-spec.ts upstream reproduction of issue 1094, part of no upstream suite
'
  E2E_SPEC_MINUTES=15
  e2e_db() {
    # The run database again, as a copy of the migrated template: a fresh database for every spec file, in a second.
    (cd server && node -e '
const { Client } = require("pg");
const [url] = process.argv.slice(1);
const target = new URL(url);
const name = decodeURIComponent(target.pathname.slice(1));
const template = name.replace(/_e2e$/, "_tpl_e2e");
const admin = new URL(url);
admin.pathname = "/postgres";
const client = new Client({ connectionString: admin.toString() });
(async () => {
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
  await client.end();
})().catch((error) => { console.error(error.message); process.exit(1); });
' "$@")
  }
  e2e_step() {
    local db="${E2E_DATABASE_URL:-}" name template_url spec base reason dir executed ran=0 bad=0
    if [ -z "$db" ]; then
      echo "[FAIL] server e2e: no E2E_DATABASE_URL, so no spec ran. The runner starts a Postgres for the gate and passes its address."
      return 1
    fi
    name=$(node -e 'console.log(decodeURIComponent(new URL(process.argv[1]).pathname.slice(1)))' "$db")
    case "$name" in *_e2e) ;; *) echo "[FAIL] server e2e: database $name does not end in _e2e"; return 1;; esac
    for f in $(echo "$E2E_NOT_RUN" | awk 'NF { print $1 }'); do
      [ -f "server/$f" ] || { echo "[FAIL] server e2e: $f is named as not run but does not exist"; bad=1; }
    done
    template_url="${db%/*}/${name%_e2e}_tpl_e2e"
    mkdir -p "$OUT/e2e"
    if ! (cd server && E2E_DATABASE_URL="$template_url" npx tsx src/scripts/db-prepare-e2e.ts &&
      DATABASE_URL="$template_url" npx tsx src/scripts/migrate.ts) > "$OUT/e2e/00-template.log" 2>&1; then
      tail -20 "$OUT/e2e/00-template.log"
      echo "[FAIL] server e2e: could not prepare and migrate the template database"
      return 1
    fi
    for spec in $(cd server && ls test/*.e2e-spec.ts | sort); do
      base=$(basename "$spec" .e2e-spec.ts)
      reason=$(echo "$E2E_NOT_RUN" | awk -v f="$spec" '$1 == f { $1 = ""; sub(/^ +/, ""); print }')
      if [ -z "$reason" ]; then
        for f in ${FORK_GATE_SKIP:-}; do
          [ "$spec" = "$f" ] || continue
          reason=$(awk -v f="$f" '$1 == f && $2 == "skip" { $1 = ""; $2 = ""; sub(/^ +/, ""); print; exit }' scripts/fork/known-upstream-failures.txt)
        done
      fi
      if [ -n "$reason" ]; then
        echo "[SKIPPED] server e2e: $spec: $reason"
        continue
      fi
      if ! e2e_db "$db" > "$OUT/e2e/$base.log" 2>&1; then
        echo "[FAIL] server e2e: $spec: could not give it a fresh database"; bad=1; continue
      fi
      # Its own folders too, so no spec reads what an earlier one left in the library, data or temp folders.
      dir=$(mktemp -d)
      mkdir -p "$dir/books" "$dir/data" "$dir/tmp"
      if (cd server && NODE_ENV=test JWT_SECRET=fork-gate-e2e-secret-0001 JWT_EXPIRES_IN=15m JWT_REFRESH_EXPIRES_IN=7d \
        APP_URL=http://localhost:6263 BOOKS_PATH="$dir/books" APP_DATA_PATH="$dir/data" TMPDIR="$dir/tmp" \
        E2E_DATABASE_URL="$db" JUNIT_OUTPUT="$OUT/e2e/$base.xml" \
        timeout -k 30 "${E2E_SPEC_MINUTES}m" npx vitest run --config vitest.config.e2e.ts "$spec" \
        --reporter=default --reporter=junit --outputFile.junit="$OUT/e2e/$base.xml") >> "$OUT/e2e/$base.log" 2>&1; then
        executed=$(node -e '
const xml = require("fs").readFileSync(process.argv[1], "utf8");
const count = (tag) => (xml.match(new RegExp("<" + tag + "[ />]", "g")) ?? []).length;
console.log(count("testcase") - count("skipped"));
' "$OUT/e2e/$base.xml" 2>/dev/null)
        if [ "${executed:-0}" -gt 0 ]; then
          ran=$((ran + 1))
        else
          echo "[FAIL] server e2e: $spec ran no test"; bad=1
        fi
      else
        echo "[FAIL] server e2e: $spec (log e2e/$base.log)"
        sed 's/\x1b\[[0-9;]*m//g' "$OUT/e2e/$base.log" | grep -E 'FAIL|Error|✗|×' | head -8
        bad=1
      fi
    done
    echo "server e2e: $ran spec files passed"
    return "$bad"
  }
  start=$(date +%s)
  if e2e_step > "$OUT/server-e2e.log" 2>&1; then verdict=PASS; else verdict=FAIL; failed=1; fi
  echo "[$verdict] server e2e ($(( $(date +%s) - start ))s): $(tail -1 "$OUT/server-e2e.log")"
  grep -E '^\[(SKIPPED|FAIL)\]' "$OUT/server-e2e.log"
  [ "$verdict" = PASS ] || grep -vE '^\[(SKIPPED|FAIL)\]' "$OUT/server-e2e.log" | tail -40
fi
echo "step logs: $OUT"
if [ "$failed" = 0 ]; then echo "GATE PASS"; else echo "GATE FAIL"; fi
exit "$failed"
