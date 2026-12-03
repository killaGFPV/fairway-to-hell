import { CLUBS } from './physics.js';
import { LATE } from './swingmeter.js';
import { POWERUPS, POWERUP_ORDER } from './powerups.js';
import { SURF, SURF_PROPS } from './terrain.js';
import { clubLimit } from './weather.js';
import { hexToRgb } from './util.js';

const $ = (id) => document.getElementById(id);
const HINT_MS = 3000;           // how long an on-screen instruction stays

export class UI {
  constructor() {
    this.el = {
      hud: $('hud'), holeNum: $('holeNum'), holeName: $('holeName'), holePar: $('holePar'), holeStrokes: $('holeStrokes'),
      holeDist: $('holeDist'), holeTotal: $('holeTotal'), hp: $('hpFill'), kills: $('kills'), score: $('score'),
      windArrow: $('windArrow'), windTxt: $('windTxt'), minimap: $('minimap'), fps: $('fps'),
      clubName: $('clubName'), clubList: $('clubList'), durFill: $('durFill'), durTxt: $('durTxt'), shapeList: $('shapeList'), lie: $('lieTxt'), aim: $('aimInfo'),
      meterWrap: $('meterWrap'), meterTitle: $('meterTitle'), meterFill: $('meterFill'), meterLate: $('meterLate'), meterZone: $('meterZone'),
      meterLine: $('meterLine'), meterPower: $('meterPower'), meterMark: $('meterMark'),
      meterTgt: $('meterTgt'), meterLive: $('meterLive'), meterHook: $('meterHook'), meterTarget: $('meterTarget'), mlSlice: $('mlSlice'), mlHook: $('mlHook'),
      toasts: $('toasts'), hint: $('hint'), center: $('centerTxt'), centerSub: $('centerSub'), powerups: $('powerups'),
      modal: $('modal'), card: $('modalCard'), dmg: $('dmg'),
      pip: $('pip'), pipName: $('pipName'), pipView: $('pipView'), pipFoot: $('pipFoot'), pipMsg: $('pipMsg'), board: $('board'), looks: $('looks'),
    };
    this.cache = {};
    this.modalButtons = [];
    this.mapCtx = this.el.minimap.getContext('2d');
    this.mapStatic = document.createElement('canvas');
    this.mapStatic.width = this.el.minimap.width; this.mapStatic.height = this.el.minimap.height;
    this.mapInfo = null;
    this.buildClubList();
    this.buildPowerupSlots();
    // meter geometry: marker value range [-LATE, 1]
    this.LATE = LATE;           // the marker's travel past the impact line (shared with the swing rules)
  }

  set(key, el, text) {
    if (this.cache[key] !== text) { this.cache[key] = text; el.textContent = text; }
  }

  show(b) { this.el.hud.classList.toggle('hidden', !b); }

  buildClubList() {
    this.el.clubList.innerHTML = CLUBS.map((c) => `<span data-id="${c.id}">${c.id}</span>`).join('');
  }

  buildPowerupSlots() {
    this.el.powerups.innerHTML = POWERUP_ORDER.map((id, i) => {
      const p = POWERUPS[id];
      return `<div class="slot" data-id="${id}" title="${p.name}: ${p.desc}"><span class="key">${i + 1}</span><span class="cnt"></span><div class="ic">${p.icon}</div><div class="nm">${p.name}</div></div>`;
    }).join('');
    this.slots = [...this.el.powerups.querySelectorAll('.slot')];
  }

  setClub(idx) {
    const c = CLUBS[idx];
    this.set('clubName', this.el.clubName, c.name);
    for (const s of this.el.clubList.children) s.classList.toggle('sel', s.dataset.id === c.id);
  }

  /** Club wear: worn/cracked/broken states on the chips plus a durability bar for the club in hand. */
  setClubHealth(idx, wear, broken, putterLocked = false, scale = 1) {
    const key = idx + '|' + putterLocked + '|' + scale + '|' + CLUBS.map((c) => (wear[c.id] || 0) + (broken.has(c.id) ? 'x' : '')).join(',');
    if (this.cache.clubHealth === key) return;
    this.cache.clubHealth = key;
    for (const s of this.el.clubList.children) {
      const c = CLUBS.find((k) => k.id === s.dataset.id);
      const lim = clubLimit(c, scale), w = wear[c.id] || 0, isBroken = broken.has(c.id), f = c.dur ? w / lim : 0;
      s.classList.toggle('broken', isBroken);
      s.classList.toggle('locked', !!c.putter && putterLocked);               // putter: greens only
      s.classList.toggle('worn', !isBroken && f >= 0.5 && f < 0.8);
      s.classList.toggle('cracked', !isBroken && f >= 0.8);
      s.title = !c.dur ? (putterLocked ? `${c.name} – unbreakable, but greens only` : `${c.name} – unbreakable (greens only)`) : isBroken ? `${c.name} – BROKEN` : `${c.name} – ${w}/${lim} bashes of wear`;
    }
    const c = CLUBS[idx], w = wear[c.id] || 0;
    if (!c.dur) { this.el.durFill.style.width = '100%'; this.el.durTxt.textContent = 'Unbreakable · greens only'; }
    else {
      const lim = clubLimit(c, scale);
      this.el.durFill.style.width = Math.max(0, (1 - w / lim) * 100) + '%';
      this.el.durTxt.textContent = `Durability ${lim - w}/${lim} · bashing wears it out`;
    }
  }

  /** Shot shapes available with the current club, with the active one highlighted. */
  setShapes(ids, current, shapes) {
    const key = ids.join(',') + '|' + current;
    if (this.cache.shapes === key) return;
    this.cache.shapes = key;
    this.el.shapeList.innerHTML = ids.map((id) => `<span data-id="${id}" class="${id === current ? 'sel' : ''}" title="${shapes[id].note}">${shapes[id].name}</span>`).join('');
  }

  setPowerups(inv, armed, stormOn) {
    this.slots.forEach((s) => {
      const id = s.dataset.id, n = inv[id] || 0;
      s.classList.toggle('has', n > 0);
      s.classList.toggle('armed', !!armed[id]);
      s.classList.toggle('active', id === 'storm' && stormOn);
      const cnt = s.querySelector('.cnt');
      const t = n > 0 ? String(n) : '';
      if (cnt.textContent !== t) cnt.textContent = t;
    });
  }

  toast(msg, cls = '', ms = 3000) {
    const d = document.createElement('div');
    d.className = 'toast ' + cls; d.textContent = msg;
    this.el.toasts.appendChild(d);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
    setTimeout(() => d.remove(), ms);
  }

  banner(text, sub = '') {
    const c = this.el.center;
    c.textContent = text; this.el.centerSub.textContent = sub;
    c.classList.remove('show'); void c.offsetWidth; c.classList.add('show');
  }

  /** The on-screen instructions: shown when they change, gone after 3 seconds (the last 0.5 s is the fade). `sticky` ones (e.g. "waiting for the others") stay. */
  hint(text, sticky = false) {
    if (this.cache.hint === text) return;                       // unchanged: the countdown already running keeps going
    this.cache.hint = text; this.el.hint.innerHTML = text;
    this.el.hint.classList.remove('faded');
    this.hintLeft = text && !sticky ? HINT_MS / 1000 - 0.5 : 0;
  }

  /** Counts the instruction's time frame by frame in real time, where a long stall (a hole loading) counts for little, so it cannot use the 3 seconds up unseen. */
  tickHint(dt) { if (this.hintLeft > 0 && (this.hintLeft -= dt) <= 0) this.el.hint.classList.add('faded'); }

  damageFlash(a = 1) {
    this.el.dmg.style.opacity = String(Math.min(1, a));
    clearTimeout(this._dt);
    this._dt = setTimeout(() => (this.el.dmg.style.opacity = '0'), 160);
  }

  // ---- swing meter -----------------------------------------------------------------------------
  meterShow(b, title = 'Swing') {
    this.el.meterWrap.classList.toggle('hidden', !b);
    this.el.meterTitle.textContent = title;
  }

  /**
   * value ∈ [-LATE, 1]; power = locked power (or null); zoneW = half width of the "straight" band (marker units).
   * extra: { target: power (0..1) of the distance tick, targetText, live: {text, cls}, shaping: bool }
   */
  meterSet(value, power, zoneW, showMark, extra = {}) {
    const L = this.LATE, span = 1 + L;
    const pct = (v) => ((v + L) / span) * 100;
    const e = this.el;
    e.meterLine.style.left = pct(0) + '%';
    e.meterLate.style.width = pct(0) + '%';
    e.meterZone.style.left = pct(-zoneW) + '%';
    e.meterZone.style.width = ((zoneW * 2) / span) * 100 + '%';
    if (power === null) {
      e.meterPower.style.display = 'none'; e.meterMark.style.display = 'none';
      e.meterFill.style.width = pct(Math.max(0, value)) + '%';
    } else {
      e.meterPower.style.display = 'block'; e.meterPower.style.left = pct(power) + '%';
      e.meterFill.style.width = pct(Math.max(0, value)) + '%';
      e.meterMark.style.display = showMark ? 'block' : 'none';
      e.meterMark.style.left = pct(value) + '%';
    }
    // distance target: a gold tick at the power that reaches the chosen distance
    if (extra.target != null) { e.meterTarget.style.display = 'block'; e.meterTarget.style.left = pct(extra.target) + '%'; }
    else e.meterTarget.style.display = 'none';
    this.set('mtgt', e.meterTgt, extra.targetText || '');
    // hook / slice zones are only shown while the accuracy marker is in play
    const shaping = !!extra.shaping;
    e.meterHook.style.display = shaping ? 'block' : 'none';
    if (shaping) { e.meterHook.style.left = pct(0) + '%'; e.meterHook.style.width = (L / span) * 100 + '%'; }
    e.mlSlice.style.display = e.mlHook.style.display = shaping ? 'block' : 'none';
    if (shaping) { e.mlSlice.style.left = pct(-L * 0.52) + '%'; e.mlHook.style.left = pct(L * 0.52) + '%'; }
    const live = extra.live;
    this.set('mlive', e.meterLive, live ? live.text : '');
    const cls = live ? live.cls : '';
    if (this.cache.mliveCls !== cls) { this.cache.mliveCls = cls; e.meterLive.className = cls; e.meterMark.className = cls; }
  }


  // ---- modals ----------------------------------------------------------------------------------
  modal(html, buttons = []) {
    this.el.card.className = 'card';
    this.el.card.innerHTML = html;
    this.modalButtons = buttons;
    if (buttons.length) {
      const row = document.createElement('div'); row.className = 'btns';
      for (const b of buttons) {
        const el = document.createElement('button');
        el.className = 'b ' + (b.cls || '');
        el.innerHTML = b.label + (b.key ? `<small>[${b.key}]</small>` : '');
        el.onclick = () => b.cb();
        row.appendChild(el);
      }
      this.el.card.appendChild(row);
    }
    this.el.modal.classList.remove('hidden');
  }
  closeModal() { this.el.modal.classList.add('hidden'); this.modalButtons = []; }
  get modalOpen() { return !this.el.modal.classList.contains('hidden'); }
  modalKey(k) {
    const b = this.modalButtons.find((x) => x.key && x.key.toLowerCase() === k.toLowerCase());
    if (b) { b.cb(); return true; }
    return false;
  }

  // ---- minimap ---------------------------------------------------------------------------------
  buildMinimap(terrain) {
    const W = this.mapStatic.width, H = this.mapStatic.height;
    const wm = terrain.nx * terrain.cell, hm = terrain.nz * terrain.cell;
    const s = Math.min(W / wm, H / hm);
    const ox = (W - wm * s) / 2, oy = (H - hm * s) / 2;
    this.mapInfo = { s, ox, oy, terrain, H };
    const ctx = this.mapStatic.getContext('2d');
    const img = ctx.createImageData(W, H);
    const pal = SURF_PROPS.map((p) => hexToRgb(p.color));
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const o = (py * W + px) * 4;
        const x = terrain.ox + (W - 1 - px - ox) / s, z = terrain.oz + (H - py - oy) / s;
        if (x < terrain.ox || x > terrain.maxX || z < terrain.oz || z > terrain.maxZ) { img.data[o + 3] = 0; continue; }
        const sf = terrain.surf[terrain.col(x, z)];
        let c = pal[sf];
        if (sf === SURF.ROCK) c = [100, 76, 76];
        if (sf === SURF.DEEP) c = [128, 116, 62];
        if (sf === SURF.ROUGH) c = [24, 90, 34];
        const hh = terrain.heights[terrain.col(x, z)];
        const sh = 0.85 + Math.max(-0.2, Math.min(0.2, hh * 0.01));
        img.data[o] = c[0] * sh; img.data[o + 1] = c[1] * sh; img.data[o + 2] = c[2] * sh; img.data[o + 3] = 235;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  drawMinimap(game) {
    const mi = this.mapInfo;
    if (!mi) return;
    const ctx = this.mapCtx, W = this.el.minimap.width, H = this.el.minimap.height;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.mapStatic, 0, 0);
    const t = mi.terrain;
    const X = (x) => W - mi.ox - (x - t.ox) * mi.s; // mirrored: looking down with +Z up, +X is screen-left
    const Y = (z) => H - mi.oy - (z - t.oz) * mi.s;
    const dot = (x, z, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(x), Y(z), r, 0, 6.283); ctx.fill(); };
    for (const m of game.mines.mines) dot(m.x, m.z, 2, '#ffa030');
    for (const e of game.enemies.list) if (e.alive) dot(e.pos.x, e.pos.z, 2.4, e.type === 'brute' ? '#ff2a1a' : '#ff6a5a');
    // the golfer's walking route (shown while he walks to the next ball)
    if (game.state === 'walk' && game.walkPath && game.walkPath.length) {
      const gp0 = game.golfer.root.position;
      ctx.strokeStyle = 'rgba(125,255,154,.9)'; ctx.lineWidth = 1.4; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(X(gp0.x), Y(gp0.z));
      for (let k = game.walkIdx; k < game.walkPath.length; k++) ctx.lineTo(X(game.walkPath[k].x), Y(game.walkPath[k].z));
      ctx.stroke(); ctx.setLineDash([]);
    }
    // aim line
    const b = game.ball.pos;
    ctx.strokeStyle = 'rgba(255,230,140,.6)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(b.x), Y(b.z)); ctx.lineTo(X(b.x + Math.sin(game.aimYaw) * 40), Y(b.z + Math.cos(game.aimYaw) * 40)); ctx.stroke();
    // cup flag
    const c = game.hole.cup;
    ctx.fillStyle = '#ff2a1a'; ctx.fillRect(X(c.x) - 1, Y(c.z) - 6, 2, 6); ctx.fillRect(X(c.x), Y(c.z) - 6, 5, 3);
    dot(b.x, b.z, 2.6, '#ffffff');
    const g = game.golfer.root.position;
    dot(g.x, g.z, 3, '#ffd24a');
    if (game.vs) for (const r of game.vs.remotes.values()) if (r.visible) dot(r.position.x, r.position.z, 3, r.color);      // rivals, in their own colour
  }
}

