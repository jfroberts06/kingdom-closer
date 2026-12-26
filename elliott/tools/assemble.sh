#!/bin/bash
# Joins the 12 rendered shots with audio/mix.wav. tools/assemble.sh -> ELLIOTT-ARMY.mp4 (16:9); tools/assemble.sh v -> ELLIOTT-ARMY-vertical.mp4 (9:16)
# Full-quality masters go to out/master/ (not in git).
set -e; cd "$(dirname "$0")/.."; [ "$1" = v ] && { D=final-v; N=ELLIOTT-ARMY-vertical; } || { D=final; N=ELLIOTT-ARMY; }; mkdir -p out/master
for i in 01 02 03 04 05 06 07 08 09 10 11 12; do [ -s out/$D/s$i.mp4 ] || { echo "missing $D/s$i.mp4"; exit 1; }; echo "file '$D/s$i.mp4'"; done > out/list-$D.txt
C="-c:v libx264 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart"
ffmpeg -v error -y -f concat -safe 0 -i out/list-$D.txt -i audio/mix.wav -map 0:v -map 1:a $C -preset medium -crf 20 -maxrate 14M -bufsize 28M -c:a aac -b:a 256k -t 56 out/master/$N-master.mp4
ffmpeg -v error -y -i out/master/$N-master.mp4 $C -preset fast -crf 23 -maxrate 6M -bufsize 12M -c:a copy $N.mp4
