#!/bin/bash
# Run any browser/render command in one of the 3 shared slots: tools/slot.sh node web/shot.cjs ...
D="$(cd "$(dirname "$0")/.." && pwd)"; mkdir -p "$D/out"
while :; do for i in 1 2 3; do exec 9>"$D/out/.slot$i"; if flock -n 9; then exec timeout 150 "$@"; fi; done; sleep .4; done
