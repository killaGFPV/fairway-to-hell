// Multiplayer rules: stroke play standings and match play (holes won/halved, dormie, "3&2", forfeits).
import { Scoreboard, fmtToPar } from '../src/versus.js';

let fails = 0;
const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const pars9 = [4, 3, 5, 4, 4, 3, 5, 4, 4];
const mk = (mode, ids = ['a', 'b']) => new Scoreboard({ mode, pars: pars9, players: ids.map((id) => ({ id, name: id.toUpperCase() })) });
const play = (sb, id, arr) => arr.forEach((s, h) => sb.record(id, h, s));

// ---- recording rules
{
  const sb = mk('stroke');
  check('records holes in order', sb.record('a', 0, 4) && sb.record('a', 1, 3));
  check('rejects a repeat of the same hole', !sb.record('a', 1, 2));
  check('rejects skipping a hole', !sb.record('a', 3, 4));
  check('rejects nonsense strokes', !sb.record('a', 2, 0) && !sb.record('a', 2, 2.5) && !sb.record('a', 2, 100));
  check('rejects an unknown player', !sb.record('zz', 0, 4));
  check('totals and to-par track completed holes only', sb.total('a') === 7 && sb.toPar('a') === 0 && sb.holesDone('a') === 2);
  check('past the last hole is rejected', (() => { const s = mk('stroke'); play(s, 'a', [4, 3, 5, 4, 4, 3, 5, 4, 4]); return !s.record('a', 9, 4); })());
  const back = Scoreboard.fromJSON(JSON.parse(JSON.stringify(sb)));
  check('survives a JSON round trip', eq(back.results.get('a'), [4, 3]) && back.mode === 'stroke');
}

// ---- stroke play
{
  const sb = mk('stroke', ['a', 'b', 'c']);
  play(sb, 'a', [4, 3, 5]);              // E thru 3
  play(sb, 'b', [3, 3, 4]);              // -2 thru 3
  play(sb, 'c', [5, 4]);                 // +2 thru 2
  let s = sb.standings();
  check('standings sort by score to par', eq(s.map((r) => r.id), ['b', 'a', 'c']), s.map((r) => r.id + fmtToPar(r.toPar)).join(' '));
  check('ranks are 1,2,3 with no ties', eq(s.map((r) => r.rank), [1, 2, 3]) && s.every((r) => !r.tied));
  sb.record('c', 2, 3);                  // c: 5,4,3 = +0? (4+3+5=12; 5+4+3=12) -> E
  s = sb.standings();
  check('equal scores share a rank and are marked tied', s.find((r) => r.id === 'c').rank === s.find((r) => r.id === 'a').rank && s.find((r) => r.id === 'a').tied, JSON.stringify(s.map((r) => [r.id, r.rank, r.tied])));
  check('not finished until everyone has played every hole', !sb.finished());
  play(sb, 'a', [4, 3, 5, 4, 4, 3, 5, 4, 4]); // overwrites nothing: records are ordered, only the new ones count
  const sb2 = mk('stroke', ['a', 'b']);
  play(sb2, 'a', pars9); play(sb2, 'b', pars9.map((p) => p + 1));
  check('finished when all players complete the course', sb2.finished());
  check('winner has the lower total', sb2.standings()[0].id === 'a' && sb2.standings()[1].toPar === 9);
  const sb3 = mk('stroke', ['a', 'b']);
  play(sb3, 'a', pars9); play(sb3, 'b', [4, 3]);
  check('waiting while a player still plays', !sb3.finished() && sb3.waitingOn(8).length === 1);
  sb3.leave('b');
  check('a player who leaves no longer holds the game up', sb3.finished());
  const st = sb3.standings();
  check('...and is listed last as DNF even with a better score to par', st[0].id === 'a' && st[1].dnf && st[1].rank === null);
}

// ---- match play
{
  const sb = mk('match');
  play(sb, 'a', [4]);
  let m = sb.matchState();
  check('a hole is not decided until both have finished it', m.holeResults.length === 0 && m.lead === 0 && !m.over);
  check('...the late player is the one being waited on', sb.waitingOn(0).map((p) => p.id).join() === 'b' && !sb.allDone(0));
  play(sb, 'b', [5]);
  m = sb.matchState();
  check('lower score wins the hole', eq(m.holeResults, [1]) && m.lead === 1);
  check('hole outcome from each side', sb.holeOutcome('a', 0) === 'win' && sb.holeOutcome('b', 0) === 'loss' && sb.holeOutcome('a', 1) === null);
  check('views read from each side', sb.matchView('a').text === '1 UP' && sb.matchView('b').text === '1 DOWN');
  sb.record('a', 1, 3); sb.record('b', 1, 3);
  check('a tie halves the hole and changes nothing', sb.matchState().lead === 1 && sb.holeOutcome('a', 1) === 'halved');
  sb.record('a', 2, 6); sb.record('b', 2, 5);
  check('all square after the swing back', sb.matchView('a').text === 'ALL SQUARE' && sb.matchView('b').text === 'ALL SQUARE');
}
{
  // a wins holes 1-4, loses the 5th, halves the rest: 3 up with 2 left after hole 7 -> the match ends 3&2
  const sb = mk('match');
  const a = [3, 2, 4, 3, 4, 3, 4, 4, 4], b = [4, 3, 5, 4, 3, 3, 4, 4, 4];       // a wins 0,1,2,3 ; b wins 4 ; then halves
  for (let h = 0; h < 9; h++) { sb.record('a', h, a[h]); sb.record('b', h, b[h]); }
  const m = sb.matchState();
  check('3 up with 2 to play ends the match as 3&2 (and holes 8-9 do not count)', m.over && m.resultText === '3&2' && m.remaining === 2 && m.lead === 3, m.resultText);
}
{
  const sb = mk('match');
  for (let h = 0; h < 6; h++) { sb.record('a', h, 3); sb.record('b', h, 5); }        // a wins six straight
  const m = sb.matchState();
  // after hole 5 (index 4): lead 5, remaining 4 -> over at 5&4
  check('match ends as soon as the lead exceeds the holes left', m.over && m.resultText === '5&4' && m.winner === 'a', m.resultText + ' remaining ' + m.remaining);
  check('later holes cannot change a finished match', sb.matchState().lead === 5);
  check('view text for winner and loser', sb.matchView('a').text === 'YOU WIN 5&4' && sb.matchView('b').text === 'YOU LOSE 5&4' && sb.matchView('a').youWon === true && sb.matchView('b').youWon === false);
  check('finished() follows the match', sb.finished());
}
{
  const sb = mk('match');
  for (let h = 0; h < 7; h++) { sb.record('a', h, h < 5 ? 4 : 5); sb.record('b', h, h < 5 ? 4 : 5); }
  sb.record('a', 7, 3); sb.record('b', 7, 4);              // a one up with one to play
  let m = sb.matchState();
  check('dormie: lead equals holes remaining', !m.over && m.dormie && sb.matchView('a').text === '1 UP · DORMIE', sb.matchView('a').text);
  sb.record('a', 8, 5); sb.record('b', 8, 4);
  m = sb.matchState();
  check('halved on the last hole after being dormie', m.over && m.winner === null && m.resultText === 'Halved' && sb.matchView('b').text === 'MATCH HALVED', m.resultText);
}
{
  const sb = mk('match');
  sb.record('a', 0, 4); sb.record('b', 0, 4); sb.record('a', 1, 3);
  sb.leave('b');
  const m = sb.matchState();
  check('quitting forfeits the match to the other player', m.over && m.winner === 'a' && m.forfeit === 'b' && sb.matchView('a').text.startsWith('YOU WIN'), sb.matchView('a').text);
  check('...and the winner is a winner on the board', sb.matchView('b').youWon === false);
  const both = mk('match'); both.leave('a'); both.leave('b');
  check('both leaving abandons it', both.matchState().over && both.matchState().winner === null);
}
{
  const sb = mk('match');
  for (let h = 0; h < 3; h++) { sb.record('a', h, 4); sb.record('b', h, 4); }
  check('three halves: all square, nothing decided', sb.matchView('a').text === 'ALL SQUARE' && !sb.matchState().over && sb.allDone(2) && !sb.allDone(3));
}

console.log(fails ? `\n${fails} FAILED` : '\nall versus checks passed');
process.exit(fails ? 1 : 0);

