// Ground relief, by eye: park the camera low over each kind of ground, take screenshots and time the frames.
//   node tools/relief-debug.mjs [tag] [quality] [off]   ('off' = without the relief, for comparing)
// Needs the dev server on :5173 and Edge/Chrome; shots land in shots/relief-<tag>-*.png
import { mkdirSync } from 'node:fs';
import { launch } from './browser.mjs';

const tag = process.argv[2] || 'x', q = process.argv[3] || 'high', off = process.argv[4] === 'off';
mkdirSync('shots', { recursive: true });
// the real graphics card, uncapped: the frame rates printed below mean something
const b = await launch(`http://127.0.0.1:5173/?q=${q}&perf=off${off ? '&relief=off' : ''}`, { width: 1280, height: 720, extra: ['--use-angle=d3d11', '--enable-gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
await b.waitFor('window.__game && window.__game.state === "title"', 180000);
await b.eval('Math.random = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })(); __game.startRun()');   // the same course every run
await b.waitFor('__game.state === "intro" || __game.state === "aim"', 180000);
await b.eval('if (__game.state === "intro") __game.beginAim(); __game.enemies.paused = true; 1');

// the spot nearest the tee where two kinds of ground meet, e.g. rough beside fairway
const spot = (a, c) => b.eval(`(() => { const T = __game.terrain, S = T.surf, n = T.nx; let best = null;
  for (let j = 40; j < T.nz - 40; j++) for (let i = 40; i < n - 40; i++) {
    if (S[j * n + i] !== ${a} || S[j * n + i + 1] !== ${c}) continue;
    const x = T.ox + (i + 1) * T.cell, z = T.oz + (j + 0.5) * T.cell, d = Math.hypot(x, z - 30);
    if (!best || d < best.d) best = { x, z, d };
  } return best; })()`);
const look = (p, h, back, side = 0) => b.eval(`(() => { const g = __game, c = g.camera.active, T = g.terrain, y = T.heightAt(${p.x}, ${p.z}); g.camera.update = () => {};
  g.camera.focus.set(${p.x}, y, ${p.z}); g.cullT = 0; c.position.set(${p.x} + ${side}, y + ${h}, ${p.z} - ${back}); c.lookAt(${p.x}, y, ${p.z} + ${back} * 0.6); c.updateMatrixWorld(true);
  return 1; })()`);
const fps = () => b.eval('new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; performance.now() - t0 < 2500 ? requestAnimationFrame(f) : r(n / 2.5); }; requestAnimationFrame(f); })');

// the game's own view from the tee, then the camera where it sits behind a golfer standing on the fairway's edge
await b.sleep(1500); await b.shot(`shots/relief-${tag}-tee.png`);
{ const p = await spot(1, 0); await look({ x: p.x, z: p.z + 4 }, 3.0, 6.5, 0); await b.sleep(1200); await b.shot(`shots/relief-${tag}-play.png`); console.log(`play view: ${(await fps()).toFixed(0)} fps`); }
const views = [['rough-fairway', 1, 0], ['fairway-rough', 0, 1], ['deep-rough', 2, 1], ['sand', 3, 0], ['sand2', 3, 1], ['green-fringe', 4, 5], ['rock', 9, 1], ['rock2', 9, 2]];
for (const [name, a, c] of views) {
  const p = await spot(a, c);
  if (!p) { console.log(`${name}: no such boundary on this hole`); continue; }
  await look(p, 0.9, 2.2); await b.sleep(1200);
  await b.shot(`shots/relief-${tag}-${name}.png`);
  const far = await fps();
  await look(p, 0.35, 0.9, 0.3); await b.sleep(1200);
  await b.shot(`shots/relief-${tag}-${name}-close.png`);
  console.log(`${name}: (${p.x.toFixed(1)}, ${p.z.toFixed(1)})  ${far.toFixed(0)} fps standing, ${(await fps()).toFixed(0)} fps crouched`);
}
console.log(await b.eval('(() => { const gl = __game.renderer.getContext(), e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; })()'));
if (b.logs.length) console.log(b.logs.join('\n'));
await b.close();
