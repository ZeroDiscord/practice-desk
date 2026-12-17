#!/usr/bin/env bash
set -eu
# The remote checkout is the source of truth. No laptop credentials are copied.
target=${1:?Usage: bash remote-deploy.sh user@host /absolute/checkout}
dir=${2:?Specify the remote checkout path}
[[ $target =~ ^[a-zA-Z0-9][a-zA-Z0-9_.@-]*$ && $dir =~ ^/[a-zA-Z0-9_/.-]+$ ]] || exit 2
ssh -t "$target" "cd '$dir' && bash deploy.sh"
