#!/usr/bin/env python
"""KINGDOM - sound effects and final mix. Pure synthesis on top of score.wav: numpy + scipy, no samples.

    /tmp/claude-0/s/787508516135/scratchpad/bench/venv/bin/python audio/mix.py [--sfx out/sfx.wav] [--check]

Writes audio/mix.wav: 56.000 s, 48 kHz, 24-bit stereo, -14 LUFS integrated, true peak under -1 dBTP.
--sfx also writes the effects stem alone; --check runs blind onset detection on stem and mix.

Film time = shot start + local time. Every hit below sits on its exact sample; whatever leads into a hit stops
a few milliseconds before it, so the transient is never smeared. Secondary sounds (hammer bounces, hop of the
numerals, bridges overhead, last tile on the floor) follow the motion in shots/sNN.js.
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
HITS = [(2.0, 'ember ignites')] + [(4 + i * .5, f'split-flap clack {i + 1}') for i in range(8)] + \
    [(8.0, 'crack 1'), (8.25, 'crack 2'), (8.5, 'crack 3'), (8.75, 'crack 4'), (9.0, 'SHATTER'), (11.0, 'last tile lands'), (14.0, 'CORNERSTONE')] + \
    [(16.5 + i * .5, f'stone lock {i + 1}') for i in range(9)] + \
    [(21.0, 'keystone chime'), (23.0, 'anvil 1'), (25.0, 'anvil 2'), (28.0, 'sword plants'), (35.0, 'sun crests'), (41.0, 'crown glint'),
     (44.0, 'slam 7+'), (46.0, 'slam 1800+'), (48.0, 'slam $45M+'), (51.0, 'TITLE')]
BRIDGE_UNDER, BRIDGE_OVER = 31.106, 32.57       # s08: camera z(t) = 8 - 60t - 3t^2 meets the bridges at z -62 and -166. If that path changes, change these

rng = np.random.default_rng(20260 + 56)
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
    G['flap'] = []                                     # an aluminium card slapping its stop
    for i in range(24):
        f = np.array([U(950, 1500), U(1900, 2900), U(3300, 5200), U(420, 700)])
        x = modal(f, [.55, .5, .28, .5], [.030, .020, .012, .045], .09, phase=U(0, 6.28, 4))
        x[:240] += rng.standard_normal(240) * np.exp(-np.arange(240) / 38) * .55
        G['flap'].append(x * np.minimum(1, tt(.09) / .0002))
    G['glass'] = []                                    # plate glass, 1.8-11 kHz, free ringing
    for i in range(48):
        k = 6
        b = U(1500, 4800)
        f = b * np.array([1, 1.58, 2.33, 2.9, 3.7, 4.6]) * U(.95, 1.05, k)
        d = float(U(.10, .55))
        x = modal(f, U(.3, 1, k) * np.array([1, .8, .6, .4, .3, .2]), d * U(.4, 1, k), d, phase=U(0, 6.28, k))
        t = tt(d)
        x[:200] += rng.standard_normal(200) * np.exp(-np.arange(200) / 30) * .5
        G['glass'].append((x * np.minimum(1, t / .0002) * np.minimum(1, (d - t) / .02)).astype(np.float32))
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
    G['tink'] = []                                     # hot scale and gold slivers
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
    o = np.zeros((2, int(d * SR) + SR // 2), np.float32)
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
    """stone meets floor: click, crack, body, sub, crushed rock, ring of dust, chips"""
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
    f0 = hz('D6')                                      # the main ring agrees with the score, nothing above it does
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
    f0 = hz('D6') / 2.756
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


def clang(root, d=2.6, v=1.):
    """tons of cast gold: low, dense, damped by its own weight"""
    r = np.array([1, 1.503, 2.01, 2.52, 3.03, 3.76, 4.53, 5.70, 7.1, 9.2, 12.1])        # cast like a bell with a major tierce, so it sits in the chord
    a = np.array([1, .5, .8, .45, .5, .36, .3, .2, .15, .1, .06])
    q = np.array([1.5, 1.0, 1.1, .8, .7, .55, .45, .35, .25, .2, .12])
    x = np.stack([modal(root * r * (1 + s * .0012), a, q, d, phase=U(-.5, .5, 11), beat=1.1) for s in (-1, 1)])
    return (x * np.minimum(1, tt(d) / .0004)).astype(np.float32)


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


# ---------------------------------------------------------------------------------------- THE SOUND OF THE FILM
def design():
    # ---- s01 THE EMBER 0-4 -------------------------------------------------------------
    put(.0, air(2.0, lambda f, t: oct_(f, 300, 1.2) + .12 * oct_(f, 3200, .9), env((0, 0), (.6, .5), (1.6, .9), (1.95, .3), (1.985, 0))), -51, by='rms', hall=.4)
    ts = poisson(lambda t: 5 + 9 * t, 1.94)                                                       # the ember spits as it falls, drifting left to right
    put(.0, scatter('grit', ts, U(.1, 1, len(ts)) ** 2, -.5 * np.sin((1 - ts / 2) * 3.7) * (1 - ts / 2) + U(-.1, .1, len(ts)), 2.), -35, room=.4, hall=.3)
    put(1.45, rush(.55, 240, 2100, .8, curve=3., gap=.030, width=.4), -36, hall=.2, by='rms')
    T = 2.0                                                                                        # ignition
    put(T, click(.002, 1800), -15, hall=.4, cath=.2)
    put(T, body(240, 3800, 26, .6, .22, .3), -15, hall=.4, cath=.25, fat=1.6)
    put(T, sub(105, 36.7, 2.2, .07, 1.5), -18, bus='sub')
    put(T, sub(210, 73.4, .5, .05, 1.3), -21, hall=.2)
    flick = 1 + .45 * ndimage.gaussian_filter1d(rng.standard_normal(4 * SR), SR * .012, mode='wrap') / .023 * .5
    fw = air(2.0, lambda f, t: oct_(f, 420 + 2700 * np.exp(-t / .45) * np.minimum(1, t / .10) + 380 * t, 1.15) + .8 * oct_(f, 130, .9) * np.exp(-t / .5),
             env((0, .15), (.012, .55), (.09, 1), (.35, .62), (.9, .34), (1.5, .34), (1.93, .75), (1.985, 0), pw=1.3), 1., 512)
    n = fw.shape[1]
    spread = np.minimum(1, .25 + tt(2.)[:n] / .5)                                                  # fire runs outward: mono blooms to full width
    m = fw.mean(0)
    fw = np.stack([m + (fw[0] - m) * spread, m + (fw[1] - m) * spread]) * np.clip(flick[:n], .3, 2)
    put(T, fw.astype(np.float32), -23, hall=.25, cath=.12, by='rms')
    ts = poisson(lambda t: 260 * np.exp(-t / .16) + 55 * np.exp(-t / .9) + 14, 1.95)               # stone splitting along the front
    pn = np.clip(ts / .9, .08, 1) * U(-1, 1, len(ts))
    put(T + .004, scatter('grit', ts, U(.1, 1, len(ts)) ** 1.6, pn, 2.), -18, room=.3, hall=.3, fat=1.8)
    ts = poisson(lambda t: 34 * np.exp(-t / .35) + 5, 1.9)
    put(T + .02, scatter('stone', ts, U(.1, 1, len(ts)) ** 2 * np.exp(-ts / 1.2), np.clip(ts / .9, .1, 1) * U(-1, 1, len(ts)), 2.), -20, hall=.45, cath=.2, fat=2.)

    # ---- s02 THE SCOREBOARD 4-8 --------------------------------------------------------
    whip(4.0, .26, .20, 1500, -21, .6, hit=True)
    for i in range(8):
        t, x = 4 + i * .5, i / 7
        k = 26 + 3 * i                                                                             # the whole wall turns over at once
        ts = np.concatenate([[0, 0, .0008], np.abs(rng.normal(.004, .011, k))])
        am = np.concatenate([[1, 1, .9], U(.12, .6, k)])
        pn = np.concatenate([[-.35, .35, 0], U(-.95, .95, k)])
        put(t, scatter('flap', ts, am, pn, .16), -9.5 + 3 * x, room=.35, hall=.14, fat=1.8)
        put(t, body(150, 1500, 18, .4, .20, .5), -11.5 + 3 * x, room=.3, hall=.12, fat=1.8)                    # carriage and frame
        put(t, body(1100, 5200, 10, .3, .09, .2), -16 + 3 * x, room=.3)                            # relay
        put(t, sub(150, 62, .32, .03, 1.5), -17 + 3 * x)
    reels = [(p, U(.8, 1.25), rng.random(), g) for p, g in ((-.75, 1.), (.70, 1.), (.08, .8), (-.45, .42), (.42, .42), (-.95, .34), (.95, .34), (-.2, .30), (.25, .30))]
    ts, am, pn = [], [], []                                                                        # flutter: nine reels, three of them close, each its own rate, all speeding up
    for p, rt, ph, g in reels:
        t = 4.04 + ph * .06
        while t < 7.955:
            b = (t - 4) % .5 / .5
            sh = np.clip((b - .10) / .28, 0, 1) * np.clip((.955 - b) / .05, 0, 1)                  # breathes in after each clack, stops dead before the next
            ts.append(t - 4)
            am.append(sh * g * U(.55, 1) * (.5 + .5 * (t - 4) / 4))
            pn.append(p + U(-.03, .03))
            t += 1 / (rt * (13 + 17 * ((t - 4) / 4) ** 1.3)) * U(.94, 1.06)
    put(4.0, scatter('flap', ts, am, pn, 4.), -8.5, room=.30, hall=.10, fat=1.4)
    put(4.0, air(3.98, lambda f, t: oct_(f, 110, .5) + .20 * oct_(f, 520, .35) * (1 + .7 * np.sin(2 * np.pi * 7.5 * t)),
                 env((0, 0), (.1, .6), (3.9, 1), (3.97, 0)), .6, 4096), -38, by='rms')             # motors behind the wall

    # ---- s03 THE FALL 8-12 -------------------------------------------------------------
    whip(8.0, .20, .10, 2300, -25, -.6, hit=True)
    for i, t in enumerate((8.0, 8.25, 8.5, 8.75)):                                                 # fissures lurch on the eighths, each further than the last
        v = (1.6, 1.0, 1.8, 3.4)[i] - 1.5
        put(t, click(.0022, 1500), -12 + v, hall=.25)
        put(t, body(1700, 9500, 34, .5, .17, .15, .3), -11 + v, hall=.25, room=.2, fat=1.8)          # glass
        put(t, body(170, 1500, 24, .5, .22, .5), -10.5 + v, hall=.2, fat=2.)                                  # stone behind it
        put(t, sub(190, 55, .5, .035, 1.6), -14 + v)
        q = np.concatenate([[.0], np.cumsum(rng.exponential(.010, 14 + 6 * i))])                    # the crack keeps running after the bang
        put(t + .006, scatter('grit', q, np.exp(-q / .07) * U(.4, 1, len(q)), np.linspace(0, (-1) ** i * .9, len(q)), .24), -11 + v, room=.35, hall=.2, fat=1.6)
        q = rng.exponential(.045, 10 + 7 * i)
        put(t + .008, scatter('glass', q, U(.1, .8, len(q)) ** 1.5, U(-.9, .9, len(q)), .24), -15 + v, hall=.35, fat=1.6)
    ts = poisson(lambda t: 18 + 190 * t ** 2.2, .96)
    ts = ts[(ts % .25 < .212)]                                                                   # holds its breath before each lurch
    put(8.0, scatter('grit', ts, U(.05, 1, len(ts)) ** 2.4 * (.4 + ts), U(-.9, .9, len(ts)), .97), -18, room=.3, hall=.15, fat=1.6)
    n = int(.965 * SR)                                                                             # stick-slip groan of the frame under load
    t = np.arange(n) / SR
    f = 27 + 46 * t ** 1.6 + 3 * np.sin(2 * np.pi * 5.3 * t)
    loose = np.random.default_rng(83)                                                              # friction never slips on a clock: period and size both wander
    f = f * (1 + .16 * np.interp(t, np.linspace(0, 1, 90), loose.standard_normal(90)))
    saw = signal.lfilter([1, -1], [1], (np.cumsum(f) / SR) % 1.)
    saw = np.minimum(0, saw) * (1 + .5 * np.interp(t, np.linspace(0, 1, 60), rng.standard_normal(60)))
    saw = ndimage.gaussian_filter1d(saw, .00022 * SR)                                              # a slip takes time; a one-sample pulse is a click
    gr = S.spec_filter(np.stack([saw, np.roll(saw, 37)]).astype(np.float32), lambda f: S.reso(f, 210, 38) + .8 * S.reso(f, 470, 60) + .55 * S.reso(f, 930, 110) + .3 * S.reso(f, 1750, 220))
    gr = np.tanh(gr / (1.9 * np.sqrt(ndimage.uniform_filter1d((gr ** 2).mean(0), 4800)) + 1e-9)) * np.sqrt(ndimage.uniform_filter1d((gr ** 2).mean(0), 4800))
    put(8.0, gr * (t ** 1.3 * np.clip((.955 - t) / .02, 0, 1)).astype(np.float32), -20, hall=.2, by='rms')
    put(8.0, rush(1.0, 300, 3600, 1., curve=3.2, gap=.028), -24, by='rms')
    T = 9.0                                                                                        # SHATTER
    put(T, click(.005, 700), -7, hall=.3, cath=.12)
    put(T, body(1500, 11000, 60, 1.6, .85, .15, .35), -9.5, hall=.35, cath=.12, fat=2.6)
    put(T, body(90, 1500, 40, 1.6, .75, .5), -8.5, hall=.25, cath=.1, fat=2.6)
    put(T, crush(1.6, .20, 1700, 1.4, 1400), -8, hall=.3, fat=2.2)
    put(T, sub(135, 36.7, 2.6, .20, 1.8), -8.5, bus='sub')
    put(T, sub(300, 70, .5, .04, 1.5), -13.5)
    put(T + .004, spray('glass', 520, .24, 2.6, .85, skew=2.0), -7.5, hall=.35, cath=.10, fat=2.6)
    put(T + .015, spray('stone', 300, .50, 2.9, 1.2, skew=2.2), -9.5, hall=.35, fat=2.4)
    put(T + .01, spray('flap', 220, .55, 2.6, 1.0, skew=2.), -13, hall=.3, fat=2.)                          # digit tiles
    put(T + .01, air(2.9, lambda f, t: oct_(f, 240 + 2600 * np.exp(-t / .30), 1.2) + .7 * oct_(f, 95, .8),
                     env((0, 0), (.02, 1), (.3, .5), (1.2, .22), (2.9, 0), pw=1.5)), -20, hall=.3, by='rms')
    for t, sd, fc, lv in ((9.42, -.9, 620, -22), (9.72, .85, 480, -21), (10.06, -.7, 380, -22.5), (10.44, .8, 300, -24), (10.86, -.5, 230, -27)):
        put(t - .5, flyby(1.1, .5, fc, .15, .35, sd, 1.0, .9), lv, hall=.2, by='rms')               # slabs tumble past in slow motion
    for t, lv, fr in ((9.88, -20, 52), (10.31, -23, 46), (10.72, -26, 42)):                        # the heaviest ones find the floor
        put(t, body(60, 900, 24, .9, .35, .6), lv + 4, hall=.45, cath=.15, pan=U(-.5, .5), fat=2.)
        put(t, sub(90, fr, .9, .05, 1.4), lv + 2)
    ts = poisson(lambda t: 26 * np.exp(-t / .55), 1.9)                                             # long tail: single shards settling, further and further away
    ts = ts[(ts < .70) | (ts > .98)]                                                               # and a breath of nothing before the last one
    put(10.15, scatter('glass', ts, U(.1, 1, len(ts)) ** 2 * np.exp(-ts / .8), U(-1, 1, len(ts)), 1.9), -25, hall=.7, cath=.45)
    T = 11.0                                                                                       # one digit left. It lands, counts down, stops.
    put(T, GR['flap'][3], -19, hall=.45, cath=.2, pan=.1)
    put(T, body(380, 2600, 14, .3, .14, .4), -20, hall=.45, cath=.2, pan=.1)
    for t, lv in ((.075, -30), (.125, -35), (.222, -29), (.333, -30)):
        put(T + t, GR['flap'][int(t * 90) % 24], lv, hall=.5, cath=.2, pan=.1)
    n = int(.24 * SR)
    fz = rng.standard_normal(n) * (np.repeat(rng.random(n // 400 + 1), 400)[:n] > .55) * np.linspace(1, .2, n)
    put(11.58, signal.lfilter(*signal.butter(2, [900, 4200], 'bp', fs=SR), fz).astype(np.float32), -44, hall=.3, pan=.1)

    # ---- s04 THE CORNERSTONE 12-16 -----------------------------------------------------
    whip(12.0, .30, .50, 420, -40, hall=.4)
    put(12.0, air(1.98, lambda f, t: oct_(f, 74, .35) + .22 * oct_(f, 1100, .5), env((0, 0), (.7, .7), (1.5, 1), (1.9, .2), (1.97, 0)), .8, 4096), -40.5, hall=.5, by='rms')
    d = .74                                                                                        # let go at 13.38: air is squeezed out from under it
    fall = air(d, lambda f, t: oct_(f, 130 + 1150 * (t / d) ** 2.6, 1.0) + .55 * oct_(f, 62 + 60 * (t / d) ** 2, .6) + .30 * oct_(f, 700 + 4600 * (t / d) ** 3, .7) * (t / d),
               lambda t: np.clip(t / (d - .030), 0, 1) ** 2.7 * np.clip((d - .030 - t) / .010, 0, 1), .8, 512)
    put(14 - d, fall, -18.5, by='rms', hall=.10)
    slam(14.0, 36.7, .3, 1.35, 118, 3.8, 1.15)
    put(14.0, body(42, 420, 30, 2.4, 1.1, .5), -8, hall=.2, cath=.18, fat=2.2)
    put(14.0, crush(1.8, .24, 520, 1.2, 700), -9.5, hall=.25, cath=.1, fat=2.)
    put(14.05, air(2.0, lambda f, t: oct_(f, 1500 + 2600 * np.minimum(1, t / 1.1), .7) * (1 + .5 * np.sin(2 * np.pi * (.0006 * f + 5 * t))),
                   env((0, 0), (.25, .7), (.8, 1), (2.0, 0), pw=1.4), 1.), -33, hall=.4, cath=.5, by='rms')  # gold runs out along the veins

    # ---- s05 THE BUILD 16-22 -----------------------------------------------------------
    whip(16.0, .24, .22, 1300, -24, -.5)
    for i in range(9):
        t, x = 16.5 + i * .5, i / 8
        d = .34
        sd = (-1) ** i
        put(t - d, rush(d, 380 + 120 * x, 1500 + 900 * x, .9, curve=2.2, gap=.014, width=1.), -29 + 3 * x, pan=sd * .45, by='rms')
        k = 12 + 3 * i                                                                             # the course arrives together, leader on the beat
        ts = np.concatenate([[0], np.abs(rng.normal(.006, .016, k))])
        am = np.concatenate([[1], U(.15, .7, k)])
        put(t, scatter('stone', ts, am, np.concatenate([[0], U(-.95, .95, k)]), .3), -12 + 1.5 * x, room=.3, hall=.22, fat=2.2)
        put(t, body(120 * 2 ** (i / 14), 1500, 26, .8, .38, .55), -13 + 2 * x, hall=.22, pan=-sd * .18, fat=2.)
        put(t, click(.0018, 1300), -18 + 2 * x, hall=.2)
        put(t, crush(.4, .06, 1500), -16 + 2 * x, room=.2, hall=.15, fat=1.8)
        put(t, sub(125, 49, .6, .035, 1.6), -16 + 2 * x)
    put(20.35, rush(.65, 420, 3800, .9, curve=2.8, gap=.020, top=.3), -26, by='rms')
    T = 21.0                                                                                       # the keystone drops home, every window lights
    put(T, click(.0016, 2500), -13, hall=.3)
    put(T, chime([(0, 'F5', 1, 0), (0, 'C6', .62, -.3), (0, 'F6', .42, .3), (.060, 'A5', .5, -.5), (.120, 'C6', .42, .5), (.180, 'F6', .40, -.6), (.240, 'A6', .30, .6)], 5., 4.2), -8, hall=.4, cath=.35)
    put(T, clang(hz('F3'), 1.6), -14, hall=.3)
    slam(T, hz('F1'), -2, 1., 110, 2.6, .25, 1.1)
    put(T + .01, air(1.8, lambda f, t: oct_(f, 2400 + 5200 * np.minimum(1, t / .42), .8), env((0, 0), (.05, .6), (.36, 1), (.8, .3), (1.8, 0), pw=1.4)), -29, hall=.4, cath=.3, by='rms')
    q = rng.exponential(.22, 120)
    put(T + .03, scatter('tink', q, U(.1, 1, 120) ** 2 * np.exp(-q / .5), U(-1, 1, 120), 1.4), -22, hall=.5, cath=.3)

    # ---- s06 THE FORGE 22-26 -----------------------------------------------------------
    whip(22.0, .22, .26, 700, -26, .4)
    fl = np.interp(np.arange(int(4.2 * SR)) / SR, np.linspace(0, 4.2, 110), 1 + .38 * rng.standard_normal(110)).clip(.25, 2)
    fire = air(4.2, lambda f, t: oct_(f, 145, .9) + .10 * oct_(f, 1700, 1.), env((0, 0), (.15, 1), (3.95, 1), (4.2, 0)), .9)
    put(21.95, (fire * fl[:fire.shape[1]]).astype(np.float32), -31, room=.2, by='rms')
    ts = poisson(lambda t: np.full_like(t, 16.), 4.)
    put(22.0, scatter('grit', ts, U(.05, 1, len(ts)) ** 3, U(-.9, .9, len(ts)), 4.), -22, room=.4)
    for T, v, hop in ((23.0, 0., (.20, .31)), (25.0, 1.2, (.22, .34))):
        put(T - .44, rush(.44, 170, 820, .9, curve=2.6, gap=.016, width=.35), -21, by='rms')         # the hammer comes down
        put(T, click(.0012, 3000), -8 + v, hall=.2)
        put(T, anvil(), -5 + v, room=.15, hall=.24, cath=.05, fat=1.5)
        put(T, body(140, 900, 22, .5, .22, .4), -8 + v, hall=.15, fat=2.)                                   # hammer face and the block under the anvil
        put(T, crush(.3, .03, 3200, 1.1, 2500), -9.5 + v, hall=.2, fat=1.8)
        put(T, sub(140, 73.4 if v == 0 else 65.4, 1., .04, 1.6), -11 + v)
        put(T, sub(100, 36.7 if v == 0 else 32.7, 1.7, .09, 1.6), -11 + v, bus='sub')
        for j, h in enumerate(hop):                                                                # hammer bounces: two light taps, as smiths do
            put(T + h, anvil(), -19 - 7 * j + v, room=.2, hall=.25)
        put(T + .012, air(1.9, lambda f, t: oct_(f, 5200 - 1500 * np.minimum(1, t), .8), env((0, 0), (.02, 1), (.25, .5), (.8, .2), (1.9, 0), pw=1.5), 1.), -27 + v, room=.15, by='rms')
        q = np.concatenate([rng.exponential(.16, 340), rng.normal(.55, .16, 200)])                  # sparks: the spray, then the floor bounce
        put(T + .010, scatter('grit', q, U(.05, 1, 540) ** 2.2 * np.exp(-q / .7), np.clip(U(-1, 1, 540) * (.3 + 2 * q), -1, 1), 1.9), -13.5 + v, room=.3, fat=2.4)
        q = np.abs(rng.normal(.55, .28, 70))
        put(T, scatter('tink', q, U(.05, 1, 70) ** 2.2, U(-1, 1, 70), 1.6), -23 + v, room=.4, hall=.2, fat=1.6)

    # ---- s07 THE ARMOR 26-30 -----------------------------------------------------------
    whip(26.0, .22, .22, 1100, -24, -.5)
    T, d = 28.0, .62
    ring = lambda f, t: sum(oct_(f, c * (.9 + .16 * t / d), .045) * w for c, w in ((1230, .6), (2380, 1), (3640, .8), (5650, .5)))
    put(T - d, air(d, lambda f, t: ring(f, t) + .5 * oct_(f, 700 + 2200 * (t / d) ** 2, .9), lambda t: np.clip(t / (d - .014), 0, 1) ** 2.6 * np.clip((d - .014 - t) / .006, 0, 1), .6, 2048),
        -23, hall=.2, by='rms')                                                                    # steel cutting air
    put(T, click(.0014, 2400), -9, hall=.3)
    put(T, blade(), -6, hall=.30, cath=.28, fat=1.4)
    put(T, body(180, 2400, 34, .8, .30, .45), -8, hall=.25, fat=2.2)                                         # stone splits
    put(T, crush(.7, .08, 1800, 1.2, 1300), -9, hall=.25, fat=2.)
    put(T, sub(150, 36.7, 1.9, .06, 1.6), -11, bus='sub')
    put(T, sub(190, 73.4, .5, .03, 1.5), -13)
    put(T + .004, air(.24, lambda f, t: oct_(f, 3300 + 2600 * t / .24, .45), env((0, 1), (.05, .7), (.24, 0), pw=1.5), .7, 512), -23, hall=.3, by='rms')  # edge scraping in the slot
    put(T + .02, spray('stone', 46, .20, 1.2, .5), -16, hall=.3, fat=1.6)
    put(T + .01, spray('grit', 200, .14, 1., .4), -16, room=.3, fat=1.8)
    put(T + .06, air(.9, lambda f, t: oct_(f, 340, .9), env((0, 0), (.09, 1), (.35, .3), (.9, 0), pw=1.3)), -31, by='rms')   # candles gutter

    # ---- s08 THE KINGDOM 30-34 ---------------------------------------------------------
    whip(30.0, .30, .20, 1500, -21, .6)
    gust = np.interp(tt(4.1), np.linspace(0, 4.1, 26), 1 + .28 * rng.standard_normal(26)).clip(.4, 1.8)
    for lo, hi, w, lv, pk in ((210, 420, .8, -25.5, 1.), (1500, 3400, .85, -28, 1.5)):               # body of the wind, and the edge of it
        x = air(4.1, lambda f, t: oct_(f, lo + (hi - lo) * t / 4 + lo * .25 * np.sin(2 * np.pi * .7 * t + pk), w), env((0, .5), (.4, .7), (3.9, 1.05), (4.0, .6), (4.06, 0), pw=pk), 1.)
        put(30.0, x * gust[:x.shape[1]].astype(np.float32), lv, by='rms', bus='wind')
    for t, sd, fc, r, lv in ((30.36, -.95, 1100, .075, -23), (30.74, .95, 900, .080, -22.5), (31.62, .8, 1000, .075, -23), (31.86, -.9, 1250, .065, -23.5), (32.14, .95, 850, .075, -21.5),
                             (32.95, -.95, 1200, .065, -22), (33.32, .95, 1000, .070, -21), (33.66, -.9, 1500, .060, -21.5)):
        put(t - .5, flyby(1.0, .5, fc, r, .30, sd), lv, hall=.10, by='rms', bus='wind')              # towers
    t = BRIDGE_UNDER                                                                               # under the first arch: the world closes, booms and opens
    put(t - .5, flyby(1.1, .5, 620, .085, .30, .15, 1.2, 1.3), -16.5, hall=.25, by='rms', bus='wind')
    put(t - .045, sub(95, 48, .55, .06, 1.6), -14)
    put(t - .5 + .10, flyby(1.0, .5, 1600, .05, .2, -.5), -24, hall=.4, by='rms', bus='wind')
    t = BRIDGE_OVER                                                                                # skimming the deck of the second, lamps left and right
    put(t - .5, flyby(1.0, .5, 1350, .060, .32, .1, 1., .6), -18, hall=.15, by='rms', bus='wind')
    for dt, sd in ((-.055, -.9), (.0, .9), (.05, -.9)):
        put(t + dt - .2, flyby(.4, .2, 2600, .022, .25, sd, .7, .1), -25, by='rms', bus='wind')

    # ---- s09 CHRIST FIRST 34-38 --------------------------------------------------------
    whip(34.0, .16, .55, 900, -24, hall=.3)
    # thin air above the clouds, then the light arrives: a long breath in, released exactly on 35.0
    breath = lambda f, t: oct_(f, 900 * 2 ** (1.9 * t), .75) + .45 * oct_(f, 3600 * 2 ** (.8 * t), .6) * (1 + .6 * np.sin(2 * np.pi * (.0011 * f - 3 * t)))
    put(34.0, air(1.0, breath, env((0, 0), (.3, .10), (.6, .32), (.82, .78), (.90, 1), (.975, .30), (1.0, .16)), 1.), -23.5, hall=.25, cath=.25, by='rms')
    put(35.0, air(3.2, lambda f, t: oct_(f, 5200 * np.exp(-t / 1.6) + 900, .95) + .45 * oct_(f, 420, .9), env((0, 1), (.06, .85), (.4, .45), (1.3, .16), (3.2, 0), pw=1.2), 1.) *
        np.minimum(1, tt(3.2) / .0025).astype(np.float32), -20, hall=.25, cath=.45, by='rms')
    put(35.0, chime([(0, 'D7', .5, -.4), (0, 'A6', .7, .3), (0, 'F#6', .6, 0), (.07, 'D7', .3, .6), (.14, 'A7', .16, -.6)], 4., 3., .15), -19, hall=.4, cath=.6)
    put(35.0, sub(80, 36.7, 3.0, .14, 1.3), -13, bus='sub')
    put(35.2, air(2.9, lambda f, t: oct_(f, 520 + 160 * np.sin(2 * np.pi * .45 * t), .55) + .15 * oct_(f, 2600, .6), env((0, 0), (.9, 1), (2.2, .9), (2.9, 0))), -37, hall=.3, by='rms')

    # ---- s10 THE CROWN 38-44 -----------------------------------------------------------
    whip(38.0, .20, .40, 1500, -36, hall=.4)
    for T, lv, sd in ((38.95, -44, 1), (43.30, -45, -1)):                                          # small rakes of light
        x = air(1.0, lambda f, t: oct_(f, 5200 + 2600 * t, .45), lambda t: np.exp(-.5 * ((t - .5) / .15) ** 2), .5)
        l, r = pan_g(sd * np.tanh((tt(1.) - .5) / .2) * .7)
        put(T - .5, np.stack([x[0] * l, x[1] * r]).astype(np.float32), lv, hall=.5, by='rms')
    T = 41.0                                                                                       # the hero stone catches it
    put(T - .6, air(.6, lambda f, t: oct_(f, 3000 + 5200 * (t / .6) ** 2, .5), lambda t: np.clip(t / .588, 0, 1) ** 3 * np.clip((.590 - t) / .004, 0, 1), .8), -40, hall=.3, by='rms')
    put(T, chime([(0, 'A7', .55, .15), (0, 'D7', .8, -.15), (.045, 'E7', .34, .5), (.095, 'B7', .24, -.5), (.150, 'D8', .20, .35), (.230, 'A7', .22, -.3), (.34, 'E8', .10, .6)], 3.8, 2.6, .25), -20.5, hall=.35, cath=.5)
    q = np.sort(rng.exponential(.28, 34))
    put(T + .02, scatter('tink', q, U(.1, 1, 34) ** 2 * np.exp(-q / .5), U(-.9, .9, 34), 1.6), -36, hall=.5, cath=.5)
    put(T, air(1.4, lambda f, t: oct_(f, 8200 - 1500 * t, .5) * (1 + .7 * np.sin(2 * np.pi * (.0009 * f + 9 * t))), env((0, 1), (.05, .8), (.4, .3), (1.4, 0), pw=1.3), 1.), -37, hall=.4, cath=.4, by='rms')

    # ---- s11 THE PROOF 44-50 -----------------------------------------------------------
    put(43.30, rush(.70, 200, 2600, 1., curve=3., gap=.022, top=.2), -22, by='rms', hall=.08)
    for T, root, v, ch in ((44.0, 'G1', 0., .9), (46.0, 'Bb1', 1.3, .35), (48.0, 'C2', 1.6, .7)):
        slam(T, hz(root), v - 1.5, 1.1, 125, 2.8, ch, 1.1)
        put(T, clang(hz(root) * 2), -7.5 + v, hall=.28, cath=.10, fat=1.8)
        put(T, body(1200, 6800, 24, .9, .32, .2), -13 + v, hall=.3, fat=1.6)
    for T, dt, v in ((44.0, .17, -17), (44.0, .34, -25), (46.0, .17, -16), (46.0, .34, -24), (48.0, .30, -15)):       # one short hop, then the weight wins
        r = {44.: 'G2', 46.: 'Bb2', 48.: 'C3'}[T]
        put(T + dt, clang(hz(r), 1.2), v + 2, hall=.3)
        put(T + dt, body(80, 900, 20, .5, .2, .5), v, hall=.25)
        put(T + dt, sub(110, hz(r) / 2, .5, .04, 1.4), v)
    whip(45.75, .20, .10, 2200, -25, .7)
    put(45.77, rush(.23, 900, 260, 1., curve=1.3, gap=.012), -22, by='rms')                         # falls from above: pitch drops with it
    whip(47.75, .20, .10, 2200, -25, -.7)
    for sd in (-1, 1):                                                                             # two halves driven together from the wings
        put(47.77, rush(.23, 420, 2100, .9, curve=1.6, gap=.012, width=.3), -24, pan=sd * .85, by='rms')
    put(48.10, air(1.3, lambda f, t: oct_(f, 240, .7) + .25 * oct_(f, 900, .7), env((0, 0), (.25, 1), (.8, .7), (1.3, 0))), -25, hall=.3, by='rms')   # monoliths grind up behind it

    # ---- s12 THE NAME 50-56 ------------------------------------------------------------
    whip(50.0, .24, .20, 1700, -23, .6)
    ts = np.sort(.40 + .40 * rng.beta(1.6, 1.3, 90))                                               # shards of gold find their places .42 - .80
    put(50.0, scatter('tink', ts, U(.15, 1, 90) ** 1.7 * (.4 + ts), U(-1, 1, 90) * (1.05 - ts), .95), -16, hall=.25, fat=1.6)
    put(50.80, body(700, 5200, 20, .4, .09, .3), -19, hall=.2)                                       # and lock, hanging
    T = 51.0
    slam(T, 36.7, .6, 1.4, 124, 3.8, .5, 1.1)
    put(T, clang(hz('D2'), 3.6), -7.5, hall=.3, cath=.25, fat=1.8)
    put(T, body(48, 520, 30, 2.4, .9, .5), -9, hall=.2, cath=.15, fat=2.)
    put(T, body(1200, 8200, 34, 1.4, .5, .2), -11, hall=.35, cath=.2, fat=1.6)
    put(T + .01, air(2.6, lambda f, t: oct_(f, 700 + 3800 * np.exp(-t / .5), 1.1) + .6 * oct_(f, 120, .8), env((0, 0), (.02, 1), (.4, .42), (1.4, .12), (2.6, 0), pw=1.4)), -20, hall=.35, cath=.3, by='rms')
    x = air(1.3, lambda f, t: oct_(f, 4200 + 2600 * t, .55), lambda t: np.exp(-.5 * ((t - .65) / .20) ** 2), .5)         # the light sweep crosses the letters 52.05 - 53.05
    l, r = pan_g(np.tanh((tt(1.3) - .65) / .28) * .85)
    put(51.90, np.stack([x[0] * l, x[1] * r]).astype(np.float32), -31, hall=.4, cath=.4, by='rms')
    q = np.sort(rng.exponential(.55, 26))                                                          # seams cooling
    put(T + .45, scatter('tink', q, U(.1, 1, 26) ** 2 * np.exp(-q / 1.1), U(-.8, .8, 26), 2.6), -33, hall=.5, cath=.4)


def reverse_riser(spaces):
    """50-51: the title hit itself, played backward through the cathedral, sucked into its own first sample"""
    d = 1.02
    n = int(d * SR)
    x = S.stereo(body(90, 5200, 60, .35, .30, .35) * 1., 0) + .7 * crush(.35, .08, 1800)
    w = S.convolve(np.pad(x, ((0, 0), (0, SR // 2))), spaces['cath'])[:, :n]
    w = w[:, ::-1] * (np.clip(tt(d) / (d - .02), 0, 1) ** 1.7).astype(np.float32)
    w = S.spec_filter(np.ascontiguousarray(w), lambda f: S.hp(f, 170) * (1 + 1.4 * S.hp(f, 3000, 1)))
    w = w * np.clip((d - .022 - tt(d)) / .006, 0, 1).astype(np.float32)
    put(51.0 - d, w, -19.5, by='rms')
    put(51.0 - .95, rush(.95, 260, 5200, .95, curve=3.2, gap=.024, top=.25), -24.5, by='rms')
    t = tt(.95)                                                                                    # and a pitch that climbs an octave and a half into D
    f = hz('A3') * 2 ** (1.417 * (t / .95) ** 2.2)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = sum(np.sin(ph * k + k) / k ** 1.3 for k in (1, 2, 3, 5)) * (t / .95) ** 3 * np.clip((.928 - t) / .006, 0, 1)
    put(51.0 - .95, y.astype(np.float32), -30, hall=.2, by='rms')


# ---------------------------------------------------------------------------------------- mix
# the score steps back: (time, full band dB, extra below 110 Hz dB, hold s, release s)
DUCK = [(2.0, 1.5, 2, .05, .30), (8.0, 1.5, 2, .03, .12), (8.25, 1.5, 1, .03, .12), (8.5, 2, 1, .03, .12), (8.75, 2.5, 1, .03, .12), (9.0, 4.5, 8, .10, .42),
        (14.0, 5.0, 11, .13, .50), (21.0, 3.0, 4, .07, .35), (23.0, 3.5, 5, .07, .32), (25.0, 3.5, 5, .07, .32), (28.0, 3.5, 5, .08, .38),
        (BRIDGE_UNDER - .05, 2.0, 2, .08, .20), (BRIDGE_OVER - .04, 1.6, 1, .06, .16), (35.0, 1.5, 2, .05, .40),
        (44.0, 4.0, 9, .10, .38), (46.0, 4.0, 10, .10, .38), (48.0, 4.5, 9, .11, .42), (51.0, 5.0, 11, .14, .50)] + \
       [(4 + i * .5, 1.6, 1.5, .02, .10) for i in range(8)] + [(16.5 + i * .5, 2.0, 2, .03, .13) for i in range(9)]
SCORE_TRIM = -1.6
FADER = [(0, 0), (38.3, 0), (39.4, 2.2), (43.2, 2.2), (43.8, 0), (56, 0)]                         # the scripture is read over a felt piano: keep it above the room it is played in
SUB_LVL = 1.5                                          # one clean drop per blow: the effects carry it, the score's own sub steps aside
# the breath before a blow (time, depth dB, length s): everything lets go, then the hit owns the silence
BREATH = [(4.0, 6, .075), (8.0, 5, .050), (9.0, 7, .070), (14.0, 8, .060), (21.0, 5, .075), (35.0, 3, .070), (44.0, 7, .075), (46.0, 5, .060), (48.0, 7, .075), (51.0, 11, .115)]


def breath():
    t = np.arange(N) / SR
    g = np.zeros(N)
    for h, a, d in BREATH:
        x = np.clip((t - (h - d)) / (.55 * d), 0, 1)
        g -= a * x * x * (3 - 2 * x) * np.clip((h - .0004 - t) / .0025, 0, 1)
    return db(g).astype(np.float32)


def fx_tone(f):
    """glass, sparks and air sat 5-7 dB above the orchestra's own top: ease them into the same room"""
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


def onsets(x, thr=4.):
    """blind onset detector, knows nothing of the cue sheet: rise of log energy in six bands over the 12 ms before, 0.5 ms hops,
    each peak then walked back to the first sample block that clears the floor. -> times, strengths (dB)"""
    H = SR // 2000
    m = x.astype(np.float64)
    nov = 0
    for lo, hi in ((40, 160), (160, 500), (500, 1500), (1500, 4000), (4000, 9000), (9000, 16000)):
        b = signal.sosfilt(signal.butter(2, [lo, hi], 'bp', fs=SR, output='sos'), m, axis=-1)
        e = (b ** 2).sum(0)[:x.shape[1] // H * H].reshape(-1, H).mean(1)
        e = 10 * np.log10(ndimage.uniform_filter1d(e, 3) + 1e-8)          # floor at -80 dB: silence cannot flag
        past = np.concatenate([[-80.], ndimage.maximum_filter1d(e, 24, origin=11)[:-1]])      # loudest of the 12 ms before
        ahead = ndimage.maximum_filter1d(e, 6, origin=-3)                                      # loudest of the 3 ms after
        r = np.clip(ahead - past, 0, 30)
        nov = nov + r / 6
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
    bad, worst = 0, 0
    print(f'\n{name}: {len(T)} onsets found')
    for h, what in HITS:
        near = np.abs(T - h) < .030
        if not near.any():
            print(f'  {h:7.3f}  {what:22s}  NOT FOUND')
            bad += 1
            continue
        j = np.flatnonzero(near)[np.argmax(G[near])]
        e = (T[j] - h) * 1000
        worst = max(worst, abs(e))
        bad += abs(e) > 10
        print(f'  {h:7.3f}  {what:22s}  {e:+5.1f} ms  strength {G[j]:4.1f}{"   LATE/EARLY" if abs(e) > 10 else ""}')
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
    hush = db(np.interp(T, [11.2, 11.9, 12.7, 13.9], [0, -7, -22, -60])).astype(np.float32)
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
    pre = (lo * (g * gl) + (mus - lo) * g + fx) * breath()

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
