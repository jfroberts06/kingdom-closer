#!/usr/bin/env python
"""ELLIOTT ARMY - sound effects and final mix. Pure synthesis on top of score.wav: numpy + scipy, no samples.

    /tmp/claude-0/s/787508516135/scratchpad/bench/venv/bin/python audio/mix.py [--sfx out/sfx.wav] [--check]

Writes audio/mix.wav: 56.000 s, 48 kHz, 24-bit stereo, -14 LUFS integrated, true peak under -1 dBTP.
--sfx also writes the effects stem alone; --check runs blind onset detection on stem and mix.

Film time = shot start + local time. Every hit below sits on its exact sample; whatever leads into a hit stops
before it, and the big ones fall into a hole: see BREATH.
Heard: fire in iron channels, a pile driver behind concrete, a cast-iron plate, massed boots (RANKS), torches,
hammer and sword, a flight between steel racks, a ball chain, and three slams in three materials.
"""
import argparse
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import score as S                 # DSP toolbox only (noise bank, modal synthesis, halls, limiter); nothing is composed here
import numpy as np
from scipy import ndimage, signal
from scipy.io import wavfile

SR, N = S.SR, S.N
PAD = 8 * SR
db, hz, tt, modal, pan_g = S.db, S.hz, S.tt, S.modal, S.pan_g
TARGET, CEIL = -14.0, -1.8       # LUFS, dBTP. The extra room is for the AAC encoder, which overshoots by about .6 dB

# (time, name): what the effects stem must hit. Checked blind by --check.
HITS = [(2.0, 'ignite')] + [(4 + i * .5, f'wall pulse {i + 1}') for i in range(8)] + \
    [(8.0, 'crack 1'), (8.25, 'crack 2'), (8.5, 'crack 3'), (8.75, 'crack 4'), (9.0, 'WALL BREAKS'), (14.0, 'IRON PLATE')] + \
    [(16.5 + i * .5, f'rank {i + 1}') for i in range(9)] + \
    [(21.0, 'EVERYONE'), (23.0, 'hammer 1'), (25.0, 'hammer 2'), (28.0, 'sword plants'), (30.0, 'the den'), (35.0, 'sun breaks'), (41.0, 'glint'),
     (44.0, 'MIND'), (46.0, 'BODY'), (48.0, 'SPIRIT'), (51.0, 'THE NAME'), (52.5, 'light sweep')]

SPARKLE = ('glint', 'light sweep')                     # judged above 2 kHz

rng = np.random.default_rng(50016 + 56)
U = rng.uniform


# ---------------------------------------------------------------------------------------- mixer
BUS = {}


def put(t, x, lvl, room=0., hall=0., cath=0., bus='fx', pan=None, by='pk', fat=0.):
    """lvl dB: sample peak ('pk') or loudest 100 ms rms ('rms'). Sends feed three spaces. fat saturates: weight without peak."""
    if x.ndim == 1:
        x = S.stereo(x, pan or 0.)
    elif pan is not None:
        l, r = pan_g(pan)
        x = np.stack([x[0] * np.float32(l * 1.414), x[1] * np.float32(r * 1.414)])
    if fat:
        x = np.tanh(x * np.float32(fat / np.abs(x).max()))
    if by == 'pk':
        ref = np.abs(x).max()
    else:
        w = int(.1 * SR)
        p = (x ** 2).mean(0)
        ref = np.sqrt(ndimage.uniform_filter1d(p, min(w, len(p)), mode='constant').max())
    g = db(lvl) / (ref + 1e-9)
    i = int(round(t * SR))
    j = max(0, -i)
    i = max(0, i)
    n = min(x.shape[1] - j, N + PAD - i)
    act = 'a' if t < 11.98 else 'b'                    # act one's reverb is swallowed for the hush
    for k, s in ((bus, 1.), ('room' + act, room), ('hall' + act, hall), ('cath' + act, cath)):
        if s:
            if k not in BUS:
                BUS[k] = np.zeros((2, N + PAD), np.float32)
            BUS[k][:, i:i + n] += x[:, j:j + n] * np.float32(g * s)


def env(*pts, pw=1.):
    xs, ys = np.array(pts, float).T
    return lambda t: np.interp(t, xs, ys).astype(np.float32) ** pw


def oct_(f, fc, w):
    """gaussian band, w octaves wide"""
    return np.exp(-.5 * (np.log2(np.maximum(f, 5) / fc) / w) ** 2)


def air(d, H, amp=None, width=1., seg=1024):
    """noise through any filter H(f, t): every whoosh, wind and breath. amp(t) is applied at sample rate afterwards."""
    n = int(d * SR)
    x = rng.standard_normal((2, n + seg)).astype(np.float32)
    if width != 1:
        m = x.mean(0) * 1.414
        x = np.stack([m * (1 - width) + x[0] * width, m * (1 - width) + x[1] * width])
    f, t, X = signal.stft(x, SR, nperseg=seg, noverlap=seg * 3 // 4)
    X *= H(np.maximum(f, 10)[:, None], np.clip(t, 0, d)[None]).astype(np.float32)
    y = signal.istft(X, SR, nperseg=seg, noverlap=seg * 3 // 4)[1][:, :n].astype(np.float32)
    y /= np.sqrt((y ** 2).mean()) + 1e-9
    return y * amp(tt(d)[:n]) if amp is not None else y


def rush(d, f0, f1, wid=.9, pw=1., curve=2.4, gap=.012, width=.8, top=0.):
    """air dragged toward a hit at t = d: rises as it accelerates, stops `gap` before"""
    def H(f, t):
        c = f0 * (f1 / f0) ** ((t / d) ** pw)
        return oct_(f, c, wid) + top * oct_(f, c * 4.5, .8) * (t / d) ** 2
    e = d - gap
    return air(d, H, lambda t: np.clip(t / e, 0, 1) ** curve * np.clip((e - t) / .006, 0, 1), width)


def flyby(d, t0, fc, r=.10, dop=.28, side=0., wid=1.1, low=.5, flange=.55):
    """something large passes the lens at t0: doppler, a ground reflection that sweeps a comb through it, pan across"""
    def H(f, t):
        x = (t - t0) / r
        k = 1 - dop * x / np.sqrt(1 + x * x)
        c = fc * k
        tau = .0011 * np.sqrt(.15 + (x * .35) ** 2)
        return (oct_(f, c, wid) + low * oct_(f, c * .22, .9)) * (1 + flange * np.cos(2 * np.pi * f * tau)) / (1 + flange)
    y = air(d, H, None, .75, 512)
    t = tt(d)[:y.shape[1]]
    x = (t - t0) / r
    a = (1 + x * x) ** -.85 * np.clip(t / .05, 0, 1) * np.clip((d - t) / .08, 0, 1)
    p = side * (.35 + .65 * (.5 + .5 * np.tanh(x * .8)))
    l, r_ = pan_g(p)
    return np.stack([y[0] * a * l, y[1] * a * r_]).astype(np.float32) * 1.414


def click(d=.004, hpf=1500):
    """the first millisecond of any contact"""
    n = int(d * 6 * SR)
    x = rng.standard_normal(n).astype(np.float32) * np.exp(-np.arange(n) / (d * SR * .5))
    x = signal.sosfilt(signal.butter(1, hpf, 'hp', fs=SR, output='sos'), x).astype(np.float32)
    x[0] = np.sign(x[1] or 1) * np.abs(x).max()
    return x


def sub(hi, root, d=2.6, tau=.11, drive=1.6, tail=.15):
    """pressure drop that settles on the root; saturated so a phone hears it too"""
    t = tt(d)
    ph = 2 * np.pi * (root * t + (hi - root) * tau * (1 - np.exp(-t / tau)))
    e = np.exp(-t / (d * tail)) * np.minimum(1, t / .0015) * np.minimum(1, (d - t) / .2)
    return (np.tanh(drive * np.sin(ph)) / np.tanh(drive) * e).astype(np.float32)


def body(lo, hi, n, d, t60=.5, tilt=.6, spread=.5):
    """dense modes of a heavy solid"""
    f = np.sort(lo * (hi / lo) ** rng.random(n))
    x = modal(f, (f / lo) ** -tilt * U(.4, 1, n), t60 * (f / lo) ** -spread, d, phase=np.where(rng.random(n) < .5, 0, np.pi) + U(-.6, .6, n))
    return x * np.minimum(1, tt(d) / .0004)


def crush(d, tau, fc, wid=1.3, grit=900, dark=.5):
    """rock grinding itself to gravel: noise broken up by random grit, darkening as it settles"""
    y = air(d, lambda f, t: oct_(f, fc * (1 - dark * np.minimum(1, t / d)), wid), None, .7, 512)
    n = y.shape[1]
    g = (rng.random(n // 32 + 2) < grit * 32 / SR).astype(np.float32) * U(.3, 1, n // 32 + 2)
    g = np.repeat(ndimage.maximum_filter1d(g, 2), 32)[:n]
    g = signal.lfilter([.06], [1, -.94], g)
    t = tt(d)[:n]
    return (y * (.12 + g) * np.exp(-t / tau) * np.minimum(1, t / .0006)).astype(np.float32)


# ---------------------------------------------------------------------------------------- grains: one tile, one shard, one pebble
def grains():
    G = {}
    G['boot'] = []                                     # a heavy sole flat on concrete: thud, slap, a scuff, the heel a moment behind
    for i in range(48):
        d = .20
        t = tt(d)
        f1 = U(54, 78)
        x = np.sin(2 * np.pi * (f1 * t + U(60, 110) * .012 * (1 - np.exp(-t / .012)))) * np.exp(-t / U(.030, .055))
        x += modal(U(170, 760, 5), U(.2, .6, 5), U(.03, .07, 5), d, phase=U(0, 6.28, 5)) * .5
        z = rng.standard_normal(len(t))
        x += signal.lfilter(*signal.butter(1, [350, 2100], 'bp', fs=SR), z) * np.exp(-t / U(.007, .014)) * 1.1
        x += signal.lfilter(*signal.butter(1, [2300, 6500], 'bp', fs=SR), z) * np.exp(-t / U(.010, .024)) * .35
        h = int(U(.010, .024) * SR)
        x[h:] += .35 * x[:-h]
        G['boot'].append((x * np.minimum(1, t / .0004) * np.minimum(1, (d - t) / .03)).astype(np.float32))
    G['rebar'] = []                                    # reinforcing steel torn out of concrete
    for i in range(24):
        b = U(420, 1500)
        d = float(U(.25, .7))
        x = modal(b * np.array([1, 2.756, 5.404, 8.93]), [1, .7, .35, .15], d * np.array([.9, .7, .4, .2]), d, phase=U(0, 6.28, 4), beat=3.)
        t = tt(d)
        G['rebar'].append((x * np.minimum(1, t / .0003) * np.minimum(1, (d - t) / .05)).astype(np.float32))
    G['stone'] = []
    for i in range(40):
        k = 7
        f = U(170, 1500, k) * (1 if i % 4 else .55)
        x = modal(f, U(.3, 1, k), U(.03, .13, k), .22, phase=U(0, 6.28, k))
        q = 700
        x[:q] += signal.lfilter([.35], [1, -.65], rng.standard_normal(q)) * np.exp(-np.arange(q) / U(60, 220)) * .9
        G['stone'].append((x * np.minimum(1, tt(.22) / .0003)).astype(np.float32))
    G['grit'] = []                                     # crackle, sand, sparks
    for i in range(32):
        n = int(U(60, 420))
        x = rng.standard_normal(n) * np.exp(-np.arange(n) / (n / 5))
        x = signal.lfilter(*signal.butter(2, [U(1200, 3000), U(5000, 13000)], 'bp', fs=SR), x)
        G['grit'].append((x / np.abs(x).max()).astype(np.float32))
    G['tink'] = []                                     # hot scale, embers of steel, the balls of a chain
    for i in range(24):
        b = U(2600, 5600)
        f = b * np.array([1, 2.41, 3.1])
        x = modal(f, [1, .5, .3], [U(.05, .30), .08, .05], .3, phase=U(0, 6.28, 3))
        G['tink'].append((x * np.minimum(1, tt(.3) / .0002)).astype(np.float32))
    for k in G:
        G[k] = [np.float32(g / np.abs(g).max()) for g in G[k]]
    return G


def scatter(kind, ts, amps, pans, d):
    """a cloud of grains"""
    o = np.zeros((2, int(d * SR) + SR), np.float32)
    P = GR[kind]
    l, r = pan_g(np.asarray(pans, float))
    for t, a, pl, pr in zip(ts, amps, l, r):
        if t < 0 or t >= d:
            continue
        x = P[int(rng.integers(len(P)))]
        i = int(t * SR)
        o[0, i:i + len(x)] += x * np.float32(a * pl)
        o[1, i:i + len(x)] += x * np.float32(a * pr)
    return o


def poisson(rate, d):
    """event times for a rate that changes: rate(t) per second"""
    t = np.arange(0, d, .001)
    return t[rng.random(len(t)) < rate(t) * .001] + rng.random() * .001


def spray(kind, count, decay, d, tail, spread=.9, skew=2., t0=.0):
    """debris: arrivals thin out exponentially, later pieces are smaller and further off"""
    ts = t0 + rng.exponential(decay, count)
    return scatter(kind, ts, rng.random(count) ** skew * np.exp(-ts / tail), U(-spread, spread, count), d)


# ---------------------------------------------------------------------------------------- big things
def slam(t, root, lvl=0., heavy=1., f1=120, d=3., chips=1., bright=1.):
    """a great weight meets concrete: click, crack, body, sub, crushed rock, ring of dust, chips"""
    put(t, click(.0035, 900), -7 + lvl, hall=.25)
    put(t, body(70, 1700, 46, 1.8, .85 * heavy, .55), -5.5 + lvl, hall=.22, cath=.10, fat=2.6)
    put(t, body(900, 6500, 34, .6, .20, .3), -11 + lvl + 3 * (bright - 1), room=.3, hall=.25, fat=2.)
    put(t, crush(1.3, .13 * heavy, 900 * bright), -7 + lvl, hall=.25, cath=.06, fat=2.2)
    put(t, sub(f1, root, d), -9 + lvl, bus='sub')
    put(t, sub(f1 * 2.4, root * 2, .6, .03, 1.4), -11 + lvl)                                      # knock in the chest, heard on small speakers
    put(t + .012, air(2.2, lambda f, s: oct_(f, 1400 * (1 - .72 * np.minimum(1, s / 1.4)), 1.3) + .5 * oct_(f, 160, .9),
                      env((0, 0), (.03, 1), (.30, .55), (1.1, .15), (2.2, 0), pw=1.6)), -21 + lvl, hall=.35, by='rms')
    if chips:
        n = int(150 * chips)
        put(t + .05, spray('stone', n, .32, 2.2, .7, skew=1.8), -12 + lvl, hall=.30, room=.15, fat=2.2)
        put(t + .03, spray('grit', n * 3, .28, 1.8, .6), -15 + lvl, room=.2, hall=.15, fat=2.)


def anvil(v=1.):
    """hammer, hot blade, anvil. Inharmonic partials in split pairs so the ring beats, over a hammer-face thunk"""
    d = 4.2
    f0 = hz('E6')                                      # the main ring agrees with the score, nothing above it does
    r = np.array([.243, .409, .613, 1, 1.468, 2.093, 2.557, 3.386, 4.079, 5.03, 6.13, 7.72, 9.4])
    a = np.array([.55, .45, .38, .62, .60, .72, .52, .55, .36, .32, .22, .16, .10])
    q = np.array([.16, .30, .55, 3.4, 2.3, 1.9, 1.5, 1.1, .85, .6, .45, .32, .2])
    out = []
    for s in (-1, 1):
        ph = U(-.5, .5, len(r))
        out.append(modal(f0 * r * (1 + s * U(.0004, .0016, len(r))), a, q, d, phase=ph)
                   + .7 * modal(f0 * r * (1 + s * .0021), a, q * .8, d, phase=ph + .3))
    x = np.stack(out)
    x = .74 * x + .26 * x[::-1]                        # wide, but the two sides still agree when a phone sums them
    t = tt(d)
    return (x * np.minimum(1, t / .00025) * np.minimum(1, (d - t) / .3)).astype(np.float32)


def blade(d=5.2):
    """long steel: bending modes (free bar 1 : 2.756 : 5.40 : 8.93), quivering at 6.1 Hz like the picture"""
    f0 = hz('E6') / 2.756
    r = np.array([1, 2.065, 2.756, 5.404, 6.7, 8.933, 11.9, 13.34, 18.6])
    a = np.array([.25, .24, .80, .85, .20, .60, .20, .34, .16])
    q = np.array([3.0, 4.6, 4.8, 3.4, 2.4, 2.2, 1.4, 1.1, .7])
    t = tt(d)
    out = []
    for s in (-1, 1):
        quiver = 1 + .42 * np.exp(-2.3 * t) * np.cos(2 * np.pi * 6.1 * t + .6 + s * .5) + .18 * np.exp(-1.1 * t) * np.sin(2 * np.pi * 9.3 * t + s)
        out.append(modal(f0 * r * (1 + s * .0006), a, q, d, phase=U(-.4, .4, 9), beat=1.4) * quiver)
    return (np.stack(out) * np.minimum(1, t / .0003) * np.minimum(1, (d - t) / .8)).astype(np.float32)


def chime(notes, d=4.5, t60=3.6, mallet=.3):
    """struck tube: hum, strike tone and the stretched partials that make it metal, not organ"""
    o = np.zeros((2, int(d * SR)), np.float32)
    r = np.array([.5, 1, 1.506, 2.0, 2.76, 3.76, 5.40, 6.9])
    a = np.array([.14, 1, .16, .42, .34, .18, .12, .06])
    q = t60 * np.array([1.1, 1, .7, .66, .42, .28, .16, .1])
    t = tt(d)
    for i, (dt, m, v, p) in enumerate(notes):
        k = int(dt * SR)
        l, r_ = pan_g(p)
        for c, g in ((0, l), (1, r_)):
            x = modal(hz(m) * r * (1 + (c - .5) * .0009), a, q, d, phase=U(-.3, .3, 8), beat=.7)
            x[:300] += rng.standard_normal(300) * np.exp(-np.arange(300) / 45) * mallet
            o[c, k:] += ((x * np.minimum(1, t / .0004) * np.minimum(1, (d - t) / .6))[:len(t) - k] * np.float32(v * g))
    return o


def whip(t, up=.22, down=.20, fc=1900, lvl=-24, side=0., hall=.08, bus='fx', hit=False):
    """hard cut: a breath of air that peaks on the splice (or, if a hit sits there, stops just short of it)"""
    d = up + down
    x = air(d, lambda f, s: oct_(f, fc * np.where(s < up, .28 + .72 * (s / up) ** 1.4, 1 - .62 * np.minimum(1, (s - up) / down)), .95) + .25 * oct_(f, 260, .8),
            lambda s: np.where(s < up, np.clip(s / up, 0, 1) ** 2.6, np.exp(-np.maximum(s - up, 0) / (down * .26)) * np.clip((d - s) / .03, 0, 1)), .85, 512)
    if hit:
        s = tt(d)[:x.shape[1]]
        x = x * (np.clip((up - .014 - s) / .008, 0, 1) + .5 * np.clip((s - up - .03) / .03, 0, 1)).astype(np.float32)
    if side:
        p = side * np.tanh((tt(d)[:x.shape[1]] - up) / .06)
        l, r = pan_g(p * .8)
        x = np.stack([x[0] * l, x[1] * r]).astype(np.float32) * 1.414
    put(t - up, x, lvl, hall=hall, by='rms', bus=bus)


def iron(root, d=4.5, bright=1., damp=1., third=2.38):
    """a cast-iron plate the size of a house: free-plate modes in split pairs, the low ones pulled onto the
    chord so it belongs to the music. third: 2.38 minor, 2.52 major, 2.25 none (a ninth)"""
    r = np.array([1, 1.5, third, 4.0, 4.24, 6.0, 6.71, 8.9, 9.6, 11.9, 14.2, 17.5, 22.])
    a = np.array([.90, .45, .85, .75, .42, .62, .45, .42, .33, .30, .22, .16, .10]) * r ** (.22 * (bright - 1))
    if third < 2.3:
        a[2] *= .5
    q = np.array([3.0, 2.7, 3.4, 3.0, 2.5, 2.2, 1.9, 1.6, 1.3, 1.0, .75, .5, .32]) * damp
    out = [modal(root * r * (1 + s * U(.0003, .0012, 13)), a, q, d, phase=U(-.4, .4, 13), beat=1.2) for s in (-1, 1)]
    x = np.stack(out)
    x = .72 * x + .28 * x[::-1]
    t = tt(d)
    return (x * np.minimum(1, t / .0003) * np.minimum(1, (d - t) / .6)).astype(np.float32)


def stomp(k, late=.007):
    """k pairs of boots, one step. The first is exactly on the beat; the crowd lands within a breath of it, wider and further off"""
    n = int(.62 * SR)
    near, far = np.zeros((2, n), np.float32), np.zeros((2, n), np.float32)
    B = GR['boot']
    for j in range(k):
        x = B[int(rng.integers(len(B)))]
        i = 0 if j == 0 else int(min(.034, abs(rng.normal(.003, late)) + .004 * (j / k)) * SR)
        depth = j / max(k, 12)
        l, r = pan_g(0 if j == 0 else U(-1, 1) * min(1, .3 + k / 40))
        g = np.float32((1 if j == 0 else .85 * U(.55, 1.1)) * (1 - .55 * depth))
        o = near if depth < .35 else far
        o[0, i:i + len(x)] += x * g * np.float32(l)
        o[1, i:i + len(x)] += x * g * np.float32(r)
    if k > 6:
        far = S.spec_filter(far, lambda f: S.lp(f, 2300, 1))
    return near + far


def lamp(t, lvl, pan=0.):
    """a stadium lamp thrown: contactor, then the filament hum for a blink"""
    put(t, body(420, 3400, 12, .22, .05, .3), lvl, room=.4, hall=.35, pan=pan, fat=1.5)
    d = .30
    s = tt(d)
    hum = sum(np.sin(2 * np.pi * 120 * k * s + k) / k for k in (1, 2, 3, 5, 7)) * np.exp(-s / .07) * np.minimum(1, s / .002)
    put(t, hum.astype(np.float32), lvl - 9, room=.3, pan=pan)


def flame(d, bright=1., tail=.45):
    """fire taking hold: a low cough, then a roar that opens outward"""
    x = air(d, lambda f, t: oct_(f, (380 + 2500 * bright * np.exp(-t / .45)) * np.minimum(1, .35 + t / .12) + 60, 1.15) + .8 * oct_(f, 120, .9) * np.exp(-t / .5), None, 1., 512)
    n = x.shape[1]
    s = tt(d)[:n]
    fl = 1 + .45 * ndimage.gaussian_filter1d(rng.standard_normal(n), SR * .012, mode='wrap') / .023 * .5
    m = x.mean(0)
    w = np.minimum(1, .25 + s / .5)
    return np.stack([m + (x[0] - m) * w, m + (x[1] - m) * w]).astype(np.float32) * (np.clip(fl, .3, 2) * np.minimum(1, .10 + s / .07) * np.exp(-s / tail) ** .8 * np.clip((d - s) / .05, 0, 1)).astype(np.float32)


def upright(t, side, k=0, lvl=-21, r=.05):
    """a steel rack upright with a lit tube on it goes past the lens: a hard-edged slice of air, the steel humming as the
    air tears off it (doppler down a fourth), the tube's buzz"""
    put(t - .4, flyby(.8, .4, 980 * (1 + .12 * (k % 3)), r, .32, side, .7, .7, .75), lvl, room=.10, hall=.12, by='rms', bus='wind')
    d = .7
    s = tt(d)
    x = (s - .3) / (r * 1.3)
    k_ = 1 - .15 * x / np.sqrt(1 + x * x)
    ph = 2 * np.pi * np.cumsum(k_) / SR
    f0 = 165 * (1, 1.335, 1.122, 1.498)[k % 4]
    hum = sum(a * np.sin(f0 * m * ph + p) for m, a, p in ((1, .5, 0), (2.76, .8, 1.1), (5.40, .7, 2.3), (8.93, .45, .4), (13.3, .22, 1.9)))
    buzz = .10 * np.sign(np.sin(120 * ph)) * (.5 + .5 * np.sin(3400 * ph))
    y = (hum + buzz) * (1 + x * x) ** -1.1 * np.clip(s / .05, 0, 1) * np.clip((d - s) / .1, 0, 1)
    put(t - .3, y.astype(np.float32), lvl - 6, room=.08, hall=.25, pan=side * .75, by='rms', bus='wind')


def crossbar(t, k=0, floor=False, lvl=-18):
    """a loaded bar crosses the whole canyon and goes by an arm's length away: low pressure wave, plates ticking on the sleeve"""
    put(t - .45, flyby(.95, .45, 300 if floor else 420, .055, .30, 0., .9, .9, .5), lvl, room=.10, hall=.15, by='rms', bus='wind')
    for i, dt in enumerate((.035, .085, .155)):
        put(t + dt, iron(410 * (1 + .09 * i + .05 * k), .8, 1.3, .10, 2.25), lvl - 8 - 4 * i, room=.12, hall=.25, pan=(-1) ** (i + k) * .5)


# ---------------------------------------------------------------------------------------- THE SOUND OF THE FILM
RANKS = (2, 5, 11, 22, 42, 72, 110, 160, 220)         # boots per rank as the formation fills

E1, A1, C1 = 41.203, 55.0, 32.703


def design():
    # ---- s01 THE SPARK 0-4 -------------------------------------------------------------
    put(.0, air(2.0, lambda f, t: oct_(f, 210, 1.1) + .10 * oct_(f, 3200, .9), env((0, 0), (.6, .5), (1.6, .9), (1.95, .3), (1.985, 0))), -50, by='rms', hall=.4)
    ts = poisson(lambda t: 5 + 9 * t, 1.94)                                                       # the ember spits as it falls
    put(.0, scatter('grit', ts, U(.1, 1, len(ts)) ** 2, -.5 * np.sin((1 - ts / 2) * 3.7) * (1 - ts / 2) + U(-.1, .1, len(ts)), 2.), -34, room=.4, hall=.3)
    put(1.40, rush(.60, 200, 1900, .8, curve=3., gap=.045, width=.4), -34, hall=.15, by='rms')
    T = 2.0                                                                                        # it touches the iron
    put(T, click(.002, 1500), -14, hall=.35, cath=.15)
    put(T, iron(E1 * 4, 3.4, .8, .8), -17, hall=.4, cath=.25)
    put(T, body(150, 2200, 22, .6, .20, .4), -14, hall=.35, cath=.15, fat=1.8)
    put(T, sub(110, E1, 2.0, .07, 1.5), -15, bus='sub')
    put(T, sub(220, E1 * 2, .5, .05, 1.3), -19, hall=.15)
    put(T, flame(1.98, 1.1, .85), -19.5, hall=.25, cath=.08, by='rms')
    ts = poisson(lambda t: 240 * np.exp(-t / .16) + 60 * np.exp(-t / .9) + 14, 1.95)               # molten metal racing out along the channels
    put(T + .004, scatter('grit', ts, U(.1, 1, len(ts)) ** 1.6, np.clip(ts / .9, .08, 1) * U(-1, 1, len(ts)), 2.), -18, room=.3, hall=.25, fat=1.8)
    put(T + .10, air(1.85, lambda f, t: oct_(f, 6200 - 1500 * t / 1.85, .6) + .5 * oct_(f, 2700, .5), env((0, 0), (.3, 1), (1.2, .45), (1.8, .30), (1.85, 0)), 1.), -36, hall=.3, by='rms')

    # ---- s02 THE WALL 4-8 --------------------------------------------------------------
    whip(4.0, .26, .16, 900, -23, .4, hit=True)
    put(4.0, air(4.0, lambda f, t: oct_(f, 5200, .9) + .5 * oct_(f, 1900, .8), env((0, 0), (.05, .8), (3.9, 1), (3.93, 0), (4.0, 0)), 1.), -41.5, by='rms')          # rain in the dark
    ts = np.sort(U(.1, 3.9, 13))
    for s in ts:                                                                                  # drips off the wall
        d = .09
        x = np.sin(2 * np.pi * (U(700, 1100) * tt(d) + U(3000, 6000) * tt(d) ** 2)) * np.exp(-tt(d) / .016) * np.minimum(1, tt(d) / .001)
        put(4 + s, x.astype(np.float32), U(-40, -33), hall=.7, cath=.4, pan=U(-.9, .9))
    for i in range(8):                                                                             # the pile driver behind it: same blow, eight times, no mercy
        t, v = 4 + i * .5, (1.2, -.6, 1.4, .3, 1.2, .8, 2.4, 2.6)[i]
        put(t, click(.003, 700), -15 + v, hall=.15)
        put(t, body(58, 620, 30, 1.0, .38, .6), -8.5 + v, room=.12, hall=.22, cath=.06, fat=2.8)
        put(t, iron(E1 * 2, 1.0, .8, .16), -12 + v, room=.2, hall=.25, fat=1.8)
        put(t, crush(.42, .06, 700, 1.2, 700), -12.5 + v, hall=.22, fat=2.)
        put(t, sub(118, E1, .46, .045, 1.8), -12 + v, bus='sub')
        put(t + .010, spray('grit', 26 + 4 * i, .07, .4, .3), -23 + v, room=.3, hall=.2)
    put(4.0, air(3.95, lambda f, t: oct_(f, 62, .45) + .16 * oct_(f, 340, .4) * (1 + .6 * np.sin(2 * np.pi * 2 * t)), env((0, 0), (.1, .6), (3.86, 1), (3.94, 0)), .6, 4096), -35, by='rms')

    # ---- s03 THE BREAK 8-12 ------------------------------------------------------------
    for i, t in enumerate((8.0, 8.25, 8.5, 8.75)):                                                 # the fissures lurch, each further than the last
        v = (.6, -.6, .6, 2.2)[i]
        put(t, click(.0025, 1100), -11 + v, hall=.22)
        put(t, body(130, 1300, 30, .5, .17, .5), -9 + v, hall=.2, fat=2.4)                           # the slab lets go
        put(t, body(1300, 6400, 26, .3, .06, .3), -11 + v, hall=.22, room=.2, fat=1.8)               # dry snap
        put(t, sub(180, 52, .4, .035, 1.7), -12 + v)
        q = np.concatenate([[.0], np.cumsum(rng.exponential(.009, 14 + 6 * i))])                    # and keeps running after the bang
        put(t + .006, scatter('grit', q, np.exp(-q / .07) * U(.4, 1, len(q)), np.linspace(0, (-1) ** i * .9, len(q)), .24), -10 + v, room=.35, hall=.2, fat=1.6)
        q = rng.exponential(.045, 10 + 8 * i)
        put(t + .008, scatter('stone', q, U(.1, .8, len(q)) ** 1.5, U(-.9, .9, len(q)), .24), -14 + v, hall=.3, fat=1.8)
        q = rng.exponential(.05, 2 + i)
        put(t + .012, scatter('rebar', q, U(.2, .8, len(q)), U(-.8, .8, len(q)), .24), -21 + v, hall=.4)          # steel inside it, singing
    ts = poisson(lambda t: 18 + 190 * t ** 2.2, .90)
    ts = ts[(ts % .25 < .212)]
    put(8.0, scatter('grit', ts, U(.05, 1, len(ts)) ** 2.4 * (.4 + ts), U(-.9, .9, len(ts)), .91), -18, room=.3, hall=.15, fat=1.6)
    n = int(.90 * SR)                                                                              # stick-slip groan of the wall under load
    t = np.arange(n) / SR
    f = 21 + 34 * t ** 1.6 + 3 * np.sin(2 * np.pi * 4.3 * t)
    loose = np.random.default_rng(131)
    f = f * (1 + .16 * np.interp(t, np.linspace(0, 1, 90), loose.standard_normal(90)))
    saw = np.minimum(0, signal.lfilter([1, -1], [1], (np.cumsum(f) / SR) % 1.)) * (1 + .5 * np.interp(t, np.linspace(0, 1, 60), rng.standard_normal(60)))
    saw = ndimage.gaussian_filter1d(saw, .00026 * SR)
    gr = S.spec_filter(np.stack([saw, np.roll(saw, 41)]).astype(np.float32), lambda f: S.reso(f, 155, 30) + .8 * S.reso(f, 330, 46) + .5 * S.reso(f, 690, 90) + .22 * S.reso(f, 1300, 180))
    e_ = np.sqrt(ndimage.uniform_filter1d((gr ** 2).mean(0), 4800)) + 1e-9
    gr = np.tanh(gr / (1.9 * e_)) * e_
    put(8.0, gr * (t ** 1.3 * np.clip((.89 - t) / .02, 0, 1)).astype(np.float32), -18.5, hall=.2, by='rms')
    put(8.0, rush(1.0, 220, 2700, 1., curve=3.2, gap=.095), -24, by='rms')
    T = 9.0                                                                                        # BREAK
    put(T, click(.006, 500), -7, hall=.3, cath=.12)
    put(T, body(62, 1100, 50, 1.8, .85, .5), -7, hall=.25, cath=.1, fat=2.8)
    put(T, body(900, 7000, 44, .9, .28, .3), -10, hall=.35, cath=.1, fat=2.4)
    put(T, crush(1.9, .26, 1100, 1.5, 1200), -7.5, hall=.3, fat=2.4)
    put(T, sub(138, E1, 2.6, .20, 1.8), -7.5, bus='sub')
    put(T, sub(290, 82, .5, .04, 1.5), -12)
    put(T + .012, spray('stone', 520, .42, 2.9, 1.1, skew=1.9), -8, hall=.35, fat=2.6)
    put(T + .010, spray('grit', 700, .30, 2.4, .9), -13, room=.2, hall=.25, fat=2.2)
    put(T + .020, spray('rebar', 40, .45, 2.4, .9, skew=1.6), -17, hall=.5, cath=.2, fat=1.6)
    put(T + .01, air(2.9, lambda f, t: oct_(f, 170 + 1900 * np.exp(-t / .30), 1.2) + .8 * oct_(f, 80, .8),
                     env((0, 0), (.02, 1), (.3, .55), (1.2, .22), (2.9, 0), pw=1.5)), -18.5, hall=.3, by='rms')
    for t, sd, fc, lv in ((9.40, -.9, 460, -20), (9.70, .85, 360, -20), (10.02, -.7, 290, -21.5), (10.42, .8, 230, -23.5), (10.84, -.5, 180, -27)):
        put(t - .5, flyby(1.1, .5, fc, .15, .35, sd, 1.0, 1.1), lv, hall=.2, by='rms')              # slabs tumble past the lens
    for t, lv, fr in ((9.84, -16, 52), (10.27, -19, 46), (10.66, -22.5, 41), (11.0, -20.5, 41)):  # and come down behind it. The last one is alone
        put(t, body(55, 900, 28, .9, .32, .6), lv, hall=.45, cath=.15, pan=U(-.5, .5), fat=2.2)
        put(t, sub(92, fr, .8, .05, 1.4), lv - 1)
        put(t + .01, spray('stone', 22, .10, .7, .3), lv - 7, hall=.4, fat=1.6)
    put(9.7, air(2.2, lambda f, t: oct_(f, 900 + 1500 * t / 2.2, .8) + .3 * oct_(f, 5200, .6), env((0, 0), (.9, 1), (1.6, .7), (2.2, 0), pw=1.4), 1.), -37, hall=.3, cath=.3, by='rms')    # light through the breach

    # ---- s04 ONE DECISION 12-16 --------------------------------------------------------
    put(12.0, air(1.9, lambda f, t: oct_(f, 82, .35) + .15 * oct_(f, 900, .5), env((0, 0), (.6, .7), (1.4, 1), (1.75, .3), (1.88, 0)), .8, 4096), -41, hall=.4, by='rms')
    d = .92                                                                                        # tons of iron on their way down, turning once: face, edge, face
    turn = lambda t: 1 + .55 * np.cos(2 * np.pi * t / d)
    fall = air(d, lambda f, t: (oct_(f, 100 + 800 * (t / d) ** 2.8, 1.0) + .65 * oct_(f, 52 + 60 * (t / d) ** 2, .6) + .25 * oct_(f, 600 + 3300 * (t / d) ** 3, .7) * (t / d)) * turn(t),
               lambda t: np.clip(t / (d - .10), 0, 1) ** 2.9 * np.clip((d - .10 - t) / .014, 0, 1), .8, 512)
    put(14 - d, fall, -19.5, by='rms', hall=.03)
    T = 14.0
    slam(T, E1, .6, 1.25, 122, 3.8, .55)
    put(T, iron(E1 * 2, 6.0, 1.15, 1.3, 2.25), -4.5, hall=.24, cath=.20, fat=2.0)
    put(T, iron(E1 * 6, 5.0, 1.2, 1.1, 2.0), -8.5, hall=.3, cath=.25, fat=1.5)
    put(T, body(46, 420, 30, 2.4, .9, .5), -8.5, hall=.2, cath=.12, fat=2.4)
    put(T, crush(1.4, .16, 520, 1.2, 700), -10.5, hall=.25, fat=2.)
    put(T + .27, iron(E1 * 3, 1.2, .8, .22), -23, hall=.3, cath=.15)                                   # it leans, and settles
    put(T + .27, body(60, 500, 16, .5, .18, .5), -24, hall=.3)
    put(T + .03, flame(1.9, .8, .55), -24, hall=.3, cath=.2, by='rms')                                # orange breaking out from under it
    put(T + .06, air(1.9, lambda f, t: oct_(f, 2400 - 1400 * np.minimum(1, t / 1.4), .9), env((0, 0), (.12, 1), (.6, .5), (1.9, 0), pw=1.3), 1.), -31, hall=.4, by='rms')         # the ring of dust

    # ---- s05 THE ARMY 16-22 ------------------------------------------------------------
    whip(16.0, .20, .20, 700, -29, -.4, hit=True)
    put(16.0, stomp(1), -23, room=.2, hall=.5, cath=.3)
    for i, k in enumerate(RANKS):
        t, x = 16.5 + i * .5, i / 8
        x += (-.08, .12, 0, .18, .10, -.18, .27, .07, .25)[i]                                       # trimmed by meter: every rank a step louder than the last
        put(t, stomp(k, .0055 + .003 * x), -13.5 + 7.0 * x, room=.12, hall=.26 + .10 * x, cath=.10, fat=2.0 + .8 * x)
        put(t, body(70, 520, 20, .7, .20 + .10 * x, .6), -17 + 6.5 * x, hall=.25, fat=2.2)             # the floor under them
        put(t, sub(108, E1, .46, .045, 1.6), -18 + 7 * x, bus='sub')
        put(t, crush(.30, .035, 2100, 1.1, 1700), -22 + 6 * x, room=.2, hall=.2, fat=1.8)
        lamp(t, -24 + 4 * x, (-1) ** i * (.2 + .6 * x))                                            # a pool of light snaps on
        put(t - .20, rush(.20, 240, 900 + 500 * x, .9, curve=2., gap=.016, width=1.), -34 + 5 * x, by='rms')    # cloth: every knee lifts at once
    put(20.55, rush(.45, 300, 3200, .9, curve=2.4, gap=.13, top=.2), -25, by='rms')
    T = 21.0                                                                                       # everyone
    put(T, stomp(300, .008), -5.5, hall=.35, cath=.15, fat=3.)
    slam(T, C1, -1.5, 1., 112, 2.4, .2, 1.)
    put(T, iron(65.4, 2.6, 1., .6, 2.52), -13, hall=.3, cath=.1, fat=1.6)
    put(T, flame(1.6, 1.4, .60), -16.5, hall=.25, cath=.15, by='rms')                                 # a thousand torches
    put(T + .02, flame(1.4, .7, .45), -20, hall=.3, by='rms')
    ts = poisson(lambda t: 230 * np.exp(-t / .25) + 50, 1.0)
    put(T + .01, scatter('grit', ts, U(.1, 1, len(ts)) ** 2., U(-1, 1, len(ts)), 1.), -18, room=.3, hall=.2, fat=1.8)
    for o, lv in ((.5, -11), (.75, -13)):
        put(T + o, stomp(180, .008), lv, hall=.3, fat=2.4)
    put(T + .5, flame(1.1, 1.2, .40), -21, hall=.25, by='rms')                                       # the second wave of light runs out over the star

    # ---- s06 THE FORGE 22-26 -----------------------------------------------------------
    whip(22.0, .20, .20, 600, -28, .4)
    fl = np.interp(np.arange(int(4.2 * SR)) / SR, np.linspace(0, 4.2, 110), 1 + .38 * rng.standard_normal(110)).clip(.25, 2)
    fire = air(4.2, lambda f, t: oct_(f, 130, .9) + .10 * oct_(f, 1500, 1.), env((0, 0), (.15, 1), (3.95, 1), (4.2, 0)), .9)
    put(21.95, (fire * fl[:fire.shape[1]]).astype(np.float32), -31, room=.2, by='rms')
    ts = poisson(lambda t: np.full_like(t, 16.), 4.)
    put(22.0, scatter('grit', ts, U(.05, 1, len(ts)) ** 3, U(-.9, .9, len(ts)), 4.), -22, room=.4)
    for T, v, hop in ((23.0, 0., (.20, .31)), (25.0, 1.4, (.22, .34))):
        put(T - .46, rush(.46, 150, 700, .9, curve=2.6, gap=.060, width=.35), -22, by='rms')         # the hammer comes down
        put(T, click(.0014, 2600), -8 + v, hall=.2)
        put(T, anvil(), -5.5 + v, room=.15, hall=.24, cath=.05, fat=1.6)
        put(T, iron(E1 * 4, 2.2, .9, .45), -9 + v, hall=.2, fat=2.)                                   # the block under it: heavier than a smith's
        put(T, body(110, 800, 24, .5, .22, .4), -7.5 + v, hall=.15, fat=2.2)
        put(T, crush(.3, .03, 3000, 1.1, 2500), -10 + v, hall=.2, fat=1.8)
        put(T, sub(140, E1 * 2 if v == 0 else C1 * 2, 1., .04, 1.6), -10.5 + v)
        put(T, sub(104, E1 if v == 0 else C1, 1.7, .09, 1.6), -10 + v, bus='sub')
        for j, h in enumerate(hop):
            put(T + h, anvil(), -20 - 7 * j + v, room=.2, hall=.25)
        put(T + .012, air(1.9, lambda f, t: oct_(f, 4800 - 1500 * np.minimum(1, t), .8), env((0, 0), (.02, 1), (.25, .5), (.8, .2), (1.9, 0), pw=1.5), 1.), -27 + v, room=.15, by='rms')
        q = np.concatenate([rng.exponential(.16, 340), rng.normal(.55, .16, 200)])                  # sparks: the spray, then the floor bounce
        put(T + .010, scatter('grit', q, U(.05, 1, 540) ** 2.2 * np.exp(-q / .7), np.clip(U(-1, 1, 540) * (.3 + 2 * q), -1, 1), 1.9), -13.5 + v, room=.3, fat=2.4)
        q = np.abs(rng.normal(.55, .28, 70))
        put(T, scatter('tink', q, U(.05, 1, 70) ** 2.2, U(-1, 1, 70), 1.6), -24 + v, room=.4, hall=.2, fat=1.6)

    # ---- s07 THE ARMOR 26-30 -----------------------------------------------------------
    whip(26.0, .20, .20, 900, -26, -.5)
    put(26.0, air(4.0, lambda f, t: oct_(f, 260 + 60 * np.sin(2 * np.pi * .4 * t), .8), env((0, 0), (.3, 1), (3.7, 1), (4.0, 0)), 1.), -40, hall=.3, by='rms')
    T, d = 28.0, .60
    ring = lambda f, t: sum(oct_(f, c * (.9 + .16 * t / d), .045) * w for c, w in ((1100, .6), (2130, 1), (3260, .8), (5060, .5)))
    put(T - d, air(d, lambda f, t: ring(f, t) + .5 * oct_(f, 600 + 1900 * (t / d) ** 2, .9), lambda t: np.clip(t / (d - .05), 0, 1) ** 2.6 * np.clip((d - .05 - t) / .008, 0, 1), .6, 2048),
        -24, hall=.15, by='rms')
    put(T, click(.0014, 2200), -9, hall=.3)
    put(T, blade(), -6, hall=.30, cath=.25, fat=1.4)
    put(T, body(130, 2000, 34, .8, .28, .45), -7.5, hall=.25, fat=2.4)                                 # concrete splits
    put(T, crush(.7, .08, 1500, 1.2, 1300), -9, hall=.25, fat=2.)
    put(T, sub(150, E1, 1.9, .06, 1.6), -10, bus='sub')
    put(T, sub(190, E1 * 2, .5, .03, 1.5), -12.5)
    put(T, iron(E1 * 6, 2.4, 1., .5), -18, hall=.35, cath=.2)                                         # the shield beside it answers
    put(T + .02, spray('stone', 46, .20, 1.2, .5), -16, hall=.3, fat=1.6)
    put(T + .01, spray('grit', 260, .16, 1., .4), -15, room=.3, fat=1.8)

    # ---- s08 THE LION'S DEN 30-34 ------------------------------------------------------
    # a flight down an iron canyon: lit uprights pass on both sides on every beat, a loaded bar crosses at .5 1.5 2.5 3.5
    whip(30.0, .28, .20, 1200, -22, .6, hit=True)
    gust = np.interp(tt(4.0), np.linspace(0, 4.0, 26), 1 + .28 * rng.standard_normal(26)).clip(.4, 1.8)
    for lo, hi, w, lv, pk in ((170, 360, .8, -25, 1.), (1300, 3000, .85, -28.5, 1.5)):
        x = air(4.0, lambda f, t: oct_(f, lo + (hi - lo) * t / 4 + lo * .25 * np.sin(2 * np.pi * .7 * t + pk), w), env((0, .5), (.4, .7), (3.8, 1.05), (3.95, .6), (3.99, 0), pw=pk), 1.)
        put(30.0, x * gust[:x.shape[1]].astype(np.float32), lv, by='rms', bus='wind')
    put(30.0, stomp(200, .006), -13, hall=.3, fat=2.6)
    put(30.0, iron(82.4, 2.4, 1.1, .45), -17, hall=.3)
    put(30.0, sub(110, E1, 1.2, .05, 1.6), -13, bus='sub')
    for i in range(1, 8):
        t = 30 + i * .5
        g = -21.5 + .25 * i
        upright(t - .012, -.95, i, g)
        upright(t + .012, .95, i + 2, g - .5)
        if i % 2:
            crossbar(t, i // 2, i == 3)
    for i, (t, sd) in enumerate(((30.25, -.6), (30.75, .6), (31.25, .6), (31.75, -.6), (32.25, -.6), (32.75, .6), (33.25, .6), (33.75, -.6))):   # the back post of each rack
        put(t - .3, flyby(.6, .3, 1500, .035, .28, sd, .8, .4, .7), -27, by='rms', bus='wind')

    # ---- s09 THE KING 34-38 ------------------------------------------------------------
    whip(34.0, .14, .50, 700, -26, hall=.3)
    breath_ = lambda f, t: oct_(f, 700 * 2 ** (1.8 * t), .75) + .35 * oct_(f, 3000 * 2 ** (.8 * t), .6)
    put(34.0, air(1.0, breath_, env((0, 0), (.3, .12), (.6, .36), (.82, .8), (.90, 1), (.955, .2), (.985, 0), (1.0, 0)), 1.), -25, hall=.2, cath=.15, by='rms')
    put(35.0, air(3.2, lambda f, t: oct_(f, 4200 * np.exp(-t / 1.4) + 700, .95) + .5 * oct_(f, 380, .9), env((0, 1), (.06, .85), (.4, .45), (1.3, .16), (3.2, 0), pw=1.2), 1.) *
        np.minimum(1, tt(3.2) / .0025).astype(np.float32), -21, hall=.25, cath=.35, by='rms')
    put(35.0, chime([(0, 'G6', .7, .3), (0, 'E6', .6, -.2), (.07, 'C7', .30, .6), (.14, 'E7', .14, -.6)], 4., 3., .12), -20.5, hall=.4, cath=.6)
    put(35.0, sub(80, C1, 3.0, .14, 1.3), -13, bus='sub')
    put(35.2, air(2.9, lambda f, t: oct_(f, 460 + 140 * np.sin(2 * np.pi * .45 * t), .55) + .15 * oct_(f, 2400, .6), env((0, 0), (.9, 1), (2.2, .9), (2.9, 0))), -36, hall=.3, by='rms')

    # ---- s10 THE TAGS 38-44 ------------------------------------------------------------
    put(38.0, air(5.9, lambda f, t: oct_(f, 170, .8) + .10 * oct_(f, 2400, .8), env((0, 0), (.4, 1), (5.4, 1), (5.7, .2), (5.9, 0)), 1.), -50, by='rms')
    for t0, k, w, lv in ((38.10, 26, .5, -33), (39.55, 9, .28, -38), (42.35, 14, .4, -36)):         # ball chain running over the concrete
        q = np.sort(U(0, w, k))
        put(t0, scatter('tink', q, U(.15, 1, k) ** 1.6 * np.sin(np.pi * q / w + .2).clip(0, 1), np.linspace(-.5, .4, k), w + .3), lv, room=.4, hall=.25)
    for t, lv, p in ((38.52, -31, -.1), (42.72, -34, .2)):                                         # tag against tag
        put(t, iron(hz('B5'), 1.4, 1., .35), lv, room=.3, hall=.4, cath=.2, pan=p)
    for T, lv, sd in ((39.2, -43, 1), (42.2, -43, -1)):                                            # light raking the edges
        x = air(1.0, lambda f, t: oct_(f, 4800 + 2600 * t, .45), lambda t: np.exp(-.5 * ((t - .5) / .15) ** 2), .5)
        l, r = pan_g(sd * np.tanh((tt(1.) - .5) / .2) * .7)
        put(T - .5, np.stack([x[0] * l, x[1] * r]).astype(np.float32), lv, hall=.5, by='rms')
    T = 41.0                                                                                       # the glint
    put(T - .6, air(.6, lambda f, t: oct_(f, 2800 + 5000 * (t / .6) ** 2, .5), lambda t: np.clip(t / .575, 0, 1) ** 3 * np.clip((.577 - t) / .004, 0, 1), .8), -40, hall=.3, by='rms')
    put(T, chime([(0, 'B7', .50, .15), (0, 'E7', .8, -.15), (.045, 'F#7', .34, .5), (.095, 'B7', .24, -.5), (.160, 'E8', .18, .35)], 3.8, 2.6, .30), -15.5, hall=.35, cath=.45)
    put(T, iron(hz('E6'), 2.2, 1., .5), -30, hall=.4, cath=.3)
    put(T, air(1.4, lambda f, t: oct_(f, 7600 - 1500 * t, .5) * (1 + .7 * np.sin(2 * np.pi * (.0009 * f + 9 * t))), env((0, 1), (.05, .8), (.4, .3), (1.4, 0), pw=1.3), 1.), -38, hall=.4, cath=.4, by='rms')

    # ---- s11 MIND BODY SPIRIT 44-50 ----------------------------------------------------
    T = 44.0                                                                                       # MIND: polished steel, cold
    slam(T, A1, -3.6, 1., 128, 2.4, .5, 1.25)
    put(T, iron(A1 * 2, 3.6, 1.35, .85), -10.5, hall=.3, cath=.12, fat=1.7)
    put(T, iron(hz('E5'), 3.2, 1.2, .7), -15, hall=.35, cath=.2, fat=1.3)
    for i in range(9):                                                                             # tubes strike on, pair after pair, away from us
        lamp(T + .03 + i * .055, -21 - 1.5 * i, .5 * (-1) ** i * (1 - i / 12))
    T = 46.0                                                                                       # BODY: black cast iron, plates on a bar, chalk
    put(45.72, rush(.28, 700, 210, 1., curve=1.3, gap=.10), -23, by='rms')
    slam(T, E1, -.4, 1.2, 124, 2.8, .8, .9)
    put(T, iron(E1 * 2, 3.6, .75, .7), -6.5, hall=.28, cath=.10, fat=2.2)
    put(T, stomp(160, .006), -9, hall=.3, fat=2.6)
    for dt, r, v in ((.11, 3.1, -21), (.19, 3.4, -23), (.30, 2, -10), (.335, 3.1, -19), (.46, 2, -16), (.485, 3.4, -23)):          # it hops: lands again at .30 and .46, plates chattering on the sleeve
        put(T + dt, iron(E1 * r, 1.1, .95, .16), v, room=.3, hall=.22, fat=1.9, pan=.22 * (-1) ** int(dt * 100))
        put(T + dt, click(.0018, 1300), v - 6, room=.3)
        if r == 2:
            put(T + dt, body(60, 700, 20, .5, .16, .5), v, hall=.25, fat=2.2)
            put(T + dt, sub(105, E1, .4, .04, 1.5), v, bus='sub')
    put(T + .02, air(1.6, lambda f, t: oct_(f, 3000 - 1700 * np.minimum(1, t), .8), env((0, 0), (.04, 1), (.4, .4), (1.6, 0), pw=1.4), 1.), -27, hall=.3, by='rms')
    T = 48.0                                                                                       # SPIRIT: white-hot
    put(47.72, rush(.28, 380, 2600, 1., curve=1.8, gap=.075, top=.2), -21, by='rms')                 # out of the dark, straight at us
    slam(T, C1, 1.0, 1.25, 124, 3.0, .7, 1.1)
    put(T, iron(65.406, 4.0, 1.1, .9, 2.52), -6.5, hall=.28, cath=.14, fat=2.)
    put(T, stomp(220, .007), -8.5, hall=.3, fat=2.6)
    put(T, flame(1.95, 1.7, .75), -15.5, hall=.25, cath=.2, by='rms')
    put(T, chime([(0, 'G5', .7, -.3), (0, 'C6', .8, .2), (0, 'E6', .6, 0), (.06, 'G6', .3, .5)], 3.4, 2.6, .15), -18, hall=.4, cath=.4)
    for o, k, lv in ((44.5, 40, -20), (45.0, 50, -18), (45.5, 60, -18.5), (46.5, 80, -16), (47.0, 100, -14.5), (47.5, 110, -15), (48.5, 150, -13.5), (49.0, 180, -12), (49.5, 200, -11.5)):
        put(o, stomp(k, .008), lv, hall=.3, cath=.06, fat=2.2)                                      # they keep step between the blows

    # ---- s12 THE NAME 50-56 ------------------------------------------------------------
    whip(50.0, .20, .16, 1300, -24, .6, hit=True)
    for n, i in enumerate((0, 10, 1, 9, 2, 8, 3, 7, 4, 5, 6)):                                       # eleven letters slam down outside in: the last one alone, into the hole
        t, sd = 50.10 + n * .068, (i - 5) / 5 * .85
        put(t - .07, rush(.07, 2300, 700, .8, curve=1.4, gap=.004, width=.6), -30 + .5 * n, pan=sd, by='rms')
        put(t, iron(E1 * (4, 6, 8)[n % 3], .7, .9, .11), -17.5 + .45 * n, room=.25, hall=.12, pan=sd, fat=1.8)
        put(t, body(75, 900, 16, .4, .10, .5), -17 + .45 * n, room=.2, pan=sd, fat=2.)
        put(t, click(.0016, 1500), -22 + .4 * n, room=.3, pan=sd)
    T = 51.0                                                                                       # the star
    slam(T, E1, 1.8, 1.55, 126, 3.8, .5, 1.1)
    put(T, iron(E1 * 2, 5.4, 1.05, 1.25, 2.25), -4.5, hall=.25, cath=.22, fat=2.2)
    put(T, iron(E1 * 8, 4.4, 1.2, .9, 2.25), -11.5, hall=.3, cath=.25, fat=1.5)
    put(T, body(46, 520, 34, 2.4, .9, .5), -7.5, hall=.2, cath=.15, fat=2.4)
    put(T, stomp(320, .007), -6, hall=.35, cath=.15, fat=3.)
    put(T + .004, flame(2.8, 1.5, .70), -16.5, hall=.3, cath=.25, by='rms')
    put(T + .01, spray('grit', 700, .38, 2.8, 1.2), -14, room=.2, hall=.25, fat=2.2)                   # the shockwave of embers
    x = air(1.3, lambda f, t: oct_(f, 3600 + 3000 * t, .55), lambda t: np.exp(-.5 * ((t - .60) / .17) ** 2), .5)         # the light sweep crosses the letters
    l, r = pan_g(np.tanh((tt(1.3) - .60) / .25) * .85)
    put(51.90, np.stack([x[0] * l, x[1] * r]).astype(np.float32), -30, hall=.4, cath=.4, by='rms')
    put(52.5, chime([(0, 'E7', .8, -.3), (0, 'B6', .5, .2), (.055, 'G#7', .5, .1), (.115, 'B7', .32, .5), (.18, 'E8', .18, .7)], 3.4, 2.6, .35), -10.5, hall=.4, cath=.5)
    q = np.sort(rng.exponential(.55, 26))                                                          # iron cooling
    put(T + .45, scatter('tink', q, U(.1, 1, 26) ** 2 * np.exp(-q / 1.1), U(-.8, .8, 26), 2.6), -33, hall=.5, cath=.4)


def reverse_riser(spaces):
    """50-50.77: the last hit played backward through the great space. It stops a fifth of a second early: the hole is the point"""
    end = 50.765
    d = .765
    n = int(d * SR)
    x = S.stereo(body(90, 5200, 60, .35, .30, .35) * 1., 0) + .7 * crush(.35, .08, 1800)
    w = S.convolve(np.pad(x, ((0, 0), (0, SR // 2))), spaces['cath'])[:, :n]
    w = w[:, ::-1] * (np.clip(tt(d)[:n] / (d - .02), 0, 1) ** 1.7).astype(np.float32)
    w = S.spec_filter(np.ascontiguousarray(w), lambda f: S.hp(f, 170) * (1 + 1.2 * S.hp(f, 3000, 1)))
    w = w * np.clip((d - .010 - tt(d)[:n]) / .008, 0, 1).astype(np.float32)
    put(end - d, w, -19.5, by='rms')
    put(end - .70, rush(.70, 220, 4200, .95, curve=3.0, gap=.012, top=.2), -24, by='rms')
    t = tt(.70)
    f = hz('B2') * 2 ** (1.0 * (t / .70) ** 2.2)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = sum(np.sin(ph * k + k) / k ** 1.1 for k in (1, 2, 3, 5)) * (t / .70) ** 3 * np.clip((.690 - t) / .008, 0, 1)
    put(end - .70, y.astype(np.float32), -27, by='rms')


# ---------------------------------------------------------------------------------------- mix
# the score steps back: (time, full band dB, extra below 110 Hz dB, hold s, release s)
DUCK = [(2.0, 1.5, 2, .05, .30), (8.0, 1.5, 2, .03, .12), (8.25, 1.5, 1, .03, .12), (8.5, 2, 1, .03, .12), (8.75, 2.5, 1, .03, .12), (9.0, 4.5, 8, .10, .42),
        (14.0, 5.0, 11, .13, .50), (21.0, 3.0, 6, .07, .35), (23.0, 3.5, 6, .07, .32), (25.0, 3.5, 6, .07, .32), (28.0, 3.5, 6, .08, .38), (35.0, 1.0, 2, .05, .40),
        (44.0, 4.0, 9, .10, .38), (46.0, 4.0, 10, .10, .38), (48.0, 4.5, 9, .11, .42), (51.0, 5.0, 11, .14, .50)] + \
       [(4 + i * .5, 1.6, 3, .03, .12) for i in range(8)] + [(16.5 + i * .5, 1.5, 3, .03, .13) for i in range(9)]
SCORE_TRIM = -1.2
FADER = [(0, 0), (38.3, 0), (39.2, .5), (43.4, .5), (43.8, 0), (56, 0)]                       # the scripture is read over one cello: keep it present
SUB_LVL = 0.                                          # one clean drop per blow: the effects carry it, the score's own sub steps aside
# the breath before a blow (time, depth dB, length s): everything lets go, then the hit owns the silence
BREATH = [(4.0, 7, .075), (4.5, 5, .050), (7.5, 4, .050), (8.0, 5, .050), (9.0, 12, .085), (14.0, 16, .130), (21.0, 19, .150), (23.0, 7, .070), (25.0, 7, .070), (28.0, 8, .080), (30.0, 6, .060), (35.0, 4, .070),
          (44.0, 14, .260), (46.0, 9, .110), (48.0, 11, .110), (51.0, 24, .190)]
# hand on the master fader (time, dB). Every jump hides in the hole before a blow, so 51 is the biggest thing in the film and nothing gives it away early
HAND = [(0, 0), (3.995, 0), (4.0, -.6), (5.0, -.2), (7.9, .5), (8.99, 0), (8.999, -.7), (13.99, -.7), (13.999, -.8), (15.9, 0), (20.99, .3), (20.999, -1.2), (21.6, -.8), (22, -.4), (25.9, -.6), (26.0, -1.8), (27.9, -1.5), (28.0, -1.0), (29.9, -.6), (30, 0),
        (34, 0), (35, .2), (38, 0), (43.9, 0), (43.999, .2), (45.9, .3), (45.999, -1.1), (47.9, .1), (47.999, .3), (48.8, -.3), (49.9, -.5), (50.7, -.8), (50.999, -.8), (51.0, 1.2), (56, 1.2)]


def breath():
    t = np.arange(N) / SR
    g = np.zeros(N)
    for h, a, d in BREATH:
        x = np.clip((t - (h - d)) / (.55 * d), 0, 1)
        g -= a * x * x * (3 - 2 * x) * np.clip((h - .0001 - t) / .0006, 0, 1)
    return db(g).astype(np.float32)


def fx_tone(f):
    """sparks and air sat 5-7 dB above the orchestra's own top: ease them into the same room"""
    return S.peak(f, 1250, .6, -1.3) * S.peak(f, 3300, 1.1, -2.6) * db(-3.6 / (1 + (7500 / f) ** 2)) * db(1.2 / (1 + (f / 85) ** 2))


def duck_curves():
    hop = 48                                           # 1 ms
    t = np.arange((N + PAD) // hop + 1) * hop / SR
    full, low = np.zeros_like(t), np.zeros_like(t)
    for h, a, b, hold, rel in DUCK:
        x = t - h
        s = np.where(x < 0, np.clip(1 + x / .006, 0, 1), np.where(x < hold, 1, np.exp(-np.maximum(x - hold, 0) / rel * 1.6)))
        full = np.minimum(full, -a * s)
        low = np.minimum(low, -b * s)
    T = np.arange(N) / SR
    return db(np.interp(T, t, full)).astype(np.float32), db(np.interp(T, t, low)).astype(np.float32)


def tame(x, lo=-1.5, hi=-.5, split=150.):
    """hold the blows without crushing them: the lows are ridden by a slow gain, never clipped, so the sub cannot shred
    the crack that sits on top of it; the rest gets its own fast hand"""
    L = S.spec_filter(np.pad(x, ((0, 0), (0, SR))), lambda f: S.lp(f, split, 2) ** 2)[:, :x.shape[1]]
    H = S.softclip(x - L, .55)
    return S.limit(L, lo, .009, .12)[0] + S.limit(H, hi, .0012, .03)[0]


def load(path):
    sr, x = wavfile.read(path)
    assert sr == SR and x.shape == (N, 2), (sr, x.shape)
    return (x.T / (2147483648. if x.dtype == np.int32 else 32768.)).astype(np.float32)


def ebur(path):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
    r = r[r.rindex('Summary:'):]
    return [float(re.search(p, r).group(1)) for p in (r'I:\s+(-?[\d.]+)', r'LRA:\s+(-?[\d.]+)', r'Peak:\s+(-?[\d.]+)')]


def onsets(x, thr=4., first=0):
    """blind onset detector, knows nothing of the cue sheet: rise of log energy in six bands over the 12 ms before, 0.5 ms hops,
    each peak then walked back to the first sample block that clears the floor. first: skip the lowest bands. -> times, strengths (dB)"""
    H = SR // 2000
    m = x.astype(np.float64)
    nov = 0
    for lo, hi in ((40, 160), (160, 500), (500, 1500), (1500, 4000), (4000, 9000), (9000, 16000))[first:]:
        b = signal.sosfilt(signal.butter(2, [lo, hi], 'bp', fs=SR, output='sos'), m, axis=-1)
        e = (b ** 2).sum(0)[:x.shape[1] // H * H].reshape(-1, H).mean(1)
        e = 10 * np.log10(ndimage.uniform_filter1d(e, 3) + 1e-8)          # floor at -80 dB: silence cannot flag
        past = np.concatenate([[-80.], ndimage.maximum_filter1d(e, 24, origin=11)[:-1]])      # loudest of the 12 ms before
        ahead = ndimage.maximum_filter1d(e, 6, origin=-3)                                      # loudest of the 3 ms after
        r = np.clip(ahead - past, 0, 30)
        nov = nov + r / (6 - first)
    pk = signal.find_peaks(ndimage.maximum_filter1d(nov, 1), height=thr, distance=60)[0]
    env_ = np.sqrt((m ** 2).sum(0)[:len(nov) * H].reshape(-1, H).max(1))
    T, G = [], []
    for p in pk:
        a, b = max(0, p - 30), min(len(env_), p + 24)
        fl = env_[max(0, p - 40):max(1, p - 10)].max() if p > 12 else 0
        top = env_[a:b].max()
        k = a + int(np.argmax(env_[a:b] > fl + .25 * (top - fl)))
        T.append(k * H / SR)
        G.append(nov[p])
    return np.array(T), np.array(G)


def check(name, x):
    T, G = onsets(x)
    Th, Gh = onsets(signal.sosfilt(signal.butter(4, 2200, 'hp', fs=SR, output='sos'), x, axis=-1), 1.5, 2)
    bad, worst = 0, 0
    print(f'\n{name}: {len(T)} onsets found')
    for h, what in HITS:
        near = np.abs(T - h) < .030
        if not near.any() or what in SPARKLE:             # a chime over a held chord moves nothing below 2 kHz: listen up there
            TT, GG = Th, Gh
            near = np.abs(TT - h) < .030
        else:
            TT, GG = T, G
        if not near.any():
            print(f'  {h:7.3f}  {what:22s}  NOT FOUND')
            bad += 1
            continue
        j = np.flatnonzero(near)[np.argmax(GG[near])]
        e = (TT[j] - h) * 1000
        worst = max(worst, abs(e))
        bad += abs(e) > 10
        print(f'  {h:7.3f}  {what:22s}  {e:+5.1f} ms  strength {GG[j]:4.1f}{"   LATE/EARLY" if abs(e) > 10 else ""}')
    print(f'  worst {worst:.1f} ms, {bad} outside 10 ms')
    return bad


def main():
    global GR
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(HERE, 'mix.wav'))
    ap.add_argument('--score', default=os.path.join(HERE, 'score.wav'))
    ap.add_argument('--sfx', help='also write the effects stem here')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    t0 = time.time()
    S.BANK, S.AIR = S.make_noise()
    GR = grains()
    spaces = {'room': S.make_ir(.55, .9, .004, 21, early=1.6, dens=.006), 'hall': S.make_ir(2.3, 3.4, .018, 5), 'cath': S.make_ir(4.8, 6.0, .034, 9, early=.5, dens=.05)}
    design()
    reverse_riser(spaces)
    print(f'effects played at {time.time() - t0:.1f}s')

    T = np.arange(N + PAD) / SR
    fx = BUS['fx'] + BUS['sub'] * np.float32(db(SUB_LVL)) + BUS['wind'] * np.float32(db(2.))
    hush = db(np.interp(T, [11.2, 11.9, 12.7, 13.8], [0, -7, -24, -60])).astype(np.float32)
    for k in ('room', 'hall', 'cath'):
        for act in 'ab':
            if k + act in BUS:
                w = S.convolve(S.spec_filter(BUS[k + act], lambda f: S.hp(f, 130, 1) * S.lp(f, 9000, 1)), spaces[k])[:, :N + PAD]
                fx[:, :w.shape[1]] += w * hush[:w.shape[1]] if act == 'a' else w
    fx = S.spec_filter(fx, fx_tone)[:, :N]
    side = signal.sosfilt(signal.butter(2, 140, 'hp', fs=SR, output='sos'), (fx[0] - fx[1]) * .5)     # mono below 140 Hz
    mid = (fx[0] + fx[1]) * .5
    fx = signal.sosfilt(signal.butter(2, 25, 'hp', fs=SR, output='sos'), np.stack([mid + side, mid - side]), axis=-1).astype(np.float32)
    fx = tame(fx)
    fade = np.clip((55.95 - T[:N]) / .9, 0, 1)
    fade = (fade * fade * (3 - 2 * fade) * np.minimum(1, T[:N] / .01)).astype(np.float32)
    fx *= fade
    print(f'spaces at {time.time() - t0:.1f}s')

    mus = load(a.score) * db(SCORE_TRIM + np.interp(T[:N], *np.array(FADER, float).T)).astype(np.float32)
    g, gl = duck_curves()
    lo = S.spec_filter(np.pad(mus, ((0, 0), (0, SR))), lambda f: S.lp(f, 110, 2) ** 2)[:, :N]
    pre = (lo * (g * gl) + (mus - lo) * g + fx) * breath() * db(np.interp(T[:N], *np.array(HAND, float).T)).astype(np.float32)

    # master: drive into the true-peak limiter until the meter reads the target
    drive = 0.
    for i in range(5):
        y, gr = S.limit(S.softclip(tame(pre * np.float32(db(drive)), -2.6, -1.6), .86), CEIL)
        y *= fade
        S.write24(a.out, y)
        I, lra, tp = ebur(a.out)
        print(f'  pass {i + 1}: drive {drive:+.2f} dB -> {I:.1f} LUFS, LRA {lra:.1f}, true peak {tp:.1f} dBTP, limiter max {-20 * np.log10(gr.min()):.1f} dB, over 1 dB for {(gr < .891).mean() * 100:.1f}% of the time')
        # ffmpeg prints one decimal; our own gated meter supplies the rest
        e = TARGET - gated(y)
        if abs(e) < .04:
            break
        drive += e
    if a.sfx:
        S.write24(a.sfx, np.clip(fx, -1, 1))
    print(f'wrote {a.out}: {y.shape[1] / SR:.3f} s, peak {20 * np.log10(np.abs(y).max()):.2f} dBFS, {time.time() - t0:.1f}s')
    if a.check:
        bad = check('effects stem', fx)
        check('final mix', y)                          # for information: here the score answers for the hits as well
        sys.exit(bool(bad))


def gated(x):
    """BS.1770-4 integrated loudness"""
    p = (S.kweight(x.astype(np.float64)) ** 2).sum(0)
    c = np.concatenate([[0], np.cumsum(p)])
    w, h = int(.4 * SR), int(.1 * SR)
    i = np.arange(w, len(p) + 1, h)
    z = (c[i] - c[i - w]) / w
    L = lambda v: -.691 + 10 * np.log10(v + 1e-15)
    z = z[L(z) > -70]
    z = z[L(z) > L(z.mean()) - 10]
    return L(z.mean())


if __name__ == '__main__':
    main()
