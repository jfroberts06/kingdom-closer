// node web/serve.cjs [port]   Static server for this folder: MIME types, gzip, byte ranges (Safari will not play an mp4 without them).
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.ttf': 'font/ttf', '.glb': 'model/gltf-binary', '.flac': 'audio/flac', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const ZIP = new Set(['.html', '.js', '.css', '.json', '.ttf', '.glb', '.bin', '.svg']), zipped = new Map();
exports.serve = (port = 0, { root = __dirname, hide = [] } = {}) => new Promise((ok, no) => {
  const srv = http.createServer((q, r) => { let u; try { u = decodeURIComponent(q.url.split('?')[0]); } catch { r.writeHead(400); return r.end(); } if (u.endsWith('/')) u += 'index.html';
    const p = path.join(root, path.normalize('/' + u)), ext = path.extname(p).toLowerCase();
    if (!p.startsWith(root + path.sep) || hide.some(h => u === '/' + h)) { r.writeHead(404); return r.end(); }
    fs.stat(p, (e, s) => { if (e || !s.isFile()) { r.writeHead(404); return r.end(); }
      const h = { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache', 'last-modified': s.mtime.toUTCString(), 'x-content-type-options': 'nosniff' }, head = q.method === 'HEAD';
      if (q.headers['if-modified-since'] === h['last-modified']) { r.writeHead(304, h); return r.end(); }
      if (ZIP.has(ext) && /\bgzip\b/.test(q.headers['accept-encoding'] || '')) { const k = p + s.mtimeMs, send = b => { r.writeHead(200, { ...h, 'content-encoding': 'gzip', vary: 'accept-encoding', 'content-length': b.length }); r.end(head ? undefined : b); };
        return zipped.has(k) ? send(zipped.get(k)) : fs.readFile(p, (e, d) => e ? (r.writeHead(500), r.end()) : zlib.gzip(d, (e, b) => { zipped.set(k, b); send(b); })); }
      const m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range || ''); let a = 0, b = s.size - 1, code = 200; h['accept-ranges'] = 'bytes';
      if (m && (m[1] || m[2])) { if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, s.size - m[2]); if (a > b) { r.writeHead(416, { 'content-range': `bytes */${s.size}` }); return r.end(); } code = 206; h['content-range'] = `bytes ${a}-${b}/${s.size}`; }
      r.writeHead(code, { ...h, 'content-length': Math.max(0, b - a + 1) }); if (head || !s.size) return r.end(); fs.createReadStream(p, { start: a, end: b }).on('error', () => r.destroy()).pipe(r); }); });
  srv.on('error', no); srv.listen(port, () => ok(srv)); });
if (require.main === module) exports.serve(+process.argv[2] || 8080).then(s => console.log(`KINGDOM on http://localhost:${s.address().port}/`), e => { console.error(e.message); process.exit(1); });
