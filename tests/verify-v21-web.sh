#!/usr/bin/env bash
# Isolated login sessions and browser fixtures. No business API or running ledger needed.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$PWD
web=${TRUSTGUARD_TEST_WEB_DIR:-"$root/apps/web"}
if [[ -z "${TRUSTGUARD_TEST_WEB_DIR:-}" ]]; then
  npm run build --workspace @trustguard/web
fi
test -s "$web/.next/BUILD_ID"
work=$(mktemp -d)
.venv/bin/python - "$work/identities" <<'PY'
from pathlib import Path
import sys

sys.path.insert(0, "infrastructure/scripts")
from business_certificates import prepare

prepare(Path(sys.argv[1]), {"cell": 1, "pack": 2, "lab": 3, "recycle": 4})
PY
export TRUSTGUARD_IDENTITIES_FILE="$work/identities/identities.json"
export TRUSTGUARD_WEB_URL=http://127.0.0.1:3187
export TRUSTGUARD_API_BASE_URL=https://127.0.0.1:1/api/v1
(
  cd "$web"
  exec node "$root/node_modules/next/dist/bin/next" start -H 127.0.0.1 -p 3187
) &
server=$!
trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true' EXIT
for attempt in {1..50}; do
  kill -0 "$server"
  if curl -fsS "$TRUSTGUARD_WEB_URL/login" -o /dev/null 2>/dev/null; then break; fi
  sleep 0.3
done
kill -0 "$server"
curl -fsS "$TRUSTGUARD_WEB_URL/login" -o /dev/null
cd "$root/apps/web"
../../node_modules/.bin/playwright test tests/v21.spec.ts --output="$work/results"
