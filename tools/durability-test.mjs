import { CLUBS } from '../src/physics.js';
import { ClubDurability } from '../src/durability.js';
const club = (id) => CLUBS.find((c) => c.id === id);
const idx = (id) => CLUBS.findIndex((c) => c.id === id);
let fails = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) fails++; };

// --- the driver alone bashes creatures (a driver survives 8 hits at the standard weather; it was 10 before clubs wore out faster)
let d = new ClubDurability();
const evs = [];
for (let i = 1; i <= 8; i++) evs.push(d.hit(club('DR'), 1));
check('driver survives 7 bashes', evs.slice(0, 7).every((e) => e.event !== 'break'));
check('driver warns when 3 or fewer hits remain (hits 5-7)', evs[4].event === 'warn' && evs[6].event === 'warn' && evs[6].left === 1);
check('8th creature breaks the driver', evs[7].event === 'break');
check('driver is now broken', d.isBroken(idx('DR')));
check('picker never offers the driver again (nearest to driver -> 3 Wood)', CLUBS[d.nearestAvailable(idx('DR'))].id === '3W');
check('other clubs untouched', ['3W','5I','7I','9I','PW','SW','PT'].every((id) => !d.isBroken(idx(id))));

// --- multi-hit bash (3 creatures in one swing) counts 3
d = new ClubDurability();
d.hit(club('DR'), 3); d.hit(club('DR'), 2); d.hit(club('DR'), 2);
check('3, 2 and 2 creatures in a bash = 7 wear, not yet broken', (d.wear.DR === 7) && !d.isBroken(idx('DR')));
check('...the next single hit breaks it', d.hit(club('DR'), 1).event === 'break');

// --- putter is unbreakable
d = new ClubDurability();
for (let i = 0; i < 500; i++) d.hit(club('PT'), 1);
check('putter never breaks (500 bashes)', !d.isBroken(idx('PT')) && d.wear.PT === undefined);

// --- wearing out every full club: the last one must survive
d = new ClubDurability();
const log = [];
for (const id of ['DR','3W','5I','7I','9I','PW','SW']) {
  let broke = false;
  for (let i = 0; i < 40; i++) { const e = d.hit(club(id), 1); if (e.event === 'break') { broke = true; break; } if (e.event === 'tape') log.push(id + ' tape'); }
  log.push(id + (broke ? ' broke' : ' survived'));
}
console.log('   ' + log.join(' | '));
check('exactly one full-swing club survives the apocalypse', d.workingFullClubs() === 1);
check('putter + one full club always remain', !d.isBroken(CLUBS.length - 1));
const last = ['DR','3W','5I','7I','9I','PW','SW'].find((id) => !d.isBroken(idx(id)));
check(`the survivor (${last}) is still the fallback for every index`, CLUBS.every((c, i) => { const j = d.nearestAvailable(i); return !d.isBroken(j); }));
check('survivor sits at 1 durability, not broken, even after 100 more bashes', (() => { for (let i = 0; i < 100; i++) d.hit(club(last), 1); return !d.isBroken(idx(last)) && d.wear[last] === club(last).dur - 1; })());

// --- putter is greens-only
console.log('\nPutter rule: selectable only on the green');
const PT = CLUBS.length - 1, SW = idx('SW');
d = new ClubDurability();
check('putter not usable off the green', !d.isUsable(PT, false));
check('putter usable on the green', d.isUsable(PT, true));
check('every full club usable anywhere (also on the green, for chips over obstacles)', CLUBS.filter((c) => !c.putter).every((c) => d.isUsable(idx(c.id), false) && d.isUsable(idx(c.id), true)));
check('stepping up the bag off the green stops at the sand wedge', d.step(SW, +1, false) === -1 && d.step(idx('PW'), +1, false) === SW);
check('on the green the same step reaches the putter', d.step(SW, +1, true) === PT);
check('from the putter, stepping back always works', d.step(PT, -1, true) === SW);
check('putter in hand but ball left the green -> nearest usable is a real club (sand wedge)', d.nearestAvailable(PT, false) === SW);
check('putter in hand and ball on green -> stays the putter', d.nearestAvailable(PT, true) === PT);
check('a full club in hand on the green is NOT swapped for the putter', d.nearestAvailable(idx('7I'), true) === idx('7I'));
// never offered off the green, whatever is broken
d = new ClubDurability();
let leaked = 0;
for (const id of ['DR', '3W', '5I', '7I', '9I', 'PW']) { for (let k = 0; k < 40; k++) d.hit(club(id), 1); for (let i = 0; i < CLUBS.length; i++) if (d.nearestAvailable(i, false) === PT) leaked++; }
check('nearestAvailable never returns the putter off the green (even with 5 of 7 clubs broken)', leaked === 0, `${leaked} leaks`);
check('...and a full club is always available off the green', d.workingFullClubs() >= 1 && !d.isBroken(d.nearestAvailable(PT, false)));
check('only the putter is unbreakable: every full club has finite durability', CLUBS.filter((c) => !c.putter).every((c) => Number.isFinite(c.dur)) && !club('PT').dur);
// --- reset between rounds
d.reset();
check('a new round restores all clubs', d.workingFullClubs() === 7 && Object.keys(d.wear).length === 0);
console.log(fails ? `\n${fails} FAILED` : '\nall durability checks passed');
process.exit(fails ? 1 : 0);
