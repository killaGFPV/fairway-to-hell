import { Library, settings, serverUrls } from './net.js';
import { MODES } from './versus.js';
import { listCourses, saveCourse, deleteCourse, encodeCourse, decodeCourse, sanitizeCourse, cleanText } from './courses.js';
import { WIND_MODES } from './course.js';
import { REAL_COURSES } from './realcourses.js';
import { courseInfo } from './records.js';
import { WEATHER, WEATHER_IDS, describeWeather, cleanWeather } from './weather.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parTotal = (c) => c.holes.reduce((a, h) => a + h.par, 0);
const windLabel = (c) => (WIND_MODES.find((w) => w.id === c.windMode) || { label: 'Custom' }).label;
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

export function copyText(text) {
  const done = () => true;
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(done, () => legacyCopy(text));
  return Promise.resolve(legacyCopy(text));
}
function legacyCopy(text) {          // plain-http pages (e.g. a LAN address) have no clipboard API
  const t = document.createElement('textarea');
  t.value = text; t.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(t);
  t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  t.remove(); return ok;
}

/** Link that opens the game with this course loaded (self-contained: the course travels inside the link). */
export function courseLink(course) { return `${location.origin}${location.pathname}?course=${encodeURIComponent(encodeCourse(course))}`; }
/** Short link to a course published on a game server. */
export function libraryLink(id, server = settings.server) {
  const u = new URLSearchParams({ c: id });
  if (server && serverUrls(server).host !== location.host) u.set('server', server);
  return `${location.origin}${location.pathname}?${u}`;
}
export function inviteLink(code, server = settings.server) {
  const u = new URLSearchParams({ join: code });
  if (server && serverUrls(server).host !== location.host) u.set('server', server);
  return `${location.origin}${location.pathname}?${u}`;
}

/**
 * The two full-screen dialogs of the online features: the multiplayer lobby and the course library.
 * They sit above everything (including the course editor), so both the title screen and the editor can open them.
 */
export class NetUI {
  constructor(game) {
    this.g = game;
    this.el = $('#ov'); this.card = $('#ovCard');
    this.lib = new Library(settings.server);
    this.room = null; this.rooms = [];
    this.createMode = 'stroke'; this.createOpts = { creatures: true, public: true };
    this.screen = null; this.autoJoin = null; this.libCtx = null; this.tab = 'real';
    this.el.addEventListener('keydown', (e) => e.stopPropagation());       // typing must not reach the game's key handlers
    const net = game.net;
    net.on('room', (m) => { this.room = m.room; if (this.isOpen && this.screen === 'room') this.renderRoom(); });
    net.on('rooms', (m) => { this.rooms = m.rooms; if (this.isOpen && this.screen === 'menu') this.renderMenu(); });
    net.on('error', (m) => { if (this.isOpen) this.flash(m.msg, true); else if (!game.vs) game.ui.toast(m.msg, 'bad', 3000); });
    net.on('closed', () => { if (this.isOpen && this.screen !== 'connect') { this.room = null; this.renderConnect('Disconnected from the server.'); } });
  }

  get isOpen() { return !this.el.classList.contains('hidden'); }
  show(html) { this.card.innerHTML = html; this.el.classList.remove('hidden'); }
  close() { this.el.classList.add('hidden'); this.card.innerHTML = ''; this.screen = null; }
  flash(text, bad = false) {
    const m = $('#ovMsg', this.card);
    if (m) { m.textContent = text; m.className = bad ? 'bad' : 'good'; clearTimeout(this._ft); this._ft = setTimeout(() => { if (m.isConnected) m.textContent = ''; }, 4500); }
  }
  on(sel, fn) { const e = $(sel, this.card); if (e) e.onclick = fn; return e; }

  // =============================== multiplayer lobby ===============================
  async openLobby({ autoJoin = null } = {}) {
    this.autoJoin = autoJoin;
    if (this.g.net.connected) return this.afterConnect();
    this.renderConnect('');
    if (settings.name || autoJoin) this.connect();                       // returning player: connect straight away
  }

  renderConnect(note) {
    this.screen = 'connect';
    const rnd = 100 + Math.floor(Math.random() * 900);
    this.show(`
      <div class="sub">play with friends</div><h2>🌐 MULTIPLAYER</h2>
      <p>Stroke play or match play on the same generated course, from any browser.</p>
      <div class="ov-form">
        <label>Your name<input id="ovName" maxlength="16" spellcheck="false" value="${esc(settings.name || `Golfer${rnd}`)}" /></label>
        <label>Game server <small>(leave empty for the site you opened)</small><input id="ovServer" spellcheck="false" placeholder="${esc(location.host)}" value="${esc(settings.server)}" /></label>
      </div>
      <p id="ovMsg" class="${note && !/^Connecting/.test(note) ? 'bad' : 'good'}">${esc(note)}</p>
      ${note && !/^Connecting/.test(note) ? `<p class="ov-help">Multiplayer needs the game server. Start it with <code>npm run dev</code> (development) or <code>npm run build</code> then <code>npm run server</code>, and open the game from that address. Friends on your network use <code>http://&lt;your-ip&gt;:8080</code>.</p>` : ''}
      <div class="btns"><button class="b" id="ovGo">CONNECT</button><button class="b alt" id="ovBack">BACK</button></div>`);
    this.on('#ovGo', () => this.connect());
    this.on('#ovBack', () => this.back());
    $('#ovName', this.card).onkeydown = (e) => { if (e.key === 'Enter') this.connect(); };
    $('#ovServer', this.card).onkeydown = (e) => { if (e.key === 'Enter') this.connect(); };
  }

  async connect() {
    const name = cleanText($('#ovName', this.card)?.value ?? settings.name, 16) || `Golfer${100 + Math.floor(Math.random() * 900)}`;
    const server = ($('#ovServer', this.card)?.value ?? settings.server).trim();
    settings.name = name; settings.server = server;
    this.lib.setServer(server);
    this.flash('Connecting…');
    const m = $('#ovMsg', this.card); if (m) { m.textContent = 'Connecting…'; m.className = 'good'; }
    try { await this.g.net.connect(server, name, this.g.look); }
    catch (e) { this.renderConnect(e.message); return; }
    this.afterConnect();
  }

  afterConnect() {
    const net = this.g.net;
    if (this.autoJoin) { const code = this.autoJoin; this.autoJoin = null; this.renderMenu(); net.send({ t: 'join', code }); return; }
    if (this.room && this.room.status === 'lobby') return this.renderRoom();
    this.room = null;
    this.renderMenu();
    net.send({ t: 'list' });
  }

  back() { this.close(); this.g.showTitle(); }

  renderMenu() {
    this.screen = 'menu';
    const g = this.g, c = g.course, mode = MODES[this.createMode], o = this.createOpts;
    const chip = (on, attr, label) => `<span class="chip ${on ? 'sel' : ''}" ${attr}>${label}</span>`;
    const rooms = this.rooms.length
      ? this.rooms.map((r) => `<div class="ov-row"><span><b>${esc(r.code)}</b> ${esc(MODES[r.mode]?.label || r.mode)} · ${esc(r.course)} · ${r.holes} holes<small>host ${esc(r.host)} · ${r.players}/${r.max} players</small></span><button class="ov-btn" data-join="${esc(r.code)}">JOIN</button></div>`).join('')
      : '<p class="ov-help">No open games right now. Create one and share the code.</p>';
    this.show(`
      <div class="sub">connected as ${esc(g.net.name)} · ${esc(g.net.urls.host)}</div><h2>🌐 MULTIPLAYER</h2>
      <div class="ov-cols">
        <div class="ov-box">
          <div class="ov-lbl">Create a game</div>
          <div class="chips">${Object.values(MODES).map((m) => chip(m.id === this.createMode, `data-mode="${m.id}"`, m.label)).join('')}</div>
          <p class="ov-help">${esc(mode.blurb)}</p>
          <div class="ov-lbl">Course</div>
          <div class="ov-course"><b>${esc(c.name)}</b><small>${c.holes.length} holes · par ${parTotal(c)} · wind ${esc(c.random ? WIND_MODES.find((w) => w.id === g.windMode)?.label : windLabel(c))}</small></div>
          <div class="chips"><span class="chip" id="ovRand">🎲 New random course</span><span class="chip" id="ovLib">📚 From the library</span></div>
          <div class="chips">${[9, 18].map((n) => chip(c.random && g.holeCount === n, `data-hc="${n}"`, `${n} holes`)).join('')}</div>
          <div class="ov-lbl" style="margin-top:8px">Weather (the difficulty)</div>
          <div class="chips">${WEATHER_IDS.map((id) => chip(cleanWeather(o.weather ?? g.skyId) === id, `data-wx="${id}"`, WEATHER[id].label)).join('')}</div>
          <p class="ov-help">${esc(describeWeather(o.weather ?? g.skyId))}</p>
          <div class="chips" style="margin-top:8px">
            ${chip(o.creatures, 'data-opt="creatures"', o.creatures ? '☠ Creatures on' : '☠ Creatures off')}
            ${chip(o.public, 'data-opt="public"', o.public ? '🌍 Listed publicly' : '🔒 Private (code only)')}
          </div>
          <div class="btns"><button class="b" id="ovCreate">CREATE ROOM</button></div>
        </div>
        <div class="ov-box">
          <div class="ov-lbl">Join with a code</div>
          <div class="ov-inline"><input id="ovCode" maxlength="4" placeholder="ABCD" spellcheck="false" style="text-transform:uppercase;letter-spacing:.3em;text-align:center" /><button class="b" id="ovJoin">JOIN</button></div>
          <div class="ov-lbl" style="margin-top:14px">Open games <span class="chip" id="ovRefresh" style="float:right">↻</span></div>
          <div class="ov-list" id="ovRooms">${rooms}</div>
        </div>
      </div>
      <p id="ovMsg"></p>
      <div class="btns"><button class="b alt" id="ovBack">BACK</button></div>`);
    this.card.querySelectorAll('[data-mode]').forEach((e) => (e.onclick = () => { this.createMode = e.dataset.mode; this.renderMenu(); }));
    this.card.querySelectorAll('[data-opt]').forEach((e) => (e.onclick = () => { o[e.dataset.opt] = !o[e.dataset.opt]; this.renderMenu(); }));
    this.card.querySelectorAll('[data-wx]').forEach((e) => (e.onclick = () => { o.weather = e.dataset.wx; this.renderMenu(); }));
    this.card.querySelectorAll('[data-join]').forEach((e) => (e.onclick = () => g.net.send({ t: 'join', code: e.dataset.join })));
    this.on('#ovRand', () => { g.course = g.randomDefaultCourse(); this.renderMenu(); });
    this.card.querySelectorAll('[data-hc]').forEach((e) => (e.onclick = () => { g.setHoleCount(+e.dataset.hc); this.renderMenu(); }));
    this.on('#ovLib', () => this.openLibrary({ ctx: 'pick', onPick: (course) => { g.course = course; this.renderMenu(); } }));
    this.on('#ovCreate', () => g.net.send({ t: 'create', mode: this.createMode, course: g.course, opts: { ...o, weather: cleanWeather(o.weather ?? g.skyId) } }));
    this.on('#ovJoin', () => g.net.send({ t: 'join', code: $('#ovCode', this.card).value.trim() }));
    this.on('#ovRefresh', () => g.net.send({ t: 'list' }));
    this.on('#ovBack', () => this.back());
    const code = $('#ovCode', this.card);
    code.onkeydown = (e) => { if (e.key === 'Enter') g.net.send({ t: 'join', code: code.value.trim() }); };
  }

  renderRoom() {
    this.screen = 'room';
    const g = this.g, r = this.room, me = g.net.id, host = r.hostId === me, c = r.course, mode = MODES[r.mode];
    const need = mode.min, can = r.players.length >= need;
    const slots = r.players.map((p) => `<div class="ov-row"><span><i class="dot" style="background:${esc(p.color)}"></i><b>${esc(p.name)}</b>${p.id === r.hostId ? ' <small class="tag">HOST</small>' : ''}${p.id === me ? ' <small class="tag">YOU</small>' : ''}</span></div>`).join('')
      + (r.players.length < r.max ? `<div class="ov-row dim"><span>waiting for ${r.max - r.players.length} more player${r.max - r.players.length > 1 ? 's' : ''}…</span></div>` : '');
    const holes = c.holes.map((h, i) => `<tr><td>${i + 1}</td><td>${esc(h.name)}</td><td>${h.par}</td><td>${h.length} m</td></tr>`).join('');
    const chip = (on, attr, label) => `<span class="chip ${on ? 'sel' : ''} ${host ? '' : 'static'}" ${host ? attr : ''}>${label}</span>`;
    this.show(`
      <div class="sub">${esc(mode.label)} · share this code</div>
      <h1 class="roomcode">${esc(r.code)}</h1>
      <div class="chips" style="justify-content:center"><span class="chip" id="ovInvite">🔗 Copy invite link</span><span class="chip" id="ovCodeCopy">Copy code</span></div>
      <div class="ov-cols">
        <div class="ov-box">
          <div class="ov-lbl">Players (${r.players.length}/${r.max})</div>
          <div class="ov-list">${slots}</div>
          <div class="ov-lbl" style="margin-top:12px">Game</div>
          <div class="chips">${Object.values(MODES).map((m) => chip(m.id === r.mode, `data-mode="${m.id}"`, m.label)).join('')}</div>
          <div class="chips">${chip(r.opts.creatures, 'data-opt="creatures"', r.opts.creatures ? '☠ Creatures on' : '☠ Creatures off')}</div>
          <div class="ov-lbl" style="margin-top:8px">Weather (the difficulty)</div>
          <div class="chips">${WEATHER_IDS.map((id) => chip(cleanWeather(r.opts.weather) === id, `data-wx="${id}"`, WEATHER[id].label)).join('')}</div>
          <p class="ov-help">${esc(describeWeather(r.opts.weather))}</p>
          <p class="ov-help">${esc(mode.blurb)}</p>
        </div>
        <div class="ov-box">
          <div class="ov-lbl">Course</div>
          <div class="ov-course"><b>${esc(c.name)}</b><small>${c.holes.length} holes · par ${parTotal(c)} · wind ${esc(windLabel(c))}</small></div>
          <div class="ov-scroll"><table class="sc"><tr><th>#</th><th>Hole</th><th>Par</th><th>Length</th></tr>${holes}</table></div>
          ${host ? `<div class="chips" style="margin-top:8px"><span class="chip" id="ovRand">🎲 New random course</span><span class="chip" id="ovLib">📚 From the library</span></div>
          <div class="chips">${[9, 18].map((n) => `<span class="chip ${c.holes.length === n ? 'sel' : ''}" data-hc="${n}">${n} holes</span>`).join('')}</div>` : ''}
        </div>
      </div>
      <p id="ovMsg"></p>
      <div class="btns">
        ${host ? `<button class="b" id="ovStart" ${can ? '' : 'disabled'}>START GAME</button>` : '<p class="ov-help" style="margin:0 12px">Waiting for the host to start…</p>'}
        <button class="b alt" id="ovLeave">LEAVE ROOM</button>
      </div>
      ${host && !can ? `<p class="ov-help">${esc(mode.label)} needs ${need} players.</p>` : ''}`);
    this.on('#ovInvite', () => copyText(inviteLink(r.code)).then(() => this.flash('Invite link copied')));
    this.on('#ovCodeCopy', () => copyText(r.code).then(() => this.flash('Room code copied')));
    this.on('#ovStart', () => g.net.send({ t: 'start' }));
    this.on('#ovLeave', () => { g.net.send({ t: 'leave' }); this.room = null; this.afterConnect(); });
    if (host) {
      this.card.querySelectorAll('[data-mode]').forEach((e) => (e.onclick = () => g.net.send({ t: 'config', mode: e.dataset.mode })));
      this.card.querySelectorAll('[data-opt]').forEach((e) => (e.onclick = () => g.net.send({ t: 'config', opts: { [e.dataset.opt]: !r.opts[e.dataset.opt] } })));
      this.card.querySelectorAll('[data-wx]').forEach((e) => (e.onclick = () => g.net.send({ t: 'config', opts: { weather: e.dataset.wx } })));
      this.on('#ovRand', () => { g.course = g.randomDefaultCourse(); g.net.send({ t: 'config', course: g.course }); });
      this.card.querySelectorAll('[data-hc]').forEach((e) => (e.onclick = () => { g.setHoleCount(+e.dataset.hc); g.net.send({ t: 'config', course: g.course }); }));
      this.on('#ovLib', () => this.openLibrary({ ctx: 'pick', onPick: (course) => { g.course = course; g.net.send({ t: 'config', course }); this.renderRoom(); } }));
    }
  }

  // =============================== course library ===============================
  /** ctx: 'title' (play / edit / use), 'editor' (load into the editor), 'pick' (choose a course for a game). */
  async openLibrary({ ctx = 'title', onPick = null, onLoad = null } = {}) {
    this.libCtx = { ctx, onPick, onLoad };
    this.prevScreen = this.screen;
    this.online = null; this.onlineErr = '';
    this.renderLibrary();
    try { this.online = await this.lib.list(); } catch (e) { this.onlineErr = e.message; }
    if (this.screen === 'library') this.renderLibrary();
  }

  closeLibrary() {
    const ctx = this.libCtx?.ctx;
    if (ctx === 'pick') { if (this.g.net.connected) (this.room && this.room.status === 'lobby' ? this.renderRoom() : this.renderMenu()); else this.close(); }
    else if (ctx === 'editor') this.close();
    else { this.close(); this.g.showTitle(); }
  }

  renderLibrary() {
    this.screen = 'library';
    const { ctx } = this.libCtx, local = listCourses();
    const act = (key, label, cls = '') => `<button class="ov-btn ${cls}" data-act="${key}">${label}</button>`;
    const row = (kind, e, i) => {
      const meta = kind === 'online' ? `${e.holes} holes · par ${e.par} · by ${esc(e.author)} · ${ago(e.created)}`
        : kind === 'real' ? `${e.course.holes.length} holes · par ${e.par} · ${e.distance} · ${windLabel(e.course)} wind<br>${esc(e.blurb)}${e.speed ? `<br>${esc(e.speed)}` : ''}${e.note ? `<br>${esc(e.note)}` : ''}${e.credit ? `<br>${esc(e.credit)}` : ''}`
        : `${e.holes.length} holes · par ${parTotal(e)} · saved in this browser`;
      const name = e.name;
      const main = ctx === 'pick' ? act('pick', 'USE') : ctx === 'editor' ? act('load', 'LOAD') : act('play', 'PLAY') + act('edit', 'EDIT') + act('use', 'USE');
      const extra = kind === 'online'
        ? act('link', '🔗') + act('code', 'CODE') + (e.mine ? act('del', '✕', 'danger') : '')
        : kind === 'real' ? act('rec', '🏆') + act('code', 'CODE')
        : act('rec', '🏆') + act('publish', '☁ SHARE') + act('del', '✕', 'danger');
      return `<div class="ov-row" data-kind="${kind}" data-i="${i}"><span><b>${esc(name)}</b><small>${meta}</small></span><span class="acts">${main}${extra}</span></div>`;
    };
    const names = Object.keys(local);
    const list = this.tab === 'real' ? REAL_COURSES.map((r, i) => row('real', r, i)).join('')
      : this.tab === 'online'
      ? (this.online === null && !this.onlineErr ? '<p class="ov-help">Loading…</p>'
        : this.onlineErr ? `<p class="bad">${esc(this.onlineErr)}</p><p class="ov-help">The shared library lives on the game server (<code>npm run dev</code> or <code>npm run server</code>).</p>`
          : this.online.length ? this.online.map((e, i) => row('online', e, i)).join('') : '<p class="ov-help">Nothing shared yet. Publish a course from the editor or the “Saved” tab.</p>')
      : (names.length ? names.map((n, i) => row('local', local[n], i)).join('') : '<p class="ov-help">No saved courses yet. Build one in the course editor and press Save.</p>');
    this.show(`
      <div class="sub">courses</div><h2>📚 COURSE LIBRARY</h2>
      <div class="chips" style="justify-content:center"><span class="chip ${this.tab === 'real' ? 'sel' : ''}" data-tab="real">🏌 Real courses</span><span class="chip ${this.tab === 'online' ? 'sel' : ''}" data-tab="online">☁ Shared online</span><span class="chip ${this.tab === 'local' ? 'sel' : ''}" data-tab="local">💾 Saved in this browser</span>
        <span class="chip" id="ovRefresh">↻</span></div>
      <div class="ov-list tall" id="ovList">${list}</div>
      <div class="ov-lbl" style="margin-top:12px">Load a course from a code or link</div>
      <div class="ov-inline"><input id="ovPaste" spellcheck="false" placeholder="paste FTH1:… or a ?course= link" /><button class="b" id="ovPasteGo">LOAD</button></div>
      <p id="ovMsg"></p>
      <div class="btns"><button class="b alt" id="ovBack">${ctx === 'title' ? 'BACK' : 'CLOSE'}</button></div>`);
    this.card.querySelectorAll('[data-tab]').forEach((e) => (e.onclick = () => { this.tab = e.dataset.tab; this.renderLibrary(); }));
    this.on('#ovRefresh', () => this.openLibrary(this.libCtx));
    this.on('#ovBack', () => this.closeLibrary());
    this.on('#ovPasteGo', () => this.loadPasted($('#ovPaste', this.card).value));
    this.card.querySelectorAll('.ov-row[data-kind]').forEach((r) => {
      r.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => this.libraryAction(r.dataset.kind, +r.dataset.i, b.dataset.act, names)));
    });
  }

  /** The course behind a library row (a shared one is fetched in full first). */
  async courseOf(kind, i, names) {
    if (kind === 'real') return sanitizeCourse(REAL_COURSES[i].course);
    if (kind === 'local') return sanitizeCourse(listCourses()[names[i]]);
    const e = this.online[i];
    return sanitizeCourse((await this.lib.get(e.id)).course);
  }

  async libraryAction(kind, i, act, names) {
    const g = this.g, { ctx, onPick, onLoad } = this.libCtx;
    try {
      if (act === 'del') {
        if (kind === 'local') { deleteCourse(names[i]); this.renderLibrary(); }
        else { await this.lib.remove(this.online[i].id); this.online = await this.lib.list(); this.renderLibrary(); }
        return;
      }
      if (act === 'rec') {
        const key = courseInfo(await this.courseOf(kind, i, names)).key, ctx0 = this.libCtx;
        this.g.recordsUI.open({ key, back: () => this.openLibrary(ctx0) });
        return;
      }
      if (act === 'publish') { this.openPublish(sanitizeCourse(listCourses()[names[i]]), () => this.renderLibrary()); return; }
      if (act === 'link') { await copyText(libraryLink(this.online[i].id)); this.flash('Link copied — anyone with this server can open it'); return; }
      const course = await this.courseOf(kind, i, names);
      if (act === 'code') { await copyText(encodeCourse(course)); this.flash('Course code copied'); return; }
      if (act === 'pick') { this.libCtx = null; onPick(course); return; }
      if (act === 'load') { this.close(); onLoad(course); return; }
      this.close();
      if (act === 'play') g.startRun(course);
      else if (act === 'use') { g.course = course; g.showTitle(); }
      else if (act === 'edit') { g.course = course; g.openEditor(); }
    } catch (e) { this.flash(e.message, true); }
  }

  loadPasted(text) {
    try {
      let code = String(text || '').trim();
      const q = /[?&]course=([^&\s]+)/.exec(code);
      if (q) code = decodeURIComponent(q[1]);
      const c = /[?&]c=([0-9a-f]{8})/.exec(String(text));
      if (c && !code.startsWith('FTH1:')) {
        const s = /[?&]server=([^&\s]+)/.exec(text);
        if (s) { settings.server = decodeURIComponent(s[1]); this.lib.setServer(settings.server); }
        return this.lib.get(c[1]).then((e) => this.usePasted(sanitizeCourse(e.course))).catch((e) => this.flash(e.message, true));
      }
      this.usePasted(decodeCourse(code));
    } catch (e) { this.flash(e.message, true); }
  }

  usePasted(course) {
    const { ctx, onPick, onLoad } = this.libCtx;
    if (ctx === 'pick') { this.libCtx = null; onPick(course); }
    else if (ctx === 'editor') { this.close(); onLoad(course); }
    else { this.close(); this.g.course = course; this.g.showTitle(); }
  }

  /** Share a course on the server: ask for a name and author, publish, then show the link. */
  openPublish(course, done = () => {}) {
    const prev = this.screen;
    this.screen = 'publish';
    this.show(`
      <div class="sub">share a course</div><h2>☁ PUBLISH</h2>
      <p>Everyone who can reach this server will be able to play it, and race on it with the same holes.</p>
      <div class="ov-form">
        <label>Course name<input id="ovCName" maxlength="40" spellcheck="false" value="${esc(course.name)}" /></label>
        <label>Author<input id="ovAuthor" maxlength="20" spellcheck="false" value="${esc(settings.name || '')}" /></label>
      </div>
      <p id="ovMsg"></p>
      <div class="btns"><button class="b" id="ovPubGo">PUBLISH</button><button class="b alt" id="ovPubBack">CANCEL</button></div>`);
    this.on('#ovPubBack', () => { done(); });
    this.on('#ovPubGo', async () => {
      const name = cleanText($('#ovCName', this.card).value, 40) || course.name;
      const author = cleanText($('#ovAuthor', this.card).value, 20) || 'Anonymous';
      settings.name = settings.name || author;
      try {
        const c = sanitizeCourse({ ...course, name });
        const e = await this.lib.publish(c, author);
        const link = libraryLink(e.id);
        this.screen = 'published';
        this.show(`<div class="sub">published</div><h2>✔ ${esc(name)}</h2><p>Share this link — it opens the game with this course loaded:</p>
          <div class="ov-inline"><input id="ovLink" readonly value="${esc(link)}" /><button class="b" id="ovCopy">COPY</button></div>
          <p id="ovMsg"></p><div class="btns"><button class="b alt" id="ovDone">DONE</button></div>`);
        $('#ovLink', this.card).onfocus = (ev) => ev.target.select();
        this.on('#ovCopy', () => copyText(link).then(() => this.flash('Link copied')));
        this.on('#ovDone', () => done());
      } catch (err) { this.flash(err.message, true); }
    });
  }
}
