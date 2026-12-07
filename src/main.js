import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { clamp, lerp, mulberry32, wrapAngle } from './util.js';
import { makeVoxelMaterial, voxelUniforms, windUniforms, reliefUniforms, setVoxelDetail } from './voxel.js';
import { Abyss } from './abyss.js';
import { Terrain, SURF, SURF_PROPS, surfProps } from './terrain.js';
import { speedText } from './speeds.js';
import { generateHole, PARS } from './course.js';
import { PropField, makePinModel } from './props.js';
import { Ball, BALL_R, CLUBS, SHAPES, shapesFor, Colliders, computeShot, evalLie, previewShot, previewPutt } from './physics.js';
import { Golfer, BASH_IMPACT } from './golfer.js';
import { EnemySystem, ENEMY_TYPES } from './enemies.js';
import { FX } from './fx.js';
import { Sky, SKY_PRESETS } from './sky.js';
import { CameraRig } from './camera.js';
import { MiniPutt } from './miniputt.js';
import { ClubDurability } from './durability.js';
import { PerfGovernor, PERF_LEVELS } from './perf.js';
import { scoreReward, rewardText } from './rewards.js';
import { NavGrid } from './navigation.js';
import { LATE, ZONE, markerSpeed, markerError, shapeLabel } from './swingmeter.js';
import { ShotPlanner } from './shotplan.js';
import { CourseEditor } from './editor.js';
import { randomCourse, sanitizeCourse, decodeCourse, randomName, cleanText, WIND_MODES } from './courses.js';
import { Net, Library, settings } from './net.js';
import { NetUI, inviteLink } from './netui.js';
import { Scoreboard, MODES, fmtToPar } from './versus.js';
import { RemotePlayer, PIP_VIEWS } from './remote.js';
import { OUTFITS, SKINS, HAIRS, CLUBSETS, loadLook, saveLook, randomLook } from './looks.js';
import { preloadModels } from './preload.js';
import { MineSystem, StormSystem, POWERUPS, POWERUP_ORDER, rollChoices } from './powerups.js';
import { GameAudio } from './audio.js';
import { UI } from './ui.js';
import { TouchControls } from './touch.js';
import { defaultQuality } from './device.js';
import { RecordBook, courseInfo, cleanRecord, fmtTime, BOARDS } from './records.js';
import { weatherOf, describeWeather, cleanWeather } from './weather.js';
import { RecordsUI } from './recordsui.js';

// cell = terrain voxel size in metres (v0.2 halved all of these: 4x the voxel columns).
// relief = size in metres of the small voxels the ground's surface is drawn with (shader only, see voxel.js); 0 = plain flat tops.
// sub  = model voxel subdivision per axis (2 => 8x the voxels in every character and prop).
const QUALITY = {
  low: { label: 'Performance', cell: 0.4, relief: 0, sub: 1, shadow: 1024, extent: 70, bloom: false, pr: 1, msaa: 0, terrainShadows: false, cull: 280, propCull: 220, lodHi: 40, lodFar: 120, rebuildMs: 3 },
  high: { label: 'High', cell: 0.25, relief: 0.02, sub: 2, shadow: 2048, extent: 75, bloom: true, pr: 1.5, msaa: 4, terrainShadows: true, cull: 340, propCull: 260, lodHi: 55, lodFar: 170, rebuildMs: 3 },
  ultra: { label: 'Ultra Voxel', cell: 0.175, relief: 0.02, sub: 2, shadow: 4096, extent: 85, bloom: true, pr: 1.75, msaa: 4, terrainShadows: true, cull: 360, propCull: 280, lodHi: 60, lodFar: 180, rebuildMs: 2.5 },
};

const TOP_HOLD = 0.3;         // seconds the power meter waits at 100% for the second click before the swing cancels itself
const WALK_SPEED = 14;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

class Game {
  constructor() {
    const params = new URLSearchParams(location.search);
    this.qKey = defaultQuality();
    if (!QUALITY[this.qKey]) this.qKey = 'high';
    this.q = QUALITY[this.qKey];

    this.canvas = document.getElementById('c');
    this.ui = new UI();
    this.audio = new GameAudio();
    this.initRenderer();

    this.scene = new THREE.Scene();
    this.sky = new Sky(this.scene);
    this.sky.enableShadows(true);
    this.sky.setShadowQuality(this.q.shadow, this.q.extent);
    this.camera = new CameraRig(innerWidth / innerHeight);
    this.initPost();
    const savedSky = localStorage.getItem('fth_sky');
    this.applySky(SKY_PRESETS[savedSky] ? savedSky : 'cloudy');          // daytime by default; 'hell' is the original look

    setVoxelDetail(this.q.sub);
    this.voxMat = makeVoxelMaterial();
    this.abyss = new Abyss(this.scene);
    this.fx = new FX(this.scene);
    this.props = new PropField({ shadows: true });
    this.scene.add(this.props.group);
    this.look = loadLook();                           // how this player's golfer and clubs look (chosen on the title screen)
    this.golfer = new Golfer(this.voxMat, this.look);
    this.scene.add(this.golfer.root);
    this.ball = new Ball();
    this.initBallVisuals();
    this.enemies = new EnemySystem(this.scene, this.voxMat, this.fx);
    this.enemies.onKill = (e) => this.onEnemyKill(e);
    this.enemies.onPlayerHit = (d, e) => this.onPlayerHit(d, e);
    this.enemies.onSpawn = (e) => { if (Math.random() < 0.6) this.audio.groan(e.type === 'brute'); };
    this.mines = new MineSystem(this);
    this.storm = new StormSystem(this);
    this.miniputt = new MiniPutt(this.scene, this.voxMat);
    this.world = { terrain: null, wind: { x: 0, z: 0, speed: 0 }, colliders: new Colliders(), cup: null, enemies: this.enemies.list, obstacles: this.miniputt.obstacles, time: 0 };
    this.initPreview();

    // run state
    this.state = 'loading';
    this.time = 0;
    this.keys = new Set();
    this.holeIndex = 0;
    this.seed = 12345;
    this.hp = 100; this.maxHp = 100;
    this.kills = 0; this.score = 0;
    this.inv = {}; this.armed = { explosive: false, hellfire: false, anchor: false };
    this.ballMods = { explosive: false, fire: false };
    this.card = [];
    this.records = new RecordBook();                 // this device's leaderboards (see records.js)
    this.roundTime = 0; this.powerupsUsed = 0;       // what the round's record is made of, besides the card and the score
    this.clubIdx = 0;
    this.dur = new ClubDurability();                 // club durability: bashing wears clubs out (see wearClub)
    this.shapeId = 'normal'; this.shapeByClub = {};      // chosen shot shape, remembered per club
    this.planner = new ShotPlanner();                    // distance <-> power, from simulations of the real ball
    this.plan = null; this.planText = ''; this.targetDist = null; this.targetAuto = true; this.adjusting = false; this.tdHold = 0; this.liveT = 0;
    this.aimYaw = 0;
    this.swing = this.newSwing();
    this.followT = 0;
    this.strokes = 0;
    this.mp = { decided: false, accepted: false, putts: 0, success: false };
    this.lastShot = null;
    this.lie = null;
    this.previewDirty = true;
    this.bashCd = 0;
    this.timers = [];
    this.stateT = 0;
    this.paused = false;
    this.hole = null; this.terrain = null; this.pin = null;
    this.frames = 0; this.fps = 60; this.frameAcc = 0;
    this.perfLevel = PERF_LEVELS[0];
    this.perf = new PerfGovernor({ targetFps: 60, onChange: (i, lv) => this.applyPerf(lv) });
    this.perf.enabled = new URLSearchParams(location.search).get('perf') !== 'off';   // ?perf=off pins the preset (benchmarking)
    this.reliefOn = new URLSearchParams(location.search).get('relief') !== 'off';     // ?relief=off draws the ground with plain flat tops (comparing)
    this.applyRelief();
    this.statsLogT = 0;

    const savedWind = localStorage.getItem('fth_wind');
    this.windMode = WIND_MODES.some((w) => w.id === savedWind) ? savedWind : 'breezy';
    this.curWind = { x: 0, z: 0, speed: 0 };
    const savedHoles = +localStorage.getItem('fth_holes');
    this.holeCount = savedHoles === 18 ? 18 : 9;       // length of a freshly generated course: 9 or 18 holes
    this.course = this.randomDefaultCourse();
    this.net = new Net();                            // online play: rooms, rivals, the shared course library
    this.vs = null;                                  // the multiplayer session while one is running (see "online" below)
    this.pipCam = new THREE.PerspectiveCamera(36, 1.6, 0.2, 1500);
    this.netui = new NetUI(this);
    this.recordsUI = new RecordsUI(this);
    this.editor = new CourseEditor(this);
    this.fromEditor = false;
    this.bindNet();
    this.bindInput();
    this.touch = new TouchControls(this);
    window.addEventListener('resize', () => { this.resize(); if (this.vs) this.vs.pipRect = null; });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(true); });
    window.__game = this;

    this.applyCourseParam();
    this.showTitle();
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
    this.handleLaunchParams();
  }

  // ---- setup -----------------------------------------------------------------------------------
  initRenderer() {
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: this.q.msaa === 0, powerPreference: 'high-performance', stencil: false });
    r.setPixelRatio(Math.min(devicePixelRatio, this.q.pr));
    r.setSize(innerWidth, innerHeight, false);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    this.renderer = r;
    this.pr = Math.min(devicePixelRatio, this.q.pr);
  }

  initPost() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.q.msaa });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera.active);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.62, 0.7, 0.82);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.setPixelRatio(this.pr);
    this.composer.setSize(innerWidth, innerHeight);
  }

  /** Voxel detail is baked into model geometry, so switching presets reloads the page. */
  applyQuality(key) {
    localStorage.setItem('fth_q', key);
    const u = new URL(location.href);
    u.searchParams.delete('q');
    location.href = u.toString();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.resize(w / h);
  }

  initBallVisuals() {
    const geo = new THREE.IcosahedronGeometry(BALL_R, 2);
    this.ballMesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x2a2a2a }));
    this.ballMesh.castShadow = true;
    this.scene.add(this.ballMesh);
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.15, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ballShadow);
    this.ballRing = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.22, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.9, 1.1), transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
    this.ballRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.ballRing);
  }

  initPreview() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(800 * 3), 3));
    g.setDrawRange(0, 0);
    this.arc = new THREE.Line(g, new THREE.LineBasicMaterial({ color: new THREE.Color(2.4, 2.0, 0.9), transparent: true, opacity: 0.9 }));
    this.arc.frustumCulled = false;
    this.scene.add(this.arc);
    this.arcDots = new THREE.Points(g, new THREE.PointsMaterial({ color: new THREE.Color(2.4, 2.0, 0.9), size: 5, sizeAttenuation: false }));
    this.arcDots.frustumCulled = false;
    this.scene.add(this.arcDots);
    this.landing = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.7, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.6, 0.3), transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    this.landing.rotation.x = -Math.PI / 2;
    this.scene.add(this.landing);
    // gold target marker: a ring on the ground at the chosen distance plus a tall faint beam so it reads from the camera
    this.targetRing = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.2, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.0, 0.6), transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 18, 8, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.7, 0.5), transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.position.y = 9;
    this.targetRing.add(ring, beam);
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);
    this.arc.visible = this.arcDots.visible = this.landing.visible = false;
  }

  newSwing() { return { phase: 'idle', value: 0, power: 0, error: 0, clicked: false, perfect: false, downSpeed: 0, holdT: 0 }; }

  // ---- hole loading ----------------------------------------------------------------------------
  async loadHole(i, { intro = true } = {}) {
    this.state = 'loading';
    this.ui.modal('<h2>Summoning the course…</h2><p class="sub">raising the dead &amp; mowing the fairway</p>');
    await new Promise((r) => setTimeout(r, 40));

    // tear down
    this.enemies.clear(); this.mines.clear(); this.storm.stop(); this.miniputt.clear(); this.fx.clear();
    if (this.terrain) { this.scene.remove(this.terrain.group); this.terrain.dispose(); }
    if (this.pin) this.scene.remove(this.pin);
    this.world.colliders = new Colliders();

    this.holeIndex = i;
    const t0 = performance.now();
    const hole = generateHole(i, this.seed, this.q.cell, { ...(this.course.holes[i] || {}), windMode: this.course.windMode, biome: this.course.biome });
    this.hole = hole;
    const terrain = new Terrain(hole.terrain, {
      shadows: this.q.terrainShadows,
      // start fully detailed around both the tee and the green: the intro fly-over starts at the green
      foci: [{ x: 0, z: 0 }, { x: hole.cup.x, z: hole.cup.z }],
      lodScale: this.perfLevel.lodScale,
    });
    terrain.props = surfProps(this.course);                          // this course's green and fairway speeds
    this.terrain = terrain;
    this.golfer.setTerrain(terrain);
    if (this.vs) { for (const r of this.vs.remotes.values()) r.setTerrain(terrain); this.vs.phase = 'play'; this.vs.uiReady = false; this.vs.waitText = ''; this.vs.dirty = true; }
    terrain.carveCup(hole.cup.x, hole.cup.z, 0.55, Math.max(0.23, this.q.cell * 0.75));
    this.scene.add(terrain.group);
    this.props.populate(hole.props, terrain, this.world.colliders);
    this.nav = new NavGrid(terrain, this.world.colliders);          // walking routes: around trees, tombstones, rocks and lava
    this.walkPath = null;
    this.fx.setTerrain(terrain);
    this.world.terrain = terrain;
    // live wind: the hole's base wind modulated by gusts and a slowly drifting direction (see updateWind)
    this.curWind = { x: hole.wind.x, z: hole.wind.z, speed: hole.wind.speed };
    this.world.wind = this.curWind;
    this.enemies.wind = this.curWind;
    this.world.cup = { x: hole.cup.x, z: hole.cup.z };
    this.cupV = new THREE.Vector3(hole.cup.x, terrain.heightAt(hole.cup.x, hole.cup.z), hole.cup.z);
    const pm = this.pinGeo || (this.pinGeo = makePinModel());
    this.pin = new THREE.Group();
    const pole = new THREE.Mesh(pm.pole, this.voxMat);
    this.flag = new THREE.Mesh(pm.flag, this.voxMat);
    this.flag.position.y = pm.pivotY;
    pole.castShadow = this.flag.castShadow = true;
    this.pin.add(pole, this.flag);
    this.pin.position.copy(this.cupV); this.pin.position.y += 0.5;
    this.scene.add(this.pin);
    // the ball can hit the pole and the cloth (see physics.pinCollide); the cloth moves with the wind, so its matrix is refreshed every frame in updatePin
    this.world.pin = { x: this.cupV.x, z: this.cupV.z, y0: this.cupV.y + 0.5, h: pm.pivotY + 0.1, r: 0.05, flag: { inv: new THREE.Matrix4(), x0: 0.05, x1: 1.4, y0: -0.9, y1: 0, t: 0.05 } };
    this.ui.buildMinimap(terrain);
    this.cullT = 0;
    this.genMs = performance.now() - t0;

    // reset hole state
    this.strokes = 0;
    this.mp = { decided: false, accepted: false, putts: 0, success: false };
    this.lastShot = null;
    this.armed = { explosive: false, hellfire: false, anchor: false };
    this.ballMods = { explosive: false, fire: false };
    this.swing = this.newSwing();
    const h = terrain.heightAt(0, 0);
    this.ball.place(0, h + BALL_R + 0.02, 0);
    this.ballMesh.visible = true;
    this.golfer.revive(); this.golfer.celebrate = false;
    this.aimYaw = this.suggestAim();
    this.clubIdx = this.autoClub();
    this.golfer.setClub(CLUBS[this.clubIdx]);
    this.updateGolferStance();
    this.lie = evalLie(terrain, this.ball.pos.x, this.ball.pos.z);
    this.previewDirty = true;
    this.enemies.resetSpawnTimer(this.difficultyHole());              // first creature arrives late on early holes
    this.camera.initialised = false;
    this.ui.closeModal();
    this.ui.show(true);
    this.ui.setClub(this.clubIdx);

    if (intro) {
      this.state = 'intro'; this.stateT = 0;
      const dir = new THREE.Vector3(Math.sin(this.aimYaw), 0, Math.cos(this.aimYaw));
      this.camera.startIntro(this.cupV, dir);
      this.ui.banner(`HOLE ${i + 1}`, `${hole.name} · ${hole.layout} · Par ${hole.par} · ${hole.length.toFixed(0)} m`);
    } else this.beginAim();
    if (i === 0) {                                                   // at the start of a round: how the greens and fairways play, and what the weather (the difficulty) does
      this.ui.toast(`This course: ${speedText(this.course)}`, 'gold', 4500);
      this.ui.toast(describeWeather(this.skyId), this.weather.spawn >= 2 ? 'bad' : 'gold', 5200);
    }
  }

  // ---- title / run lifecycle -------------------------------------------------------------------
  /** A fresh random 9-hole course with the classic par mix; `random` marks it as re-rolled on every run. */
  randomDefaultCourse() {
    const seed = (Math.random() * 1e9) | 0;
    this.seed = seed;
    return { ...randomCourse(mulberry32(seed), this.holeCount, 'Random Course', true, this.windMode), random: true };
  }

  /** Length of freshly generated courses (9 or 18 holes); generates a new random course of that length. */
  setHoleCount(n) {
    this.holeCount = n === 18 ? 18 : 9;
    localStorage.setItem('fth_holes', String(this.holeCount));
    this.course = this.randomDefaultCourse();
  }

  showTitle() {
    this.paused = false;
    this.state = 'loading';
    this.loadHole(0, { intro: false }).then(() => { this.state = 'title'; this.renderTitle(); });
  }

  renderTitle() {
    const opts = Object.entries(QUALITY).map(([k, q]) => `<span class="opt ${k === this.qKey ? 'sel' : ''}" data-q="${k}">${q.label}</span>`).join('');
    const c = this.course;
    const skyOpts = Object.entries(SKY_PRESETS).map(([k, s]) => `<span class="opt ${k === this.skyId ? 'sel' : ''}" data-s="${k}" title="${esc(describeWeather(k))}">${s.label}</span>`).join('');
    const windSel = c.random ? this.windMode : c.windMode;
    const wopts = WIND_MODES.map((w) => `<span class="opt ${w.id === windSel ? 'sel' : ''} ${c.random ? '' : 'dim'}" data-w="${w.id}" title="${w.blurb}">${w.label}</span>`).join('');
    const windNote = c.random ? 'Each hole rolls its own wind strength and direction, with gusts. It bends your shots, flies the flag and sways the trees.' : `Custom course – its wind is set in the editor (${(WIND_MODES.find((w) => w.id === c.windMode) || { label: 'Custom per-hole' }).label}).`;
    this.ui.show(false);
    this.ui.modal(`
      <div class="tl-left">
        <h1>FAIRWAY TO HELL</h1>
        <div class="sub">golf after the apocalypse</div>
        <p>The world ended. The back nine didn't. Play the course, putt for powerups,<br/>and don't let the clubhouse crowd catch you on the green.</p>
        <p style="margin:10px 0 2px">Course: <b style="color:#ffc15a">${c.name}</b> — ${c.holes.length} hole${c.holes.length > 1 ? 's' : ''}${c.random ? ' · freshly generated each round, with random green and fairway speeds' : ` · custom · ${speedText(c)}`}</p>
      </div>
      <div class="tl-right">
      <div class="lbl">Your name <small style="letter-spacing:0;text-transform:none">(leaderboards &amp; multiplayer)</small></div>
      <input id="titleName" class="titleName" maxlength="16" spellcheck="false" placeholder="Enter your name" value="${esc(settings.name || '')}" />
      <div class="opts" id="qopts">${opts}</div>
      <div class="lbl" style="margin-top:10px">Weather <small style="letter-spacing:0;text-transform:none">(sets the difficulty)</small></div>
      <div class="opts" id="sopts">${skyOpts}</div>
      <p id="wxnote" style="font-size:12px;color:#d9b88c;margin:2px 0 8px">${esc(describeWeather(this.skyId))}</p>
      <div class="lbl" style="margin-top:6px">Course length</div>
      <div class="opts" id="hopts">${[9, 18].map((n) => `<span class="opt ${(c.random ? this.holeCount : c.holes.length) === n ? 'sel' : ''} ${c.random ? '' : 'dim'}" data-h="${n}">${n} holes</span>`).join('')}</div>
      <div class="lbl" style="margin-top:6px">Wind difficulty</div>
      <div class="opts" id="wopts">${wopts}</div>
      <p id="wnote" style="font-size:12px;color:#a88a76;margin:2px 0 8px">${windNote}</p>
      <p style="font-size:12px;color:#a88a76">Voxel resolution &amp; effects: higher settings = more voxels, shadows and bloom.</p>
      <div class="grid">${this.touch?.on ? `
        <div><b>Drag ↔</b> aim</div><div><b>Drag ↕</b> target distance</div><div><b>SWING</b> tap 3 times: start, lock power, strike</div>
        <div><b>BASH</b> club nearby creatures (wears your club out!)</div><div><b>Tap a club</b> to switch · <b>a shape</b> to shape the shot</div><div><b>Tap a powerup</b> to use it</div>
        <div><b>⌖</b> re-aim at the target</div><div><b>✕</b> cancel a swing · <b>⏸</b> pause</div>` : `
        <div><b><span class="kbd">A</span> <span class="kbd">D</span></b> aim</div><div><b><span class="kbd">W</span> <span class="kbd">S</span></b> target distance</div><div><b><span class="kbd">Q</span> <span class="kbd">E</span></b> change club</div>
        <div><b><span class="kbd">Space</span></b> swing (3 clicks)</div><div><b><span class="kbd">F</span></b> bash (wears your club out!)</div><div><b><span class="kbd">T</span></b> shot shape (stinger, flop…)</div>
        <div><b><span class="kbd">1-7</span></b> use powerups</div><div><b><span class="kbd">R</span></b> re-aim at target</div>
        <div><b><span class="kbd">Esc</span> <span class="kbd">X</span></b> cancel a swing (or right-click)</div><div><b>Right-drag</b> aim with mouse</div>
        <div><b><span class="kbd">M</span></b> mute</div><div><b><span class="kbd">Esc</span></b> pause (when not swinging)</div>`}
      </div>
      </div>`,
      [
        { label: 'TEE OFF', key: 'Enter', cb: () => this.startRun() },
        { label: '🌐 MULTIPLAYER', cls: 'alt', key: 'P', cb: () => this.netui.openLobby() },
        { label: '🎨 GOLFER', cls: 'alt', key: 'G', cb: () => this.openCustomizer() },
        { label: '📚 COURSES', cls: 'alt', key: 'L', cb: () => this.netui.openLibrary({ ctx: 'title' }) },
        { label: '🏆 RECORDS', cls: 'alt', key: 'R', cb: () => this.recordsUI.open() },
        { label: '⛳ COURSE EDITOR', cls: 'alt', key: 'C', cb: () => this.openEditor() },
        { label: '🎲 NEW RANDOM COURSE', cls: 'alt', key: 'N', cb: () => { this.course = this.randomDefaultCourse(); this.showTitle(); } },
      ]);
    this.ui.el.card.classList.add('title');           // (a phone lays the title screen out differently: the buttons first, the settings beside or below)
    const nameBox = document.getElementById('titleName');
    nameBox.oninput = () => { settings.name = cleanText(nameBox.value, 16); };
    nameBox.onkeydown = (e) => { if (e.key === 'Enter') nameBox.blur(); };
    document.getElementById('sopts').onclick = (e) => {
      const id = e.target.dataset?.s;
      if (!id || !SKY_PRESETS[id]) return;
      this.applySky(id);                                  // live: the menu background changes immediately
      document.querySelectorAll('#sopts .opt').forEach((o) => o.classList.toggle('sel', o.dataset.s === id));
      document.getElementById('wxnote').textContent = describeWeather(id);
    };
    document.getElementById('hopts').onclick = (e) => {
      const n = +e.target.dataset?.h;
      if (!n || !this.course.random || n === this.holeCount) return;        // a custom course has the holes it was built with
      this.holeCount = n; localStorage.setItem('fth_holes', String(n));
      this.course = this.randomDefaultCourse();
      this.showTitle();
    };
    document.getElementById('wopts').onclick = (e) => {
      const id = e.target.dataset?.w;
      if (!id || !this.course.random) return;            // custom courses carry their own wind setting
      this.windMode = id; this.course.windMode = id;
      localStorage.setItem('fth_wind', id);
      document.querySelectorAll('#wopts .opt').forEach((o) => o.classList.toggle('sel', o.dataset.w === id));
    };
    document.getElementById('qopts').onclick = (e) => {
      const k = e.target.dataset?.q;
      if (!k || k === this.qKey) return;
      this.applyQuality(k);
    };
  }

  openEditor() {
    this.ui.closeModal();
    this.ui.show(false);
    this.state = 'title';
    this.editor.open(this.course);
  }

  // ---- golfer customiser (title screen) -----------------------------------------------------------
  /** Outfit / skin / hair / club colours, shown live on the golfer: the camera orbits him while he takes practice swings. */
  openCustomizer() {
    this.ui.closeModal();
    this.customizing = true;
    this.golfer.setClub(CLUBS[0]);
    this.renderLooks();
    this.ui.el.looks.classList.remove('hidden');
  }

  renderLooks() {
    const hex = (c) => '#' + (c ?? 0x888888).toString(16).padStart(6, '0');
    const row = (key, label, list, css) => `<div class="lk-row"><div class="lbl">${label} <b>${esc(list[this.look[key]].name)}</b></div><div class="lk-sw">${list.map((it, i) => `<span class="sw ${this.look[key] === i ? 'sel' : ''}" data-k="${key}" data-v="${i}" title="${esc(it.name)}" style="${css(it)}"></span>`).join('')}</div></div>`;
    this.ui.el.looks.innerHTML = `<div class="lk-title">🎨 YOUR GOLFER</div>
      ${row('o', 'Outfit', OUTFITS, (o) => `background:linear-gradient(135deg, ${hex(o.polo)} 55%, ${hex(o.shorts)} 55%)`)}
      ${row('s', 'Skin', SKINS, (s) => `background:${hex(s.c)}`)}
      ${row('h', 'Hair', HAIRS, (h) => (h.c === null ? 'background:repeating-linear-gradient(45deg,#777 0 3px,#444 3px 6px)' : `background:${hex(h.c)}`))}
      ${row('c', 'Clubs', CLUBSETS, (c) => `background:${hex(c.head)};box-shadow:inset 0 0 0 3px ${hex(c.shaft)}`)}
      <div class="lk-btns"><button class="b alt" id="lkRand">🎲 RANDOM</button><button class="b" id="lkDone">DONE</button></div>
      <div class="lk-note">Other players see you like this in multiplayer.</div>`;
    this.ui.el.looks.querySelectorAll('.sw').forEach((e) => (e.onclick = () => { this.look = { ...this.look, [e.dataset.k]: +e.dataset.v }; this.applyLook(); }));
    document.getElementById('lkRand').onclick = () => { this.look = randomLook(); this.applyLook(); };
    document.getElementById('lkDone').onclick = () => this.closeCustomizer();
  }

  applyLook() {
    this.golfer.setLook(this.look);
    saveLook(this.look);
    this.renderLooks();
    this.audio.click();
  }

  closeCustomizer() {
    this.customizing = false;
    this.golfer.idle();
    this.ui.el.looks.classList.add('hidden');
    saveLook(this.look);
    if (this.net.connected) this.net.send({ t: 'hello', name: this.net.name, look: this.look });     // rivals see the change
    this.renderTitle();
  }

  /** Practice swing loop for the customiser: address, backswing, strike, follow-through. */
  practiceSwing() {
    const g = this.golfer, u = this.time % 4.2, ease = (t) => t * t * (3 - 2 * t);
    if (u < 1.3) g.idle();
    else if (u < 2.4) g.setSwing(ease((u - 1.3) / 1.1));
    else if (u < 2.75) g.setSwing(1 - ease((u - 2.4) / 0.35), 0, true);
    else if (u < 3.9) g.setSwing(0, ease((u - 2.75) / 0.6), true);
    else g.idle();
  }

  /** Editor closed with “Close”: the edited course becomes the current one. */
  onEditorClosed() { this.fromEditor = false; this.showTitle(); }

  /** Editor -> play. `course` is what to play; the full edited course is kept to return to. */
  playCustom(course) {
    this.editorCourse = this.course;
    this.fromEditor = true;
    this.startRun(course);
  }

  backToEditor() {
    this.paused = false;
    this.ui.closeModal(); this.ui.show(false);
    this.enemies.clear(); this.mines.clear(); this.storm.stop();
    this.state = 'title';
    this.course = this.editorCourse;
    this.fromEditor = false;
    this.editor.open(this.editorCourse);
  }

  /** The weather is the difficulty (weather.js): how often creatures come, how long clubs last, how generous the powerup rewards are. */
  get weather() { return weatherOf(this.skyId); }
  applyWeatherRules(course, { creatures = true } = {}) {
    const w = this.weather;
    this.enemies.rate = (course.enemyRate ?? 1) * (w.spawn || 1);
    this.enemies.paused = w.spawn === 0 || !creatures;               // Clear: no creatures at all
    this.dur.scale = w.wear;
  }

  async startRun(course = null) {
    this.audio.resume();
    this.audio.click();
    if (course) this.course = course;
    else { this.fromEditor = false; if (this.course.random) this.course = this.randomDefaultCourse(); }
    this.seed = (Math.random() * 1e9) | 0;
    this.applyWeatherRules(this.course);
    this.hp = this.maxHp; this.kills = 0; this.score = 0; this.inv = {}; this.card = [];
    this.roundTime = 0; this.powerupsUsed = 0; this.skipRecord = false;
    this.dur.reset();                                // fresh set of clubs each round
    this.shapeByClub = {};
    await this.loadHole(0);
  }
  /** End-of-run buttons; custom-course runs return to the editor instead of the title. */
  endButtons(again) {
    const b = [{ label: again, key: 'Enter', cb: () => { this.ui.closeModal(); this.startRun(this.fromEditor ? this.course : null); } }];
    if (this.fromEditor) b.push({ label: 'BACK TO EDITOR', cls: 'alt', key: 'E', cb: () => this.backToEditor() });
    else b.push({ label: 'MENU', cls: 'alt', key: 'M', cb: () => this.showTitle() });
    return b;
  }
  // ---- online: shared courses, rooms, rivals, stroke play & match play ---------------------------
  /** Links: ?course=<code> (the course travels in the link), ?c=<id> (a course on a game server), ?join=<room>. */
  applyCourseParam() {
    const code = new URLSearchParams(location.search).get('course');
    if (!code) return;
    try { this.course = decodeCourse(code); this.launchToast = `Loaded shared course “${this.course.name}”`; }
    catch (e) { this.launchToast = 'That course link is not valid'; }
  }

  async handleLaunchParams() {
    const p = new URLSearchParams(location.search);
    const server = p.get('server');
    if (server) { settings.server = server; this.netui.lib.setServer(server); }
    const id = p.get('c');
    if (id) {
      try { const e = await this.netui.lib.get(id); this.course = sanitizeCourse(e.course); this.launchToast = `Loaded shared course “${this.course.name}”`; this.showTitle(); }
      catch (e) { this.launchToast = `Could not load that course: ${e.message}`; }
    }
    const join = (p.get('join') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (join.length === 4) this.netui.openLobby({ autoJoin: join });
    if (this.launchToast) setTimeout(() => this.ui.toast(this.launchToast, 'gold', 4500), 1200);
    // links are one-shot: a refresh should not reload the same course or re-join the same room
    if (id || join || p.get('course') || server) history.replaceState(null, '', location.pathname);
  }

  /** Wire the server's messages to the game. (Lobby screens are handled by NetUI; these are the in-game ones.) */
  bindNet() {
    const n = this.net;
    n.on('start', (m) => this.startVersus(m.room));
    n.on('pose', (m) => { const r = this.vs?.remotes.get(m.id); if (r) r.onPose(m, this.holeIndex); });
    n.on('hole', (m) => { if (this.vs && this.vs.board.record(m.id, m.h, m.strokes)) this.vsAdvance(); });
    n.on('left', (m) => this.onRivalLeft(m));
    n.on('end', (m) => { if (this.vs) { this.vsSync(m.room); this.vsAdvance(); } });
    n.on('room', (m) => this.onRoomUpdate(m.room));
    n.on('closed', () => { if (this.vs) { this.vs.offline = true; this.vs.dirty = true; this.ui.toast('Lost the connection to the server — carrying on alone', 'bad', 5000); } });
  }

  /** A multiplayer game begins: same course, same seed and the same wind clock for everyone in the room. */
  async startVersus(room) {
    if (this.vs) this.disposeVersus();
    this.netui.close();
    this.audio.resume();
    let course;
    try { course = sanitizeCourse(room.course); } catch (e) { this.ui.toast(e.message, 'bad'); return; }
    const me = this.net.id;
    this.course = course; this.fromEditor = false;
    const board = new Scoreboard({ mode: room.mode, pars: course.holes.map((h) => h.par), players: room.players.map((p) => ({ id: p.id, name: p.name })) });
    this.vs = {
      room, mode: room.mode, me, board, remotes: new Map(), poseT: 0, phase: 'play', uiReady: false, waitText: '',
      pipId: null, pipView: 0, pipRect: null, pipT: 0, offline: false, dirty: true, boardKey: '',
    };
    this.vsSync(room);
    for (const p of room.players) if (p.id !== me) this.vs.remotes.set(p.id, new RemotePlayer(p, this.voxMat, this.scene));
    this.vs.pipId = [...this.vs.remotes.keys()][0] ?? null;
    this.seed = room.seed;                                             // miniputt layouts etc. follow the shared seed
    this.applySky(cleanWeather(room.opts?.weather), false);              // everyone plays the host's weather (and so the same difficulty)
    this.applyWeatherRules(course, { creatures: room.opts?.creatures !== false });
    this.hp = this.maxHp; this.kills = 0; this.score = 0; this.inv = {}; this.card = [];
    this.dur.reset(); this.shapeByClub = {};
    await this.loadHole(0, { intro: false });
    const rival = this.vs?.remotes.size === 1 ? [...this.vs.remotes.values()][0].name : '';
    this.ui.banner(MODES[room.mode].label.toUpperCase(), room.mode === 'match' ? `you vs ${rival}` : `${room.players.length} golfers · ${course.name}`);
  }

  disposeVersus() {
    if (!this.vs) return;
    for (const r of this.vs.remotes.values()) r.dispose();
    this.vs = null;
    this.enemies.paused = false;
    this.ui.el.pip.classList.add('hidden'); this.ui.el.board.classList.add('hidden');
    this.ui.closeModal();
  }

  /** Quit the game in progress (forfeits a match) and go back to the menu. */
  leaveVersus() {
    this.net.send({ t: 'leave' });
    this.netui.room = null;
    this.disposeVersus();
    this.paused = false;
    this.showTitle();
  }

  onRoomUpdate(room) {
    const vs = this.vs;
    if (!vs) return;
    this.vsSync(room);
    for (const p of room.players) { const r = vs.remotes.get(p.id); if (r) r.name = p.name; }
    if (room.status === 'lobby') {                                      // the host started a rematch: everyone returns to the lobby
      this.disposeVersus();
      this.showTitle();
      this.netui.openLobby();
    }
  }

  /** Bring the local scorecard in line with the server's official one (it is authoritative; recording is idempotent). */
  vsSync(room) {
    const vs = this.vs;
    vs.room = room;
    for (const p of room.players) {
      (room.results?.[p.id] || []).forEach((s, h) => vs.board.record(p.id, h, s));
      if (p.left) vs.board.leave(p.id);
    }
    vs.dirty = true;
  }

  onRivalLeft(m) {
    const vs = this.vs;
    if (!vs) return;
    const name = vs.board.nameOf(m.id);
    vs.board.leave(m.id);
    const r = vs.remotes.get(m.id);
    if (r) { r.pose = null; r.setVisible(false); }
    vs.dirty = true;
    this.ui.toast(`${name} left the game`, 'bad', 4000);
    this.vsAdvance();
  }

  /** My hole is done: record it on the card at once (the rival's clock starts ticking) — the screens wait for the rewards flow. */
  vsHoleOut() {
    const vs = this.vs, h = this.holeIndex;
    if (vs.board.record(vs.me, h, this.strokes) && this.net.connected) this.net.send({ t: 'hole', h, strokes: this.strokes });
    vs.phase = 'finishedHole'; vs.uiReady = false; vs.dirty = true;
  }

  /** Everything the game should be showing about the multiplayer state, re-evaluated whenever something changes. */
  vsAdvance() {
    const vs = this.vs;
    if (!vs) return;
    vs.dirty = true;
    const b = vs.board, h = this.holeIndex, me = vs.me;
    if (vs.phase === 'final') return;
    if (b.finished() && (vs.phase !== 'finishedHole' || vs.uiReady)) { this.showVersusFinal(); return; }
    if (vs.phase !== 'finishedHole' && vs.phase !== 'waitFinal' && vs.phase !== 'waitHole') return;
    if (!vs.uiReady) return;                                           // still collecting powerups
    const last = h >= this.course.holes.length - 1;
    if (vs.mode === 'match') {
      if (b.allDone(h)) this.showVersusResult(h);
      else {
        vs.phase = 'waitHole';
        const who = b.waitingOn(h).map((p) => p.name).join(', ');
        vs.waitText = `Finished in <b>${this.strokes}</b> — waiting for <b style="color:#ffc15a">${esc(who)}</b>… <span class="kbd">V</span> changes the rival view`;
        this.ui.closeModal();
      }
    } else if (last) this.showVersusWaitFinal();
    else this.showVersusResult(h);
  }

  vsBoardRows(extra = '') {
    const vs = this.vs, rows = vs.board.standings();
    return `<table class="sc"><tr><th>#</th><th>Golfer</th><th>Thru</th><th>Strokes</th><th>+/-</th></tr>${rows.map((r) => {
      const col = vs.room.players.find((p) => p.id === r.id)?.color || '#fff';
      return `<tr style="${r.id === vs.me ? 'color:#ffc15a;font-weight:700' : ''}"><td>${r.dnf ? '–' : (r.tied ? 'T' : '') + r.rank}</td><td style="text-align:left"><i class="dot" style="background:${esc(col)}"></i>${esc(r.name)}${r.dnf ? ' (left)' : ''}</td><td>${r.thru}/${vs.board.holes}</td><td>${r.total || '–'}</td><td class="${r.toPar <= 0 ? 'good' : 'badc'}">${r.thru ? fmtToPar(r.toPar) : '–'}</td></tr>`;
    }).join('')}</table>${extra}`;
  }

  showVersusResult(h) {
    const vs = this.vs, b = vs.board, me = vs.me;
    vs.phase = 'result'; vs.waitText = '';
    const hole = this.course.holes[h], par = hole.par, mine = b.results.get(me)[h];
    let body;
    if (vs.mode === 'match') {
      const v = b.matchView(me), out = b.holeOutcome(me, h);
      const rival = b.players.find((p) => p.id !== me), theirs = b.results.get(rival.id)[h];
      body = `<p style="font-size:26px"><b class="${out === 'win' ? 'good' : out === 'loss' ? 'badc' : ''}">${out === 'win' ? 'YOU WON THE HOLE' : out === 'loss' ? 'HOLE LOST' : 'HOLE HALVED'}</b></p>
        <p>You <b>${mine}</b> &nbsp;·&nbsp; ${esc(rival.name)} <b>${theirs}</b> &nbsp;·&nbsp; Par ${par}</p>
        <p style="font-size:30px;margin:10px 0"><b class="${v.mine > 0 ? 'good' : v.mine < 0 ? 'badc' : ''}">${v.text}</b></p>`;
    } else {
      const d = mine - par;
      body = `<p style="font-size:22px"><b class="${d <= 0 ? 'good' : 'badc'}">${mine} strokes</b> — ${d === 0 ? 'Even par' : d > 0 ? `${d} over par` : `${-d} under par`}</p>${this.vsBoardRows()}`;
    }
    this.ui.modal(`<div class="sub">hole ${h + 1} complete</div><h2>${esc(hole.name)}</h2>${body}`,
      [{ label: 'NEXT HOLE', key: 'Enter', cb: () => { vs.phase = 'play'; vs.uiReady = false; this.ui.closeModal(); this.loadHole(h + 1, { intro: false }); } }]);
  }

  showVersusWaitFinal() {
    const vs = this.vs;
    vs.phase = 'waitFinal';
    const left = vs.board.players.filter((p) => !vs.board.completed(p.id) && !vs.board.left.has(p.id)).map((p) => p.name);
    this.ui.modal(`<div class="sub">your round is complete</div><h2>WAITING FOR THE FIELD</h2><p>Still playing: <b style="color:#ffc15a">${esc(left.join(', '))}</b></p>${this.vsBoardRows()}`,
      [{ label: 'LEAVE GAME', cls: 'alt', key: 'L', cb: () => this.leaveVersus() }]);
  }

  showVersusFinal() {
    const vs = this.vs, b = vs.board, me = vs.me;
    vs.phase = 'final'; vs.waitText = ''; vs.dirty = true;
    const col = (id) => vs.room.players.find((p) => p.id === id)?.color || '#fff';
    const head = `<tr><th style="text-align:left">Golfer</th>${this.course.holes.map((_, i) => `<th>${i + 1}</th>`).join('')}<th>Tot</th><th>+/-</th></tr>`;
    const par = `<tr style="color:#a88a76"><td style="text-align:left">Par</td>${b.pars.map((p) => `<td>${p}</td>`).join('')}<td>${b.pars.reduce((a, c) => a + c, 0)}</td><td></td></tr>`;
    const cells = (id) => this.course.holes.map((_, i) => {
      const s = b.results.get(id)[i];
      if (s === undefined) return '<td>·</td>';
      const d = s - b.pars[i];
      return `<td class="${d < 0 ? 'good' : d > 0 ? 'badc' : ''}">${s}</td>`;
    }).join('');
    const ordered = vs.mode === 'stroke' ? b.standings().map((r) => b.players.find((p) => p.id === r.id)) : b.players;
    const table = `<div style="overflow-x:auto"><table class="sc" style="font-size:12px">${head}${par}${ordered.map((p) => `<tr style="${p.id === me ? 'color:#ffc15a;font-weight:700' : ''}"><td style="text-align:left;white-space:nowrap"><i class="dot" style="background:${esc(col(p.id))}"></i>${esc(p.name)}${b.left.has(p.id) && !b.completed(p.id) ? ' (left)' : ''}</td>${cells(p.id)}<td>${b.total(p.id) || '–'}</td><td>${b.holesDone(p.id) ? fmtToPar(b.toPar(p.id)) : '–'}</td></tr>`).join('')}</table></div>`;
    let title, sub;
    if (vs.mode === 'match') {
      const v = b.matchView(me);
      title = v.youWon === true ? 'VICTORY' : v.youWon === false ? 'DEFEAT' : 'HALVED';
      sub = `${v.text}${v.forfeit ? '' : ''}`;
      const pips = v.holeResults.map((r, i) => { const mine = me === v.a ? r : -r; return `<i class="${mine > 0 ? 'w' : mine < 0 ? 'l' : 'h'}" title="Hole ${i + 1}">${i + 1}</i>`; }).join('');
      sub += `<div class="pips" style="margin-top:8px;display:flex;gap:4px;justify-content:center">${pips}</div>`;
      if (v.youWon) { this.fx.firework(new THREE.Vector3(this.cupV.x, this.cupV.y + 3, this.cupV.z)); this.audio.cup(); }
    } else {
      const top = b.standings();
      const first = top[0], mineRow = top.find((r) => r.id === me);
      const ord = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;
      title = !mineRow || mineRow.dnf ? 'YOU LEFT EARLY' : mineRow.rank === 1 ? (mineRow.tied ? 'TIED FOR FIRST' : 'YOU WIN') : `YOU FINISH ${ord(mineRow.rank)}`;
      const tops = top.filter((r) => !r.dnf && r.rank === 1);
      sub = tops.length > 1 ? `${tops.map((r) => esc(r.name)).join(' &amp; ')} tie on ${first.total} (${fmtToPar(first.toPar)})` : `${esc(first.name)} wins with ${first.total} (${fmtToPar(first.toPar)})`;
    }
    const host = vs.room.hostId === this.net.id;
    this.ui.modal(`<div class="sub">${esc(MODES[vs.mode].label)} · ${esc(this.course.name)}</div><h1>${title}</h1><p style="font-size:20px">${sub}</p>${table}
      ${host ? '' : '<p class="ov-help" style="font-size:12px;color:#a88a76">The host can start a rematch.</p>'}`,
      [...(host && this.net.connected ? [{ label: 'PLAY AGAIN', key: 'Enter', cb: () => this.net.send({ t: 'again' }) }] : []),
        { label: 'LEAVE', cls: 'alt', key: 'L', cb: () => this.leaveVersus() }]);
    this.state = 'summary';
  }

  /** Dying in a multiplayer game costs two strokes instead of ending your round. */
  vsRevive() {
    this.hp = this.maxHp * 0.6;
    this.strokes += 2;
    this.golfer.revive(); this.golfer.flinch();
    this.enemies.clear(); this.enemies.resetSpawnTimer(this.difficultyHole());
    this.ui.banner('YOU DIED', '+2 strokes — back on your feet');
    this.ui.damageFlash(1); this.audio.bad();
    if (this.swing.phase === 'back' || this.swing.phase === 'down') this.cancelSwing();
  }

  /** Per-frame multiplayer work: rivals, pose broadcast, scoreboard and rival window. */
  vsTick(dt) {
    const vs = this.vs;
    if (!vs) return;
    const gp = this.golfer.root.position;
    for (const r of vs.remotes.values()) r.update(dt, gp, this.ball.pos);
    vs.poseT -= dt;
    if (vs.poseT <= 0 && this.net.connected && this.state !== 'loading' && this.state !== 'title') { vs.poseT = vs.poseT < -1 / 15 ? 1 / 15 : vs.poseT + 1 / 15; this.sendPose(); }
    vs.pipT -= dt;
    if (vs.pipT <= 0 || vs.dirty) { vs.pipT = 0.25; this.vsHud(); vs.dirty = false; }
  }

  sendPose() {
    const g = this.golfer, gp = g.root.position, b = this.ball, q = (v) => Math.round(v * 100) / 100;
    this.net.send({
      t: 'pose', h: this.holeIndex, x: q(gp.x), z: q(gp.z), yw: q(g.root.rotation.y), m: g.mode, b: q(g.back), th: q(g.through), d: g.down ? 1 : 0, ws: q(g.walkSpeed),
      cl: CLUBS[this.clubIdx].id, bx: q(b.pos.x), by: q(b.pos.y), bz: q(b.pos.z), bs: b.state === 'rest' ? 0 : 1,
      bh: this.ballMesh.visible ? 1 : 0, cel: g.celebrate ? 1 : 0, dead: g.dead ? 1 : 0,
    });
  }

  /** Scoreboard panel + the rival window's caption (cheap: only touches the DOM when the text changes). */
  vsHud() {
    const vs = this.vs, ui = this.ui, b = vs.board, me = vs.me;
    const col = (id) => vs.room.players.find((p) => p.id === id)?.color || '#fff';
    let html;
    if (vs.mode === 'match') {
      const v = b.matchView(me), rival = b.players.find((p) => p.id !== me);
      const pips = this.course.holes.map((_, i) => { const o = b.holeOutcome(me, i); return `<i class="${o === 'win' ? 'w' : o === 'loss' ? 'l' : o === 'halved' ? 'h' : ''}" title="Hole ${i + 1}">${i + 1}</i>`; }).join('');
      html = `<div class="bt">Match play${vs.offline ? ' · <span style="color:#ff8a70">offline</span>' : ''}</div>
        <div class="vsr"><span style="color:${esc(col(me))}"><i class="dot" style="background:${esc(col(me))}"></i>You</span><span>vs</span><span style="color:${esc(col(rival.id))}"><i class="dot" style="background:${esc(col(rival.id))}"></i>${esc(rival.name)}${b.left.has(rival.id) ? ' (left)' : ''}</span></div>
        <div class="stat ${v.mine > 0 ? 'up' : v.mine < 0 ? 'down' : ''}">${v.text}</div><div class="pips">${pips}</div>`;
    } else {
      html = `<div class="bt">Stroke play${vs.offline ? ' · <span style="color:#ff8a70">offline</span>' : ''}</div>` + b.standings().map((r) =>
        `<div class="row ${r.id === me ? 'me' : ''}"><span class="rk">${r.dnf ? '–' : (r.tied ? 'T' : '') + r.rank}</span><i class="dot" style="background:${esc(col(r.id))}"></i><span class="nm">${esc(r.name)}${r.dnf ? ' (left)' : ''}</span><span class="th">${r.done ? 'F' : r.thru + '/' + b.holes}</span><span class="tp">${r.thru ? fmtToPar(r.toPar) : '–'}</span></div>`).join('');
    }
    if (vs.boardKey !== html) { vs.boardKey = html; ui.el.board.innerHTML = html; }
    ui.el.board.classList.toggle('hidden', ui.el.hud.classList.contains('hidden'));

    // rival window
    const r = vs.remotes.get(vs.pipId), on = r && vs.pipView < PIP_VIEWS.length && !ui.el.hud.classList.contains('hidden');
    ui.el.pip.classList.toggle('hidden', !on);
    if (!on) { vs.pipShow = false; return; }
    ui.el.pip.style.setProperty('--pc', r.color);
    const live = !!(r.visible && r.pose);
    vs.pipShow = live;
    ui.el.pip.classList.toggle('waiting', !live);
    let foot = '', msg = '';
    if (live) {
      const p = r.pose, cup = this.hole.cup, d = Math.hypot(cup.x - p.bx, cup.z - p.bz);
      const act = p.dead ? 'knocked out' : p.cel ? 'holed out!' : p.m === 'swing' ? 'swinging' : p.m === 'walk' ? 'walking to the ball' : p.m === 'bash' ? 'bashing a zombie!' : p.bs ? 'ball in flight' : 'lining up';
      foot = `Stroke ${p.st} · ${d.toFixed(d < 20 ? 1 : 0)} m to pin · ${act}`;
      vs.pipRect = vs.pipRect || ui.el.pip.getBoundingClientRect();
    } else msg = r.pose ? `${r.name} is on hole ${r.hole + 1}` : `Waiting for ${r.name}…`;
    ui.set('pipName', ui.el.pipName, r.name);
    ui.set('pipView', ui.el.pipView, live ? PIP_VIEWS[vs.pipView].label : '');
    ui.set('pipFoot', ui.el.pipFoot, foot);
    ui.set('pipMsg', ui.el.pipMsg, msg);
  }

  /** V: next camera angle for the rival window (the last one hides it). Tab: watch the next golfer. */
  cyclePipView() {
    const vs = this.vs;
    if (!vs) return;
    vs.pipView = (vs.pipView + 1) % (PIP_VIEWS.length + 1);
    vs.pipRect = null; vs.dirty = true; vs.pipKey = '';
    this.ui.toast(vs.pipView < PIP_VIEWS.length ? `Rival view: ${PIP_VIEWS[vs.pipView].label}` : 'Rival window hidden', '', 1200);
  }
  cyclePipTarget() {
    const vs = this.vs;
    if (!vs || vs.remotes.size < 2) return;
    const ids = [...vs.remotes.keys()];
    vs.pipId = ids[(ids.indexOf(vs.pipId) + 1) % ids.length];
    if (vs.pipView >= PIP_VIEWS.length) vs.pipView = 0;
    vs.dirty = true; vs.pipKey = '';
    this.ui.toast(`Watching ${vs.remotes.get(vs.pipId).name}`, '', 1200);
  }

  /** Draw the rival window: a second, small view of the same scene from beside the rival's golfer. */
  renderPip() {
    const vs = this.vs;
    if (!vs || !vs.pipShow || !vs.pipRect) return;
    const r = vs.remotes.get(vs.pipId);
    const rect = vs.pipRect;
    if (!r || rect.width < 20 || !r.frame(this.pipCam, PIP_VIEWS[vs.pipView].id)) return;
    const cam = this.pipCam, rd = this.renderer, W = innerWidth, H = innerHeight;
    const aspect = rect.width / rect.height;
    if (Math.abs(cam.aspect - aspect) > 1e-3) { cam.aspect = aspect; cam.updateProjectionMatrix(); }
    // the rival is always shown in their own window, but our own golfer, ball and aim helpers are not
    r.syncVisibility(null, null, true);
    const hide = [this.golfer.root, this.ballMesh, this.ballShadow, this.ballRing, this.arc, this.arcDots, this.landing, this.targetRing].map((o) => [o, o.visible]);
    for (const [o] of hide) o.visible = false;
    const auto = rd.shadowMap.autoUpdate;
    rd.shadowMap.autoUpdate = false;                       // reuse the shadow map the main view just drew
    rd.setScissorTest(true);
    rd.setViewport(rect.left, H - rect.bottom, rect.width, rect.height);
    rd.setScissor(rect.left, H - rect.bottom, rect.width, rect.height);
    rd.render(this.scene, cam);
    rd.setScissorTest(false);
    rd.setViewport(0, 0, W, H);
    rd.shadowMap.autoUpdate = auto;
    for (const [o, v] of hide) o.visible = v;
    r.syncVisibility(this.golfer.root.position, this.ball.pos);
  }

  /** Gusts run on a clock every player shares (server time since the game began), so everyone gets the same wind at the same moment. */
  windClock() { return this.vs && this.net.connected ? (this.net.serverNow() - this.vs.room.startedAt) / 1000 : this.time; }

  // ---- input -----------------------------------------------------------------------------------
  bindInput() {
    window.addEventListener('keydown', (e) => {
      if (this.editor.isOpen || this.netui.isOpen) return;
      if (this.customizing) { if (e.key === 'Escape' || e.key === 'Enter') this.closeCustomizer(); return; }
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return;      // typing in a form field is not a game command
      if (e.repeat && ['Space', 'KeyQ', 'KeyE', 'KeyF'].includes(e.code)) return;
      this.audio.resume();
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (this.ui.modalOpen) {
        if (e.key === 'Escape' && this.paused) { this.pause(false); return; }
        if (this.ui.modalKey(e.key) || (e.code === 'Space' && this.ui.modalKey('Enter'))) e.preventDefault();
        if (this.pickKeys && /^[1-3]$/.test(e.key)) this.pickKeys(+e.key - 1);
        return;
      }
      if (e.code === 'Space') { e.preventDefault(); this.onAction(); return; }
      if (e.key === 'Escape') { if (!this.cancelSwing('Swing cancelled')) this.pause(true); return; }   // Esc: cancel a swing first, otherwise pause
      this.keys.add(key);
      if (key === 'x' || e.key === 'Backspace') { this.cancelSwing('Swing cancelled'); return; }
      if (key === 'q') this.changeClub(-1);
      else if (key === 'e') this.changeClub(1);
      else if (key === 't') this.cycleShape(e.shiftKey ? -1 : 1);
      else if (key === 'f') this.bash();
      else if (key === 'v') this.cyclePipView();
      else if (e.key === 'Tab') { e.preventDefault(); this.cyclePipTarget(); }
      else if (key === 'r') this.reaim();
      else if (key === 'm') { this.audio.setMuted(!this.audio.muted); this.ui.toast(this.audio.muted ? 'Sound off' : 'Sound on'); }
      else if (/^[1-7]$/.test(key)) this.usePowerup(POWERUP_ORDER[+key - 1]);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
    window.addEventListener('blur', () => this.keys.clear());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    let dragging = false, lx = 0;
    this.canvas.addEventListener('mousedown', (e) => {
      if (this.editor.isOpen) return;
      this.audio.resume();
      if (this.ui.modalOpen) return;
      if (e.button === 0) this.onAction();
      else if (e.button === 2) { dragging = true; lx = e.clientX; this.cancelSwing('Swing cancelled'); }
    });
    window.addEventListener('mouseup', () => (dragging = false));
    window.addEventListener('mousemove', (e) => {
      if (!dragging || this.state !== 'aim' || this.swing.phase !== 'idle') return;
      this.aimYaw -= (e.clientX - lx) * 0.0035 * (e.shiftKey ? 0.3 : 1); lx = e.clientX; this.previewDirty = true;
    });
    this.canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.changeClub(e.deltaY > 0 ? 1 : -1); }, { passive: false });
  }

  pause(on) {
    if (this.state === 'title' || this.state === 'loading' || this.state === 'dead' || this.ui.modalOpen && !this.paused) return;
    if (on && !this.paused) {
      this.paused = true;
      this.ui.modal(`<h2>PAUSED</h2><p>${this.vs ? 'The other golfers play on while you are paused.' : 'The dead wait politely. Mostly.'}</p>`, [
        { label: 'RESUME', key: 'Enter', cb: () => this.pause(false) },
        { label: this.vs ? 'FORFEIT &amp; LEAVE' : this.fromEditor ? 'BACK TO EDITOR' : 'QUIT TO MENU', cls: 'alt', key: 'Q', cb: () => { if (this.vs) this.leaveVersus(); else if (this.fromEditor) this.backToEditor(); else { this.paused = false; this.showTitle(); } } },
      ]);
    } else if (!on && this.paused) { this.paused = false; this.ui.closeModal(); }
  }

  /** Cycle the shot shape for the current club (stinger, punch, high, draw, fade, lob, flop...). */
  cycleShape(d) {
    if (this.state !== 'aim' || this.swing.phase !== 'idle') return;
    const club = CLUBS[this.clubIdx], list = shapesFor(club);
    if (list.length < 2) { this.ui.toast(`${club.name}: no shot shapes`, '', 1200); return; }
    this.setShape(list[(list.indexOf(this.shapeId) + d + list.length) % list.length]);
  }

  /** Choose a shot shape for the current club (a tap on its chip, or cycling with T). */
  setShape(id) {
    if (this.state !== 'aim' || this.swing.phase !== 'idle') return;
    const club = CLUBS[this.clubIdx];
    if (!shapesFor(club).includes(id) || id === this.shapeId) return;
    this.shapeId = id;
    this.shapeByClub[club.id] = id;
    this.audio.click();
    this.ui.toast(`${SHAPES[id].name} — ${SHAPES[id].note}`, 'gold', 2200);
    this.previewDirty = true;
  }

  /** Aim back at the target (R): the cup, or the corner of a dogleg. */
  reaim() { this.aimYaw = this.suggestAim(); this.targetAuto = true; this.targetDist = null; this.previewDirty = true; }

  /** Touch: turn the aim by `d` radians / change the target distance by `m` metres (what A/D and W/S do while held). */
  nudgeAim(d) { if (this.state === 'aim' && this.swing.phase === 'idle') { this.aimYaw += d; this.previewDirty = true; } }
  nudgeDistance(m) {
    if (this.state !== 'aim' || this.swing.phase !== 'idle' || !this.plan) return;
    this.targetDist = (this.targetDist ?? this.plan.target) + m;
    this.targetAuto = false;
    this.touchAdjust = 0.25;                                  // keep the preview fast while the finger is moving; it is polished once it stops
    this.previewDirty = true;
  }
  isPutter() { return !!CLUBS[this.clubIdx].putter; }

  /** Hole number on the 18-hole difficulty scale (0-based). A single test hole from the editor keeps its place in its course. */
  difficultyHole() {
    const n = this.course.holes.length, h = this.holeIndex;
    if (this.course.holeOffset || n >= 18 || n < 2) return h + (this.course.holeOffset || 0);
    return Math.round((h * 17) / (n - 1));              // a shorter round ramps up over its own length: its last hole is as hard as hole 18
  }

  /** True when the ball lies on the green (or in the cup pit): the only place the putter may be used. */
  onGreen() {
    const s = this.terrain.surfaceAt(this.ball.pos.x, this.ball.pos.z);
    return s === SURF.GREEN || s === SURF.CUP;
  }

  changeClub(d) {
    // clubs can be changed over the ball and also on the move, so the next bash can use any club in the bag (not just the one he was swinging)
    const walking = this.clubOnTheMove();
    if (!walking && (this.state !== 'aim' || this.swing.phase !== 'idle')) return;
    const onGreen = this.onGreen();
    const i = this.dur.step(this.clubIdx, d, onGreen);             // skips broken clubs, and the putter off the green
    if (i < 0) {
      if (d > 0 && !onGreen && this.clubIdx < CLUBS.length - 1 && this.time - (this.putterToastT ?? -9) > 2) {
        this.putterToastT = this.time;
        this.ui.toast('Putter: greens only', '', 1600);
      }
      return;
    }
    this.useClub(i, walking);
  }

  /** True while he is on the move (or the ball is in the air and he is defending himself): a club chosen now is the one he bashes with. */
  clubOnTheMove() { return this.state === 'walk' || (this.state === 'flight' && this.swing.phase === 'idle'); }

  /** Pick a club by name (a tap on its chip). Same rules as Q/E: over the ball or on the move, never a broken club or the putter off the green. */
  selectClub(id) {
    const i = CLUBS.findIndex((c) => c.id === id);
    const walking = this.clubOnTheMove();
    if (i < 0 || i === this.clubIdx || (!walking && (this.state !== 'aim' || this.swing.phase !== 'idle'))) return;
    if (!this.dur.isUsable(i, this.onGreen())) { this.ui.toast(CLUBS[i].putter ? 'Putter: greens only' : `${CLUBS[i].name} is broken`, 'bad', 1400); return; }
    this.useClub(i, walking);
  }

  useClub(i, walking) {
    this.clubIdx = i;
    this.shapeId = this.shapeByClub[CLUBS[i].id] || 'normal';
    this.golfer.setClub(CLUBS[i]);
    if (!walking) this.updateGolferStance();                      // (on the move he is not standing at the ball)
    this.ui.setClub(i); this.audio.click();
    if (walking) this.ui.toast(CLUBS[i].name, '', 900);
    this.previewDirty = true;
  }

  // ---- swing flow ------------------------------------------------------------------------------
  onAction() {
    if (this.state === 'intro') { this.beginAim(); return; }
    if (this.state !== 'aim') return;
    const sw = this.swing, club = CLUBS[this.clubIdx];
    if (sw.phase === 'idle') {
      sw.phase = 'back'; sw.value = 0; sw.clicked = false; this.state = 'aim';
      this.camera.setMode('swing');
      this.audio.meter(); this.audio.whoosh(0.3);
      this.liveT = 0;                                            // the aim arc stays up and tracks power / shaping live
    } else if (sw.phase === 'back') {
      this.lockPower();
    } else if (sw.phase === 'down' && !sw.clicked && !club.putter) {
      // THIRD CLICK: where the marker is decides hook / straight / slice (wide window, see swingmeter.js)
      sw.clicked = true;
      sw.markerAtClick = sw.value;
      sw.perfect = Math.abs(sw.value) <= ZONE;
      sw.error = markerError(sw.value, sw.power);
      this.audio.meter();
    }
  }

  lockPower() {
    const sw = this.swing, club = CLUBS[this.clubIdx];
    sw.power = clamp(sw.value, 0.05, 1);
    sw.phase = 'down';
    this.audio.meter();
    if (club.putter) {
      sw.clicked = true; sw.perfect = false;
      sw.error = (Math.random() - 0.5) * 0.18 * (0.5 + sw.power);
      sw.downSpeed = sw.power / 0.2;
      sw.value = sw.power;
    } else {
      sw.downSpeed = 0.55; sw.value = sw.power;
    }
  }

  /**
   * Abort a swing that hasn't struck the ball yet (backswing or downswing). No stroke is counted, armed powerups are
   * kept, and the golfer eases back to his stance ('recover') instead of snapping. Returns true if a swing was cancelled.
   */
  cancelSwing(msg, kind = '') {
    const sw = this.swing;
    if (sw.phase !== 'back' && sw.phase !== 'down') return false;      // already struck (follow-through) or not swinging
    const from = clamp(sw.value, 0, 1);
    this.swing = this.newSwing();
    this.swing.phase = 'recover';
    this.swing.value = from;
    this.ui.meterShow(false);
    this.camera.setMode('address');
    this.arc.visible = this.arcDots.visible = this.landing.visible = false;
    this.audio.click();
    if (msg) this.ui.toast(msg, kind);
    return true;
  }

  updateSwing(dt) {
    const sw = this.swing, club = CLUBS[this.clubIdx], putt = !!club.putter;
    if (sw.phase === 'recover') {
      sw.value = Math.max(0, sw.value - dt * 3.4);                     // ~0.3 s from a full backswing
      if (!this.golfer.bashing) this.golfer.setSwing(sw.value);
      if (sw.value <= 0) { sw.phase = 'idle'; if (!this.golfer.bashing) this.golfer.idle(); this.previewDirty = true; }
    } else if (sw.phase === 'back') {
      // Power rises until you click. At the very top it holds briefly (so a late click still gets 100%), then — with no
      // second click — the swing cancels itself instead of auto-firing at full power.
      if (sw.value < 1) {
        sw.value = Math.min(1, sw.value + dt * (putt ? 0.55 : 0.95));
        sw.holdT = 0;
      } else {
        sw.holdT = (sw.holdT || 0) + dt;
        if (sw.holdT >= TOP_HOLD) { this.cancelSwing(`Swing timed out — ${this.touch?.on ? 'tap' : 'click'} again to lock power`); return; }
      }
      const atTop = sw.value >= 1, tc = this.touch?.on ? 'tap' : 'click';
      this.golfer.setSwing(clamp(sw.value, 0, 1));
      this.ui.meterShow(true, atTop ? `MAX — ${tc} now or the swing cancels` : putt ? `Putt — ${tc} to set power` : `Swing — ${tc} to lock power`);
      this.ui.meterSet(sw.value, null, ZONE, false, this.meterExtra(sw.value));
      this.updateLive(dt);
    } else if (sw.phase === 'down') {
      // normal speed far from the line, easing down inside the shaping window so there is time to place the marker
      sw.value -= dt * (putt ? sw.downSpeed : markerSpeed(sw.value, sw.downSpeed));
      this.golfer.setSwing(clamp(sw.value, 0, 1), 0, true);
      this.ui.meterShow(true, putt ? 'Putting…' : sw.clicked ? 'Strike!' : `${this.touch?.on ? 'Tap' : 'Click'} to shape the shot — early hooks, late slices`);
      const err = sw.clicked ? sw.error : markerError(sw.value, sw.power);          // live: what a click RIGHT NOW would do
      this.ui.meterSet(sw.value, sw.power, ZONE, true, this.meterExtra(sw.power, err, !putt));
      this.updateLive(dt);
      if (sw.clicked && sw.value <= 0) this.strike();
      else if (!sw.clicked && sw.value <= -LATE) { sw.error = 1.25; sw.perfect = false; this.strike(); }
    } else if (sw.phase === 'follow') {
      this.followT += dt;
      const u = clamp(this.followT / 0.7, 0, 1);
      if (!this.golfer.bashing) this.golfer.setSwing(0, 1 - (1 - u) * (1 - u), true);
      if (this.followT > 1.4) { sw.phase = 'idle'; }
    }
  }

  strike() {
    const sw = this.swing, club = CLUBS[this.clubIdx], T = this.terrain, ball = this.ball;
    const lie = this.lie;
    const power = clamp(sw.power * (sw.perfect ? 1.02 : 1), 0, 1.02);
    const mods = { boost: this.armed.hellfire };
    const shape = club.putter ? 'normal' : this.shapeId;
    const shot = computeShot(club, { power, error: sw.error, yaw: this.aimYaw, lie, mods, shape });
    if (shape !== 'normal') this.ui.toast(`${SHAPES[shape].name} shot`, 'gold', 1400);

    // snapshot for mulligan
    this.lastShot = { x: ball.pos.x, y: ball.pos.y, z: ball.pos.z, strokes: this.strokes, putts: this.mp.putts, yaw: this.aimYaw };
    this.shotOrigin = ball.pos.clone();
    this.strokes++;
    if (club.putter && this.mp.accepted) this.mp.putts++;

    ball.launch(shot.vel, shot.spin);
    ball.anchor = this.armed.anchor;
    this.ballMods = { explosive: this.armed.explosive, fire: this.armed.hellfire };
    for (const k of ['explosive', 'hellfire', 'anchor']) {
      if (this.armed[k]) { this.spend(k); this.armed[k] = false; }
    }
    this.shotPower = power;

    // feedback
    this.audio.hit(power);
    if (club.putter) this.audio.putt();
    const dirx = Math.sin(this.aimYaw), dirz = Math.cos(this.aimYaw);
    const surf = T.surfaceAt(ball.pos.x, ball.pos.z);
    if (!club.putter) {
      if (surf !== SURF.GREEN) {
        const dp = new THREE.Vector3(ball.pos.x, ball.pos.y, ball.pos.z);
        if (surf === SURF.SAND) this.fx.divot(dp, dirx, dirz, 30, 0xc4a66a);
        else if (surf !== SURF.TEE) this.fx.divot(dp, dirx, dirz, 16, SURF_PROPS[surf].color);
        if (surf !== SURF.TEE && surf !== SURF.GREEN) T.dent(ball.pos.x + dirx * 0.55, ball.pos.z + dirz * 0.55, surf === SURF.SAND ? 1.1 : 0.7, surf === SURF.SAND ? 0.28 : 0.2, { rim: 0.1 });
      }
      this.camera.kick(0.06 * power);
      this.camera.fovKick = 5 * power;
    }
    if (sw.perfect) this.ui.toast('PERFECT STRIKE', 'gold', 1600);
    else if (Math.abs(sw.error) > 0.6) this.ui.toast(sw.error > 0 ? 'Slice!' : 'Hook!', 'bad', 1400);
    if (this.ballMods.fire) this.audio.sizzle();

    sw.phase = 'follow'; this.followT = 0;
    this.state = 'flight'; this.stateT = 0;
    this.ui.meterShow(false);
    this.camera.setIsoYawFromShot(this.aimYaw);
    this.later(club.putter ? 0.05 : 0.22, () => { if (this.state === 'flight') this.camera.setMode('flight', true); });
    this.arc.visible = this.arcDots.visible = this.landing.visible = false;
    this.trailT = 0;
  }

  later(sec, fn) { this.timers.push({ t: sec, fn }); }

  // ---- stance / aim helpers --------------------------------------------------------------------
  updateGolferStance() {
    const yaw = this.aimYaw, c = Math.cos(yaw), s = Math.sin(yaw);
    const Rx = -c, Rz = s, d = this.golfer.standDist, bx = this.golfer.ballX;       // the ball is forward in his stance with the longer clubs
    const gx = this.ball.pos.x - Rx * d - s * bx, gz = this.ball.pos.z - Rz * d - c * bx;
    this.golfer.root.position.x = gx; this.golfer.root.position.z = gz;
    this.golfer.setFacing(Math.atan2(Rx, Rz));
    this.golfer.snapY();
  }

  /**
   * Default aim: the cup when it is reachable/near, otherwise the farthest point down the fairway that can be
   * reached in a straight line without leaving the corridor – this naturally aims at the corner of a dogleg.
   */
  suggestAim() {
    const b = this.ball.pos, cup = this.hole.cup;
    const dCup = Math.hypot(cup.x - b.x, cup.z - b.z);
    const onGreen = this.terrain.surfaceAt(b.x, b.z) === SURF.GREEN;
    this.aimDist = dCup;
    if (onGreen || dCup < 70) return Math.atan2(cup.x - b.x, cup.z - b.z);
    const { px, pz, NS } = this.hole.path;
    let bi = 0, bd = 1e12;
    for (let i = 0; i <= NS; i += 2) { const d = (px[i] - b.x) ** 2 + (pz[i] - b.z) ** 2; if (d < bd) { bd = d; bi = i; } }
    const maxS = Math.min(dCup * 0.97, 235);
    let tx = null, tz = null;
    for (let s = maxS; s >= 30; s -= 8) {
      const i = Math.min(NS, bi + Math.round(s / 1.5));
      const gx = px[i], gz = pz[i];
      let ok = true;
      for (let k = 1; k <= 14 && ok; k++) {
        const f = k / 14, x = b.x + (gx - b.x) * f, z = b.z + (gz - b.z) * f;
        const tt = (bi + (i - bi) * f) / NS;
        if (this.hole.pathDist(x, z) > this.hole.fairW(tt) + 3.5) ok = false;
      }
      if (ok) { tx = gx; tz = gz; this.aimDist = Math.hypot(gx - b.x, gz - b.z); break; }
    }
    if (tx === null) { const i = Math.min(NS, bi + 25); tx = px[i]; tz = pz[i]; this.aimDist = Math.hypot(tx - b.x, tz - b.z); }
    return Math.atan2(tx - b.x, tz - b.z);
  }

  /** Is the golfer himself standing on the green? (the ball can be elsewhere while he walks or while a shot is in flight) */
  golferOnGreen() {
    const g = this.golfer.root.position;
    const s = this.terrain.surfaceAt(g.x, g.z);
    return s === SURF.GREEN || s === SURF.CUP;
  }

  /** Club durability lives in ClubDurability; this applies its result to the game (messages, effects, club swap). */
  wearClub(hits) {
    // The putter is unbreakable but greens-only: a bash made off the green cannot be a putter bash. The golfer grabs a real club
    // instead, and that one takes the wear (this is what keeps the putter's immunity from leaking to the rest of the bag).
    let idx = this.clubIdx;
    if (CLUBS[idx].putter && !this.golferOnGreen()) idx = this.dur.nearestAvailable(idx, false);
    const club = CLUBS[idx];
    const r = this.dur.hit(club, hits);
    if (r.event === 'warn') this.ui.toast(`${club.name} is cracking – ${r.left} bash${r.left > 1 ? 'es' : ''} left`, 'bad', 2400);
    else if (r.event === 'tape') this.ui.toast(`${club.name}: your last full club – held together with tape!`, 'bad', 4200);
    else if (r.event === 'break') this.breakClub(club);
  }

  breakClub(club) {
    const p = this.golfer.clubHeadWorld(new THREE.Vector3());
    this.fx.sparksAt(p, 40, 0xffd080, 8, 0.14, 0.9);
    this.fx.dirtBurst(p, 16, [0xb8bcc4, 0x22252b, 0x8e929a, 0x111111]);
    this.audio.bad(); this.audio.clack();
    this.camera.kick(0.25);
    this.ui.banner(`${club.name.toUpperCase()} BROKE`, 'gone for the rest of the round');
    // if it was the club in hand, grab the next best one (a putter in hand stays: the bash used a different club)
    if (CLUBS[this.clubIdx].id === club.id) {
      this.clubIdx = this.dur.nearestAvailable(this.clubIdx, this.onGreen());
      this.shapeId = this.shapeByClub[CLUBS[this.clubIdx].id] || 'normal';
      this.golfer.setClub(CLUBS[this.clubIdx]);
      this.ui.setClub(this.clubIdx);
      this.previewDirty = true;
    }
  }
  autoClub() { return this.dur.nearestAvailable(this.autoClubRaw(), this.onGreen()); }

  autoClubRaw() {
    const b = this.ball.pos, cup = this.hole.cup;
    const d = this.aimDist ?? Math.hypot(cup.x - b.x, cup.z - b.z);
    const surf = this.terrain.surfaceAt(b.x, b.z);
    if (this.onGreen()) return CLUBS.length - 1;                  // the putter is for the green and nowhere else (even the fringe: chip it)
    const totals = [250, 243, 212, 182, 150, 117, 82];
    if (surf === SURF.SAND) return d > 60 ? 4 : 6;
    for (let i = totals.length - 1; i >= 0; i--) if (totals[i] >= d * 0.97) return i;
    return 0;
  }
  beginAim() {
    this.state = 'aim'; this.stateT = 0;
    this.swing = this.newSwing();
    this.lie = evalLie(this.terrain, this.ball.pos.x, this.ball.pos.z);
    this.golfer.idle();
    // whatever was in hand must still be legal for this lie (e.g. the putter after the ball left the green)
    if (!this.dur.isUsable(this.clubIdx, this.onGreen())) this.clubIdx = this.autoClub();
    this.golfer.setClub(CLUBS[this.clubIdx]);
    this.shapeId = this.shapeByClub[CLUBS[this.clubIdx].id] || 'normal';
    this.camera.setMode('address', true);
    this.updateGolferStance();
    this.ui.setClub(this.clubIdx);
    this.targetAuto = true; this.targetDist = null; this.plan = null;      // new shot: target defaults to the cup / fairway aim point
    this.previewDirty = true;
    this.ui.meterShow(false);
  }

  startWalk() {
    this.aimYaw = this.suggestAim();
    this.clubIdx = this.autoClub();
    this.golfer.setClub(CLUBS[this.clubIdx]);
    this.ui.setClub(this.clubIdx);
    this.state = 'walk'; this.stateT = 0;
    this.camera.setMode('walk', true);
    this.golfer.walk(WALK_SPEED);
    this.golfer.travelYaw = this.aimYaw;
    // Walk the course instead of beelining: a route over the fairway that goes around trees, tombstones, rocks and lava.
    const gp = this.golfer.root.position, tgt = this.standTarget(new THREE.Vector3());
    const route = this.nav.findPath(gp.x, gp.z, tgt.x, tgt.z);
    this.walkPath = route ? route.pts : [{ x: tgt.x, z: tgt.z }];            // (no route at all: fall back to the straight line)
    this.walkLen = route ? route.length : Math.hypot(tgt.x - gp.x, tgt.z - gp.z);
    this.walkIdx = 0;
    this.arc.visible = this.arcDots.visible = this.landing.visible = false;
    this.ui.meterShow(false);
  }

  standTarget(out) {
    const c = Math.cos(this.aimYaw), s = Math.sin(this.aimYaw), d = this.golfer.standDist, bx = this.golfer.ballX;
    return out.set(this.ball.pos.x + c * d - s * bx, 0, this.ball.pos.z - s * d - c * bx);
  }

  // ---- shot resolution -------------------------------------------------------------------------
  handleBallEvents(ev) {
    const T = this.terrain;
    for (const e of ev) {
      switch (e.t) {
        case 'bounce': {
          const hard = e.surf === SURF.FAIRWAY || e.surf === SURF.GREEN || e.surf === SURF.TEE || e.surf === SURF.ROCK;
          if (e.speed > 3) this.audio.thud(e.speed, !hard);
          const p = new THREE.Vector3(e.x, e.y - BALL_R, e.z);
          if (e.speed > 5) {
            const col = SURF_PROPS[e.surf].color;
            this.fx.dirtBurst(p, Math.min(12, 2 + e.speed * 0.5), [col, 0x4a3020]);
            if (e.surf !== SURF.LAVA) T.dent(e.x, e.z, 0.35 + 0.02 * e.speed, Math.min(0.3, 0.01 * e.speed) * (e.surf === SURF.GREEN ? 0.4 : 1), { rim: 0.12 });
          }
          if (this.ballMods.fire) this.fx.sparksAt(p, 10, 0xff7a20, 5);
          if (this.ballMods.explosive) this.explodeBall(true);
          this.camera.kick(Math.min(0.15, e.speed * 0.005));
          break;
        }
        case 'tree': this.audio.clack(); this.fx.dirtBurst(new THREE.Vector3(e.x, e.y, e.z), 6, [0x4a3320, 0x2a8a2c]); break;
        case 'leaves': this.fx.dirtBurst(new THREE.Vector3(e.x, e.y, e.z), 10, [0x2a8a2c, 0x37a335, 0x1f6e27]); this.audio.thud(2, true); break;
        case 'obstacle': this.audio.clack(); break;
        case 'pin': this.audio.clack(); this.fx.sparksAt(new THREE.Vector3(e.x, e.y, e.z), 8, 0xffffff, 5); this.camera.kick(0.05); if (e.speed > 6) this.ui.toast('Off the flagstick!', '', 1200); break;
        case 'flag': this.audio.thud(2, true); this.fx.sparksAt(new THREE.Vector3(e.x, e.y, e.z), 5, 0xd01a22, 3); break;
        case 'hitEnemy': {
          const dmg = Math.min(70, 10 + e.speed * 1.6) + (this.ballMods.fire ? 22 : 0);
          this.enemies.damage(e.enemy, dmg, e.dirx, e.dirz, 7);
          this.audio.splat(); this.camera.kick(0.12);
          this.fx.sparksAt(new THREE.Vector3(e.x, e.y, e.z), 8, this.ballMods.fire ? 0xff7a20 : 0xffffff, 5);
          break;
        }
        default: break;
      }
    }
  }

  explodeBall(onImpact) {
    if (!this.ballMods.explosive) return;
    this.ballMods.explosive = false;
    const b = this.ball, T = this.terrain;
    const p = b.pos.clone();
    const gy = T.heightAt(p.x, p.z);
    this.fx.explosion(p, 7); this.audio.explosion(1.2); this.camera.kick(0.9);
    this.camera.fovKick = 8;
    if (p.y - gy < 10) {
      this.enemies.blast(p, 8, 130, 20);
      T.dent(p.x, p.z, 4, 1.3, { surf: SURF.SCORCH, rim: 0.25 });
    } else this.enemies.blast(new THREE.Vector3(p.x, gy, p.z), 5, 60, 8);
    // blast kicks the ball up and slows it
    b.vel.multiplyScalar(0.35); b.vel.y = Math.max(b.vel.y, 0) + 7;
    this.onExplosion(p, 8);
  }

  onExplosion(p, r) {
    // lava is unaffected; mines nearby chain-detonate
    for (const m of this.mines.mines) if (m.boom < 0 && Math.hypot(m.x - p.x, m.z - p.z) < r) m.boom = 0.2;
  }

  afterShot() {
    const b = this.ball, T = this.terrain;
    this.camera.setMode('address', true);
    this.golfer.idle();
    if (b.state === 'holed') return this.holeOut();
    if (b.state === 'lava' || b.state === 'oob') {
      const lava = b.state === 'lava';
      this.strokes++;
      this.ui.toast(lava ? 'Lava! +1 stroke — replay from last spot' : 'Lost to the abyss! +1 stroke', 'bad', 3200);
      this.audio.bad(); if (lava) this.audio.sizzle();
      if (lava) this.fx.sparksAt(b.pos.clone(), 30, 0xff6a1a, 10, 0.2, 1.2);
      const o = this.shotOrigin;
      b.place(o.x, o.y, o.z);
      this.ballMesh.visible = true;
      this.startWalk();
      return;
    }
    // at rest
    const surf = T.surfaceAt(b.pos.x, b.pos.z);
    if (surf === SURF.GREEN && !this.mp.decided) { this.promptMiniPutt(); return; }
    this.startWalk();
  }

  promptMiniPutt() {
    this.state = 'prompt';
    this.aimYaw = this.suggestAim();
    this.camera.setMode('address', true);
    this.golfer.setClub(CLUBS[CLUBS.length - 1]);
    this.updateGolferStance();
    this.ui.modal(`
      <div class="sub">you're on the green</div>
      <h2>⛳ MINIPUTT CHALLENGE?</h2>
      <p>Accept and cursed obstacles will claw up between your ball and the cup —<br/>tombstone walls, hellfire bumpers, reaper blades, crypt doors and lava pits.</p>
      <p><b style="color:#7dff9a">Accepting is a bonus on your score:</b> every result from bogey up earns <b>+1 powerup</b>, and a hole in one earns <b>every powerup</b>.<br/>Decline and you putt on a clean green — with the normal rewards.</p>`,
      [
        { label: 'ACCEPT CHALLENGE', key: 'Y', cb: () => this.resolvePrompt(true) },
        { label: 'JUST PUTT', cls: 'alt', key: 'N', cb: () => this.resolvePrompt(false) },
      ]);
  }

  resolvePrompt(accept) {
    this.ui.closeModal();
    this.mp.decided = true;
    this.audio.click();
    if (accept) {
      this.mp.accepted = true; this.mp.putts = 0;
      this.miniputt.start(this.ball.pos, this.hole.cup, this.terrain, this.seed + this.holeIndex * 31 + this.strokes);
      this.nav.setDynamic(this.miniputt.obstacles);                      // the golfer must walk around them too
      for (const o of this.miniputt.obstacles) { this.fx.dirtBurst(new THREE.Vector3(o.x, o.y, o.z), 12, [0x2a1a14, 0x4a3020]); }
      this.audio.explosion(0.3);
      this.camera.kick(0.25);
      this.ui.banner('MINIPUTT!', '+1 powerup on your score for this hole');
      this.ui.toast(`Obstacles: ${this.miniputt.summary.join(' · ')}`, 'gold', 4200);
    }
    this.clubIdx = CLUBS.length - 1;
    this.beginAim();
  }

  holeOut() {
    this.state = 'holeout'; this.stateT = 0;
    const b = this.ball;
    this.audio.cup();
    this.fx.firework(new THREE.Vector3(this.cupV.x, this.cupV.y + 2, this.cupV.z));
    this.golfer.celebrate = true;
    this.camera.setMode('celebrate', true);
    this.ui.meterShow(false);
    const par = this.hole.par;
    const diff = this.strokes - par;
    this.holeDiff = diff;
    const reward = scoreReward(this.strokes, par, this.mp.accepted, this.weather.rewards);   // see rewards.js: par 1 … ace 5; miniputt accepted = +1, ace = all
    this.holeReward = reward;
    const label = this.strokes === 1 ? 'HOLE IN ONE!' : diff <= -3 ? 'ALBATROSS!' : diff === -2 ? 'EAGLE!' : diff === -1 ? 'BIRDIE!' : diff === 0 ? 'PAR' : diff === 1 ? 'BOGEY' : diff === 2 ? 'DOUBLE BOGEY' : `+${diff}`;
    this.ui.banner(label, `${this.strokes} strokes · Par ${par}${rewardText(reward) ? ' · reward: ' + rewardText(reward) : ''}`);
    this.score += Math.max(0, (3 - diff)) * 50;
    this.card[this.holeIndex] = { par, strokes: this.strokes };
    if (this.vs) this.vsHoleOut();
    this.hp = Math.min(this.maxHp, this.hp + 15);
    this.later(0.1, () => { this.ballMesh.visible = false; });
    this.later(3.0, () => this.afterHoleOut());
    // clear obstacles & stop spawning (state change handles spawning)
    this.storm.stop();
  }

  afterHoleOut() {
    const r = this.holeReward || { picks: 0, all: false, label: '' };
    const done = () => this.showHoleSummary();
    if (r.all) { this.grantAllPowerups(r.label, done); return; }       // hole in one with the miniputt accepted: the whole bag
    // the score decides how many picks (par 1 … hole in one 5; +1 when the miniputt was accepted), one after another
    if (r.picks > 0) this.showRewardPicks(r.picks, `${r.label}${r.bonus ? ' + miniputt bonus' : ''}`, done);
    else done();
  }

  /** Hole in one: one of every powerup, at its normal pack size (e.g. a pack of 3 mines). */
  grantAllPowerups(label, then) {
    const cards = POWERUP_ORDER.map((id, n) => {
      const p = POWERUPS[id];
      this.inv[id] = (this.inv[id] || 0) + p.qty;
      return `<div class="pcard" style="width:128px;cursor:default;pointer-events:none"><div class="ic">${p.icon}</div><div class="nm">${p.name}${p.qty > 1 ? ' ×' + p.qty : ''}</div><div class="kbd" style="margin-top:6px">${n + 1}</div></div>`;
    }).join('');
    this.audio.pickup();
    this.fx.firework(new THREE.Vector3(this.cupV.x, this.cupV.y + 4, this.cupV.z), 0xffd24a);
    this.ui.modal(`<div class="sub">${label}</div><h2>EVERY POWERUP IS YOURS</h2><p>The whole bag, for the rest of this round — hit a number key to use one.</p><div class="cards">${cards}</div>`,
      [{ label: 'COLLECT', key: 'Enter', cb: () => { this.ui.closeModal(); this.ui.toast('All powerups added to your bag', 'good', 3500); then(); } }]);
  }

  /** Pick one of three random powerups, `total` times in a row (fresh choices each round). */
  showRewardPicks(total, reason, then, round = 1) {
    if (round > total) { then(); return; }
    const choices = rollChoices(Math.random, 3);
    const cards = choices.map((id, i) => {
      const p = POWERUPS[id];
      return `<div class="pcard" data-i="${i}"><div class="ic">${p.icon}</div><div class="nm">${p.name}${p.qty > 1 ? ' ×' + p.qty : ''}</div><div class="ds">${p.desc}</div><div class="kbd" style="margin-top:8px">${i + 1}</div></div>`;
    }).join('');
    this.audio.pickup();
    this.ui.modal(`<div class="sub">${reason}</div><h2>CHOOSE YOUR POWERUP</h2><p>${total > 1 ? `<b>Pick ${round} of ${total}</b> — ` : ''}Use it any time during this round — hit its number key.</p><div class="cards">${cards}</div>`);
    const pick = (i) => {
      const id = choices[i];
      if (id === undefined) return;
      this.inv[id] = (this.inv[id] || 0) + POWERUPS[id].qty;
      this.pickKeys = null;
      this.ui.closeModal();
      this.ui.toast(`${POWERUPS[id].icon} ${POWERUPS[id].name} acquired (press ${POWERUP_ORDER.indexOf(id) + 1})`, 'good', 3000);
      this.audio.pickup();
      this.showRewardPicks(total, reason, then, round + 1);
    };
    this.pickKeys = pick;
    this.ui.el.card.querySelectorAll('.pcard').forEach((el) => (el.onclick = () => pick(+el.dataset.i)));
  }


  showHoleSummary() {
    if (this.vs) { this.vs.uiReady = true; this.vsAdvance(); return; }          // multiplayer has its own results screens
    const last = this.holeIndex >= this.course.holes.length - 1;
    const par = this.hole.par, diff = this.strokes - par;
    const diffTxt = diff === 0 ? 'Even par' : diff > 0 ? `${diff} over par` : `${-diff} under par`;
    if (last) return this.showFinal();
    this.ui.modal(`
      <div class="sub">hole ${this.holeIndex + 1} complete</div>
      <h2>${this.hole.name}</h2>
      <p style="font-size:22px"><b class="${diff <= 0 ? 'good' : 'badc'}">${this.strokes} strokes</b> — ${diffTxt}</p>
      <p>Undead slain: <b>${this.kills}</b> &nbsp;·&nbsp; Score: <b>${this.score}</b> &nbsp;·&nbsp; HP restored to <b>${Math.round(this.hp)}</b></p>`,
      [{ label: `NEXT HOLE`, key: 'Enter', cb: () => { this.ui.closeModal(); this.loadHole(this.holeIndex + 1); } }]);
  }

  showFinal() {
    let totPar = 0, tot = 0;
    const rows = this.card.map((c, i) => { totPar += c.par; tot += c.strokes; const d = c.strokes - c.par; return `<tr><td>${i + 1}</td><td>${c.par}</td><td>${c.strokes}</td><td class="${d <= 0 ? 'good' : 'badc'}">${d > 0 ? '+' + d : d}</td></tr>`; });
    const table = (r) => `<table class="sc"><tr><th>Hole</th><th>Par</th><th>Strokes</th><th>+/-</th></tr>${r.join('')}</table>`;
    const card = rows.length > 9 ? `<div class="sc2">${table(rows.slice(0, 9))}${table(rows.slice(9))}</div>` : table(rows);      // 18 holes: front and back nine side by side
    const d = tot - totPar;
    const eligible = this.recordEligible();
    const needName = eligible && !settings.name && !this.skipRecord;           // a first round on a fixed course: ask who is playing
    const round = eligible && !needName && !this.skipRecord ? this.recordRound(tot, totPar) : null;
    const note = needName ? `<div class="ov-form" style="max-width:340px"><label>Your name for the leaderboards<input id="finalName" maxlength="16" spellcheck="false" placeholder="Enter your name" /></label></div>`
      : round ? `<p id="recNote" style="font-size:13px;color:#d9c4ac">${this.localRecordNote(round)}</p>`
      : eligible ? '<p style="font-size:12px;color:#a88a76">This round was not saved to the leaderboards.</p>'
      : this.course.random ? '<p style="font-size:12px;color:#a88a76">Random courses have no leaderboard: play a real or saved course to chase records.</p>' : '';
    const stats = `
      <div class="sub">round complete</div><h1>YOU SURVIVED</h1>
      <p style="font-size:20px">Final: <b class="${d <= 0 ? 'good' : 'badc'}">${tot} (${d > 0 ? '+' : ''}${d})</b> &nbsp;·&nbsp; ${this.score} pts &nbsp;·&nbsp; ${fmtTime(this.roundTime)}</p>
      <p>${this.kills} slain &nbsp;·&nbsp; ${this.powerupsUsed} powerup${this.powerupsUsed === 1 ? '' : 's'} used</p>
      ${note}${card}`;
    this.state = 'summary';
    if (needName) {
      const save = () => {
        const n = cleanText(document.getElementById('finalName')?.value, 16);
        if (!n) { this.ui.toast('Type a name first', 'bad', 1500); return; }
        settings.name = n;
        this.showFinal();                                                       // now with a name: the round is recorded
      };
      this.ui.modal(stats, [{ label: 'SAVE SCORE', key: 'Enter', cb: save }, { label: 'SKIP', cls: 'alt', key: 'S', cb: () => { this.skipRecord = true; this.showFinal(); } }]);
      const input = document.getElementById('finalName');
      input.onkeydown = (e) => { if (e.key === 'Enter') save(); };
      input.focus();
      return;
    }
    this.ui.modal(stats, [...this.endButtons('PLAY AGAIN'), ...(round ? [{ label: '🏆 LEADERBOARD', cls: 'alt', key: 'L', cb: () => this.recordsUI.open({ key: round.info.key, weather: this.skyId, back: () => this.recordsUI.close() }) }] : [])]);
    if (round) this.submitRecord(round);
  }

  /** Only fixed courses have leaderboards (a random course is different every round), and not a single test hole from the editor or a match. */
  recordEligible() {
    const c = this.course;
    return !(c.random || this.vs || c.holeOffset !== undefined || this.card.length !== c.holes.length || this.card.some((x) => !x));
  }

  /** The finished round as a record, kept on this device under the player's name. Returns { info, rec, local } or null. */
  recordRound(tot, totPar) {
    let rec;
    try {
      rec = cleanRecord({ name: settings.name, perHole: this.card.map((x) => x.strokes), strokes: tot, par: totPar, points: this.score, powerups: this.powerupsUsed, kills: this.kills, time: this.roundTime, at: Date.now() });
    } catch (e) { return null; }
    const info = courseInfo(this.course, this.skyId);                 // each weather has its own boards
    return { info, rec, local: this.records.add(info, rec) };
  }

  localRecordNote({ info, rec, local }) {
    const mine = this.records.get(info.key)?.players[rec.name.toLowerCase()];
    const what = { strokes: 'fewest strokes', points: 'most points', time: 'fastest time', powerups: 'fewest powerups' };
    const names = local.improved.map((id) => what[id]);
    const first = mine?.rounds === 1;
    let s = first ? `First round on <b>${esc(info.name)}</b> recorded as <b>${esc(rec.name)}</b>.`
      : names.length ? `🏅 New personal best: <b>${names.join(', ')}</b>.` : 'Round saved. Your personal bests still stand.';
    if (!first && local.holes.length) s += ` New best on hole${local.holes.length > 1 ? 's' : ''} ${local.holes.map((i) => i + 1).join(', ')}.`;
    return s;
  }

  /** Post the round to the online leaderboards, and add the ranks to the round-complete screen when the server answers. */
  async submitRecord({ info, rec }) {
    const add = (html) => { const n = document.getElementById('recNote'); if (n) n.innerHTML += '<br>' + html; };
    try {
      const r = await this.netui.lib.postRecord(info, rec);
      add(`🌍 Online ranks: ${BOARDS.map((b) => `${b.short} <b>#${r.ranks[b.id].rank}</b>`).join(' · ')}`);
    } catch (e) { add(`🌍 Not posted online: ${esc(e.message)}`); }
  }

  // ---- combat ----------------------------------------------------------------------------------
  bash() {
    const g = this.golfer;
    // allowed while aiming, walking, and while the ball is in flight (the golfer defends himself off-camera)
    const okState = this.state === 'aim' || this.state === 'walk' || this.state === 'flight';
    if (this.bashCd > 0 || g.bashing || !okState) return;
    // F mid-swing: drop the swing (no stroke counted) and bash straight away
    if (this.swing.phase === 'back' || this.swing.phase === 'down') this.cancelSwing();
    if (this.swing.phase === 'follow' || this.swing.phase === 'recover') this.swing.phase = 'idle';       // cut the follow-through / recovery short
    this.bashCd = 0.95;
    const gp = g.root.position;
    // turn to face the nearest creature (or keep facing the ball line)
    const near = this.enemies.nearest(gp.x, gp.z, 8);
    this.bashDir = near
      ? new THREE.Vector2(near.pos.x - gp.x, near.pos.z - gp.z).normalize()
      : new THREE.Vector2(Math.sin(g.root.rotation.y), Math.cos(g.root.rotation.y));
    g.setFacing(Math.atan2(this.bashDir.x, this.bashDir.y));
    g.bash();
    this.audio.whoosh(0.9);
    this.later(BASH_IMPACT, () => this.bashImpact());
  }

  bashImpact() {
    const g = this.golfer, gp = g.root.position, T = this.terrain;
    const fx = this.bashDir.x, fz = this.bashDir.y;
    // the club head lands about 1.7m in front of the golfer
    const ix = gp.x + fx * 1.7, iz = gp.z + fz * 1.7;
    const p = new THREE.Vector3(ix, T.visualHeightAt(ix, iz), iz);
    let hit = 0;
    for (const e of this.enemies.list) {
      if (!e.alive) continue;
      const dx = e.pos.x - gp.x, dz = e.pos.z - gp.z, d = Math.hypot(dx, dz);
      if (d > 3.8 + e.radius) continue;
      if ((dx * fx + dz * fz) / (d || 1) < 0.15) continue;
      this.enemies.damage(e, 38, dx, dz, 11); hit++;
    }
    this.fx.slam(p, hit ? 1.25 : 1);
    T.dent(ix, iz, 0.7, 0.18, { rim: 0.12 });
    this.audio.thud(9, false); if (hit) this.audio.splat();
    if (hit) this.ui.toast(`Bash! ${hit} creature${hit > 1 ? 's' : ''} clubbed`, 'good', 1300);
    else if (this.state === 'flight') this.ui.toast('Whiff — nothing in reach', '', 900);
    if (hit) this.wearClub(hit);        // every creature struck costs the club in hand one point of durability
    this.camera.kick(hit ? 0.3 : 0.15);
  }

  onPlayerHit(dmg, e) {
    if (this.state === 'dead' || this.state === 'holeout' || this.state === 'summary') return;
    this.hp -= dmg;
    this.golfer.flinch();
    this.audio.hurt();
    this.ui.damageFlash(0.8);
    this.camera.kick(0.3);
    if (this.swing.phase === 'back' || this.swing.phase === 'down') this.cancelSwing('Swing interrupted!', 'bad');
    if (this.hp <= 0) this.die();
  }

  die() {
    if (this.vs) { this.vsRevive(); return; }
    this.hp = 0; this.state = 'dead';
    this.golfer.die();
    this.ui.meterShow(false);
    this.ui.damageFlash(1);
    this.later(1.4, () => {
      this.ui.modal(`
        <div class="sub">the back nine claims another</div><h1 style="color:#ff6a5a">YOU DIED</h1>
        <p>Reached hole ${this.holeIndex + 1} · ${this.kills} undead slain · ${this.score} pts</p>`,
        this.endButtons('TRY AGAIN'));
    });
  }

  onEnemyKill(e) {
    this.kills++;
    this.score += e.def.score;
    this.audio.splat();
    if (e.type === 'brute') this.ui.toast('Fairway Brute slain!', 'gold');
  }

  // ---- powerups --------------------------------------------------------------------------------
  /** One powerup used up (they count toward the round's record: the fewer the better). */
  spend(id) { this.inv[id]--; this.powerupsUsed++; }

  usePowerup(id) {
    const okState = ['aim', 'flight', 'walk', 'intro'].includes(this.state);
    if (!okState || !id) return;
    const have = this.inv[id] || 0;
    const g = this.golfer.root.position;
    if (id === 'explosive' && this.ballMods.explosive && this.state === 'flight') { this.explodeBall(false); return; }
    if (have <= 0) { this.ui.toast(`No ${POWERUPS[id].name}`, 'bad', 1200); return; }
    switch (id) {
      case 'mine': {
        const near = this.enemies.nearest(g.x, g.z, 40);
        let x = g.x, z = g.z;
        if (near) { const dx = near.pos.x - g.x, dz = near.pos.z - g.z, l = Math.hypot(dx, dz) || 1; x += (dx / l) * 2.8; z += (dz / l) * 2.8; }
        else { x += Math.sin(this.aimYaw) * 1.5; z += Math.cos(this.aimYaw) * 1.5; }
        if (this.terrain.surfaceAt(x, z) === SURF.LAVA) return;
        this.mines.bury(x, z);
        this.spend('mine'); this.audio.click(); this.ui.toast('Mine buried — mind your step', 'good', 1800);
        break;
      }
      case 'explosive': case 'hellfire': case 'anchor': {
        if (this.state !== 'aim' || this.swing.phase !== 'idle') return;
        this.armed[id] = !this.armed[id];
        this.audio.click();
        this.ui.toast(this.armed[id] ? `${POWERUPS[id].name} armed for next shot` : `${POWERUPS[id].name} disarmed`, this.armed[id] ? 'good' : '', 1800);
        this.previewDirty = true;
        break;
      }
      case 'storm':
        if (this.storm.active) return;
        this.storm.start(10); this.spend('storm');
        this.ui.banner('STORM CALLED', 'smite them all'); this.audio.thunder();
        break;
      case 'heal':
        if (this.hp >= this.maxHp) { this.ui.toast('Already full health', '', 1200); return; }
        this.hp = Math.min(this.maxHp, this.hp + 40); this.spend('heal');
        this.audio.pickup(); this.ui.toast('+40 HP — tastes like regret', 'good', 1800);
        break;
      case 'mulligan':
        if (!this.lastShot) { this.ui.toast('Nothing to undo yet', 'bad', 1500); return; }
        this.doMulligan(); this.spend('mulligan');
        break;
      default: break;
    }
  }

  doMulligan() {
    const s = this.lastShot, b = this.ball;
    this.ballMods = { explosive: false, fire: false };
    b.place(s.x, s.y, s.z);
    this.ballMesh.visible = true;
    this.strokes = s.strokes; this.mp.putts = s.putts;
    this.lastShot = null;
    this.golfer.celebrate = false;
    this.swing = this.newSwing();
    this.aimYaw = s.yaw;
    this.startWalk();
    this.ui.banner('MULLIGAN', 'stroke erased');
    this.audio.pickup();
  }

  // ---- per-frame -------------------------------------------------------------------------------
  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    const rawMs = now - this.last;
    let dt = rawMs / 1000;
    this.last = now;
    this.frameWall = Math.min(rawMs / 1000, 0.25);              // real time of this frame, but a long stall (a hole loading) counts for at most a quarter second
    dt = Math.min(dt, 0.05);
    this.trackFps(rawMs, now);
    const frozen = this.paused || this.state === 'loading' || this.state === 'title' || (this.ui.modalOpen && this.state !== 'holeout' && this.state !== 'dead');
    if (this.editor.isOpen) return;        // the editor covers the screen: don't burn GPU behind it
    if (!frozen) {
      this.update(dt);
      if (!this.vs && (this.state === 'aim' || this.state === 'flight' || this.state === 'walk')) this.roundTime += Math.min(rawMs / 1000, 1);      // play time: real time, not the capped game step, and not the fly-over, menus or pauses
    } else this.updateIdleVisuals(dt);
    if (this.vs) this.vsTick(dt);          // rivals keep moving (and our pose keeps going out) even while a menu is open
    this.render();
  }

  /**
   * Frame pacing. The PerfGovernor watches real frame times and sheds the cheapest-to-lose costs (shadow rate,
   * resolution, MSAA, LOD distances) when the game can't hold 60 fps, and wins them back when there is headroom.
   */
  trackFps(rawMs, now) {
    this.fps = lerp(this.fps, 1000 / Math.max(rawMs, 0.1), 0.05);
    this.frames++;
    const live = !document.hidden && !this.paused && this.state !== 'loading' && !this.editor.isOpen;
    if (live) this.perf.frame(rawMs, now);
    else this.perf.reset(now);              // loading / pause / editor frames say nothing about gameplay cost
  }

  /** Sky mood: sky shader, sun/fill light, fog, plus the tone-mapping exposure and bloom threshold that suit it. */
  applySky(id, persist = true) {
    this.skyId = id;
    if (persist) localStorage.setItem('fth_sky', id);
    this.sky.setPreset(id);
    this.renderer.toneMappingExposure = this.sky.preset.exposure;
    this.bloom.threshold = this.sky.preset.bloomThreshold;      // a bright sky must not bloom; lava & fire still do
  }

  applyPerf(lv) {
    this.perfLevel = lv;
    const pr = Math.min(devicePixelRatio, this.q.pr, lv.prCap);
    if (Math.abs(pr - this.pr) > 0.01) { this.pr = pr; this.applyPr(); }
    const samples = Math.min(this.q.msaa, lv.msaa);
    if (this.q.bloom && this.composer.renderTarget1.samples !== samples) {
      this.composer.renderTarget1.samples = samples; this.composer.renderTarget2.samples = samples;
      this.composer.renderTarget1.dispose(); this.composer.renderTarget2.dispose();
    }
    this.sky.setShadowQuality(Math.max(512, Math.round(this.q.shadow * lv.shadowScale)), this.q.extent);
    this.applyRelief();
    this.cullT = 0;                          // re-evaluate LOD / draw distance immediately
  }

  /** Ground relief: on at the size the quality preset asks for, unless the frame-rate governor has shed it. */
  applyRelief() {
    const on = this.reliefOn && this.q.relief > 0 && this.perfLevel.relief !== false;
    reliefUniforms.uRelief.value.set(this.q.relief || 0.02, on ? 1 : 0);
  }

  applyPr() {
    this.renderer.setPixelRatio(this.pr);
    this.composer.setPixelRatio(this.pr);
    this.composer.setSize(innerWidth, innerHeight);
  }

  updateIdleVisuals(dt) {
    this.time += dt;
    voxelUniforms.uTime.value = this.time;
    this.updateWind(dt);
    this.sky.update(dt, this.time, this.camera.active);
    if (this.state === 'title') {
      // slow orbit around the tee for the menu background (or around the golfer while customising him)
      const t = this.time * 0.08, b = this.ball.pos;
      const cam = this.camera.persp;
      if (this.customizing) {
        const gp = this.golfer.root.position, a = this.time * 0.35;
        this.practiceSwing();
        cam.position.set(gp.x + Math.cos(a) * 3.4, gp.y + 1.35, gp.z + Math.sin(a) * 3.4);
        cam.lookAt(gp.x, gp.y + 0.95, gp.z);
      } else {
        cam.position.set(b.x + Math.cos(t) * 22, b.y + 9, b.z + Math.sin(t) * 22 - 6);
        cam.lookAt(b.x, b.y + 2, b.z + 40);
      }
      this.camera.active = cam; this.camera.focus.copy(b);
      this.fx.update(dt);
      this.terrain?.update(this.q.rebuildMs + 1);
      this.golfer.update(dt);
      this.enemies.list.forEach((e) => this.enemies.sync(e, false, 0));
    }
    this.renderMeta(dt);
  }

  update(dt) {
    this.time += dt; this.stateT += dt;
    this.world.time = this.time;
    voxelUniforms.uTime.value = this.time;
    const T = this.terrain, ball = this.ball;
    this.bashCd = Math.max(0, this.bashCd - dt);
    for (let i = this.timers.length - 1; i >= 0; i--) { this.timers[i].t -= dt; if (this.timers[i].t <= 0) { const f = this.timers.splice(i, 1)[0].fn; f(); } }

    switch (this.state) {
      case 'intro':
        if (this.stateT > 5.6) this.beginAim();
        break;
      case 'aim': this.updateAim(dt); break;
      case 'flight': this.updateFlight(dt); break;
      case 'walk': this.updateWalk(dt); break;
      default: break;
    }
    if (this.state === 'aim' || this.state === 'flight' || this.state === 'walk') this.updateSwing(dt);
    // keep a follow-through playing even while the ball is in flight
    if (this.state === 'flight' && this.swing.phase === 'follow') { /* handled in updateSwing */ }

    // world systems
    const gp = this.golfer.root.position;
    const spawning = ['aim', 'flight', 'walk'].includes(this.state);
    this.enemies.lodFocus = this.camera.active.position; this.enemies.lodBias = this.perfLevel.charLod || 0;
    this.enemies.update(dt, gp, T, this.time, this.difficultyHole(), spawning && this.stateT > 0.5);
    this.mines.update(dt);
    this.storm.update(dt);
    this.miniputt.update(dt);
    if (this.miniputt.active && ball.state === 'rest') this.restCollide(dt);
    this.fx.update(dt);
    T.update(this.q.rebuildMs);
    this.golfer.update(dt);
    if (this.golfer.bashSwinging) {
      // glowing swing trail along the club head
      const hp = this.golfer.clubHeadWorld(this._tmpV || (this._tmpV = new THREE.Vector3()));
      this.fx.sparksAt(hp, 3, 0xffb050, 3, 0.14, 0.35);
    }
    this.updateBallVisuals(dt);
    this.updateWind(dt);
    this.updatePin(dt);
    this.camera.update(dt, { ball, golfer: this.golfer, yaw: this.aimYaw, putter: !!CLUBS[this.clubIdx].putter, cup: this.cupV, terrain: T });
    this.renderMeta(dt);
    this.sky.update(dt, this.time, this.camera.active);
    if (this.camera.active.isOrthographicCamera) this.sky.emberMat.uniforms.uCenter.value.copy(this.camera.focus);
  }

  restCollide(dt) {
    const ev = []; const b = this.ball;
    for (const o of this.miniputt.obstacles) o.collide(b, dt, ev, this.world);
    if (b.vel.lengthSq() > 0.01 && b.state === 'rest') { b.state = 'flight'; this.state = 'flight'; this.camera.setIsoYawFromShot(this.aimYaw); this.camera.setMode('flight', true); this.shotOrigin = this.shotOrigin || b.pos.clone(); }
    if (ev.some((e) => e.t === 'lava')) this.state = 'flight';
  }

  updateAim(dt) {
    const sw = this.swing;
    if (sw.phase === 'idle') {
      const fine = this.keys.has('Shift') ? 0.25 : 1;
      let d = 0;
      if (this.keys.has('a') || this.keys.has('ArrowLeft')) d += 1;
      if (this.keys.has('d') || this.keys.has('ArrowRight')) d -= 1;
      if (d) { this.aimYaw += d * dt * 0.55 * fine; this.previewDirty = true; }
      // W/S (or up/down): choose how far to hit it. Hold to speed up; Shift for fine steps.
      let td = 0;
      if (this.keys.has('w') || this.keys.has('ArrowUp')) td += 1;
      if (this.keys.has('s') || this.keys.has('ArrowDown')) td -= 1;
      const wasAdjusting = this.adjusting;
      this.touchAdjust = Math.max(0, (this.touchAdjust || 0) - dt);
      this.adjusting = td !== 0 || this.touchAdjust > 0;
      this.tdHold = td ? this.tdHold + dt : 0;
      if (td && this.plan) {
        const putt = !!CLUBS[this.clubIdx].putter;
        const rate = (putt ? 2.2 : 16) * (this.keys.has('Shift') ? 0.2 : 1) * (1 + Math.min(3, this.tdHold * 1.5));
        this.targetDist = (this.targetDist ?? this.plan.target) + td * rate * dt;
        this.targetAuto = false;
        this.previewDirty = true;
      } else if (wasAdjusting) this.previewDirty = true;               // key released: redo the preview with the exact polish
      if (this.previewDirty) this.refreshPreview();
      if (!this.golfer.bashing) this.updateGolferStance();
    }
    this.camera.setMode(sw.phase === 'back' || sw.phase === 'down' ? 'swing' : 'address');
  }

  // ---- aim by distance ------------------------------------------------------------------------
  /** Everything the planner needs to know about the shot being lined up. Uses the hole's mean wind (gusts are the gamble). */
  planContext() {
    const club = CLUBS[this.clubIdx];
    return {
      terrain: this.terrain, wind: this.hole.wind, from: this.ball.pos, club, yaw: this.aimYaw, lie: this.lie,
      mods: { boost: this.armed.hellfire }, shape: club.putter ? 'normal' : this.shapeId,
    };
  }

  /** Sensible default distance: the cup when it lies ahead, the fairway aim point on a dogleg; for putts, just past the cup. */
  autoTarget(max) {
    const b = this.ball.pos, cup = this.hole.cup, club = CLUBS[this.clubIdx];
    const ax = Math.sin(this.aimYaw), az = Math.cos(this.aimYaw);
    const proj = (cup.x - b.x) * ax + (cup.z - b.z) * az;                 // distance to the cup along the aim line
    if (club.putter) return clamp(proj > 0.3 ? proj + 0.35 : Math.hypot(cup.x - b.x, cup.z - b.z), 0.6, Math.max(max, 2));
    const sug = this.suggestAim();
    if (Math.abs(wrapAngle(this.aimYaw - sug)) < 0.03 && this.aimDist) return clamp(this.aimDist, 8, max);
    return clamp(proj > 8 ? proj : max * 0.8, 8, max);
  }

  /** Work out the power for the chosen target distance. `exact` polishes it with accurate simulations. */
  refreshPlan(exact = true) {
    const club = CLUBS[this.clubIdx], c = this.planContext();
    this.planner.ensure(c);
    const max = this.planner.maxDistance;
    if (this.targetAuto || this.targetDist == null) this.targetDist = this.autoTarget(max);
    this.targetDist = clamp(this.targetDist, club.putter ? 0.5 : 8, club.putter ? Math.max(max, 2) : Math.max(max, 9));
    const sol = this.planner.solve(c, this.targetDist, exact);
    this.plan = { power: sol.power, reachable: sol.reachable, max: sol.max, target: this.targetDist };
  }

  /** Extra meter info: the gold distance tick plus a live readout (power -> distance, or hook/slice while shaping). */
  meterExtra(power, err = null, shaping = false) {
    const plan = this.plan, ex = {};
    if (plan) {
      ex.target = plan.power;
      ex.targetText = `Target ${plan.target.toFixed(plan.target < 20 ? 1 : 0)} m → ${Math.round(plan.power * 100)}% power${plan.reachable ? '' : ' (out of range)'}`;
    }
    if (shaping) { ex.shaping = true; ex.live = shapeLabel(err ?? 0); }
    else ex.live = { text: `${Math.round(power * 100)}% → ~${this.planner.distanceFor(power).toFixed(power > 0 && this.planner.distanceFor(power) < 20 ? 1 : 0)} m`, cls: '' };
    return ex;
  }

  /** Copy a simulated path into the aim line and park the landing ring at its end. */
  drawPath(pts, lift, landed, ringScale = 1) {
    const pos = this.arc.geometry.attributes.position;
    let n = 0;
    const step = Math.max(1, Math.floor(pts.length / 140));
    for (let i = 0; i < pts.length && n < 790; i += step) { const p = pts[i]; pos.setXYZ(n++, p.x, p.y + lift, p.z); }
    pos.setXYZ(n++, landed.x, landed.y + lift, landed.z);
    pos.needsUpdate = true;
    this.arc.geometry.setDrawRange(0, n);
    this.arc.visible = this.arcDots.visible = true;
    this.landing.visible = true;
    this.landing.position.set(landed.x, this.terrain.heightAt(landed.x, landed.z) + 0.15, landed.z);
    this.landing.scale.setScalar(ringScale);
  }

  /** Aim line colour tells you the shape: blue = hook, orange = slice, gold = straight. */
  tintArc(err) {
    const c = this.arc.material.color;
    if (err < -0.02) c.setRGB(0.5, 1.2, 2.6); else if (err > 0.02) c.setRGB(2.6, 1.0, 0.45); else c.setRGB(2.4, 2.0, 0.9);
    this.arcDots.material.color.copy(c);
  }

  /** While swinging: the aim line follows power (backswing) and the hook/slice shaping (downswing) in real time. */
  updateLive(dt) {
    this.liveT = (this.liveT || 0) - dt;
    if (this.liveT > 0) return;
    this.liveT = 0.06;
    const sw = this.swing, club = CLUBS[this.clubIdx], b = this.ball.pos, T = this.terrain;
    if (this.plan === null || this.lie == null) return;
    const power = sw.phase === 'back' ? Math.max(0.02, sw.value) : sw.power;
    const err = sw.phase === 'down' ? (sw.clicked ? sw.error : markerError(sw.value, sw.power)) : 0;
    if (club.putter) {
      const r = previewPutt(T, b, club, power, this.aimYaw, this.lie, { fast: true });
      this.drawPath(r.pts, 0.1, r.rest, 0.3);
    } else {
      const r = previewShot(T, this.hole.wind, b, club, power, this.aimYaw, this.lie, { boost: this.armed.hellfire }, this.shapeId, { error: err, fast: true });
      this.drawPath(r.pts, 0, r.landed, 1);
    }
    this.tintArc(err);
  }

  refreshPreview() {
    this.previewDirty = false;
    const club = CLUBS[this.clubIdx], b = this.ball, T = this.terrain;
    const avail = shapesFor(club);
    if (!avail.includes(this.shapeId)) this.shapeId = 'normal';
    this.ui.setShapes(avail, this.shapeId, SHAPES);
    this.lie = evalLie(T, b.pos.x, b.pos.z);
    this.refreshPlan(!this.adjusting);                       // while a distance key is held, skip the exact polish (it runs on release)
    const plan = this.plan, fast = !!this.adjusting;
    const cupD = Math.hypot(this.hole.cup.x - b.pos.x, this.hole.cup.z - b.pos.z);
    const shapeName = this.shapeId !== 'normal' && !club.putter ? SHAPES[this.shapeId].name + ' · ' : '';
    if (club.putter) {
      const r = previewPutt(T, b.pos, club, plan.power, this.aimYaw, this.lie, { fast });
      this.drawPath(r.pts, 0.1, r.rest, 0.3);               // the real roll, so you can see the break
      this.planText = `Target ${plan.target.toFixed(1)} m → ${Math.round(plan.power * 100)}% power · cup ${cupD.toFixed(1)} m · stops ≈ ${r.dist.toFixed(1)} m`;
    } else {
      const r = previewShot(T, this.hole.wind, b.pos, club, plan.power, this.aimYaw, this.lie, { boost: this.armed.hellfire }, this.shapeId, { fast });
      this.drawPath(r.pts, 0, r.landed, 1);
      const carry = Math.hypot(r.landed.x - b.pos.x, r.landed.z - b.pos.z);
      this.planText = plan.reachable
        ? `${shapeName}Target ${plan.target.toFixed(0)} m → ${Math.round(plan.power * 100)}% power · lands ≈ ${carry.toFixed(0)} m · range ${plan.max.toFixed(0)} m`
        : `${shapeName}${plan.target.toFixed(0)} m is beyond the ${club.name} — full power ≈ ${plan.max.toFixed(0)} m`;
    }
    this.tintArc(0);
    // gold target ring on the ground at the chosen distance along the aim line
    const tx = b.pos.x + Math.sin(this.aimYaw) * plan.target, tz = b.pos.z + Math.cos(this.aimYaw) * plan.target;
    this.targetRing.position.set(tx, T.heightAt(tx, tz) + 0.12, tz);
    this.targetRing.scale.setScalar(club.putter ? 0.45 : 1);
    this.arc.visible = this.arcDots.visible = this.swing.phase === 'idle';
    this.landing.visible = this.swing.phase === 'idle';
    this.ui.setClub(this.clubIdx);
  }
  updateFlight(dt) {
    const b = this.ball;
    if (this.swing.phase === 'idle') { /* nothing */ }
    this.evBuf = this.evBuf || [];
    const ev = b.update(dt, this.world, this.evBuf);
    this.handleBallEvents(ev);
    // trail
    this.trailT = (this.trailT || 0) - dt;
    if (b.state === 'flight' && b.pos.y > 0.6 && b.speed > 6 && this.trailT <= 0) {
      this.trailT = 0.018;
      this.fx.trail(b.pos, this.ballMods.fire ? new THREE.Color(3, 1.1, 0.2) : new THREE.Color(1.2, 1.5, 2.2));
    }
    if (b.state !== 'flight') this.afterShot();
  }

  updateWalk(dt) {
    const g = this.golfer, gp = g.root.position;
    if (g.bashing) return;           // stand and fight while the club is swinging
    const path = this.walkPath;
    if (!path || !path.length) { this.beginAim(); return; }
    // follow the route: advance past waypoints we have reached
    let tgt = path[this.walkIdx];
    let dx = tgt.x - gp.x, dz = tgt.z - gp.z, d = Math.hypot(dx, dz);
    while (d < 0.45 && this.walkIdx < path.length - 1) {
      tgt = path[++this.walkIdx];
      dx = tgt.x - gp.x; dz = tgt.z - gp.z; d = Math.hypot(dx, dz);
    }
    const last = this.walkIdx === path.length - 1;
    if ((last && d < 0.35) || this.stateT > Math.max(14, (this.walkLen / WALK_SPEED) * 2.5)) { this.beginAim(); return; }
    let remain = d;
    for (let k = this.walkIdx + 1; k < path.length; k++) remain += Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z);
    const speed = Math.max(WALK_SPEED, remain / 10);                  // long walks hurry up so they never take more than ~10 s
    const step = Math.min(d, speed * dt);
    if (d > 1e-4) { gp.x += (dx / d) * step; gp.z += (dz / d) * step; }
    // turn smoothly toward the way we are heading (also drives the chase camera)
    g.travelYaw += wrapAngle(Math.atan2(dx, dz) - g.travelYaw) * Math.min(1, dt * 10);
    g.setFacing(g.travelYaw);
    g.walk(speed);
  }

  updateBallVisuals(dt) {
    this.targetRing.visible = this.state === 'aim' && !!this.plan && (this.swing.phase === 'idle' || this.swing.phase === 'back' || this.swing.phase === 'down');
    const b = this.ball, T = this.terrain;
    const iso = this.camera.active.isOrthographicCamera;
    const sc = iso ? clamp(this.camera.isoSize / 9, 1.4, 5) : 1;
    if (this.state === 'holeout') {
      // sink into the cup
      this.ballMesh.position.lerp(new THREE.Vector3(this.cupV.x, this.cupV.y - 0.3, this.cupV.z), 0.2);
    } else this.ballMesh.position.copy(b.pos);
    this.ballMesh.scale.setScalar(sc);
    this.ballMesh.rotation.x += b.vel.z * dt * 1.5; this.ballMesh.rotation.z -= b.vel.x * dt * 1.5;
    const gh = T.heightAt(b.pos.x, b.pos.z);
    const alt = Math.max(0, b.pos.y - gh);
    this.ballShadow.visible = this.ballMesh.visible && b.state !== 'holed';
    this.ballShadow.position.set(b.pos.x, gh + 0.05, b.pos.z);
    this.ballShadow.scale.setScalar(Math.max(0.35, (1 / (1 + alt * 0.05)) * sc));
    this.ballShadow.material.opacity = clamp(0.6 - alt * 0.01, 0.2, 0.6);
    const ringOn = this.state === 'aim' || this.state === 'prompt';
    this.ballRing.visible = ringOn || (b.state === 'rest' && this.state === 'flight');
    this.ballRing.position.set(b.pos.x, gh + 0.08, b.pos.z);
    const pulse = 1 + Math.sin(this.time * 4) * 0.12;
    this.ballRing.scale.setScalar(pulse * (iso ? sc * 0.8 : 1));
  }

  /**
   * Wind: the hole's base wind, pushed around by two layered gust waves and a slowly drifting direction.
   * Everything wind-related reads `curWind`: ball flight (via world.wind), flag, foliage sway, embers, audio, creatures.
   */
  updateWind(dt) {
    const w = this.hole?.wind;
    if (!w) return;
    const t = this.windClock();
    const gustF = 1 + w.gust * (0.65 * Math.sin(t * 0.41 + w.ph[0]) + 0.35 * Math.sin(t * 1.13 + w.ph[1]));
    const ang = w.angle + w.swirl * Math.sin(t * 0.19 + w.ph[2]);
    const spd = Math.max(0, w.speed * gustF);
    const cw = this.curWind;
    cw.x = Math.sin(ang) * spd; cw.z = Math.cos(ang) * spd; cw.speed = spd;
    windUniforms.uWind.value.set(cw.x, cw.z);
    this.sky.setWind(cw.x, cw.z, dt);
    this.windAudioT = (this.windAudioT || 0) - dt;
    if (this.windAudioT <= 0) { this.windAudioT = 0.25; this.audio.setWind(spd); }
  }

  /** Flag hangs limp in calm air and streams downwind as the wind rises; flutter grows with speed. */
  updatePin(dt) {
    if (!this.pin || !this.flag) return;
    this.flag.updateWorldMatrix(true, false);
    this.world.pin.flag.inv.copy(this.flag.matrixWorld).invert();                // world -> flag space, for the ball's collision with the cloth
    const cw = this.curWind, spd = cw.speed;
    const k = clamp(spd / 9, 0, 1);
    const downwind = Math.atan2(-cw.z, cw.x);       // flag extends along local +x
    const t = this.time;
    this.flag.rotation.y = (spd > 0.05 ? downwind : this.flag.rotation.y) + Math.sin(t * (3 + spd * 0.5)) * (0.04 + 0.22 * k);
    this.flag.rotation.z = -(1 - k) * 1.15 + Math.sin(t * (5 + spd * 1.1)) * 0.07 * k;
    this.flag.scale.x = 0.72 + 0.28 * k + Math.sin(t * (7 + spd)) * 0.04 * k;
  }

  // ---- HUD / render ----------------------------------------------------------------------------
  renderMeta(dt) {
    if (!this.hole) return;
    const ui = this.ui, b = this.ball, cup = this.hole.cup, club = CLUBS[this.clubIdx];
    ui.set('hn', ui.el.holeNum, `Hole ${this.holeIndex + 1} / ${this.course.holes.length} · ${this.hole.layout}`);
    ui.set('hname', ui.el.holeName, this.hole.name);
    ui.set('hpar', ui.el.holePar, String(this.hole.par));
    ui.set('hs', ui.el.holeStrokes, String(this.strokes));
    const dist = Math.hypot(cup.x - b.pos.x, cup.z - b.pos.z);
    ui.set('hd', ui.el.holeDist, `${dist.toFixed(dist < 20 ? 1 : 0)} m`);
    let totDiff = 0;
    this.card.forEach((c) => { if (c) totDiff += c.strokes - c.par; });
    ui.set('ht', ui.el.holeTotal, totDiff === 0 ? 'E' : totDiff > 0 ? `+${totDiff}` : String(totDiff));
    const hpPct = clamp(this.hp / this.maxHp, 0, 1) * 100;
    if (ui.cache.hp !== Math.round(hpPct)) { ui.cache.hp = Math.round(hpPct); ui.el.hp.style.width = hpPct + '%'; }
    ui.set('k', ui.el.kills, `${this.kills} slain`);
    ui.set('sc', ui.el.score, `${this.score} pts`);
    const w = this.curWind, base = this.hole.wind;
    const modeLbl = (WIND_MODES.find((m) => m.id === base.mode) || { label: 'Custom' }).label;
    const wt = base.mode === 'off' ? 'Calm' : `${w.speed.toFixed(1)} m/s<span class="wd"> · ${modeLbl}</span>`;      // (a phone shows just the speed)
    if (ui.cache.wt !== wt) { ui.cache.wt = wt; ui.el.windTxt.innerHTML = wt; }
    const wop = base.mode === 'off' ? '0.25' : '1';
    if (ui.cache.wop !== wop) { ui.cache.wop = wop; ui.el.windArrow.style.opacity = wop; }
    const rel = Math.atan2(w.x, w.z) - this.aimYaw;
    const wa = `rotate(${(-rel).toFixed(2)}rad)`;
    if (ui.cache.wa !== wa) { ui.cache.wa = wa; ui.el.windArrow.style.transform = wa; }

    // lie / aim info
    const lie = this.lie;
    if (lie) {
      const pct = Math.round(lie.power * 100);
      ui.set('lie', ui.el.lie, club.putter ? `${lie.tag}` : `${lie.tag} · ${pct}% power`);
      ui.el.lie.classList.toggle('bad', !!lie.penalty);
    }
    let aim = this.planText || '';
    if (club.putter && this.state === 'aim') aim = (this.planText ? this.planText + ' · ' : '') + this.greenReadout();
    ui.set('aim', ui.el.aim, aim);

    // hint
    let hint = '', sticky = false;
    const sw = this.swing, T = this.touch?.on;
    if (this.state === 'aim') {
      if (sw.phase === 'idle') hint = T
        ? `Drag to aim · <b>▲▼</b> distance · tap <b>SWING</b>${this.vs ? ' · tap rival window: view' : ''}`
        : `<span class="kbd">A</span>/<span class="kbd">D</span> aim · <span class="kbd">W</span>/<span class="kbd">S</span> distance · <span class="kbd">Space</span> swing · <span class="kbd">T</span> shot shape · <span class="kbd">F</span> bash · <span class="kbd">1-7</span> powerups${this.vs ? ' · <span class="kbd">V</span> rival view' + (this.vs.remotes.size > 1 ? ' · <span class="kbd">Tab</span> next golfer' : '') : ''}`;
      else if (sw.phase === 'back') hint = T
        ? `Tap <b>POWER</b> at the <b style="color:#ffc15a">gold tick</b>`
        : `Click when the power reaches the <b style="color:#ffc15a">gold tick</b> for your target distance · <span class="kbd">Esc</span>/<span class="kbd">X</span> cancel`;
      else if (sw.phase === 'down') hint = (CLUBS[this.clubIdx].putter ? 'Putting…' : `<b style="color:#7ab8ff">early = hook</b> · <b style="color:#7dff9a">white line = straight</b> · <b style="color:#ff8a60">late = slice</b>`) + (T ? ' · tap <b>STRIKE</b>' : ` · <span class="kbd">Esc</span>/<span class="kbd">X</span> cancel · <span class="kbd">F</span> cancel &amp; bash`);
    } else if (this.state === 'intro') hint = T ? 'Tap to skip the fly-over' : '<span class="kbd">Space</span> skip fly-over';
    else if (this.state === 'walk') hint = T ? 'Something is following you · pick a club, tap <b>BASH</b>' : 'Hurry… something is following you. <span class="kbd">Q</span>/<span class="kbd">E</span> pick a club to bash with · <span class="kbd">F</span> bash';
    else if (this.state === 'holeout' && this.vs?.waitText) { hint = this.vs.waitText; sticky = true; }       // (why nothing is happening: stays until it changes)
    else if (this.state === 'flight') {
      const gp = this.golfer.root.position;
      if (this.enemies.nearest(gp.x, gp.z, 9)) hint = T ? '<b style="color:#ff6a5a">⚠ Creatures!</b> tap <b>BASH</b>' : '<b style="color:#ff6a5a">⚠ Creatures are on your golfer!</b> press <span class="kbd">F</span> to bash';
    }
    ui.hint(hint, sticky);
    ui.tickHint(this.paused ? 0 : this.frameWall ?? dt);
    this.touch?.update();

    ui.setClubHealth(this.clubIdx, this.dur.wear, this.dur.broken, !this.onGreen(), this.dur.scale);
    ui.setPowerups(this.inv, { ...this.armed, explosive: this.armed.explosive || this.ballMods.explosive }, this.storm.active);

    this.frameAcc += dt;
    this.mapT = (this.mapT || 0) + dt;
    if (this.mapT > 0.1 && ui.el.hud && !ui.el.hud.classList.contains('hidden')) { this.mapT = 0; ui.drawMinimap(this); }
    if (this.frameAcc > 0.5) {
      this.frameAcc = 0;
      const i = this.renderer.info;
      ui.el.fps.textContent = `${this.fps.toFixed(0)} fps · ×${this.pr.toFixed(1)}\n${(this.terrain.voxelColumns / 1000).toFixed(0)}k cols · ${(i.render.triangles / 1000).toFixed(0)}k tris\n${i.render.calls} calls${this.perf.level ? `\nauto: ${this.perfLevel.name}` : ''}`;
    }
  }

  greenReadout() {
    const T = this.terrain, b = this.ball.pos, cup = this.hole.cup;
    let gx = 0, gz = 0; const N = 8;
    for (let i = 0; i < N; i++) {
      const f = (i + 0.5) / N, x = b.x + (cup.x - b.x) * f, z = b.z + (cup.z - b.z) * f, e = 0.6;
      gx += (T.heightAt(x + e, z) - T.heightAt(x - e, z)) / (2 * e);
      gz += (T.heightAt(x, z + e) - T.heightAt(x, z - e)) / (2 * e);
    }
    gx /= N; gz /= N;
    const fx = Math.sin(this.aimYaw), fz = Math.cos(this.aimYaw), rx = -fz, rz = fx;
    const grade = gx * fx + gz * fz, lat = gx * rx + gz * rz;
    return `${Math.abs(grade * 100).toFixed(1)}% ${grade > 0.002 ? 'uphill' : grade < -0.002 ? 'downhill' : 'flat'} · break ${Math.abs(lat * 100).toFixed(1)}% ${lat > 0.002 ? '← left' : lat < -0.002 ? 'right →' : 'straight'}`;
  }

  render() {
    const cam = this.camera.active;
    const iso = cam.isOrthographicCamera;
    this.scene.fog.density = this.sky.fogDensity(iso);
    this.abyss.mat.uniforms.uFog.value.copy(this.scene.fog.color);        // the lava sea fades into the same haze as the sky
    this.abyss.update(this.time, this.camera.focus, this.scene.fog.density);
    // fog hides distant terrain/props anyway: skip drawing them
    this.cullT = (this.cullT || 0) - 1;
    const lv = this.perfLevel;
    if (this.cullT <= 0 && this.terrain) {
      this.cullT = 6;                        // ~10 Hz: choose terrain LOD per chunk and hide what fog already swallows
      const f = this.camera.focus, k = (iso ? 0.8 : 1) * lv.cullScale;
      // the rival window needs the terrain around the rival detailed too, when they are well away from where we are looking
      let extra = null;
      const pr = this.vs?.pipShow && this.vs.remotes.get(this.vs.pipId);
      if (pr && Math.hypot(pr.position.x - f.x, pr.position.z - f.z) > 50) extra = [pr.position];
      this.terrain.updateLOD(f.x, f.z, this.q.cull * k, lv.lodScale, extra);
      this.props.cullAround(f.x, f.z, this.q.propCull * k, this.q.lodHi * lv.lodScale, this.q.lodFar * lv.lodScale, extra);
    }
    // the sun's shadow map is the single biggest per-frame cost: refresh it every Nth frame when the governor asks
    if (lv.shadowEvery > 1) { this.renderer.shadowMap.autoUpdate = false; this.renderer.shadowMap.needsUpdate = this.frames % lv.shadowEvery === 0; }
    else this.renderer.shadowMap.autoUpdate = true;
    this.sky.follow(this.camera.focus, cam);
    if (this.q.bloom) {
      this.renderPass.camera = cam;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, cam);
    }
    this.renderPip();
  }
}

// The characters are modelled and animated in Blender (see /blender): fetch them before the game starts.
const boot = document.getElementById('boot');
try {
  const qk = defaultQuality();
  const gl = new URLSearchParams(location.search).get('glod');        // ?glod=0|1|2 forces the golfer's level of detail (testing)
  const lvq = new URLSearchParams(location.search).get('lv');         // ?lv=0,1,2 forces which creature levels load (testing)
  await preloadModels(qk, gl === null ? undefined : +gl, lvq ? lvq.split(',').map(Number) : undefined);
  boot?.remove();
  new Game();
} catch (err) {
  console.error(err);
  if (boot) boot.innerHTML = `<h1>FAIRWAY TO HELL</h1><p>Could not load the character models.</p><p class="small">${String(err.message || err)}<br/>They live in <code>public/models</code>; rebuild them with <code>npm run models</code> (needs Blender).</p>`;
}



