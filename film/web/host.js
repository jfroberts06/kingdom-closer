// KINGDOM, live: the one module that runs the film. API in SPEC section 8. No visible DOM besides its canvas (or video), no pointer or key listeners.
// Layout of this file: maths · Look (the viewer's camera) · Score (sound) · captions · createHost and the shared API · video backend · WebGL backend.
import { DURATION, FPS, SCORE, VIDEO, END_HOLD, FILM, at, nextEvent } from './film.js';

const DEG = Math.PI / 180, LAST = 55.95, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t, smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const outCubic = x => 1 - (1 - clamp(x)) ** 3, inOutCubic = x => { x = clamp(x); return x < .5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2; }, median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const pause = ms => new Promise(r => setTimeout(r, ms)), breath = () => new Promise(r => { let d = 0; const go = () => d++ || r(); if (globalThis.requestAnimationFrame) requestAnimationFrame(() => setTimeout(go)); setTimeout(go, 120); });   // a frame for the page, even in a hidden tab
const num = i => String(i + 1).padStart(2, '0');

// ---------- the viewer's camera: an offset on the film pose, in degrees and log-dolly ----------
/** x eased into (lo, hi): 1:1 near zero, never past the limit */
export const soft = (x, lo, hi) => { const h = x > 0 ? hi : lo; return h ? h * Math.tanh(x / h) : 0; };
const unsoft = (x, lo, hi) => { const h = x > 0 ? hi : lo; return h ? h * Math.atanh(Math.min(.995, x / h)) : 0; };
/** how far this shot lets the viewer go at local time t */
export const limits = (def, t) => { const u = clamp(t / def.dur), two = v => v.length < 4 ? v : [lerp(v[0], v[2], u), lerp(v[1], v[3], u)]; return { y: two(def.yaw), p: two(def.pitch), l: def.dolly.map(Math.log) }; };
export class Look {
  constructor({ still = false } = {}) { this.still = still; this.keys = { x: 0, y: 0 }; this.reset(); }     // still = prefers-reduced-motion
  reset() { this.raw = { y: 0, p: 0, l: 0 }; this.app = { y: 0, p: 0, l: 0 }; this.vel = null; this.track = []; this.home = null; this.arc = null; this.drift = 0; this.kv = { x: 0, y: 0 }; }
  /** any deliberate input: stop whatever the camera was doing by itself, exactly where it is */
  grab(L) { if (this.home || this.arc?.on || this.drift) { this.raw = { y: unsoft(this.app.y, ...L.y), p: unsoft(this.app.p, ...L.p), l: unsoft(this.app.l, ...L.l) }; } this.home = this.arc = this.vel = null; this.drift = 0; this.idle = 0; }
  drag(dx, dy, def, L, now) { this.grab(L); const s = def.look ? -1 : 1, y = -dx * 110 * s, p = dy * 50 * s; this.raw.y += y; this.raw.p += p; this.fence(L); this.track.push([now, y, p]); while (this.track.length && now - this.track[0][0] > 80) this.track.shift(); }
  release(now) { const tr = this.track.filter(e => now - e[0] <= 80); this.track = []; if (this.still || tr.length < 2) return; const s = Math.max(.016, (now - tr[0][0]) / 1000); this.vel = { y: tr.reduce((a, e) => a + e[1], 0) / s, p: tr.reduce((a, e) => a + e[2], 0) / s }; }
  zoom(k, L) { this.grab(L); this.raw.l += Math.log(clamp(k, .2, 5)); this.fence(L); }
  steer(x, y, L) { if ((x || y) && !(this.keys.x || this.keys.y)) this.grab(L); this.keys = { x, y }; }
  fence(L) { const f = (x, [lo, hi]) => clamp(x, lo * 1.6, hi * 1.6); this.raw.y = f(this.raw.y, L.y); this.raw.p = f(this.raw.p, L.p); this.raw.l = f(this.raw.l, L.l); }
  /** ease back onto the filmmaker's path, wherever it has moved to */
  goHome(dur = .65) { this.home = { from: { ...this.app }, s: 0, dur }; this.raw = { y: 0, p: 0, l: 0 }; this.arc = this.vel = null; this.drift = 0; this.track = []; }
  invite(def) { this.arc = { on: false, s: 0, to: 0, def }; }
  set(y, p, k) { this.reset(); this.app = { y, p, l: Math.log(k) }; this.pinned = true; }
  get moving() { return !!(this.home || this.vel || this.keys.x || this.keys.y || this.arc?.on); }
  tick(dt, def, L, held) {
    if (this.pinned) { this.pinned = false; return; }
    if (this.home) { const h = this.home; h.s += dt; const k = 1 - inOutCubic(h.s / h.dur); this.app = { y: h.from.y * k, p: h.from.p * k, l: h.from.l * k }; if (h.s >= h.dur) { this.home = null; this.app = { y: 0, p: 0, l: 0 }; } return; }
    if (!held) { this.kv = { x: 0, y: 0 }; return; }
    const s = def.look ? -1 : 1, e = 1 - Math.exp(-dt / .06); this.kv.x += (this.keys.x - this.kv.x) * e; this.kv.y += (this.keys.y - this.kv.y) * e; if (!this.keys.x && Math.abs(this.kv.x) < .01) this.kv.x = 0; if (!this.keys.y && Math.abs(this.kv.y) < .01) this.kv.y = 0;   // about 180 ms to full speed
    this.raw.y += this.kv.x * 70 * s * dt; this.raw.p += this.kv.y * 40 * s * dt;
    if (this.vel) { const v = this.vel, k = Math.exp(-dt / .18); this.raw.y += v.y * .18 * (1 - k); this.raw.p += v.p * .18 * (1 - k); v.y *= k; v.p *= k; if (Math.hypot(v.y, v.p) < .5) this.vel = null; }
    this.idle = this.moving || this.track.length ? 0 : (this.idle || 0) + dt; let extra = 0;
    if (this.arc && !this.still) { const A = this.arc; A.s += dt; if (A.s > .9) { A.on = true; const wide = Math.abs(L.y[0]) > L.y[1] ? L.y[0] : L.y[1]; this.raw.y = unsoft(Math.sign(wide) * Math.min(12, Math.abs(wide) * .4) * smooth((A.s - .9) / 2.4), ...L.y); if (A.s > 3.3) this.arc = null; } }
    else if (!this.still && this.idle > 5) { this.drift += dt; extra = 3 * smooth(this.drift / 4) * Math.sin(this.drift * Math.PI / 8); }
    this.fence(L); const k = 1 - Math.exp(-9 * dt), y = soft(this.raw.y + extra, ...L.y), p = soft(this.raw.p, ...L.p), l = soft(this.raw.l, ...L.l); this.app.y += (y - this.app.y) * k; this.app.p += (p - this.app.p) * k; this.app.l += (l - this.app.l) * k;
  }
  /** dolly factor including the shot's pull (moving in as it turns) */
  k(def, L) { const m = this.app.y > 0 ? L.y[1] : -L.y[0]; return Math.exp(this.app.l) * (1 - (1 - def.pull) * smooth(Math.abs(this.app.y) / Math.max(1, m))); }
  get active() { return Math.abs(this.app.y) > .5 || Math.abs(this.app.p) > .5 || Math.abs(Math.exp(this.app.l) - 1) > .01; }
}

// ---------- how a hold brings time to rest: speed starts at 1, falls smoothly, and never reaches the next hit ----------
export const settle = (T, gap, moving = true) => { const A = moving ? Math.min(.28, .8 * gap) : 0, B = Math.min(.25, .8 * (gap - A)); return s => T + (A > 1e-4 ? A * (1 - Math.exp(-s / A)) : 0) + B * (1 - Math.exp(-s / 12)); };

// ---------- sound ----------
class Score {
  constructor(onInterrupt) { this.onInterrupt = onInterrupt; this.buf = null; this.ctx = null; this.src = null; this.want = null; this.muted = false; this.timer = 0; }
  async load() { const r = await fetch(SCORE); if (!r.ok) throw new Error(`score: ${r.status}`); const C = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext; this.buf = await new C(2, 1, 44100).decodeAudioData(await r.arrayBuffer()); }
  /** must run inside a user gesture */
  unlock() {
    if (!this.buf) return; clearTimeout(this.sleep); try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* not on this browser */ }
    if (!this.ctx) { const C = globalThis.AudioContext || globalThis.webkitAudioContext; if (!C) { this.buf = null; return; } const c = this.ctx = new C(); this.build(c);
      c.onstatechange = () => { if (c.state === 'running') { this.asleep = false; if (this.want) this.play(this.want); } else if (this.src && !this.asleep) { this.stop(0); this.onInterrupt(); } }; }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  build(c) {
    const g = v => { const n = c.createGain(); n.gain.value = v; return n; }; this.level = g(0); this.low = c.createBiquadFilter(); this.low.type = 'lowpass'; this.low.frequency.value = 18000; this.low.Q.value = .4; this.send = g(0); this.master = g(this.muted ? 0 : 1); this.hall = c.createConvolver();
    const n = 2.8 * c.sampleRate | 0, ir = c.createBuffer(2, n, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let y = 0; for (let i = 0; i < n; i++) { const x = i / n; y += ((Math.random() * 2 - 1) - y) * (.55 - .4 * x); d[i] = y * (1 - x) ** 2.6; } } this.hall.buffer = ir;
    this.level.connect(this.low).connect(this.master).connect(c.destination); this.send.connect(this.hall).connect(this.master);
  }
  get lag() { return this.ctx?.outputLatency || this.ctx?.baseLatency || 0; }
  /** film time that is being heard right now, or null when nothing is */
  heard() { return this.src && this.ctx.state === 'running' ? this.offset + (this.ctx.currentTime - this.startedAt) - this.lag : null; }
  ramp(p, v, s) { const t = this.ctx.currentTime; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); s ? p.linearRampToValueAtTime(v, t + s) : p.setValueAtTime(v, t); }
  /** now() -> film time. Starts far enough ahead that what is heard matches the picture at once; joins late if the context is not running yet */
  play(now) {
    if (!this.ctx) return; this.want = now; if (this.ctx.state !== 'running') return; this.want = null; this.kill(); const c = this.ctx, off = now() + this.lag; if (off >= this.buf.duration) return;
    const s = this.src = c.createBufferSource(); s.buffer = this.buf; s.connect(this.level); s.connect(this.send); this.offset = Math.max(0, off); this.startedAt = c.currentTime; s.start(0, this.offset); s.onended = () => { if (this.src === s) this.src = null; };
    this.ramp(this.send.gain, 0, .02); this.ramp(this.low.frequency, 18000, 0); this.ramp(this.level.gain, 1, now() < .05 ? .01 : .12);
  }
  kill() { clearTimeout(this.timer); clearTimeout(this.sleep); if (this.src) { const s = this.src; this.src = null; try { s.stop(); } catch { /* already over */ } s.disconnect(); } }
  /** the last chord hangs in the hall and falls into silence */
  hang() {
    this.want = null; if (!this.src) return this.stop(); const c = this.ctx, t = c.currentTime; this.ramp(this.send.gain, .5, .06); this.low.frequency.cancelScheduledValues(t); this.low.frequency.setValueAtTime(18000, t); this.low.frequency.exponentialRampToValueAtTime(400, t + .45); this.ramp(this.level.gain, 0, .45);
    clearTimeout(this.timer); this.timer = setTimeout(() => this.kill(), 500); this.rest();
  }
  stop(ms = 60) { this.want = null; if (!this.src) return; if (!ms) return this.kill(); this.ramp(this.level.gain, 0, ms / 1000); this.ramp(this.send.gain, 0, ms / 1000); clearTimeout(this.timer); this.timer = setTimeout(() => this.kill(), ms + 10); this.rest(); }
  rest() { clearTimeout(this.sleep); this.sleep = setTimeout(() => { if (!this.src && !this.want) { this.asleep = true; this.ctx.suspend().catch(() => {}); } }, 12000); }
  mute(m) { this.muted = m; if (this.ctx) this.ramp(this.master.gain, m ? 0 : 1, .08); }
  dispose() { this.kill(); clearTimeout(this.sleep); if (this.ctx) { this.ctx.onstatechange = null; this.ctx.close().catch(() => {}); } this.ctx = this.buf = null; }
}

// ---------- captions: the film's own list, re-laid for this picture ----------
const BASE = q => q.size ?? (q.style === 'hero' ? 132 : q.style === 'quote' ? 58 : 46), plain = q => q.text.replace(/\*/g, '');
export const activeCaptions = (list, t) => list.filter(q => t >= (q.at ?? 0) && t <= (q.out ?? 1e9));
export const captionText = list => list.reduce((s, q) => { const p = plain(q).replace(/\s+/g, ' ').trim(); return !s ? p : s.endsWith('-') ? s + p : s + ' ' + p; }, '');
let ruler; const measure = (q, text, size) => { ruler ||= document.createElement('canvas').getContext('2d'); const hero = q.style === 'hero'; ruler.font = `${hero ? 400 : 600} ${size}px ${hero ? 'Anton' : 'Oswald'}`; ruler.letterSpacing = `${size * (hero ? .024 : .175)}px`; return Math.max(...text.replace(/\*/g, '').split('\n').map(l => ruler.measureText(l).width)); };
/** captions that share a line on screen, top to bottom */
const rows = list => { const out = []; for (const q of list) { const y = q.y ?? (q.style === 'hero' ? .54 : .87), r = out.find(r => Math.abs(r.y - y) < .012); r ? r.q.push(q) : out.push({ y, q: [q] }); } return out.sort((a, b) => a.y - b.y); };
export function overlay(list, W, H, lift = 0) { const k = H / 1080, a = W / H, room = .92 * W;
  return rows(list).flatMap(r => { const X = q => .5 + ((q.x ?? .5) - .5) * (16 / 9) / a, span = q => { const w = measure(q, q.text, BASE(q) * k), x = X(q) * W; return q.align === 'left' ? [x, x + w] : q.align === 'right' ? [x - w, x] : [x - w / 2, x + w / 2]; }, s = r.q.map(span), w = Math.max(...s.map(e => e[1])) - Math.min(...s.map(e => e[0])), f = Math.min(1, room / w);
    return r.q.map(q => ({ ...q, size: BASE(q) * f, x: .5 + (X(q) - .5) * f, y: r.y - lift / H })); }); }
const balance = line => { const w = line.split(' '); let best = line, b = Infinity; for (let i = 1; i < w.length; i++) { const l = w.slice(0, i).join(' '), r = w.slice(i).join(' '), m = Math.max(l.length, r.length); if (m < b) { b = m; best = l + '\n' + r; } } return best; };
export function band(list, W, H, dpr) { const k = H / 1080, room = .92 * W, px = q => (BASE(q) < 40 ? 14 : q.style === 'hero' ? 52 : 19) * dpr;
  const R = rows(list).map(r => { let size = px(r.q[0]); const q = r.q.map(q => ({ ...q }));
    if (!q[0].align) { q[0].text = q[0].text.split('\n').map(l => measure(q[0], l, size) <= room ? l : l.includes(' | ') ? l.split(/\s*\|\s*/).join('\n') : balance(l)).join('\n'); size *= Math.min(1, room / measure(q[0], q[0].text, size)); }
    else { const f = 1920 * size / BASE(q[0]), xs = q.map(e => { const x = ((e.x ?? .5) - .5) * f, w = measure(e, e.text, size); return e.align === 'left' ? [x, x + w] : [x - w, x]; }), w = 2 * Math.max(...xs.flat().map(Math.abs)); size *= Math.min(1, room / w); }
    return { q, size, h: Math.max(...q.map(e => e.text.split('\n').length)) * size * (q[0].style === 'hero' ? 1.12 : 1.42) }; });
  const f = Math.min(1, .96 * H / R.reduce((s, r) => s + r.h, 0)); let y = (H - f * R.reduce((s, r) => s + r.h, 0)) / 2; const out = [];
  for (const r of R) { const size = r.size * f, h = r.h * f, mid = y + h / 2 + size * .35; for (const e of r.q) out.push({ ...e, size: size / k, x: e.align ? .5 + ((e.x ?? .5) - .5) * 1920 * (size / BASE(e)) / W : .5, y: mid / H }); y += h; } return out; }

// ---------- what both backends share ----------
class Base {
  constructor({ reducedMotion = false, params }) {
    this.reduced = !!reducedMotion; this.params = params; this.listeners = new Map(); this.dead = false; this.startT = clamp(+(params.get('t') || 0) || 0, 0, LAST);
    this.caps = { backend: 'webgl', look: true, sound: true };
    this.chapters = FILM.map((d, i) => ({ index: i, id: d.id, num: num(i), name: d.name, start: d.start, dur: d.dur, status: 'pending', still: null }));
    this.state = { mode: 'loading', reason: null, time: this.startT, chapter: at(this.startT), ended: false, scrubbing: false, buffering: false, heldBy: null, view: { active: false, yaw: 0, pitch: 0, dolly: 1 }, muted: false, quality: 0, progress: 0 };
  }
  on(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); return () => this.listeners.get(type).delete(fn); }
  emit(type, e = {}) { for (const fn of [...(this.listeners.get(type) || [])]) try { fn(e); } catch (x) { console.error(x); } }
  mode(m, also) { const s = this.state, prev = s.mode; if (prev === 'failed') return; s.mode = m; also?.(s); if (m !== prev) this.emit('mode', { mode: m, prev }); }
  progress(r) { r = clamp(r); if (r <= this.state.progress) return; this.state.progress = r; this.emit('progress', { ratio: r }); }
  buffering(on) { if (this.state.buffering === on) return; this.state.buffering = on; if (on) this.state.progress = 0; this.emit('buffering', { on }); }
  fail(reason) { this.mode('failed', s => { s.reason = reason; s.buffering = false; }); }
}

const API = ['load', 'begin', 'play', 'hold', 'toggle', 'seek', 'scrubStart', 'scrubTo', 'scrubEnd', 'goTo', 'step', 'look', 'lookEnd', 'steer', 'dolly', 'filmAngle', 'pointer', 'setMuted', 'setCaptions'];

/** Never rejects. Resolves once the backend is chosen; loading is reported by events. */
export async function createHost(opts) {
  const params = opts.params || new URLSearchParams(), base = new Base({ ...opts, params }); let impl = null;
  const video = async () => { try { return (await fetch(VIDEO, { method: 'HEAD' })).ok; } catch { return false; } };
  const use = make => { impl?.dispose(); impl = make({ ...opts, params }, base, { toVideo: async () => { if (!(await video())) return false; use(videoBackend); impl.load(); return true; } }); };
  try {
    const gpu = params.get('gl') === 'video' ? 'none' : probe(), force = params.get('gl') === 'force' || params.get('test') === '1';
    if (gpu === 'none' || (gpu === 'soft' && !force)) { if (await video()) use(videoBackend); else if (gpu === 'soft') use(webglBackend); else { base.caps.look = false; base.fail('unsupported'); } }   // a software renderer without a video still shows the film, slowly
    else use(webglBackend);
  } catch (e) { console.warn('KINGDOM', e); base.fail('unsupported'); }
  const host = { chapters: base.chapters, duration: DURATION, caps: base.caps, state: base.state, on: (t, f) => base.on(t, f), dispose() { if (base.dead) return; base.dead = true; impl?.dispose(); base.listeners.clear(); } };
  for (const k of API) host[k] = (...a) => { if (base.dead) return; try { impl?.[k]?.(...a); } catch (e) { console.warn('KINGDOM', k, e); } };   // calls that make no sense do nothing; they never throw
  if (['test', 'only', 'hold'].some(k => params.has(k))) globalThis.__host = Object.defineProperty(Object.create(host), 'debug', { get: () => impl?.debug });
  return host;
}
function probe() {                                 // 'ok' | 'soft' (software renderer) | 'none'
  if (globalThis.HTMLScriptElement?.supports && !HTMLScriptElement.supports('importmap')) return 'none';
  const gl = document.createElement('canvas').getContext('webgl2'); if (!gl) return 'none'; if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return 'none';
  const d = gl.getExtension('WEBGL_debug_renderer_info'), name = String(gl.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); gl.getExtension('WEBGL_lose_context')?.loseContext(); return /swiftshader|llvmpipe|basic render|softpipe/i.test(name) ? 'soft' : 'ok';
}

// ---------- fallback: the finished film as a video ----------
function videoBackend(opts, base) {
  const { state: st, chapters } = base, v = document.createElement('video'), tall = matchMedia('(max-aspect-ratio: 1/1)'); let raf = 0, was = null, dead = false, off = 0; Object.assign(base.caps, { backend: 'video', look: false, sound: true });
  Object.assign(v, { src: VIDEO, playsInline: true, preload: 'auto', disablePictureInPicture: true }); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true'); v.tabIndex = -1; v.muted = st.muted; const fit = () => v.style.cssText = `display:block;width:100%;height:100%;object-fit:${tall.matches ? 'contain' : 'cover'};background:#000`; fit(); tall.addEventListener('change', fit); opts.picture.append(v);
  opts.captions.style.opacity = '0'; for (const c of chapters) c.status = 'ready';
  const sync = () => { const t = clamp(v.currentTime, 0, DURATION); st.time = t; const i = at(t); if (i !== st.chapter) { const prev = st.chapter; st.chapter = i; base.emit('chapter', { index: i, prev }); } base.emit('frame', { time: t }); };
  const loop = () => { raf = requestAnimationFrame(loop); if (st.mode === 'playing') sync(); }, start = () => v.play().catch(e => { if (e.name !== 'AbortError' && !dead) { base.mode('held', s => { s.heldBy = 'system'; }); } });
  const jump = t => { st.ended = false; v.currentTime = clamp(t, 0, LAST); st.time = v.currentTime; const i = at(st.time); if (i !== st.chapter) { const prev = st.chapter; st.chapter = i; base.emit('chapter', { index: i, prev }); } base.emit('frame', { time: st.time }); };
  const ready = () => { if (st.mode !== 'loading' || dead) return; base.progress(1); if (base.startT) jump(base.startT); if (opts.params.get('hold') === '1') base.mode('held', s => { s.heldBy = 'system'; }); else base.mode('ready'); };
  v.addEventListener('progress', () => { if (v.duration && v.buffered.length && st.mode === 'loading') base.progress(v.buffered.end(v.buffered.length - 1) / v.duration); }); v.addEventListener('canplaythrough', ready); v.addEventListener('error', () => { if (!dead) base.fail('unsupported'); });
  v.addEventListener('waiting', () => { if (st.mode === 'playing') base.buffering(true); }); for (const e of ['playing', 'seeked', 'pause']) v.addEventListener(e, () => base.buffering(false)); v.addEventListener('seeked', () => { if (st.mode !== 'playing') sync(); });
  v.addEventListener('ended', () => { if (st.mode !== 'playing') return; off = setTimeout(() => { if (dead || st.mode !== 'playing') return; v.currentTime = END_HOLD; st.time = END_HOLD; base.mode('held', s => { s.heldBy = 'end'; s.ended = true; }); base.emit('ended'); }, 600); });
  const hide = () => { if (document.hidden) api.hold('system'); }; document.addEventListener('visibilitychange', hide);
  const api = {
    load() { v.load(); setTimeout(() => { if (v.readyState >= 3) ready(); }, 6000); if (!raf) loop(); },     // iOS never fires canplaythrough before a gesture
    begin() { if (st.mode !== 'ready') return; base.mode('playing'); start(); },
    play() { if (st.mode !== 'held') return; if (st.ended) return api.goTo(0); base.mode('playing', s => { s.heldBy = null; }); start(); },
    hold(by = 'tap') { if (st.mode !== 'playing' || st.scrubbing || v.ended) return; v.pause(); base.mode('held', s => { s.heldBy = by; }); },
    toggle(by = 'tap') { if (st.mode === 'playing') api.hold(by); else if (st.mode === 'held' && !(st.ended && by === 'tap')) api.play(); },
    seek(t) { if (st.mode === 'playing' || st.mode === 'held') jump(t); },
    scrubStart() { if (st.scrubbing || !['playing', 'held'].includes(st.mode)) return; st.scrubbing = true; was = st.mode; v.pause(); }, scrubTo(t) { if (st.scrubbing) jump(t); }, scrubEnd() { if (!st.scrubbing) return; st.scrubbing = false; if (was === 'playing') start(); },
    goTo(i) { if (!FILM[i] || !['playing', 'held'].includes(st.mode)) return; clearTimeout(off); jump(FILM[i].start); base.mode('playing', s => { s.heldBy = null; }); start(); },
    step(n) { if (st.mode === 'held') { const c = FILM[st.chapter]; jump(clamp(st.time + n / FPS, c.start, c.start + c.dur - .5 / FPS)); } },
    setMuted(m) { v.muted = st.muted = !!m; }, debug: { video: v },
    dispose() { dead = true; clearTimeout(off); cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', hide); tall.removeEventListener('change', fit); v.pause(); v.removeAttribute('src'); v.load(); v.remove(); } };
  return api;
}

// ---------- the live film ----------
/** level: [width, height] as a pixel budget, MSAA samples, depth of field, god rays */
export const LEVELS = [[2560, 1440, 4, 'full', 1], [1920, 1080, 4, 'full', 1], [1600, 900, 2, 'lite', 1], [1280, 720, 2, 'lite', 1], [1024, 576, 2, '', 1], [800, 450, 0, '', 0]];

/** Watches real frame intervals. When they are too long it asks for one level less on every shot, checks that this helped, and takes it back and retires if it did not. Never steps up. */
export class Governor {
  constructor(off = false) { this.off = off; this.idle = 0; this.sag = 0; this.on = 0; this.before = 0; this.rest(); }     // sag = levels wanted, on = levels in force
  rest(n = 6) { this.skip = n; this.gaps = []; }
  apply() { this.on = this.sag; this.rest(); }                                          // at a cut or a hold, where nobody can see the picture change size
  /** gap = ms since the last frame; level = in force; cost(l) = predicted ms of the shot on screen at level l, or 0 */
  watch(gap, level, cost = () => 0) {
    if (this.off) return; if (this.skip > 0) { this.skip--; return; } if (gap > 250) return; this.gaps.push(gap); if (this.gaps.length < 30) return; const m = median(this.gaps); this.gaps = []; if (this.sag !== this.on) return;
    const slow = m > Math.max(27, 1.3 * this.idle), per = l => m / Math.max(1, cost(clamp(l, 0, 5)) || 1);                 // shots differ in cost, so compare against what this one should have taken
    if (this.before) { const helped = per(level - 1) <= .9 * this.before; this.before = 0; if (!helped) { this.sag--; this.off = true; return; } }
    if (!slow) return; if (level >= 5) { this.off = true; return; } this.before = per(level); this.sag++; if (m > 45) this.apply();
  }
}

function webglBackend(opts, base, { toVideo }) {
  const { state: st, chapters, params, reduced } = base, { picture, captions: capCanvas } = opts, now0 = performance.now(), test = params.get('test') === '1', only = params.get('only')?.split(','), qLock = params.has('q') ? clamp(+params.get('q') | 0, 0, 5) : null;
  const touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches, small = touch && (navigator.deviceMemory || 8) <= 3; let lean = params.get('lean') === '1' || small, software = false;
  // How many shots live in memory at once: all | half (two reels) | next (the one on screen and the one after it)
  let reel = ['all', 'half', 'next'].includes(params.get('reel')) ? params.get('reel') : lean ? 'half' : 'all';
  Object.assign(base.caps, { backend: 'webgl', look: true, sound: !test });

  // a static wrapper that only clips; the canvas is placed inside it with margins, so anything the interface positions stays on top
  const box = document.createElement('div'); box.style.cssText = 'width:100%;height:100%;overflow:hidden;background:#000'; box.setAttribute('aria-hidden', 'true'); picture.append(box);
  let canvas = null, live = null, E = null, R = [], slate = null, motes = null, gen = 0, dead = false, started = false;       // R[i] = the built shot, or undefined
  let pw = 0, ph = 0, cssKey = '', virtual = 0, last = 0, wall = 0, raf = 0;
  const clock = () => test ? virtual : performance.now(), look = new Look({ still: reduced });

  // ---- transport state
  let T = base.startT, run = false, poster = false, posterAt = 0, outro = false, glide = null, glideAt = 0, dip = null, veil = 0, free = 0, freeRamp = null, arcs = 0, lastInput = 0, frames = 0, scrubWas = null, mouse = { x: 0, y: 0, ax: 0, ay: 0 };
  const gov = new Governor(qLock != null || test), idles = [];
  const def = () => FILM[st.chapter], ready = i => chapters[i].status === 'ready' && !!R[i], broken = i => chapters[i].status === 'missing' || chapters[i].status === 'failed', L = () => limits(def(), T - def().start);
  const score = new Score(() => { if (st.mode === 'playing') hold('system'); });
  const sing = () => { if (st.mode === 'playing' && run && !st.scrubbing && !waiting() && !st.buffering) score.play(() => T); };     // start the sound from the time on screen, if it should be heard at all
  /** true (and buffering) when the shot under the playhead still has to be brought in */
  const waiting = () => { const i = st.chapter; if (ready(i) || broken(i) || poster) return false; score.stop(); base.buffering(true); reside(); return true; };
  const touchInput = () => { lastInput = clock(); };

  function flip() { const v = st.view; v.yaw = look.app.y; v.pitch = look.app.p; v.dolly = Math.exp(look.app.l); if (look.active !== v.active) { v.active = look.active; base.emit('view', { active: v.active }); } }
  function moveTo(t) { T = st.time = clamp(t, 0, DURATION); const i = at(T); if (i === st.chapter) return; const prev = st.chapter; st.chapter = i; look.reset(); gov.apply(); stale.add(prev); base.emit('chapter', { index: i, prev }); flip(); if (!st.scrubbing) reside(); }
  const rest = (t, moving) => { glide = settle(t, nextEvent(t) - t, moving); glideAt = last; };
  const shine = (to, ms, from = free) => { freeRamp = ms ? { from, to, t0: last, ms } : null; if (!ms) free = to; };
  /** veil down, do something in the dark, veil up */
  const dipTo = (down, up, fn, dark = 0) => { dip = { step: 0, from: veil, t0: clock(), down, dark, up, fn }; };
  function tickDip(now) {
    if (!dip) return; const d = dip; if (d.step === 0) { const u = d.down ? (now - d.t0) / d.down : 1; veil = lerp(d.from, 1, clamp(u)); if (u < 1) return; d.step = 1; d.t0 = now; if (d.dark) return; }
    if (d.step === 1) { if (now - d.t0 < d.dark) return; d.step = 2; d.t0 = now; d.fn(); if (dip !== d) return; }
    if (st.buffering) { d.t0 = now; return; } const u = d.up ? (now - d.t0) / d.up : 1; veil = 1 - clamp(u); if (u >= 1) dip = null;
  }

  // ---- API
  function begin() { if (st.mode !== 'ready') return; score.unlock(); touchInput(); run = false; base.mode('playing'); dipTo(220, 0, () => { poster = false; moveTo(base.startT); run = true; sing(); }); }
  function hold(by = 'tap') {
    if (st.mode !== 'playing' || st.scrubbing || outro) return; touchInput(); if (poster) { poster = false; dip = null; veil = 0; moveTo(base.startT); }
    rest(T, run && !st.buffering); shine(1, 700); gov.apply(); by === 'system' ? score.stop() : score.hang(); look.kv = { x: 0, y: 0 }; if (look.home) look.grab(L());
    if ((by === 'tap' || by === 'key') && !reduced && arcs < 3 && !look.active) { arcs++; look.invite(def()); }
    base.mode('held', s => { s.heldBy = by; }); flip();
  }
  function play() {
    if (st.mode !== 'held' || st.scrubbing) return; if (st.ended) return goTo(0); score.unlock(); touchInput(); const jumping = dip && dip.step < 2; run = !jumping; shine(0, 650);
    if (jumping) { /* the jump resets the view itself */ } else if (reduced && look.active) dipTo(150, 200, () => { look.reset(); flip(); }); else look.goHome(); base.mode('playing', s => { s.heldBy = null; }); sing();
  }
  function toggle(by = 'tap') { if (st.mode === 'playing') hold(by); else if (st.mode === 'held' && !(st.ended && by === 'tap')) play(); }
  function place(t) { st.ended = false; outro = false; moveTo(clamp(t, 0, LAST)); if (st.mode === 'held') rest(T, false); }
  function seek(t) { if (!['playing', 'held'].includes(st.mode) || !Number.isFinite(t)) return; touchInput(); if (poster) poster = false; if (dip) { dip = null; veil = 0; run = true; } if (st.mode === 'playing') run = true; place(t); sing(); }
  function scrubStart() { if (st.scrubbing || !['playing', 'held'].includes(st.mode)) return; touchInput(); poster = false; if (dip) { dip = null; veil = 0; } if (outro) outro = false; run = true; scrubWas = st.mode; st.scrubbing = true; score.stop(); }
  function scrubTo(t) { if (st.scrubbing && Number.isFinite(t)) { touchInput(); place(t); } }
  function scrubEnd() { if (!st.scrubbing) return; st.scrubbing = false; touchInput(); if (st.mode === 'held') rest(T, false); reside(); sing(); }
  function goTo(i) {
    if (!FILM[i] || st.scrubbing || !['playing', 'held'].includes(st.mode)) return; score.unlock(); score.stop(); touchInput(); run = false; outro = false;
    dipTo(140, 240, () => { poster = false; st.ended = false; free = 0; freeRamp = null; look.reset(); moveTo(FILM[i].start); flip(); run = true; if (st.mode === 'held') { free = 1; rest(T, false); } sing(); }); base.mode('playing', s => { s.heldBy = null; s.ended = false; });
  }
  function step(n) { if (st.mode !== 'held' || st.scrubbing || !Number.isFinite(n)) return; touchInput(); const d = def(); T = st.time = clamp(T + n / FPS, d.start, d.start + d.dur - .5 / FPS); glide = () => T; }
  const steering = () => st.mode === 'held' && !st.buffering;
  function lookBy(dx, dy) { if (!steering() || !Number.isFinite(dx + dy)) return; touchInput(); look.drag(dx, dy, def(), L(), clock()); }
  function filmAngle() { if (st.mode !== 'held' || !look.active || (dip && dip.step < 2)) return; touchInput(); if (reduced) dipTo(150, 200, () => { look.reset(); flip(); }); else look.goHome(); }

  // ---- captions
  let capMode = 'overlay', capLift = 0, capLiftNow = 0, capAt = 0, capShown = -1, capText = '', capDrawn = false, capW = 0, capH = 0; const live$ = i => R[i]?.captions || capLists[i] || [], capLists = [];
  function drawCaps(dt) {
    const i = st.chapter, t = T - def().start, on = poster || st.mode === 'loading' || st.mode === 'ready' ? [] : activeCaptions(live$(i), t), text = captionText(on); if (text !== capText) { capText = text; base.emit('caption', { text }); }
    const want = st.mode === 'playing' && !st.scrubbing && !broken(i) && !st.buffering ? 1 : 0; capAt = want > capAt ? Math.min(1, capAt + dt / .2) : Math.max(want, capAt - dt / .25); const op = +(capAt * (1 - veil)).toFixed(3); if (op !== capShown) { capShown = op; capCanvas.style.opacity = op; }
    capLiftNow += (capLift - capLiftNow) * (1 - Math.exp(-dt / .06)); if (Math.abs(capLift - capLiftNow) < .3) capLiftNow = capLift;
    const show = on.length && op > 0; if (!show && !capDrawn) return; const dpr = Math.min(3, devicePixelRatio || 1), W = Math.max(1, Math.round(capW * dpr)), H = Math.max(1, Math.round(capH * dpr)); if (capCanvas.width !== W || capCanvas.height !== H) { capCanvas.width = W; capCanvas.height = H; }
    live.drawCaptions(capCanvas, !show ? [] : capMode === 'band' ? band(on, W, H, dpr) : overlay(on, W, H, capLiftNow * dpr), t); capDrawn = !!show;
  }

  // ---- picture size and quality
  const pxCap = l => LEVELS[l][0] * LEVELS[l][1], devPx = (w = pw, h = ph) => w * h * Math.min(2, devicePixelRatio || 1) ** 2, pred = (c, l) => c.a + c.b * Math.min(pxCap(l), devPx()), budget = touch ? 22 : 20; let level = 5, atChapter = -1, sizeKey = '';
  function bestLevel(S) { if (qLock != null) return qLock; const best = touch ? 3 : 1; let l = best; if (S?.cost) { while (l < 5 && pred(S.cost, l) > budget) l++; if (l === best && pred(S.cost, best - 1) < 9) l = best - 1; } else if (software) l = 5; return clamp(l + gov.on, 0, 5); }
  /** size the canvas for this shot and return the lens correction */
  function layout(S, i) {
    const d = S.def, a = pw / ph, crop = d.frame === 'crop', contain = d.frame === 'contain'; let w = pw, h = ph; if (crop) { h = Math.max(ph, pw * 9 / 16); w = h * 16 / 9; } if (contain) { h = Math.min(ph, pw * 9 / 16); w = h * 16 / 9; }
    const key = `${i}|${pw}|${ph}|${devicePixelRatio}|${gov.on}`; if (key !== sizeKey) { sizeKey = key; const l = bestLevel(R[i]), Q = LEVELS[l]; if (l !== level || atChapter < 0) { level = l; st.quality = l; base.emit('quality', { level: l }); } atChapter = i;
      const dpr = Math.min(2, devicePixelRatio || 1), k = Math.min(1, Math.sqrt(pxCap(l) / (w * h * dpr * dpr))) * dpr, W = Math.max(64, Math.round(w * k / 8) * 8), H = Math.max(36, Math.round(h * k / 2) * 2); if (E.setSize(W, H, Q[2])) gov.rest(); E.mDof = Q[3] === 'full' ? E.dofFull : E.dofLite; }
    const css = `display:block;width:${w}px;height:${h}px;margin:${(ph - h) / 2}px 0 0 ${(pw - w) / 2}px`; if (css !== cssKey) canvas.style.cssText = cssKey = css;
    if (crop || contain) return 1; const need = a >= 1.6 ? 1 : lerp(d.keep, 1, clamp((a - .8) / .8)); return Math.max(1, (16 / 9) * need / a);
  }

  // ---- one frame of grading
  function grade(p) {
    const Q = LEVELS[level], f = free, s = wall * Math.PI * 2 / 5.2; p.fade = 1 - (1 - clamp((p.fade || 0) * (1 - f))) * (1 - veil) * (poster ? .45 * outCubic((wall - posterAt) / .9) : 1); p.flash = (p.flash || 0) * (1 - f) * (reduced ? .4 : 1); p.vignette *= lerp(1, 2 / 3, f);
    if (f && !reduced) { p.exposure *= 1 + .03 * f * Math.sin(s); p.bloom *= 1 + .06 * f * Math.sin(s); } if (!Q[3]) p.dof = null; if (!Q[4]) p.rays = null;
  }
  const stale = new Set();                         // shots that left the screen and still hold per-frame memory
  function draw(dt) {
    const i = poster ? 0 : st.chapter; if (!pw || !ph) return; if (!ready(i) && !broken(i) && !st.scrubbing) { if (!st.buffering) waiting(); return; }
    const S = ready(i) ? R[i] : slate, d = S.def, still = st.mode === 'held' && free > 0; let lt = poster ? (reduced ? 1 : 1 + .3 * Math.sin(wall * .7)) : clamp(T - FILM[i].start, 0, FILM[i].dur - 1e-4); const fit = layout(S, i);
    let v; if (poster) { const e = 1 - Math.exp(-dt * 3); mouse.ax += (mouse.x - mouse.ax) * e; mouse.ay += (mouse.y - mouse.ay) * e; v = { yaw: mouse.ax * 3 * DEG, pitch: -mouse.ay * 1.5 * DEG, k: 1, fit }; } else if (S === slate) v = { yaw: 0, pitch: 0, k: 1, fit }; else v = { yaw: look.app.y * DEG, pitch: look.app.p * DEG, k: look.k(FILM[i], limits(FILM[i], lt)), fit };
    slate.tick(wall); E.grainT = still || poster || S === slate ? wall % 97 : null; if (motes) { const on = still && !reduced && d.motes && S !== slate; if (on) { motes.place(S); motes.set(free * smooth((wall - heldWall) / 1.2), wall); } else motes.remove(); }
    try { live.renderShot(E, S, lt, v, grade); } catch (e) { if (S === slate || E.gl.isContextLost()) { if (S === slate && !E.gl.isContextLost()) throw e; return; } lose(i, 'failed', e); motes?.remove(); sizeKey = ''; layout(slate, i); live.renderShot(E, slate, lt, { yaw: 0, pitch: 0, k: 1, fit: 1 }, grade); }
    base.emit('frame', { time: T }); if (stale.size && !st.scrubbing) { for (const j of stale) if (j !== i && R[j]) live.park(E, R[j]); stale.clear(); }
  }
  let heldWall = 0; base.on('mode', e => { if (e.mode === 'held') heldWall = wall; });
  function lose(i, status, e) { console.warn(`KINGDOM: ${FILM[i].id} is a slate (${status})`, e?.message || e || ''); chapters[i].status = status; const S = R[i]; R[i] = undefined; if (S && E) try { live.evict(E, S); } catch { /* it was broken anyway */ } }

  // ---- the frame
  function tick(now) {
    const dt = clamp((now - last) / 1000, 0, 1), gap = now - last; last = now; wall += dt; if (!E || dead) return;
    if (freeRamp) { const u = (now - freeRamp.t0) / freeRamp.ms; free = lerp(freeRamp.from, freeRamp.to, freeRamp.to ? outCubic(u) : smooth(u)); if (u >= 1) { free = freeRamp.to; freeRamp = null; } }
    tickDip(now); if (st.mode === 'loading' || st.mode === 'failed') return;
    if (st.mode === 'ready' && !idleDone(gap)) return;
    if (st.mode === 'playing' && run && !st.scrubbing && !st.buffering) {
      const h = score.heard(); let t = T + dt; if (h != null) t = Math.abs(h - t) > .08 ? h : t + (h - t) * .1; t = Math.max(T, t);
      if (t >= DURATION) { moveTo(DURATION); run = false; outro = true; score.stop(); veil = 1; dipTo(0, 900, finale, 600); } else moveTo(t);
    } else if (st.mode === 'held' && !st.scrubbing && glide) { T = st.time = glide((now - glideAt) / 1000); }
    if (!poster) { look.tick(dt, def(), L(), steering()); flip(); }
    const idle = now - lastInput, every = st.mode === 'playing' ? 1 : idle > 180000 ? 6 : idle > 45000 ? 2 : 1; if (frames++ % every && !dip) return;
    draw(dt); drawCaps(dt); if (st.mode === 'playing' && !st.buffering && !st.scrubbing && !dip) gov.watch(gap, level, l => { const c = R[st.chapter]?.cost; return c ? pred(c, l) : 0; });
  }
  function finale() { outro = false; touchInput(); look.reset(); free = 1; freeRamp = null; T = st.time = END_HOLD; rest(T, false); if (st.chapter !== 11) moveTo(END_HOLD); base.mode('held', s => { s.heldBy = 'end'; s.ended = true; }); flip(); base.emit('ended'); }
  function loop(now) { raf = requestAnimationFrame(loop); try { tick(now); } catch (e) { console.error('KINGDOM', e); cancelAnimationFrame(raf); raf = 0; score.stop(); base.fail('nothing'); } }

  /** on the poster, before anything is drawn: how often does this page get a frame at all? (30 a second on an iPhone in Low Power Mode) */
  function idleDone(gap) { if (gov.idle || test) return true; if (gap < 250) idles.push(gap); if (idles.length < 24) return false; gov.idle = median(idles.slice(4)); posterAt = wall; return true; }

  // ---- residency: shots are created only when wanted, the next one first, and old ones are destroyed when they fall out of the window
  const wanted = i => (reel === 'all' ? FILM.map((_, j) => j) : reel === 'half' ? FILM.map((_, j) => j).filter(j => (j < 6) === (i < 6)) : [i, i + 1]).filter(j => FILM[j]);
  const buildSize = d => { const a = d.frame === 'crop' || !pw || !ph ? 16 / 9 : pw / ph, px = Math.min(lean || software ? .52e6 : touch ? .92e6 : 2.07e6, Math.max(devPx(), .52e6)) * (d.shrink || 1) ** 2, H = Math.sqrt(px / a); return [Math.round(H * a / 8) * 8, Math.round(H / 2) * 2]; };
  const fresh = g => { if (g !== gen || dead) throw STALE; }, STALE = new Error('stale'); let queue = Promise.resolve();
  async function build(i, g) {
    const d = FILM[i], t0 = performance.now(), eng = E; try { const S = await live.buildShot(eng, { ...d }, ...buildSize({ ...d, shrink: shrink[i] }), { shadowCap: touch || lean ? 1024 : 1e9 }); if (g !== gen || dead) { try { live.evict(eng, S); } catch { /* its renderer is gone */ } throw STALE; } S.buildMs = performance.now() - t0; R[i] = S; capLists[i] = S.captions; }
    catch (e) { fresh(g); lose(i, 'failed', e); }
  }
  const shrink = [];
  /** draw every moment that could hide a late shader variant, take the still, measure the cost. Nothing here touches the visible canvas */
  async function warm(i, g, step = () => {}) {
    const S = R[i], d = FILM[i]; if (!S) return; const busy = () => st.mode !== 'loading' && !st.buffering, V = { yaw: 0, pitch: 0, k: 1, fit: 1 };
    const shoot = t => { E.toSink = true; const gt = E.grainT; E.grainT = null; try { live.renderShot(E, S, t, V); } finally { E.toSink = false; E.grainT = gt; } };
    try {
      await S.compiled; fresh(g); if (!busy()) { E.setSize(live.STILL_W, live.STILL_H, 2); sizeKey = ''; }
      const times = [0, ...d.hits.filter(h => h > 0).map(h => h + .08), d.dur - .1]; let first = null; for (const t of times) { shoot(t); first ??= S.lastFrame; step(1 / (times.length + 1)); await breath(); fresh(g); }
      live.learnTargets(S, first, S.lastFrame); shoot(d.still); const c = E.copySink(document.createElement('canvas')); chapters[i].still = c;
      if (!software && !test && !busy()) { const time = () => { const t = performance.now(); shoot(d.still); E.finish(); return performance.now() - t; }, px0 = live.STILL_W * live.STILL_H; E.finish(); time(); const m0 = time(); await breath(); fresh(g);
        const l0 = touch ? 3 : 1, px1 = Math.min(pxCap(l0), devPx()), H = Math.sqrt(px1 / (16 / 9)); if (px1 > px0 * 1.5) { E.setSize(Math.round(H * 16 / 9 / 8) * 8, Math.round(H / 2) * 2, LEVELS[l0][2]); time(); const m1 = time(), b = Math.max(0, (m1 - m0) / (px1 - px0)); S.cost = { a: Math.max(0, m0 - b * px0), b }; } else S.cost = { a: m0, b: 0 }; }
      if (S.cost && pred(S.cost, 5) > budget && !shrink[i]) { shrink[i] = .6; live.evict(E, S); R[i] = undefined; await build(i, g); return warm(i, g, step); }       // the cost is not per pixel: its own pipeline is too big for this device
      if (i !== (poster ? 0 : st.chapter)) live.park(E, S); chapters[i].status = 'ready'; step(1 / (times.length + 1)); base.emit('still', { index: i });
    } catch (e) { if (e === STALE || g !== gen) throw STALE; if (E.gl.isContextLost()) throw STALE; lose(i, 'failed', e); }
  }
  /** bring the wanted shots in and send the others away. Runs one at a time; the shot on screen goes first */
  function reside() {
    if (st.mode === 'loading' || st.mode === 'failed') return; const g = gen, missing = () => { const c = st.chapter, w = wanted(c); return w.filter(j => !R[j] && !broken(j)).sort((a, b) => (a !== c) - (b !== c) || (a !== c + 1) - (b !== c + 1) || a - b); };
    if (reel === 'all' && !missing().length) return;
    queue = queue.then(async () => {
      fresh(g); const total = missing().length || 1; let done = 0;
      for (;;) { for (let j = 0; j < 12; j++) if (R[j] && j !== st.chapter && !wanted(st.chapter).includes(j)) { live.evict(E, R[j]); R[j] = undefined; stale.delete(j); if (chapters[j].status === 'ready') chapters[j].status = 'pending'; }
        const j = missing()[0]; if (j == null) break; const s = k => base.progress((done + k) / total); await build(j, g); s(.5); await breath(); fresh(g); await warm(j, g, () => s(.75)); done++; s(0); fresh(g);
        if (st.buffering && (ready(st.chapter) || broken(st.chapter)) && (reel === 'next' || !missing().length)) settleIn(); }
      if (st.buffering) settleIn();
    }).catch(e => { if (e !== STALE) { console.warn('KINGDOM', e); if (st.buffering) settleIn(); } });
  }
  function settleIn() { base.progress(1); base.buffering(false); sizeKey = ''; last = clock(); gov.rest(); if (st.mode === 'held' && glide) rest(T, false); sing(); }

  // ---- loading
  async function engine() { canvas = document.createElement('canvas'); canvas.style.cssText = 'display:block;width:100%;height:100%;visibility:hidden'; cssKey = ''; sizeKey = ''; const c = canvas; c.addEventListener('webglcontextlost', e => { e.preventDefault(); if (c === canvas && !dead) recover(); }); E = new live.LiveEngine(c, live.STILL_W, live.STILL_H, 2); box.replaceChildren(c); slate = live.makeSlate(); }
  const film$ = () => FILM.map((_, i) => i).filter(i => !broken(i));
  async function load() {
    if (started) return; started = true; const g = gen; last = clock(); if (!raf && !test) raf = requestAnimationFrame(loop);
    try {
      live = await import('./live.js'); const man = await fetch('manifest.json').then(r => r.ok ? r.json() : null).catch(() => null), gone = new Set(man?.missing || []);
      for (const [i, d] of FILM.entries()) if (only && !only.includes(d.id) || gone.has(d.id)) { chapters[i].status = 'missing'; if (!only) console.warn(`KINGDOM: ${d.id} is missing: a slate takes its place`); }
      let n = 0; const jobs = [live.boot(), test ? null : score.load().catch(e => { console.warn('KINGDOM: no sound', e.message); base.caps.sound = false; }), ...film$().map(i => import(`./shots/${FILM[i].id}.js`).then(m => { capLists[i] = m.captions || []; }, e => { if (chapters[i].status === 'pending') { chapters[i].status = 'missing'; console.warn(`KINGDOM: ${FILM[i].id} is missing: a slate takes its place`, e.message); } })), ...(man?.files || []).filter(f => /^assets\/.*\.(glb|bin)$/.test(f.path)).map(f => fetch(f.path).then(r => r.arrayBuffer()).catch(() => {}))];
      await Promise.all(jobs.map(p => Promise.resolve(p).then(() => base.progress(.1 * ++n / jobs.length)))); fresh(g); await engine(); software = /swiftshader|llvmpipe|basic render|softpipe/i.test(E.gl.getParameter(E.gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || E.gl.RENDERER));
      for (const k of ['studio', 'forge', 'night', 'dawn', 'red']) { E.env(k); await breath(); fresh(g); }
      await stock(g, .1); if (dead) return;
      if (!only && !film$().length) { if (await toVideo()) return; return base.fail('nothing'); }
      const costs = R.filter(S => S?.cost).map(S => pred(S.cost, 5)); if (costs.length > 5 && median(costs) > 45 && await toVideo()) return;
      open();
    } catch (e) { if (e === STALE || dead) return; console.warn('KINGDOM', e); if (!(await toVideo())) base.fail('nothing'); }
  }
  /** build and warm everything the first reel needs. s01 is finished first: it is the poster */
  async function stock(g, from) {
    const list = wanted(st.chapter).filter(i => !broken(i)); if (reel !== 'all' && !broken(0) && !list.includes(0) && !base.params.has('hold')) list.unshift(0); const n = list.length || 1, tell = (k) => { got += k; base.progress(from + (1 - from) * got / (2 * n) * .999); }; let got = 0; list.sort((a, b) => (a !== 0) - (b !== 0) || a - b);
    const [head, ...tail] = list; if (head != null) { if (!R[head]) await build(head, g); tell(1); await breath(); fresh(g); await warm(head, g, tell); }
    for (const i of tail) { if (!R[i]) await build(i, g); tell(1); await breath(); fresh(g); } for (const i of tail) { await warm(i, g, tell); await breath(); fresh(g); }
    const S = R.find(Boolean); if (S) { const p = p => { p.dof ??= { focus: 5, range: 4, max: 8 }; p.rays ??= { pos: [0, 0, -5], strength: .1 }; }, V = { yaw: 0, pitch: 0, k: 1, fit: 1 }; motes = live.makeMotes(); if (!S.def.motes || reduced) { /* nothing to compile */ } else motes.place(S); motes.set(.01, 0); E.setSize(live.STILL_W, live.STILL_H, 2); for (const m of [E.dofFull, E.dofLite]) { E.mDof = m; live.renderShot(E, S, S.def.still, V, p); await breath(); fresh(g); } motes.remove(); sizeKey = ''; }   // every pass once, including the last one to the real canvas
    live.renderShot(E, slate, 0, { yaw: 0, pitch: 0, k: 1, fit: 1 });
  }
  function open() {                                // everything is warm: show the poster, or open held for ?hold=1
    canvas.style.visibility = ''; cssKey = ''; last = clock(); lastInput = last; base.progress(1);
    if (params.get('hold') === '1') { free = 1; moveTo(base.startT); rest(T, false); base.mode('held', s => { s.heldBy = 'system'; }); } else { poster = true; posterAt = wall; base.mode('ready'); }
  }

  // ---- context loss: hold where we are, throw the dead renderer away, start a smaller one on a fresh canvas
  const losses = [];
  async function recover() {
    const g = ++gen, t = performance.now(), was = st.mode; if (was === 'failed') return; losses.push(t); console.warn('KINGDOM: the graphics context was lost, rebuilding'); if (was === 'playing') hold('system'); if (glide) { const at = T; glide = () => at; }          // no settling while there is no picture: come back at the last moment seen
    score.stop(); dip = null; veil = 0; if (was !== 'loading') base.buffering(true);
    const oldE = E, oldR = R; E = null; R = []; motes = slate = null; stale.clear(); for (const c of chapters) if (c.status === 'ready') c.status = 'pending'; for (const S of oldR) if (S) try { live.evict(oldE, S); } catch { /* the context is gone, this only drops listeners */ } try { oldE?.destroy(); } catch { /* same */ }
    if (losses.filter(x => t - x < 60000).length > 2) return base.fail('context'); lean = true; if (reel === 'all') reel = 'half'; if (qLock == null) { gov.sag = Math.min(3, gov.sag + 1); gov.apply(); }
    await queue.catch(() => {}); queue = Promise.resolve();
    for (let n = 0; ; n++) { await pause(600 + 1200 * n); if (dead || g !== gen) return; try { await engine(); break; } catch (e) { E = null; if (n >= 3) { console.warn('KINGDOM', e); return base.fail('context'); } } }
    try { for (const k of ['studio', 'forge', 'night', 'dawn', 'red']) { E.env(k); await breath(); fresh(g); } await stock(g, 0); } catch (e) { if (e !== STALE) { console.warn('KINGDOM', e); base.fail('context'); } return; }
    if (was === 'loading') return open(); canvas.style.visibility = ''; cssKey = ''; settleIn();
  }

  // ---- the page around us
  const seen = new ResizeObserver(es => { for (const e of es) { const { width: w, height: h } = e.contentRect; if (e.target === picture) { pw = w; ph = h; gov.rest(); } else { capW = w; capH = h; capDrawn = true; } } }); seen.observe(picture); seen.observe(capCanvas); { const r = picture.getBoundingClientRect(), c = capCanvas.getBoundingClientRect(); pw = r.width; ph = r.height; capW = c.width; capH = c.height; }
  const onHide = () => { if (document.hidden) { if (st.mode === 'playing') hold('system'); score.stop(0); } else { last = clock(); gov.rest(); } }; document.addEventListener('visibilitychange', onHide);

  return {
    load, begin, play, hold, toggle, seek, scrubStart, scrubTo, scrubEnd, goTo, step, look: lookBy, lookEnd() { if (steering()) look.release(clock()); },
    steer(x, y) { x = Math.sign(x) || 0; y = Math.sign(y) || 0; if (!steering()) { look.keys = { x: 0, y: 0 }; return; } touchInput(); look.steer(x, y, L()); }, dolly(k) { if (!steering() || !(k > 0)) return; touchInput(); look.zoom(k, L()); }, filmAngle,
    pointer(x, y) { if (!reduced) { mouse.x = clamp(x, -1, 1) || 0; mouse.y = clamp(y, -1, 1) || 0; } }, setMuted(m) { st.muted = !!m; score.mute(st.muted); }, setCaptions(o = {}) { if (o.mode) capMode = o.mode; if (o.lift != null) capLift = +o.lift || 0; capDrawn = true; },
    dispose() { dead = true; gen++; cancelAnimationFrame(raf); seen.disconnect(); document.removeEventListener('visibilitychange', onHide); score.dispose(); motes?.dispose(); if (E) { for (const S of R) if (S) try { live.evict(E, S); } catch { /* shutting down */ } const c = canvas; canvas = null; try { E.destroy(); E.r.forceContextLoss(); } catch { /* shutting down */ } c.width = c.height = 1; } E = null; R = []; box.remove(); },
    debug: { frame(ms = 16.67) { virtual += ms; tick(virtual); }, view(y = 0, p = 0, k = 1) { look.set(y, p, k); flip(); }, idle: () => queue, get E() { return E; }, get shots() { return R; }, get live() { return live; }, get score() { return score; }, get info() { return { level, sag: gov.sag, governor: { off: gov.off, idle: gov.idle, on: gov.on }, free, veil, poster, run, outro, reel, lean, software, dip: dip?.step ?? null, ms: Math.round(performance.now() - now0), resident: R.map((S, i) => S && i).filter(i => i != null), memory: E && { ...E.r.info.memory, programs: E.r.info.programs.length }, builds: R.map(S => S && Math.round(S.buildMs)), cost: R.map(S => S?.cost) }; } } };
}
