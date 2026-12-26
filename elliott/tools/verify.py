"""Checks a finished film: size, frame count, length, loudness, sound hits, picture hits, black/frozen frames, contact sheet.
python tools/verify.py ELLIOTT-ARMY.mp4 -> report + out/verify-<name>.jpg"""
import json, subprocess, sys
import numpy as np
F = sys.argv[1]; name = F.rsplit('/', 1)[-1][:-4]; FPS = 24
HITS = [2, 9, 14] + [16.5 + i * .5 for i in range(9)] + [21, 23, 25, 28, 30, 35, 41, 44, 46, 48, 51, 52.5]
CUTS = [4, 8, 12, 16, 22, 26, 30, 34, 38, 44, 50]
sh = lambda *a: subprocess.run(a, capture_output=True)
p = json.loads(sh('ffprobe', '-v', 'error', '-count_packets', '-show_streams', '-show_format', '-of', 'json', F).stdout)
for s in p['streams']: print(s['codec_type'], s['codec_name'], s.get('width', ''), s.get('height', ''), s.get('pix_fmt', s.get('sample_rate')), s.get('r_frame_rate'), 'packets', s['nb_read_packets'], 'dur', s['duration'])
print('size %.1f MB' % (int(p['format']['size']) / 1e6), 'duration', p['format']['duration'])
v = next(s for s in p['streams'] if s['codec_type'] == 'video'); w = 160; h = round(w * v['height'] / v['width'] / 2) * 2
g = np.frombuffer(sh('ffmpeg', '-v', 'error', '-i', F, '-vf', f'scale={w}:{h}', '-pix_fmt', 'gray', '-f', 'rawvideo', '-').stdout, np.uint8).reshape(-1, h, w).astype(np.float32)
d = np.r_[0, np.abs(np.diff(g, axis=0)).mean((1, 2))]
print('frames decoded', len(g), '| near-black frames', [i for i in range(len(g)) if g[i].max() < 12], '| identical neighbours', int((d[1:] < 1e-3).sum()))
bad = [c for c in CUTS if d[c * FPS] < 1.8 * np.median(d[c * FPS - 6:c * FPS + 7])]; print('cuts not on their frame:', bad)
a = np.frombuffer(sh('ffmpeg', '-v', 'error', '-i', F, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-').stdout, np.float32); hop = 48
e = np.sqrt((np.diff(a, prepend=0)[:len(a) // hop * hop].reshape(-1, hop) ** 2).mean(1)) + 1e-6; le = np.log(e)
print(' hit   sound ms  picture frame offset (x typical change)')
for t in HITS:
    i = int(t * 1000); r = [le[k:k + 4].mean() - le[k - 12:k].mean() for k in range(i - 60, i + 61)]
    f = int(t * FPS); q = d[f - 3:f + 4]; m = np.median(d[max(1, f - 14):f + 15]) + 1e-3
    print(f'{t:5.2f}  {int(np.argmax(r)) - 60:+5d}    {int(np.argmax(q)) - 3:+d}  ({q.max() / m:.1f})')
print(sh('ffmpeg', '-hide_banner', '-nostats', '-i', F, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-').stderr.decode()[-420:])
sh('ffmpeg', '-v', 'error', '-y', '-i', F, '-vf', f"fps=1/2,scale={'384' if w * 9 > h * 9 else '200'}:-2,tile={'7x4' if w > h else '14x2'}", '-frames:v', '1', '-update', '1', f'out/verify-{name}.jpg')
