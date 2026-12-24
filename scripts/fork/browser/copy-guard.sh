# Sourced by the run scripts on the server. Refuses any container that is or touches the live app: a check is
# pointed at a release copy only (a container named <name>-app on the copy network, never on the live networks).
LIVE_CONTAINERS="bookorbit bookorbit-db"
# host is the server's own network, from which the live app can be reached.
LIVE_NETWORKS="bookorbit_internal t2_proxy host"

# hide_text <text>: copies stdin to stdout with every exact occurrence of the text replaced, whatever characters it holds.
hide_text() {
  local line
  while IFS= read -r line || [ -n "$line" ]; do printf '%s\n' "${line//"$1"/<user>}"; done
}

# copy_guard <app container>: prints why it is refused and returns 1, or returns 0.
copy_guard() {
  local app="$1" nets name
  [[ "$app" =~ ^[a-z0-9][a-z0-9-]*-app$ ]] || { echo "refused: $app is not a copy container (expected <name>-app)"; return 1; }
  for name in $LIVE_CONTAINERS; do
    [ "$app" != "$name" ] && [ "${app%-app}" != "$name" ] || { echo "refused: $app is the live app"; return 1; }
  done
  nets=$(docker inspect "$app" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' 2> /dev/null) \
    || { echo "refused: no container $app"; return 1; }
  for name in $LIVE_NETWORKS; do
    case " $nets " in *" $name "*) echo "refused: $app is on the live network $name"; return 1 ;; esac
  done
  [ "$(docker inspect "$app" --format '{{.State.Health.Status}}' 2> /dev/null)" = healthy ] || { echo "refused: $app is not running healthy"; return 1; }
}
