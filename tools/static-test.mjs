// The production static server: the game files, gzip for browsers that accept it, safe paths.
import { createServer, request } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createApp } from '../server/app.mjs';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const dir = mkdtempSync(join(tmpdir(), 'fth-static-'));
mkdirSync(join(dir, 'assets')); mkdirSync(join(dir, 'models'));
const html = '<!doctype html><title>Fairway</title>' + '<p>golf</p>'.repeat(400);
const glb = Buffer.alloc(50000); for (let i = 0; i < glb.length; i++) glb[i] = (i * 7) % 13;           // compressible binary, like a voxel model
const png = Buffer.alloc(5000, 1);
writeFileSync(join(dir, 'index.html'), html);
writeFileSync(join(dir, 'models', 'tree.glb'), glb);
writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log("x");\n'.repeat(300));
writeFileSync(join(dir, 'tiny.json'), '{"a":1}');
writeFileSync(join(dir, 'icon.png'), png);
writeFileSync(join(dir, 'manifest.webmanifest'), JSON.stringify({ name: 'x'.repeat(2000) }));

const app = createApp({ staticDir: dir });
const srv = createServer((q, s) => app.handle(q, s));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const get = (path, headers = {}, method = 'GET') => new Promise((ok, fail) => {
  const r = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  r.on('error', fail); r.end();
});

let r = await get('/models/tree.glb', { 'accept-encoding': 'gzip, deflate, br' });
check('a model is sent gzipped to a browser that accepts it, and it is much smaller', r.headers['content-encoding'] === 'gzip' && r.body.length < glb.length / 3, `${r.body.length} of ${glb.length} bytes`);
check('...and decompresses to exactly the file', gunzipSync(r.body).equals(glb));
check('...with a length that matches what was sent, the right type and a Vary header', Number(r.headers['content-length']) === r.body.length && r.headers['content-type'] === 'model/gltf-binary' && /accept-encoding/i.test(r.headers.vary));
r = await get('/models/tree.glb');
check('without Accept-Encoding the file is sent as it is', !r.headers['content-encoding'] && r.body.equals(glb) && Number(r.headers['content-length']) === glb.length);
r = await get('/', { 'accept-encoding': 'gzip' });
check('the page is gzipped too', r.headers['content-encoding'] === 'gzip' && gunzipSync(r.body).toString() === html && /text\/html/.test(r.headers['content-type']));
r = await get('/assets/app-abc123.js', { 'accept-encoding': 'gzip' });
check('scripts are gzipped, and keep their long cache', r.headers['content-encoding'] === 'gzip' && /immutable/.test(r.headers['cache-control']) && /javascript/.test(r.headers['content-type']));
r = await get('/tiny.json', { 'accept-encoding': 'gzip' });
check('a tiny file is not worth compressing', !r.headers['content-encoding'] && r.body.toString() === '{"a":1}');
r = await get('/icon.png', { 'accept-encoding': 'gzip' });
check('images (already compressed) are left alone', !r.headers['content-encoding'] && r.body.equals(png) && r.headers['content-type'] === 'image/png');
r = await get('/manifest.webmanifest', { 'accept-encoding': 'gzip' });
check('the web app manifest has its own type', /application\/manifest\+json/.test(r.headers['content-type']) && r.headers['content-encoding'] === 'gzip');
r = await get('/models/tree.glb', { 'accept-encoding': 'gzip' }, 'HEAD');
check('HEAD answers the headers and no body', r.status === 200 && r.body.length === 0 && r.headers['content-encoding'] === 'gzip');
r = await get('/no/such/page', { 'accept-encoding': 'gzip' });
check('an unknown path is the game (single-page app)', r.status === 200 && gunzipSync(r.body).toString() === html);
r = await get('/..%2f..%2fetc%2fpasswd');
check('paths cannot climb out of the game folder', r.status === 403 || r.status === 200 && !/root:/.test(r.body.toString()));
r = await get('/models/tree.glb', { 'accept-encoding': 'gzip' });
const again = await get('/models/tree.glb', { 'accept-encoding': 'gzip' });
check('the compressed copy is kept: the same bytes every time', r.body.equals(again.body));
writeFileSync(join(dir, 'models', 'tree.glb'), Buffer.alloc(50000, 9));
const changed = await get('/models/tree.glb', { 'accept-encoding': 'gzip' });
check('...and renewed when the file changes', !changed.body.equals(r.body) && gunzipSync(changed.body).equals(Buffer.alloc(50000, 9)));
r = await get('/api/health');
check('the API still answers', r.status === 200 && JSON.parse(r.body).ok === true);

app.close(); await new Promise((res) => srv.close(res));
rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : '\nall static-server checks passed');
process.exit(fails ? 1 : 0);
