#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
cmd=(docker)
if ! docker info >/dev/null 2>&1; then cmd=(sudo docker); fi
"${cmd[@]}" compose --env-file .env.prod -f docker-compose.prod.yml --profile tls stop
