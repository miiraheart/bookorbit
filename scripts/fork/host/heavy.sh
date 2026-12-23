#!/usr/bin/env bash
# usage: heavy.sh <command...>
# Runs the command in one of two heavy-job slots shared by every BookOrbit check on this server (gate, type check,
# database cases, image build): Mira's server budget, 2026-12-24, "please do not overload my audibox server". A job
# starts once a slot is free and at least HEAVY_MIN_FREE_GB of memory is available, and runs under nice. Its containers
# take FORK_DOCKER_CAPS (CPU and memory caps, FORK_CPUS and FORK_MEMORY), since nice reaches only the docker client:
# the containers run under the Docker daemon.
L="$(cd "$(dirname "$0")" && pwd)"
[ $# -ge 1 ] || { echo "usage: heavy.sh <command...>" >&2; exit 2; }
MIN_FREE_GB="${HEAVY_MIN_FREE_GB:-10}"
POLL_SECONDS="${HEAVY_POLL_SECONDS:-15}"
export FORK_DOCKER_CAPS="--cpus=${FORK_CPUS:-4} --memory=${FORK_MEMORY:-10g} --cpu-shares=512"

available_gb() {
  awk '/^MemAvailable:/ { printf "%d", $2 / 1048576 }' /proc/meminfo 2> /dev/null || echo 0
}

waited=0
while :; do
  for f in heavy.lock heavy2.lock; do
    exec 9>> "$L/$f"
    if flock -n 9; then
      if [ "$MIN_FREE_GB" -le 0 ] || [ "$(available_gb)" -ge "$MIN_FREE_GB" ]; then
        export FORK_HEAVY_SLOT="$f"
        nice -n 10 "$@"
        exit $?
      fi
      flock -u 9
    fi
    exec 9>&-
  done
  [ "$waited" = 1 ] || echo "both heavy slots are busy, or under ${MIN_FREE_GB} GB of memory is free; waiting" >&2
  waited=1
  sleep "$POLL_SECONDS"
done
