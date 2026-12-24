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

caps=$("$HEAVY" bash -c 'echo "$FORK_DOCKER_CAPS"')
check "the job is handed CPU and memory caps for its containers" "$(echo "$caps" | grep -cE -- '--cpus=[0-9.]+ .*--memory=[0-9]+[gm]')" 1
check "the caps can be set by the caller" "$(FORK_CPUS=3 FORK_MEMORY=5g "$HEAVY" bash -c 'echo "$FORK_DOCKER_CAPS"' | grep -cE -- '--cpus=3 .*--memory=5g')" 1
check "the job runs under nice 10" "$("$HEAVY" bash -c 'ps -o nice= -p $$ | tr -d " "')" "$(($(ps -o nice= -p $$ | tr -d ' ') + 10))"
check "the job knows its slot" "$("$HEAVY" bash -c 'echo "${FORK_HEAVY_SLOT:-none}"' | grep -cE 'heavy2?\.lock')" 1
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
wait "$first" "$second"

# Every host command that starts heavy containers takes a slot and caps them.
for cmd in bookorbit-gate bookorbit-e2e bookorbit-typecheck bookorbit-build; do
  check "$cmd runs its heavy work in a heavy slot" "$(grep -c 'heavy.sh' "$HOST/$cmd" | awk '{print ($1 > 0) ? "yes" : "no"}')" yes
done
for cmd in bookorbit-gate bookorbit-e2e bookorbit-typecheck; do
  uncapped=$(grep -n 'docker run ' "$HOST/$cmd" | grep -v 'FORK_DOCKER_CAPS' | grep -v -- '--cpus=' || true)
  check "$cmd caps every container it runs" "${uncapped:-none}" none
done

# Copies of live: at most two on the server, one per helper, each capped. A stand-in docker answers which copies run.
mkdir -p "$SCRATCH/bin"
cat > "$SCRATCH/bin/docker" << 'SHIM'
#!/usr/bin/env bash
[ "$1" = ps ] && cat "$COPIES_RUNNING" 2> /dev/null
exit 0
SHIM
chmod +x "$SCRATCH/bin/docker"
export COPIES_RUNNING="$SCRATCH/copies"
allowed() {
  printf '%s' "$1" > "$COPIES_RUNNING"
  (PATH="$SCRATCH/bin:$PATH" BOOKORBIT_COPY_FUNCTIONS_ONLY=1 && . "$HOST/bookorbit-copy" && copy_allowed "$2" > /dev/null && echo allowed || echo refused)
}
check "a first copy is allowed" "$(allowed '' alice)" allowed
check "a helper's second copy is refused" "$(allowed $'alice\n' alice)" refused
check "a second helper's copy is allowed" "$(allowed $'alice\n' bob)" allowed
check "a third copy on the server is refused" "$(allowed $'alice\nbob\n' carol)" refused
check "copies are capped at 2 CPUs and 3 GB" "$(grep -c -- '--cpus=2 --memory=3g' "$HOST/bookorbit-copy")" 1
check "copy databases are capped" "$(grep -c -- '--cpus=1 --memory=2g' "$HOST/bookorbit-copy")" 1

# bookorbit-build takes a green GitHub Fork gate run on the exact commit instead of a second gate on the server, but only
# a run started on the branch itself (it checks out exactly that commit) and only while the commit's gate.sh and
# workflow are the live branch's own. A stand-in curl answers what GitHub would.
REPO="$SCRATCH/repo"
git init -q -b audibox/3.12.0 "$REPO"
mkdir -p "$REPO/scripts/fork" "$REPO/.github/workflows"
echo 'gate' > "$REPO/scripts/fork/gate.sh"
echo 'workflow' > "$REPO/.github/workflows/fork-gate.yml"
git -C "$REPO" add -A
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -m live
git -C "$REPO" update-ref refs/remotes/origin/audibox/3.12.0 HEAD
echo change > "$REPO/file"
git -C "$REPO" add file
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -m change
GOOD=$(git -C "$REPO" rev-parse HEAD)
echo 'weaker gate' > "$REPO/scripts/fork/gate.sh"
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -am weaker
WEAKER=$(git -C "$REPO" rev-parse HEAD)
cat > "$SCRATCH/bin/curl" << 'SHIM'
#!/usr/bin/env bash
case "$*" in *"head_sha=$GREEN_SHA"*) printf '{"total_count":1,"workflow_runs":[{"head_sha":"%s","conclusion":"success","event":"workflow_dispatch"}]}' "$GREEN_SHA" ;; *) echo '{"total_count":0,"workflow_runs":[]}' ;; esac
SHIM
chmod +x "$SCRATCH/bin/curl"
github() {
  (export GREEN_SHA="$2" PATH="$SCRATCH/bin:$PATH" BOOKORBIT_BUILD_FUNCTIONS_ONLY=1 BOOKORBIT_BUILD_NO_FETCH=1 REPO SHA="$1" && . "$HOST/bookorbit-build" x tag && github_gate_passed 2> /dev/null && echo counts || echo "does not count")
}
check "a green run on GitHub on this commit counts for a build" "$(github "$GOOD" "$GOOD")" counts
check "no green run on this commit: no build" "$(github "$GOOD" other)" "does not count"
check "a commit that changed gate.sh: its own run does not count" "$(github "$WEAKER" "$WEAKER")" "does not count"

echo
if [ "$failures" = 0 ]; then echo "PASS heavy slots"; else echo "FAIL heavy slots: $failures"; fi
[ "$failures" = 0 ]
