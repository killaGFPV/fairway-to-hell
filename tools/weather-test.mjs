// Weather is the difficulty: creatures, club durability and powerup rewards by sky (src/weather.js and where the game applies it).
import { readFileSync } from 'node:fs';
import { WEATHER, WEATHER_IDS, DEFAULT_WEATHER, cleanWeather, weatherOf, clubLimit, scaledPicks, describeWeather } from '../src/weather.js';
import { SKY_PRESETS } from '../src/sky.js';
import { CLUBS } from '../src/physics.js';
import { ClubDurability } from '../src/durability.js';
import { scoreReward } from '../src/rewards.js';
import { difficultyFor, spawnParams, MAX_ALIVE } from '../src/difficulty.js';
import { courseKey, courseInfo } from '../src/records.js';
import { REAL_COURSES } from '../src/realcourses.js';
import { Hub } from '../server/hub.mjs';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

// ---- the table
check('the weathers are the sky presets: choosing a sky chooses the difficulty', JSON.stringify(WEATHER_IDS) === JSON.stringify(Object.keys(SKY_PRESETS)) && WEATHER_IDS.join() === 'clear,cloudy,overcast,hell');
check('Cloudy is the standard round (everything as the course sets it)', DEFAULT_WEATHER === 'cloudy' && WEATHER.cloudy.spawn === 1 && WEATHER.cloudy.wear === 1 && WEATHER.cloudy.rewards === 1);
check('Clear has no creatures at all', WEATHER.clear.spawn === 0);
check('creatures: none < standard < overcast < Hellfire (Hellfire is the most frequent)', WEATHER.clear.spawn < WEATHER.cloudy.spawn && WEATHER.cloudy.spawn < WEATHER.overcast.spawn && WEATHER.overcast.spawn < WEATHER.hell.spawn);
check('clubs last: full on Clear and Cloudy, shorter on Overcast, shortest on Hellfire', WEATHER.clear.wear === 1 && WEATHER.cloudy.wear === 1 && WEATHER.overcast.wear < 1 && WEATHER.hell.wear < WEATHER.overcast.wear);
check('powerup rewards: full on Clear and Cloudy, smaller on Overcast, smallest on Hellfire', WEATHER.clear.rewards === 1 && WEATHER.overcast.rewards < 1 && WEATHER.hell.rewards < WEATHER.overcast.rewards && WEATHER.hell.rewards > 0);
check('every weather has a label and a difficulty name', WEATHER_IDS.every((id) => WEATHER[id].label && WEATHER[id].tier) && WEATHER.hell.label === 'Hellfire' && WEATHER.clear.label === 'Clear');
check('unknown weather falls back to Cloudy (junk, prototype names, nothing)', cleanWeather('storm') === 'cloudy' && cleanWeather(undefined) === 'cloudy' && cleanWeather('__proto__') === 'cloudy' && cleanWeather('hell') === 'hell' && weatherOf('x') === WEATHER.cloudy);
check('the descriptions say what happens', describeWeather('clear') === 'Clear · Relaxed: no creatures, just golf' && /Hellfire · Hellish: creatures 2\.4x as often, clubs last 50% as long, powerup rewards 40%/.test(describeWeather('hell')) && /as the course sets/.test(describeWeather('cloudy')) && /70%/.test(describeWeather('overcast')));

// ---- club durability: fewer hits for every club, fewer again in hard weather
const OLD = { DR: 10, '3W': 12, '5I': 14, '7I': 16, '9I': 18, PW: 20, SW: 22 };
check('every full club survives about a fifth fewer creature hits than before', CLUBS.filter((c) => !c.putter).every((c) => c.dur <= OLD[c.id] * 0.82 && c.dur >= OLD[c.id] * 0.7), CLUBS.filter((c) => !c.putter).map((c) => `${c.id} ${OLD[c.id]}->${c.dur}`).join(' '));
check('longer clubs still break sooner than wedges (the order is kept)', CLUBS.filter((c) => !c.putter).every((c, i, a) => i === 0 || a[i - 1].dur <= c.dur));
const table = (w) => CLUBS.filter((c) => !c.putter).map((c) => clubLimit(c, WEATHER[w].wear));
check('standard weather: the base numbers (8 to 17 hits)', table('cloudy').join() === '8,9,11,12,14,15,17' && table('clear').join() === table('cloudy').join());
check('Overcast: three quarters of that', table('overcast').join() === '6,7,8,9,11,11,13', table('overcast').join());
check('Hellfire: half of it (a driver lasts 4 hits)', table('hell').join() === '4,5,6,6,7,8,9', table('hell').join());
check('a club always lasts at least 3 hits, and the putter never breaks', clubLimit({ dur: 4 }, 0.1) === 3 && clubLimit(CLUBS.at(-1), 0.5) === Infinity);
const hellD = new ClubDurability(); hellD.scale = WEATHER.hell.wear;
const ev = []; for (let i = 0; i < 4; i++) ev.push(hellD.hit(CLUBS[0], 1));
check('in Hellfire the driver warns after one hit and breaks on the fourth', ev[0].event === 'warn' && ev[0].left === 3 && ev[3].event === 'break' && hellD.isBroken(0), ev.map((e) => e.event).join());
const cloudD = new ClubDurability(); const ev2 = []; for (let i = 0; i < 8; i++) ev2.push(cloudD.hit(CLUBS[0], 1));
check('...while on Cloudy it takes eight', ev2.slice(0, 7).every((e) => e.event !== 'break') && ev2[7].event === 'break');
check('the weather\'s scale survives a new round\'s reset of the wear (the game sets it at the start of each round)', (() => { const d = new ClubDurability(); d.scale = 0.5; d.hit(CLUBS[0], 2); d.reset(); return d.scale === 0.5 && Object.keys(d.wear).length === 0; })());
check('the last full club still never breaks in any weather ("held together with tape")', (() => { const d = new ClubDurability(); d.scale = 0.5; for (const c of CLUBS.slice(1, 7)) d.broken.add(c.id); for (let i = 0; i < 30; i++) d.hit(CLUBS[0], 1); return !d.isBroken(0); })());

// ---- rewards
const picks = (strokes, par, acc, w) => scoreReward(strokes, par, acc, WEATHER[w].rewards).picks;
const row = (w) => [5, 4, 3, 2, 1].map((s) => picks(s, 4, false, w));        // bogey par birdie eagle (par 4: 5,4,3,2) and an ace
check('Cloudy and Clear pay what they always did: par 1, birdie 2, eagle 3, ace 5', row('cloudy').join() === '0,1,2,3,5' && row('clear').join() === row('cloudy').join(), row('cloudy').join());
check('Overcast pays less (par 1, birdie 1, eagle 2, ace 4)', row('overcast').join() === '0,1,1,2,4', row('overcast').join());
check('Hellfire pays least: par nothing, birdie 1, eagle 1, ace 2', row('hell').join() === '0,0,1,1,2', row('hell').join());
check('...a bogey or worse never pays, in any weather', WEATHER_IDS.every((w) => picks(5, 4, false, w) === 0 && picks(8, 4, false, w) === 0));
check('the miniputt bonus is still +1 on top (so a Hellfire par with the miniputt earns 1), and double bogeys earn nothing', scoreReward(4, 4, true, 0.4).picks === 1 && scoreReward(3, 4, true, 0.4).picks === 2 && scoreReward(6, 4, true, 0.4).picks === 0);
check('an ace with the miniputt is still every powerup, whatever the weather', WEATHER_IDS.every((w) => scoreReward(1, 3, true, WEATHER[w].rewards).all === true));
check('no weather pays more than the one before it, for any score', [1, 2, 3, 4, 5, 6].every((s) => picks(s, 4, false, 'cloudy') >= picks(s, 4, false, 'overcast') && picks(s, 4, false, 'overcast') >= picks(s, 4, false, 'hell')));
const round = (w) => [4, 3, 5, 4, 4, 3, 4, 5, 4].reduce((a, par, i) => a + picks(par + (i % 3 === 0 ? -1 : i % 3 === 1 ? 0 : 1), par, false, w), 0);
check('over a typical round (birdie, par, bogey, repeated) Hellfire earns well under half of the standard powerups', round('hell') <= round('cloudy') * 0.5 && round('overcast') < round('cloudy') && round('hell') < round('overcast'), `${round('cloudy')} / ${round('overcast')} / ${round('hell')}`);
check('the default (no weather given) is the old reward table', [5, 4, 3, 2, 1].map((s) => scoreReward(s, 4, false).picks).join() === '0,1,2,3,5' && scaledPicks(3, 1) === 3 && scaledPicks(1, 0.4) === 0 && scaledPicks(-2, 1) === 0);

// ---- creatures: the weather multiplies the course's density; pacing stays bounded
const sp = (hole, rate) => spawnParams(difficultyFor(hole), rate);
check('on the first hole Hellfire sends creatures at least twice as often as the standard round', sp(0, 2.4).interval < sp(0, 1).interval / 2 && sp(0, 2.4).firstDelay < sp(0, 1).firstDelay / 2, `${sp(0, 1).interval.toFixed(0)} s -> ${sp(0, 2.4).interval.toFixed(1)} s`);
check('Overcast sits between', sp(8, 1).interval > sp(8, 1.6).interval && sp(8, 1.6).interval > sp(8, 2.4).interval && sp(8, 1).maxAlive < sp(8, 1.6).maxAlive && sp(8, 1.6).maxAlive < sp(8, 2.4).maxAlive);
const worst = spawnParams(1, 2.4 * 1.6);
check('however hot it gets, at most 30 creatures at once and never faster than one every 1.8 s', worst.maxAlive === MAX_ALIVE && MAX_ALIVE === 30 && worst.interval >= 1.8 - 1e-9 && sp(17, 99).interval >= 1.8 - 1e-9, `${worst.maxAlive} alive, every ${worst.interval.toFixed(1)} s`);
check('the standard round is paced as before (hole 1: every 24 s, 2 alive; hole 18: every 6.2 s, 18 alive)', Math.abs(sp(0, 1).interval - 24) < 1e-9 && sp(0, 1).maxAlive === 2 && Math.abs(sp(17, 1).interval - 6.2) < 1e-9 && sp(17, 1).maxAlive === 18);

// ---- the game applies it (real methods from main.js against stubs)
const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const extract = (name) => { const m = new RegExp(`\\n  ${name}\\(([^)]*)\\) \\{`).exec(src); let i = m.index + m[0].length, d = 1; while (d > 0) { const ch = src[i++]; if (ch === '{') d++; else if (ch === '}') d--; } return src.slice(m.index + 1, i); };
const m = new Function(`return ({\n${extract('applyWeatherRules')}\n});`)();
const game = (sky) => Object.assign(Object.create(m), { skyId: sky, weather: weatherOf(sky), enemies: { rate: 1, paused: false }, dur: { scale: 1 } });
let g = game('clear'); g.applyWeatherRules({ enemyRate: 1 });
check('Clear: spawning is paused for the whole round', g.enemies.paused === true && g.dur.scale === 1);
g = game('cloudy'); g.applyWeatherRules({ enemyRate: 1.6 });
check('Cloudy: the course\'s own density (Hellish 1.6), clubs at full life, spawning on', g.enemies.rate === 1.6 && g.enemies.paused === false && g.dur.scale === 1);
g = game('overcast'); g.applyWeatherRules({ enemyRate: 1 });
check('Overcast: 1.6x creatures, clubs at 75%', g.enemies.rate === 1.6 && g.dur.scale === 0.75 && g.enemies.paused === false);
g = game('hell'); g.applyWeatherRules({ enemyRate: 1.6 });
check('Hellfire on a Hellish course: 2.4 x 1.6 = 3.84x creatures, clubs at 50%', Math.abs(g.enemies.rate - 3.84) < 1e-9 && g.dur.scale === 0.5 && g.enemies.paused === false);
g = game('cloudy'); g.applyWeatherRules({}, { creatures: false });
check('a multiplayer room with creatures off pauses spawning in any weather, and a course without a density counts as 1', g.enemies.paused === true && g.enemies.rate === 1);
g = game('hell'); g.applyWeatherRules({ enemyRate: 0.5 });
check('a Calm course (0.5) in Hellfire is still gentler than a Normal one in Hellfire', Math.abs(g.enemies.rate - 1.2) < 1e-9);
check('the round start, the multiplayer start, the reward, the club display and the records all use the weather', /this\.applyWeatherRules\(this\.course\)/.test(src) && /this\.applyWeatherRules\(course, \{ creatures: room\.opts\?\.creatures !== false \}\)/.test(src) && /scoreReward\([^)]*this\.weather\.rewards\)/.test(src) && /setClubHealth\([^\n]*this\.dur\.scale\)/.test(src) && /courseInfo\(this\.course, this\.skyId\)/.test(src));
check('a multiplayer room\'s weather does not overwrite the player\'s saved sky', /applySky\(cleanWeather\(room\.opts\?\.weather\), false\)/.test(src) && /applySky\(id, persist = true\)/.test(src) && /if \(persist\) localStorage\.setItem\('fth_sky'/.test(src));
check('the title screen explains the weather as the difficulty', /sets the difficulty/.test(src) && /id="wxnote"/.test(src) && /describeWeather\(id\)/.test(src));

// ---- leaderboards: a board per weather, the standard round keeps its keys
const course = REAL_COURSES[0].course;
const keys = WEATHER_IDS.map((w) => courseKey(course, w));
check('each weather has its own board key; Cloudy is the key a course always had (no weather argument = Cloudy)', new Set(keys).size === 4 && courseKey(course) === courseKey(course, 'cloudy') && courseKey(course, 'nonsense') === courseKey(course, 'cloudy'));
check('the board name says the weather unless it is the standard one', courseInfo(course).name === course.name && courseInfo(course, 'hell').name === `${course.name} · Hellfire` && courseInfo(course, 'clear').name.endsWith('· Clear') && courseInfo(course, 'hell').key === keys[3]);
check('boards of different weathers never mix: a Clear round is not on the Hellfire board', courseInfo(course, 'clear').key !== courseInfo(course, 'hell').key);

// ---- multiplayer: the host\'s weather, validated by the server
const hub = new Hub({});
check('a room carries a weather, defaulting to Cloudy, junk dropped', hub.validOpts({}).weather === 'cloudy' && hub.validOpts({ weather: 'hell' }).weather === 'hell' && hub.validOpts({ weather: 'tornado' }).weather === 'cloudy' && hub.validOpts({ creatures: false, public: false, weather: 'clear' }).creatures === false);
check('changing a room\'s options keeps the other ones (the weather can be set on its own)', JSON.stringify(hub.validOpts({ ...{ creatures: true, public: true, weather: 'overcast' }, ...{ weather: 'hell' } })) === JSON.stringify({ creatures: true, public: true, weather: 'hell' }));

console.log(fails ? `\n${fails} FAILED` : '\nall weather checks passed');
process.exit(fails ? 1 : 0);
