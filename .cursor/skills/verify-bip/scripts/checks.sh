#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
BIN="$(node "$ROOT/.cursor/skills/verify-bip/scripts/tools.mjs" gitleaks)"
cd "$ROOT"
npm test
echo "test=pass"
npm run typecheck
echo "typecheck=pass"
"$BIN" detect --source "$ROOT" --redact --no-banner --exit-code 1
echo "gitleaks=pass"
