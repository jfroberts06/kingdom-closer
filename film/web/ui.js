// Everything the viewer touches: poster, gestures, keys, controls, rail, chapters, end card.
// Knows nothing about three, the engine or the shots. Talks only to the Host API (SPEC.md, section 8).
const $ = id => document.getElementById(id), body = document.body, flag = (k, on) => { if (on) body.dataset[k] = ''; else delete body.dataset[k]; };
const params = new URLSearchParams(location.search), reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const tallQ = matchMedia('(max-aspect-ratio: 9999/10000)'), lowQ = matchMedia('(max-height: 480px)'), coarse = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
const stage = $('stage'), picture = $('picture'), hud = $('hud'), rail = $('rail'), head = $('head'), preview = $('preview'), sheet = $('sheet'), end = $('end'), poster = $('poster');
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), icon = (el, name) => el.querySelector('use').setAttribute('href', '#i-' + name);
const proper = s => s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

let host = null, st = { mode: 'loading', time: 0, chapter: 0, ended: false, scrubbing: false, buffering: false, view: {}, muted: false }, chapters = [];
let input = coarse ? 'touch' : 'mouse', lastInput = 0, lastMove = -1e9, begunAt = -1e9, over = false;     // over: the pointer rests on a control
let looked = false, stepped = false, caption = '', tabbing = false;
const active = () => st.mode === 'playing' || st.mode === 'held', held = () => st.mode === 'held', now = () => performance.now();

/* ------------------------------------------------ what shows, and when */
let hudOn = false, wake = 0;
const focusInside = () => { const a = document.activeElement; return !!a && a !== body && (hud.contains(a) || end.contains(a)) && a.matches(':focus-visible'); };
function wantHud(t) {
  if (!active() || sheet.open) return false; if (rx.on || focusInside() || st.ended) return true;
  if (held()) return tallQ.matches || t - lastInput < 6000;
  return input === 'mouse' && chapters[st.chapter]?.id !== 's09' && (over || t - lastMove < 2000);         // the cross stays clear
}
function refresh() {
  const t = now(), on = wantHud(t), idle = t - lastInput >= 6000; if (on !== hudOn) { hudOn = on; body.dataset.hud = on ? 'on' : 'off'; if (on) paint(st.time, true); else over = false; }
  flag('idle', idle); if (on || rx.on || held() && !idle || !active() || t - lastMove < 1800) delete body.dataset.cursor; else body.dataset.cursor = 'off';
  $('hint').classList.toggle('on', held() && !st.ended && !looked && !!host?.caps.look && !rx.on);
  setLift(); clearTimeout(wake); const next = [lastMove + 1800, lastMove + 2000, lastInput + 6000].filter(x => x > t); if (active() && next.length) wake = setTimeout(refresh, Math.min(...next) - t + 20);
}
function poke(kind, move) { lastInput = now(); if (move) lastMove = lastInput; if (kind && kind !== input) { input = kind; body.dataset.input = kind; } refresh(); }

/* Captions stay clear of the controls: lifted just enough that the lowest line of type sits above the rail */
let lift = -1, mode = '';
function setLift() {
  const m = tallQ.matches ? 'band' : 'overlay', railY = lowQ.matches ? 72 : 94, y = m === 'overlay' && hudOn && st.mode === 'playing' ? Math.max(0, Math.ceil(railY + 28 - innerHeight * .052)) : 0;
  if (y === lift && m === mode) return; lift = y; mode = m; body.dataset.layout = m === 'band' ? 'tall' : 'wide'; stage.style.setProperty('--lift', y + 'px'); host?.setCaptions({ mode: m, lift: y });
}

/* ------------------------------------------------ rail */
const segs = [], rx = { on: false, id: null, x0: 0, moved: false, t: 0, raf: 0, last: -1 }; let railW = 0, sec = -1, cur = -1, said = -1;
function buildRail() {
  $('segs').replaceChildren(...chapters.map(c => { const i = document.createElement('i'), b = document.createElement('b'); i.style.flexGrow = c.dur; i.append(b); segs.push({ el: i, b, f: -1, x: 0, w: 0 }); return i; }));
  new ResizeObserver(() => { railW = rail.clientWidth; for (const s of segs) { s.x = s.el.offsetLeft; s.w = s.el.offsetWidth; } paint(st.time, true); }).observe(rail);
}
const xOf = t => { const i = chapterAt(t), c = chapters[i], s = segs[i]; return s.x + clamp((t - c.start) / c.dur, 0, 1) * s.w; };
const chapterAt = t => { let i = chapters.length - 1; while (i > 0 && t < chapters[i].start) i--; return i; };
const chapterOfX = x => { let i = 0; while (i < segs.length - 1 && x >= (segs[i].x + segs[i].w + segs[i + 1].x) / 2) i++; return i; };
const tOf = x => { const i = chapterOfX(x), c = chapters[i], s = segs[i]; return c.start + clamp((x - s.x) / s.w, 0, .999) * c.dur; };
function snap(x) { for (let i = 0; i < segs.length; i++) if (Math.abs(x - segs[i].x) <= 10) return chapters[i].start; return tOf(x); }
function paint(t, all) {                                          // per frame: transforms and, once a second, two digits
  if (!chapters.length || !(hudOn || all)) return; const i = chapterAt(t);
  if (railW) { head.style.transform = `translateX(${xOf(t).toFixed(2)}px)`; for (let k = 0; k < segs.length; k++) { const c = chapters[k], f = k < i ? 1 : k > i ? 0 : clamp((t - c.start) / c.dur, 0, 1); if (f !== segs[k].f) { segs[k].f = f; segs[k].b.style.transform = `scaleX(${f.toFixed(4)})`; } } }
  const s = Math.floor(t + 1e-3); if (s !== sec) { sec = s; const d = $('clock').querySelectorAll('.now b'); d[0].textContent = s / 10 | 0; d[1].textContent = s % 10; }
  if (s !== said || i !== cur) { said = s; rail.setAttribute('aria-valuenow', s); rail.setAttribute('aria-valuetext', `Chapter ${i + 1}, ${proper(chapters[i].name)}, ${s} second${s === 1 ? '' : 's'}`); }
  if (i !== cur) name(i);
}
function name(i) { cur = i; const c = chapters[i]; $('title').querySelector('.num').textContent = c.num; $('title').querySelector('.name').textContent = c.name; const bad = c.status === 'missing' || c.status === 'failed'; $('slate').hidden = !(bad && active()); flag('slate', bad); $('slate').querySelector('.num').textContent = c.num; $('slate').querySelector('.name').textContent = c.name; flag('s09', c.id === 's09'); }

let shown = -1;
function drawStill(cv, c) { const g = cv.getContext('2d'); g.fillStyle = '#131316'; g.fillRect(0, 0, cv.width, cv.height); if (c.still) { g.imageSmoothingQuality = 'high'; g.drawImage(c.still, 0, 0, cv.width, cv.height); } }
function showPreview(x) {
  if (x == null) { flag('preview', false); return; } const i = chapterOfX(x), c = chapters[i];
  if (i !== shown) { shown = i; drawStill(preview.firstElementChild, c); preview.querySelector('.num').textContent = c.num; preview.querySelector('.name').textContent = c.name; }
  preview.style.transform = `translateX(${clamp(x - 100, 0, railW - 200).toFixed(1)}px)`; flag('preview', true);
}
const railX = e => clamp(e.clientX - rail.getBoundingClientRect().left, 0, railW);
rail.addEventListener('pointerdown', e => {
  if (e.button || rx.on || !active()) return; e.preventDefault(); e.stopPropagation(); rail.setPointerCapture(e.pointerId); rx.on = true; rx.id = e.pointerId; rx.moved = false; rx.x0 = railX(e); rx.t = snap(rx.x0); rx.last = rx.t;
  rail.classList.add('drag'); poke(kindOf(e), true); host.scrubStart(); host.scrubTo(rx.t); paint(rx.t, true); showPreview(rx.x0);
});
rail.addEventListener('pointermove', e => {
  const x = railX(e); if (!rx.on) { if (e.pointerType === 'mouse' && hudOn) { over = true; showPreview(x); } return; } if (e.pointerId !== rx.id) return;
  if (!rx.moved && Math.abs(x - rx.x0) < 3) return; rx.moved = true; rx.t = tOf(x); showPreview(x); poke(kindOf(e), true);
  rx.raf ||= requestAnimationFrame(() => { rx.raf = 0; if (rx.on && rx.t !== rx.last) { rx.last = rx.t; host.scrubTo(rx.t); paint(rx.t, true); } });
});
function railEnd(e) {
  if (!rx.on || e.pointerId !== rx.id) return; rx.on = false; if (rx.raf) { cancelAnimationFrame(rx.raf); rx.raf = 0; } if (rx.t !== rx.last) host.scrubTo(rx.t); host.scrubEnd(); rail.classList.remove('drag');
  const r = rail.getBoundingClientRect(); if (e.pointerType !== 'mouse' || e.type === 'pointercancel' || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { over = false; showPreview(null); } poke(null, true); toPicture();
}
for (const k of ['pointerup', 'pointercancel']) rail.addEventListener(k, railEnd);
rail.addEventListener('pointerleave', () => { if (!rx.on) showPreview(null); });

/* ------------------------------------------------ the picture: tap, drag, pinch, wheel */
const kindOf = e => e.pointerType === 'mouse' ? 'mouse' : 'touch', pts = new Map(); let g = null, cancelled = 0;     // g: {x,y last position, tap, drag, on picture}
const ours = e => active() && !e.target.closest('button, a, #rail, #poster, #sheet');
function dragOver(inertia) { flag('drag', false); if (!g?.drag) return; clearTimeout(cancelled); if (inertia) host.lookEnd(); else cancelled = setTimeout(() => host.lookEnd(), 120); }   // after 120 ms the host sees no speed, so nothing coasts
stage.addEventListener('pointerdown', e => {
  if (!ours(e) || e.pointerType === 'mouse' && e.button) return; poke(kindOf(e), true); try { stage.setPointerCapture(e.pointerId); } catch {} pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (e.target !== picture) e.preventDefault(); toPicture();
  if (pts.size === 1) g = { x: e.clientX, y: e.clientY, tap: true, drag: false, inside: hit(e), slop: e.pointerType === 'mouse' ? 6 : 10 };
  else { dragOver(false); g = { pinch: spread(), tap: false, drag: false }; if (st.mode === 'playing' && host.caps.look) host.hold('drag'); }
});
const hit = e => { const r = picture.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
const spread = () => { const [a, b] = [...pts.values()]; return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)); };
stage.addEventListener('pointermove', e => {
  if (st.mode === 'ready' && e.pointerType === 'mouse') { if (!reduced) host.pointer(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); return; }
  if (!active()) return; const p = pts.get(e.pointerId);
  if (!p) { if (e.pointerType === 'mouse' && now() - begunAt > 1000 && (e.movementX || e.movementY)) { over = !!e.target.closest?.('#rail, #hud button, #end a, #end button') && hudOn; poke('mouse', true); } return; }
  p.x = e.clientX; p.y = e.clientY; if (!g) return;
  if (g.pinch) { if (pts.size < 2) return; const d = spread(); if (held()) { look1(); host.dolly(g.pinch / d); } g.pinch = d; poke(null, true); return; }
  const dx = p.x - g.x, dy = p.y - g.y;
  if (!g.drag) {                                                   // the picture starts to follow from where the threshold was crossed, so it never jumps
    if (Math.hypot(dx, dy) < g.slop) return; g.tap = false; if (!host.caps.look) return; g.drag = true; clearTimeout(cancelled); g.x = p.x; g.y = p.y; if (st.mode === 'playing') host.hold('drag'); flag('drag', held()); return;
  }
  g.x = p.x; g.y = p.y; if (!held()) return; const r = picture.getBoundingClientRect(); look1(); host.look(dx / r.width, dy / r.height); poke(null, true);
});
function up(e) {
  if (!pts.delete(e.pointerId) || !g) return; const lost = e.type !== 'pointerup';
  if (g.pinch) { if (pts.size === 1) { const p = [...pts.values()][0]; g = { x: p.x, y: p.y, tap: false, drag: false, slop: 0 }; } else if (!pts.size) g = null; return; }
  if (g.drag) dragOver(!lost); else if (g.tap && !lost && (g.inside || st.mode === 'playing')) { stepped = true; host.toggle('tap'); } g = null; poke(null, true);
}
for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(k, up);
const look1 = () => { if (!looked) { looked = true; $('hint').classList.remove('on'); } };
stage.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); if (!held() || !ours(e)) return; e.preventDefault(); const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1); poke('mouse', true); host.dolly(Math.exp(d * (e.ctrlKey ? .008 : .0012))); }, { passive: false });
let pinch0 = 1;                                                    // Safari on a Mac reports trackpad pinches this way
stage.addEventListener('gesturestart', e => { e.preventDefault(); pinch0 = e.scale || 1; }); stage.addEventListener('gesturechange', e => { e.preventDefault(); if (held() && !pts.size && e.scale) { host.dolly(pinch0 / e.scale); pinch0 = e.scale; poke('mouse', true); } });
stage.addEventListener('contextmenu', e => { if (!e.target.closest('a')) e.preventDefault(); });
picture.addEventListener('click', e => { if (e.detail === 0 && active()) host.toggle('key'); });      // a screen reader's "activate" arrives as a bare click
document.addEventListener('mouseleave', () => { over = false; lastMove = -1e9; showPreview(null); refresh(); });
function toPicture() { picture.classList.add('quiet'); picture.focus({ preventScroll: true }); }      // keys go to the film; the ring waits for Tab

/* ------------------------------------------------ keys */
const down = new Set(), arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
function steer() { let x = 0, y = 0; if (held()) for (const k of down) { x += arrows[k][0]; y += arrows[k][1]; } if (x || y) look1(); host?.steer(x, y); }
const release = () => { if (down.size) { down.clear(); steer(); } };
const prev = () => { const c = chapters[st.chapter]; host.goTo(st.time - c.start > 1 ? st.chapter : Math.max(0, st.chapter - 1)); }, step = d => { const i = st.chapter + d; if (i >= 0 && i < chapters.length) host.goTo(i); };
addEventListener('keydown', e => {
  if (e.key === 'Tab') { tabbing = true; picture.classList.remove('quiet'); poke('key'); return; } if (!host || e.ctrlKey || e.altKey || e.metaKey) return;
  const el = document.activeElement, k = e.key.length === 1 ? e.key.toLowerCase() : e.key, onButton = !!el?.closest?.('button, a');
  if (st.mode === 'ready') { if ((k === ' ' || k === 'Enter') && !onButton && !e.repeat) { e.preventDefault(); begin(); } return; }
  if (!active()) return; if (sheet.open) return sheetKey(e, k); if ((k === ' ' || k === 'Enter') && onButton) return;
  const used = () => { e.preventDefault(); poke('key'); };
  if (el === rail) {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, ArrowDown: -1 }[k]; if (d) { used(); host.seek(clamp(st.time + d * (e.shiftKey ? 5 : 1), 0, host.duration)); return paint(st.time, true); }
    if (k === 'Home' || k === 'End') { used(); host.seek(k === 'Home' ? 0 : host.duration); return paint(st.time, true); }
  }
  if (arrows[k] && held()) { used(); down.add(k); return steer(); }
  if ((k === ',' || k === '.') && held() && !st.ended) { used(); return host.step(k === ',' ? -1 : 1); } if (e.repeat) { if (k === ' ' || arrows[k]) e.preventDefault(); return; }
  switch (k) {
    case ' ': case 'k': used(); stepped = true; return host.toggle('key');
    case 'Enter': if (el === picture) { used(); stepped = true; host.toggle('key'); } return;
    case 'ArrowLeft': used(); return prev(); case 'ArrowRight': used(); return step(1);
    case 'n': case 'PageDown': used(); return step(1); case 'p': case 'PageUp': used(); return step(-1);
    case 'Home': used(); return host.goTo(0); case 'End': used(); return host.goTo(chapters.length - 1);
    case 'c': used(); return openSheet('key'); case 'm': used(); return sound(); case 'f': used(); return full();
    case '+': case '=': if (held()) { used(); host.dolly(1 / 1.12); } return; case '-': case '_': if (held()) { used(); host.dolly(1.12); } return;
    case 'r': case 'Escape': if (held()) { used(); host.filmAngle(); } return;
  }
  if (k >= '1' && k <= '9' && k.length === 1) { used(); host.goTo(+k - 1); }
});
addEventListener('keyup', e => { if (down.delete(e.key)) steer(); }); addEventListener('blur', release);
document.addEventListener('focusin', () => { if (tabbing) lastInput = now(); refresh(); }); document.addEventListener('focusout', () => setTimeout(refresh)); addEventListener('pointerdown', () => { tabbing = false; }, true);

/* ------------------------------------------------ buttons */
const press = (id, fn) => $(id).addEventListener('click', e => { if (!host) return; const byKey = e.detail === 0; poke(byKey ? 'key' : null, !byKey); if (!byKey) toPicture(); fn(byKey ? 'key' : 'tap'); });
function begin() { if (st.mode !== 'ready') return; begunAt = now(); lastMove = -1e9; host.begin(); }
function sound() { if (!host.caps.sound) return; host.setMuted(!st.muted); soundIcon(); }
function soundIcon() { const b = $('sound'); b.hidden = !host.caps.sound; b.setAttribute('aria-pressed', String(!st.muted)); icon(b, st.muted ? 'mute' : 'sound'); }
function full() { if (!document.fullscreenEnabled) return; (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' })).catch(() => {}); }
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; icon($('full'), on ? 'unfull' : 'full'); $('full').setAttribute('aria-label', on ? 'Leave fullscreen' : 'Fullscreen'); });
$('full').hidden = !document.fullscreenEnabled; $('begin').addEventListener('click', begin);
press('toggle', by => host.toggle(st.ended ? 'key' : by)); press('film-angle', () => host.filmAngle()); press('chapters', by => openSheet(by)); press('sound', sound); press('full', full); press('again', () => { toPicture(); host.goTo(0); }); press('end-chapters', by => openSheet(by));
$('reload').addEventListener('click', () => { const q = new URLSearchParams(location.search); if (st.reason === 'context') { q.set('lean', '1'); if (st.time > 0) q.set('t', st.time.toFixed(2)); } location.search = q; });
const next = document.querySelector('meta[name="kc:next"]')?.content.trim(); if (next && /^(https?:|mailto:|tel:|[./#?]|[\w-]+[./])/i.test(next) && !/^\s*javascript:/i.test(next)) { $('next').href = next; $('next').hidden = false; }

/* ------------------------------------------------ chapters */
const cells = [];
function buildSheet() {
  sheet.querySelector('ol').replaceChildren(...chapters.map((c, i) => { const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.dataset.i = i; b.setAttribute('aria-label', `Chapter ${i + 1}, ${proper(c.name)}`);
    b.innerHTML = '<span class="still"><canvas width="480" height="270"></canvas></span><span class="cap"><span class="num"></span><span class="name"></span></span>'; b.querySelector('.num').textContent = c.num; b.querySelector('.name').textContent = c.name; drawStill(b.querySelector('canvas'), c); li.append(b); cells.push(b); return li; }));
}
function openSheet(by) {
  if (!active() || sheet.open) return; if (st.mode === 'playing') host.hold(by === 'key' ? 'key' : 'tap'); release(); cells.forEach((b, i) => i === st.chapter ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  sheet.showModal(); sheet.scrollTop = 0; const c = cells[st.chapter]; c.focus({ preventScroll: by !== 'key' }); if (by !== 'key') { sheet.tabIndex = -1; sheet.focus({ preventScroll: true }); } c.scrollIntoView({ block: 'nearest' }); refresh();
}
function choose(i) { sheet.close(); toPicture(); stepped = true; host.goTo(i); }
sheet.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) choose(+b.dataset.i); }); $('sheet-close').addEventListener('click', () => sheet.close()); sheet.addEventListener('close', () => { poke(); });
function sheetKey(e, k) {
  if (k === 'c') { e.preventDefault(); return sheet.close(); } if (k >= '1' && k <= '9' && k.length === 1) { e.preventDefault(); return choose(+k - 1); }
  const cols = getComputedStyle(sheet.querySelector('ol')).gridTemplateColumns.split(' ').length, d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[k]; if (!d) return; e.preventDefault();
  const at = cells.indexOf(document.activeElement), to = at < 0 ? st.chapter : at + d; if (cells[to]) { cells[to].focus(); cells[to].scrollIntoView({ block: 'nearest' }); }
}

/* ------------------------------------------------ the host speaks */
function able() {                                                  // what this browser can do. The host may settle for the video while loading
  const { look, sound: hear } = host.caps; flag('look', look); if (!look) stepped = true; picture.setAttribute('aria-label', look ? 'Film. Press Space to hold it and look around.' : 'Film. Press Space to pause or continue.'); $('note').textContent = hear ? '56 seconds. Sound on.' : '56 seconds.'; soundIcon();
}
const say = s => { $('live').textContent = s; };
function onMode() {
  const m = st.mode; if (host) able(); body.dataset.mode = m; flag('ended', st.ended); const front = !active(); picture.inert = hud.inert = front; end.inert = !st.ended; poster.inert = !front && m !== 'failed'; $('begin').disabled = m !== 'ready';
  $('fail').hidden = m !== 'failed'; if (m === 'failed') fail(st.reason); if (m !== 'held') release(); if (m !== 'playing') $('step').classList.remove('on');
  icon($('toggle'), m === 'held' ? 'play' : 'hold'); $('toggle').querySelector('span').textContent = m === 'held' ? 'Continue' : 'Hold'; $('toggle').setAttribute('aria-label', m === 'held' ? 'Continue' : 'Hold');
  if (active()) name(st.chapter); if (m === 'playing') say(''); if (m === 'held') { const c = chapters[st.chapter]; lastInput = now(); say(st.ended ? 'The end. Held on the final title.' : `Held. Chapter ${st.chapter + 1}, ${proper(c.name)}. ${caption}`); $('hint').querySelector('span').textContent = st.heldBy === 'key' ? 'Arrow keys to look around' : 'Drag to look around'; }
  refresh();
}
function fail(reason) {
  $('message').textContent = { unsupported: 'This film needs a newer browser.', context: 'The picture was lost. Reload to pick it up from the same place.' }[reason] || 'The film could not be loaded.'; $('reload').hidden = reason === 'unsupported'; poster.style.setProperty('--p', 1); if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function onFrame({ time }) {
  if (hudOn && !rx.on) paint(time);
  if (!stepped && st.mode === 'playing') { const on = st.chapter === 0 && time > .6 && time < 1.75; if (on !== $('step').classList.contains('on')) $('step').classList.toggle('on', on); if (time > 1.75) stepped = true; }
}
function subscribe() {
  host.on('progress', ({ ratio }) => { poster.style.setProperty('--p', ratio); $('buffer').firstElementChild.style.transform = `scaleX(${ratio})`; });
  host.on('mode', ({ mode: m, prev: p }) => { onMode(); if (p === 'ready' && m === 'playing') toPicture(); }); host.on('ended', onMode);
  host.on('chapter', ({ index }) => { name(index); refresh(); }); host.on('frame', onFrame); host.on('caption', ({ text }) => { caption = text || ''; });
  host.on('view', ({ active: on }) => flag('turned', on)); host.on('buffering', ({ on }) => $('buffer').classList.toggle('on', on)); host.on('still', ({ index }) => { if (cells[index]) drawStill(cells[index].querySelector('canvas'), chapters[index]); if (shown === index) shown = -1; });
}

/* ------------------------------------------------ start */
body.dataset.input = input; $('step').textContent = `${coarse ? 'Touch' : 'Click'} the picture to step inside`; setLift();
for (const q of [tallQ, lowQ]) q.addEventListener('change', refresh); addEventListener('resize', refresh);
(async () => {
  try {
    const { createHost } = await import(params.get('host') === 'mock' ? './dev/host.mock.js' : './host.js');
    host = await createHost({ picture, captions: $('captions'), reducedMotion: reduced, params }); st = host.state; chapters = host.chapters;
    buildRail(); buildSheet(); mode = ''; setLift(); subscribe(); if (st.progress) poster.style.setProperty('--p', st.progress); onMode(); host.load();
  } catch (e) { console.error(e); if (host) { st = { ...st, mode: 'failed', reason: 'nothing' }; } else st.mode = 'failed', st.reason = 'nothing'; onMode(); }
})();
