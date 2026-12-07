// The swing, by eye, in the running game: each club at address, the top, half-way down, impact and the finish, seen face-on and down the
// line, and a stance on a side slope.
//   node tools/swing-debug.mjs [tag]
// Needs the dev server on :5173 and Edge/Chrome; shots land in shots/swing-<tag>-*.png
import { mkdirSync } from 'node:fs';
import { launch } from './browser.mjs';

const tag = process.argv[2] || 'x';
mkdirSync('shots', { recursive: true });
const b = await launch('http://127.0.0.1:5173/?q=high&perf=off', { width: 720, height: 720, extra: ['--use-angle=d3d11', '--enable-gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
await b.waitFor('window.__game && window.__game.state === "title"', 180000);
await b.eval('Math.random = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })(); __game.startRun()');   // the same course every run
await b.waitFor('__game.state === "intro" || __game.state === "aim"', 180000);
await b.eval(`if (__game.state === "intro") __game.beginAim(); __game.enemies.paused = true;
  for (const e of document.querySelectorAll('body *')) if (e.tagName !== 'CANVAS' && !e.querySelector('canvas')) e.style.display = 'none'; 1`);

// the camera: `front` metres in front of him (the ball's side) and `line` metres back along the target line, looking at his middle
const look = (front, line, h = 1.15) => b.eval(`(() => { const g = __game, c = g.camera.active, r = g.golfer.root, y = r.rotation.y, p = r.position;
  const fx = Math.sin(y), fz = Math.cos(y), ax = Math.cos(y), az = -Math.sin(y);
  g.camera.update = () => {}; g.camera.focus.copy(p); g.cullT = 0;
  c.position.set(p.x + fx * ${front} - ax * ${line}, p.y + ${h}, p.z + fz * ${front} - az * ${line}); c.lookAt(p.x + fx * 0.45, p.y + 0.95, p.z + fz * 0.45); c.updateMatrixWorld(true); return 1; })()`);
const POSES = [['address', [[0, 0, false]]], ['top', [[1, 0, false]]], ['down', [[1, 0, false], [0.99, 0, true], [0.55, 0, true]]], ['impact', [[1, 0, false], [0.99, 0, true], [0, 0, true]]], ['finish', [[0, 1, true]]]];
const pose = async (steps) => { for (const [bk, th, d] of steps) { await b.eval(`__game.golfer.setSwing(${bk}, ${th}, ${d}); 1`); await b.sleep(450); } };

for (const id of ['DR', '7I', 'PT']) {
  await b.eval(`(async () => { const g = __game, m = await import('/src/physics.js'); g.useClub(m.CLUBS.findIndex((c) => c.id === '${id}'), false); return 1; })()`);
  await b.sleep(500);
  for (const [name, steps] of POSES) {
    await pose(steps);
    await look(4.2, 0); await b.sleep(250); await b.shot(`shots/swing-${tag}-${id}-${name}-front.png`);
    await look(0.6, 4.4); await b.sleep(250); await b.shot(`shots/swing-${tag}-${id}-${name}-line.png`);
  }
  await b.eval('__game.golfer.setSwing(0); 1');
}

// a side slope: the nearest place where the ground climbs about 20 cm across his stance
const at = await b.eval(`(() => { const g = __game, T = g.terrain, y = g.golfer.root.rotation.y, ax = Math.cos(y), az = -Math.sin(y), p = g.ball.pos; let best = null;
  for (let dz = -40; dz <= 80; dz += 1) for (let dx = -30; dx <= 30; dx += 1) {
    const x = p.x + dx, z = p.z + dz, s = (T.heightAt(x + ax * 0.25, z + az * 0.25) - T.heightAt(x - ax * 0.25, z - az * 0.25)) / 0.5, d = Math.hypot(dx, dz);
    if (Math.abs(s) > 0.3 && Math.abs(s) < 0.5 && (!best || d < best.d)) best = { x, z, s, d };
  } return best; })()`);
console.log('slope', JSON.stringify(at));
if (at) {
  await b.eval(`(async () => { const g = __game, m = await import('/src/physics.js'); g.ball.pos.x = ${at.x}; g.ball.pos.z = ${at.z}; g.ball.pos.y = g.terrain.heightAt(${at.x}, ${at.z}); g.useClub(m.CLUBS.findIndex((c) => c.id === '7I'), false); return 1; })()`);
  for (const [name, steps] of [POSES[0], POSES[1], POSES[4]]) { await pose(steps); await look(4.2, 0); await b.sleep(250); await b.shot(`shots/swing-${tag}-slope-${name}-front.png`); }
}
if (b.logs.length) console.log(b.logs.join('\n'));
await b.close();
