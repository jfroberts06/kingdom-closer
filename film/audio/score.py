#!/usr/bin/env python
"""KINGDOM - original 56.0 s trailer score. Pure synthesis: numpy + scipy, no samples, no network.

    /tmp/claude-0/s/787508516135/scratchpad/bench/venv/bin/python audio/score.py [--out x.wav] [--report]

120 BPM (beat .5 s, bar 2 s), D minor -> D major at the dawn (34 s).

  0-4    sub drone, open fifth, one high bell on the ignition (2.0)
  4-8    clockwork ostinato, braams at 4 and 6, 7 / 7.5 tightening
  8-9    fissures, clock runs away; SHATTER 9.0, everything falls; hush 11.5-14
  14     cornerstone impact, open fifth lit by choir
  16-34  Dm Bb C F(21 keystone) | Dm Bb C (anvil 23, 25) | Gm Dm(28 sword) | Bb C Dm A
         the theme climbs D G A F Bb C D E ... and only gets its F# at 35
  34-38  D major, bloom at 35.0, G/D at 37
  38-44  theme in major on felt piano, Bm7 G Asus4 (the question is left open), glint 41
  44-50  G / Bb / C hits at 44, 46, 48;  50-51 A7sus4 on a timpani roll
  51     D major tutti, ember bell comes back at 52.5, cathedral tail to digital silence at 56.0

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
SPLIT = 11.62                    # everything before this belongs to act one; its tail is cut for the hush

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
STEMS = ['strL', 'strS', 'brass', 'chMa', 'chMo', 'chFa', 'chFo', 'drum', 'metal', 'keys', 'fx', 'sub']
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
    for name, f0, w, cnt in (('odaiko', 47, .28, 3), ('taiko', 72, .6, 5), ('shime', 168, .55, 3)):
        for hard in (0, 1):
            for v in range(TAKES):
                g = np.random.default_rng(hash_(name) + 17 * v + hard)
                out = None
                for i in range(cnt):
                    x = drum_hit(f0 * (1 + .07 * g.standard_normal() * (i > 0)), .25 + .75 * hard, g, .45 if name == 'shime' else 1)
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


def boom(d=4.0, f_hi=95, f_lo=36.7, rng=None, noise=1.0, tau=.10):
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


def stone(rng=None, d=.9, heavy=1.0):
    """rock on rock: dense low modes plus a gritty crack"""
    f = np.sort(rng.uniform(110, 1900, 22))
    x = modal(f, (f / 200) ** -.7 * rng.uniform(.4, 1, 22), .28 * (f / 200) ** -.55, d, phase=rng.uniform(0, 6.28, 22))
    fb = BANDS[:, None]
    lv = np.exp(-.5 * (np.log2(fb / 750) / 1.4) ** 2)
    nz = bandnoise(d, lambda tc: lv * (np.exp(-tc / .018) + .25 * np.exp(-tc / .12)) * heavy, rng)
    n = min(len(x), nz.shape[1])
    return stereo(x[:n], rng.uniform(-.2, .2)) * .5 + nz[:, :n] * .6


def make_grains():
    g = np.random.default_rng(77)
    out = []
    for i in range(28):
        k = 5
        f = g.uniform(260, 2100, k) * (1 if i % 3 else .5)
        x = modal(f, g.uniform(.3, 1, k), g.uniform(.03, .16, k), .25, phase=g.uniform(0, 6.28, k))
        t = tt(.25)
        x += BANK[int(g.integers(5, 10)), 0, :len(t)] * np.exp(-t / g.uniform(.004, .02)) * .5
        out.append((x * np.minimum(1, t / .0006)).astype(np.float32))
    return out


def debris(d, count, rng=None, decay=.75, tail=1.6):
    """hundreds of slabs landing, thinning out as they fall away"""
    n = int((d + .3) * SR)
    o = np.zeros((2, n), np.float32)
    ts = rng.exponential(decay, count) + rng.random(count) * .05
    for t in ts[ts < d]:
        x = GRAIN[int(rng.integers(0, len(GRAIN)))]
        a = rng.random() ** 2.2 * np.exp(-t / tail)
        i = int(t * SR)
        l, r = pan_g(rng.uniform(-.9, .9))
        o[0, i:i + len(x)] += x * np.float32(a * l)
        o[1, i:i + len(x)] += x * np.float32(a * r)
    return o


def bell(m, d=6.0, v=1, kind='tower', rng=None, pan=0.0):
    f0 = hz(m)
    if kind == 'high':           # crotale over glass: the ember
        r, a, q = [.5, 1, 2.0, 2.76, 4.07, 5.4], [.16, 1, .30, .20, .07, .04], [6.0, 5.2, 3.2, 1.9, 1.1, .7]
    elif kind == 'celesta':
        r, a, q = [1, 2.0, 3.01, 4.0, 6.1], [1, .20, .10, .10, .025], [2.4, 1.4, .8, .5, .3]
    else:                        # tower bell with a major tierce so it sits in D major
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
    x = [modal(587.33 * r * (1 + s * .0007), a, q, d, phase=rng.uniform(0, 6.28, 8), beat=1.7) for s in (-1, 1)]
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
    x = [modal(880 * r * (1 + s * .0004), a, q, d, phase=rng.uniform(0, 6.28, 6), beat=2.6) for s in (-1, 1)]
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


def piano(m, v=.5, d=5.0, rng=None, soft=1.0, pan=None):
    """felted grand: stretched partials, two strings per note, prompt sound then aftersound"""
    f0 = hz(m)
    k = np.arange(1, 27)
    B = 3.2e-4 * 2 ** ((M(m) - 60) / 14)
    f = f0 * k * np.sqrt(1 + B * k * k)
    ok = f < 9000
    f, k = f[ok], k[ok]
    a = k ** -.9 * np.exp(-f / (700 + 2300 * v / soft)) * (.25 + np.abs(np.sin(np.pi * k / 7.6)))
    q = 11 * (f0 / 130) ** -.55 / (1 + .32 * (k - 1))
    t = tt(d)
    o = np.zeros((2, len(t)), np.float32)
    for fi, ai, qi in zip(f, a, q):
        e = (.72 * np.exp(-6.91 / (qi * .38) * t) + .28 * np.exp(-6.91 / qi * t)) * ai
        ph = rng.uniform(0, 6.28)
        w = (2 * np.pi * fi) * t
        s1 = np.sin(w + ph)
        s2 = np.sin(w * 1.00032 + ph + rng.uniform(-.5, .5))
        o[0] += e * (.62 * s1 + .38 * s2)
        o[1] += e * (.38 * s1 + .62 * s2)
    o /= np.sqrt((a * a).sum() + 1e-9)
    j = int(rng.integers(0, BN - len(t)))
    o += BANK[3:7, :, j:j + len(t)].sum(0) * np.exp(-t / .016) * (.10 * v)     # felt and key-bed
    p = np.clip((M(m) - 62) / 40, -.45, .45) if pan is None else pan
    l, r = pan_g(p)
    env = np.minimum(1, t / .0022) * np.minimum(1, (d - t) / .35) * v ** 1.2
    return np.stack([o[0] * env * np.float32(l), o[1] * env * np.float32(r)]) * 1.2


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


def tick(kind, rng=None):
    """split-flap machinery: a small steel click over a wooden case"""
    f, a, q, d = {'tick': ([2150, 3300, 1180, 410], [.5, .16, .6, .55], [.045, .03, .06, .10], .2),
                  'tock': ([1380, 2350, 760, 290], [.6, .16, .6, .75], [.055, .035, .08, .14], .25),
                  'flap': ([1750, 2700, 930, 520], [.25, .10, .35, .4], [.02, .015, .035, .05], .12)}[kind]
    k = 1 + .025 * rng.standard_normal()
    x = modal(np.array(f) * k, a, q, d, phase=rng.uniform(0, 6.28, 4))
    t = tt(d)
    j = int(rng.integers(0, BN - len(t)))
    x += BANK[7:11, 0, j:j + len(t)].sum(0) * np.exp(-t / .0028) * .22
    return x * np.minimum(1, t / .0004)


def tick_at(kind, t, v, pan=0.0):
    play('fx', t, v, lambda rng: stereo(tick(kind, rng), pan))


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


# ---------------------------------------------------------------------------------------- THE SCORE
def compose():
    # ---- 0-4  THE EMBER ---------------------------------------------------------------
    play('sub', 0, .105, subtone, 'D1', 4.6, [(0, .25), (.9, .62), (1.95, .55), (2.05, .95), (3.2, 1), (4.0, 1), (4.5, 0)])
    for sec, m, v in (('cb', 'D2', .8), ('vc', 'A2', .5), ('vc', 'D3', .4)):
        play('strL', 0, .055 * v, st_long, sec, m, 4.0, P=6, dyn=[(0, .10), (1.2, .38), (2, .42), (3, .78), (4.0, 1)], bow=.10, vib=6, rel=.3)
    g = R()
    for i in range(26):                                  # ember crackle, barely there
        t = g.uniform(.1, 3.6)
        play('fx', t, .010 * g.random() ** 1.5 * (1 if t < 2 else 1.7), lambda rng: stereo(tick('flap', rng)[::1] * np.exp(-tt(.12) / .004), rng.uniform(-.7, .7)))
    play('metal', 2.0, .150, bell, 'D6', 8, kind='high')                                   # the bell
    play('sub', 2.0, .13, boom, 3.0, 70, 36.7, noise=.5)
    play('fx', 1.35, .010, sweep, .66, 500, 3800, curve((0, 0), (.6, 1), (.66, 0), pw=2.2))
    play('fx', 2.0, .020, sweep, 1.7, 420, 2600, curve((0, 0), (.05, .7), (.35, 1), (1.7, 0), pw=1.4), wid=1.0, shape=.6)
    for m, v in (('D5', .7), ('A5', .55), ('D6', .32)):  # light running through the stone
        play('strL', 2.05, .030 * v, st_long, 'vn1' if m != 'D5' else 'vn2', m, 1.95, P=7, dyn=[(0, 0), (.5, .35), (1.95, 1)], rel=.12, vib=10)
    choir(['D3', 'A3'], 2.1, 1.9, .035, vowel=.15, dyn=[(0, 0), (.7, .4), (1.9, 1)], rel=.25)
    play('fx', 3.0, .032, sweep, 1.0, 260, 4200, curve((0, 0), (.95, 1), (1.0, .2), pw=3), wid=1.1)

    # ---- 4-8  THE SCOREBOARD ----------------------------------------------------------
    g = R()
    for i in range(32):                                  # sixteenth machinery, 4.0 -> 8.0
        t = 4 + i * .125
        x = i / 32
        if i % 4 == 0:
            tick_at('tock' if i % 8 else 'tick', t, .40 + .14 * x, -.12 if i % 8 else .12)
            tick_at('tock', t, .25 + .10 * x, 0)
        else:
            tick_at('flap', t + .002 * g.standard_normal(), (.120 + .110 * x) * (1.35 if i % 2 == 0 else .8) * g.uniform(.8, 1.15), g.uniform(-.65, .65))
    osti = ['D2', 'D2', 'D3', 'D2', 'Eb2', 'D2', 'A2', 'Ab2']
    for i in range(32):
        x = i / 32
        a = 1.0 if i % 4 == 0 else (.62 if i % 2 == 0 else .48)
        play('strS', 4 + i * .125, .105 * a * (.72 + .42 * x), st_short, 'vc', osti[i % 8], .62 + .3 * a, ring=.042)
        if i % 2 == 0:
            play('strS', 4 + i * .125, .11 * a * (.75 + .35 * x), st_short, 'cb', 'D2' if i % 8 < 6 else 'Eb2', .8, P=4, ring=.08)
    # braams: the wall looks down
    for t, d, ch, v in ((4.0, 1.75, ('D1', 'D2', 'A2', 'D3'), 1.0), (6.0, .98, ('Eb1', 'Eb2', 'Bb2', 'Eb3'), .92),
                        (7.0, .47, ('D1', 'D2', 'Ab2', 'D3'), .86), (7.5, .47, ('F1', 'F2', 'B2', 'F3'), .95)):
        for j, m in enumerate(ch):
            play('brass', t, .115 * v * (1, 1, .72, .55)[j], brass, 'tuba' if j == 0 else 'bone', m, d, 1.0, 'sfz', P=6, width=.6,
                 flutter=27, rel=.45, vib=0)
        play('brass', t, .05 * v, brass, 'horn', M(ch[3]), d, 1, 'sfz', P=6, width=.7, rel=.4)
        play('sub', t, .27 * v, boom, 2.0 if d > 1 else 1.0, 80, hz(ch[0]), noise=.45)
        drum('odaiko', t, .9, .30 * v)
        drum('taiko', t, .8, .19 * v)
    for t, v in ((5.0, .42), (5.5, .5), (5.75, .4), (6.5, .5), (6.75, .45), (7.25, .55), (7.75, .62), (7.875, .55)):
        drum('taiko', t, v, .20)
    play('sub', 4, .055, subtone, 'D1', 5.0, [(0, .8), (2, .8), (4.9, 1.0), (5.0, 0)])
    # a cluster creeps up the back of the neck
    for sec, m in (('va', 'A4'), ('vn2', 'Bb4'), ('vn1', 'Eb5'), ('vn1', 'E5')):
        play('strL', 6.0, .034, st_long, sec, m, 2.94, P=7, trem=13, rel=.05, dyn=[(0, 0), (.9, .30), (2, .55), (2.94, 1)],
             bend=curve((0, 0), (2.0, 0), (2.95, 330)), vib=0)

    # ---- 8-9  FISSURES ----------------------------------------------------------------
    t, dt, i = 8.0, .125, 0                              # the clock runs away
    while t < 8.92:
        tick_at('flap' if i % 3 else 'tock', t, .15 + .20 * (t - 8), (-1) ** i * .5)
        t += dt
        dt = max(.021, dt * .86)
        i += 1
    for t, v in ((8.0, .75), (8.36, .5), (8.6, .6), (8.76, .65), (8.87, .8)):
        play('fx', t, .20 * v, stone, d=.6)
        play('fx', t, .09 * v, lambda rng: stereo(tick('tock', rng) * 1.0, rng.uniform(-.6, .6)))
    play('sub', 8.0, .20, boom, 1.0, 70, 36.7, noise=.6)
    drum('odaiko', 8.0, .8, .24)
    for m, v in (('D2', 1), ('Eb2', .8), ('A2', .6)):
        play('brass', 8.05, .075 * v, brass, 'bone', m, .87, 1, 'swell', P=5, flutter=24, rel=.04, bend=curve((0, 0), (.87, 180)))
    play('fx', 8.0, .052, sweep, .95, 300, 5200, curve((0, 0), (.90, 1), (.95, 0), pw=2.4), wid=1.2)

    # ---- 9-11.5  THE FALL -------------------------------------------------------------
    play('sub', 9.0, .50, boom, 2.5, 130, 32, noise=1.0, tau=.22)
    drum('odaiko', 9.0, 1, .46)
    drum('taiko', 9.0, 1, .34)
    play('fx', 9.0, .55, stone, d=1.2, heavy=1.3)
    play('fx', 9.0, .19, crash, 2.3, .8)
    play('fx', 9.0, .34, debris, 2.35, 420)
    play('fx', 9.02, .12, sweep, 2.4, 1500, 70, curve((0, .6), (.12, 1), (1.2, .5), (2.3, 0), pw=1.5), wid=1.2, shape=.7)
    for m, v, k, fall in (('D4', .7, 'bone', -2600), ('Eb4', .6, 'bone', -2850), ('A3', .8, 'bone', -2500), ('D3', 1, 'bone', -1900), ('Ab4', .4, 'horn', -3000)):
        play('brass', 9.0, .070 * v, brass, k, m, 2.05, 1, P=5, width=.8, rel=.35, vib=0,
             dyn=[(0, 0), (.02, .9), (.1, 1), (.7, .62), (1.5, .28), (2.05, .08)], bend=curve((0, 0), (.15, -40), (2.4, fall)))
    for sec, m, v in (('vn1', 'E6', .5), ('vn1', 'Eb6', .5), ('vn2', 'Bb5', .7), ('va', 'A5', .7)):
        play('strL', 9.0, .034 * v, st_long, sec, m, 2.0, P=7, trem=12, rel=.4, vib=0, bow=.12,
             dyn=[(0, .9), (.1, 1), (.9, .5), (2.0, .1)], bend=curve((0, 0), (.2, -80), (2.4, -4300)))
    choir(['D4', 'Eb4', 'Ab3'], 9.0, 1.7, .045, vowel=1, att=.05, dyn=[(0, 0), (.05, 1), (.6, .5), (1.7, .08)], rel=.3)
    for i, t in enumerate((9.62, 10.02, 10.5, 11.08)):   # the clock winds down and stops
        tick_at('tock', t, .085 * .72 ** i, .15 * (-1) ** i)

    # ---- 11.6-14  THE HUSH ------------------------------------------------------------ (light, and something descending)
    play('fx', 11.3, .0030, sweep, 2.66, 240, 460, curve((0, 0), (.35, .8), (2.1, 1), (2.6, 0)), wid=1.2)
    play('strL', 12.0, .0036, st_long, 'vn1', 'A5', 1.72, P=4, dyn=[(0, 0), (.8, .8), (1.4, 1), (1.72, .4)], rel=.2, vib=7, bow=.10)
    play('strL', 12.0, .0026, st_long, 'vn2', 'D6', 1.72, P=4, dyn=[(0, 0), (.9, .8), (1.4, 1), (1.72, .4)], rel=.2, vib=7, bow=.10)
    choir(['A4'], 12.05, 1.55, .0044, vowel=.0, dyn=[(0, 0), (.6, .7), (1.2, 1), (1.55, .35)], rel=.25, P=3)
    play('sub', 12.0, .024, boom, .8, 48, 40, noise=.2)  # one heartbeat
    play('sub', 13.0, .027, boom, .8, 48, 40, noise=.2)

    # ---- 14  THE CORNERSTONE ----------------------------------------------------------
    play('sub', 14.0, .66, boom, 4.6, 125, 36.7, noise=1.1, tau=.13)
    for n_, v in (('odaiko', .62), ('taiko', .46)):
        drum(n_, 14.0, 1, v)
    play('fx', 14.0, .85, stone, d=1.4, heavy=1.4)
    play('fx', 14.0, .15, crash, 3.0, .85)
    play('fx', 14.08, .10, debris, 1.5, 120, decay=.4)
    play('drum', 14.0, .42, timp, 'D2', 1.0)
    for j, m in enumerate(('D1', 'D2', 'A2', 'D3', 'A3')):
        play('brass', 14.0, .135 * (1, 1, .8, .7, .4)[j], brass, 'tuba' if j == 0 else 'bone', m, 1.55, 1, 'sfz', P=6, width=.6, rel=.6)
    for sec, m in (('cb', 'D2'), ('vc', 'D3'), ('va', 'A3'), ('vn2', 'D4')):
        play('strL', 14.0, .062, st_long, sec, m, 1.95, dyn=[(0, 0), (.04, .95), (.5, .62), (1.95, .55)], rel=.3)
    play('metal', 14.0, .10, bell, 'D4', 5)
    # gold runs out along the veins
    for i, m in enumerate(('D5', 'A5', 'D6', 'E6', 'A6')):
        play('metal', 14.08 + i * .085, .020 - .002 * i, bell, m, 3.5, kind='celesta', pan=(-.5, .5, -.3, .3, 0)[i])
    choir(['D3', 'A3', 'D4', 'A4'], 14.15, 1.8, .078, vowel=.75, dyn=[(0, 0), (.55, .7), (1.1, 1), (1.8, .75)], rel=.6)
    for i, (t, v) in enumerate(((15.0, .42), (15.25, .38), (15.5, .52), (15.625, .5), (15.75, .62), (15.875, .7))):
        drum('taiko', t, v, .24)

    # ---- 16-34  THE BUILD, THE FORGE, THE ARMOR, THE KINGDOM ---------------------------
    prog = [(16, 18, 'D', 0), (18, 20, 'Bb', 1), (20, 21, 'C', 1), (21, 22, 'F', 1), (22, 24, 'D', 0), (24, 25, 'Bb', 1), (25, 26, 'C', 1),
            (26, 28, 'G', 0), (28, 30, 'D', 0), (30, 31, 'Bb', 1), (31, 32, 'C', 1), (32, 33, 'D', 0), (33, 34, 'A', 1)]
    low = {'D': 50, 'Bb': 46, 'C': 48, 'F': 53, 'G': 43, 'A': 45}
    inten = curve((16, .50), (18, .60), (20, .74), (21, .92), (21.9, .85), (22, .56), (24, .64), (26, .66), (28, .84), (30, 1.06), (32, 1.18), (34, 1.32))
    g = R()
    pv = [0, 0, 12, 0, 7, 0, 12, 7]
    for a, b, r, maj in prog:
        rt = low[r]
        th = 4 if maj else 3
        n = int(round((b - a) * 8))
        for i in range(n):
            t = a + i * .125
            I = float(inten(t))
            acc = 1.0 if i % 4 == 0 else (.70 if i % 2 == 0 else .52)
            hum = lambda s=.0022: float(g.standard_normal()) * s * (i % 4 != 0)
            w = lambda: float(g.uniform(.88, 1.12))
            play('strS', t + hum(), .140 * I * acc * w(), st_short, 'vc', rt + pv[i % 8], .45 + .5 * I * acc)
            if i % 2 == 0:
                play('strS', t + hum(), .135 * I * (1 if i % 4 == 0 else .7) * w(), st_short, 'cb', rt - 12 if rt - 12 >= 33 else rt, .9, P=4, ring=.070)
            forge = 22 <= t < 26
            if t >= 18 and not forge:
                pa = [12, 7, 12 + th, 7, 12, 7, 12, 12 + th]
                play('strS', t + hum(), .098 * I * acc * w(), st_short, 'va', rt + pa[i % 8] + (0 if rt >= 48 else 12), .4 + .5 * I * acc)
            if (20 <= t < 22) or t >= 28:
                pb = [24, 19, 24 + th, 24, 19, 24, 24 + th, 31]
                q = rt + pb[i % 8] + (0 if rt >= 48 else 12)
                if t >= 33.5:                            # last half bar: run up into the light
                    q = M(['A5', 'B5', 'C#6', 'E6'][int(round((t - 33.5) / .125))])
                play('strS', t + hum(), .070 * I * acc * w(), st_short, 'vn2', q, .4 + .45 * I * acc)
                if t >= 30:
                    play('strS', t + hum(), .062 * I * acc * w(), st_short, 'vn1', q, .4 + .45 * I * acc)
        # sustained floor and choir under the ostinato
        d = b - a
        I = float(inten(a + .2))
        sub_r = rt - 24 if rt >= 48 else rt - 12
        play('strL', a, .052 * I, st_long, 'cb', rt - 12 if rt >= 48 else rt, d, att=.12, rel=.25)
        play('sub', a, .045 * I, subtone, sub_r, d + .1, [(0, 0), (.06, 1), (d, .9), (d + .1, 0)])
        up8 = rt + 12 if rt < 53 else rt
        if a >= 16:
            v = {16: .30, 18: .55, 20: .85, 21: 1.0, 22: .40, 24: .55, 25: .62, 26: .62, 28: .75, 30: .95, 31: 1.0, 32: 1.08, 33: 1.15}[a]
            vow = {16: .1, 18: .35, 20: .8, 21: 1, 22: .15, 24: .3, 25: .5, 26: .4, 28: .6, 30: .9, 31: 1, 32: 1, 33: 1}[a]
            fifth = up8 - 5
            men = [up8 - 12, fifth if fifth < 58 else fifth - 12, ]
            wom = [up8, up8 + th, up8 + 7]
            choir(men, a - .06, d, .066 * v, vowel=vow, att=.32 if d < 1.5 else .5, rel=.5)
            if a >= 18:
                choir([wom[0], wom[1]] + ([wom[2]] if a >= 20 and not forge else []), a - .06, d, .056 * v * (.6 if 22 <= a < 26 else 1), vowel=vow, att=.32 if d < 1.5 else .55, rel=.5)
        if a in (18, 20, 26, 28, 30, 31, 32, 33):        # warm middle: long violas and seconds
            for sec, m in (('va', up8 + 7), ('vn2', up8 + 12 + th)):
                play('strL', a, .034 * v, st_long, sec, m, d, att=.3, rel=.30)
        if a >= 28:
            play('strL', a, .027 * v, st_long, 'vn1', up8 + 12 + 7, d, att=.25, rel=.35)

    # taiko: a row of stone locks on every beat of 16-21, then the forge breathes, then the gallop
    g = R()
    for i in range(10):
        t = 16 + i * .5
        v = .52 + .042 * i
        drum('taiko', t, v, .34)
        if i % 4 == 0:
            drum('odaiko', t, v, .30)
        play('fx', t, .060 + .010 * i, stone, d=.5, heavy=.8)
        if i >= 4:
            drum('taiko', t + .25, v * .62, .20)
            drum('shime', t + .375, v * .6, .13, .4)
        if i >= 7:
            drum('taiko', t + .375, v * .6, .20)
            drum('shime', t + .125, v * .55, .13, -.4)
    for i in range(32):                                  # forge: hushed sticks
        t = 22 + i * .125
        if abs(t - 23) < .01 or abs(t - 25) < .01:
            continue
        drum('shime', t, (.46 if i % 4 == 0 else .30) * g.uniform(.8, 1.15), .14, float(g.uniform(-.5, .5)))
        if i % 8 in (0, 5):
            drum('taiko', t, .45, .20)
    for bar in range(4):                                 # 26-34: the gallop, thickening each bar
        t0 = 26 + 2 * bar
        k = bar / 3
        pat = [(0, 1), (.375, .55), (.5, .72), (.75, .6), (1.0, .88), (1.25, .5), (1.375, .55), (1.5, .75), (1.75, .65), (1.875, .62)]
        for o, v in pat:
            drum('taiko', t0 + o, min(1, v * (.68 + .32 * k)), .34 + .06 * k)
        drum('odaiko', t0, .72 + .25 * k, .32)
        drum('odaiko', t0 + 1, .6 + .3 * k, .26)
        for i in range(16):
            drum('shime', t0 + i * .125, (.55 if i % 4 == 0 else .32) * g.uniform(.8, 1.15) * (.7 + .4 * k), (.105 + .045 * k), float(g.uniform(-.55, .55)))
    # 30-34: trombones and celli dig into the gallop, brushes ride on top of it
    for a, r in ((30, 'Bb1'), (31, 'C2'), (32, 'D2'), (33, 'A1')):
        for o, v in ((0, 1), (.25, .7), (.375, .75), (.5, .92), (.75, .72), (.875, .78)):
            late, push = (.003 * np.clip(HAND.standard_normal(), -1.5, 1.5) if o else 0), HAND.uniform(.86, 1.10)       # the section breathes together
            for m, w in ((M(r), .9), (M(r) + 12, 1), (M(r) + 19, .7)):
                play('brass', a + o + late, .115 * v * w * push, brass, 'bone', m, .085 * HAND.uniform(.88, 1.18), (.85 + .1 * v) * push ** .7, 'stab', P=4, width=.5, rel=.07, vib=0)
    for i in range(64):
        t = 26 + i * .125
        c, q = g.uniform(5600, 8600), g.uniform(.7, 1.35)
        play('fx', t + (.003 * g.standard_normal() if i % 4 else 0), (.026 if i % 4 == 2 else .014) * (.6 + .6 * i / 64) * g.uniform(.65, 1.3), sweep, .15, c, c * g.uniform(.72, .95),
             curve((0, 0), (.004 * q, 1), (.03 * q, .4), (.1 * q, 0)), wid=.7)
    for t in (33.5, 33.625, 33.75, 33.875):
        drum('taiko', t, .8 + (t - 33.5) * .5, .28)
    # low brass footing: enters with the towers, leaves the forge to the hammer
    for a, b, ch, v in ((18, 20, ('Bb1', 'F2', 'Bb2'), .55), (20, 21, ('C2', 'G2', 'C3', 'E3'), .75),
                        (28, 30, ('D2', 'A2', 'D3'), .62), (30, 31, ('Bb1', 'F2', 'Bb2', 'D3'), .78), (31, 32, ('C2', 'G2', 'C3', 'E3'), .85),
                        (32, 33, ('D2', 'A2', 'D3', 'F3'), .92), (33, 33.5, ('A1', 'E2', 'A2', 'D3'), .97), (33.5, 34, ('A1', 'E2', 'A2', 'C#3'), 1.02)):
        for j, m in enumerate(ch):
            play('brass', a, (.070 if a < 30 else .046) * v, brass, 'tuba' if j == 0 else 'bone', m, b - a - .04, .55 + .4 * v, 'sus', P=4, width=.45, pan=.15, rel=.2)
    # 21.0 the keystone: F major, every window lights
    play('sub', 21.0, .42, boom, 2.2, 100, hz('F1'), noise=.8)
    drum('odaiko', 21, 1, .46)
    drum('taiko', 21, 1, .34)
    play('drum', 21.0, .32, timp, 'F2', 1.0)
    play('fx', 21.0, .13, crash, 2.4, .95)
    play('fx', 20.0, .060, crash, .3, .9, swell=1.0)
    for j, m in enumerate(('F1', 'F2', 'C3', 'F3', 'A3', 'C4', 'F4')):
        play('brass', 21.0, .088 * (1, 1, .8, .8, .7, .6, .6)[j], brass, 'tuba' if j == 0 else ('bone' if j < 4 else 'horn'), m, .95, 1, 'sus', P=5, width=.5, rel=.35)
    play('metal', 21.0, .085, bell, 'F4', 3.0)
    for i, m in enumerate(('F5', 'A5', 'C6', 'F6')):
        play('metal', 21.0 + i * .0625, .024, bell, m, 2.6, kind='celesta', pan=(-.4, .4, -.2, .2)[i])

    # 23, 25 the hammer
    for t, r, v in ((23.0, 'D', 1.0), (25.0, 'C', 1.08)):
        play('metal', t, .175 * v, anvil)
        play('sub', t, .40 * v, boom, 2.0, 110, hz(r + '1'), noise=.8)
        drum('odaiko', t, 1, .42 * v)
        drum('taiko', t, .95, .30 * v)
        for j, m in enumerate(((r + '2'), {'D': 'A2', 'C': 'G2'}[r], (r + '3'), {'D': 'F3', 'C': 'E3'}[r])):
            play('brass', t, .098 * v * (1, .8, .75, .55)[j], brass, 'bone', m, .95, 1, 'sfz', P=5, width=.5, rel=.4)
            play('brass', t - .75, .050 * v * (1, .8, .75, .55)[j], brass, 'horn', m, .70, .8, 'swell', P=4, width=.5, rel=.06)
        play('fx', t - .7, .045, sweep, .7, 260, 2600, curve((0, 0), (.67, 1), (.7, 0), pw=2.6), wid=1.0)
        play('fx', t + .01, .030, sweep, 1.1, 5600, 2600, curve((0, 0), (.03, 1), (1.1, 0), pw=1.8), wid=.7)   # sparks

    # 26-34 the theme. Horns alone, then trombones, then trumpets, always climbing
    theme = [(26, 1.5, 'D4'), (27.5, .5, 'G4'), (28, 1.5, 'A4'), (29.5, .5, 'F4'), (30, 1, 'Bb4'), (31, 1, 'C5'), (32, 1, 'D5'), (33, 1.0, 'E5')]
    for i, (t, d, m) in enumerate(theme):
        v = .70 + .045 * i
        play('brass', t, (.215 if t < 30 else .165) * v, brass, 'horn', m, d - .02, min(1, v), 'sus', P=7, pan=-.25, width=.35, rel=.22, vib=7)
        if t >= 28:
            play('strL', t, .060 * v, st_long, 'vc', M(m) - 12, d - .02, att=.12, rel=.25, P=8, vib=20)
        if t >= 30:
            play('brass', t, .072 * v, brass, 'bone', M(m) - 12, d - .02, min(1, v), 'sus', P=5, pan=.3, width=.25, rel=.22)
            play('strL', t, .054 * v, st_long, 'vn1', M(m) + 12, d - .02, att=.10, rel=.25, P=10, vib=22)
            play('strL', t, .050 * v, st_long, 'vn2', M(m), d - .02, att=.10, rel=.25, P=8, vib=20)
        if t >= 32:
            play('brass', t, .058 * v, brass, 'tpt', m, d - .02, .85, 'sus', P=4, pan=.05, width=.3, rel=.2, vib=9)
    # 28.0 the sword
    play('metal', 28.0, .068, sword)
    play('metal', 28.0, .050, anvil)
    play('sub', 28.0, .32, boom, 2.0, 95, 36.7, noise=.8)
    play('fx', 28.0, .30, stone, d=.8)
    play('fx', 27.62, .030, sweep, .38, 900, 5200, curve((0, 0), (.35, 1), (.38, 0), pw=2))
    drum('odaiko', 28.0, 1, .30)
    # 32-34 lift
    play('fx', 32.0, .085, crash, .5, .95, swell=1.98)
    timp_roll('A2', 33.0, 33.97, .25, .8, g=.75)
    play('drum', 30.0, .26, timp, 'Bb2', .9)
    play('drum', 32.0, .28, timp, 'D2', .95)
    play('fx', 30.0, .080, crash, 1.8, .95)

    # ---- 34-38  CHRIST FIRST ----------------------------------------------------------
    # 34.0 the floor drops away and the third turns major, very quietly
    play('sub', 34.0, .15, boom, 2.0, 60, 36.7, noise=.4)
    for sec, m, v in (('vc', 'D3', .7), ('va', 'A3', .7), ('va', 'D4', .7), ('vn2', 'F#4', .85), ('vn2', 'A4', .7), ('vn1', 'E5', .55), ('vn1', 'A5', .5)):
        play('strL', 34.0, .058 * v, st_long, sec, m, 1.0, dyn=[(0, .28), (.3, .34), (.7, .62), (1.0, 1)], rel=.18, vib=14)
    choir(['D3', 'A3', 'F#4', 'A4'], 33.97, 1.03, .062, vowel=.35, dyn=[(0, .15), (.35, .35), (1.03, 1)], rel=.2)
    for i, m in enumerate(('A3', 'D4', 'E4', 'F#4', 'A4', 'B4', 'D5', 'E5', 'F#5', 'A5', 'B5', 'D6')):
        play('keys', 34.25 + .75 * (i / 12) ** .85 + .004 * HAND.uniform(-1, 1), .042 + .003 * i, harp, m, float(HAND.uniform(.72, 1.0)), pan=-.4 + .07 * i)
    play('fx', 34.0, .075, crash, .3, .95, swell=1.0)
    timp_roll('A2', 34.35, 34.97, .15, .62, g=.7)
    # 35.0 the sun
    play('sub', 35.0, .36, boom, 3.6, 90, 36.7, noise=.7)
    drum('odaiko', 35.0, .85, .36)
    play('drum', 35.0, .40, timp, 'D2', 1.0)
    play('fx', 35.0, .15, crash, 3.0, .95)
    play('metal', 35.0, .12, bell, 'D4', 5)
    play('metal', 35.0, .045, bell, 'D5', 4)
    arch = [(0, 0), (.05, .55), (.22, .92), (.7, 1), (1.4, .90), (2.0, .82)]
    arch2 = [(0, .25), (.25, .85), (.5, .92), (.85, .55), (1.0, .4)]
    for (t, d, dy, k) in ((35.0, 2.0, arch, 1.0), (37.0, 1.0, arch2, .80)):
        G = t == 37.0
        br = [('tuba', 'D2', 1), ('bone', 'D3', .9), ('bone', 'B2' if G else 'A2', .8), ('bone', 'G3' if G else 'F#3', .7), ('horn', 'B3' if G else 'A3', .9),
              ('horn', 'D4', 1), ('horn', 'G4' if G else 'F#4', 1.05), ('tpt', 'B4' if G else 'A4', .42), ('tpt', 'D5', .42)]
        for kd, m, v in br:
            play('brass', t, .096 * v * k, brass, kd, m, d, .82, P=5, width=.55, rel=.8 if G else .35, dyn=dy, vib=6)
        sl = [('cb', 'D2', 1), ('vc', 'D3', .9), ('vc', 'B3' if G else 'A3', .7), ('va', 'G4' if G else 'F#4', .8), ('vn2', 'B4' if G else 'A4', .85), ('vn2', 'D5', .8),
              ('vn1', 'B5' if G else 'F#5', 1.05), ('vn1', 'D6' if G else 'A5', .7)]
        for sec, m, v in sl:
            play('strL', t, .074 * v * k, st_long, sec, m, d, dyn=dy, rel=1.2 if G else .35, vib=22, P=10)
        choir(['D2', 'D3', 'B3' if G else 'A3'], t, d, .115 * k, vowel=1, dyn=dy, rel=.9 if G else .4)
        choir(['D4', 'G4' if G else 'F#4', 'B4' if G else 'A4', 'D5', 'G5' if G else 'F#5'], t, d, .092 * k, vowel=1, dyn=dy, rel=.9 if G else .4)
        play('sub', t, .045 * k, subtone, 'D1', d + .3, [(0, 0), (.1, 1), (d, .8), (d + .3, 0)])
    # inner motion so the bloom keeps opening
    for i, m in enumerate(('D4', 'A4', 'D5', 'F#5', 'A5', 'F#5', 'D5', 'A4', 'D4', 'G4', 'B4', 'D5')):
        play('keys', 35.25 + i * .25 + .006 * HAND.uniform(-1, 1), .058, harp, m, float((.95 if i % 2 == 0 else .76) * HAND.uniform(.88, 1.06)), pan=-.3 + .05 * i)
    play('brass', 36.5, .075, brass, 'horn', 'A4', .5, .8, 'soft', P=6, pan=-.2)

    # ---- 38-44  THE CROWN: what does it profit a man ------------------------------------
    pad = [(38, 2, ('B2', 'F#3', 'D4', 'A4')), (40, 2, ('G2', 'D3', 'B3', 'A4')), (42, 1.6, ('A2', 'E3', 'D4', 'A4'))]
    for t, d, ch in pad:
        for sec, m, v in zip(('vc', 'vc', 'va', 'vn2'), ch, (.9, .7, .7, .5)):
            play('strL', t - .1, .015 * v, st_long, sec, m, d + .1, att=.7, rel=.9, vib=10, P=7)
        choir(ch[1:3], t - .1, d, .010, vowel=.0, att=.8, rel=.9)
        play('sub', t, .018, subtone, M(ch[0]) - 12, d + .3, [(0, 0), (.4, 1), (d, .8), (d + .3, 0)])
    lh = [(38, ('B2', 'F#3', 'B3', 'D4', 'F#3', 'B3', 'D4', 'F#3')), (40, ('G2', 'D3', 'G3', 'B3', 'D3', 'G3', 'B3', 'D3')), (42, ('A2', 'E3', 'A3', 'D4', 'E3', 'A3'))]
    g = R()
    for t0, ns in lh:
        for i, m in enumerate(ns):
            play('keys', t0 + i * .25 + (.008 * np.clip(g.standard_normal(), -1.4, 1.8) if i else 0), .105, piano, m, (.55 if i == 0 else .27) * g.uniform(.88, 1.12), 3.4)
    for t, m, v in ((38.0, 'D5', .78), (39.5, 'F#5', .52), (40.0, 'A5', .66), (41.5, 'F#5', .48), (42.0, 'E5', .58), (43.0, 'D5', .46)):
        play('keys', t, .150, piano, m, v, 4.5)
        play('keys', t + .006, .030, piano, M(m) - 12, v * .8, 4.0)
        play('metal', t, .018 * v, bell, M(m) + 12, 2.4, kind='celesta', pan=.2)
    play('metal', 41.0, .036, bell, 'A6', 4.5, kind='high', pan=.25)                        # glint on the crown
    play('metal', 41.045, .018, bell, 'D7', 3.0, kind='high', pan=-.25)
    play('fx', 43.0, .080, crash, .05, .9, swell=.97)
    for sec, m in (('vc', 'A2'), ('cb', 'A1'), ('va', 'E4')):
        play('strL', 43.1, .055, st_long, sec, m, .86, trem=13, dyn=[(0, 0), (.4, .25), (.86, 1)], rel=.04, vib=0)
    timp_roll('A2', 43.3, 43.95, .08, .6, g=.75)

    # ---- 44-50  THE PROOF: three blows ----------------------------------------------------
    hits = [(44, ('G1', 'G2', 'D3', 'G3', 'B3', 'D4', 'G4', 'B4', 'D5'), 'G', 4, .94), (46, ('Bb1', 'F2', 'Bb2', 'F3', 'Bb3', 'D4', 'F4', 'Bb4', 'F5'), 'Bb', 4, 1.0),
            (48, ('C2', 'G2', 'C3', 'G3', 'C4', 'E4', 'G4', 'C5', 'G5'), 'C', 4, 1.07)]
    g = R()
    for n_, (t, ch, r, th, v) in enumerate(hits):
        play('sub', t, .56 * v, boom, 2.6, 120, hz(ch[0]), noise=1.0, tau=.11)
        drum('odaiko', t, 1, .58 * v)
        drum('taiko', t, 1, .46 * v)
        play('drum', t, .40 * v, timp, M(ch[0]) + 12 if M(ch[0]) < 36 else ch[0], 1.0)
        play('fx', t, .34 * v, stone, d=.9, heavy=1.1)
        play('fx', t, .135 * v, crash, 2.2, .9)
        kinds = ('tuba', 'bone', 'bone', 'bone', 'horn', 'horn', 'horn', 'tpt', 'tpt')
        for j, m in enumerate(ch):
            play('brass', t, .112 * v * (1.1, 1, .9, .85, .85, .85, .85, .55, .48)[j], brass, kinds[j], m, 1.5, 1, 'sfz', P=6, width=.6, rel=.4)
        choir([M(ch[1]), M(ch[2]), M(ch[4]), M(ch[5]), M(ch[6]), M(ch[7])], t, 1.5, .098 * v, vowel=1, dyn=[(0, 0), (.05, .9), (.2, 1), (.8, .7), (1.5, .42)], rel=.45)
        for sec, m, sv in (('cb', ch[0], 1), ('vc', ch[2], .9), ('va', ch[5], .7), ('vn2', ch[7], .8), ('vn1', ch[8], .9)):
            play('strL', t, .066 * v * sv, st_long, sec, m, 1.75, dyn=[(0, 0), (.04, 1), (.4, .72), (1.75, .5)], rel=.25, P=9)
        rt = M(ch[1]) if r != 'Bb' else M('Bb2')
        rt = rt + 12 if rt < 45 else rt
        for i in range(2, 16):                           # sixteenths keep running between blows
            acc = 1.0 if i % 4 == 0 else (.7 if i % 2 == 0 else .5)
            cres = (.5 + .4 * i / 16 + .07 * n_) * HAND.uniform(.86, 1.13)
            o_ = i * .125 + (.0026 * np.clip(HAND.standard_normal(), -1.8, 1.8) if i % 4 else 0)
            play('strS', t + o_, .125 * acc * cres, st_short, 'vc', rt + pv[i % 8], .5 + .4 * acc)
            play('strS', t + o_, .090 * acc * cres, st_short, 'va', rt + 12 + [0, 7, th, 7, 0, 7, 12, 7][i % 8], .5 + .4 * acc)
            play('strS', t + o_, .060 * acc * cres, st_short, 'vn2', rt + 24 + [0, 7, th, 7, 0, 7, 12, 7][i % 8], .5 + .4 * acc)
        fill = [(1.0, .5), (1.5, .55), (1.75, .62)] if n_ == 0 else ([(.75, .5), (1.0, .58), (1.5, .62), (1.625, .5), (1.75, .7), (1.875, .6)] if n_ == 1 else
                                                                   [(.75, .55), (1.0, .65), (1.25, .55), (1.5, .72), (1.625, .6), (1.75, .78), (1.875, .8)])
        for o, dv in fill:
            drum('taiko', t + o, dv, .27)
            drum('shime', t + o, dv, .09, float(g.uniform(-.4, .4)))
    # 50-51: A7sus4, everything inhales
    timp_roll('A2', 50.0, 50.95, .22, 1.0, pw=1.5, g=.95, rate=16)
    timp_roll('A1', 50.0, 50.95, .15, .8, pw=1.8, g=.6, rate=13)
    for sec, m, v in (('cb', 'A1', 1), ('vc', 'A2', 1), ('vc', 'E3', .8), ('va', 'D4', .8), ('va', 'G4', .7), ('vn2', 'D5', .8), ('vn1', 'G5', .75), ('vn1', 'E5', .75)):
        play('strL', 50.0, .062 * v, st_long, sec, m, .95, trem=14, dyn=[(0, .28), (.3, .34), (.95, 1)], rel=.03, vib=0)
    choir(['A2', 'E3', 'D4', 'G4', 'A4'], 49.98, .97, .080, vowel=.7, dyn=[(0, .15), (.35, .32), (.97, 1)], rel=.05)
    for m, v in (('A2', 1), ('E3', .8), ('D4', .8), ('G4', .7)):
        play('brass', 50.05, .080 * v, brass, 'horn' if M(m) > 55 else 'bone', m, .90, 1, 'swell', P=5, rel=.04)
    play('fx', 50.0, .115, crash, .04, .95, swell=.955)
    play('fx', 50.0, .085, sweep, .95, 220, 4200, curve((0, 0), (.92, 1), (.95, 0), pw=2.4), wid=1.1)
    for i in range(14):                                  # gold shards finding their places
        play('metal', 50.05 + i * .062, .0065 + .0008 * i, bell, ('D6', 'E6', 'G6', 'A6', 'D7')[(i * 3) % 5], 1.6, kind='celesta', pan=float((-1) ** i * (.8 - .05 * i)))

    # ---- 51  THE NAME ---------------------------------------------------------------------
    T = 51.0
    play('sub', T, .62, boom, 4.4, 120, 36.7, noise=1.0, tau=.12)
    drum('odaiko', T, 1, .60)
    drum('taiko', T, 1, .46)
    play('drum', T, .46, timp, 'D2', 1.1)
    play('fx', T, .30, stone, d=.9)
    play('fx', T, .165, crash, 3.8, .95)
    play('metal', T, .13, bell, 'D4', 5)
    play('metal', T, .055, bell, 'D5', 4.5)
    fin = [(0, 0), (.04, .85), (.16, 1), (.8, .93), (1.6, .80), (2.3, .52), (2.9, .22)]
    for j, (kd, m, v) in enumerate((('tuba', 'D1', .8), ('tuba', 'D2', 1), ('bone', 'A2', .9), ('bone', 'D3', .95), ('bone', 'F#3', .8), ('horn', 'A3', .9), ('horn', 'D4', 1),
                                    ('horn', 'F#4', 1.05), ('horn', 'A4', .8), ('tpt', 'D5', .55), ('tpt', 'F#5', .5), ('tpt', 'A5', .32))):
        play('brass', T, .112 * v, brass, kd, m, 2.9, 1, P=6, width=.6, dyn=fin, rel=.8, vib=6)
    for sec, m, v in (('cb', 'D2', 1), ('vc', 'D3', 1), ('vc', 'A3', .8), ('va', 'D4', .8), ('va', 'F#4', .8), ('vn2', 'A4', .8), ('vn2', 'D5', .85), ('vn1', 'F#5', 1), ('vn1', 'A5', .8), ('vn1', 'D6', .6)):
        play('strL', T, .078 * v, st_long, sec, m, 3.3, P=10, vib=22, rel=1.0, dyn=[(0, 0), (.05, .85), (.3, 1), (1.2, .92), (2.2, .62), (3.3, .22)])
    choir(['D2', 'D3', 'A3'], T, 3.1, .125, vowel=1, dyn=[(0, 0), (.06, .75), (.35, 1), (1.4, .92), (2.3, .6), (3.1, .22)], rel=1.0)
    choir(['D4', 'F#4', 'A4', 'D5', 'F#5', 'A5'], T, 3.1, .098, vowel=1, dyn=[(0, 0), (.06, .75), (.35, 1), (1.4, .92), (2.3, .6), (3.1, .22)], rel=1.0)
    play('sub', T, .060, subtone, 'D1', 4.0, [(0, 0), (.1, 1), (2, .8), (4.0, 0)])
    for i, m in enumerate(('D3', 'A3', 'D4', 'F#4', 'A4', 'D5', 'F#5', 'A5', 'D6')):
        play('keys', 52.05 + i * .055 + .005 * HAND.uniform(-1, 1), .046, harp, m, float((.74 + .03 * i) * HAND.uniform(.9, 1.08)), pan=-.4 + .1 * i)
    play('metal', 52.5, .085, bell, 'D6', 5.0, kind='high')                                 # the ember bell, home
    play('keys', 53.5, .10, piano, 'D4', .42, 3)
    play('keys', 53.5, .08, piano, 'D2', .42, 3)
    play('keys', 53.505, .06, piano, 'A4', .34, 3)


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
    'drum': lambda f: hp(f, 28) * peak(f, 330, .6, -2.0) * peak(f, 1900, .6, 2.0),
    'metal': lambda f: hp(f, 90) * peak(f, 3200, .7, -4) * lp(f, 9500, 1),
    'keys': lambda f: hp(f, 40) * peak(f, 2800, .8, -1.5) * lp(f, 9000, 1),
    'fx': lambda f: hp(f, 35) * peak(f, 3000, .7, -2.5) * lp(f, 11000, 1),
    'sub': lambda f: hp(f, 24, 3) * lp(f, 1400, 1),
}
#         level  hall  cathedral
MIX = {'strL': (1.00, .34, .19), 'strS': (2.25, .23, .055), 'brass': (.92, .34, .19), 'chMa': (1.40, .34, .30), 'chMo': (1.40, .34, .30),
       'chFa': (1.12, .34, .32), 'chFo': (1.12, .34, .32), 'drum': (1.30, .30, .11), 'metal': (1.00, .32, .34), 'keys': (1.10, .28, .16),
       'fx': (.88, .22, .08), 'sub': (.56, .04, .01)}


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
    global BANK, AIR, DRUM, GRAIN
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'score.wav'))
    ap.add_argument('--report', action='store_true', help='per-stem and per-second loudness')
    a = ap.parse_args()
    T0 = time.time()
    BANK, AIR = make_noise()
    DRUM = make_drums()
    GRAIN = make_grains()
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
    for h, dbs in ((9, 4), (14, 3), (21, 2.5), (23, 3), (25, 3), (28, 2), (44, 3), (46, 3), (48, 3), (51, 3)):
        x = tg - h
        duck = np.minimum(duck, -dbs * np.where(x < 0, 0, np.exp(-np.maximum(x, 0) / .09)))
    beat16 = np.arange(N + PAD, dtype=np.float32)[:SR // 2] / SR             # one beat, tiled over the ostinato passages
    lean = np.exp(-np.minimum(beat16 % .125, .125) / .050) * np.where(beat16 < .125, 3.4, np.where((beat16 >= .25) & (beat16 < .375), 2.4, 1.7))
    lean = ndimage.uniform_filter1d(lean, 144, mode='wrap', origin=-60)
    pulse = np.zeros(N + PAD, np.float32)
    for a_, b_ in ((16, 21), (21.5, 34), (44.5, 46), (46.5, 48), (48.5, 50)):
        k = int((b_ - a_) * 2)
        pulse[int(a_ * SR):int(a_ * SR) + k * SR // 2] = np.tile(lean, k)
    duck = np.interp(np.arange(N + PAD) / SR, tg, duck).astype(np.float32)
    duck = db(duck - pulse).astype(np.float32)

    dry = np.zeros((2, N + PAD), np.float32)
    sendH, sendC = np.zeros_like(dry), np.zeros_like(dry)
    for k in STEMS:
        x = spec_filter(stems[k], VOICE[k])
        if k in ('strL', 'strS', 'brass', 'chMa', 'chMo', 'chFa', 'chFo'):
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
    tail = db(np.interp(tt_, [10.9, 11.7, 12.6, 14.0], [0, -16, -34, -60])).astype(np.float32)
    for s, ir in ((sendH, hall), (sendC, cath)):
        w1 = convolve(s[:, :cut], ir)
        n = min(w1.shape[1], N + PAD)
        wet[:, :n] += w1[:, :n] * tail[:n]
        w2 = convolve(s[:, cut:], ir)
        n = min(w2.shape[1], N + PAD - cut)
        wet[:, cut:cut + n] += w2[:, :n]
    # the finale opens into the cathedral
    mix = (dry + wet * db(np.interp(tt_, [0, 50.9, 51.6, 56], [0, 0, 2.0, 3.0])).astype(np.float32))[:, :N]
    print(f'reverb at {time.time() - T0:.1f}s')

    mix *= db(np.interp(tt_[:N], *np.array(RIDE, float).T)).astype(np.float32)
    # mono the lows, remove DC, tame the top
    side = (mix[0] - mix[1]) * .44
    mid = (mix[0] + mix[1]) * .5
    side = signal.sosfilt(signal.butter(2, 130, 'hp', fs=SR, output='sos'), side)
    mix = np.stack([mid + side, mid - side])
    mix = signal.sosfilt(signal.butter(2, 26, 'hp', fs=SR, output='sos'), mix, axis=-1).astype(np.float32)
    # weight under the floor, ease the two octaves where massed voices pile up, only a little air on top
    mix = spec_filter(mix, lambda f: peak(f, 950, .85, -3.8) * peak(f, 230, .5, -.8) * db(1.2 / (1 + (2600 / f) ** 2)) * db(2.6 / (1 + (f / 92) ** 2)))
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


DRIVE = -3.6                     # keeps the glue and limiter light here: mix.py does the final limiting
# the engineer's hand on the fader (time, dB): the story's dynamics before any compression
RIDE = [(0, 0), (3.98, 0), (4.0, -1.5), (7.9, -.5), (8.93, -1.5), (8.99, 0), (11.6, 0), (13.98, 0), (13.995, .5), (15.9, -1), (16.4, -2), (18, -1.5), (20.4, -1), (20.9, -2), (20.985, -3.5), (20.998, 1), (21.9, .5),
        (22, -1), (25.9, -1), (30, -1.5), (33.97, -1.2), (34.03, -6), (34.5, -5), (34.9, -3.6), (34.98, -4), (34.998, .3), (37.4, -1), (38.3, -.5), (39, 1), (43.0, 1.5), (43.6, 0), (43.985, -1), (43.998, 0),
        (49.9, 0), (50.1, -1.5), (50.6, -5), (50.9, -6.5), (50.98, -8), (50.998, .8), (52, .5), (56, .5)]


def report(mix, stems):
    tm, lm = momentary(mix)
    print('sec   mix |' + ''.join(f'{k:>7}' for k in STEMS))
    L = {k: momentary(stems[k][:, :N])[1] for k in STEMS}
    for s in np.arange(.5, 56, .5):
        j = np.argmin(abs(tm - (s + .4)))
        print(f'{s:5.1f} {lm[j]:6.1f} |' + ''.join(f'{max(-99, L[k][j]):7.0f}' for k in STEMS))


if __name__ == '__main__':
    main()
