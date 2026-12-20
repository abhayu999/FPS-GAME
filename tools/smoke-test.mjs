/**
 * Headless smoke test: boots the real game systems with a stub DOM and a stub
 * renderer, then drives a wave, shooting, damage and death. Catches JS runtime
 * errors without needing a GPU.
 *
 *   node tools/smoke-test.mjs
 */
import * as THREE from 'three';

/* ----------------------------------------------------------------- fake DOM */
const elements = new Map();

class ClassList {
  constructor() { this.set = new Set(); }
  add(...c) { c.forEach((x) => this.set.add(x)); }
  remove(...c) { c.forEach((x) => this.set.delete(x)); }
  contains(c) { return this.set.has(c); }
  toggle(c, f) {
    const on = f === undefined ? !this.set.has(c) : f;
    if (on) this.set.add(c); else this.set.delete(c);
    return on;
  }
}

class El {
  constructor(tag, id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.classList = new ClassList();
    this.style = new Proxy({ setProperty() {} }, { get: (o, k) => (k in o ? o[k] : ''), set: (o, k, v) => { o[k] = v; return true; } });
    this.children = [];
    this.dataset = {};
    this.value = '1';
    this.textContent = '';
    this.innerHTML = '';
    this.offsetWidth = 100;
    this._handlers = {};
    if (tag === 'canvas') {
      this.width = 128;
      this.height = 128;
      this.requestPointerLock = () => {};
      this.getContext = (type) => (type === '2d' ? make2D() : null);
    }
  }
  get firstChild() { return this.children[0]; }
  addEventListener(t, fn) { (this._handlers[t] ||= []).push(fn); }
  removeEventListener() {}
  appendChild(c) { this.children.push(c); return c; }
  remove() {
    for (const el of elements.values()) {
      const i = el.children.indexOf(this);
      if (i >= 0) el.children.splice(i, 1);
    }
  }
  querySelectorAll() { return []; }
}

function make2D() {
  const grad = { addColorStop() {} };
  return {
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
    fillRect() {}, strokeRect() {}, clearRect() {},
    beginPath() {}, arc() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, closePath() {},
    translate() {}, rotate() {}, scale() {}, save() {}, restore() {}, setTransform() {}, setLineDash() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, clip() {},
    measureText: (t) => ({ width: String(t).length * 8 }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    drawImage() {}, fillText() {}, strokeText() {},
    set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {}, set globalCompositeOperation(v) {},
    set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set lineCap(v) {}, set lineJoin(v) {},
    set shadowColor(v) {}, set shadowBlur(v) {}, set globalAlpha(v) {},
  };
}

globalThis.document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, new El('div', id));
    return elements.get(id);
  },
  createElement(tag) { return new El(tag); },
  querySelectorAll(sel) {
    if (sel.includes('quality-group')) {
      return ['cinematic', 'balanced', 'performance'].map((q) => {
        const el = new El('button');
        el.dataset.quality = q;
        return el;
      });
    }
    return [];
  },
  addEventListener() {},
  body: new El('body', 'body'),
  pointerLockElement: null,
  exitPointerLock() {},
};

globalThis.window = {
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 2,
  addEventListener() {},
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
};
globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;
globalThis.localStorage = {
  store: {},
  getItem(k) { return this.store[k] ?? null; },
  setItem(k, v) { this.store[k] = v; },
};

const viewport = document.getElementById('viewport');
viewport.tagName = 'CANVAS';
viewport.getContext = (t) => (t === '2d' ? make2D() : null);
viewport.requestPointerLock = () => {};

/* ------------------------------------------------------------------ imports */
const { createMaterials, createSpriteTextures } = await import('../src/gfx/textures.js');
const { Level } = await import('../src/world/level.js');
const { Effects } = await import('../src/fx/effects.js');
const { Weapon } = await import('../src/entities/weapon.js');
const { EnemyManager } = await import('../src/entities/enemies.js');
const { AudioEngine } = await import('../src/core/audio.js');
const { HUD } = await import('../src/ui/hud.js');
const { Avatar } = await import('../src/entities/avatar.js');
const { MAPS } = await import('../src/world/maps.js');
const { Player } = await import('../src/entities/player.js');
const { NetClient } = await import('../src/net/client.js');
const { Game } = await import('../src/game.js');

const results = [];
const check = (name, fn) => {
  try {
    const value = fn();
    results.push({ name, ok: true, value });
    console.log(`  ok   ${name}${value !== undefined ? ` — ${value}` : ''}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  FAIL ${name} — ${err.stack}`);
  }
};

console.log('\nAFTERMATH headless smoke test\n');

const materials = await createMaterials(4);
check('procedural material library', () => `${Object.keys(materials).length} materials`);

const sprites = createSpriteTextures();
check('sprite atlas', () => Object.keys(sprites).join(', '));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, 16 / 9, 0.05, 900);
camera.position.set(26, 6, 6);
scene.add(camera);

const level = new Level(scene, materials, sprites);
check('arena built', () => `${level.colliders.length} colliders · ${level.shootables.length} shootable meshes · ${level.spawnPoints.length} spawns`);

const sun = new THREE.DirectionalLight();
const atmosphere = { sun, update() {} };
const audio = new AudioEngine();

const effects = new Effects(scene, camera, materials, sprites, audio);
check('effects pools', () => `${effects.sparks.capacity} sparks · ${effects.decalPool.length} decals`);

const weapon = new Weapon(null);
weapon.setAspect(16 / 9);
check('weapon model', () => `${weapon.slots.length} weapons · ${weapon.rig.children.length} rigs`);
check('weapon roster', () => weapon.slots.map((s) => s.def.name).join(' / '));

// every arena must build with walkable colliders and spawns
const arenaReport = [];
for (const mapId of ['reactor', 'dockside', 'crossing']) {
  const arena = new Level(scene, materials, sprites, mapId);
  const elevated = arena.colliders.filter((c) => c.minY > 0.6).length;
  arenaReport.push(`${mapId}:${arena.colliders.length}c/${elevated}e/${arena.spawnPoints.length}s`);
  arena.dispose();
}
check('map catalogue', () => arenaReport.join(' · '));
check('map metadata', () => Object.values(MAPS).map((m) => `${m.name} ${m.size}m`).join(' · '));

check('roof access on every map', () => {
  const runs = [
    ['reactor', 40, -8],
    ['dockside', 13, -24],
    ['crossing', 3, 28],
  ];
  const out = [];
  for (const [id, sx, sz] of runs) {
    const arena = new Level(scene, materials, sprites, id);
    const walker = new Player(camera, arena);
    walker.teleport(new THREE.Vector3(sx, 0, sz));
    walker.yaw = Math.PI / 2;
    let peak = 0;
    for (let i = 0; i < 60 * 14; i++) {
      walker.update(1 / 60, { forward: true }, true);
      peak = Math.max(peak, walker.position.y);
      if (peak > 5.5) break;
    }
    out.push(`${id}:${peak.toFixed(1)}m`);
    if (peak < 5.5) throw new Error(`${id} roof unreachable (peak ${peak.toFixed(2)})`);
    arena.dispose();
  }
  return out.join(' · ');
});

const enemies = new EnemyManager(scene, level, materials, sprites, effects, audio);
const hud = new HUD();

const renderer = {
  setPixelRatio() {}, getPixelRatio() { return 1; }, setSize() {},
  getSize(v) { v.set(1280, 720); return v; },
  getDrawingBufferSize(v) { v.set(1280, 720); return v; },
  shadowMap: {}, capabilities: { getMaxAnisotropy: () => 8 },
};
const gradeUniforms = {
  fade: { value: 0 }, grain: { value: 0 }, damage: { value: 0 }, lowHealth: { value: 0 },
  resolution: { value: new THREE.Vector2(1280, 720) },
};
const post = {
  grade: { uniforms: gradeUniforms },
  viewmodelPass: { enabled: true },
  setQuality() {}, setPixelRatio() {}, setSize() {}, render() {},
};

const game = new Game({
  canvas: viewport, renderer, scene, camera, post, audio, level, effects, weapon, enemies, hud, atmosphere,
  materials, sprites,
});
check('game constructed', () => game.state);

game.startRun();
check('run started', () => `state=${game.state} mag=${weapon.mag}/${weapon.reserve}`);

// advance past the first intermission
for (let i = 0; i < 180; i++) game.update(1 / 60);
check('wave 1 started', () => `wave=${game.wave} pending=${game.pendingSpawns} alive=${enemies.aliveCount}`);

// let drones descend
for (let i = 0; i < 180; i++) game.update(1 / 60);
check('drones spawned', () => `${enemies.aliveCount} alive, ${game.pendingSpawns} pending`);

const drone = enemies.enemies.find((e) => e.alive);
check('drone model', () => (drone ? `${drone.type} hp=${drone.hp} meshes=${countMeshes(drone.group)}` : 'none'));

function countMeshes(obj) {
  let n = 0;
  obj.traverse((o) => { if (o.isMesh) n++; });
  return n;
}

// aim at the drone and fire until it dies
if (drone) {
  game.player.position.set(drone.group.position.x, 0, drone.group.position.z + 12);
  for (let i = 0; i < 60; i++) {
    game.player.updateCamera(1 / 60);
    camera.updateMatrixWorld(true);
    game.player.yaw = Math.atan2(
      -(drone.center.x - camera.position.x),
      -(drone.center.z - camera.position.z),
    );
    game.player.pitch = Math.atan2(drone.center.y - camera.position.y, 12);
    game.player.updateCamera(1 / 60);
    camera.updateMatrixWorld(true);
    const before = drone.hp;
    game.handleShot(0.0001);
    if (drone.hp < before || !drone.alive) break;
  }
  check('hitscan damage', () => `hp=${drone.hp}/${drone.maxHp} alive=${drone.alive}`);
  check('hit counter', () => `${weapon.shotsHit}/${weapon.shotsFired} registered`);
}

// fire a burst, reload, verify ammo economy
const magBefore = weapon.mag;
for (let i = 0; i < 90; i++) {
  game.input.fire = true;
  game.update(1 / 60);
}
game.input.fire = false;
check('automatic fire', () => `mag ${magBefore} -> ${weapon.mag}`);

weapon.slot.mag = 2;
weapon.startReload();
check('reload starts', () => `${weapon.reloading}`);
for (let i = 0; i < 180; i++) game.update(1 / 60);
check('reload completes', () => `mag=${weapon.mag} reserve=${weapon.reserve} reloading=${weapon.reloading}`);

// player damage, death and gameover
game.player.takeDamage(200, new THREE.Vector3(2, 2, 2));
for (let i = 0; i < 200; i++) game.update(1 / 60);
check('death flow', () => `state=${game.state} alive=${game.player.alive}`);

// weapon switching + shotgun pellet burst
game.startRun();
weapon.setIndex(1, true);
game.input.fire = true;
for (let i = 0; i < 6; i++) game.update(1 / 60);
game.input.fire = false;
check('weapon switch + shotgun', () => `${weapon.def.name} mag=${weapon.mag} pellets=${weapon.def.pellets} shots=${weapon.shotsFired}`);
check('avatar rig', () => {
  const av = new Avatar(scene, 'TEST');
  av.setTarget({ x: 2, y: 0, z: 2, r: 1, p: 0, hp: 50, a: 1 });
  for (let i = 0; i < 30; i++) av.update(1 / 60, camera);
  const ok = av.group.position.x > 0.5;
  av.dispose();
  return `interpolated=${ok} speed=${av.speed.toFixed(2)}`;
});

// restart and return to menu
game.startRun();
check('restart', () => `state=${game.state} hp=${game.player.health} wave=${game.wave}`);
for (let i = 0; i < 120; i++) game.update(1 / 60);
game.toMenu();
check('return to menu', () => `state=${game.state}`);

// stress: 8 drones + explosions
for (let i = 0; i < 8; i++) enemies.spawn('heavy', new THREE.Vector3(i % 4 * 4 - 8, 0, -6), 1.4);
for (let i = 0; i < 240; i++) game.update(1 / 60);
check('heavy swarm stress', () => `${enemies.aliveCount} alive · ${countMeshes(scene)} meshes in scene`);

// effects stress
for (let i = 0; i < 12; i++) {
  effects.explosion(new THREE.Vector3(i - 6, 1.5, -4), 1.2, camera);
  effects.tracer(new THREE.Vector3(0, 1.5, 5), new THREE.Vector3(i, 1.5, -5), 0xffcc88);
  effects.muzzleFlash(new THREE.Vector3(0, 1.5, 4), new THREE.Vector3(0, 0, -1));
  effects.ejectShell(camera);
}
for (let i = 0; i < 120; i++) game.update(1 / 60);
check('effects stress', () => 'ok');

/* ------------------------------------------------------- gameplay mechanics */
game.startRun();
for (let i = 0; i < 120; i++) game.update(1 / 60);

// movement
const startZ = game.player.position.z;
game.input.forward = true;
for (let i = 0; i < 60; i++) game.update(1 / 60);
game.input.forward = false;
check('walking moves the player', () => `z ${startZ.toFixed(2)} -> ${game.player.position.z.toFixed(2)}`);

// jump
game.input.jump = true;
for (let i = 0; i < 5; i++) game.update(1 / 60);
game.input.jump = false;
let apex = 0;
for (let i = 0; i < 60; i++) { game.update(1 / 60); apex = Math.max(apex, game.player.position.y); }
check('jump arc', () => `apex ${apex.toFixed(2)}m`);

// wall collision
game.player.position.set(0, 0, -29);
game.player.yaw = 0;
game.input.forward = true;
for (let i = 0; i < 90; i++) game.update(1 / 60);
game.input.forward = false;
check('wall blocks player', () => `z=${game.player.position.z.toFixed(2)} (arena edge ${-game.level.half + 1.6})`);

// line of sight: the central bunker blocks the north lane
check('cover blocks line of sight', () => {
  const view = enemies.hasLineOfSight(new THREE.Vector3(-2, 2.2, 12), new THREE.Vector3(-2, 2.2, -20));
  const sky = enemies.hasLineOfSight(new THREE.Vector3(18, 16, 18), new THREE.Vector3(18, 16, 6));
  if (view || !sky) throw new Error(`hall view=${view} sky=${sky}`);
  return 'reactor hall blocks · high lane clear';
});

// rooftop access: walk the east staircase up to the reactor hall roof
game.player.teleport(new THREE.Vector3(41, 0, -8));
game.player.yaw = Math.PI / 2; // face west, into the staircase
game.input.forward = true;
let peakY = 0;
for (let i = 0; i < 60 * 12; i++) {
  game.update(1 / 60);
  peakY = Math.max(peakY, game.player.position.y);
  if (game.player.position.y > 7.6) break;
}
game.input.forward = false;
check('stairs reach the roof', () => `peak y=${peakY.toFixed(2)}m at x=${game.player.position.x.toFixed(1)}`);

// projectiles damage the player
game.player.position.set(0, 0, 4);
game.player.health = 100;
game.enemies.reset();
const shooter = enemies.spawn('scout', new THREE.Vector3(0, 0, 14), 1);
shooter.state = 'active';
for (let i = 0; i < 60; i++) game.update(1 / 60);
shooter.group.position.set(0, 2.4, 14);
shooter.updateHitSpheres();
for (let shot = 0; shot < 3; shot++) {
  enemies.fireProjectile(shooter, game.player);
  for (let i = 0; i < 30; i++) game.update(1 / 60);
}
check('enemy plasma damages player', () => `hp=${Math.round(game.player.health)}`);

/* ------------------------------------------------------------ multiplayer */
check('net client protocol', () => {
  const sent = [];
  const sockets = [];
  globalThis.WebSocket = class MockWS {
    static OPEN = 1;
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.listeners = {};
      sockets.push(this);
    }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    send(data) { sent.push(JSON.parse(data)); }
    close() {}
    emit(t, e) { for (const fn of this.listeners[t] || []) fn(e); }
  };
  globalThis.location = { protocol: 'http:', host: 'localhost:5173' };
  const net = new NetClient();
  const seen = [];
  net.onPlayers = (players) => seen.push(`players:${players.length}`);
  net.onChat = (m) => seen.push(`chat:${m.text}`);
  net.onHit = (m) => seen.push(`hit:${m.damage}`);
  net.connect('192.168.1.5:8787', 'TESTER', 'dockside');
  const ws = sockets[0];
  if (!ws.url.endsWith('192.168.1.5:8787/ws')) throw new Error(`bad url ${ws.url}`);
  ws.emit('open', {});
  if (sent[0]?.t !== 'join' || sent[0].name !== 'TESTER' || sent[0].map !== 'dockside') {
    throw new Error(`bad join ${JSON.stringify(sent[0])}`);
  }
  const players = [
    { id: 7, n: 'TESTER', x: 0, y: 0, z: 0, hp: 100, a: 1 },
    { id: 8, n: 'BRAVO', x: 4, y: 0, z: 2, hp: 80, a: 1 },
  ];
  ws.emit('message', { data: JSON.stringify({ t: 'welcome', id: 7, players }) });
  ws.emit('message', { data: JSON.stringify({ t: 'chat', name: 'BRAVO', text: 'cover me' }) });
  ws.emit('message', { data: JSON.stringify({ t: 'hit', from: 8, name: 'BRAVO', damage: 18 }) });
  if (net.id !== 7 || !net.connected) throw new Error('welcome not applied');
  net.sendState({ position: { x: 1, y: 0, z: 2 }, yaw: 0.5, pitch: 0.1, health: 90, alive: true }, 'spark');
  if (sent.at(-1)?.t !== 'state' || sent.at(-1).w !== 'spark') throw new Error('state not streamed');
  net.disconnect();
  return `${seen.join(' · ')} · state ok · ${NetClient.resolveUrl('').startsWith('ws://localhost:5173') ? 'same-origin' : 'bad-origin'}`;
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed\n`);
if (failed.length) process.exit(1);
process.exit(0);
