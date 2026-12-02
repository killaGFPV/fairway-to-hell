import { coarsePointer } from './device.js';

const $ = (id) => document.getElementById(id);

const AIM_PER_PX = 0.0035;          // radians of aim per pixel of horizontal drag (the same feel as right-drag with a mouse)
const DIST_PER_PX = 0.22;           // metres of target distance per pixel of vertical drag (putts are much finer)
const PUTT_PER_PX = 0.02;
const DRAG_SLOP = 8;                // px before a touch counts as a drag; the axis it starts along is kept for the rest of the drag
const SWING_LABEL = { idle: 'SWING', back: 'POWER', down: 'STRIKE' };

const HTML = `
  <button id="tSwing" class="tb">SWING</button>
  <button id="tBash" class="tb"><span class="gl">⚔</span><small>BASH</small></button>
  <button id="tCancel" class="tb"><span class="gl">✕</span><small>CANCEL</small></button>
  <button id="tUp" class="tb sq aimonly"><span class="gl">▲</span></button>
  <button id="tDown" class="tb sq aimonly"><span class="gl">▼</span></button>
  <button id="tAuto" class="tb sq aimonly"><span class="gl">⌖</span><small>AUTO</small></button>
  <div id="tIcons"><button id="tPause" class="tb ic">⏸</button><button id="tMute" class="tb ic">🔊</button><button id="tFull" class="tb ic">⛶</button></div>`;

/**
 * Touch controls for phones and tablets. Everything the keyboard and mouse do is reachable with fingers:
 *   drag the view        left/right aims, up/down sets the target distance (the W/S keys)
 *   SWING                the big button: tap to start, tap to lock power, tap to strike (Space / left click)
 *   BASH, ✕ CANCEL, ▲▼ distance (hold), ⌖ AUTO aim (R), ⏸ pause, 🔊 sound, ⛶ full screen
 *   tap a club, a shot shape or a powerup in the panels to use it; tap the rival window to change its view
 * It also keeps the page's layout classes up to date (compact on small screens, portrait on an upright phone) and drives the HUD styles in index.html.
 */
export class TouchControls {
  constructor(game) {
    this.g = game;
    this.on = false;
    this.root = $('touch');
    this.root.innerHTML = HTML;
    this.el = {};
    for (const e of this.root.querySelectorAll('[id]')) this.el[e.id] = e;
    this.cache = {};
    this.drag = null;
    this.wasPortrait = false;

    this.bindButtons();
    this.bindPanels();
    this.bindCanvas();
    window.addEventListener('pointerdown', () => game.audio.resume(), true);       // browsers only start audio from a touch/click
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.on) this.keepAwake(); });
    window.addEventListener('resize', () => this.layout());
    window.addEventListener('orientationchange', () => this.layout());
    this.layout();
    if (coarsePointer()) this.enable();
    else window.addEventListener('touchstart', () => this.enable(), { once: true, passive: true });
  }

  enable() {
    if (this.on) return;
    this.on = true;
    document.body.classList.add('touch');
    this.el.tFull.style.display = document.fullscreenEnabled ? '' : 'none';           // (iPhones cannot fullscreen a page: add it to the home screen instead)
    this.keepAwake();
  }

  async keepAwake() { try { this.lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed right now: fine */ } }
  buzz(ms = 8) { try { navigator.vibrate?.(ms); } catch { /* unsupported */ } }

  // ---- layout -------------------------------------------------------------------------------------
  layout() {
    const w = innerWidth, h = innerHeight, c = document.body.classList;
    c.toggle('compact', Math.min(w, h) < 600);
    const portrait = h > w && Math.min(w, h) < 600;                                      // a phone held upright (the game needs the width)
    c.toggle('portrait', portrait);
    this.wasPortrait = portrait;
  }

  playing() { return !this.g.ui.el.hud.classList.contains('hidden') && !this.g.editor.isOpen; }

  // ---- buttons ------------------------------------------------------------------------------------
  /** Fire on the finger going down (not on release): a swing click that waits for the lift-off feels late. */
  tap(el, fn) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.classList.add('down'); this.buzz(); fn(e); });
    const up = () => el.classList.remove('down');
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, up);
  }

  hold(el, key) {
    const g = this.g;
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); el.classList.add('down'); g.keys.add(key); });
    const up = () => { el.classList.remove('down'); g.keys.delete(key); };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, up);
  }

  bindButtons() {
    const g = this.g, e = this.el;
    this.tap(e.tSwing, () => g.onAction());
    this.tap(e.tBash, () => g.bash());
    this.tap(e.tCancel, () => g.cancelSwing('Swing cancelled'));
    this.tap(e.tAuto, () => g.reaim());
    this.hold(e.tUp, 'w');
    this.hold(e.tDown, 's');
    this.tap(e.tPause, () => g.pause(true));
    this.tap(e.tMute, () => { g.audio.setMuted(!g.audio.muted); g.ui.toast(g.audio.muted ? 'Sound off' : 'Sound on'); });
    this.tap(e.tFull, async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else { await document.documentElement.requestFullscreen(); await screen.orientation?.lock?.('landscape'); }
      } catch { /* the browser said no */ }
    });
  }

  /** The existing HUD panels become tappable: club and shape chips, powerup slots, the rival window. */
  bindPanels() {
    const g = this.g, ui = g.ui;
    const on = (el, fn) => el.addEventListener('pointerdown', (ev) => { if (!this.on) return; ev.preventDefault(); fn(ev); });
    on(ui.el.clubList, (ev) => { const id = ev.target.closest('span')?.dataset.id; if (id) g.selectClub(id); });
    on(ui.el.shapeList, (ev) => {
      const chip = ev.target.closest('span'), id = chip?.dataset.id;
      if (!id) return;
      if (!chip.classList.contains('sel')) g.setShape(id);
      else if (document.body.classList.contains('compact')) g.cycleShape(1);       // (on a phone only the chosen shape is shown: tapping it steps to the next)
    });
    on(ui.el.powerups, (ev) => { const id = ev.target.closest('.slot')?.dataset.id; if (id) g.usePowerup(id); });
    on(ui.el.pip, (ev) => { if (ev.target.closest('#pipHead')) g.cyclePipTarget(); else g.cyclePipView(); });
  }

  // ---- dragging the view --------------------------------------------------------------------------
  bindCanvas() {
    const g = this.g, c = g.canvas;
    const find = (e) => (this.drag ? [...e.changedTouches].find((t) => t.identifier === this.drag.id) : null);
    c.addEventListener('touchstart', (e) => {
      e.preventDefault();                                                  // also stops the browser sending a fake mouse click after the tap
      this.enable();
      if (g.ui.modalOpen || g.editor.isOpen) return;
      if (g.state === 'intro') { g.onAction(); return; }                   // tap to skip the fly-over
      if (this.drag || e.touches.length > 1) return;
      const t = e.changedTouches[0];
      this.drag = { id: t.identifier, x: t.clientX, y: t.clientY, axis: null, moved: 0 };
    }, { passive: false });
    c.addEventListener('touchmove', (e) => {
      e.preventDefault();
      const t = find(e), d = this.drag;
      if (!t || !d) return;
      const dx = t.clientX - d.x, dy = t.clientY - d.y;
      if (!d.axis) {
        d.moved += Math.abs(dx) + Math.abs(dy);
        if (d.moved < DRAG_SLOP) return;
        d.axis = Math.abs(dx) >= Math.abs(dy) ? 'aim' : 'dist';
      }
      d.x = t.clientX; d.y = t.clientY;
      if (g.state !== 'aim' || g.swing.phase !== 'idle') return;
      if (d.axis === 'aim') g.nudgeAim(-dx * AIM_PER_PX);
      else g.nudgeDistance(-dy * (g.isPutter() ? PUTT_PER_PX : DIST_PER_PX));
    }, { passive: false });
    const end = (e) => { if (find(e)) this.drag = null; };
    c.addEventListener('touchend', (e) => { e.preventDefault(); end(e); }, { passive: false });
    c.addEventListener('touchcancel', end);
  }

  // ---- per frame ----------------------------------------------------------------------------------
  set(key, el, text) { if (this.cache[key] !== text) { this.cache[key] = text; el.textContent = text; } }
  flag(key, el, cls, on) { if (this.cache[key] !== on) { this.cache[key] = on; el.classList.toggle(cls, on); } }

  /** Mirrors the game state into body classes (what the HUD shows) and the buttons' labels. Cheap enough to run every frame. */
  update() {
    const g = this.g, body = document.body, ph = g.swing?.phase;
    const playing = this.playing();
    const aiming = playing && g.state === 'aim' && ph === 'idle';
    const swinging = playing && g.state === 'aim' && (ph === 'back' || ph === 'down');
    this.flag('ingame', body, 'ingame', playing);
    this.flag('aiming', body, 'aiming', aiming);
    this.flag('swinging', body, 'swinging', swinging);
    if (body.classList.contains('portrait') && playing && !g.paused && !g.ui.modalOpen) g.pause(true);      // an upright phone: the "turn sideways" screen is up, so wait for the player
    if (!this.on) return;
    const e = this.el;
    this.set('swing', e.tSwing, g.state === 'intro' ? 'SKIP' : SWING_LABEL[ph] || '…');
    this.flag('swingOff', e.tSwing, 'off', !(g.state === 'intro' || (g.state === 'aim' && (ph === 'idle' || ph === 'back' || ph === 'down'))));
    this.flag('bashOff', e.tBash, 'off', g.bashCd > 0 || !['aim', 'walk', 'flight'].includes(g.state));
    this.set('mute', e.tMute, g.audio.muted ? '🔇' : '🔊');
  }
}
