// Reward rules (pure) + the real reward-flow methods from src/main.js run against stubs.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { scoreReward, rewardText } from '../src/rewards.js';
import { POWERUPS, POWERUP_ORDER, rollChoices } from '../src/powerups.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ---------------- the table, exactly as specified ----------------
console.log('Reward table (strokes relative to par)');
//        result:       [normal, miniputt accepted]
const TABLE = { double: [0, 0], bogey: [0, 1], par: [1, 2], birdie: [2, 3], eagle: [3, 4], albatross: [4, 5], ace: [5, 'ALL'] };
// a concrete (strokes, par) for each row; par 4 unless stated
const CASES = { double: [6, 4], bogey: [5, 4], par: [4, 4], birdie: [3, 4], eagle: [2, 4], albatross: [2, 5], ace: [1, 4] };
for (const [name, [strokes, par]] of Object.entries(CASES)) {
  const [normal, accepted] = TABLE[name];
  const a = scoreReward(strokes, par, false), b = scoreReward(strokes, par, true);
  const okNormal = a.kind === name && a.picks === normal && !a.all;
  const okAcc = accepted === 'ALL' ? b.all === true : (b.picks === accepted && !b.all);
  check(`${name.padEnd(9)} (${strokes} on a par ${par}): normal = ${normal}, accepted = ${accepted}`, okNormal && okAcc, `got ${a.picks} / ${b.all ? 'ALL' : b.picks}`);
}
check('double bogey is 0 even when accepted, and so is anything worse (triple, quad...)', [7, 8, 9].every((s) => scoreReward(s, 4, true).picks === 0 && scoreReward(s, 4, false).picks === 0));
check('bogey: 0 normally, 1 if accepted', scoreReward(5, 4, false).picks === 0 && scoreReward(5, 4, true).picks === 1);

// ---------------- every stroke/par combination ----------------
console.log('\nEvery stroke/par combination (par 3/4/5, 1-9 strokes)');
const expectBase = (s, p) => (s === 1 ? 5 : { [-3]: 4, [-2]: 3, [-1]: 2, 0: 1, 1: 0 }[Math.max(-3, Math.min(1, s - p))] ?? 0);
let tableOk = true, monoOk = true, accOk = true, aceOk = true;
for (const par of [3, 4, 5]) {
  let lastN = 99, lastA = 99;
  for (let s = 1; s <= 9; s++) {
    const n = scoreReward(s, par, false), a = scoreReward(s, par, true);
    const base = s - par >= 2 ? 0 : expectBase(s, par);
    if (n.picks !== base) tableOk = false;
    if (s === 1) { if (!a.all || n.picks !== 5 || n.all) aceOk = false; }
    else if (a.picks !== base + (base > 0 || s - par === 1 ? 1 : 0) && !(s - par >= 2 && a.picks === 0)) accOk = false;
    const wn = n.picks, wa = a.all ? 99 : a.picks;
    if (s > 1 && (wn > lastN || wa > lastA)) monoOk = false;
    lastN = Math.min(lastN, wn); lastA = Math.min(lastA, wa);
  }
}
check('normal rewards match the table for every combination', tableOk);
check('accepted = normal + 1 for every scoring tier from bogey up (0 stays 0 only for double bogey+)', accOk);
check('a hole in one is 5 normally and ALL when accepted, on par 3, 4 and 5', aceOk);
check('fewer strokes never earns less, in either mode', monoOk);
check('accepting never earns less than declining', [3, 4, 5].every((par) => [1, 2, 3, 4, 5, 6, 7, 8].every((s) => { const a = scoreReward(s, par, true), n = scoreReward(s, par, false); return a.all || a.picks >= n.picks; })));
check('a par-3 ace (only -2) is still a hole in one, not an eagle', scoreReward(1, 3, false).kind === 'ace' && scoreReward(1, 3, false).picks === 5);
check('reward text', rewardText(scoreReward(1, 4, true)) === 'ALL powerups' && rewardText(scoreReward(4, 4, false)) === '1 powerup' && rewardText(scoreReward(3, 4, true)) === '3 powerups (incl. miniputt bonus)' && rewardText(scoreReward(6, 4, true)) === '');

// ---------------- the flow (real methods from main.js) ----------------
console.log('\nReward flow');
const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp(`\\n  ${name}\\(([^)]*)\\) \\{`).exec(src);
  if (!m) throw new Error('method not found: ' + name);
  let i = m.index + m[0].length, depth = 1;
  while (depth > 0 && i < src.length) { const ch = src[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  return src.slice(m.index + 1, i);
}
const body = ['afterHoleOut', 'grantAllPowerups', 'showRewardPicks'].map(extract).join(',\n');
const methods = new Function('POWERUPS', 'POWERUP_ORDER', 'rollChoices', 'THREE', `return ({\n${body}\n});`)(POWERUPS, POWERUP_ORDER, rollChoices, THREE);
function makeGame(reward) {
  const g = Object.create(methods), modals = [];
  Object.assign(g, {
    inv: {}, holeReward: reward, summaries: 0, pickKeys: null, cupV: new THREE.Vector3(), modals,
    audio: { pickup() {} }, fx: { firework() {} }, showHoleSummary() { this.summaries++; },
    ui: { modal(html, buttons) { modals.push({ html, buttons }); this.el.card.cards = [0, 1, 2].map((i) => ({ dataset: { i: String(i) }, onclick: null })); },
      closeModal() {}, toast() {}, el: { card: { cards: [], querySelectorAll() { return this.cards; } } } },
  });
  return g;
}
const total = (inv) => Object.values(inv).reduce((a, b) => a + b, 0);
const nPicks = (inv) => Object.entries(inv).reduce((a, [id, q]) => a + q / POWERUPS[id].qty, 0);
/** Play a hole result through the real flow; returns how many pick screens were shown and the game. */
function play(strokes, par, accepted) {
  const g = makeGame(scoreReward(strokes, par, accepted));
  g.afterHoleOut();
  let screens = 0;
  while (g.summaries === 0 && g.pickKeys && screens < 20) { screens++; g.pickKeys(screens % 3); }
  return { g, screens };
}

for (const [name, [strokes, par]] of Object.entries(CASES)) {
  if (name === 'ace') continue;
  const [normal, accepted] = TABLE[name];
  let r = play(strokes, par, false);
  check(`${name}: ${normal} pick screen(s) when declined, then the summary`, r.screens === normal && r.g.summaries === 1 && Math.abs(nPicks(r.g.inv) - normal) < 1e-9);
  r = play(strokes, par, true);
  check(`${name}: ${accepted} pick screen(s) when accepted, then the summary`, r.screens === accepted && r.g.summaries === 1 && Math.abs(nPicks(r.g.inv) - accepted) < 1e-9);
}
// hole in one
let r = play(1, 4, false);
check('hole in one, declined: 5 picks ("Pick 1 of 5"), not the whole bag', r.screens === 5 && r.g.summaries === 1 && /Pick 1 of 5/.test(r.g.modals[0].html) && Math.abs(nPicks(r.g.inv) - 5) < 1e-9);
let g = makeGame(scoreReward(1, 4, true)); g.afterHoleOut();
check('hole in one, accepted: every powerup, one of each at pack size', POWERUP_ORDER.every((id) => g.inv[id] === POWERUPS[id].qty) && g.inv.mine === 3);
check('...with a COLLECT screen listing all 7; summary waits for it', g.modals.length === 1 && g.modals[0].buttons.length === 1 && (g.modals[0].html.match(/class="pcard"/g) || []).length === 7 && g.summaries === 0);
g.modals[0].buttons[0].cb();
check('...then continues to the summary once', g.summaries === 1);
// the screen header tells you about the bonus
r = play(3, 4, true);
check('accepted birdie: screens say "Birdie + miniputt bonus" and "Pick 1 of 3"', /Birdie \+ miniputt bonus/.test(r.g.modals[0].html) && /Pick 1 of 3/.test(r.g.modals[0].html));
r = play(4, 4, false);
check('declined par: a single pick screen with no "Pick x of y" header', r.screens === 1 && !/Pick \d of/.test(r.g.modals[0].html));
// inventory accumulates
g = makeGame(scoreReward(1, 3, true)); g.inv = { mine: 2, heal: 1 }; g.afterHoleOut();
check('rewards add to the current bag (2 mines + 3 = 5)', g.inv.mine === 5 && g.inv.heal === 2);
// the game feeds the right inputs into the rules
check('holeOut passes the miniputt-accepted flag to the rules', /scoreReward\(this\.strokes, par, this\.mp\.accepted, this\.weather\.rewards\)/.test(src));
check('the old "sink it in 3 putts" rule is gone (acceptance alone earns the bonus)', !/mp\.success/.test(src) && !/3 putts/.test(src));

console.log(fails ? `\n${fails} FAILED` : '\nall reward checks passed');
process.exit(fails ? 1 : 0);
