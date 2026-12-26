#!/bin/bash
# Renders finished shots one after another at low priority: tools/final.sh s01 s05 v:s01 ... (v: = vertical). Skips shots already rendered; delete out/final*/sNN.mp4 to redo.
cd "$(dirname "$0")/.."; mkdir -p out/final out/final-v
for x in "$@"; do if [[ $x == v:* ]]; then s=${x#v:}; d=final-v; f=--v; else s=$x; d=final; f=; fi; [ -s out/$d/$s.mp4 ] && continue; nice -n 5 node tools/render.cjs $s $f > out/$d/$s.log 2>&1; tail -1 out/$d/$s.log; done
