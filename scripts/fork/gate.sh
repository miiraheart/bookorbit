#!/usr/bin/env bash
# The fork's gate: every check, on the tree as it stands. Nothing goes live unless this passed on that commit.
# Run inside a Node 24 environment with dependencies installed, as an ordinary user, with name resolution:
# some tests check file permissions and resolve host names. FORK_GATE_OUT names the folder for the step logs.
# FORK_GATE_SKIP and FORK_GATE_WAIVABLE are set by the server runner only (bookorbit-gate); see the server tests step.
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
# The commits this change adds, listed by the runner (no merges, no upstream commits): the fork's message rules.
# The checkers come from the live branch when the runner provides them (FORK_GATE_TRUSTED_CHECKERS), so a change
# cannot loosen the check that judges it; a checker the live branch does not have yet runs from the change.
checker() { if [ -f "${FORK_GATE_TRUSTED_CHECKERS:-/nonexistent}/$1" ]; then echo "$FORK_GATE_TRUSTED_CHECKERS/$1"; else echo "scripts/fork/$1"; fi; }
if [ -n "${FORK_GATE_COMMITS:-}" ]; then
  step "commit messages"       . node "$(checker check-commits.mjs)" "$FORK_GATE_COMMITS"
else
  echo "[SKIPPED] commit messages: the runner gave no commit list (FORK_GATE_COMMITS)"
fi
# A change to the gate, its lists or its baselines comes on its own, with a "Guard:" reason (check-guard-changes.mjs).
if [ -n "${FORK_GATE_COMMITS:-}" ] && [ -n "${FORK_GATE_DIFF:-}" ]; then
  step "guard changes"         . node "$(checker check-guard-changes.mjs)" "$FORK_GATE_DIFF" "$FORK_GATE_COMMITS"
else
  echo "[SKIPPED] guard changes: the runner gave no diff and commit list (FORK_GATE_DIFF, FORK_GATE_COMMITS)"
fi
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
echo "step logs: $OUT"
if [ "$failed" = 0 ]; then echo "GATE PASS"; else echo "GATE FAIL"; fi
exit "$failed"
