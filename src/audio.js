// Fully procedural WebAudio so the game ships without audio assets.
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.started = false;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp); comp.connect(this.ctx.destination);
    // shared noise buffer
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  resume() {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    if (this.ctx && !this.started) { this.started = true; this.ambient(); }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }

  _noise({ dur = 0.3, type = 'lowpass', f0 = 1000, f1 = 200, q = 1, gain = 0.4, attack = 0.005, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const c = this.ctx, t = c.currentTime + delay;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  _tone({ f0 = 440, f1 = 440, dur = 0.2, type = 'sine', gain = 0.3, attack = 0.005, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  whoosh(power = 1) { this._noise({ dur: 0.35, type: 'bandpass', f0: 300, f1: 1800 + power * 1500, q: 1.2, gain: 0.25 * power + 0.05, attack: 0.18 }); }
  hit(power = 1) {
    this._noise({ dur: 0.08, type: 'highpass', f0: 3000, f1: 1500, gain: 0.5 });
    this._tone({ f0: 180, f1: 60, dur: 0.18, type: 'sine', gain: 0.5 * (0.4 + power * 0.6) });
  }
  putt() { this._tone({ f0: 900, f1: 500, dur: 0.07, type: 'triangle', gain: 0.3 }); this._noise({ dur: 0.05, type: 'highpass', f0: 4000, f1: 3000, gain: 0.2 }); }
  thud(speed = 5, soft = false) {
    const g = Math.min(0.4, speed * 0.03);
    this._tone({ f0: soft ? 110 : 150, f1: 50, dur: 0.14, type: 'sine', gain: g });
    this._noise({ dur: 0.1, type: 'lowpass', f0: soft ? 600 : 1500, f1: 200, gain: g * 0.8 });
  }
  clack() { this._tone({ f0: 1400, f1: 700, dur: 0.06, type: 'square', gain: 0.15 }); this._noise({ dur: 0.05, type: 'highpass', f0: 3000, f1: 2000, gain: 0.2 }); }
  explosion(size = 1) {
    this._noise({ dur: 1.2 * size, type: 'lowpass', f0: 2500, f1: 60, gain: 0.9, attack: 0.01 });
    this._tone({ f0: 90, f1: 30, dur: 0.9 * size, type: 'sine', gain: 0.8 });
  }
  thunder() {
    this._noise({ dur: 0.12, type: 'highpass', f0: 3500, f1: 2000, gain: 0.6 });
    this._noise({ dur: 2.4, type: 'lowpass', f0: 600, f1: 40, gain: 0.8, attack: 0.05, delay: 0.1 });
    this._tone({ f0: 55, f1: 28, dur: 1.5, type: 'sine', gain: 0.5, delay: 0.1 });
  }
  pickup() { [523, 659, 784, 1046].forEach((f, i) => this._tone({ f0: f, f1: f, dur: 0.18, type: 'triangle', gain: 0.22, delay: i * 0.07 })); }
  cup() { this._tone({ f0: 300, f1: 200, dur: 0.12, type: 'triangle', gain: 0.4 }); this._tone({ f0: 200, f1: 150, dur: 0.2, type: 'sine', gain: 0.4, delay: 0.12 }); this._noise({ dur: 0.2, type: 'bandpass', f0: 2000, f1: 1000, gain: 0.2, delay: 0.05 }); }
  groan(big = false) {
    const f = big ? 60 : 95 + Math.random() * 40;
    this._tone({ f0: f * 1.3, f1: f * 0.7, dur: 0.9, type: 'sawtooth', gain: 0.07, attack: 0.15 });
    this._noise({ dur: 0.9, type: 'bandpass', f0: f * 4, f1: f * 2, q: 3, gain: 0.05, attack: 0.2 });
  }
  hurt() { this._tone({ f0: 200, f1: 90, dur: 0.25, type: 'sawtooth', gain: 0.25 }); this._noise({ dur: 0.15, type: 'lowpass', f0: 800, f1: 200, gain: 0.3 }); }
  splat() { this._noise({ dur: 0.18, type: 'lowpass', f0: 900, f1: 150, gain: 0.35 }); }
  click() { this._tone({ f0: 1200, f1: 900, dur: 0.04, type: 'square', gain: 0.1 }); }
  meter() { this._tone({ f0: 800, f1: 1000, dur: 0.06, type: 'triangle', gain: 0.18 }); }
  bad() { this._tone({ f0: 180, f1: 100, dur: 0.35, type: 'sawtooth', gain: 0.2 }); }
  beepMine() { this._tone({ f0: 1500, f1: 1500, dur: 0.05, type: 'square', gain: 0.08 }); }
  sizzle() { this._noise({ dur: 0.8, type: 'bandpass', f0: 3000, f1: 800, q: 2, gain: 0.35 }); }
  bash() { this._noise({ dur: 0.2, type: 'bandpass', f0: 500, f1: 1800, q: 1, gain: 0.3, attack: 0.1 }); }

  /** Wind howl follows the actual wind: louder, brighter and gustier as it picks up. */
  setWind(speed) {
    if (!this.ctx || !this.windGain) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.02 + Math.min(1, speed / 14) * 0.2, t, 0.4);
    this.windFilter.frequency.setTargetAtTime(300 + speed * 70, t, 0.4);
    this.windLfoGain.gain.setTargetAtTime(150 + speed * 40, t, 0.4);
  }

  ambient() {
    if (!this.ctx) return;
    const c = this.ctx;
    // wind: filtered looping noise with slow modulation
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 400; f.Q.value = 0.7;
    const g = c.createGain(); g.gain.value = 0.05;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.11;
    const lg = c.createGain(); lg.gain.value = 250;
    lfo.connect(lg); lg.connect(f.frequency); lfo.start();
    src.connect(f); f.connect(g); g.connect(this.master); src.start();
    this.windFilter = f; this.windGain = g; this.windLfoGain = lg;
    // dark drone
    for (const fr of [43, 64.5]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160;
      const og = c.createGain(); og.gain.value = 0.035;
      o.connect(lp); lp.connect(og); og.connect(this.master); o.start();
    }
  }
}
