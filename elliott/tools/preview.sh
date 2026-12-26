#!/bin/bash
# Queues for one of 3 render slots so agents do not starve each other.
cd "$(dirname "$0")/.."; mkdir -p out
while :; do for i in 1 2 3; do exec 9>out/.slot$i; if flock -n 9; then exec timeout 150 node tools/preview.cjs "$@"; fi; done; sleep .4; done
