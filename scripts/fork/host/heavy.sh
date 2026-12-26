#!/usr/bin/env bash
# usage: heavy.sh <command...>
# Runs the command in one of two heavy-job slots shared by every BookOrbit check on this server (gate, type check,
# database cases, image build): Mira's server budget, 2026-12-24, "please do not overload my audibox server". A job
# starts once a slot is free and at least its memory cap is available, and runs under nice. Its containers take
# FORK_DOCKER_CAPS: CPU and memory caps (FORK_CPUS, FORK_MEMORY in whole gigabytes, no swap beyond it) and the slot's
# label, since nice reaches only the docker client and the containers run under the Docker daemon. Containers left by
# an earlier holder of the slot that was killed are stopped when the slot is taken again: a free lock means every
# process of that holder is gone. A command already running in a slot (it holds the slot's lock) runs as it is.
L="$(cd "$(dirname "$0")" && pwd)"
[ $# -ge 1 ] || { echo "usage: heavy.sh <command...>" >&2; exit 2; }

holds_slot() {
  local held
  held=$(readlink -f "/proc/$$/fd/9" 2> /dev/null) && [ -n "$held" ] && [ -n "${FORK_HEAVY_SLOT:-}" ] &&
    [ "$held" = "$(readlink -f "$L/$FORK_HEAVY_SLOT" 2> /dev/null)" ]
}
holds_slot && exec "$@"

MEM="${FORK_MEMORY:-12g}"
CPUS="${FORK_CPUS:-4}"
[[ "$MEM" =~ ^[0-9]+g$ && "$CPUS" =~ ^[0-9]+(\.[0-9]+)?$ ]] || { echo "FORK_MEMORY is whole gigabytes (12g), FORK_CPUS a number" >&2; exit 2; }
# The job's cap plus room for the database a gate or an e2e run starts beside it (at most 4 GB).
MIN_FREE_GB="${HEAVY_MIN_FREE_GB:-$((${MEM%g} + 4))}"
POLL_SECONDS="${HEAVY_POLL_SECONDS:-15}"

available_gb() {
  awk '/^MemAvailable:/ { printf "%d", $2 / 1048576 }' /proc/meminfo 2> /dev/null || echo 0
}

waited=0
while :; do
  for f in heavy.lock heavy2.lock; do
    exec 9>> "$L/$f"
    if flock -n 9; then
      label="fork.heavy.slot=$L/$f"
      docker ps -q --filter "label=$label" 2> /dev/null | xargs -r docker stop > /dev/null 2>&1
      if [ "$MIN_FREE_GB" -le 0 ] || [ "$(available_gb)" -ge "$MIN_FREE_GB" ]; then
        export FORK_HEAVY_SLOT="$f" FORK_HEAVY_LABEL="$label"
        export FORK_DOCKER_CAPS="--label $label --cpus=$CPUS --memory=$MEM --memory-swap=$MEM --cpu-shares=512"
        nice -n 10 "$@"
        exit $?
      fi
      flock -u 9
    fi
    exec 9>&-
  done
  [ "$waited" = 1 ] || echo "both heavy slots are busy, or under ${MIN_FREE_GB} GB of memory is free; waiting" >&"${HEAVY_NOTICE_FD:-2}"
  waited=1
  sleep "$POLL_SECONDS"
done
