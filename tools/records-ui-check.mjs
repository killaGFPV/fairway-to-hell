// Records in the real game: enter a name, finish a round, see it on the leaderboards (this device and a throwaway online server).
//   node tools/records-ui-check.mjs [width height]      (a small size, e.g. 844 390, runs it as a touch phone)
// Needs the dev server on :5173 (npm run dev) and Edge/Chrome. The online boards are a private server started here: nothing real is touched.
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.mjs';
import { launch } from './browser.mjs';

const W = +process.argv[2] || 1280, H = +process.argv[3] || 720;
const phone = Math.min(W, H) < 600;
mkdirSync('shots', { recursive: true });
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const dir = mkdtempSync(join(tmpdir(), 'fth-recui-'));
const app = createApp({ recordsFile: join(dir, 'records.json') });
const srv = createServer((q, s) => app.handle(q, s));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;

const b = await launch(`http://127.0.0.1:5173/?q=low&server=127.0.0.1:${port}`, { width: W, height: H });
if (phone) {
  await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await b.send('Page.reload');
}
await b.waitFor('window.__game && window.__game.state === "title"', 120000);

const touch = (type, pts) => b.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
const rect = (sel) => b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, shown: r.width > 0 && getComputedStyle(e).display !== 'none' }; })()`);
/** Press something: a finger on a phone, a click on a desktop. */
const press = async (sel) => {
  await b.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`);
  if (!phone) { await b.eval(`document.querySelector(${JSON.stringify(sel)}).click()`); await b.sleep(250); return; }
  const r = await rect(sel);
  await touch('touchStart', [[(r.l + r.r) / 2, (r.t + r.b) / 2]]); await b.sleep(50); await touch('touchEnd', []); await b.sleep(300);
};
const btn = (text) => b.eval(`(() => { const x = [...document.querySelectorAll('#modalCard button, #ovCard button')].find((e) => e.textContent.includes(${JSON.stringify(text)})); if (x) x.setAttribute('data-t', 'x'); return !!x; })()`);
const pressText = async (text) => { if (!(await btn(text))) throw new Error('no button ' + text); await press('[data-t="x"]'); await b.eval(`document.querySelector('[data-t="x"]')?.removeAttribute('data-t')`); };
const text = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const waitText = (sel, re, ms = 30000) => b.waitFor(`new RegExp(${JSON.stringify(re)}).test(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '')`, ms);
const fits = async (sel) => { const r = await rect(sel); return r && r.l >= -1 && r.r <= W + 1 && r.t >= -1 && r.b <= H + 1; };
const noSideScroll = (sel) => b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e.scrollWidth <= e.clientWidth + 1; })()`);
/** Type into a field: focus it, send the text, and if the page did not take it (a slow device), set it the way a keyboard would end up doing. */
const typeInto = async (sel, text) => {
  await b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); e.focus(); e.select?.(); })()`);
  await b.sleep(300);
  await b.send('Input.insertText', { text });
  await b.sleep(250);
  if ((await b.eval(`document.querySelector(${JSON.stringify(sel)}).value`)) !== text) {
    await b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await b.sleep(250);
  }
};
/** Play out a whole round without playing it: the card, score, time and powerups as the game would hold them. */
const finishRound = (id, { score = 900, time = 3000, powerups = 2, kills = 5, delta = 0 } = {}) => b.eval(`(async () => {
  const m = await import('/src/realcourses.js'); const g = __game;
  g.course = m.REAL_COURSES.find((r) => r.id === ${JSON.stringify(id)}).course; g.vs = null;
  g.card = g.course.holes.map((h, i) => ({ par: h.par, strokes: h.par + (i === 0 ? ${delta} : 0) }));
  g.score = ${score}; g.roundTime = ${time}; g.powerupsUsed = ${powerups}; g.kills = ${kills}; g.holeIndex = 17;
  g.showFinal();
  return true; })()`);

// ---- the name
check('the title screen has a name box', (await rect('#titleName'))?.shown, phone ? 'phone' : 'desktop');
check('...visible without scrolling', await fits('#titleName'));
await typeInto('#titleName', 'Tester');
check('typing a name saves it', (await b.eval('localStorage.getItem("fth_name")')) === 'Tester');
check('...and typing letters there does not trigger game hotkeys (R opens Records, G the golfer)', !(await b.eval('document.getElementById("ov") && !document.getElementById("ov").classList.contains("hidden")')) && !(await b.eval('__game.customizing')));

// ---- the records screen, empty
await pressText('RECORDS');
await waitText('#ovCard', 'RECORDS');
const chips = await b.eval('[...document.querySelectorAll("#recCourses .chip")].map((c) => c.textContent)');
check('Records lists the eight real courses (the four Brisbane ones and the four famous ones)', ['Royal Queensland', 'Brisbane GC', 'Nudgee', 'Pacific', 'Old Course', 'Augusta', 'Pebble Beach', 'Sawgrass'].every((n) => chips.includes(n)), chips.join(', '));
await b.sleep(800);
check('with nothing recorded it says so', /No rounds recorded/.test(await text('#recBody')));
check('the Records screen has a name box showing the saved name', (await b.eval('document.getElementById("recName").value')) === 'Tester');
check('the Records screen fits the screen without sideways scroll', await fits('#ovCard') && await noSideScroll('#ovCard'));
await pressText('BACK');
check('Back returns to the title screen', await b.eval('!document.getElementById("modal").classList.contains("hidden") && !!document.getElementById("titleName")'));

// ---- weather is the difficulty (title screen)
check('the title screen calls the sky "Weather" and says it sets the difficulty, with what the current one does', /weather/i.test(await text('#modalCard')) && /sets the difficulty/i.test(await text('#modalCard')) && /Cloudy · Normal/.test(await text('#wxnote')), await text('#wxnote'));
await press('#sopts [data-s="hell"]');
check('choosing Hellfire explains it (creatures 2.4x, clubs last 50%, rewards 40%) and sets the sky', /Hellfire · Hellish: creatures 2.4x as often, clubs last 50% as long, powerup rewards 40%/.test(await text('#wxnote')) && (await b.eval('__game.skyId')) === 'hell' && (await b.eval('localStorage.getItem("fth_sky")')) === 'hell');
await press('#sopts [data-s="clear"]');
check('Clear says no creatures', /no creatures, just golf/.test(await text('#wxnote')));
await press('#sopts [data-s="cloudy"]');
check('and back to the standard round', /Cloudy · Normal/.test(await text('#wxnote')) && (await b.eval('__game.skyId')) === 'cloudy');

// ---- the numbers a record is made of
const used = await b.eval(`(() => { const g = __game; g.inv = { heal: 2, mine: 1, storm: 1, mulligan: 1 }; g.powerupsUsed = 0; g.state = 'aim'; g.lastShot = null; g.hp = 50;
  g.usePowerup('heal'); g.usePowerup('mine'); g.usePowerup('storm'); g.usePowerup('mulligan'); g.storm.stop(); g.mines.clear(); g.state = 'title';
  return [g.powerupsUsed, g.inv.heal, g.inv.mine, g.inv.storm, g.inv.mulligan]; })()`);
check('powerups used are counted when spent (heal, mine, storm), and a refused one (mulligan with nothing to undo) is not', JSON.stringify(used) === '[3,1,0,0,1]', used.join(','));

// ---- a finished round on a real course
await finishRound('augusta', { score: 900, time: 3000, powerups: 2, kills: 5 });
await b.sleep(400);
check('the round-complete screen shows time and powerups used', /50:00/.test(await text('#modalCard')) && /2 powerups used/.test(await text('#modalCard')), (await text('#modalCard')).replace(/\s+/g, ' ').slice(0, 120));
check('...records the round under the saved name', /First round on Augusta National recorded as Tester/.test(await text('#recNote')), await text('#recNote'));
await waitText('#recNote', 'Online ranks', 30000);
check('...and posts it online, showing the ranks', /Strokes #1.*Points #1.*Time #1.*Powerups #1/.test(await text('#recNote')), (await text('#recNote')).replace(/\s+/g, ' '));
check('...with a LEADERBOARD button', await btn('LEADERBOARD'));
await b.shot(`shots/r-final-${W}x${H}.png`);
check('the server really holds the round', app.records.get(app.records.list()[0].key).boards.strokes[0].name === 'Tester');
await pressText('LEADERBOARD');
await waitText('#ovCard', 'Tester');
check('the leaderboard opens on that course with the golfer on it', /Augusta National/.test(await text('#ovCard')) && /Tester/.test(await text('#recBody')) && /72/.test(await text('#recBody')), (await text('#recBody')).replace(/\s+/g, ' ').slice(0, 100));
check('...highlighting the player\'s own row', (await b.eval('document.querySelectorAll("#recBody tr.me").length')) === 1);
await b.shot(`shots/r-board-${W}x${H}.png`);
for (const [id, re] of [['points', '900'], ['time', '50:00'], ['powerups', '2']]) {
  await press(`[data-board="${id}"]`);
  check(`the ${id} board shows the round`, new RegExp(re).test(await text('#recBody')), (await text('#recBody')).replace(/\s+/g, ' ').slice(0, 80));
}
await press('[data-board="holes"]');
check('the Holes board shows all 18 holes with the best score on each and who holds it', (await b.eval('document.querySelectorAll("#recBody tr").length')) === 19 && /Tea Olive/.test(await text('#recBody')) && /Tester/.test(await text('#recBody')));
check('...at a readable size without sideways scroll', await noSideScroll('#ovCard') && await noSideScroll('#recBody'));
await press('[data-scope="device"]');
await press('[data-board="strokes"]');
await b.sleep(300);
check('this device\'s board has it too', /Tester/.test(await text('#recBody')) && /72/.test(await text('#recBody')));
await press('[data-key="' + (await b.eval('__game.records.courses()[0].key')) + '"]');
await pressText('BACK');
check('Back from the round-complete leaderboard returns to the round summary', /YOU SURVIVED/.test(await text('#modalCard')) && await b.eval('document.getElementById("ov").classList.contains("hidden")'));

// ---- a better round, and the personal best message
await finishRound('augusta', { score: 1100, time: 2400, powerups: 0, kills: 9, delta: -1 });
await b.sleep(300);
check('a better round announces the personal bests', /New personal best/.test(await text('#recNote')) && /fewest strokes/.test(await text('#recNote')), await text('#recNote'));
await waitText('#recNote', 'Online ranks');

// ---- weather is the difficulty: each weather has its own boards
await b.eval('__game.applySky("hell")');
await finishRound('sawgrass', { score: 700, time: 3300, powerups: 1, kills: 12 });
await b.sleep(300);
check('a round played in Hellfire is recorded on the Hellfire board (the course name says so)', /Sawgrass.*Hellfire/.test(await text('#recNote')) && /recorded as Tester/.test(await text('#recNote')), await text('#recNote'));
await waitText('#recNote', 'Online ranks');
await pressText('LEADERBOARD');
await waitText('#ovCard', 'Tester');
check('its leaderboard opens on the weather it was played in, with the golfer on it', (await text('#recWeather .chip.sel')) === 'Hellfire' && /Tester/.test(await text('#recBody')), await text('#recWeather .chip.sel'));
check('the Records screen has a chip for every weather', (await b.eval('document.querySelectorAll("#recWeather .chip").length')) === 4);
await press('[data-wx="cloudy"]');
await b.sleep(900);
check('the same course on Cloudy has no rounds: each weather has its own boards', /No rounds recorded/.test(await text('#recBody')), (await text('#recBody')).replace(/\s+/g, ' ').slice(0, 70));
await press('[data-wx="clear"]');
await b.sleep(900);
check('...nor on Clear', /No rounds recorded/.test(await text('#recBody')));
await press('[data-wx="hell"]');
await b.sleep(900);
check('and back on Hellfire the round is there', /Tester/.test(await text('#recBody')) && /700|3/.test(await text('#recBody')));
await pressText('BACK');
await b.eval('__game.applySky("cloudy")');

// ---- no name yet: ask for it
await b.eval('localStorage.removeItem("fth_name")');
await finishRound('pebble', { score: 500, time: 4000, powerups: 4 });
await b.sleep(300);
check('with no name saved the round-complete screen asks for one', !!(await rect('#finalName'))?.shown && /SAVE SCORE/.test(await text('#modalCard')) && /SKIP/.test(await text('#modalCard')));
check('...and nothing is recorded yet', !(await b.eval('!!__game.records.get(' + JSON.stringify(await b.eval('(async () => { const m = await import("/src/records.js"); const r = await import("/src/realcourses.js"); return m.courseKey(r.REAL_COURSES.find((c) => c.id === "pebble").course); })()')) + ')')));
await b.shot(`shots/r-name-${W}x${H}.png`);
await pressText('SAVE SCORE');
check('saving with an empty name asks again', !!(await rect('#finalName'))?.shown);
await typeInto('#finalName', 'Newbie');
await pressText('SAVE SCORE');
await b.sleep(400);
check('a name saves the score and shows the usual summary', (await b.eval('localStorage.getItem("fth_name")')) === 'Newbie' && /recorded as Newbie/.test(await text('#recNote')), await text('#recNote'));
await waitText('#recNote', 'Online ranks');
await b.eval('localStorage.removeItem("fth_name")');
await finishRound('sawgrass', {});
await b.sleep(200);
await pressText('SKIP');
check('SKIP leaves the round unsaved, and says so', /not saved to the leaderboards/.test(await text('#modalCard')) && !(await btn('LEADERBOARD')));
check('...and the name stays unset', (await b.eval('localStorage.getItem("fth_name")')) === null);

// ---- random courses have no leaderboard
await b.eval('(() => { const g = __game; g.course = g.randomDefaultCourse(); g.card = g.course.holes.map((h) => ({ par: h.par, strokes: h.par })); g.showFinal(); })()');
await b.sleep(200);
check('a random course says it has no leaderboard and records nothing', /no leaderboard/.test(await text('#modalCard')) && !(await b.eval('!!document.getElementById("recNote")')));

// ---- the round clock counts play only
await b.eval('__game.course = __game.randomDefaultCourse(); __game.startRun()');
await b.waitFor('__game.state === "intro"', 120000);
const c0 = await b.eval('__game.roundTime');
await b.sleep(1500);
check('the fly-over does not count toward the round time', (await b.eval('__game.roundTime')) - c0 < 0.05, `${c0} -> ${await b.eval('__game.roundTime')}`);
await b.eval('__game.beginAim()');
const c1 = await b.eval('__game.roundTime');
const w0 = Date.now();
await b.waitFor(`__game.roundTime > ${c1 + 1}`, 90000).catch(() => {});             // (a slow test machine draws few frames: wait for the clock, then compare it with the real time that passed)
const c2 = await b.eval('__game.roundTime'), wall = (Date.now() - w0) / 1000;
check('time counts while aiming, in real seconds', c2 - c1 >= 1 && c2 - c1 <= wall + 1.5, `+${(c2 - c1).toFixed(1)} s counted in ${wall.toFixed(1)} s`);
await b.eval('__game.pause(true)');
const c3 = await b.eval('__game.roundTime');
await b.sleep(1500);
check('...but not while the game is paused', (await b.eval('__game.roundTime')) - c3 < 0.05);
await b.eval('__game.pause(false); __game.showTitle()');
await b.sleep(300);

// ---- the library and the editor
await b.eval('localStorage.setItem("fth_name", "Newbie")');
await pressText('COURSES');
await waitText('#ovCard', 'Real courses');
check('the library opens on the Real courses tab with the eight real courses (Brisbane first, credited to OpenStreetMap)', (await b.eval('document.querySelectorAll("#ovList .ov-row").length')) === 8 && /Royal Queensland/.test(await text('#ovList')) && /OpenStreetMap/.test(await text('#ovList')) && /Old Course/.test(await text('#ovList')) && /7,\d{3} yd/.test(await text("#ovList")) && /6,\d{3} m/.test(await text("#ovList")), (await text('#ovList')).replace(/\s+/g, ' ').slice(0, 90));
await b.shot(`shots/r-library-${W}x${H}.png`);
const augRow = 1 + (await b.eval('[...document.querySelectorAll("#ovList .ov-row")].findIndex((r) => /Augusta/.test(r.textContent))'));
check('each can be played, edited, used or opened on its leaderboard', await b.eval('[...document.querySelectorAll("#ovList .ov-row")[' + (augRow - 1) + '].querySelectorAll("button")].map((x) => x.textContent).join(",")').then((s) => /PLAY/.test(s) && /EDIT/.test(s) && /USE/.test(s) && /🏆/.test(s)), '');
await b.eval('document.querySelectorAll("#ovList .ov-row")[' + (augRow - 1) + '].querySelector("[data-act=rec]").scrollIntoView({block:"center"})');
await press(`#ovList .ov-row:nth-child(${augRow}) [data-act="rec"]`);
await waitText('#ovCard', 'RECORDS');
check('the 🏆 button opens that course\'s records', /Augusta National/.test(await text('#ovCard')));
await pressText('BACK');
await waitText('#ovCard', 'COURSE LIBRARY');
check('...and Back returns to the library', /COURSE LIBRARY/.test(await text('#ovCard')));
await press(`#ovList .ov-row:nth-child(${augRow}) [data-act="use"]`);
await b.sleep(300);
check('USE selects the real course for the next round', /Augusta National/.test(await text('#modalCard')) && /18 holes/.test(await text('#modalCard')), (await text('#modalCard')).replace(/\s+/g, ' ').slice(0, 100));
await b.eval('__game.openEditor()');
await b.sleep(900);
check('the editor shows the course\'s leaderboard key, matching the real course', /Same as Augusta/.test(await text('#edStats')) && /[0-9a-f]{8}/.test(await text('#edStats')), (await text('#edStats')).replace(/\s+/g, ' ').slice(-90));
check('the editor shows the real course\'s speeds on its Greens and Fairways sliders (Augusta: fast greens)', (await b.eval('+document.getElementById("edGreens").value')) === 8.7 && /fast/.test(await text('#vGreens')) && /medium/.test(await text('#vFair')), (await text('#vGreens')) + ' / ' + (await text('#vFair')));
await b.eval('(() => { const s = document.getElementById("edGreens"); s.value = "9.4"; s.dispatchEvent(new Event("input", { bubbles: true })); })()');
await b.sleep(600);
check('moving the Greens slider changes the course and its leaderboard (a new course)', (await b.eval('__game.editor.course.greens')) === 9.4 && /Edited from Augusta/.test(await text('#edStats')), await text('#vGreens'));
await b.eval('(() => { const s = document.getElementById("edGreens"); s.value = "8.7"; s.dispatchEvent(new Event("input", { bubbles: true })); })()');
await b.sleep(600);
check('...and putting it back makes it the real course again', /Same as Augusta/.test(await text('#edStats')));
await b.eval('(() => { const e = __game.editor; e.hole.length -= 10; e.changed(); })()');
await b.sleep(500);
check('...and says so once a hole is edited (a new course with its own boards)', /Edited from Augusta/.test(await text('#edStats')), (await text('#edStats')).replace(/\s+/g, ' ').slice(-90));
await b.shot(`shots/r-editor-${W}x${H}.png`);

console.log('console errors:', b.logs.filter((l) => !/PCFSoftShadowMap|Blender trees not available/.test(l)));
console.log(fails ? `\n${fails} FAILED` : '\nall records UI checks passed');
await b.close();
app.close(); srv.close(); rmSync(dir, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
