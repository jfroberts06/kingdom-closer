#!/bin/bash
# Joins out/final/s01..s12.mp4 with audio/mix.wav -> KINGDOM.mp4
set -e; cd "$(dirname "$0")/.."; for i in 01 02 03 04 05 06 07 08 09 10 11 12; do echo "file 'final/s$i.mp4'"; done > out/list.txt
ffmpeg -v error -y -f concat -safe 0 -i out/list.txt -i audio/mix.wav -map 0:v -map 1:a -c:v libx264 -preset medium -crf 20 -maxrate 14M -bufsize 28M -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 -c:a aac -b:a 256k -t 56 -movflags +faststart KINGDOM.mp4
