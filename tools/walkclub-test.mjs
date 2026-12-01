// Club selection on the move: the real changeClub() from src/main.js against stubs.
import { readFileSync } from 'node:fs';
import { CLUBS } from '../src/physics.js';
import { ClubDurability } from '../src/durability.js';

const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp(`\\n  ${name}\\(([^)]*)\\) \\{`).exec(src);
  if (!m) throw new Error('method not found: ' + name);
  let i = m.index + m[0].length, depth = 1;
  while (depth > 0 && i < src.length) { const ch = src[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  return src.slice(m.index + 1, i);
}
const methods = new Function('CLUBS', `return ({\n${extract('changeClub')}\n});`)(CLUBS);

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

function game(state, phase = 'idle', onGreen = false) {
  const g = Object.create(methods);
  const log = { stance: 0, toasts: [], clubs: [], shapes: 0 };
  Object.assign(g, {
    state, swing: { phase }, clubIdx: 5, dur: new ClubDurability(), shapeId: 'normal', shapeByClub: {}, putterToastT: -9, time: 0, previewDirty: false,
    onGreen: () => onGreen, golfer: { setClub: (c) => log.clubs.push(c.id) }, updateGolferStance: () => { log.stance++; },
    ui: { toast: (m) => log.toasts.push(m), setClub() {} }, audio: { click() {} },
  });
  return { g, log };
}

{
  const { g, log } = game('walk');
  g.changeClub(-1);
  check('on the move, Q picks the previous club', g.clubIdx === 4 && log.clubs.at(-1) === CLUBS[4].id, CLUBS[g.clubIdx].id);
  g.changeClub(1); g.changeClub(1);
  check('...and E the next', g.clubIdx === 6);
  check('the golfer is NOT teleported to the ball when he changes club while walking', log.stance === 0);
  check('the chosen club is shown on screen', log.toasts.at(-1) === CLUBS[6].name);
  const before = g.clubIdx;
  g.changeClub(1);
  check('the putter stays off limits away from the green (it only goes on a green)', g.clubIdx === before || !CLUBS[g.clubIdx].putter);
}
{
  const { g, log } = game('walk', 'idle', true);
  for (let i = 0; i < 4; i++) g.changeClub(1);
  check('when the ball is on the green the putter can be chosen too', CLUBS[g.clubIdx].putter === true);
}
{
  const { g, log } = game('aim');
  g.changeClub(1);
  check('over the ball: unchanged, the golfer is re-posed at the ball', g.clubIdx === 6 && log.stance === 1 && log.toasts.length === 0);
}
for (const [st, ph] of [['aim', 'back'], ['aim', 'down'], ['holeout', 'idle'], ['intro', 'idle'], ['dead', 'idle']]) {
  const { g, log } = game(st, ph);
  g.changeClub(1);
  check(`no club changes in state "${st}" / swing "${ph}"`, g.clubIdx === 5 && log.clubs.length === 0);
}
{
  const { g, log } = game('flight', 'idle');
  g.changeClub(1);
  check('while the ball is in the air he can change club too (to bash the creatures at his golfer), without being moved', g.clubIdx === 6 && log.stance === 0);
  const f2 = game('flight', 'follow'); f2.g.changeClub(1);
  check('...but not in the middle of his follow-through', f2.g.clubIdx === 5);
}
{
  // broken clubs are skipped on the move, just as at the ball
  const { g } = game('walk');
  g.dur.broken.add(CLUBS[6].id);
  g.changeClub(1);
  check('a broken club is skipped while walking', g.clubIdx === 7 || !g.dur.broken.has(CLUBS[g.clubIdx].id));
}
console.log(fails ? `\n${fails} FAILED` : '\nall walking club-selection checks passed');
process.exit(fails ? 1 : 0);
