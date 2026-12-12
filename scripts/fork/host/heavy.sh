#!/usr/bin/env bash
# usage: heavy.sh <command...>
# Runs the command in one of two heavy-job slots, once at least 10 GB is available.
L="$(cd "$(dirname "$0")" && pwd)"
[ $# -ge 1 ] || { echo "usage: heavy.sh <command...>" >&2; exit 2; }
while :; do
  for f in heavy.lock heavy2.lock; do
    exec 9>>"$L/$f"
    if flock -n 9; then
      a=$(free -g | awk '/^Mem:/{print $7}')
      if [ "$a" -ge 10 ]; then
        "$@"
        exit $?
      fi
      flock -u 9
    fi
    exec 9>&-
  done
  sleep 15
done
