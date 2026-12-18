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
  echo "[$verdict] $name ($(( $(date +%s) - start ))s): $(grep -vE '^[[:space:]]*$' "$log" | sed 's/\x1b\[[0-9;]*m//g' | grep -E 'Tests |Test Files |error|Error|problems|warnings and|✖' | tail -2 | tr '\n' ' ' | cut -c1-200)"
  if [ "$verdict" = FAIL ]; then grep -vE '^[[:space:]]*$' "$log" | sed 's/\x1b\[[0-9;]*m//g' | tail -40; fi
}
step "shared types build"      packages/types npx tsc -p tsconfig.json
step "plugin api build"        packages/plugin-api npx tsc -p tsconfig.json
if [ "$PART" != database ]; then
step "server lint"             server node ./node_modules/eslint/bin/eslint.js "{src,apps,libs,test}/**/*.ts"
step "server types"            server npx tsc --noEmit -p tsconfig.build.json
step "background work is a job" server npx vitest run --maxWorkers="$WORKERS" src/modules/architecture
# The migrations of the judged commit against the live branch's journal, which the runner passes as
# FORK_GATE_LIVE_JOURNAL (the server reads it from the live branch, the pull request runner from the base
# branch): every live entry stays as it is, new entries follow in order with later times, and every entry has
# its SQL and snapshot. Drizzle skips, without an error, a migration whose time is not later than the newest one
# a database has applied. The server runner also passes that newest applied time (FORK_GATE_LIVE_DB_MAX) of the
# live database.
migrations_follow_live() {
  local live="${FORK_GATE_LIVE_JOURNAL:-}"
  [ -n "$live" ] && [ -f "$live" ] || { echo "error: no live journal. Set FORK_GATE_LIVE_JOURNAL to the live branch's server/src/db/migrations/meta/_journal.json"; return 1; }
  node -e '
    const fs = require("fs");
    const [liveFile, dir, dbMaxText] = process.argv.slice(1);
    const live = JSON.parse(fs.readFileSync(liveFile, "utf8")).entries;
    const judged = JSON.parse(fs.readFileSync(`${dir}/meta/_journal.json`, "utf8")).entries;
    const errors = [];
    live.forEach((entry, i) => {
      const own = judged[i];
      if (!own || own.idx !== entry.idx || own.tag !== entry.tag || own.when !== entry.when)
        errors.push(`live migration ${entry.tag} (when ${entry.when}) is changed or gone: applied migrations are never renumbered or retimed`);
    });
    const liveMax = Math.max(0, ...live.map((e) => e.when));
    const dbMax = dbMaxText ? Number(dbMaxText) : null;
    const added = judged.slice(live.length);
    let previous = liveMax;
    for (const [k, entry] of added.entries()) {
      const position = live.length + k;
      if (entry.idx !== position || Number(entry.tag.slice(0, 4)) !== position)
        errors.push(`${entry.tag}: number ${entry.idx} where ${String(position).padStart(4, "0")} comes next: regenerate it with drizzle-kit on top of the live branch`);
      if (!(entry.when > previous))
        errors.push(`${entry.tag}: when ${entry.when} is not later than ${previous}: Drizzle would skip it; regenerate it on top of the live branch`);
      if (dbMax !== null && !(entry.when > dbMax))
        errors.push(`${entry.tag}: when ${entry.when} is not later than ${dbMax}, the newest migration the live database applied: it would be skipped there`);
      previous = Math.max(previous, entry.when);
    }
    const tags = new Set(judged.map((e) => e.tag));
    if (tags.size !== judged.length) errors.push("two journal entries share a tag");
    for (const entry of judged) {
      if (!fs.existsSync(`${dir}/${entry.tag}.sql`)) errors.push(`${entry.tag}: no SQL file`);
      if (!fs.existsSync(`${dir}/meta/${String(entry.idx).padStart(4, "0")}_snapshot.json`)) errors.push(`${entry.tag}: no snapshot`);
    }
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")))
      if (!tags.has(file.slice(0, -4))) errors.push(`${file}: in no journal entry`);
    for (const file of fs.readdirSync(`${dir}/meta`).filter((f) => f.endsWith("_snapshot.json")))
      if (Number(file.slice(0, 4)) >= judged.length) errors.push(`meta/${file}: in no journal entry`);
    for (const error of errors) console.log(`error: ${error}`);
    console.log(`Migrations ${live.length} on the live branch, ${added.length} new${added.length ? ": " + added.map((e) => e.tag).join(", ") : ""}; ${dbMax === null ? "live database not checked on this runner" : `checked against the live database (newest applied ${dbMax})`}`);
    process.exit(errors.length ? 1 : 0);
  ' "$live" server/src/db/migrations "${FORK_GATE_LIVE_DB_MAX:-}"
}
step "migrations follow the live branch" . migrations_follow_live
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
      await admin.query(`CREATE DATABASE "${to}" TEMPLATE "${from}"`);
      await admin.end();
    })().catch((e) => { console.error(e.message); process.exit(1); });
  ' "$1")
}

# Every server/test/*.e2e-spec.ts file against the throwaway Postgres named by FORK_GATE_DB_URL (pgvector pg18),
# each on a fresh copy of a database reset and migrated once by the commit's own e2e:db:prepare. Without one the
# step fails: no commit passes untested SQL.
# known-database-failures.txt names, with its bead and reason, a file that is not run (*) or a test that may fail;
# each entry is printed every run. Any other failure, and any error outside a test, fails the step. So does a file
# that runs no test, an entry for a file that is gone, and an entry for a test its file no longer has: the list
# cannot go stale and a file cannot pass by running nothing. Each file has its own library, data and temp folders and
# at most E2E_FILE_MINUTES.
E2E_FILE_MINUTES=15
database_cases() {
  [ -n "${FORK_GATE_DB_URL:-}" ] || { echo "error: no database. Set FORK_GATE_DB_URL to a throwaway Postgres (pgvector pg18) whose database name ends in _e2e"; return 1; }
  local list="${FORK_GATE_DB_LIST:-scripts/fork/known-database-failures.txt}" dir="$OUT/database-cases" f name entry ok=1 files=0 total=0 failures=0
  mkdir -p "$dir" "$dir/data"
  command -v pnpm > /dev/null || { mkdir -p /tmp/gate-bin && corepack enable --install-directory /tmp/gate-bin && export PATH="/tmp/gate-bin:$PATH"; }
  export E2E_DATABASE_URL="$FORK_GATE_DB_URL" NODE_ENV=test CI=true JWT_SECRET=gate-e2e-secret-1234 JWT_EXPIRES_IN=15m \
    JWT_REFRESH_EXPIRES_IN=7d APP_URL=http://localhost:6263
  for f in $(awk -F'\t' '!/^#/ && NF {print $1}' "$list" | sort -u); do
    [ -f "server/$f" ] || { echo "[FAIL] $f is listed in $(basename "$list") but no longer exists: remove its entries"; ok=0; }
  done
  { pnpm run e2e:db:prepare && database_copy save; } > "$dir/prepare.log" 2>&1 \
    || { echo "[FAIL] the database could not be reset, migrated and saved as the template"; tail -5 "$dir/prepare.log"; return 1; }
  for f in server/test/*.e2e-spec.ts; do
    f=${f#server/}; name=$(basename "$f" .e2e-spec.ts)
    entry=$(awk -F'\t' -v f="$f" '$1 == f && $2 == "*" {print $3 ": " $4}' "$list")
    if [ -n "$entry" ]; then echo "[NOT RUN] $f ($entry)"; continue; fi
    files=$((files + 1))
    database_copy restore > "$dir/$name.prepare.log" 2>&1 || { echo "[FAIL] $f: the database could not be restored from the template"; tail -5 "$dir/$name.prepare.log"; ok=0; continue; }
    mkdir -p "$dir/$name/books" "$dir/$name/data" "$dir/$name/tmp"
    (cd server && BOOKS_PATH="$dir/$name/books" APP_DATA_PATH="$dir/$name/data" TMPDIR="$dir/$name/tmp" \
      timeout -k 30 "${E2E_FILE_MINUTES}m" npx vitest run --config vitest.config.e2e.ts "$f" \
      --reporter=default --reporter=json --outputFile.json="$dir/$name.json") > "$dir/$name.log" 2>&1
    [ "$?" != 124 ] || echo "[FAIL] $f: stopped after ${E2E_FILE_MINUTES} minutes"
    # One line per failed test ("describe > test"), or "FILE <message>" for an error outside any test.
    node -e '
      const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      for (const t of r.testResults) {
        const failed = t.assertionResults.filter((a) => a.status === "failed");
        for (const a of failed) console.log([...a.ancestorTitles, a.title].join(" > "));
        if (t.status === "failed" && failed.length === 0) console.log("FILE " + (t.message || "failed").split("\n")[0]);
        for (const a of t.assertionResults) require("fs").appendFileSync(process.argv[2], [...a.ancestorTitles, a.title].join(" > ") + "\n");
      }
      console.error(`counted ${r.numTotalTests} ran ${r.numPassedTests + r.numFailedTests}`);
    ' "$dir/$name.json" "$dir/$name.titles" > "$dir/$name.failed" 2> "$dir/$name.count" || { echo "[FAIL] $f: no test report (see $dir/$name.log)"; tail -5 "$dir/$name.log"; ok=0; continue; }
    total=$((total + $(sed -n 's/^counted \([0-9]*\) .*/\1/p' "$dir/$name.count")))
    [ "$(sed -n 's/.* ran //p' "$dir/$name.count")" -gt 0 ] || { echo "[FAIL] $f ran no test"; ok=0; }
    while IFS= read -r t; do
      failures=$((failures + 1))
      entry=$(awk -F'\t' -v f="$f" -v t="$t" '$1 == f && $2 == t {print $3 ": " $4}' "$list")
      if [ -n "$entry" ]; then echo "[LISTED] $f > $t ($entry)"; else echo "[FAIL] $f > $t"; ok=0; fi
    done < "$dir/$name.failed"
    awk -F'\t' -v f="$f" '$1 == f && $2 != "*" {print $2 "\t" $3 ": " $4}' "$list" | while IFS=$'\t' read -r t why; do
      if ! grep -qxF "$t" "$dir/$name.titles"; then
        echo "[FAIL] $f > $t is listed ($why) but the file has no such test any more: update the entry"
        echo stale >> "$dir/stale"
      elif ! grep -qxF "$t" "$dir/$name.failed"; then
        echo "[NOTE] $f > $t is listed and passed this run ($why): remove the entry once it passes every run"
      fi
    done
  done
  echo "Database Test Files $files run, Tests $total, failed $failures (listed failures excepted: see above)"
  [ "$ok" = 1 ] && [ ! -e "$dir/stale" ]
}
step "database cases"          . database_cases
grep -E '^\[(NOT RUN|LISTED|NOTE)\]' "$log"
fi
echo "step logs: $OUT"
if [ "$failed" = 0 ]; then echo "GATE PASS"; else echo "GATE FAIL"; fi
exit "$failed"
