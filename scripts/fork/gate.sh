#!/usr/bin/env bash
# The fork's gate: every check, on the tree as it stands. Nothing goes live unless this passed on that commit.
# Run inside a Node 24 environment with dependencies installed, as an ordinary user, with name resolution:
# some tests check file permissions and resolve host names. FORK_GATE_OUT names the folder for the step logs.
# FORK_GATE_SKIP and FORK_GATE_WAIVABLE are set by the server runner only (bookorbit-gate); see the server tests step.
# FORK_GATE_PART picks what runs: all (the default, and what the server runner runs), checks (every step but the
# database cases) or database (the two builds and the database cases). The pull request runner runs checks and
# database as two jobs side by side and passes only when both did.
# Usage: scripts/fork/gate.sh [max test workers, default 4]
set -u
cd "$(dirname "$0")/../.."
WORKERS="${1:-4}"
PART="${FORK_GATE_PART:-all}"
case "$PART" in all | checks | database) ;; *) echo "FORK_GATE_PART=$PART: use all, checks or database"; exit 2 ;; esac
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
  echo "[$verdict] $name ($(( $(date +%s) - start ))s): $(grep -vE '^[[:space:]]*$' "$log" | sed 's/\x1b\[[0-9;]*m//g' | grep -E 'Tests |Test Files |error|Error|problems|warnings and|✖|^Commits [0-9]+ checked|^Commits not checked|^Guard ' | tail -2 | tr '\n' ' ' | cut -c1-200)"
  if [ "$verdict" = FAIL ]; then grep -vE '^[[:space:]]*$' "$log" | sed 's/\x1b\[[0-9;]*m//g' | tail -40; fi
}
step "shared types build"      packages/types npx tsc -p tsconfig.json
step "plugin api build"        packages/plugin-api npx tsc -p tsconfig.json
if [ "$PART" != database ]; then
step "server lint"             server node ./node_modules/eslint/bin/eslint.js "{src,apps,libs,test}/**/*.ts"
step "server types"            server npx tsc --noEmit -p tsconfig.build.json
step "background work is a job" server npx vitest run --maxWorkers="$WORKERS" src/modules/architecture
# The change is described by the runner: its commits and merges (no upstream commits), its diff, and the checkers of the
# live branch it is judged by (FORK_GATE_TRUSTED_CHECKERS), so a change cannot loosen the check that judges it; a
# checker the live branch does not have yet runs from the change.
checker() { if [ -f "${FORK_GATE_TRUSTED_CHECKERS:-/nonexistent}/$1" ]; then echo "$FORK_GATE_TRUSTED_CHECKERS/$1"; else echo "scripts/fork/$1"; fi; }
if [ -n "${FORK_GATE_COMMITS:-}" ]; then
  step "commit messages"       . node "$(checker check-commits.mjs)" "$FORK_GATE_COMMITS" ${FORK_GATE_MERGES:+"$FORK_GATE_MERGES"}
  [ -n "${FORK_GATE_MERGES:-}" ] || echo "[SKIPPED] merge messages: the runner gave no list of merges (FORK_GATE_MERGES)"
else
  echo "[SKIPPED] commit messages: the runner gave no commit list (FORK_GATE_COMMITS)"
fi
# A change to the gate, its lists or its baselines comes on its own, with a "Guard:" reason (check-guard-changes.mjs).
if [ -n "${FORK_GATE_COMMITS:-}" ] && [ -n "${FORK_GATE_DIFF:-}" ]; then
  step "guard changes"         . node "$(checker check-guard-changes.mjs)" "$FORK_GATE_DIFF" "$FORK_GATE_COMMITS" ${FORK_GATE_UPSTREAM_FILES:+"$FORK_GATE_UPSTREAM_FILES"}
  grep '^\[NOTE\]' "$log"
else
  echo "[SKIPPED] guard changes: the runner gave no diff and commit list (FORK_GATE_DIFF, FORK_GATE_COMMITS)"
fi
# The merges of live no server gate judged yet (FORK_GATE_EARLIER, server runner only), each on its own and by the
# checkers live had before it. One older than a checker is not judged by that checker, and that is printed.
for earlier in ${FORK_GATE_EARLIER:+"$FORK_GATE_EARLIER"/*/}; do
  [ -d "$earlier" ] || continue
  merge=$(basename "$earlier")
  if [ -f "$earlier/checkers/check-commits.mjs" ]; then
    step "commit messages of earlier merge $merge" . node "$earlier/checkers/check-commits.mjs" "$earlier/commits" "$earlier/merges"
  else
    echo "[SKIPPED] commit messages of earlier merge $merge: live had no check for them yet"
  fi
  if [ -f "$earlier/checkers/check-guard-changes.mjs" ]; then
    step "guard changes of earlier merge $merge" . env FORK_GATE_JUDGED="$earlier/judged" \
      node "$earlier/checkers/check-guard-changes.mjs" "$earlier/diff" "$earlier/commits" "$earlier/upstream-files"
    grep '^\[NOTE\]' "$log"
  else
    echo "[SKIPPED] guard changes of earlier merge $merge: live had no check for them yet"
  fi
done
step "guard check cases"       . bash scripts/fork/test-guard-checks.sh
# Only the server runner sets FORK_GATE_SKIP: the files of known-upstream-failures.txt in mode skip that its host
# checked are byte for byte the upstream file in the judged commit, with the reviewed list mounted over this copy's.
# Those files do not run here; the pull request runner still runs them. Each one is printed with its reason, every
# run. A name that is not listed in mode skip is not skipped and fails the gate.
skip_args=()
for f in ${FORK_GATE_SKIP:-}; do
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
# Copies the e2e database to its template (save) or the template back over it (restore), on the server's pg client.
database_copy() {
  (cd server && node -e '
    const { Client } = require("pg");
    const url = new URL(process.env.E2E_DATABASE_URL);
    const work = decodeURIComponent(url.pathname.slice(1)), template = "tpl_" + work;
    if (!/^[A-Za-z0-9_]+_e2e$/.test(work)) throw new Error(`refusing to copy over "${work}": the name must end in _e2e`);
    const [from, to] = process.argv[1] === "save" ? [work, template] : [template, work];
    url.pathname = "/postgres";
    const admin = new Client({ connectionString: url.toString() });
    (async () => {
      await admin.connect();
      await admin.query(`DROP DATABASE IF EXISTS "${to}" WITH (FORCE)`);
      await admin.query(`CREATE DATABASE "${to}" TEMPLATE "${from}" STRATEGY FILE_COPY`);
      await admin.end();
    })().catch((e) => { console.error(e.message); process.exit(1); });
  ' "$1")
}

# Every server/test/**/*.e2e-spec.ts file against the throwaway Postgres named by FORK_GATE_DB_URL (pgvector pg18),
# each on a fresh copy of a database reset and migrated once by the commit's own e2e:db:prepare. Without one the
# step fails: no commit passes untested SQL.
# known-database-failures.txt names, with its bead and reason, a file that is not run (*) or a test that may fail;
# each entry is printed every run. Any other failure, and any error outside a test, fails the step. So does a file
# that runs no test, an entry for a file that is gone, and an entry for a test its file no longer has: the list
# cannot go stale and a file cannot pass by running nothing. Each file has its own library, data and temp folders and
# at most E2E_FILE_MINUTES.
E2E_FILE_MINUTES=15
listed() { F="$1" T="$2" awk -F'\t' '$1 == ENVIRON["F"] && $2 == ENVIRON["T"] {print $3 ": " $4; exit}' "$3"; }
database_cases() {
  [ -n "${FORK_GATE_DB_URL:-}" ] || { echo "error: no database. Set FORK_GATE_DB_URL to a throwaway Postgres (pgvector pg18) whose database name ends in _e2e"; return 1; }
  local list="${FORK_GATE_DB_LIST:-scripts/fork/known-database-failures.txt}" dir="$OUT/database-cases" f name entry ok=1 files=0 total=0 failures=0
  rm -rf -- "${dir:?}"
  mkdir -p "$dir" "$dir/data"
  command -v pnpm > /dev/null || { mkdir -p /tmp/gate-bin && corepack enable --install-directory /tmp/gate-bin && export PATH="/tmp/gate-bin:$PATH"; }
  export E2E_DATABASE_URL="$FORK_GATE_DB_URL" NODE_ENV=test CI=true JWT_SECRET=gate-e2e-secret-1234 JWT_EXPIRES_IN=15m \
    JWT_REFRESH_EXPIRES_IN=7d APP_URL=http://localhost:6263
  for f in $(awk -F'\t' '!/^#/ && NF {print $1}' "$list" | sort -u); do
    [ -f "server/$f" ] || { echo "[FAIL] $f is listed in $(basename "$list") but no longer exists: remove its entries"; ok=0; }
  done
  { pnpm run e2e:db:prepare && database_copy save; } > "$dir/prepare.log" 2>&1 \
    || { echo "[FAIL] the database could not be reset, migrated and saved as the template"; tail -5 "$dir/prepare.log"; return 1; }
  for f in $(cd server && find test -name '*.e2e-spec.ts' | sort); do
    name=$(echo "${f#test/}" | sed 's/\.e2e-spec\.ts$//; s#/#_#g')
    entry=$(listed "$f" "*" "$list")
    if [ -n "$entry" ]; then echo "[NOT RUN] $f ($entry)"; continue; fi
    files=$((files + 1))
    database_copy restore > "$dir/$name.prepare.log" 2>&1 || { echo "[FAIL] $f: the database could not be restored from the template"; tail -5 "$dir/$name.prepare.log"; ok=0; continue; }
    mkdir -p "$dir/$name/books" "$dir/$name/data" "$dir/$name/tmp"
    (cd server && BOOKS_PATH="$dir/$name/books" APP_DATA_PATH="$dir/$name/data" TMPDIR="$dir/$name/tmp" \
      timeout -k 30 "${E2E_FILE_MINUTES}m" npx vitest run --config vitest.config.e2e.ts "$f" \
      --reporter=default --reporter=json --outputFile.json="$dir/$name.json") > "$dir/$name.log" 2>&1
    code=$?
    if [ "$code" = 124 ] || [ "$code" = 137 ]; then echo "[FAIL] $f: stopped after ${E2E_FILE_MINUTES} minutes"; ok=0; continue; fi
    # Vitest prints these banners for a hook or suite error and for an error outside the run: no entry waives them.
    if sed 's/\x1b\[[0-9;]*m//g' "$dir/$name.log" | grep -qE 'Failed Suites [0-9]|Unhandled Errors'; then
      echo "[FAIL] $f: an error outside any test (a hook, a suite or the runner): see $dir/$name.log"; ok=0
    fi
    # One line per failed test ("describe > test"), or "FILE <message>" for an error outside any test.
    node -e '
      const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      for (const t of r.testResults) {
        const failed = t.assertionResults.filter((a) => a.status === "failed");
        for (const a of failed) console.log([...a.ancestorTitles, a.title].join(" > "));
        if (t.message || (t.status === "failed" && failed.length === 0)) console.log("FILE " + (t.message || "failed").split("\n")[0]);
        for (const a of t.assertionResults) require("fs").appendFileSync(process.argv[2], [...a.ancestorTitles, a.title].join(" > ") + "\n");
      }
      console.error(`counted ${r.numTotalTests} ran ${r.numPassedTests + r.numFailedTests}`);
    ' "$dir/$name.json" "$dir/$name.titles" > "$dir/$name.failed" 2> "$dir/$name.count" || { echo "[FAIL] $f: no test report (see $dir/$name.log)"; tail -5 "$dir/$name.log"; ok=0; continue; }
    [ "$code" = 0 ] || [ -s "$dir/$name.failed" ] || { echo "[FAIL] $f: vitest exited $code with no failed test (see $dir/$name.log)"; ok=0; }
    total=$((total + $(sed -n 's/^counted \([0-9]*\) .*/\1/p' "$dir/$name.count")))
    [ "$(sed -n 's/.* ran //p' "$dir/$name.count")" -gt 0 ] || { echo "[FAIL] $f ran no test"; ok=0; }
    while IFS= read -r t; do
      failures=$((failures + 1))
      entry=$(listed "$f" "$t" "$list")
      if [ -n "$entry" ]; then echo "[LISTED] $f > $t ($entry)"; else echo "[FAIL] $f > $t"; ok=0; fi
    done < "$dir/$name.failed"
    F="$f" awk -F'\t' '$1 == ENVIRON["F"] && $2 != "*" {print $2 "\t" $3 ": " $4}' "$list" | while IFS=$'\t' read -r t why; do
      if ! grep -qxF -e "$t" "$dir/$name.titles"; then
        echo "[FAIL] $f > $t is listed ($why) but the file has no such test any more: update the entry"
        echo stale >> "$dir/stale"
      elif ! grep -qxF -e "$t" "$dir/$name.failed"; then
        echo "[NOTE] $f > $t is listed and passed this run ($why): remove the entry once it passes every run"
      fi
    done
  done
  echo "Database Test Files $files run, Tests $total, failed $failures (listed failures excepted: see above)"
  [ "$ok" = 1 ] && [ ! -e "$dir/stale" ]
}
step "database cases"          . database_cases
grep -E '^\[(NOT RUN|LISTED|NOTE|FAIL)\]|^Database Test Files' "$log"
fi
echo "step logs: $OUT"
if [ "$failed" = 0 ]; then echo "GATE PASS"; else echo "GATE FAIL"; fi
exit "$failed"
