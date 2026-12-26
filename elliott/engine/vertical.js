// 9:16 re-shoot. Per shot: zoom widens the lens (1 = same vertical field of view as widescreen), sx/sy shift the frame in NDC (+x = subject right, +y = up).
// Values are numbers or functions of t. Captions are re-set larger, wrapped, and kept clear of the Reels/Stories buttons.
// s11 changes stage slightly before each slam: same cut times as CUTS in shots/s11.js
const beat = (...v) => t => v[t < 1.75 - 1e-4 ? 0 : t < 3.75 - 1e-4 ? 1 : 2];
export const VERT = {
  s01: { zoom: 1.86 }, s02: { zoom: 1.45, sy: -.05, y: .152, size: 50, lines: ['WE WERE TOLD THE TASK WAS'] }, s03: { zoom: 1.45, sy: -.05 }, s04: { zoom: 1.62, sy: .04, lines: ['YOU ARE', '*ONE* *DECISION* AWAY'] }, s05: { zoom: t => 1.6 + .22 * Math.min(1, t / 4) }, s06: { zoom: 1.6, size: 172, y: .81 }, s07: { zoom: 1.72, sy: .08, y: .795 }, s08: { zoom: 1.3 },
  s09: { zoom: 1.5, y: .8 }, s10: { zoom: 1.74, at: [.735, .855] }, s11: { zoom: beat(1.92, 1.6, 1.6), sy: .06 },
  s12: { zoom: 1.58, sy: .32, y: .79, lines: ['THE ELLIOTT GROUP', 'SINCE 2011'] },
};
const SIZE = { line: 66, quote: 62, hero: 190 }, val = (v, t, d) => typeof v === 'function' ? v(t) : v ?? d;
/** Patches the shot's camera so every projection update (the shot's own mirrors included) uses the vertical lens. */
export function installVertical(shot, id) { const cfg = VERT[id] || { zoom: 1.6 }, cam = shot.camera, proto = Object.getPrototypeOf(cam).updateProjectionMatrix; let now = 0;
  cam.updateProjectionMatrix = function () { const f = this.fov, z = val(cfg.zoom, now, 1); this.fov = 2 * Math.atan(Math.tan(f * Math.PI / 360) * z) * 180 / Math.PI; proto.call(this); this.fov = f; const e = this.projectionMatrix.elements; e[8] -= val(cfg.sx, now, 0); e[9] -= val(cfg.sy, now, 0); this.projectionMatrixInverse.copy(this.projectionMatrix).invert(); };
  shot.captions = (shot.captions || []).map((q, i) => ({ ...q, size: q.small ? 46 : cfg.size ?? SIZE[q.style || 'line'], y: cfg.at?.[i] ?? cfg.y ?? .765, lines: cfg.lines }));
  return { setTime: t => { now = t; }, zoom: t => val(cfg.zoom, t, 1) }; }
