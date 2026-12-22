#!/usr/bin/env bash
# Live production health in one screen. Read-only: it lists and downloads, never writes.
#
#   scripts/status.sh            (optional env: AWS_PROFILE, default personal)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec node --import tsx scripts/status.ts
