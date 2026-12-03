import { settings } from './net.js';
import { cleanText } from './courses.js';
import { REAL_COURSES } from './realcourses.js';
import { WEATHER, WEATHER_IDS, cleanWeather } from './weather.js';
import { BOARDS, viewOf, fmtTime, fmtToPar, courseInfo } from './records.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** The real courses as board entries for a weather: each weather (the difficulty) has its own boards. */
const realList = (weather) => REAL_COURSES.map((r) => ({ ...courseInfo(r.course, weather), label: r.short, real: r }));

/**
 * The records screen: pick a course, then a board (fewest strokes, most points, fastest time, fewest powerups, or the best score on each
 * hole), on this device or online. It uses the same full-screen dialog as the lobby and the course library (#ov). The player's name,
 * which every entry carries, is set here as well as on the title screen and when they first finish a round.
 */
export class RecordsUI {
  constructor(game) {
    this.g = game;
    this.el = $('#ov'); this.card = $('#ovCard');
    this.scope = 'online'; this.board = 'strokes'; this.weather = 'cloudy'; this.key = realList('cloudy')[0].key;
    this.online = null; this.onlineErr = ''; this.view = null; this.token = 0; this.back = null; this.err = '';
  }

  get lib() { return this.g.netui.lib; }

  /** `key`: the course to show (default: the one being played, else the first real course); `back`: what the Back button does. */
  open({ key = null, back = null, weather = null } = {}) {
    this.back = back || (() => { this.close(); this.g.showTitle(); });
    const c = this.g.course;
    this.weather = cleanWeather(weather ?? this.g.skyId);                  // the boards of the weather being played (the difficulty)
    this.key = key || (c && !c.random ? courseInfo(c, this.weather).key : realList(this.weather)[0].key);
    this.online = null; this.onlineErr = ''; this.view = null;
    this.render();
    this.loadCourses();
    this.loadView();
  }

  close() { this.el.classList.add('hidden'); this.card.innerHTML = ''; }
  get isOpen() { return !this.el.classList.contains('hidden') && !!$('#recBody', this.card); }

  /** Every course that has records (the real ones always) as chips: [{ key, label, name, holes, par }]. */
  courses() {
    const out = realList(this.weather);
    const seen = new Set(out.map((c) => c.key));
    const add = (c) => { if (!seen.has(c.key)) { seen.add(c.key); out.push({ key: c.key, label: c.name, name: c.name, holes: c.holes, par: c.par }); } };
    for (const c of this.g.records.courses()) add(c);
    for (const c of this.online || []) add(c);
    if (this.g.course && !this.g.course.random) { try { const i = courseInfo(this.g.course, this.weather); add({ key: i.key, name: i.name, holes: i.holes, par: i.par }); } catch { /* not a valid course */ } }
    return out;
  }
  info(key = this.key) { return this.courses().find((c) => c.key === key) || { key, name: 'Course', label: 'Course', holes: 0, par: 0 }; }

  /** Another weather: the same course, its boards for that difficulty. */
  setWeather(w) {
    w = cleanWeather(w);
    if (w === this.weather) return;
    const cur = this.info(), g = this.g.course;
    if (cur.real) this.key = courseInfo(cur.real.course, w).key;
    else if (g && !g.random && courseInfo(g, this.weather).key === this.key) this.key = courseInfo(g, w).key;       // the course being played
    this.weather = w; this.view = null;
    this.render(); this.loadView();
  }

  async loadCourses() {
    const t = this.token;
    try { this.online = await this.lib.recordCourses(); this.onlineErr = ''; } catch (e) { this.online = []; this.onlineErr = e.message; }
    if (t === this.token && this.isOpen) this.render();
  }

  /** The records for the selected course, from this device's book or from the server. */
  async loadView() {
    const t = ++this.token, key = this.key, info = this.info();
    const empty = () => ({ course: { key, name: info.name, holes: info.holes, par: info.par, runs: 0, players: 0 }, boards: Object.fromEntries(BOARDS.map((b) => [b.id, []])), holeBest: [] });
    this.view = null; this.err = '';
    if (this.scope === 'device') { const cr = this.g.records.get(key); this.view = cr ? viewOf(cr) : empty(); }
    else {
      try { this.view = await this.lib.recordsFor(key); }
      catch (e) { this.view = empty(); if (!/No records/.test(e.message)) this.err = e.message; }
    }
    if (t === this.token) this.render();
  }

  render() {
    const me = String(settings.name || '').toLowerCase();
    const courses = this.courses(), info = this.info(), v = this.view;
    const chip = (on, attr, label) => `<span class="chip ${on ? 'sel' : ''}" ${attr}>${label}</span>`;
    const real = realList(this.weather).find((r) => r.key === this.key)?.real;
    const head = v ? `${v.course.runs} round${v.course.runs === 1 ? '' : 's'} recorded · ${v.course.players} golfer${v.course.players === 1 ? '' : 's'}` : 'Loading…';
    let body;
    if (!v) body = '<p class="ov-help">Loading…</p>';
    else if (this.board === 'holes') {
      const n = info.holes || v.holeBest.length;
      const rows = Array.from({ length: n }, (_, i) => {
        const h = v.holeBest[i], hole = real?.course.holes[i];
        return `<tr class="${h && h.name.toLowerCase() === me ? 'me' : ''}"><td>${i + 1}</td><td class="nm">${hole ? esc(hole.name) : ''}</td><td>${hole ? hole.par : ''}</td><td class="pri">${h ? h.strokes : '–'}</td><td class="nm">${h ? esc(h.name) : '<small>nobody yet</small>'}</td></tr>`;
      }).join('');
      body = `<table class="sc rec"><tr><th>#</th><th class="nm">Hole</th><th>Par</th><th>Best</th><th class="nm">Held by</th></tr>${rows}</table>`;
    } else {
      const list = v.boards[this.board] || [];
      const b = BOARDS.find((x) => x.id === this.board);
      const cell = (id, e) => `<td class="${id === this.board ? 'pri' : ''}">${id === 'time' ? fmtTime(e.time) : id === 'strokes' ? `${e.strokes} <small>${fmtToPar(e.strokes, e.par)}</small>` : e[id]}</td>`;
      const rows = list.map((e) => `<tr class="${e.name.toLowerCase() === me ? 'me' : ''}"><td>${e.rank}</td><td class="nm">${esc(e.name)}${e.rounds > 1 ? ` <small>${e.rounds} rounds</small>` : ''}</td>${['strokes', 'points', 'time', 'powerups'].map((id) => cell(id, e)).join('')}</tr>`).join('');
      body = list.length
        ? `<table class="sc rec"><tr><th>#</th><th class="nm">Golfer</th><th>Strokes</th><th>Points</th><th>Time</th><th>Powerups</th></tr>${rows}</table><p class="ov-help">${esc(b.label)}: each golfer's best round for this measure.</p>`
        : '<p class="ov-help">No rounds recorded on this course yet. Finish a round to take the lead.</p>';
    }
    this.card.innerHTML = `
      <div class="sub">leaderboards</div><h2>🏆 RECORDS</h2>
      <div class="chips" style="justify-content:center" id="recWeather">${WEATHER_IDS.map((id) => chip(this.weather === id, `data-wx="${id}"`, `${WEATHER[id].label}`)).join('')}</div>
      <div class="chips" style="justify-content:center" id="recCourses">${courses.map((c) => chip(c.key === this.key, `data-key="${c.key}"`, esc(c.label))).join('')}</div>
      <div class="ov-course"><b>${esc(info.name)}</b><small>${info.holes} holes · par ${info.par}${real ? ` · ${real.distance} real course` : ''} · ${head}</small></div>
      ${real?.credit || real?.note ? `<p class="ov-help" style="margin:2px 0">${esc([real.note, real.credit].filter(Boolean).join(' '))}</p>` : ''}
      <div class="chips" style="justify-content:center">${chip(this.scope === 'device', 'data-scope="device"', '📱 This device')}${chip(this.scope === 'online', 'data-scope="online"', '🌍 Online')}</div>
      <div class="chips" style="justify-content:center">${BOARDS.map((b) => chip(this.board === b.id, `data-board="${b.id}"`, b.short)).join('')}${chip(this.board === 'holes', 'data-board="holes"', 'Holes')}</div>
      ${this.err ? `<p class="bad">${esc(this.err)}</p><p class="ov-help">The online boards live on the game server. Your rounds are always kept on this device.</p>` : ''}
      <div class="ov-list tall" id="recBody">${body}</div>
      <div class="ov-form" style="max-width:360px"><label>Your name on the boards<input id="recName" maxlength="16" spellcheck="false" value="${esc(settings.name || '')}" placeholder="Enter your name" /></label></div>
      <p class="ov-help">${this.scope === 'online' ? 'Online boards run on trust: anyone can post a round.' : 'Everyone who plays in this browser shares this device\'s boards.'} Changing a hole in the editor makes a new course with its own boards.</p>
      <div class="btns"><button class="b alt" id="recBack">BACK</button></div>`;
    this.el.classList.remove('hidden');
    this.card.querySelectorAll('[data-key]').forEach((e) => (e.onclick = () => { this.key = e.dataset.key; this.view = null; this.render(); this.loadView(); }));
    this.card.querySelectorAll('[data-wx]').forEach((e) => (e.onclick = () => this.setWeather(e.dataset.wx)));
    this.card.querySelectorAll('[data-scope]').forEach((e) => (e.onclick = () => { this.scope = e.dataset.scope; this.view = null; this.render(); this.loadView(); }));
    this.card.querySelectorAll('[data-board]').forEach((e) => (e.onclick = () => { this.board = e.dataset.board; this.render(); }));
    $('#recBack', this.card).onclick = () => this.back();
    const name = $('#recName', this.card);
    const commit = () => { const n = cleanText(name.value, 16); if (n !== (settings.name || '')) { settings.name = n; this.render(); } };
    name.onchange = commit;
    name.onkeydown = (e) => { if (e.key === 'Enter') { commit(); name.blur(); } };
  }
}
