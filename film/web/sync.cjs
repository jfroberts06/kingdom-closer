// node web/sync.cjs [path/to/final-film.mp4]   Builds the self-contained folder: engine, shots, assets, vendor, score, optional video, manifest.json.
// Follows the import graph from core.js, lib.js and s01..s12, so experiments left in shots/ are never shipped. Re-run it whenever a shot changes.
const fs = require('fs'), path = require('path'), { createHash } = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = __dirname, NM = path.join(ROOT, 'node_modules'), sha = b => createHash('sha1').update(b).digest('hex');
const CDN = 'https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/+esm', IDS = Array.from({ length: 12 }, (_, i) => 's' + String(i + 1).padStart(2, '0'));

/** source file -> path inside web/ (null: not something we ship) */
const place = src => { const r = path.relative(ROOT, src).split(path.sep).join('/');
  if (r === 'node_modules/opentype.js/dist/opentype.module.js') return 'vendor/opentype.module.js';
  if (r.startsWith('node_modules/three/build/')) return 'vendor/three/' + path.basename(r);
  if (r.startsWith('node_modules/three/examples/jsm/')) return 'vendor/three/addons/' + r.slice('node_modules/three/examples/jsm/'.length);
  return /^(engine|shots|assets)\/[^/]+$/.test(r) ? r : null; };
const resolve = (spec, from) => spec === 'three' ? path.join(NM, 'three/build/three.module.js') : spec.startsWith('three/addons/') ? path.join(NM, 'three/examples/jsm', spec.slice(13)) : spec === CDN ? path.join(NM, 'opentype.js/dist/opentype.module.js') : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
const IMPORT = /\b(?:import|export)\b[^'"`;()]*?\bfrom\s*(['"])([^'"]+)\1|\bimport\s*\(?\s*(['"])([^'"]+)\3/g, ASSET = /\bassets\/([\w.-]+\.(?:glb|bin|ttf|png|jpg|hdr|ktx2))/g;

/** walk the graph: {files: Map(dest -> {src, buf}), missing: [ids]} */
function collect() { const files = new Map(), missing = [], warn = [];
  const add = (src, why) => { const dest = place(src); if (!dest) return warn.push(`not shippable: ${src} (from ${why})`); if (files.has(dest)) return; let buf; try { buf = fs.readFileSync(src); } catch { return warn.push(`cannot read ${src} (from ${why})`); }
    files.set(dest, { src, buf }); if (!src.endsWith('.js')) return; const text = buf.toString('utf8');
    for (const m of text.matchAll(IMPORT)) { if (/^\s*(\/\/|\*)/.test(text.slice(text.lastIndexOf('\n', m.index) + 1, m.index + 2))) continue; const spec = m[2] || m[4], to = resolve(spec, src); to ? add(to, dest) : warn.push(`unresolved import "${spec}" in ${dest}`); }
    if (/^(engine|shots)\//.test(dest)) for (const m of text.matchAll(ASSET)) if (!m[1].includes('.model.')) add(path.join(ROOT, 'assets', m[1]), dest); };
  for (const f of ['core.js', 'lib.js']) add(path.join(ROOT, 'engine', f), 'entry'); for (const f of ['Anton-Regular.ttf', 'Oswald.ttf']) add(path.join(ROOT, 'assets', f), 'fonts');
  for (const id of IDS) { const src = path.join(ROOT, 'shots', id + '.js'); fs.existsSync(src) ? add(src, 'entry') : missing.push(id); }
  return { files, missing, warn }; }
module.exports = { collect, sha, ROOT, OUT, IDS };
if (require.main !== module) return;

const old = (() => { try { return JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'))); } catch { return { files: [] }; } })();
const { files, missing, warn } = collect(); let wrote = 0;
for (const [dest, { buf }] of files) { const to = path.join(OUT, dest); if (fs.existsSync(to) && sha(fs.readFileSync(to)) === sha(buf)) continue; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, buf); wrote++; }
for (const f of old.files || []) if (!files.has(f.path) && /^(engine|shots|assets|vendor)\//.test(f.path) && !f.path.includes('..')) fs.rmSync(path.join(OUT, f.path), { force: true });   // only what an earlier sync wrote

const newer = (a, b) => !fs.existsSync(b) || fs.statSync(a).mtimeMs > fs.statSync(b).mtimeMs, ff = (args, to) => { const tmp = to.replace(/(\.\w+)$/, '.part$1'); execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, tmp]); fs.renameSync(tmp, to); };
fs.mkdirSync(path.join(OUT, 'audio'), { recursive: true });
const wav = ['mix.wav', 'score.wav']   // the final mix (score plus effects) when there is one
  .map(f => path.join(ROOT, 'audio', f)).find(fs.existsSync), flac = path.join(OUT, 'audio/score.wav');
if (wav && newer(wav, flac)) try { ff(['-i', wav, '-t', '56', '-c:a', 'pcm_s16le', '-ar', '44100'], flac); } catch (e) { warn.push('score: ' + e.message); }
const film = process.argv[2] || (fs.existsSync(path.join(ROOT, 'out')) ? fs.readdirSync(path.join(ROOT, 'out')).filter(f => /^kingdom.*\.mp4$/.test(f)).map(f => path.join(ROOT, 'out', f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] : null), mp4 = path.join(OUT, 'film.mp4');
if (film && (process.argv[2] || newer(film, mp4))) try { ff(['-i', film, '-vf', 'scale=1280:720', '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '23', '-maxrate', '3M', '-bufsize', '6M', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'], mp4); } catch (e) { warn.push('film: ' + e.message); }

const has = f => fs.existsSync(path.join(OUT, f)), bytes = [...files.values()].reduce((s, f) => s + f.buf.length, 0);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ built: new Date().toISOString(), missing, video: has('film.mp4'), score: has('audio/score.wav'), scoreSrc: wav ? path.relative(ROOT, wav) : null, files: [...files].map(([p, f]) => ({ path: p, sha1: sha(f.buf), bytes: f.buf.length })) }, null, 1));
for (const w of warn) console.log('WARNING ' + w); for (const id of missing) console.log(`WARNING shot ${id} is missing: it will be a slate`);
console.log(`synced ${files.size} files (${(bytes / 1e6).toFixed(1)} MB, ${wrote} changed) | score ${has('audio/score.wav') ? (fs.statSync(flac).size / 1e6).toFixed(1) + ' MB' : 'none'} | video ${has('film.mp4') ? 'yes' : 'none'}`);
