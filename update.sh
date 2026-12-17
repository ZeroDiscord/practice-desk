#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# Deploy the version in this checkout. Optionally fast-forward its configured upstream.
if [[ ${1:-} == --pull ]]; then git pull --ff-only; fi
exec bash deploy.sh
