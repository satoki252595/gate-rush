// Static server that serves one of two build directories under /gate-rush/ on a single origin.
//   node tests/sw/swap-server.mjs --port 5190 --v1 <dir> --v2 <dir> [--start v1|v2]
//   GET /__swap?to=v1|v2   switches the served directory (also /__which reports the current one)
// Mimics GitHub Pages: Cache-Control: max-age=600, ETag-less.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.map': 'application/json',
};

export function startSwapServer({ port, v1, v2, start = 'v1', log = () => {} }) {
  const dirs = { v1: resolve(v1), v2: resolve(v2) };
  let current = start;
  let indexHits = 0; // GET count of the HTML entry (exposed at /__hits)
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__swap') {
      const to = u.searchParams.get('to');
      if (to !== 'v1' && to !== 'v2') { res.writeHead(400); return res.end('to=v1|v2'); }
      current = to; log(`swap -> ${to}`);
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      return res.end(`serving ${to}\n`);
    }
    if (u.pathname === '/__hits') { res.writeHead(200, { 'cache-control': 'no-store' }); return res.end(String(indexHits)); }
    if (u.pathname === '/gate-rush/' || u.pathname === '/gate-rush/index.html') indexHits++;
    if (u.pathname === '/__which') { res.writeHead(200, { 'cache-control': 'no-store' }); return res.end(current); }
    const prefix = '/gate-rush/';
    if (u.pathname === '/gate-rush') { res.writeHead(301, { location: prefix }); return res.end(); }
    if (!u.pathname.startsWith(prefix)) { res.writeHead(404); return res.end('not found'); }
    let rel = decodeURIComponent(u.pathname.slice(prefix.length));
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const root = dirs[current];
    const file = normalize(join(root, rel));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
    try {
      const st = await stat(file);
      if (!st.isFile()) throw new Error('nf');
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
        'content-length': body.length,
        'cache-control': 'max-age=600',
        'last-modified': st.mtime.toUTCString(),
        'x-served-build': current,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'max-age=600' });
      res.end('404');
    }
  });
  return new Promise((ok) => server.listen(port, () => ok(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  const get = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
  const port = Number(get('port', 5190)); const v1 = get('v1'); const v2 = get('v2');
  if (!v1 || !v2) { console.error('usage: swap-server.mjs --port N --v1 DIR --v2 DIR [--start v1|v2]'); process.exit(2); }
  await startSwapServer({ port, v1, v2, start: get('start', 'v1'), log: (m) => console.log(m) });
  console.log(`http://localhost:${port}/gate-rush/  (v1=${v1} v2=${v2}); swap: /__swap?to=v1|v2`);
}
