#!/usr/bin/env bash
# Checks the server budget (Mira, 2026-12-24: "please do not overload my audibox server") without Docker:
# heavy.sh lets at most two heavy jobs run at once, runs them under nice and hands them the container caps, and every
# host command that starts heavy containers goes through it and passes those caps.
# Usage: bash scripts/fork/test-heavy-slots.sh
set -uo pipefail
HOST="$(cd "$(dirname "$0")" && pwd)/host"
SCRATCH=$(cd "$(mktemp -d)" && pwd -P)
cp "$HOST/heavy.sh" "$SCRATCH/heavy.sh"
HEAVY="$SCRATCH/heavy.sh"
export HEAVY_MIN_FREE_GB=0 HEAVY_POLL_SECONDS=1
failures=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$3], got [$2]"; failures=$((failures + 1)); fi
}

# A stand-in docker: it answers which copies run (label filter only), records the copies started, and does nothing else.
mkdir -p "$SCRATCH/bin"
cat > "$SCRATCH/bin/docker" << 'SHIM'
#!/usr/bin/env bash
case "$*" in
  "ps --filter label=fork.copy.owner --format {{.Label \"fork.copy.owner\"}}") cat "$COPIES_RUNNING" 2> /dev/null ;;
  "run -d --name "*"--label fork.copy.owner="*) owner=${*#*--label fork.copy.owner=}; echo "${owner%% *}" >> "$COPIES_RUNNING" ;;
  "inspect smoke312b-db") exit 0 ;;
  "inspect "*-db* | "inspect "*-app*) exit 1 ;;
  "network inspect"*) echo true ;;
esac
exit 0
SHIM
chmod +x "$SCRATCH/bin/docker"
printf '#!/usr/bin/env bash\nprintf "Avail\\n100G\\n"\n' > "$SCRATCH/bin/df"
chmod +x "$SCRATCH/bin/df"
export PATH="$SCRATCH/bin:$PATH" COPIES_RUNNING="$SCRATCH/copies"

caps=$("$HEAVY" bash -c 'echo "$FORK_DOCKER_CAPS"')
check "the job is handed CPU and memory caps for its containers" "$(echo "$caps" | grep -cE -- '--cpus=[0-9.]+ --memory=[0-9]+g --memory-swap=[0-9]+g')" 1
check "no swap beyond the memory cap" "$(echo "$caps" | grep -oE -- '--memory(-swap)?=[0-9]+g' | cut -d= -f2 | sort -u | wc -l | tr -d ' ')" 1
check "the containers carry the slot's label" "$(echo "$caps" | grep -cE -- "--label fork.heavy.slot=$SCRATCH/heavy2?\.lock")" 1
check "the caps can be set by the caller" "$(FORK_CPUS=3 FORK_MEMORY=5g "$HEAVY" bash -c 'echo "$FORK_DOCKER_CAPS"' | grep -cE -- '--cpus=3 --memory=5g')" 1
check "a memory cap that is not whole gigabytes is refused" "$(FORK_MEMORY=512m "$HEAVY" true 2> /dev/null; echo $?)" 2
here=$(ps -o nice= -p $$ | tr -d ' ')
check "the job runs under nice 10" "$("$HEAVY" bash -c 'ps -o nice= -p $$ | tr -d " "')" "$((here + 10 > 19 ? 19 : here + 10))"
check "the job knows its slot" "$("$HEAVY" bash -c 'echo "${FORK_HEAVY_SLOT:-none}"' | grep -cE '^heavy2?\.lock$')" 1
check "the job's exit code comes back" "$("$HEAVY" bash -c 'exit 7'; echo $?)" 7

# Two jobs hold both slots; a third waits, says so once, and starts only when one of them ends.
"$HEAVY" bash -c 'sleep 4' &
first=$!
"$HEAVY" bash -c 'sleep 4' &
second=$!
sleep 1
start=$(date +%s)
waited=$("$HEAVY" bash -c "echo started > '$SCRATCH/third'" 2>&1 >/dev/null)
took=$(($(date +%s) - start))
check "a third job waits while two run" "$([ "$took" -ge 2 ] && echo waited)" waited
check "the third job ran once a slot was free" "$(cat "$SCRATCH/third" 2>/dev/null)" started
check "the wait is said once" "$(echo "$waited" | grep -c 'heavy slots are busy')" 1
check "the wait can be told to another file" "$("$HEAVY" bash -c 'sleep 3' & "$HEAVY" bash -c 'sleep 3' & sleep 1; HEAVY_NOTICE_FD=3 "$HEAVY" true 3>&1 2>/dev/null | grep -c 'heavy slots are busy'; wait)" 1
wait "$first" "$second"

# The wrappers go through a heavy slot with every argument, take the e2e worktree before the slot, and a slot named in
# the environment alone, without its lock, does not let them skip it. A stand-in heavy.sh records how it was called.
FH="$SCRATCH/fh"
mkdir -p "$FH"
printf '#!/usr/bin/env bash\nprintf "%%s|" "$@" > "%s/called"\n' "$FH" > "$FH/heavy.sh"
chmod +x "$FH/heavy.sh"
BOOKORBIT_FORK_HOME="$FH" bash "$HOST/bookorbit-typecheck" abc client
check "typecheck runs in a heavy slot with its arguments" "$(cat "$FH/called")" "$(cd "$HOST" && pwd -P)/bookorbit-typecheck|abc|client|"
BOOKORBIT_FORK_HOME="$FH" bash "$HOST/bookorbit-e2e" abc "test/a b.e2e-spec.ts" test/c.e2e-spec.ts 2> /dev/null
check "e2e runs in a heavy slot with every spec intact" "$(cat "$FH/called")" "$(cd "$HOST" && pwd -P)/bookorbit-e2e|abc|test/a b.e2e-spec.ts|test/c.e2e-spec.ts|"
flock "$FH/wt-pr29.lock" sleep 3 &
holder=$!
sleep 0.5
: > "$FH/called"
t0=$(date +%s)
BOOKORBIT_FORK_HOME="$FH" bash "$HOST/bookorbit-e2e" abc t.e2e-spec.ts 2> /dev/null
check "e2e takes the worktree before a heavy slot" "$([ $(($(date +%s) - t0)) -ge 2 ] && [ -s "$FH/called" ] && echo yes)" yes
wait "$holder"
flock "$FH/wt-pr29.lock" sleep 3 &
holder=$!
sleep 0.5
: > "$FH/called"
t0=$(date +%s)
BOOKORBIT_E2E_LOCKED=1 BOOKORBIT_FORK_HOME="$FH" bash "$HOST/bookorbit-e2e" abc t.e2e-spec.ts 2> /dev/null
check "a caller's word alone that it holds the e2e worktree does not skip the lock" "$([ $(($(date +%s) - t0)) -ge 2 ] && [ -s "$FH/called" ] && echo yes)" yes
wait "$holder"
: > "$FH/called"
FORK_HEAVY_SLOT=heavy.lock FORK_DOCKER_CAPS= BOOKORBIT_FORK_HOME="$FH" bash "$HOST/bookorbit-typecheck" abc client
check "a slot named without its lock does not skip heavy.sh" "$([ -s "$FH/called" ] && echo yes)" yes
for cmd in bookorbit-gate bookorbit-build; do
  check "$cmd runs its heavy work in a heavy slot" "$(grep -cE '^[^#]*"\$FORK_HOME/heavy\.sh"' "$HOST/$cmd")" 1
done
for cmd in bookorbit-gate bookorbit-e2e bookorbit-typecheck; do
  uncapped=$(grep -nE '^[^#]*docker (run|create) ' "$HOST/$cmd" | grep -v 'FORK_DOCKER_CAPS' | grep -vE -- '--cpus=[0-9]+ --memory=([0-9]+)g --memory-swap=\1g' || true)
  check "$cmd caps every container it runs, swap included" "${uncapped:-none}" none
done

# Copies of live: at most two on the server, one per helper, each capped, and two starts at once cannot both pass.
allowed() {
  printf '%s' "$1" > "$COPIES_RUNNING"
  (BOOKORBIT_COPY_FUNCTIONS_ONLY=1 && . "$HOST/bookorbit-copy" && copy_allowed "$2" > /dev/null && echo allowed || echo refused)
}
check "a first copy is allowed" "$(allowed '' alice)" allowed
check "a helper's second copy is refused" "$(allowed $'alice\n' alice)" refused
check "a second helper's copy is allowed" "$(allowed $'alice\n' bob)" allowed
check "a third copy on the server is refused" "$(allowed $'alice\nbob\n' carol)" refused
printf 'alice\n' > "$COPIES_RUNNING"
mkdir -p "$SCRATCH/app/backups"
for who in carol dave; do
  (BOOKORBIT_FORK_HOME="$SCRATCH" BOOKORBIT_APP_HOME="$SCRATCH/app" BOOKORBIT_COPY_FUNCTIONS_ONLY=1 && . "$HOST/bookorbit-copy" && copy_start "$who" image src > "$SCRATCH/start-$who" 2>&1) &
done
wait
check "of two starts at once beside one copy, exactly one is refused" "$(cat "$SCRATCH"/start-carol "$SCRATCH"/start-dave | grep -c 'REFUSED')" 1
check "copies are capped at 2 CPUs and 3 GB, swap included" "$(grep -c -- '--cpus=2 --memory=3g --memory-swap=3g' "$HOST/bookorbit-copy")" 1
check "copy databases are capped, swap included" "$(grep -c -- '--cpus=1 --memory=2g --memory-swap=2g' "$HOST/bookorbit-copy")" 1
check "a copy never gets live's token secret" "$(grep -c 'JWT_SECRET|JWT_SECRET_FILE)=' "$HOST/bookorbit-copy")" 1

# Build and deploy take a green GitHub Fork gate run on the exact commit instead of a second gate on the server, but only
# a run started on the branch itself (it checks out exactly that commit) and only while the commit's gate files are the
# live branch's own (gate-passed.sh). A stand-in curl answers what GitHub would.
REPO="$SCRATCH/repo"
LOGS="$SCRATCH/gate-logs"
mkdir -p "$LOGS"
commit() { git -C "$REPO" add -A && git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -m "$1" && git -C "$REPO" rev-parse HEAD; }
git init -q -b audibox/3.12.0 "$REPO"
mkdir -p "$REPO/scripts/fork" "$REPO/.github/workflows"
echo gate > "$REPO/scripts/fork/gate.sh"
echo listed > "$REPO/scripts/fork/known-upstream-failures.txt"
echo workflow > "$REPO/.github/workflows/fork-gate.yml"
commit live > /dev/null
git -C "$REPO" update-ref refs/remotes/origin/audibox/3.12.0 HEAD
echo change > "$REPO/file"
GOOD=$(commit change)
echo 'weaker gate' > "$REPO/scripts/fork/gate.sh"
WEAKER=$(commit weaker)
git -C "$REPO" checkout -q "$GOOD" -- scripts/fork/gate.sh
echo 'one more waived' >> "$REPO/scripts/fork/known-upstream-failures.txt"
WAIVED=$(commit waived)
git -C "$REPO" checkout -q "$GOOD" -- scripts/fork/known-upstream-failures.txt
echo 'one database case waived' > "$REPO/scripts/fork/known-database-failures.txt"
DB_WAIVED=$(commit db-waived)
cat > "$SCRATCH/bin/curl" << 'SHIM'
#!/usr/bin/env bash
case "$*" in *"head_sha=$GREEN_SHA&event=workflow_dispatch&status=success"*) printf '{"total_count":1,"workflow_runs":[{"head_sha":"%s","conclusion":"success","event":"workflow_dispatch"}]}' "$GREEN_SHA" ;; *) echo '{"total_count":0,"workflow_runs":[]}' ;; esac
SHIM
chmod +x "$SCRATCH/bin/curl"
passed() {
  (export GREEN_SHA="$2" BOOKORBIT_GATE_NO_FETCH=1 REPO LOGS LIVE_BRANCH=audibox/3.12.0 && . "$HOST/gate-passed.sh" && gate_passed "$1" > /dev/null 2>&1 && echo counts || echo "does not count")
}
check "a green dispatched run on GitHub on this commit counts" "$(passed "$GOOD" "$GOOD")" counts
check "a short commit id never counts" "$(passed "${GOOD:0:9}" "${GOOD:0:9}")" "does not count"
check "no green run on this commit: no pass" "$(passed "$GOOD" other)" "does not count"
check "a commit that changed gate.sh: its own run does not count" "$(passed "$WEAKER" "$WEAKER")" "does not count"
check "a commit that changed the listed upstream failures: its own run does not count" "$(passed "$WAIVED" "$WAIVED")" "does not count"
check "a commit that changed the listed database failures: its own run does not count" "$(passed "$DB_WAIVED" "$DB_WAIVED")" "does not count"
echo "GATE PASS $WEAKER" > "$LOGS/$WEAKER.log"
check "a pass of bookorbit-gate on this server still counts" "$(passed "$WEAKER" other)" counts
for cmd in bookorbit-build bookorbit-deploy; do
  check "$cmd asks gate-passed.sh" "$(grep -cE '^[^#]*gate_passed "\$SHA"' "$HOST/$cmd")" 1
done

: > "$FH/called"
BASE_SPECS_FROM=abc BOOKORBIT_FORK_HOME="$FH" bash "$HOST/bookorbit-e2e" abc t.e2e-spec.ts > "$SCRATCH/nobase" 2>&1
check "a red run without BASE_FILES is refused before it waits for anything" "$(grep -c 'needs BASE_FILES' "$SCRATCH/nobase")$([ -s "$FH/called" ] && echo ' and took a slot')" 1

# Linux only (the server): a command already in a slot, which holds its lock, runs in place and takes no second slot;
# and bookorbit-e2e, run for real against a scratch repository and a stand-in docker, never tests stale files.
if [ -d /proc/self/fd ]; then
  E2E="$SCRATCH/e2e"
  mkdir -p "$E2E/gate-logs"
  cp "$HOST/heavy.sh" "$E2E/"
  git init -q "$E2E/bookorbit"
  echo base > "$E2E/bookorbit/src"
  echo lock > "$E2E/bookorbit/pnpm-lock.yaml"
  E_BASE=$(git -C "$E2E/bookorbit" add -A && git -C "$E2E/bookorbit" -c user.name=t -c user.email=t@t commit -q -m base && git -C "$E2E/bookorbit" rev-parse HEAD)
  echo change > "$E2E/bookorbit/src"
  echo new > "$E2E/bookorbit/added"
  E_HEAD=$(git -C "$E2E/bookorbit" add -A && git -C "$E2E/bookorbit" -c user.name=t -c user.email=t@t commit -q -m head && git -C "$E2E/bookorbit" rev-parse HEAD)
  git -C "$E2E/bookorbit" worktree add -q --detach "$E2E/wt-pr29" "$E_HEAD"
  mkdir -p "$E2E/wt-pr29/node_modules"
  sha256sum "$E2E/bookorbit/pnpm-lock.yaml" | cut -d' ' -f1 > "$E2E/wt-pr29/node_modules/.lockfile-hash"
  # The test container's view of the worktree: what src holds and whether the file the base lacks is there.
  cat > "$SCRATCH/bin/docker" << SHIM
#!/usr/bin/env bash
case "\$*" in
  *"--name scratch-"*"-e2e "*) { cat "$E2E/wt-pr29/src"; [ -e "$E2E/wt-pr29/added" ] && echo added; } > "$E2E/seen"; exit "\${E2E_TEST_EXIT:-0}" ;;
esac
exit 0
SHIM
  echo base > "$E2E/wt-pr29/src"
  git -C "$E2E/wt-pr29" add src
  HEAVY_MIN_FREE_GB=0 BOOKORBIT_FORK_HOME="$E2E" bash "$HOST/bookorbit-e2e" "$E_HEAD" t.e2e-spec.ts > /dev/null 2>&1
  check "e2e tests the commit, not base copies left staged by a run cut short" "$(cat "$E2E/seen")" $'change\nadded'
  HEAVY_MIN_FREE_GB=0 BASE_SPECS_FROM="$E_BASE" BASE_FILES="src added" BOOKORBIT_FORK_HOME="$E2E" bash "$HOST/bookorbit-e2e" "$E_HEAD" t.e2e-spec.ts > /dev/null 2>&1
  check "a red run takes the base copies and takes away a file the base lacks" "$(cat "$E2E/seen")" base
  check "after a red run the worktree is the commit again" "$(git -C "$E2E/wt-pr29" status --porcelain --untracked-files=no | wc -l | tr -d ' ')$(cat "$E2E/wt-pr29/src")" 0change
  HEAVY_MIN_FREE_GB=0 E2E_TEST_EXIT=1 BASE_SPECS_FROM="$E_BASE" BASE_FILES=src BOOKORBIT_FORK_HOME="$E2E" bash "$HOST/bookorbit-e2e" "$E_HEAD" t.e2e-spec.ts > /dev/null 2>&1
  check "a red run that fails still gives the worktree back" "$(git -C "$E2E/wt-pr29" status --porcelain --untracked-files=no | wc -l | tr -d ' ')" 0

  "$HEAVY" bash -c 'sleep 3' &
  busy=$!
  sleep 0.5
  t0=$(date +%s)
  HEAVY_POLL_SECONDS=1 timeout 10 "$HEAVY" "$HEAVY" bash -c 'echo "$FORK_HEAVY_SLOT"' > "$SCRATCH/nested" 2>&1
  check "a nested heavy.sh runs in its own slot at once" "$([ $(($(date +%s) - t0)) -le 1 ] && grep -cE '^heavy2?\.lock$' "$SCRATCH/nested")" 1
  wait "$busy"
else
  echo "skip a nested heavy.sh runs in its own slot at once: needs /proc (Linux)"
fi

echo
if [ "$failures" = 0 ]; then echo "PASS heavy slots"; else echo "FAIL heavy slots: $failures"; fi
[ "$failures" = 0 ]
