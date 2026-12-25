export const DURATION = 56, FPS = 24, SCORE = 'audio/score.flac', VIDEO = 'film.mp4', END_HOLD = 54.4;
const S = (id, name, start, dur, hits, still, subject, yaw, pitch, dolly, o = {}) => ({ id, name, start, dur, hits, still, subject, yaw, pitch, dolly, frame: 'fit', keep: .7, minY: .3, pull: 1, look: false, motes: true, ...o });
export const FILM = [
  S('s01', 'THE EMBER',       0,  4, [2],                               2.6,  [0, 1.2, 0],    [-30, 30],         [-4, 38],        [.6, 1],     { pull: .6 }),
  S('s02', 'THE SCOREBOARD',  4,  4, [],                                2.3,  [0, 7, 0],      [-45, 45],         [-6, 20],        [.7, 1.25]),
  S('s03', 'THE FALL',        8,  4, [1],                               1.4,  [1.3, 6, 2],    [-45, 45],         [-8, 22],        [.75, 1.25]),
  S('s04', 'THE CORNERSTONE', 12, 4, [2],                               2.9,  [0, 1.2, 0],    [-40, 80],         [-6, 30],        [.65, 1.35]),
  S('s05', 'THE BUILD',       16, 6, [5],                               5.4,  [0, 12, 0],     [-12, 30, -70, 70], [-4, 8, -6, 32], [.85, 1.15]),
  S('s06', 'THE FORGE',       22, 4, [1, 3],                            1.12, [0, .7, 0],     [-65, 32],         [-8, 30],        [.65, 1.35]),
  S('s07', 'THE ARMOR',       26, 4, [2],                               2.9,  [.1, 1.1, .4],  [-36, 42],         [-5, 28],        [.65, 1.1]),
  S('s08', 'THE KINGDOM',     30, 4, [],                                3,    [0, 0, 0],      [-40, 40],         [-12, 16],       [.75, 1.15], { look: true, motes: false }),
  S('s09', 'CHRIST FIRST',    34, 4, [1],                               3.2,  [0, 0, 0],      [-10, 10],         [-3, 8],         [.9, 1.1],   { frame: 'crop', minY: -999, motes: false }),
  S('s10', 'THE CROWN',       38, 6, [3],                               3,    [0, .35, 0],    [-45, 55],         [-4, 22],        [.75, 1.15], { keep: .8, minY: .12, motes: false }),
  S('s11', 'THE PROOF',       44, 6, [0, 2, 4],                         5.4,  [0, 2, 0],      [-32, 38],         [-6, 25],        [.75, 1.2],  { keep: .94 }),
  S('s12', 'THE NAME',        50, 6, [1],                               4.4,  [0, 3, 0],      [-18, 18],         [-5, 10],        [.9, 1.2],   { keep: .94 }),
];
export const at = t => { let i = FILM.length - 1; while (i > 0 && t < FILM[i].start) i--; return i; };
export const nextEvent = t => { let n = DURATION; for (const s of FILM) for (const e of [s.start, ...s.hits.map(h => s.start + h)]) if (e > t + 1e-3 && e < n) n = e; return n; };
