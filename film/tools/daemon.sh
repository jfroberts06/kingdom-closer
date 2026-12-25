#!/bin/bash
# Renders any shot whose out/ready/sNN marker is newer than its final mp4. Stops when out/ready/STOP exists.
cd "$(dirname "$0")/.."; mkdir -p out/ready out/final
while [ ! -e out/ready/STOP ]; do did=; for m in out/ready/s[0-9][0-9]; do [ -e "$m" ] || continue; id=$(basename $m); f=out/final/$id.mp4; s=out/final/$id.stamp
  if [ ! -e $s ] || [ $m -nt $s ]; then touch -r $m $s.new; if nice -n 10 node tools/render.cjs $id >>out/final/$id.log 2>&1; then mv $s.new $s; echo "RENDERED $id $(date -u +%H:%M:%S) $(tail -1 out/final/$id.log)"; else echo "RENDER FAILED $id: $(tail -3 out/final/$id.log)"; touch -r $m $s; fi; did=1; fi; done; [ -z "$did" ] && sleep 3; done
