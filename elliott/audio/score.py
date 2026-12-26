#!/usr/bin/env python
"""ELLIOTT ARMY - original 56.0 s trailer score. Pure synthesis: numpy + scipy, no samples, no network.

    /tmp/claude-0/s/787508516135/scratchpad/bench/venv/bin/python audio/score.py [--out x.wav] [--report]

120 BPM (beat .5 s, bar 2 s), E minor. Drum-led: field snares, tenors, war drums, overdriven low strings, low brass in bare fifths.
One motto runs through all of it:  DUM da-da DUM DUM | DUM da-da DUUUM  =  E E-E G F# | E D-E B

  0-4    iron drone, first fire at 2.0, a drum far out in the dark
  4-8    THE WALL: eight identical blows on every half second, E pedal, F leaning on it from 6.0
  8-12   cracks, BREAK 9.0, then an open E-B-F# with nothing in the way; void 12-14
  14     iron plate: E in fifths, no third. The motto's rhythm answers on drums at 15
  16-21  one drummer, 2, 4, 7, 11; a drum for every rank on the half second; motto climbs G A B ->
  21     C major, everyone, the first shout
  22-26  forge, palm-muted; hammer 23 (E), 25 (C: "trust God", the first warm chord)
  26-34  horn takes the motto up through Am G Em(28 sword) G D, then the full march
  34-38  drums stop; B resolves upward into C at 35.0; C  G/B  D, the motto slowed until it sings
  38-44  one cello, glint 41, the cadence very far behind
  44-50  blows on A, E, C, each lower and larger;  50-50.75 all inhale, then a fifth of a second of nothing
  51     E in bare fifths, everything; at 52.5 the light brings the G# that was withheld; four drum strokes; out by 56.0

Every hit is placed on its exact sample; the master chain is offline and adds no latency.
"""
import argparse
import os
import time
import wave
from concurrent.futures import ThreadPoolExecutor

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')   # we thread per note; nested BLAS threads only fight
import numpy as np
from scipy import fft as sfft
from scipy import ndimage, signal

SR = 48000
LEN = 56.0
N = int(LEN * SR)
PAD = SR * 8                     # notes may ring past the end, trimmed at the master
CB = 32                          # control block: envelopes, vibrato and pitch run at 1.5 kHz
TS = 8192                        # wavetable length
WORKERS = 4
SPLIT = 11.66                    # everything before this belongs to act one; its tail is cut for the hush

# ---------------------------------------------------------------------------------------- helpers
PC = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)


def M(n):
    """'F#4' -> midi"""
    if not isinstance(n, str):
        return n
    p = PC[n[0]] + n.count('#') - n[1:].count('b')
    return 12 * (int(n.lstrip('ABCDEFG#b')) + 1) + p


def hz(m):
    return 440.0 * 2 ** ((M(m) - 69) / 12)


def db(x):
    return 10 ** (x / 20)


_seed = [787508]


def R():
    _seed[0] += 1
    return np.random.default_rng(_seed[0])


_ramp = (np.arange(CB) / CB)
_k32 = np.arange(CB, dtype=np.uint32)
SHIFT = np.uint32(32 - int(np.log2(TS)))


def up(c, dtype=np.float32):
    """control rate (..., J+1) -> audio rate (..., J*CB), linear"""
    c = np.asarray(c)
    r = _ramp.astype(dtype)
    a = c[..., :-1, None].astype(dtype)
    d = np.diff(c, axis=-1)[..., None].astype(dtype)
    o = a + d * r
    return o.reshape(*c.shape[:-1], -1)


def J_of(d):
    return max(2, int(round(d * SR / CB)))


def tc_of(J):
    return np.arange(J + 1) * (CB / SR)


def wob(rng, P, J, rate):
    """P independent smooth random walks with unit-ish variance: the human in every player"""
    x = tc_of(J)[None] * rate + rng.random((P, 1))
    i = x.astype(np.int64)
    f = x - i
    f = f * f * (3 - 2 * f)
    nodes = rng.standard_normal((P, int(i.max()) + 2))
    p = np.arange(P)[:, None]
    return nodes[p, i] * (1 - f) + nodes[p, i + 1] * f


def curve(*pts, pw=1.0):
    xs, ys = np.array(pts, float).T
    return lambda t: np.interp(t, xs, ys) ** pw


def pan_g(p):
    th = (np.clip(p, -1, 1) + 1) * np.pi / 4
    return np.cos(th), np.sin(th)


def tt(d):
    return np.arange(int(d * SR), dtype=np.float32) / SR


# ---------------------------------------------------------------------------------------- mixer
STEMS = ['strL', 'strS', 'dist', 'brass', 'chMa', 'chMo', 'chFa', 'chFo', 'drum', 'snr', 'far', 'metal', 'keys', 'fx', 'sub']
queue = []                       # (stem or [(stem, weight)..], start, gain, fn): rendered in a thread pool, summed in order


def play(stem, t, g, fn, *a, **k):
    rng = R()
    queue.append((stem, t, g, lambda: fn(*a, rng=rng, **k)))


# ---------------------------------------------------------------------------------------- noise
def spec_filter(x, H):
    """filter whole signals in the frequency domain; H(f) may be complex (causal) or real"""
    n = sfft.next_fast_len(x.shape[-1] + SR // 4, real=True)
    X = sfft.rfft(x, n, axis=-1, workers=WORKERS)
    f = np.maximum(np.arange(X.shape[-1]) * (SR / n), .01)
    X *= H(f).astype(np.complex64)
    return sfft.irfft(X, n, axis=-1, workers=WORKERS)[..., :x.shape[-1]].astype(np.float32)


def reso(f, f0, bw):
    """analog band-pass resonator, unit gain at f0"""
    r = f / f0
    q = bw / f0
    return (1j * r * q) / (1 - r * r + 1j * r * q)


def lp(f, fc, n=2):
    return 1 / (1 + (f / fc) ** (2 * n)) ** .5


def hp(f, fc, n=2):
    return 1 / (1 + (fc / f) ** (2 * n)) ** .5


BANDS = np.geomspace(45, 13500, 14)
BN = SR * 9


def make_noise():
    g = np.random.default_rng(11)
    w = g.standard_normal((2, BN)).astype(np.float32)
    W = sfft.rfft(w, axis=-1, workers=WORKERS)
    f = np.maximum(np.arange(W.shape[-1]) * (SR / BN), 1)
    step = np.log2(BANDS[1] / BANDS[0])
    out = []
    for b in BANDS:
        h = np.exp(-.5 * (np.log2(f / b) / (step * .55)) ** 2)
        x = sfft.irfft(W * h, BN, axis=-1, workers=WORKERS).astype(np.float32)
        out.append(x / x.std())
    bank = np.stack(out)         # (bands, 2, BN)
    air = {}
    # bow: rosin hiss with a wooden body; breath: soft and round
    H = {'bow': (.5 * reso(f, 900, 900) + reso(f, 2600, 3200)) * lp(f, 5200, 2),
         'breath': (reso(f, 1100, 1300) + .4 * reso(f, 2600, 2400)) * lp(f, 4500, 2),
         'lips': reso(f, 420, 600) * lp(f, 1800, 2)}
    for k, h in H.items():
        x = sfft.irfft(sfft.rfft(g.standard_normal((2, BN)).astype(np.float32), axis=-1) * h, BN, axis=-1)
        air[k] = (x / x.std()).astype(np.float32)
    return bank, air


def air_slice(kind, n, rng):
    o = int(rng.integers(0, BN - n))
    return AIR[kind][:, o:o + n]


def bandnoise(d, W, rng, width=1.0):
    """W(tc)[..] -> (bands, J+1) weights. Whooshes, cymbals, dust, rumble all come from here."""
    J = J_of(d)
    tc = tc_of(J)
    w = W(tc)
    n = J * CB
    o = int(rng.integers(0, max(1, BN - n)))
    out = np.zeros((2, n), np.float32)
    for b in range(len(BANDS)):
        if w[b].max() > 1e-5:
            out += BANK[b, :, o:o + n] * up(w[b])
    if width != 1:
        mid = out.mean(0)
        out = mid + (out - mid) * width
    return out


def sweep(d, f0, f1, amp, wid=.8, rng=None, shape=1.0):
    """noise whose centre glides f0->f1 (log) while amp(t) shapes it"""
    lb = np.log2(BANDS)[:, None]

    def W(tc):
        x = (tc / d) ** shape
        c = np.log2(f0) + (np.log2(f1) - np.log2(f0)) * x
        return np.exp(-.5 * ((lb - c) / wid) ** 2) * amp(tc)
    return bandnoise(d, W, rng)


def crash(d, bright=1.0, rng=None, swell=0.0):
    """cymbal: high bands decay fast, body lingers. swell>0 puts a crescendo in front."""
    fb = BANDS[:, None]
    g = np.exp(-.5 * (np.log2(fb / (6800 * bright)) / 1.25) ** 2) + .22 * np.exp(-.5 * (np.log2(fb / 520) / .8) ** 2)
    g0 = g * (1 - .45 * np.exp(-.5 * (np.log2(fb / 3200) / .55) ** 2))       # scoop the harsh octave
    tau = .95 * (fb / 1000) ** -.38

    def W(tc):
        t = tc - swell
        g = g0 * np.clip((d + swell - tc) / (.4 * d), 0, 1) ** 1.5              # rings out, never cut off
        dec = np.exp(-np.maximum(t, 0) / tau) * (.35 + .65 * np.exp(-np.maximum(t, 0) / .18))
        if swell:
            pre = np.clip(tc / swell, 0, 1) ** (2.2 + .25 * np.log2(fb / 500))
            return g * np.where(t < 0, pre, dec)
        return g * dec * np.minimum(1, tc / .0015 + .1)
    return bandnoise(d + swell, W, rng) * .5


# ---------------------------------------------------------------------------------------- wavetables
_tabs = {}


def table(kind, m):
    """(levels, TS): the same note played soft -> loud. Louder is brighter, as in real instruments."""
    m = M(m)
    key = (kind, m)
    if key in _tabs:
        return _tabs[key]
    f0 = hz(m)
    k = np.arange(1, max(2, int(min(14000 / f0, TS // 2 - 1))) + 1)
    f = k * f0
    g = np.random.default_rng(1000 + int(m * 10) + 97 * len(kind) + ord(kind[0]))
    lev = {
        'str': (.92, 1.4, [1100, 2300, 4200, 6800]),
        'low': (.90, 1.55, [600, 1300, 2500, 4200]),
        'horn': (.25, 2.5, [380, 680, 1200, 2100]),
        'bone': (.28, 2.2, [450, 950, 1900, 3500]),
        'tuba': (.35, 2.4, [190, 360, 660, 1200]),
        'tpt': (.20, 2.3, [900, 1600, 2700, 4200]),
        'vox': (1.0, 1.0, [1200, 2600, 5000]),
    }[kind]
    tilt, s, fcs = lev
    irr = np.exp({'str': .32, 'low': .30, 'vox': .10}.get(kind, .10) * g.standard_normal(len(k)))
    irr[0] = 1
    out = []
    for fc in fcs:
        a = k ** -tilt * (1 + (f / fc) ** 2) ** (-s / 2) * irr * lp(f, 11000, 3)
        S = np.zeros(TS // 2 + 1, complex)
        S[k] = -1j * a * np.exp(1j * .5 * g.standard_normal(len(k)))
        x = np.fft.irfft(S)
        out.append(x / x.std())
    _tabs[key] = np.concatenate(out).astype(np.float32), len(fcs)
    return _tabs[key]


def ens(kind, m, J, env, bright, P, rng, det=7, vib=16, vr=5.5, vdel=.25, jit=5, shim=.12, onset=.02,
        scoop=0, scoop_t=.05, bend=None, pan=0, width=.5, trem=0, flutter=0):
    """P players on one note: own tuning, vibrato, drift, entrance, seat. Returns stereo, RMS ~ env."""
    tab, L = table(kind, m)
    tc = tc_of(J)
    lag = rng.random((P, 1)) * onset
    lag[0] = 0                                   # the leader is always exactly on time
    tp = tc[None] - lag
    A = env(np.maximum(tp, 0)) * (1 + shim * wob(rng, P, J, 4.5))
    if trem:
        r = trem * (1 + .07 * rng.standard_normal((P, 1)))
        A = A * (.35 + .75 * np.abs(np.sin(np.pi * (r * tc + rng.random((P, 1)) + .15 * wob(rng, P, J, 5)))))
    if flutter:
        A = A * (1 + .28 * np.sin(2 * np.pi * (flutter * (1 + .04 * rng.standard_normal((P, 1))) * tc + rng.random((P, 1)))))
    c = det * np.clip(rng.standard_normal((P, 1)), -1.8, 1.8) + jit * wob(rng, P, J, 3)
    if vib:
        rate = vr * (1 + .07 * rng.standard_normal((P, 1)))
        on = np.clip((tp - vdel) / .5, 0, 1)
        dep = vib * (1 + .25 * rng.standard_normal((P, 1)))
        c = c + dep * on * np.sin(2 * np.pi * (rate * tc + rng.random((P, 1)) + .1 * wob(rng, P, J, 1.2)))
    if scoop:
        c = c - scoop * np.exp(-np.maximum(tp, 0) / scoop_t) * (1 + .4 * rng.standard_normal((P, 1)))
    if bend is not None:
        c = c + bend(tp)
    f = hz(m) * 2 ** (c / 1200)
    # 32-bit phase accumulator: wraps for free and never loses precision
    ph = np.cumsum(f, axis=1) * (CB / SR) + rng.random((P, 1))
    a0 = ((ph[:, :-1] % 1) * 4294967296.0).astype(np.int64).astype(np.uint32)
    inc = (np.diff(ph, axis=1) * (4294967296.0 / CB)).astype(np.int64).astype(np.uint32)
    i = ((a0[..., None] + inc[..., None] * _k32) >> SHIFT).astype(np.int32).reshape(P, -1)
    b = up(np.clip(bright(tc), 0, L - 1.001))
    ib = b.astype(np.int32)
    fb = b - ib
    i += ib * TS
    s = np.take(tab, i, mode='clip')
    i += TS
    s += (np.take(tab, i, mode='clip') - s) * fb
    s *= up(A * np.clip(tp / .012 + .02, 0, 1))
    p = pan + width * np.linspace(-1, 1, P)[rng.permutation(P)] if P > 1 else np.array([pan])
    gl, gr = pan_g(p)
    o = np.stack([gl.astype(np.float32) @ s, gr.astype(np.float32) @ s]) * (1.35 / np.sqrt(P))
    return o


# ---------------------------------------------------------------------------------------- orchestra
SEAT = {'vn1': (-.5, .3), 'vn2': (-.18, .32), 'va': (.18, .3), 'vc': (.45, .3), 'cb': (.55, .2)}


def st_long(sec, m, d, v=1, att=.35, rel=.45, dyn=None, P=8, trem=0, vib=16, bow=.05, bend=None, rng=None, br=0):
    """sustained section. dyn: [(t, level)...] relative to the note start, else a gentle arch"""
    kind = 'low' if sec in ('vc', 'cb') else 'str'
    T = d + rel
    J = J_of(T)
    if dyn is None:
        dyn = [(0, 0), (att * .45, .38), (att, .86), (att + .35 * d, 1), (d, .86), (d + rel * .4, .3), (T, 0)]
    else:
        dyn = list(dyn) + [(d + rel * .45, dyn[-1][1] * .3), (T, 0)]
    lv = curve(*dyn)
    env = lambda t: lv(t) ** 1.35 * v
    pan, w = SEAT[sec]
    o = ens(kind, m, J, env, lambda t: .15 + br + 1.9 * lv(t) * min(1, .5 + .5 * v), P, rng, vib=vib, vr=5.7 if kind == 'str' else 5.1,
            onset=.05, pan=pan, width=w, trem=trem, bend=bend, det=8)
    n = o.shape[1]
    return o + air_slice('bow', n, rng) * up(env(tc_of(J))) * (bow * (1.6 if trem else 1))


def st_short(sec, m, v=1, d=.10, P=5, ring=.056, rng=None):
    """spiccato: bite of rosin, fast bloom, wooden decay"""
    kind = 'low' if sec in ('vc', 'cb') else 'str'
    J = J_of(d + .26)
    ring = ring * (1 + .12 * rng.standard_normal())

    def env(t):
        a = np.clip(t / .006, 0, 1)
        return v * a * a * (3 - 2 * a) * (.93 * np.exp(-np.maximum(t - .010, 0) / ring) + .07 * np.exp(-np.maximum(t - .010, 0) / .16)) * np.clip((d + .25 - t) / .08, 0, 1)
    pan, w = SEAT[sec]
    b0 = 1.0 + 1.35 * v + .2 * rng.standard_normal()
    o = ens(kind, m, J, env, lambda t: b0 * (.35 + .65 * np.exp(-np.maximum(t, 0) / .06)), P, rng,
            vib=0, onset=.007, pan=pan, width=w, det=9, jit=3, scoop=14, scoop_t=.012, shim=.05)
    t = tc_of(J)
    o += air_slice('bow', J * CB, rng) * up(v * .34 * np.clip(t / .002, 0, 1) * np.exp(-t / .016))
    return o


def brass(kind, m, d, v=1, shape='sus', P=5, pan=0, width=.35, rel=.28, dyn=None, flutter=0, bend=None, rng=None, vib=5, dark=0):
    T = d + rel
    J = J_of(T)
    if dyn is None:
        dyn = {'sus': [(0, 0), (.05, .5), (.13, .88), (.4, 1), (d * .7, .93), (d, .8)],
               'sfz': [(0, 0), (.022, .7), (.06, 1), (.35, .8), (d * .6, .55), (d, .30)],
               'swell': [(0, 0), (.15, .12), (d * .6, .42), (d * .97, 1), (d, .95)],
               'stab': [(0, 0), (.012, .75), (.035, 1), (d, .55)],
               'soft': [(0, 0), (.12, .35), (.35, .75), (d * .6, .8), (d, .6)]}[shape]
    dyn = list(dyn) + [(d + rel * .35, dyn[-1][1] * .35), (T, 0)]
    lv = curve(*dyn)
    env = lambda t: lv(t) ** 1.5 * v
    top = {'horn': 2.9, 'bone': 2.9, 'tuba': 2.9, 'tpt': 2.6}[kind]
    o = ens(kind, m, J, env, lambda t: (lv(t) ** 1.2) * top * np.clip(.35 + .65 * v, 0, 1) - dark, P, rng,
            det=5, vib=vib, vr=5, vdel=.5, jit=4, onset=.018, scoop=28, scoop_t=.03, pan=pan, width=width,
            flutter=flutter, bend=bend, shim=.07)
    return o + air_slice('lips', J * CB, rng) * up(env(tc_of(J))) * .035


def choir(ms, t, d, v=1, vowel=1.0, att=.5, rel=.7, dyn=None, P=7, g=1.0):
    """each note is a section of singers; source goes to the 'ah' and 'oo' formant stems"""
    for m in ms:
        m = M(m)
        male = m < 58
        T = d + rel
        pts = dyn or [(0, 0), (att * .5, .4), (att, .85), (att + (d - att) * .4, 1), (d, .8)]
        pts = list(pts) + [(d + rel * .4, pts[-1][1] * .3), (T, 0)]
        ah, oo = ('chMa', 'chMo') if male else ('chFa', 'chFo')
        play([(k, w ** .7) for k, w in ((ah, vowel), (oo, 1 - vowel)) if w > .02], t, v * g, _sing, m, T, curve(*pts), P, male)


def _sing(m, T, lv, P, male, rng):
    J = J_of(T)
    env = lambda t: lv(t) ** 1.3
    o = ens('vox', m, J, env, lambda t: .2 + 1.6 * lv(t), P, rng, det=11, vib=24, vr=5.3 if male else 5.8, vdel=.35, jit=9,
            shim=.16, onset=.09, scoop=30, scoop_t=.09, pan=(.12 if male else -.12), width=.75)
    return o + air_slice('breath', J * CB, rng) * up(env(tc_of(J))) * .13


# ---------------------------------------------------------------------------------------- struck things
def modal(fr, am, t60, d, drop=0, drop_t=.03, phase=None, beat=0):
    t = tt(d)
    w = t + drop * drop_t * (1 - np.exp(-t / drop_t)) if drop else t
    o = np.zeros_like(t)
    for i, (f, a, q) in enumerate(zip(fr, am, t60)):
        if f > 15000:
            continue
        p = 0 if phase is None else phase[i]
        x = np.sin((2 * np.pi * f) * w + p)
        if beat:
            x = .5 * (x + np.sin((2 * np.pi * (f + beat * (1 + .3 * i))) * w + p))
        o += a * x * np.exp(-6.91 / q * t)
    return o


def stereo(x, p=0.0):
    l, r = pan_g(p)
    return np.stack([x * np.float32(l), x * np.float32(r)]) * 1.414


def drum_hit(f0, hard, rng, long=1.0):
    """a big skin: pitch falls as the head relaxes, stick noise on the front, wood after it"""
    d = 2.4 * long
    r = np.array([1, 1.59, 2.14, 2.30, 2.65, 2.92, 3.16, 3.60, 4.1])
    a = np.array([1, .55, .36, .22, .22, .16, .12, .10, .07]) * np.exp(.15 * rng.standard_normal(9))
    a[1:] *= .45 + .75 * hard
    q = np.array([1.35, .75, .52, .48, .40, .33, .30, .25, .2]) * long
    x = modal(f0 * r, a, q, d, drop=.28 + .25 * hard, drop_t=.028)
    t = tt(d)
    n = len(t)
    mix = lambda lo, hi: BANK[lo:hi, 0, (o := int(rng.integers(0, BN - n))):o + n].sum(0) / (hi - lo) ** .5
    x = np.tanh(1.5 * x) * .75
    x += mix(2, 6) * np.exp(-t / .045) * .30
    x += mix(6, 10) * np.exp(-t / .011) * (.16 + .42 * hard)
    x += mix(10, 12) * np.exp(-t / .004) * .16 * hard
    return x * np.minimum(1, t / .0008)


def make_drums():
    b = {}
    for name, f0, w, cnt in (('gran', 41.2, .28, 3), ('war', 66, .6, 5), ('tenor', 148, .55, 3)):
        for hard in (0, 1):
            for v in range(TAKES):
                g = np.random.default_rng(hash_(name) + 17 * v + hard)
                out = None
                for i in range(cnt):
                    x = drum_hit(f0 * (1 + .07 * g.standard_normal() * (i > 0)), .25 + .75 * hard, g, .42 if name == 'tenor' else 1)
                    k = 0 if i == 0 else int(g.random() * .013 * SR)         # leader on the grid, the rest a breath behind
                    x = np.concatenate([np.zeros(k, np.float32), x])[:len(x)]
                    s = stereo(x, w * (2 * i / max(1, cnt - 1) - 1) if i else 0) * (1 if i == 0 else .75)
                    out = s if out is None else out + s
                b[name, hard, v] = out / cnt ** .5
    return b


def hash_(s):
    return sum(ord(c) * 31 ** i for i, c in enumerate(s)) % 99991


TAKES = 8
_last = {}
HAND = _hand = np.random.default_rng(4242)


def drum(name, t, v=1.0, g=1.0, pan=0):
    """velocity crossfades soft and hard strokes. Soft and hard takes are drawn apart from each other and never from the last
    three used on that drum, every stroke lands on a slightly different spot (tuning, tone, strength), and only beats are on the grid"""
    def take(layer):
        old = _last.setdefault((name, layer), [])
        k = int(_hand.choice([i for i in range(TAKES) if i not in old]))
        _last[name, layer] = (old + [k])[-3:]
        return k
    ks, kh = take(0), take(1)
    a, b, c = np.clip(_hand.standard_normal(3), -1.8, 1.8)
    if abs(t * 2 - round(t * 2)) > 1e-6:               # between the beats people breathe; cues and beats stay exact
        t += .0028 * a
        v = v * (1 + .085 * b)
    elif v < .95:
        v = v * (1 + .05 * b)
    rate = 1 + .011 * c

    def f(rng):
        h = np.clip(v, 0, 1) ** 1.3
        x = DRUM[name, 0, ks] * (1 - h) + DRUM[name, 1, kh] * h
        i = np.arange(x.shape[1]) * rate               # a different spot on the head: a few cents and a little length
        x = np.stack([np.interp(i, np.arange(len(q)), q, right=0) for q in x]).astype(np.float32)
        if pan:
            l, r = pan_g(pan)
            x = np.stack([x[0] * l, x[1] * r]) * 1.414
        return x
    play('drum', t, g * v ** 1.4, f)


def boom(d=4.0, f_hi=95, f_lo=41.2, rng=None, noise=1.0, tau=.10):
    """sub drop that settles on the tonic, with the air it moves"""
    t = tt(d)
    ph = 2 * np.pi * (f_lo * t + (f_hi - f_lo) * tau * (1 - np.exp(-t / tau)))
    x = np.sin(ph) * np.exp(-t / (d * .27)) + .45 * np.sin(2 * ph + .4) * np.exp(-t / (d * .16)) + .18 * np.sin(3 * ph) * np.exp(-t / (d * .09))
    x = np.tanh(1.5 * x) * np.minimum(1, t / .002) * np.minimum(1, (d - t) / .3)
    o = stereo(x, 0)
    fb = BANDS[:, None]
    lvl = np.exp(-.5 * (np.log2(fb / 130) / 1.5) ** 2) * .55
    tau2 = .85 * (fb / 100) ** -.75
    nz = bandnoise(d, lambda tc: lvl * np.exp(-tc / tau2) * np.minimum(1, tc / .002), rng)
    n = min(nz.shape[1], o.shape[1])
    out = np.clip((d - t[:n]) / (.55 * d), 0, 1) ** 2                         # the rumble dies away instead of stopping
    return o[:, :n] + noise * nz[:, :n] * out


def bell(m, d=6.0, v=1, kind='tower', rng=None, pan=0.0):
    f0 = hz(m)
    if kind == 'high':           # crotale over glass: the ember
        r, a, q = [.5, 1, 2.0, 2.76, 4.07, 5.4], [.16, 1, .30, .20, .07, .04], [6.0, 5.2, 3.2, 1.9, 1.1, .7]
    else:                        # church bell with a major tierce so it sits in the dawn's C major
        r, a, q = [.5, 1, 1.253, 1.5, 2.0, 2.52, 2.67, 3.0, 4.05, 5.2], [.55, 1, .45, .30, .75, .22, .16, .2, .12, .05], \
            [7, 4.5, 3.6, 3.0, 2.8, 1.7, 1.5, 1.2, .9, .6]
    fr = f0 * np.array(r)
    L = modal(fr, a, q, d, beat=.55, phase=rng.uniform(0, 6.28, len(r)))
    Rr = modal(fr * 1.0004, a, q, d, beat=-.6, phase=rng.uniform(0, 6.28, len(r)))
    t = tt(d)
    l, r_ = pan_g(pan)
    env = np.minimum(1, t / .002) * np.minimum(1, (d - t) / .4) * v
    return np.stack([L * env * np.float32(l), Rr * env * np.float32(r_)]) * 1.2


def anvil(rng=None, v=1, d=2.6):
    r = np.array([1, 1.51, 2.0, 2.83, 3.92, 5.13, 6.6, 8.9])
    a = np.array([.75, .35, 1, .55, .30, .17, .12, .06])
    q = np.array([1.1, .6, 1.9, 1.3, .9, .7, .5, .35])
    x = [modal(659.26 * r * (1 + s * .0007), a, q, d, phase=rng.uniform(0, 6.28, 8), beat=1.7) for s in (-1, 1)]
    t = tt(d)
    o = np.stack(x) * np.minimum(1, t / .0004)
    fb = BANDS[:, None]
    lv = np.exp(-.5 * (np.log2(fb / 1500) / 1.3) ** 2)
    nz = bandnoise(d, lambda tc: lv * np.exp(-tc / .008) * 1.1, rng)
    n = min(o.shape[1], nz.shape[1])
    return (o[:, :n] * .55 + nz[:, :n]) * v


def sword(rng=None, d=4.5):
    """steel planted in stone: a long, slightly beating ring"""
    r = np.array([1, 1.004, 2.41, 3.93, 5.6, 8.1])
    a = np.array([1, .7, .55, .22, .10, .04])
    q = np.array([4.2, 3.9, 2.8, 1.7, 1.0, .6])
    x = [modal(987.77 * r * (1 + s * .0004), a, q, d, phase=rng.uniform(0, 6.28, 6), beat=2.6) for s in (-1, 1)]
    t = tt(d)
    shiver = 1 + .35 * np.sin(2 * np.pi * 11 * t) * np.exp(-t / .5)          # the blade quivers, then settles
    return np.stack(x) * (np.minimum(1, t / .0008) * np.minimum(1, (d - t) / .5) * shiver).astype(np.float32) * .7


def timp(m, v=1, rng=None, d=2.2):
    f0 = hz(m)
    spot = np.exp(np.array([.10, .28, .32, .38, .42, .45]) * np.clip(rng.standard_normal(6), -1.8, 1.8))     # where the stick lands
    x = modal(f0 * np.array([1, 1.505, 1.99, 2.44, 2.9, 3.4]) * (1 + .0015 * rng.standard_normal()), np.array([1, .62, .36, .2, .12, .07]) * (.5 + .5 * v) * spot,
              np.array([1.9, 1.3, .9, .6, .45, .3]), d, drop=.03, drop_t=.05)
    t = tt(d)
    o = int(rng.integers(0, BN - len(t)))
    x += BANK[3:7, 0, o:o + len(t)].sum(0) * np.exp(-t / .02) * .13 * (.4 + .6 * v)
    return stereo(x * np.minimum(1, t / .0015) * np.minimum(1, (d - t) / .2), .3) * v ** 1.3


def timp_roll(m, t0, t1, v0, v1, pw=1.6, g=1.0, rate=15):
    n = int((t1 - t0) * rate)
    g0 = R()
    for i in range(n):
        x = i / n
        play('drum', t0 + (i + .18 * g0.standard_normal() * (i > 0)) / rate, g * .42, timp, m,
             float(np.clip((v0 + (v1 - v0) * x ** pw) * (1 + .12 * g0.standard_normal()) * (1.05 if i % 2 else .93), .02, 1.2)))      # two hands, never equal


def harp(m, v=.5, d=2.6, rng=None, pan=0.0):
    f0 = hz(m)
    k = np.arange(1, 15)
    f = f0 * k
    ok = f < 8000
    f, k = f[ok], k[ok]
    a = np.abs(np.sin(np.pi * k * (.36 + .02 * rng.uniform(-1, 1)))) / k ** (1.45 + 1.1 * max(0, 1 - v))     # softer is darker, no two plucks at one spot
    x = modal(f, a, 2.9 * (f0 / 300) ** -.4 / (1 + .5 * (k - 1)), d, phase=rng.uniform(0, 6.28, len(k)))
    t = tt(d)
    return stereo(x * np.minimum(1, t / .0015) * np.minimum(1, (d - t) / .3) * v, pan)


# ---------------------------------------------------------------------------------------- the drumline, the men, the iron
def snare_hit(hard, rng):
    """field drum: a deep shell, a tight head, gut wires that answer a millisecond later"""
    d = .46
    t = tt(d)
    n = len(t)
    k = 1 + .025 * rng.standard_normal()
    x = modal(np.array([172, 287, 391, 512, 655]) * k, np.array([1, .62, .42, .26, .18]) * np.exp(.12 * rng.standard_normal(5)),
              np.array([.19, .13, .10, .08, .06]), d, drop=.10 + .16 * hard, drop_t=.011)
    mix = lambda lo, hi: BANK[lo:hi, 0, (o := int(rng.integers(0, BN - n))):o + n].sum(0) / (hi - lo) ** .5
    wire = (.80 * np.exp(-t / (.026 + .030 * hard)) + .20 * np.exp(-t / .105)) * np.minimum(1, t / .0011) * (1 + .4 * np.sin(2 * np.pi * 344 * k * t))
    y = .85 * x + mix(8, 13) * wire * (.38 + .24 * hard)
    y += mix(6, 11) * np.exp(-t / .0036) * (.15 + .75 * hard)
    y += mix(10, 13) * np.exp(-t / .0011) * (.10 + .35 * hard)
    return (np.tanh(1.25 * y) * np.minimum(1, t / .0004) * np.minimum(1, (d - t) / .05)).astype(np.float32)


def make_snares():
    return {(h, i): snare_hit(h, np.random.default_rng(3100 + 37 * i + h)) for h in (0, 1) for i in range(12)}


def snare(t, v=1.0, crew=1, g=1.0, stem='snr', tight=.0045):
    """crew drummers strike together: the leader exactly on the grid, the line a few ms behind and across the field"""
    r = R()

    def f(rng):
        h = float(np.clip(v, 0, 1)) ** 1.4
        o = np.zeros((2, int(.50 * SR)), np.float32)
        for j in range(crew):
            a, b = SNR[0, int(rng.integers(12))], SNR[1, int(rng.integers(12))]
            x = (a * (1 - h) + b * h) * (1 if j == 0 else .62 * rng.uniform(.8, 1.15))
            i = 0 if j == 0 else int(min(.018, abs(rng.normal(.003, tight))) * SR)
            l, q = pan_g(0 if j == 0 else (-1) ** j * (.25 + .65 * j / crew))
            o[0, i:i + len(x)] += x * np.float32(l)
            o[1, i:i + len(x)] += x * np.float32(q)
        return o * 1.414 / crew ** .42
    if abs(t * 2 - round(t * 2)) > 1e-6:
        t += .0016 * float(np.clip(r.standard_normal(), -1.6, 1.6))
        v = v * (1 + .07 * float(np.clip(r.standard_normal(), -1.6, 1.6)))
    play(stem, t, g * v ** 1.35, f)


# one bar of the cadence, in sixteenths: accents, taps, and the diddles that make it roll
CADENCE = [(0, 1), (1, .34), (2, .40), (3, .32), (3.5, .34), (4, .88), (5, .34), (6, .74), (7, .32), (7.5, .34),
           (8, .96), (9, .34), (9.5, .36), (10, .40), (10.5, .42), (11, .44), (11.5, .47), (12, .92), (13, .36), (14, .80), (15, .50)]
STREET = [(0, 1), (2, .42), (3, .5), (4, .85), (6, .5), (7, .42), (8, .95), (10, .5), (11, .55), (12, .88), (13, .42), (14, .7), (15, .5)]


def cadence(t0, t1, v0, v1, crew, pat=CADENCE, g=1.0, stem='snr', skip=()):
    """the marching cadence from t0 to t1, swelling v0 -> v1. crew may be a function of time"""
    b = 0
    while t0 // 2 * 2 + b * 2 < t1:
        for p, a in pat:
            t = t0 // 2 * 2 + b * 2 + p * .125
            if t < t0 - 1e-6 or t >= t1 - 1e-6 or any(abs(t - s) < .01 for s in skip):
                continue
            v = v0 + (v1 - v0) * (t - t0) / (t1 - t0)
            snare(t, a * v, crew(t) if callable(crew) else crew, g, stem)
        b += 1


def snare_roll(t0, t1, v0, v1, crew=3, g=1.0, pw=1.6, stem='snr'):
    n = int(round((t1 - t0) * 24))
    for i in range(n):
        x = i / n
        snare(t0 + (t1 - t0) * x, (v0 + (v1 - v0) * x ** pw) * (1 if i % 2 else .92), crew, g, stem, .006)


def _shout(m, d, P, rng):
    """one syllable from the chest of many men: no two on the same pitch, everyone on the same instant"""
    J = J_of(d)

    def env(t):
        return np.clip(t / .008, 0, 1) * np.exp(-np.maximum(t - .11, 0) / .075) * np.clip((d - t) / .06, 0, 1)
    o = ens('vox', m, J, env, lambda t: 1.95 - .9 * np.clip(t / d, 0, 1), P, rng, det=170, vib=0, jit=35, shim=.22, onset=.020, width=.95,
            bend=lambda t: -420 * np.exp(-t / .022) - 620 * np.clip((t - .09) / .30, 0, 1))
    h = air_slice('breath', J * CB, rng) * up(env(tc_of(J)) * .30 + .5 * np.exp(-tc_of(J) / .025))
    return np.tanh(1.5 * (o + h)) * .8


def shout(t, v=1.0, P=20):
    for m, w in (('G2', .9), ('C3', 1.0), ('F3', .55)):
        play('chMa', t, .33 * v * w, _shout, m, .52, P)


def bowed(m, d, dyn, rng=None, pan=0.0, cold=1.0):
    """a bow drawn along an iron bar: free-bar partials (1 : 2.76 : 5.40 : 8.93) that shimmer against each other"""
    J = J_of(d)
    tc = tc_of(J)
    e = curve(*dyn)(tc)
    t = np.arange(J * CB, dtype=np.float32) / SR
    f0 = hz(m)
    r, a = np.array([1, 2.756, 5.404, 8.933]), np.array([1, .34 * cold, .15 * cold, .06 * cold])
    o = np.zeros((2, J * CB), np.float32)
    for c in (0, 1):
        for ri, ai in zip(r, a):
            if f0 * ri > 12000:
                continue
            w = e ** (1 + .25 * np.log2(ri)) * (1 + .35 * wob(rng, 1, J, 2.2)[0]) * ai
            o[c] += up(w) * np.sin(2 * np.pi * f0 * ri * (1 + (c - .5) * .0011) * t + rng.uniform(0, 6.28))
    l, q = pan_g(pan)
    o += air_slice('bow', J * CB, rng) * up(e) * .035
    return np.stack([o[0] * np.float32(l), o[1] * np.float32(q)]) * 1.2


def iron_hit(m, v=1, d=4.0, rng=None):
    """a struck iron bar in the orchestra, dark and tuned to the chord"""
    r = np.array([.5, 1, 1.99, 2.756, 4.02, 5.404, 7.1, 8.93])
    a = np.array([.35, 1, .45, .60, .25, .30, .14, .10])
    q = np.array([3.2, 3.8, 2.2, 2.4, 1.3, 1.1, .6, .45])
    x = [modal(hz(m) * r * (1 + s * .0006), a, q, d, phase=rng.uniform(0, 6.28, 8), beat=1.3) for s in (-1, 1)]
    t = tt(d)
    return np.stack(x) * (np.minimum(1, t / .0006) * np.minimum(1, (d - t) / .5) * v).astype(np.float32)


def subtone(m, d, dyn, rng=None):
    """drone: a sine you feel and two soft octaves you can hear on a phone"""
    J = J_of(d)
    e = up(curve(*dyn)(tc_of(J)))
    t = np.arange(J * CB, dtype=np.float32) / SR
    f = hz(m)
    b = .5 + .5 * np.sin(2 * np.pi * .21 * t)
    x = np.sin(2 * np.pi * f * t) + .42 * np.sin(2 * np.pi * 2.003 * f * t + .7) * (.6 + .4 * b) + .15 * np.sin(2 * np.pi * 3.001 * f * t) * (1 - .5 * b) \
        + .07 * np.sin(2 * np.pi * 4.004 * f * t + 1)
    return stereo(x * e, 0)


# ---------------------------------------------------------------------------------------- section calls
def grind(t, m, v=1.0, d=.10, g=1.0, fifth=True):
    """low strings dug into the string and overdriven: root, fifth, octave through the amplifier, basses clean below"""
    m = M(m)
    for k, w in ((0, 1.0), (7, .62 if fifth else 0), (12, .70)):
        if w:
            play('dist', t, .150 * v * g * w, st_short, 'vc', m + k, min(1, .55 + .45 * v), d, P=3, ring=.055 + .4 * max(0, d - .10))
    play('strS', t, .120 * v * g, st_short, 'cb', m if m >= 28 else m + 12, .9, d, P=4, ring=.075)


def grind_long(t, m, d, v=1.0, dyn=None, fifth=True, trem=0, rel=.25):
    m = M(m)
    for k, w in ((0, 1.0), (7, .62 if fifth else 0), (12, .7)):
        if w:
            play('dist', t, .085 * v * w, st_long, 'vc', m + k, d, P=4, dyn=dyn or [(0, 0), (.03, .95), (.35, .75), (d, .55)], vib=4, trem=trem, rel=rel)
    play('strL', t, .075 * v, st_long, 'cb', m if m >= 28 else m + 12, d, P=6, dyn=dyn or [(0, 0), (.03, .95), (.35, .75), (d, .55)], vib=4, trem=trem, rel=rel)


def wall(t, root, d, v=1.0, shape='sfz', third=None, top=0, rel=.35, flutter=0, dyn=None):
    """low brass in fifths. third: semitones, or None for bare iron. top adds horns above"""
    r = M(root)
    v1 = float(np.clip(.45 + .55 * v, 0, 1))
    notes = [('tuba', r, 1.0), ('bone', r + 12, 1.0), ('bone', r + 19, .82), ('bone', r + 24, .72)]
    if third is not None:
        notes.append(('horn', r + 24 + third, .60))
    if top >= 1:
        notes += [('horn', r + 31, .62), ('horn', r + 36, .66)]
    if top >= 2:
        notes += [('horn', r + 36 + (third or 7), .6), ('tpt', r + 43, .34), ('tpt', r + 48, .34)]
    for k, m, w in notes:
        play('brass', t, .100 * v * w, brass, k, m, d, v1, shape, P=5, width=.55, rel=rel, flutter=flutter, vib=0 if shape in ('stab', 'sfz') else 4, dyn=dyn)


# the motto, two bars: DUM da-da DUM DUM | DUM da-da DUUUM.   (offset, length, semitones above the root E)
MOTTO = [(0, .5, 0), (.5, .25, 0), (.75, .25, 0), (1.0, .5, 3), (1.5, .5, 2)]
MOTTO2 = [(0, .5, 0), (.5, .25, -2), (.75, .25, 0), (1.0, 1.0, 7)]


# ---------------------------------------------------------------------------------------- THE SCORE
def compose():
    war = lambda t, v, g=1.0: (drum('gran', t, v, .40 * g), drum('war', t, v, .32 * g))

    # ---- 0-4  THE SPARK ---------------------------------------------------------------
    play('sub', 0, .095, subtone, 'E1', 4.3, [(0, .22), (.9, .60), (1.95, .50), (2.05, .95), (3.2, 1), (3.95, 1), (4.2, 0)])
    play('metal', 0, .016, bowed, 'B3', 2.3, [(0, .15), (1.0, .7), (1.9, 1), (2.0, .3), (2.3, 0)], pan=-.35)
    play('metal', .7, .010, bowed, 'E5', 1.6, [(0, 0), (.9, .8), (1.25, 1), (1.32, .3), (1.6, 0)], pan=.4, cold=1.5)
    play('strL', 0, .040, st_long, 'cb', 'E2', 3.9, P=6, dyn=[(0, .10), (1.2, .38), (2, .42), (3, .78), (3.9, 1)], bow=.10, vib=5, rel=.15)
    drum('gran', 2.0, .85, .30)
    play('metal', 2.0, .060, iron_hit, 'E3', 1, 5.0)
    play('metal', 2.0, .022, iron_hit, 'B4', 1, 3.5)
    play('sub', 2.0, .16, boom, 2.2, 78, 41.2, noise=.5)
    grind_long(2.05, 'E2', 1.85, .42, dyn=[(0, 0), (.4, .18), (1.2, .45), (1.85, 1)], trem=11, rel=.05)
    for m, v in (('B3', .8), ('E4', .7), ('F#4', .5)):   # orange running out through the channels
        play('strL', 2.05, .030 * v, st_long, 'va', m, 1.85, P=7, dyn=[(0, 0), (.5, .35), (1.85, 1)], rel=.08, vib=8)
    drum('war', 3.0, .35, .22)                           # someone is already waiting out there
    drum('war', 3.5, .42, .22)
    drum('war', 3.75, .38, .20)

    # ---- 4-8  THE WALL: eight identical blows, the harmony closes in ------------------------
    step = ['E1', 'E1', 'E1', 'E1', 'F1', 'F1', 'E1', 'Bb1']
    for i, r in enumerate(step):
        t = 4 + i * .5
        v = (1.0, .80, .86, .84, 1.0, .92, 1.0, 1.08)[i]
        wall(t, r, .36, .95 * v, 'sfz', rel=.14, flutter=26)
        grind(t, M(r) + 12, 1.0 * v, .26, 1.15, fifth=i != 7)
        play('sub', t, .24 * v, boom, 1.0, 82, hz(r) if r != 'Bb1' else 41.2, noise=.4)
        war(t, .92 * v, .95)
        if i >= 4:
            drum('tenor', t + .25, .40 + .05 * i, .20, -.3)
        if i >= 6:
            drum('tenor', t + .375, .55 + .04 * i, .20, .3)
    for t, r, d in ((4.0, 'E1', 1.96), (6.0, 'F1', .97), (7.0, 'E1', .9)):   # what the blows leave hanging
        for k, w in ((12, 1), (19, .6)):
            play('brass', t, .044 * w, brass, 'bone', M(r) + k, d, .6, 'sfz', P=5, width=.8, flutter=22, vib=0, rel=.1)
    play('sub', 4, .050, subtone, 'E1', 5.0, [(0, .8), (2, .8), (4.85, 1.0), (4.93, 0), (5.0, 0)])
    for sec, m in (('va', 'B4'), ('vn2', 'C5'), ('vn1', 'F5')):               # the concrete leans over
        play('strL', 6.0, .036, st_long, sec, m, 2.90, P=7, trem=13, rel=.04, dyn=[(0, 0), (.9, .30), (2, .55), (2.90, 1)],
             bend=curve((0, 0), (2.0, 0), (2.9, 200)), vib=0)

    # ---- 8-9  THE CRACKS ----------------------------------------------------------------
    play('sub', 8.0, .20, boom, .9, 74, 41.2, noise=.6)
    war(8.0, .85, .8)
    for t, v in ((8.25, .55), (8.5, .68), (8.75, .85)):
        drum('war', t, v, .30)
    for i in range(14):                                  # tenors run away with it
        x = i / 14
        drum('tenor', 8.5 + .40 * x ** .82, .35 + .55 * x, .17, (-1) ** i * .4)
    for m, v in (('E2', 1), ('F2', .8), ('B2', .6)):
        play('brass', 8.02, .080 * v, brass, 'bone', m, .87, 1, 'swell', P=5, flutter=24, rel=.03, bend=curve((0, 0), (.87, 120)))

    # ---- 9-12  THE BREAK, then a man standing in the light ------------------------------------
    play('sub', 9.0, .52, boom, 2.6, 130, 41.2, noise=1.0, tau=.20)
    war(9.0, 1.0, 1.35)
    drum('tenor', 9.0, 1, .26)
    play('fx', 9.0, .17, crash, 2.3, .72)
    fall = [(0, 0), (.02, .95), (.12, 1), (.7, .60), (1.5, .24), (2.0, .06)]
    for k, m, v in (('tuba', 'E1', 1), ('bone', 'E2', 1), ('bone', 'B2', .85), ('bone', 'F3', .55), ('bone', 'E3', .8), ('horn', 'B3', .6)):
        play('brass', 9.0, .105 * v, brass, k, m, 2.0, 1, P=6, width=.8, rel=.3, vib=0, dyn=fall, flutter=20)
    grind_long(9.0, 'E2', 2.0, 1.15, dyn=fall)
    for sec, m, v in (('va', 'E4', .8), ('vn2', 'B4', .8), ('vn1', 'F#5', .7), ('vn1', 'B5', .45)):       # open and clean: nothing in the way any more
        play('strL', 10.0, .034 * v, st_long, sec, m, 1.65, P=8, dyn=[(0, 0), (.6, .65), (1.05, 1), (1.65, .12)], rel=.15, vib=8)
    play('brass', 10.25, .040, brass, 'horn', 'B3', 1.3, .6, P=5, dyn=[(0, 0), (.45, .8), (.8, 1), (1.3, .1)], rel=.15, pan=-.2)

    # ---- 12-14  THE VOID --------------------------------------------------------------
    play('metal', 11.7, .0052, bowed, 'E4', 2.15, [(0, 0), (.7, .8), (1.5, 1), (2.0, .25), (2.15, 0)], pan=.3)
    play('metal', 12.1, .0036, bowed, 'F4', 1.7, [(0, 0), (.7, .8), (1.2, 1), (1.6, .2), (1.7, 0)], pan=-.4)
    play('sub', 11.8, .012, subtone, 'E1', 2.1, [(0, 0), (.6, 1), (1.5, 1), (1.95, .2), (2.1, 0)])
    drum('gran', 12.5, .30, .055)

    # ---- 14  ONE DECISION -------------------------------------------------------------
    play('sub', 14.0, .68, boom, 4.4, 125, 41.2, noise=1.1, tau=.13)
    war(14.0, 1.0, 1.6)
    play('drum', 14.0, .40, timp, 'E2', 1.0)
    play('fx', 14.0, .12, crash, 2.8, .72)
    wall(14.0, 'E1', 1.25, 1.35, rel=.7)
    grind_long(14.0, 'E2', 1.5, 1.2, dyn=[(0, 0), (.03, 1), (.4, .7), (1.5, .30)], rel=.4)
    play('metal', 14.0, .075, iron_hit, 'E3', 1, 5.0)
    for t, v in ((15.0, .50), (15.5, .42), (15.75, .42)):                         # the motto, first heard as three drum strokes
        drum('war', t, v, .30)
        drum('gran', t, v * .9, .22)

    # ---- 16-21  THE ARMY: one drummer, then a line, then a field ---------------------------------
    crew = lambda t: 1 if t < 17 else 2 if t < 18 else 4 if t < 19 else 7 if t < 20 else 11
    cadence(16.0, 20.76, .34, 1.0, crew, g=.40)
    drum('gran', 16.0, .55, .26)
    for i in range(9):                                   # every rank that arrives is a drum
        t, x = 16.5 + i * .5, i / 8
        drum('gran', t, .55 + .45 * x, .26 + .20 * x)
        drum('war', t, .50 + .48 * x, .22 + .18 * x)
        if i >= 3:
            for o, a in ((.25, .62), (.375, .70)):
                if t + o < 20.76:
                    drum('tenor', t + o, (.45 + .45 * x) * a / .7, .15 + .07 * x, (-1) ** i * .35)
    for t0, mot, v, amp in ((16, MOTTO, .42, 0), (18, MOTTO2, .66, 1), (20, [(0, .25, 3), (.25, .25, 3), (.5, .25, 5), (.75, .22, 7)], .92, 2)):
        for o, d, k in mot:                              # low strings under it: plucked and dry, then dug in, then overdriven
            m = 40 + (k if k < 6 or t0 == 20 else k - 12)
            if amp:
                grind(t0 + o, m, v, min(.34, d * .7), .8 + .2 * amp)
            else:
                play('strS', t0 + o, .125 * v, st_short, 'cb', m, .8, .16, P=5, ring=.09)
                play('strS', t0 + o, .120 * v, st_short, 'vc', m, .7, .14, P=5, ring=.07)
            if t0 >= 18:
                for kd, q, w in (('tuba', m - 12, .8), ('bone', m, 1.0), ('bone', m + 7, .6 if t0 > 18 else 0)):
                    if w:
                        play('brass', t0 + o, .082 * v * w, brass, kd, q, d * .82, .4 + .55 * v, 'sus' if d > .3 else 'stab', P=5, width=.45, rel=.10, vib=0)
    play('sub', 16, .038, subtone, 'E1', 4.9, [(0, .3), (2, .55), (4.7, 1.0), (4.78, 0), (4.9, 0)])
    for sec, m, v in (('va', 'E4', .8), ('va', 'B3', .8), ('vn2', 'G4', .7), ('vn1', 'B4', .7)):       # one long breath in behind the ranks
        play('strL', 18.0, .050 * v, st_long, sec, m, 2.74, P=8, dyn=[(0, 0), (1.0, .35), (2.0, .68), (2.74, 1)], rel=.05, vib=6, trem=9)
    snare_roll(20.5, 20.80, .35, .95, 7, .26)

    # ---- 21-22  EVERYONE --------------------------------------------------------------------
    play('sub', 21.0, .50, boom, 2.0, 115, 32.7, noise=.9)
    war(21.0, 1.0, 1.55)
    drum('tenor', 21.0, 1, .28)
    snare(21.0, 1.0, 11, .50)
    play('drum', 21.0, .32, timp, 'C2', 1.0)
    play('fx', 21.0, .15, crash, 2.0, .9)
    wall(21.0, 'C1', .92, 1.25, 'sus', third=4, top=2, rel=.35)
    grind_long(21.0, 'C2', .9, 1.0)
    for sec, m, v in (('va', 'G4', .8), ('vn2', 'C5', .8), ('vn1', 'E5', 1), ('vn1', 'G5', .6)):
        play('strL', 21.0, .060 * v, st_long, sec, m, .92, dyn=[(0, 0), (.03, 1), (.5, .85), (.92, .6)], rel=.25, P=9)
    shout(21.0, 1.0, 24)
    for t, v in ((21.5, .80), (21.75, .72)):
        war(t, v, .72)
        snare(t, v, 9, .30)

    # ---- 22-26  THE FORGE: palm-muted, breathing between two hammer blows ---------------------------
    play('sub', 22, .034, subtone, 'E1', 3.05, [(0, .4), (.3, 1), (2.7, 1), (3.0, .2), (3.05, 0)])
    for t0, mot, v in ((22, MOTTO, .40), (24, MOTTO2, .50)):
        for o, d, k in mot:
            if t0 + o in (23.0, 25.0):
                continue
            if t0 == 24 and o > 1:
                continue
            grind(t0 + o, 40 + k, v, .09, .95)
            drum('tenor', t0 + o, v * .9, .13, .3)
    for i in range(32):                                  # sticks on the rim of the shell, very small
        t = 22 + i * .125
        if min(abs(t - 23), abs(t - 25)) > .13 and i % 4 in (0, 2, 3):
            snare(t, (.30, 0, .20, .16)[i % 4], 1, .17)
    for t, r, th, v in ((23.0, 'E1', None, 1.0), (25.0, 'C1', 4, 1.08)):
        play('sub', t, .42 * v, boom, 1.8, 112, hz(r), noise=.8)
        war(t, 1.0, 1.15 * v)
        play('metal', t, .15 * v, anvil)
        wall(t, r, .62, 1.05 * v, third=th, rel=.4)
        grind_long(t, M(r) + 12, .7, .85 * v, rel=.3)
    choir(['E2', 'B2'], 23.06, 1.75, .030, vowel=.05, dyn=[(0, 0), (.5, .7), (1.2, 1), (1.75, .4)], rel=.15)
    choir(['C3', 'G3', 'E4', 'G4'], 25.05, .95, .062, vowel=.25, dyn=[(0, 0), (.25, .75), (.6, 1), (.95, .8)], rel=.45)     # trust God: the first warm chord in the film
    for m, v in (('E4', .8), ('G4', .7), ('C5', .5)):
        play('strL', 25.05, .036 * v, st_long, 'va' if m == 'E4' else 'vn2', m, .95, P=8, dyn=[(0, 0), (.3, .7), (.95, .9)], rel=.35, vib=12)

    # ---- 26-30  THE ARMOR: a horn carries the motto up --------------------------------------------
    gallop = [(0, 1), (.25, .55), (.375, .62)]
    roots = [(26, 1, 'A1'), (27, 1, 'G1'), (28, 1, 'E1'), (29, .5, 'E1'), (29.5, .5, 'D2')]
    for a, d, r in roots:
        for b in range(int(d * 2)):
            for o, w in gallop:
                t = a + b * .5 + o
                if abs(t - 28) < .3 and t < 28:
                    continue                                                      # the blade is falling: hold still
                k = (t - 26) / 4
                q = M(r) if M(r) >= 38 else M(r) + 12
                grind(t, q, (.50 + .32 * k) * w, .09, .85)
        play('sub', a, .040, subtone, M(r) if M(r) < 34 else M(r) - 12, d + .1, [(0, 0), (.06, 1), (d, .9), (d + .1, 0)])
    cadence(26.0, 27.72, .42, .50, 2, STREET, .30)
    cadence(28.5, 30.0, .55, .95, 5, CADENCE, .34)
    for t, v in ((26, .72), (27, .60), (27.5, .45), (28.5, .60), (29, .78), (29.25, .55), (29.5, .82), (29.75, .80), (29.875, .86)):
        war(t, v, .66)
    horn = [(26.0, .5, 'A3'), (26.5, .25, 'A3'), (26.75, .25, 'A3'), (27.0, .5, 'C4'), (27.5, .30, 'B3'), (28.02, 1.0, 'E4'), (29.0, .5, 'G4'), (29.5, .5, 'F#4')]
    for t, d, m in horn:
        v = .72 + .06 * (t - 26)
        play('brass', t, .175 * v, brass, 'horn', m, d - .02, min(1, v), 'sus', P=6, pan=-.2, width=.4, rel=.16, vib=5)
        if t >= 28:
            play('brass', t, .080 * v, brass, 'bone', M(m) - 12, d - .02, min(1, v), 'sus', P=5, pan=.25, width=.3, rel=.16)
            play('strL', t, .050 * v, st_long, 'vc', M(m) - 12, d, att=.10, rel=.2, P=8, vib=16)
    for a, d, ch in ((26, .98, ('A2', 'E3', 'C4')), (27, .75, ('G2', 'D3', 'B3')), (28.05, .95, ('E3', 'B3', 'G4')), (29, .98, ('G3', 'D4', 'B4'))):
        for sec, m in zip(('vc', 'va', 'vn2'), ch):
            play('strL', a, .036, st_long, sec, m, d, att=.2, rel=.2, vib=9)
    play('sub', 28.0, .34, boom, 1.8, 98, 41.2, noise=.8)                            # 28.0 the sword
    war(28.0, 1.0, 1.05)
    play('metal', 28.0, .060, sword)
    wall(28.0, 'E1', .70, .85, rel=.5)
    play('fx', 29.0, .060, crash, .4, .9, swell=.98)

    # ---- 30-34  THE MARCH: everything the line has got ----------------------------------------------
    prog = [(30, 1, 'E1', 3), (31, .5, 'G1', 4), (31.5, .5, 'D2', 4), (32, 1, 'A1', 3), (33, .5, 'C2', 4), (33.5, .5, 'B1', 4)]
    for a, d, r, th in prog:
        rm = M(r)
        q = rm if rm >= 33 else rm + 12
        k = (a - 30) / 4
        for i in range(int(d * 8)):                      # sixteenths, the gallop accented inside them
            t = a + i * .125
            w = (1, .42, .72, .78)[i % 4]
            grind(t, q, (.92 + .16 * k) * w, .075, .92)
            up_ = q + 24 + (0, 7, 12, 7, 0, 7, 12 + th, 7)[i % 8]
            play('strS', t, .080 * w * (1 + .2 * k), st_short, 'va', up_ if up_ < 74 else up_ - 12, .75)
            if a >= 32:
                play('strS', t, .072 * w, st_short, 'vn2', up_ + 12 if up_ < 70 else up_, .8)
        play('sub', a, .052, subtone, rm if rm < 34 else rm - 12, d + .06, [(0, 0), (.04, 1), (d, .95), (d + .06, 0)])
        choir([q, q + 7, q + 12], a - .04, d, .052 + .014 * k, vowel=.8, att=.12, rel=.2)
        wall(a, r if rm < 34 else rm - 12, d - .06, .60 + .12 * k, 'sus', third=th, rel=.14)
        for sec, m, w in (('va', q + 24 + th, .8), ('vn2', q + 31, .8), ('vn1', q + 36, .7)):
            play('strL', a, .040 * w, st_long, sec, m, d, att=.06, rel=.15, vib=14, trem=0)
    line = [(30.0, .5, 'E4'), (30.5, .25, 'E4'), (30.75, .25, 'E4'), (31.0, .5, 'G4'), (31.5, .5, 'F#4'),
            (32.0, .5, 'A4'), (32.5, .25, 'A4'), (32.75, .25, 'A4'), (33.0, .5, 'C5'), (33.5, .48, 'B4')]
    for t, d, m in line:                                 # the motto in unison, three octaves of brass
        v = .88 + .035 * (t - 30)
        for kd, k, w, p in (('horn', 0, .150, -.3), ('bone', -12, .125, .3), ('tpt', 0, .060 if t >= 32 else .034, .05)):
            play('brass', t, w * v, brass, kd, M(m) + k, d - .03, min(1, v), 'sus' if d > .3 else 'stab', P=6, pan=p, width=.35, rel=.11, vib=5)
        for sec, k, w in (('vn1', 12, .052), ('vn2', 0, .046)):
            if t >= 31:
                play('strL', t, w * v, st_long, sec, M(m) + k, d - .02, att=.05, rel=.14, P=9, vib=16)
    cadence(30.0, 33.97, .90, 1.0, 9, CADENCE, .40)
    for bar in (30, 32):
        for o, v in ((0, 1), (.5, .78), (.75, .66), (1.0, .95), (1.5, .84), (1.75, .74)):
            war(bar + o, min(1, v * (1.0 if bar == 30 else 1.06)), .88)
        for i in range(16):
            if i % 4:
                drum('tenor', bar + i * .125, (0, .50, .66, .72)[i % 4] * (1 if bar == 30 else 1.1), .17, (-.45, -.15, .15, .45)[(i * 3) % 4])
    play('sub', 30.0, .36, boom, 1.4, 105, 41.2, noise=.8)
    play('fx', 30.0, .11, crash, 1.8, .95)
    play('fx', 32.0, .10, crash, 1.8, .95)
    play('drum', 30.0, .26, timp, 'E2', .95)
    play('drum', 32.0, .28, timp, 'A2', .95)
    shout(30.0, .62, 20)
    for t in (33.5, 33.625, 33.75, 33.875):
        war(t, .82 + (t - 33.5) * .4, .55)

    # ---- 34-38  THE KING: the drums stop. B resolves, but upward, into C -----------------------------------
    for sec, m, v in (('vc', 'B2', .7), ('va', 'F#3', .6), ('va', 'B3', .7), ('vn2', 'E4', .8), ('vn1', 'F#4', .7), ('vn1', 'B4', .6)):
        play('strL', 34.0, .050 * v, st_long, sec, m, .98, dyn=[(0, .30), (.3, .34), (.7, .60), (.98, .92)], rel=.14, vib=12)
    choir(['B2', 'F#3', 'B3'], 33.98, .98, .040, vowel=.1, dyn=[(0, .15), (.35, .4), (.98, 1)], rel=.15)
    play('fx', 34.05, .045, crash, .2, .85, swell=.92)
    play('sub', 35.0, .24, boom, 3.0, 74, 32.7, noise=.5)
    drum('gran', 35.0, .62, .26)
    play('drum', 35.0, .28, timp, 'C2', .8)
    play('fx', 35.0, .085, crash, 2.8, .85)
    play('metal', 35.0, .070, bell, 'C4', 5)             # the only church bell in the film, once, far off
    op, on, cl = [(0, 0), (.05, .55), (.25, .92), (.6, 1), (1.0, .88)], [(0, .30), (.12, .85), (.5, 1), (1.0, .85)], [(0, .30), (.15, .80), (.45, .85), (.8, .50), (1.0, .30)]
    for t, dy, root, low, mid, hi in ((35.0, op, 'C2', ('C3', 'G3'), ('E4', 'G4'), ('D5', 'E5')), (36.0, on, 'B1', ('G2', 'D3'), ('D4', 'G4'), ('B4', 'G5')),
                                      (37.0, cl, 'D2', ('D3', 'A3'), ('G4', 'A4'), ('D5', 'F#5'))):
        rel = 1.0 if t == 37 else .22
        play('sub', t, .042, subtone, M(root) - 12 if M(root) > 35 else root, 1.05, [(0, 0), (.1, 1), (1.0, .85), (1.05, 0)])
        play('strL', t, .070, st_long, 'cb', root, 1.0, dyn=dy, rel=rel, vib=10)
        for ms, secs, w in ((low, ('vc', 'vc'), .85), (mid, ('va', 'vn2'), .85), (hi, ('vn2', 'vn1'), .85)):
            for m, sec in zip(ms, secs):
                play('strL', t, .072 * w, st_long, sec, m, 1.0, dyn=dy, rel=rel, vib=20, P=10)
        for kd, m, w in (('tuba', root, .55), ('bone', low[0], .55), ('horn', low[1], .75), ('horn', mid[0], .85), ('horn', mid[1], .7)):
            play('brass', t, .068 * w, brass, kd, m, 1.0, .60, P=5, width=.55, dyn=dy, rel=rel, vib=5)
        choir([low[0], low[1]], t, 1.0, .066, vowel=.55, dyn=dy, rel=rel)
        choir([mid[0], mid[1], hi[0]], t, 1.0, .044, vowel=.55, dyn=dy, rel=rel)
    for t, d, m in ((35.0, 1.0, 'E4'), (36.0, .5, 'G4'), (36.5, .5, 'F#4'), (37.0, 1.0, 'D4')):         # the motto, slowed until it sings
        play('brass', t, .115, brass, 'horn', m, d, .70, 'soft', P=7, pan=-.2, width=.4, rel=.35, vib=8)
        play('strL', t, .060, st_long, 'vc', m, d, att=.12, rel=.35, P=8, vib=22)
    for i, m in enumerate(('C4', 'G4', 'D5', 'E5', 'B3', 'G4', 'D5', 'G5', 'D4', 'A4', 'D5', 'F#5')):
        play('keys', 35.0 + i * .25 + .005 * HAND.uniform(-1, 1) * (i > 0), .050, harp, m, float((.9 if i % 4 == 0 else .68) * HAND.uniform(.9, 1.05)), pan=-.3 + .05 * i)

    # ---- 38-44  THE TAGS: one cello, cold light, the line drumming somewhere far behind ----------------------
    for t, d, ch in ((38, 2, ('E2', 'B2', 'F#3', 'G3')), (40, 2, ('C2', 'G2', 'E3', 'B3')), (42, 1.45, ('A2', 'E3', 'F#3', 'C4'))):
        for sec, m, v in zip(('cb', 'vc', 'va', 'va'), ch, (.9, .7, .6, .5)):
            play('strL', t - .08, .016 * v, st_long, sec, m, d + .08, att=.7, rel=.6, vib=7, P=7)
        play('sub', t, .016, subtone, M(ch[0]) - 12 if M(ch[0]) > 38 else ch[0], d + .3, [(0, 0), (.4, 1), (d - .1, .8), (d + .3, 0)])
        for i, m in enumerate(ch[1:]):
            play('keys', t + i * .25, .060, harp, m, .60 - .1 * i, 3.0, pan=.25 - .2 * i)
    for t, d, m, v in ((38.25, .75, 'B3', .70), (39.0, .95, 'E4', .85), (40.0, 1.0, 'G4', .95), (41.0, 1.0, 'F#4', 1.0), (42.0, .5, 'E4', .85), (42.5, .5, 'D4', .75), (43.0, .55, 'E4', .70)):
        play('strL', t, .058 * v, st_long, 'vc', m, d, v=.9, att=.10, rel=.16, P=2, vib=26, bow=.07)
    play('metal', 38.0, .0075, bowed, 'B5', 3.1, [(0, 0), (1.0, .6), (2.5, 1), (2.95, .6), (3.1, 0)], pan=.45, cold=.6)
    play('metal', 41.0, .034, bell, 'E7', 4.0, kind='high', pan=.25)                                     # the glint
    play('metal', 41.045, .016, bell, 'B6', 3.0, kind='high', pan=-.25)
    cadence(40.0, 43.5, .42, .50, 5, CADENCE, .20, 'far')
    for t in (40, 41, 42, 43):
        play('far', t, .16, timp, 'E2', .5)

    # ---- 44-50  MIND, BODY, SPIRIT --------------------------------------------------------------
    blows = [(44.0, 'A1', .92, None, 0), (46.0, 'E1', 1.02, 3, 1), (48.0, 'C1', 1.14, 4, 2)]
    for n_, (t, r, v, th, top) in enumerate(blows):
        play('sub', t, .56 * v, boom, 2.4, 120, hz(r) if r != 'A1' else 55.0, noise=1.0, tau=.11)
        war(t, 1.0, 1.45 * v)
        snare(t, 1.0, 5 + 4 * n_, .40 * v)
        play('drum', t, .36 * v, timp, M(r) + 12, 1.0)
        play('fx', t, .115 * v, crash, 2.0, .80 + .08 * n_)
        wall(t, r, 1.1, 1.18 * v, third=th, top=top, rel=.45)
        grind_long(t, M(r) + 12, 1.2, 1.0 * v, dyn=[(0, 0), (.03, 1), (.4, .66), (1.2, .30)])
        if n_ == 1:
            shout(t, .75, 18)
        if n_ == 2:
            shout(t, 1.0, 24)
            choir(['C3', 'G3', 'C4', 'E4', 'G4'], t, 1.6, .075, vowel=1, dyn=[(0, 0), (.05, .9), (.25, 1), (.9, .75), (1.6, .5)], rel=.4)
            for sec, m, w in (('va', 'E4', .8), ('vn2', 'G4', .8), ('vn2', 'C5', .8), ('vn1', 'E5', 1), ('vn1', 'G5', .8)):
                play('strL', t, .058 * w, st_long, sec, m, 1.7, dyn=[(0, 0), (.04, 1), (.5, .80), (1.7, .6)], rel=.25, P=9)
        elif n_ == 1:
            for sec, m, w in (('va', 'B3', .8), ('va', 'E4', .8), ('vn2', 'G4', .7)):
                play('strL', t, .046 * w, st_long, sec, m, 1.5, dyn=[(0, 0), (.04, 1), (.5, .6), (1.5, .3)], rel=.25, P=8)
        rt = {0: 45, 1: 40, 2: 48}[n_]                   # between the blows the line marches on, wider each time
        stop = t + (1.78, 1.72, 2.0)[n_]
        cadence(t + .5, stop, .66 + .12 * n_, .80 + .10 * n_, 3 + 4 * n_, STREET if n_ == 0 else CADENCE, .36)
        for i in range(4, 16):
            w = (1, .0, .6, .68)[i % 4]
            tq = t + i * .125
            if w and tq < stop:
                grind(tq, rt - (12 if rt > 45 else 0) if n_ < 2 or i < 12 else 38, (.70 + .11 * n_) * w, .085, .95)
                if n_ and i % 4:
                    drum('tenor', tq, (.42 + .16 * n_) * w / .64, .17, .4 if i % 4 == 2 else -.4)
        for o, w in (((.5, .55), (1.0, .70), (1.5, .60)) if n_ == 0 else ((.5, .62), (1.0, .80), (1.25, .5), (1.5, .72)) if n_ == 1 else ((.5, .7), (.75, .6), (1.0, .85), (1.25, .65), (1.5, .85), (1.75, .8), (1.875, .85))):
            war(t + o, w, .72)
    for t, d, m in ((49.0, .5, 'E4'), (49.5, .25, 'E4'), (49.75, .25, 'G4')):
        for kd, k, w in (('horn', 0, .15), ('bone', -12, .11)):
            play('brass', t, w, brass, kd, M(m) + k, d - .03, .95, 'sus' if d > .3 else 'stab', P=6, width=.5, rel=.10)

    # ---- 50-51  every man breathes in; then nothing ------------------------------------------------
    E = .75                                              # everything stops here, dead, and 51 falls into the hole
    snare_roll(50.0, 50.0 + E, .26, .92, 9, .33, 1.6)
    timp_roll('B1', 50.0, 50.0 + E, .25, .95, pw=1.4, g=.75, rate=15)
    dy = [(0, .25), (.3, .42), (E, 1)]
    for sec, m, v in (('vc', 'B2', 1), ('va', 'E4', .8), ('va', 'F#4', .8), ('vn2', 'B4', .8), ('vn1', 'E5', .7), ('vn1', 'F#5', .7)):
        play('strL', 50.0, .056 * v, st_long, sec, m, E, trem=14, dyn=dy, rel=.03, vib=0)
    grind_long(50.0, 'B1', E, .80, dyn=dy, trem=12, rel=.03)
    for m, v in (('B1', 1), ('B2', 1), ('F#3', .8), ('E4', .7), ('B4', .4)):
        play('brass', 50.0, .072 * v, brass, 'horn' if M(m) > 55 else 'bone', m, E, 1, P=5, rel=.03, dyn=dy)
    play('fx', 50.0, .10, crash, .04, .9, swell=E)
    play('metal', 50.72, .0060, bowed, 'E6', .28, [(0, 0), (.10, 1), (.20, .7), (.25, 0), (.28, 0)], cold=.5)       # a thread of light over the gap

    # ---- 51  THE NAME: bare iron. The third is withheld ----------------------------------------------
    T = 51.0
    play('sub', T, .70, boom, 4.4, 122, 41.2, noise=1.1, tau=.13)
    war(T, 1.0, 1.95)
    drum('tenor', T, 1, .30)
    snare(T, 1.0, 11, .50)
    play('drum', T, .48, timp, 'E2', 1.1)
    play('fx', T, .165, crash, 3.6, .92)
    play('metal', T, .11, iron_hit, 'E3', 1, 5.0)
    fin = [(0, 0), (.035, .9), (.16, 1), (.8, .88), (1.35, .60), (2.3, .47), (2.9, .20)]
    for kd, m, v in (('tuba', 'E1', 1), ('tuba', 'B1', .7), ('bone', 'E2', 1), ('bone', 'B2', .95), ('bone', 'E3', .95), ('horn', 'B3', .9), ('horn', 'E4', 1.0), ('horn', 'F#4', .5),
                     ('horn', 'B4', .7), ('tpt', 'E5', .50), ('tpt', 'B5', .26)):
        play('brass', T, .118 * v, brass, kd, m, 2.9, 1, P=6, width=.6, dyn=fin, rel=.7, vib=4)
    grind_long(T, 'E2', 2.6, 1.25, dyn=[(0, 0), (.03, 1), (.7, .72), (1.5, .42), (2.6, .12)], rel=.6)
    for sec, m, v in (('va', 'B3', .8), ('va', 'E4', .9), ('vn2', 'B4', .9), ('vn1', 'E5', .9), ('vn1', 'B5', .6)):
        play('strL', T, .070 * v, st_long, sec, m, 3.2, P=10, vib=14, rel=.9, dyn=[(0, 0), (.04, .9), (.3, 1), (1.2, .78), (2.2, .55), (3.2, .25)])
    choir(['E2', 'B2', 'E3', 'B3'], T, 2.8, .095, vowel=1, dyn=[(0, 0), (.05, .8), (.3, 1), (1.2, .75), (2.0, .5), (2.8, .2)], rel=.9)
    shout(T, 1.25, 28)
    play('sub', T, .055, subtone, 'E1', 4.2, [(0, 0), (.1, 1), (2, .75), (4.2, 0)])
    # 52.5 the light crosses the letters, and brings the G sharp with it
    bloom = [(0, 0), (.12, .60), (.55, 1), (1.4, .85), (2.2, .45)]
    for sec, m, v in (('va', 'G#4', .8), ('vn2', 'B4', .6), ('vn1', 'G#5', 1), ('vn1', 'E6', .5)):
        play('strL', 52.48, .060 * v, st_long, sec, m, 2.2, P=9, vib=16, rel=.8, dyn=bloom)
    choir(['G#3', 'E4'], 52.48, 2.2, .050, vowel=.35, dyn=bloom, rel=.8)
    play('brass', 52.5, .050, brass, 'horn', 'G#3', 2.0, .7, P=5, dyn=bloom, rel=.6, pan=-.2)
    for i, (m, v) in enumerate((('E6', 1), ('G#6', .8), ('B6', .6), ('E7', .4))):
        play('metal', 52.5 + .055 * i, .080 * v, bell, m, 3.4, kind='high', pan=(-.5, -.1, .25, .6)[i])
    for t, v in ((53.5, .50), (54.0, .40), (54.25, .40), (54.5, .46)):          # DUM, da-da DUM: they are still out there
        drum('gran', t, v, .24)
        drum('war', t, v, .15)


# ---------------------------------------------------------------------------------------- stem processing
def formants(F, BW, G, body):
    sg = (1, -1, 1, -1)
    return lambda f: (sum(s * g * reso(f, a, b) for s, a, b, g in zip(sg, F, BW, G)) + body * lp(f, 420, 1)) * hp(f, 70, 1) * lp(f, 9500, 2)


def peak(f, f0, oct_, gdb):
    return db(gdb * np.exp(-.5 * (np.log2(f / f0) / oct_) ** 2))


VOICE = {
    'strL': lambda f: hp(f, 45) * peak(f, 290, .4, 2) * peak(f, 480, .35, 2) * peak(f, 1000, .5, -1.5) * peak(f, 2900, .8, -3) * lp(f, 6200, 1.3),
    'strS': lambda f: hp(f, 45) * peak(f, 300, .4, 2) * peak(f, 520, .35, 2) * peak(f, 1800, .6, 1.0) * peak(f, 3400, .7, -2.5) * lp(f, 7000, 1.3),
    'brass': lambda f: hp(f, 32) * peak(f, 190, .6, 1.5) * peak(f, 520, .5, 1.5) * peak(f, 1500, .5, .5) * peak(f, 3000, .7, -3) * lp(f, 6500, 1.3),
    'chMa': formants((640, 1060, 2550, 3200), (150, 170, 300, 360), (1.5, 1.05, .46, .30), .45),
    'chMo': formants((330, 780, 2350, 3050), (120, 150, 260, 320), (1.4, .42, .05, .03), .6),
    'chFa': formants((820, 1230, 2850, 3700), (220, 210, 340, 400), (1.12, 1.0, .50, .32), .50),
    'chFo': formants((400, 880, 2750, 3500), (150, 170, 320, 380), (1.6, .42, .05, .03), .6),
    'dist': lambda f: hp(f, 55) * peak(f, 105, .5, 2) * peak(f, 420, .6, -1.5) * peak(f, 1500, .7, 1.5) * lp(f, 3600, 2.2),      # the cabinet
    'snr': lambda f: hp(f, 95) * peak(f, 210, .5, 1.5) * peak(f, 700, .6, -2) * peak(f, 3300, .6, -1.5) * lp(f, 10500, 1),
    'far': lambda f: hp(f, 90) * lp(f, 2600, 1.2),
    'drum': lambda f: hp(f, 28) * peak(f, 330, .6, -2.0) * peak(f, 1900, .6, 2.0),
    'metal': lambda f: hp(f, 90) * peak(f, 3200, .7, -4) * lp(f, 9500, 1),
    'keys': lambda f: hp(f, 40) * peak(f, 2800, .8, -1.5) * lp(f, 9000, 1),
    'fx': lambda f: hp(f, 35) * peak(f, 3000, .7, -2.5) * lp(f, 11000, 1),
    'sub': lambda f: hp(f, 24, 3) * lp(f, 1400, 1),
}
#         level  hall  cathedral
MIX = {'strL': (1.00, .34, .19), 'strS': (2.25, .23, .055), 'brass': (.92, .34, .19), 'chMa': (1.40, .34, .30), 'chMo': (1.40, .34, .30),
       'chFa': (1.12, .34, .32), 'chFo': (1.12, .34, .32), 'dist': (1.05, .15, .03), 'snr': (1.65, .24, .06), 'far': (.45, 2.2, 2.6), 'drum': (1.30, .26, .08), 'metal': (1.00, .32, .34), 'keys': (1.10, .28, .16),
       'fx': (.88, .22, .08), 'sub': (.45, .04, .01)}


def amp(x, drive=5.5):
    """the overdriven low strings: played softly they stay wood, dug in they turn to iron. 2x oversampled, slightly lopsided"""
    y = spec_filter(x, lambda f: hp(f, 60, 1) * peak(f, 750, .9, 5) * lp(f, 4200, 2))
    y = signal.resample_poly(y, 2, 1, axis=-1)
    y = np.tanh(drive * y + .12) - np.tanh(.12)
    y = signal.resample_poly(y, 1, 2, axis=-1)[:, :x.shape[1]].astype(np.float32)
    return y * np.float32(.62 / drive ** .55) + .25 * x


def make_ir(rt, d, pre, seed, early=1.0, dens=.02):
    """concert hall: sparse early reflections, then diffuse noise whose decay depends on frequency.
    Four independent responses (LL LR RL RR) so the tail is truly wide."""
    n = int(d * SR)
    g = np.random.default_rng(seed)
    t = np.arange(n) / SR
    cf = np.array([63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000])
    mul = np.array([1.05, 1.18, 1.15, 1.08, 1.0, .84, .60, .36, .20])
    lev = np.array([-3.5, -1.5, 0, 0, 0, -1.5, -5, -11, -20])
    f = np.maximum(np.arange(n // 2 + 1) * SR / n, 1)
    out = np.zeros((4, n), np.float32)
    W = sfft.rfft(g.standard_normal((4, n)).astype(np.float32), axis=-1, workers=WORKERS)
    for c, m, l in zip(cf, mul, lev):
        h = np.exp(-.5 * (np.log2(f / c) / .5) ** 2).astype(np.float32)
        x = sfft.irfft(W * h, n, axis=-1, workers=WORKERS)
        out += (x * np.exp(-6.91 * t / (rt * m)) * db(l)).astype(np.float32)
    out *= (1 - np.exp(-t / dens)).astype(np.float32)
    out *= np.minimum(1, (d - t) / .3).astype(np.float32)
    out /= np.sqrt((out ** 2).sum(-1, keepdims=True))
    er = np.zeros((4, n), np.float32)
    for c in range(4):
        for k in range(16):
            dt = .007 + .078 * g.random() ** 1.3
            er[c, int(dt * SR)] += g.choice((-1, 1)) * .30 * np.exp(-dt / .045) * (1 if c in (0, 3) else .7)
    er = spec_filter(er, lambda f: lp(f, 5200, 1) * hp(f, 120, 1))
    out = out + early * er
    p = int(pre * SR)
    out = np.pad(out, ((0, 0), (p, 0)))
    out[1:3] *= .75
    return out


def convolve(send, ir):
    n = sfft.next_fast_len(send.shape[1] + ir.shape[1], real=True)
    X = sfft.rfft(send, n, axis=-1, workers=WORKERS)
    H = sfft.rfft(ir, n, axis=-1, workers=WORKERS)
    Y = np.stack([X[0] * H[0] + X[1] * H[2], X[0] * H[1] + X[1] * H[3]])
    return sfft.irfft(Y, n, axis=-1, workers=WORKERS).astype(np.float32)


# ---------------------------------------------------------------------------------------- master
def kweight(x):
    b1, a1 = [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, .73248077421585]
    b2, a2 = [1, -2, 1], [1, -1.99004745483398, .99007225036621]
    return signal.lfilter(b2, a2, signal.lfilter(b1, a1, x, axis=-1), axis=-1)


def momentary(x, hop=.1):
    p = (kweight(x.astype(np.float64)) ** 2).sum(0)
    c = np.concatenate([[0], np.cumsum(p)])
    w, h = int(.4 * SR), int(hop * SR)
    i = np.arange(w, len(p) + 1, h)
    return i / SR, -.691 + 10 * np.log10((c[i] - c[i - w]) / w + 1e-12)


def compress(x, thr=-13, ratio=1.9, knee=9, att=.022, rel=.22, makeup=0.0):
    """soft-knee glue on a high-passed stereo-linked detector"""
    B = 64
    s = signal.sosfilt(signal.butter(2, 90, 'hp', fs=SR, output='sos'), x, axis=-1)
    p = (s ** 2).mean(0)
    n = len(p) // B
    lv = 10 * np.log10(p[:n * B].reshape(n, B).mean(1) + 1e-10)
    over = lv - thr
    k = np.where(over <= -knee / 2, 0, np.where(over >= knee / 2, over, (over + knee / 2) ** 2 / (2 * knee)))
    want = -k * (1 - 1 / ratio)
    ca, cr = np.exp(-B / SR / att), np.exp(-B / SR / rel)
    g = np.empty(n)
    y = 0.0
    for i, w in enumerate(want.tolist()):
        c = ca if w < y else cr
        y = w + (y - w) * c
        g[i] = y
    gain = np.interp(np.arange(x.shape[1]), (np.arange(n) + .5) * B, g)
    return x * db(gain + makeup).astype(np.float32), g


def limit(x, ceil_db=-1.0, look=.004, rel=.09):
    """true-peak look-ahead limiter: 4x oversampled detector, never exceeds the ceiling"""
    c = db(ceil_db - .06)
    o = np.abs(signal.resample_poly(x, 4, 1, axis=-1)).max(0)
    pk = np.maximum(o[:x.shape[1] * 4].reshape(-1, 4).max(1), np.abs(x).max(0))
    pk = ndimage.maximum_filter1d(pk, 5)
    need = np.minimum(1, c / np.maximum(pk, 1e-9))
    w = int(look * SR) | 1
    g = ndimage.minimum_filter1d(need, 2 * w + 1)
    # release: slow recovery computed at a coarse rate on the already held minimum
    B = 48
    m = len(g) // B
    gb = ndimage.minimum_filter1d(g, B)[:m * B:B]
    cr = np.exp(-B / SR / rel)
    y, r = 1.0, np.empty(m)
    for i, v in enumerate(gb.tolist()):
        y = v if v < y else v + (y - v) * cr
        r[i] = y
    g = np.minimum(g, np.interp(np.arange(len(g)), np.arange(m) * B, r))
    g = ndimage.uniform_filter1d(g, w)
    return x * g.astype(np.float32), g


def softclip(x, t=.80):
    """rounds only the tips of the drum transients"""
    a = np.abs(x)
    return np.where(a <= t, x, np.sign(x) * (t + (1 - t) * 1.6 * np.tanh((a - t) / ((1 - t) * 1.6)))).astype(np.float32)


def write24(path, x):
    q = np.clip(np.round(x.T * 8388607.0), -8388608, 8388607).astype('<i4')
    raw = q.reshape(-1, 1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    with wave.open(path, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(SR)
        w.writeframes(raw)


def main():
    global BANK, AIR, DRUM, SNR
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'score.wav'))
    ap.add_argument('--report', action='store_true', help='per-stem and per-second loudness')
    a = ap.parse_args()
    T0 = time.time()
    BANK, AIR = make_noise()
    DRUM = make_drums()
    SNR = make_snares()
    compose()
    print(f'{len(queue)} events, instruments ready at {time.time() - T0:.1f}s')

    stems = {k: np.zeros((2, N + PAD), np.float32) for k in STEMS}
    with ThreadPoolExecutor(WORKERS) as ex:
        for c in range(0, len(queue), 96):
            part = queue[c:c + 96]
            for (s, t, g, _), y in zip(part, ex.map(lambda e: e[3](), part)):
                i = int(round(t * SR))
                n = min(y.shape[1], N + PAD - i)
                for k, w in ([(s, 1.0)] if isinstance(s, str) else s):
                    stems[k][:, i:i + n] += y[:, :n] * np.float32(g * w)
    print(f'orchestra played at {time.time() - T0:.1f}s')

    hall = make_ir(2.5, 3.6, .022, 5)
    cath = make_ir(4.8, 6.0, .038, 9, early=.5, dens=.05)
    # drums speak first: sustained stems step back for an instant under the big blows
    tg = np.arange(0, N + PAD, 240) / SR
    duck = np.zeros_like(tg)
    for h, dbs in ((9, 4), (14, 3), (21, 3), (23, 3), (25, 3), (28, 2.5), (30, 2), (44, 3), (46, 3), (48, 3), (51, 3.5)):
        x = tg - h
        duck = np.minimum(duck, -dbs * np.where(x < 0, 0, np.exp(-np.maximum(x, 0) / .09)))
    beat = np.arange(N + PAD, dtype=np.float32)[:SR // 2] / SR               # one beat, tiled over the marching passages: the line leans on the drum
    lean = np.exp(-beat / .055) * 4.0 + np.exp(-(beat % .25) / .045) * np.where(beat >= .25, 2.0, 0)
    lean = ndimage.uniform_filter1d(lean, 144, mode='wrap', origin=-60)
    pulse = np.zeros(N + PAD, np.float32)
    for a_, b_ in ((4.5, 8), (16.5, 20.5), (28.5, 34), (44.5, 46), (46.5, 48), (48.5, 50)):
        k = int((b_ - a_) * 2)
        pulse[int(a_ * SR):int(a_ * SR) + k * SR // 2] = np.tile(lean, k)
    duck = np.interp(np.arange(N + PAD) / SR, tg, duck).astype(np.float32)
    duck = db(duck - pulse).astype(np.float32)

    dry = np.zeros((2, N + PAD), np.float32)
    sendH, sendC = np.zeros_like(dry), np.zeros_like(dry)
    for k in STEMS:
        x = spec_filter(amp(stems[k]) if k == 'dist' else stems[k], VOICE[k])
        if k in ('strL', 'strS', 'dist', 'brass', 'chMa', 'chMo', 'chFa', 'chFo'):
            x *= duck
        lv, h, c = MIX[k]
        stems[k] = x * lv
        dry += stems[k]
        sendH += stems[k] * h
        sendC += stems[k] * c
    lowcut = lambda f: hp(f, 110, 1)                     # keep the hall out of the sub
    sendH, sendC = spec_filter(sendH, lowcut), spec_filter(sendC, lowcut)
    cut = int(SPLIT * SR)
    wet = np.zeros_like(dry)
    tail = np.ones(N + PAD, np.float32)                  # act one's tail is swallowed for the hush
    tt_ = np.arange(N + PAD) / SR
    tail = db(np.interp(tt_, [11.3, 11.9, 12.7, 13.8], [0, -12, -32, -60])).astype(np.float32)
    for s, ir in ((sendH, hall), (sendC, cath)):
        w1 = convolve(s[:, :cut], ir)
        n = min(w1.shape[1], N + PAD)
        wet[:, :n] += w1[:, :n] * tail[:n]
        w2 = convolve(s[:, cut:], ir)
        n = min(w2.shape[1], N + PAD - cut)
        wet[:, cut:cut + n] += w2[:, :n]
    # the finale opens into the great space
    mix = (dry + wet * db(np.interp(tt_, [0, 50.9, 51.6, 56], [0, 0, 2.0, 3.0])).astype(np.float32))[:, :N]
    print(f'reverb at {time.time() - T0:.1f}s')

    # mono the lows, remove DC, tame the top
    side = (mix[0] - mix[1]) * .44
    mid = (mix[0] + mix[1]) * .5
    side = signal.sosfilt(signal.butter(2, 130, 'hp', fs=SR, output='sos'), side)
    mix = np.stack([mid + side, mid - side])
    mix = signal.sosfilt(signal.butter(2, 26, 'hp', fs=SR, output='sos'), mix, axis=-1).astype(np.float32)
    # weight under the floor, a dip where drums and low brass pile up, only a little air on top
    mix = spec_filter(mix, lambda f: peak(f, 1000, .85, -1.2) * peak(f, 230, .5, -1.2) * db(1.6 / (1 + (2600 / f) ** 2)) * db(1.8 / (1 + (f / 92) ** 2)))
    mix *= db(DRIVE)
    mix, gr = compress(mix)
    mix = softclip(mix)
    mix, gl = limit(mix)
    t = np.arange(N) / SR
    fade = np.clip((55.97 - t) / .95, 0, 1)
    fade = fade * fade * (3 - 2 * fade)
    mix = mix * (fade * np.minimum(1, t / .012)).astype(np.float32)
    write24(a.out, mix)
    print(f'wrote {a.out} in {time.time() - T0:.1f}s | peak {20 * np.log10(np.abs(mix).max()):.2f} dBFS | DC {mix.mean(1)} | '
          f'glue max {-gr.min():.1f} dB | limiter max {-20 * np.log10(gl.min()):.1f} dB, busy {(gl < .94).mean() * 100:.1f}%')
    if a.report:
        report(mix, stems)


DRIVE = -3.6                     # keeps the glue and limiter light here: mix.py rides the faders and does the final limiting


def report(mix, stems):
    tm, lm = momentary(mix)
    print('sec   mix |' + ''.join(f'{k:>7}' for k in STEMS))
    L = {k: momentary(stems[k][:, :N])[1] for k in STEMS}
    for s in np.arange(.5, 56, .5):
        j = np.argmin(abs(tm - (s + .4)))
        print(f'{s:5.1f} {lm[j]:6.1f} |' + ''.join(f'{max(-99, L[k][j]):7.0f}' for k in STEMS))


if __name__ == '__main__':
    main()
