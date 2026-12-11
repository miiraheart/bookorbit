#!/usr/bin/env bash
# Pushes measured French reading levels to BookOrbit's Discover ("French at my level").
#
# Usage: BOOKORBIT_URL=https://bookorbit.example BOOKORBIT_API_KEY=... scripts/push-book-levels.sh [levels.json]
# The file defaults to $HOME/bin/book-levels.json. The API key needs the Manage Metadata Config permission.
set -euo pipefail

FILE="${1:-$HOME/bin/book-levels.json}"
: "${BOOKORBIT_URL:?set BOOKORBIT_URL to the BookOrbit address}"
: "${BOOKORBIT_API_KEY:?set BOOKORBIT_API_KEY to an API key with Manage Metadata Config}"

if [ ! -r "$FILE" ]; then
  echo "push-book-levels: cannot read $FILE" >&2
  exit 1
fi

curl --fail-with-body --silent --show-error \
  -X POST "${BOOKORBIT_URL%/}/api/v1/admin/discover/levels" \
  -H "x-api-key: ${BOOKORBIT_API_KEY}" \
  -H 'content-type: application/json' \
  --data-binary "@${FILE}"
echo
