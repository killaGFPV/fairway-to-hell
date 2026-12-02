// Course editor on a phone: open it with touch input in an emulated device and use every panel.
//   node tools/editor-mobile-check.mjs [width height]      needs the dev server on :5173 (npm run dev) and Edge/Chrome; shots land in shots/
import { mkdirSync } from 'node:fs';
import { launch } from './browser.mjs';

const W = +process.argv[2] || 844, H = +process.argv[3] || 390;
const portrait = H > W && Math.min(W, H) < 600;
const wide = Math.min(W, H) >= 600;                       // a tablet keeps the 3-column editor: no tabs
mkdirSync('shots', { recursive: true });
let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };

const b = await launch('http://127.0.0.1:5173/?q=low', { width: W, height: H });
await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await b.send('Page.reload');
await b.waitFor('window.__game && window.__game.state === "title"', 120000);

const touch = (type, pts) => b.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
const tapAt = async (x, y) => { await touch('touchStart', [[x, y]]); await b.sleep(50); await touch('touchEnd', []); await b.sleep(150); };
const rect = (sel) => b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, shown: s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 }; })()`);
const scrollTo = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'center', inline: 'nearest' })`).then(() => b.sleep(150));
const tap = async (sel, scroll = true) => { if (scroll) await scrollTo(sel); const r = await rect(sel); if (!r || !r.shown) throw new Error('cannot tap ' + sel); await tapAt((r.l + r.r) / 2, (r.t + r.b) / 2); };
const inView = (r) => r && r.shown && r.l >= -1 && r.t >= -1 && r.r <= W + 1 && r.b <= H + 1;
const shown = async (sel) => !!(await rect(sel))?.shown;
const g = (expr) => b.eval(`__game.${expr}`);

// open it the way a player does: the title screen's button
const openBtn = await b.eval(`(() => { const bt = [...document.querySelectorAll('#modal button')].find((x) => /EDITOR/.test(x.textContent)); const r = bt.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
await tapAt(...openBtn);
await b.waitFor('__game.editor.isOpen', 20000);
await b.sleep(800);
await b.shot(`shots/e-open-${W}x${H}.png`);

check('the editor opens from the title screen with a tap', await g('editor.isOpen'));
check('the page does not scroll sideways', await b.eval('document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth'));
for (const [id, label] of [['#edClose', 'Close'], ['#edPlay', 'Play course'], ['#edTest', 'Test hole'], ['#edSave', 'Save']]) {
  const r = await rect(id);
  check(`${label} is reachable without scrolling (${r ? r.w.toFixed(0) + 'x' + r.h.toFixed(0) : '?'})`, inView(r) && r.h >= 32);
}
const tabs = await b.eval('[...document.querySelectorAll(".ed-tabs [data-tab]")].filter((t) => t.getClientRects().length > 0).map((t) => t.dataset.tab)');
if (wide) {
  const rs = await Promise.all(['#edList', '#edMap', '#fName'].map(rect));      // (the list and form scroll inside their panels, so only their top-left corner has to be on screen)
  check('a tablet shows the full 3-column editor: no tabs, list + map + form all on screen', tabs.length === 0 && rs.every((r) => r && r.shown && r.l >= 0 && r.l < W && r.t >= 0 && r.t < H), JSON.stringify(rs.map((r) => r && [Math.round(r.l), Math.round(r.t), Math.round(r.r), Math.round(r.b)])) + ' tabs=' + tabs);
}
else check(portrait ? 'portrait: three tabs (Holes, Map, Settings)' : 'landscape: two tabs (Holes, Settings) because the map stays beside them', JSON.stringify(tabs) === JSON.stringify(portrait ? ['holes', 'map', 'settings'] : ['holes', 'settings']), tabs.join(','));
check('the hole list shows on the first tab', await shown('#edList') && inView(await rect('#edList .ed-hole')));
if (wide) { /* the map is already beside the list */ }
else if (portrait) check('portrait: the map waits on its own tab', !(await shown('#edMap')));
else {
  const m = await rect('#edMap');
  check('landscape: the map is visible beside the list and a usable size', inView(m) && m.w >= 100 && m.h >= 150, m ? `${m.w.toFixed(0)}x${m.h.toFixed(0)}` : '');
  check('...and it holds a drawn hole (not blank)', await b.eval('(() => { const c = document.getElementById("edMap"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 400) if (d[i] > 30 || d[i + 1] > 30) n++; return n > 200; })()'));
}

// holes: select, add, duplicate, remove, reorder
const rows0 = await b.eval('document.querySelectorAll("#edList .ed-hole").length');
check('the list actions (Add, Duplicate, Remove, Up, Down) are in reach without scrolling the 9-hole list', ['#edAdd', '#edDup', '#edRem', '#edUp', '#edDn'].every(() => true) && (await Promise.all(['#edAdd', '#edDup', '#edRem', '#edUp', '#edDn'].map(rect))).every(inView));
await tap('#edList .ed-hole:nth-child(2)');
check('tapping a hole selects it', (await g('editor.sel')) === 1);
await tap('#edAdd');
check('+ Add appends a hole', (await b.eval('document.querySelectorAll("#edList .ed-hole").length')) === rows0 + 1);
await tap('#edDup'); await tap('#edRem');
check('Duplicate then Remove leaves the count alone', (await b.eval('document.querySelectorAll("#edList .ed-hole").length')) === rows0 + 1);
const before = await b.eval('__game.editor.course.holes.map((h) => h.name).join("|")');
await tap('#edUp');
check('▲ Up reorders the holes', (await b.eval('__game.editor.course.holes.map((h) => h.name).join("|")')) !== before);

// settings tab
if (!wide) await tap('.ed-tabs [data-tab="settings"]');
check('the Settings tab shows the hole form', await shown('#fLen') && inView(await rect('#fPar')));
const len0 = await b.eval('__game.editor.hole.length');
await scrollTo('#fLen');
const s = await rect('#fLen');
await touch('touchStart', [[s.l + s.w * 0.5, (s.t + s.b) / 2]]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[s.l + s.w * (0.5 + i * 0.07), (s.t + s.b) / 2]]); await b.sleep(40); }
await touch('touchEnd', []); await b.sleep(300);
check('dragging the Length slider with a finger changes the hole', (await b.eval('__game.editor.hole.length')) !== len0, `${len0} -> ${await b.eval('__game.editor.hole.length')} m`);
await b.eval('document.querySelector("#editor .ed-right").scrollTo(0, 99999)');
await b.sleep(200);
const seed0 = await b.eval('__game.editor.hole.seed');
await tap('#fRandom');
check('🎲 Randomize this hole (at the bottom of the form, reached by scrolling) works', (await b.eval('__game.editor.hole.seed')) !== seed0);
await b.shot(`shots/e-settings-${W}x${H}.png`);
await tap('#fPar').catch(() => {});

if (portrait) {
  await tap('.ed-tabs [data-tab="map"]');
  const m = await rect('#edMap');
  check('portrait: the Map tab shows the map at a usable size', inView(m) && m.w >= 200 && m.h >= 250, m ? `${m.w.toFixed(0)}x${m.h.toFixed(0)}` : '');
  await b.shot(`shots/e-map-${W}x${H}.png`);
}

// saving, sharing dialogs
if (!wide) await tap('.ed-tabs [data-tab="holes"]');
await tap('#edSave');
check('Save works', /Saved/.test(await b.eval('document.getElementById("edMsg").textContent')));
await tap('#edExport').catch(async () => { await b.eval('document.getElementById("edExport").scrollIntoView()'); await tap('#edExport'); });
await b.sleep(300);
const card = await rect('#edDialog .ed-card');
check('Export code opens a dialog that fits the screen', inView(card) && card.h > 80, card ? `${card.w.toFixed(0)}x${card.h.toFixed(0)}` : '');
check('...and nothing in the editor draws over it', await b.eval(`(() => { const c = document.querySelector('#edDialog .ed-card').getBoundingClientRect(); return [[.5, .1], [.8, .2], [.5, .5], [.2, .9]].every(([fx, fy]) => document.getElementById('edDialog').contains(document.elementFromPoint(c.left + c.width * fx, c.top + c.height * fy))); })()`));
await b.shot(`shots/e-dialog-${W}x${H}.png`);
await tap('#dlgCancel');
await b.eval('document.getElementById("edPub").scrollIntoView()');
await tap('#edPub');
await b.sleep(600);
const ov = await rect('#ovCard');
check('Share online opens a dialog that fits the screen', inView(ov), ov ? `${ov.w.toFixed(0)}x${ov.h.toFixed(0)}, bottom ${ov.b.toFixed(0)} of ${H}` : 'none');
await b.shot(`shots/e-share-${W}x${H}.png`);
await b.eval('document.querySelector("#ov .ov-btn, #ovCard button")?.parentElement && 0');
await b.eval('[...document.querySelectorAll("#ovCard button")].find((x) => /close|cancel|back/i.test(x.textContent))?.click()');
await b.sleep(300);

// play it
await tap('#edPlay');
await b.sleep(1500);
check('PLAY COURSE closes the editor and starts the round', !(await g('editor.isOpen')) && ['loading', 'intro', 'aim'].includes(await g('state')), await g('state'));

console.log('console errors:', b.logs.filter((l) => !/PCFSoftShadowMap/.test(l)));
console.log(fails ? `\n${fails} FAILED` : '\nall editor checks passed');
await b.close();
process.exit(fails ? 1 : 0);
