#!/bin/bash
# Formats and lints one file right after it is edited, so a mistake is seen at once and not at the gate.
# Runs as a PostToolUse hook (JSON on stdin) or by hand: .agents/scripts/format_and_lint.sh <file>
# Does nothing when dependencies are not installed, so it never blocks work on a fresh copy.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
file="${1:-}"
if [ -z "$file" ] && [ ! -t 0 ]; then
  payload="$(cat)"
  file="$(printf '%s' "$payload" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);process.stdout.write(j.tool_input?.file_path||j.tool_response?.filePath||j.toolCall?.args?.Path||j.toolCall?.args?.TargetFile||"")}catch{}})' 2>/dev/null)"
fi
[ -n "$file" ] || exit 0
case "$file" in /*) ;; *) file="$ROOT/$file" ;; esac
[ -f "$file" ] || exit 0
rel="${file#"$ROOT"/}"
case "$rel" in
  client/src/*.vue | client/src/*.ts) pkg=client ;;
  server/src/*.ts | server/test/*.ts) pkg=server ;;
  *) exit 0 ;;
esac
[ -d "$ROOT/$pkg/node_modules" ] || exit 0
cd "$ROOT/$pkg" || exit 0
in_pkg="${rel#"$pkg"/}"
out="$(./node_modules/.bin/prettier --write "$in_pkg" 2>&1 >/dev/null)" || { echo "format failed for $rel: $out" >&2; exit 2; }
if ! out="$(./node_modules/.bin/eslint --max-warnings 0 "$in_pkg" 2>&1)"; then
  echo "lint problems in $rel (fix them now, do not silence them):" >&2
  echo "$out" | tail -30 >&2
  exit 2
fi
if [ "$pkg" = client ]; then
  case "$rel" in *.vue)
    if ! out="$(node ./scripts/validate-styles.mjs 2>&1)"; then echo "$out" | grep -F "${in_pkg#src/}" >&2 && exit 2; fi ;;
  esac
fi
exit 0
