#!/usr/bin/env bash
# The fork's gate: every check, on the tree as it stands. Nothing goes live unless this passed on that commit.
# Run inside a Node 24 environment with dependencies installed, as an ordinary user, with name resolution:
# some tests check file permissions and resolve host names. FORK_GATE_OUT names the folder for the step logs.
# FORK_GATE_WAIVABLE is set by the server runner only (bookorbit-gate); see the server tests step.
# Usage: scripts/fork/gate.sh [max test workers, default 4]
set -u
cd "$(dirname "$0")/../.."
WORKERS="${1:-4}"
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
step "server lint"             server node ./node_modules/eslint/bin/eslint.js "{src,apps,libs,test}/**/*.ts"
step "server types"            server npx tsc --noEmit -p tsconfig.build.json
step "background work is a job" server npx vitest run --maxWorkers="$WORKERS" src/modules/architecture
step "server tests"            server npx vitest run --maxWorkers="$WORKERS" --exclude test/scanner-scenarios.e2e-spec.ts --exclude test/scanner-file-operations.e2e-spec.ts
if [ "$verdict" = FAIL ] && [ -n "${FORK_GATE_WAIVABLE:-}" ]; then
  # Only the server runner sets FORK_GATE_WAIVABLE: the files of known-upstream-failures.txt that its host checked
  # are byte for byte the upstream file in the judged commit. They fail now and then on that runner's coarse clock;
  # a change that breaks the code they test makes them fail every time. So a failure only in those files is waived
  # when the files pass on one of three reruns, and it is printed, every time. Everywhere else, the pull request
  # runner included, nothing is waived.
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
# each entry is printed every run. Any other failure, and any error outside a test, fails the step.
database_cases() {
  [ -n "${FORK_GATE_DB_URL:-}" ] || { echo "error: no database. Set FORK_GATE_DB_URL to a throwaway Postgres (pgvector pg18) whose database name ends in _e2e"; return 1; }
  local list="${FORK_GATE_DB_LIST:-scripts/fork/known-database-failures.txt}" dir="$OUT/database-cases" f name entry ok=1 files=0 total=0 failures=0
  mkdir -p "$dir" "$dir/data"
  command -v pnpm > /dev/null || { mkdir -p /tmp/gate-bin && corepack enable --install-directory /tmp/gate-bin && export PATH="/tmp/gate-bin:$PATH"; }
  export E2E_DATABASE_URL="$FORK_GATE_DB_URL" NODE_ENV=test CI=true JWT_SECRET=gate-e2e-secret-1234 JWT_EXPIRES_IN=15m \
    JWT_REFRESH_EXPIRES_IN=7d BOOKS_PATH=../local/data APP_URL=http://localhost:6263 APP_DATA_PATH="$dir/data"
  { pnpm run e2e:db:prepare && database_copy save; } > "$dir/prepare.log" 2>&1 \
    || { echo "[FAIL] the database could not be reset, migrated and saved as the template"; tail -5 "$dir/prepare.log"; return 1; }
  for f in server/test/*.e2e-spec.ts; do
    f=${f#server/}; name=$(basename "$f" .e2e-spec.ts)
    entry=$(awk -F'\t' -v f="$f" '$1 == f && $2 == "*" {print $3 ": " $4}' "$list")
    if [ -n "$entry" ]; then echo "[NOT RUN] $f ($entry)"; continue; fi
    files=$((files + 1))
    database_copy restore > "$dir/$name.prepare.log" 2>&1 || { echo "[FAIL] $f: the database could not be restored from the template"; tail -5 "$dir/$name.prepare.log"; ok=0; continue; }
    (cd server && npx vitest run --config vitest.config.e2e.ts "$f" --reporter=default --reporter=json --outputFile.json="$dir/$name.json") > "$dir/$name.log" 2>&1
    # One line per failed test ("describe > test"), or "FILE <message>" for an error outside any test.
    node -e '
      const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      for (const t of r.testResults) {
        const failed = t.assertionResults.filter((a) => a.status === "failed");
        for (const a of failed) console.log([...a.ancestorTitles, a.title].join(" > "));
        if (t.status === "failed" && failed.length === 0) console.log("FILE " + (t.message || "failed").split("\n")[0]);
      }
      console.error(`counted ${r.numTotalTests}`);
    ' "$dir/$name.json" > "$dir/$name.failed" 2> "$dir/$name.count" || { echo "[FAIL] $f: no test report (see $dir/$name.log)"; tail -5 "$dir/$name.log"; ok=0; continue; }
    total=$((total + $(sed -n 's/^counted //p' "$dir/$name.count")))
    while IFS= read -r t; do
      failures=$((failures + 1))
      entry=$(awk -F'\t' -v f="$f" -v t="$t" '$1 == f && $2 == t {print $3 ": " $4}' "$list")
      if [ -n "$entry" ]; then echo "[LISTED] $f > $t ($entry)"; else echo "[FAIL] $f > $t"; ok=0; fi
    done < "$dir/$name.failed"
    awk -F'\t' -v f="$f" '$1 == f && $2 != "*" {print $2 "\t" $3 ": " $4}' "$list" | while IFS=$'\t' read -r t why; do
      grep -qxF "$t" "$dir/$name.failed" || echo "[NOTE] $f > $t is listed and passed this run ($why): remove the entry once it passes every run"
    done
  done
  echo "Database Test Files $files run, Tests $total, failed $failures (listed failures excepted: see above)"
  [ "$ok" = 1 ]
}
step "database cases"          . database_cases
grep -E '^\[(NOT RUN|LISTED|NOTE)\]' "$log"
step "client wording"          client node ./scripts/validate-locales.mjs
step "client styles"           client node ./scripts/validate-styles.mjs
step "client lint"             client sh -c "npx oxlint src && npx eslint src --max-warnings 0"
step "client types"            client node ./node_modules/vue-tsc/bin/vue-tsc.js --build
step "ui registry"             client npx vitest run --maxWorkers="$WORKERS" src/__tests__/ui-registry.spec.ts
step "client tests"            client npx vitest run --maxWorkers="$WORKERS"
echo "step logs: $OUT"
if [ "$failed" = 0 ]; then echo "GATE PASS"; else echo "GATE FAIL"; fi
exit "$failed"
