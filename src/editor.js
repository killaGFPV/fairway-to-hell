import { generateHole } from './course.js';
import { SURF_PROPS, SURF } from './terrain.js';
import { hexToRgb, mulberry32 } from './util.js';
import {
  LAYOUTS, LENGTH_RANGE, MAX_HOLES, randomHoleConfig, randomCourse, cloneCourse, sanitizeCourse,
  listCourses, saveCourse, deleteCourse, encodeCourse, decodeCourse, randomName, WIND_MODES,
} from './courses.js';
import { courseKey } from './records.js';
import { cleanSpeeds, greensWord, fairwaysWord } from './speeds.js';
import { BIOMES, cleanBiome } from './flora.js';
import { REAL_COURSES } from './realcourses.js';

const $ = (sel, root = document) => root.querySelector(sel);
const REAL_KEYS = REAL_COURSES.map((r) => ({ key: courseKey(r.course), r }));
const rngNow = () => mulberry32((Date.now() ^ (Math.random() * 1e9)) | 0);

/** Draw a top-down map of a generated hole (tee at bottom, golfer's left = screen left). */
export function drawHoleMap(canvas, hole) {
  const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d');
  const t = hole.terrain;
  const wm = t.nx * t.cell, hm = t.nz * t.cell;
  const s = Math.min((W - 16) / wm, (H - 16) / hm);
  const ox = (W - wm * s) / 2, oy = (H - hm * s) / 2;
  const img = ctx.createImageData(W, H);
  const pal = SURF_PROPS.map((p) => hexToRgb(p.color));
  pal[SURF.ROCK] = [100, 76, 76]; pal[SURF.DEEP] = [128, 116, 62]; pal[SURF.ROUGH] = [24, 90, 34];
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const o = (py * W + px) * 4;
      const x = t.ox + (W - 1 - px - ox) / s, z = t.oz + (H - 1 - py - oy) / s;
      if (x < t.ox || x >= t.ox + wm || z < t.oz || z >= t.oz + hm) { img.data[o] = 8; img.data[o + 1] = 3; img.data[o + 2] = 5; img.data[o + 3] = 255; continue; }
      const i = Math.min(t.nx - 1, Math.floor((x - t.ox) / t.cell)), j = Math.min(t.nz - 1, Math.floor((z - t.oz) / t.cell));
      const idx = j * t.nx + i;
      const c = pal[t.surf[idx]];
      const sh = 0.85 + Math.max(-0.2, Math.min(0.25, t.heights[idx] * 0.012));
      img.data[o] = c[0] * sh; img.data[o + 1] = c[1] * sh; img.data[o + 2] = c[2] * sh; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const X = (x) => W - ox - (x - t.ox) * s, Y = (z) => H - oy - (z - t.oz) * s;
  // centre line
  const { px, pz, NS } = hole.path;
  ctx.strokeStyle = 'rgba(255,230,140,.75)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
  ctx.beginPath();
  for (let i = 0; i <= NS; i += 2) (i === 0 ? ctx.moveTo(X(px[i]), Y(pz[i])) : ctx.lineTo(X(px[i]), Y(pz[i])));
  ctx.stroke(); ctx.setLineDash([]);
  // tee + flag
  ctx.fillStyle = '#ffd24a'; ctx.beginPath(); ctx.arc(X(0), Y(0), 6, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#1a0705'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('T', X(0), Y(0) + 3);
  const c = hole.cup;
  ctx.fillStyle = '#fff'; ctx.fillRect(X(c.x) - 1, Y(c.z) - 16, 2, 16);
  ctx.fillStyle = '#d01a22'; ctx.beginPath(); ctx.moveTo(X(c.x) + 1, Y(c.z) - 16); ctx.lineTo(X(c.x) + 13, Y(c.z) - 12); ctx.lineTo(X(c.x) + 1, Y(c.z) - 8); ctx.fill();
  // scale bar (50 m)
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(16, H - 14); ctx.lineTo(16 + 50 * s, H - 14); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.font = '11px sans-serif'; ctx.fillText('50 m', 16, H - 20);
  // wind arrow
  const w = hole.wind, ang = Math.atan2(w.x, w.z);
  ctx.save(); ctx.translate(W - 36, 38); ctx.rotate(Math.PI - ang);
  ctx.strokeStyle = '#7dff9a'; ctx.fillStyle = '#7dff9a'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(0, -12); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(-5, -8); ctx.lineTo(5, -8); ctx.fill(); ctx.restore();
  ctx.fillStyle = '#7dff9a'; ctx.textAlign = 'center'; ctx.font = '10px sans-serif'; ctx.fillText(`${w.speed.toFixed(1)} m/s`, W - 36, 64);
}

export class CourseEditor {
  constructor(game) {
    this.game = game;
    this.el = document.getElementById('editor');
    this.course = null;
    this.sel = 0;
    this.visible = false;
    this.timer = 0;
    this.build();
  }

  get isOpen() { return this.visible; }

  build() {
    this.el.innerHTML = `
      <div class="ed-top">
        <div class="ed-title">⛳ COURSE EDITOR</div>
        <input id="edName" maxlength="40" spellcheck="false" />
        <span class="ed-spacer"></span>
        <select id="edLoad"></select>
        <button class="ed-btn" id="edSave">Save</button>
        <button class="ed-btn" id="edDel">Delete</button>
        <button class="ed-btn" id="edExport">Export code</button>
        <button class="ed-btn" id="edImport">Import code</button>
        <button class="ed-btn" id="edLib">📚 Library</button>
        <button class="ed-btn hot" id="edPub">☁ Share online</button>
        <button class="ed-btn alt" id="edClose">✕ Close</button>
      </div>
      <div class="ed-tabs">
        <button class="ed-btn" data-tab="holes">Holes</button><button class="ed-btn" data-tab="map">Map</button><button class="ed-btn" data-tab="settings">Settings</button>
      </div>
      <div class="ed-main">
        <div class="ed-left">
          <div class="ed-lbl">Holes</div>
          <div id="edList"></div>
          <div class="ed-acts">
            <div class="ed-row"><button class="ed-btn" id="edAdd">+ Add</button><button class="ed-btn" id="edDup">Duplicate</button><button class="ed-btn" id="edRem">Remove</button></div>
            <div class="ed-row"><button class="ed-btn" id="edUp">▲ Up</button><button class="ed-btn" id="edDn">▼ Down</button></div>
          </div>
          <div class="ed-lbl" style="margin-top:14px">Random course</div>
          <div class="ed-row"><select id="edCount"></select><button class="ed-btn hot" id="edRandAll">🎲 Generate</button></div>
        </div>
        <div class="ed-center">
          <canvas id="edMap" width="520" height="700"></canvas>
          <div id="edStats"></div>
        </div>
        <div class="ed-right">
          <div class="ed-lbl">Hole</div>
          <label>Name<input id="fName" maxlength="28" spellcheck="false" /></label>
          <label>Par<select id="fPar"><option value="3">Par 3</option><option value="4">Par 4</option><option value="5">Par 5</option></select></label>
          <label>Layout<select id="fKind"></select></label>
          <label>Bends toward<select id="fSide"><option value="1">Left</option><option value="-1">Right</option></select></label>
          <label>Length <b id="vLen"></b><input type="range" id="fLen" /></label>
          <label>Seed<span class="ed-seed"><input id="fSeed" type="number" /><button class="ed-btn hot" id="fReroll" title="New terrain, hazards and exact bend angles">🎲 Reroll</button></span></label>
          <div class="ed-lbl" style="margin-top:12px">Hazards &amp; atmosphere</div>
          <label>Lava <b id="vLava"></b><input type="range" id="fLava" min="0" max="2" step="0.25" /></label>
          <label>Bunkers <b id="vBunk"></b><input type="range" id="fBunk" min="0" max="2" step="0.25" /></label>
          <label>Trees <b id="vTrees"></b><input type="range" id="fTrees" min="0" max="2" step="0.25" /></label>
          <label>Wind (max) <b id="vWind"></b><input type="range" id="fWind" min="0" max="14" step="0.5" /></label>
          <button class="ed-btn hot wide" id="fRandom">🎲 Randomize this hole</button>
        </div>
      </div>
      <div class="ed-foot">
        <label class="inline">Creature density
          <select id="edEnemy"><option value="0.5">Calm</option><option value="1">Normal</option><option value="1.6">Hellish</option></select></label>
        <label class="inline">Wind <select id="edWind"></select></label>
        <label class="inline" title="Which trees the course grows">Trees <select id="edBiome"></select></label>
        <label class="inline" title="How fast the greens run (the game's own Stimp scale: 7.8 is the default)">Greens <input type="range" id="edGreens" min="5.5" max="10.5" step="0.1" /> <b id="vGreens"></b></label>
        <label class="inline" title="Soft turf stops the ball; baked fairways let it run">Fairways <input type="range" id="edFair" min="0" max="1" step="0.05" /> <b id="vFair"></b></label>
        <span class="ed-spacer"></span>
        <span id="edMsg"></span>
        <button class="ed-btn" id="edTest">▶ Test this hole</button>
        <button class="ed-btn go" id="edPlay">▶ PLAY COURSE</button>
      </div>
      <div id="edDialog" class="hidden"><div class="ed-card">
        <div class="ed-lbl" id="dlgTitle"></div>
        <textarea id="dlgText" spellcheck="false"></textarea>
        <div class="ed-row" style="justify-content:flex-end">
          <button class="ed-btn" id="dlgCopy">Copy</button><button class="ed-btn go" id="dlgOk">Load</button><button class="ed-btn alt" id="dlgCancel">Close</button>
        </div></div></div>`;
    const kind = $('#fKind', this.el);
    kind.innerHTML = LAYOUTS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
    $('#edWind', this.el).innerHTML = WIND_MODES.map((w) => `<option value="${w.id}">${w.label} (${w.blurb})</option>`).join('') + `<option value="custom">Custom (per hole)</option>`;
    $('#edBiome', this.el).innerHTML = Object.entries(BIOMES).map(([id, b]) => `<option value="${id}">${b.label}</option>`).join('');
    $('#edCount', this.el).innerHTML = [3, 6, 9, 12, 18].map((n) => `<option value="${n}" ${n === 9 ? 'selected' : ''}>${n} holes</option>`).join('');

    // top bar
    $('.ed-tabs', this.el).onclick = (e) => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) this.setTab(t); };
    this.setTab('holes');
    $('#edName', this.el).oninput = (e) => { this.course.name = e.target.value; };
    $('#edClose', this.el).onclick = () => this.close();
    $('#edSave', this.el).onclick = () => this.save();
    $('#edDel', this.el).onclick = () => this.remove();
    $('#edLoad', this.el).onchange = (e) => this.load(e.target.value);
    $('#edExport', this.el).onclick = () => this.showCode();
    $('#edImport', this.el).onclick = () => this.showImport();
    $('#edLib', this.el).onclick = () => this.game.netui.openLibrary({ ctx: 'editor', onLoad: (c) => { this.course = cloneCourse(c); this.sel = 0; this.refresh(); this.msg(`Loaded “${c.name}”`); } });
    $('#edPub', this.el).onclick = () => { const n = this.game.netui; n.openPublish(sanitizeCourse(this.course), () => n.close()); };
    // list ops
    $('#edAdd', this.el).onclick = () => { if (this.course.holes.length < MAX_HOLES) { this.course.holes.push(randomHoleConfig(rngNow(), this.course.holes.length)); this.sel = this.course.holes.length - 1; this.refresh(); } };
    $('#edDup', this.el).onclick = () => { if (this.course.holes.length < MAX_HOLES) { const c = cloneCourse({ holes: [this.hole] }).holes[0]; c.name += ' II'; c.seed = Math.floor(Math.random() * 1e9); this.course.holes.splice(this.sel + 1, 0, c); this.sel++; this.refresh(); } };
    $('#edRem', this.el).onclick = () => { if (this.course.holes.length > 1) { this.course.holes.splice(this.sel, 1); this.sel = Math.min(this.sel, this.course.holes.length - 1); this.refresh(); } };
    $('#edUp', this.el).onclick = () => this.move(-1);
    $('#edDn', this.el).onclick = () => this.move(1);
    $('#edRandAll', this.el).onclick = () => {
      const n = +$('#edCount', this.el).value;
      const c = randomCourse(rngNow(), n, this.course.name, n === 9 || n === 18, this.course.windMode);
      c.enemyRate = this.course.enemyRate;
      this.course = c; this.sel = 0; this.refresh();
    };
    // hole form
    const bind = (id, fn) => { const e = $(id, this.el); e.oninput = () => { fn(e); this.changed(); }; };
    bind('#fName', (e) => (this.hole.name = e.value));
    $('#fPar', this.el).onchange = (e) => {
      const h = this.hole; h.par = +e.target.value;
      const [lo, hi] = LENGTH_RANGE[h.par];
      h.length = Math.min(hi, Math.max(lo, h.length));
      if (h.par === 3 && h.length > 170) h.length = 150;
      this.syncForm(); this.changed();
    };
    $('#fKind', this.el).onchange = (e) => { this.hole.kind = e.target.value; this.changed(); };
    $('#fSide', this.el).onchange = (e) => { this.hole.side = +e.target.value; this.changed(); };
    bind('#fLen', (e) => (this.hole.length = +e.value));
    bind('#fSeed', (e) => (this.hole.seed = Math.floor(+e.value) || 0));
    bind('#fLava', (e) => (this.hole.lava = +e.value));
    bind('#fBunk', (e) => (this.hole.bunkers = +e.value));
    bind('#fTrees', (e) => (this.hole.trees = +e.value));
    bind('#fWind', (e) => (this.hole.wind = +e.value));
    $('#fReroll', this.el).onclick = () => { this.hole.seed = Math.floor(Math.random() * 1e9); this.syncForm(); this.changed(); };
    $('#fRandom', this.el).onclick = () => { const c = randomHoleConfig(rngNow(), this.sel, this.hole.par); this.course.holes[this.sel] = c; this.syncForm(); this.changed(); };
    // footer
    $('#edEnemy', this.el).onchange = (e) => { this.course.enemyRate = +e.target.value; };
    $('#edBiome', this.el).onchange = (e) => { this.course.biome = e.target.value; };
    $('#edGreens', this.el).oninput = (e) => { this.course.greens = +e.target.value; this.syncSpeeds(); this.schedulePreview(250); };
    $('#edFair', this.el).oninput = (e) => { this.course.fairways = +e.target.value; this.syncSpeeds(); this.schedulePreview(250); };
    $('#edWind', this.el).onchange = (e) => { this.course.windMode = e.target.value; this.syncForm(); this.schedulePreview(0); };
    $('#edPlay', this.el).onclick = () => this.play(false);
    $('#edTest', this.el).onclick = () => this.play(true);
    // dialog
    $('#dlgCancel', this.el).onclick = () => $('#edDialog', this.el).classList.add('hidden');
    $('#dlgCopy', this.el).onclick = () => { const t = $('#dlgText', this.el); t.select(); try { navigator.clipboard?.writeText(t.value); } catch { document.execCommand('copy'); } this.msg('Copied to clipboard'); };
    $('#dlgOk', this.el).onclick = () => this.doImport();
    this.el.addEventListener('keydown', (e) => e.stopPropagation());
  }

  get hole() { return this.course.holes[this.sel]; }

  /** Small screens show one panel at a time (holes / map / settings); the CSS decides what that means for the screen's shape (see index.html). */
  setTab(t) {
    this.tab = t;
    this.el.dataset.tab = t;
    for (const b of this.el.querySelectorAll('.ed-tabs [data-tab]')) b.classList.toggle('sel', b.dataset.tab === t);
  }

  open(course) {
    this.course = cloneCourse(course);
    this.sel = 0;
    this.visible = true;
    this.setTab('holes');
    this.el.classList.remove('hidden');
    $('#edName', this.el).value = this.course.name;
    $('#edEnemy', this.el).value = String(this.course.enemyRate ?? 1);
    $('#edWind', this.el).value = this.course.windMode || 'breezy';
    this.syncSpeeds();
    this.refresh();
  }

  close() {
    this.visible = false;
    this.el.classList.add('hidden');
    this.game.course = sanitizeCourse(this.course);
    this.game.onEditorClosed();
  }

  /** The speed sliders and their words, from the course (a course without speeds shows the defaults). */
  syncSpeeds() {
    const s = cleanSpeeds(this.course);
    $('#edGreens', this.el).value = s.greens; $('#edFair', this.el).value = s.fairways;
    $('#vGreens', this.el).textContent = `${s.greens.toFixed(1)} ${greensWord(s.greens)}`;
    $('#vFair', this.el).textContent = fairwaysWord(s.fairways);
    $('#edBiome', this.el).value = cleanBiome(this.course.biome);
  }

  msg(t) { const m = $('#edMsg', this.el); m.textContent = t; clearTimeout(this._mt); this._mt = setTimeout(() => (m.textContent = ''), 3500); }

  move(d) {
    const j = this.sel + d, h = this.course.holes;
    if (j < 0 || j >= h.length) return;
    [h[this.sel], h[j]] = [h[j], h[this.sel]];
    this.sel = j; this.refresh();
  }

  refresh() {
    $('#edName', this.el).value = this.course.name;
    $('#edEnemy', this.el).value = String(this.course.enemyRate ?? 1);
    $('#edWind', this.el).value = this.course.windMode || 'breezy';
    this.syncSpeeds();
    this.refreshSaved();
    this.renderList();
    this.syncForm();
    this.schedulePreview(0);
  }

  refreshSaved() {
    const names = Object.keys(listCourses());
    $('#edLoad', this.el).innerHTML = `<option value="">Load saved course…</option>` + names.map((n) => `<option value="${n.replace(/"/g, '&quot;')}">${n}</option>`).join('');
  }

  renderList() {
    const kindLabel = (h) => LAYOUTS.find((l) => l.id === h.kind)?.label || h.kind;
    const side = (h) => (h.kind === 'straight' || h.kind === 'carry' ? '' : h.side > 0 ? ' ◀' : ' ▶');
    $('#edList', this.el).innerHTML = this.course.holes.map((h, i) =>
      `<div class="ed-hole ${i === this.sel ? 'sel' : ''}" data-i="${i}"><b>${i + 1}</b><span>${h.name}<small>Par ${h.par} · ${kindLabel(h)}${side(h)} · ${h.length} m</small></span></div>`).join('');
    $('#edList', this.el).onclick = (e) => {
      const row = e.target.closest('.ed-hole');
      if (row) { this.sel = +row.dataset.i; this.renderList(); this.syncForm(); this.schedulePreview(0); }
    };
  }

  syncForm() {
    const h = this.hole;
    const set = (id, v) => { $(id, this.el).value = v; };
    set('#fName', h.name); set('#fPar', h.par); set('#fKind', h.kind); set('#fSide', h.side);
    const [lo, hi] = LENGTH_RANGE[h.par];
    const len = $('#fLen', this.el); len.min = lo; len.max = hi; len.step = 5; len.value = h.length;
    set('#fSeed', h.seed); set('#fLava', h.lava); set('#fBunk', h.bunkers); set('#fTrees', h.trees); set('#fWind', h.wind);
    $('#vLen', this.el).textContent = `${h.length} m`;
    const lbl = (v) => (v === 0 ? 'none' : v === 1 ? 'normal' : `×${v}`);
    $('#vLava', this.el).textContent = lbl(h.lava); $('#vBunk', this.el).textContent = lbl(h.bunkers); $('#vTrees', this.el).textContent = lbl(h.trees);
    $('#vWind', this.el).textContent = `${h.wind} m/s`;
    // the per-hole wind slider only applies in Custom mode; otherwise the course's wind difficulty rolls it
    const custom = (this.course.windMode || 'breezy') === 'custom';
    $('#fWind', this.el).disabled = !custom;
    $('#vWind', this.el).textContent = custom ? ` m/s` : `set by ${(this.course.windMode || 'breezy')} mode`;
  }

  changed() {
    this.syncLabels();
    this.renderList();
    this.schedulePreview(160);
  }

  syncLabels() {
    const h = this.hole;
    const lbl = (v) => (v === 0 ? 'none' : v === 1 ? 'normal' : `×${v}`);
    $('#vLen', this.el).textContent = `${h.length} m`;
    $('#vLava', this.el).textContent = lbl(h.lava); $('#vBunk', this.el).textContent = lbl(h.bunkers); $('#vTrees', this.el).textContent = lbl(h.trees);
    if ((this.course.windMode || 'breezy') === 'custom') $('#vWind', this.el).textContent = ` m/s`;
  }

  schedulePreview(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.renderPreview(), ms);
  }

  renderPreview() {
    if (!this.visible) return;
    const h = this.hole;
    const t0 = performance.now();
    // the preview uses a coarse 1 m grid: identical layout & hazards, ~16x cheaper than the in-game grid
    const hole = generateHole(this.sel, 0, 1.0, { ...h, windMode: this.course.windMode });
    drawHoleMap($('#edMap', this.el), hole);
    $('#edStats', this.el).innerHTML =
      `<b>${hole.layout}</b> · Par ${hole.par} · ${hole.length.toFixed(0)} m centre line · ${hole.ponds.length} lava · ${hole.bunkers.length} bunkers · ${hole.props.length} props · ${(performance.now() - t0).toFixed(0)} ms<br>${this.keyNote()}`;
  }

  /** Which leaderboards this course plays for: a real course's own, or a new set (the key follows every hole's seed, layout and hazards). */
  keyNote() {
    let key; try { key = courseKey(this.course); } catch { return ''; }
    const real = REAL_KEYS.find((x) => x.key === key)?.r;
    if (real) return `✓ Same as <b>${real.short}</b>: its leaderboards (id <code>${key}</code>)`;
    const edited = REAL_KEYS.find((x) => x.r.course.name === this.course.name)?.r;
    return edited ? `✎ Edited from <b>${edited.short}</b>: its own leaderboards now (id <code>${key}</code>)` : `Leaderboard id <code>${key}</code> (holes + seeds)`;
  }

  // ---- persistence & sharing -------------------------------------------------------------------
  save() {
    const name = (this.course.name || '').trim();
    if (!name) { this.msg('Give the course a name first'); return; }
    this.course.name = name;
    saveCourse(sanitizeCourse(this.course));
    this.refreshSaved();
    this.msg(`Saved “${name}”`);
  }

  load(name) {
    if (!name) return;
    const c = listCourses()[name];
    if (c) { this.course = cloneCourse(sanitizeCourse(c)); this.sel = 0; this.refresh(); this.msg(`Loaded “${name}”`); }
    $('#edLoad', this.el).value = '';
  }

  remove() {
    const name = this.course.name;
    if (!listCourses()[name]) { this.msg('That course is not saved'); return; }
    deleteCourse(name);
    this.refreshSaved();
    this.msg(`Deleted “${name}”`);
  }

  showCode() {
    try {
      $('#dlgTitle', this.el).textContent = 'Course code — share it, then paste it with “Import code”';
      $('#dlgText', this.el).value = encodeCourse(this.course);
      $('#dlgOk', this.el).style.display = 'none'; $('#dlgCopy', this.el).style.display = '';
      this._dlgMode = 'export';
      $('#edDialog', this.el).classList.remove('hidden');
    } catch (e) { this.msg(e.message); }
  }

  showImport() {
    $('#dlgTitle', this.el).textContent = 'Paste a course code';
    $('#dlgText', this.el).value = '';
    $('#dlgOk', this.el).style.display = ''; $('#dlgCopy', this.el).style.display = 'none';
    this._dlgMode = 'import';
    $('#edDialog', this.el).classList.remove('hidden');
    $('#dlgText', this.el).focus();
  }

  doImport() {
    try {
      const c = decodeCourse($('#dlgText', this.el).value);
      this.course = cloneCourse(c); this.sel = 0;
      $('#edDialog', this.el).classList.add('hidden');
      this.refresh();
      this.msg(`Imported “${c.name}” (${c.holes.length} holes)`);
    } catch (e) { this.msg('Import failed: ' + e.message); }
  }

  play(testOnly) {
    let course = sanitizeCourse(this.course);
    if (testOnly) course = { ...course, name: course.name + ' (test hole)', holes: [course.holes[this.sel]], holeOffset: this.sel };   // keeps its place on the difficulty scale
    this.visible = false;
    this.el.classList.add('hidden');
    this.game.course = sanitizeCourse(this.course);
    this.game.playCustom(course);
  }
}
