#!/usr/bin/env bash
# Checks where gate.sh reads the listed upstream failures: the repository's own list, or the one FORK_GATE_UPSTREAM_LIST
# names, which must be readable. Runs a copy of gate.sh in a scratch tree where every tool it calls passes at once.
# Usage: bash scripts/fork/test-gate-upstream-list.sh
set -u
unset "${!FORK_GATE_@}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRATCH=$(cd "$(mktemp -d)" && pwd -P)
trap 'chmod -R u+rwX "$SCRATCH"; find "$SCRATCH" -mindepth 1 -delete; rmdir "$SCRATCH"' EXIT
TREE="$SCRATCH/tree"
mkdir -p "$TREE/scripts/fork" "$TREE/server" "$TREE/client" "$TREE/packages/types" "$TREE/packages/plugin-api" "$SCRATCH/bin"
cp "$HERE/gate.sh" "$TREE/scripts/fork/"
# The steps that run a script of this folder find one that passes, this file's own step included.
for script in "$HERE"/test-*.sh; do echo 'exit 0' > "$TREE/scripts/fork/$(basename "$script")"; done
for tool in node npx; do printf '#!/bin/sh\nexit 0\n' > "$SCRATCH/bin/$tool"; done
chmod +x "$SCRATCH"/bin/*
echo 'src/own.test.ts  skip  reason of the repository' > "$TREE/scripts/fork/known-upstream-failures.txt"
echo 'src/given.test.ts  skip  reason of the given list' > "$SCRATCH/given.txt"
echo 'src/given.test.ts  skip  not readable' > "$SCRATCH/closed.txt"
chmod 000 "$SCRATCH/closed.txt"

failures=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$3], got [$2]"; failures=$((failures + 1)); fi
}
# gate <file to skip> [list]: the exit code, the skipped files with their reason, and how many steps ran.
gate() {
  local out code
  out=$(
    export PATH="$SCRATCH/bin:$PATH" FORK_GATE_PART=checks FORK_GATE_OUT="$SCRATCH/out" FORK_GATE_SKIP="$1"
    [ $# -lt 2 ] || export FORK_GATE_UPSTREAM_LIST="$2"
    bash "$TREE/scripts/fork/gate.sh" 1 2>&1
  )
  code=$?
  echo "$code|$(echo "$out" | sed -n 's/^\[SKIPPED\].*): //p')|$(echo "$out" | grep -c '^\[PASS\]' | sed 's/^[1-9].*/steps ran/')"
}
check "with no path given, the repository's list is read" "$(gate src/own.test.ts)" "0|reason of the repository|steps ran"
check "a given list is read" "$(gate src/given.test.ts "$SCRATCH/given.txt")" "0|reason of the given list|steps ran"
check "a given list replaces the repository's" "$(gate src/own.test.ts "$SCRATCH/given.txt")" "1||steps ran"
check "a given list that is missing fails the gate before any step" "$(gate "" "$SCRATCH/none.txt")" "2||0"
check "a given path that is empty fails the gate before any step" "$(gate "" "")" "2||0"
check "a given folder fails the gate before any step" "$(gate "" "$SCRATCH")" "2||0"
if [ "$(id -u)" != 0 ]; then
  check "a given list that cannot be read fails the gate before any step" "$(gate "" "$SCRATCH/closed.txt")" "2||0"
fi
echo "result failures=$failures"
[ "$failures" = 0 ]
