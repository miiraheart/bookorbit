#!/usr/bin/env bash
# Throwaway measurement, never merged: runs one scanner spec many times, each on a fresh copy of the database.
# Usage: repeat-scanner.sh <before|after> <spec> <times> [title filter]
set -u
VARIANT=$1; SPEC=$2; TIMES=$3; FILTER=${4:-}
OUT=${OUT:?}; mkdir -p "$OUT"
export E2E_DATABASE_URL=postgres://bookorbit:bookorbit@localhost:5432/bookorbit_e2e NODE_ENV=test CI=true
export JWT_SECRET=gate-e2e-secret-1234 JWT_EXPIRES_IN=15m JWT_REFRESH_EXPIRES_IN=7d APP_URL=http://localhost:6263 E2E_SCANNER_LOG=1
export PGPASSWORD=bookorbit
(cd packages/types && npx tsc -p tsconfig.json) && (cd packages/plugin-api && npx tsc -p tsconfig.json) || exit 1
pnpm run e2e:db:prepare > "$OUT/prepare.log" 2>&1 || { tail -20 "$OUT/prepare.log"; exit 1; }
sql() { psql -h localhost -U bookorbit -d postgres -v ON_ERROR_STOP=1 -qc "$1"; }
sql 'CREATE DATABASE tpl_scanner TEMPLATE bookorbit_e2e' || exit 1
if [ "$VARIANT" = before ]; then cp scripts/throwaway/scanner-scenarios.before.ts server/test/scanner-scenarios.e2e-spec.ts; fi
for i in $(seq 1 "$TIMES"); do
  sql 'DROP DATABASE IF EXISTS bookorbit_e2e WITH (FORCE)' && sql 'CREATE DATABASE bookorbit_e2e TEMPLATE tpl_scanner' || exit 1
  mkdir -p "$OUT/work-$i/books" "$OUT/work-$i/data" "$OUT/work-$i/tmp"
  (cd server && BOOKS_PATH="$OUT/work-$i/books" APP_DATA_PATH="$OUT/work-$i/data" TMPDIR="$OUT/work-$i/tmp" \
    timeout -k 30 15m npx vitest run --config vitest.config.e2e.ts "$SPEC" ${FILTER:+-t "$FILTER"} \
    --reporter=default --reporter=json --outputFile.json="$OUT/$i.json") > "$OUT/$i.log" 2>&1
  echo "run $i: exit $?"
done
node -e '
  const fs = require("fs"); const [dir, times] = process.argv.slice(1); const seen = new Map(); let runs = 0;
  for (let i = 1; i <= Number(times); i++) {
    let r; try { r = JSON.parse(fs.readFileSync(`${dir}/${i}.json`, "utf8")); } catch { console.log("no report for run", i); continue; }
    runs++;
    for (const t of r.testResults) { if (t.message) console.log("run", i, "file error:", t.message.split("\n")[0]);
      for (const a of t.assertionResults) { if (a.status !== "passed" && a.status !== "failed") continue;
        const name = [...a.ancestorTitles.slice(1), a.title].join(" > "); const s = seen.get(name) ?? { failed: 0, ran: 0, why: "" };
        s.ran++; if (a.status === "failed") { s.failed++; s.why ||= (a.failureMessages[0] ?? "").split("\n")[0].slice(0, 160); } seen.set(name, s); } }
  }
  console.log("TABLE runs", runs);
  for (const [name, s] of seen) console.log(`ROW\t${s.failed}/${s.ran}\t${name}\t${s.why}`);
' "$OUT" "$TIMES"
