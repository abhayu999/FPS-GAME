import * as THREE from 'three';
import { Level } from './world/level.js';
import { Player } from './entities/player.js';
import { Avatar } from './entities/avatar.js';
import { NetClient } from './net/client.js';

const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;

const SETTINGS_KEY = 'aftermath.settings.v1';
const IMMEDIATE_WORDS = {
  vector: ['KRAK!', 'POW!', 'THOOM!', 'RAT-TAT!'],
  breaker: ['BLAM!', 'CHOOM!', 'KA-BOOM!'],
  spark: ['ZZAP!', 'BZZT!', 'FWOOM!'],
};
const DEFAULT_SETTINGS = {
  sensitivity: 1, volume: 0.7, quality: 'cinematic', fx: true,
  name: 'OPERATOR', server: '', map: 'reactor',
};

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export class Game {
  constructor(ctx) {
    this.canvas = ctx.canvas;
    this.renderer = ctx.renderer;
    this.scene = ctx.scene;
    this.camera = ctx.camera;
    this.post = ctx.post;
    this.audio = ctx.audio;
    this.level = ctx.level;
    this.effects = ctx.effects;
    this.weapon = ctx.weapon;
    this.enemies = ctx.enemies;
    this.hud = ctx.hud;
    this.atmosphere = ctx.atmosphere;
    this.materials = ctx.materials;
    this.sprites = ctx.sprites;

    this.settings = loadSettings();
    this.state = 'menu';
    this.input = {
      forward: false, back: false, left: false, right: false,
      sprint: false, crouch: false, jump: false,
      fire: false, ads: false, reload: false,
      nextWeapon: false, prevWeapon: false, switchTo: null,
    };

    this.player = new Player(this.camera, this.level);
    this.player.onFootstep = (sprint, crouch) => {
      this.audio.footstep(sprint, crouch);
      if (sprint) {
        this.effects.smoke(
          this._point.set(this.player.position.x, 0.08, this.player.position.z),
          { scale: 0.22, endScale: 1.1, life: 0.7, opacity: 0.14, color: 0xa89e8e, rise: 0.12 },
        );
      }
    };
    this.player.onDamage = (amount, pos) => this.onPlayerDamaged(amount, pos);

    this.weapon.onSound = (kind) => {
      if (kind === 'shot' || kind === 'rifle') this.audio.gunshot();
      else if (kind === 'shotgun') this.audio.shotgun();
      else if (kind === 'plasma') this.audio.plasma();
      else if (kind === 'dry') this.audio.dryFire();
      else if (kind === 'reload-out') this.audio.reload('out');
      else if (kind === 'reload-in') this.audio.reload('in');
      else this.audio.reload('end');
    };
    this.weapon.onRecoil = (pitch, yaw) => this.player.addRecoil(pitch, yaw);
    this.weapon.onFire = (spread, shot) => this.handleShot(spread, shot);
    this.weapon.onSwitch = (def) => {
      this.hud.setWeapon(def);
    };

    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = 160;
    this._dir = new THREE.Vector3();
    this._origin = new THREE.Vector3();
    this._muzzle = new THREE.Vector3();
    this._point = new THREE.Vector3();
    this._toSource = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();

    this.score = 0;
    this.kills = 0;
    this.wave = 0;
    this.pendingSpawns = 0;
    this.aliveCap = 3;
    this.hpScale = 1;
    this.waveState = 'intermission';
    this.waveTimer = 2;
    this.spawnTimer = 0;
    this.spawnIndex = 0;
    this.time = 0;
    this.smokeTimer = 0;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.currentFps = 60;
    this.lastDamageTime = -10;
    this.deathTimer = 0;
    this.gameOverShown = false;
    this.fade = 1;
    this.fadeTarget = 0;
    this.menuAngle = 0.6;
    this.lowAmmoWarned = false;
    this.dprTarget = 1;
    this.currentDpr = 1;
    this.perfTimer = 0;
    this.perfSamples = [];
    this.adaptCooldown = 0;
    this.pointerLocked = false;
    this.fallbackMode = false;
    this.aimX = 0;
    this.aimY = 0;

    this.net = new NetClient();
    this.avatars = new Map();
    this.multiplayer = false;
    this.netTimer = 0;
    this.chatOpen = false;

    this.bindNet();
    this.bindUI();
    this.bindInput();
    this.applySettingsToUI();
    this.audio.setVolume(this.settings.volume);
    this.applyQuality();

    // initial state only; the boot sequence owns the loading screen
    this.state = 'menu';
    this.hud.hide();
    $('menu').classList.add('hidden');
    $('pause').classList.add('hidden');
    $('gameover').classList.add('hidden');
    this.post.viewmodelPass.enabled = false;
  }

  /** Swap the live arena without reloading the page. */
  setMap(id) {
    if (!id || id === this.level.mapId) return;
    const old = this.level;
    this.level = new Level(this.scene, this.materials, this.sprites, id);
    old.dispose();
    this.player.setLevel(this.level);
    this.player.teleport();
    this.enemies.level = this.level;
    this.enemies.reset();
    this.effects.clear();
    this.atmosphere.applyPalette(this.level.map.palette);
    try { localStorage.setItem('aftermath.map', id); } catch { /* ignore */ }
    document.querySelectorAll('#map-group button').forEach((b) => {
      b.classList.toggle('active', b.dataset.map === id);
    });
    $('menu-map-name').textContent = this.level.map.name;
    $('menu-map-blurb').textContent = this.level.map.blurb;
    if (this.multiplayer) {
      this.disconnectMultiplayer();
      this.connectMultiplayer(this.settings.server);
    }
    this.hud.toast(`${this.level.map.name} — ${this.level.map.issue}`, 3);
  }

  /* -------------------------------------------------------------- network */

  bindNet() {
    this.net.onPlayers = (players) => this.syncAvatars(players);
    this.net.onStatus = (text, kind) => {
      this.hud.setNetStatus(text, kind);
      $('net-status').textContent = text;
      $('net-status').className = `net-status ${kind || ''}`;
    };
    this.net.onHit = (msg) => {
      if (this.state === 'playing') {
        this.player.takeDamage(msg.damage, null);
        this.hud.toast(`${msg.name || 'OPERATOR'} HIT YOU · -${Math.round(msg.damage)}`, 1.6);
      }
    };
    this.net.onChat = (msg) => this.hud.chat(msg.name, msg.text);
    this.net.onShot = (msg) => {
      const avatar = this.avatars.get(msg.id);
      if (!avatar) return;
      avatar.flashMuzzle(msg.c);
      const from = avatar.headPosition(this._muzzle);
      this.audio.whizz(from, this.camera);
      // draw the incoming tracer so teammates' fire reads on screen
      const dir = this._dir.set(msg.d?.[0] ?? 0, msg.d?.[1] ?? 0, msg.d?.[2] ?? -1);
      if (dir.lengthSq() < 0.01) dir.set(0, 0, -1);
      const to = this._point.copy(from).addScaledVector(dir.normalize(), 70);
      this.effects.tracer(from, to, msg.c ?? 0xffd27a, 0.02);
    };
    this.net.onWave = () => {};
    this.net.onWelcome = () => this.hud.resetChat();
  }

  connectMultiplayer(input) {
    this.multiplayer = true;
    this.net.map = this.level.mapId;
    this.net.connect(input, this.settings.name, this.level.mapId);
  }

  disconnectMultiplayer() {
    this.multiplayer = false;
    this.net.disconnect();
    for (const avatar of this.avatars.values()) avatar.dispose();
    this.avatars.clear();
    this.hud.setNetStatus('OFFLINE', 'idle');
  }

  syncAvatars(players) {
    const seen = new Set();
    for (const p of players) {
      if (p.id === this.net.id) continue;
      seen.add(p.id);
      let avatar = this.avatars.get(p.id);
      if (!avatar) {
        avatar = new Avatar(this.scene, p.n);
        this.avatars.set(p.id, avatar);
        this.hud.feed(`<b>${p.n}</b> · <em>LINKED IN</em>`);
      }
      avatar.setTarget(p);
    }
    for (const [id, avatar] of this.avatars) {
      if (seen.has(id)) continue;
      avatar.dispose();
      this.avatars.delete(id);
    }
    this.hud.setPlayers(players, this.net.id, this.net.latency);
  }

  updateAvatars(dt) {
    for (const avatar of this.avatars.values()) avatar.update(dt, this.camera);
  }

  toggleChat(open) {
    const input = $('chat-input');
    this.chatOpen = open ?? !this.chatOpen;
    if (this.chatOpen) {
      input.classList.add('show');
      input.focus();
      this.input.fire = false;
      this.input.ads = false;
    } else {
      input.classList.remove('show');
      input.blur();
      if (document.activeElement === input) this.canvas.focus?.();
    }
  }

  /* -------------------------------------------------------------------- UI */

  bindUI() {
    $('deploy-btn').addEventListener('click', () => this.startRun());
    $('resume-btn').addEventListener('click', () => {
      // in embedded frames where pointer lock is denied we can still resume
      if (this.fallbackMode) this.resume();
      else this.requestLock();
    });
    $('restart-btn').addEventListener('click', () => this.startRun());
    $('menu-btn').addEventListener('click', () => this.toMenu());
    $('abort-btn').addEventListener('click', () => this.toMenu());

    for (const id of ['sens', 'sens-pause']) {
      const el = $(id);
      el.addEventListener('input', () => {
        this.settings.sensitivity = parseFloat(el.value);
        this.applySettingsToUI();
        this.saveSettings();
      });
    }
    for (const id of ['volume', 'volume-pause']) {
      const el = $(id);
      el.addEventListener('input', () => {
        this.settings.volume = parseFloat(el.value);
        this.audio.setVolume(this.settings.volume);
        this.applySettingsToUI();
        this.saveSettings();
      });
    }

    document.querySelectorAll('#quality-group button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.quality = btn.dataset.quality;
        this.audio.uiClick();
        this.applyQuality();
        this.applySettingsToUI();
        this.saveSettings();
      });
    });

    $('net-connect').addEventListener('click', () => {
      const server = $('net-server').value.trim();
      const name = ($('net-name').value.trim() || 'OPERATOR').slice(0, 16);
      this.settings.server = server;
      this.settings.name = name;
      this.saveSettings();
      this.multiplayer = true;
      $('net-status').textContent = 'LINKING…';
      $('net-status').className = 'net-status pending';
      this.net.map = this.level.mapId;
      this.net.connect(server, name, this.level.mapId);
    });
    $('net-disconnect').addEventListener('click', () => {
      this.disconnectMultiplayer();
      $('net-status').textContent = 'OFFLINE';
      $('net-status').className = 'net-status idle';
    });
    $('chat-input').addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Enter') {
        const text = e.target.value.trim();
        if (text) this.net.sendChat(text);
        e.target.value = '';
        this.toggleChat(false);
      } else if (e.code === 'Escape') {
        e.target.value = '';
        this.toggleChat(false);
      }
    });
    document.querySelectorAll('#map-group button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.uiClick();
        this.setMap(btn.dataset.map);
      });
    });
    $('net-server').value = this.settings.server || '';
    $('net-name').value = this.settings.name || 'OPERATOR';

    $('fx-toggle').addEventListener('click', () => {
      this.settings.fx = !this.settings.fx;
      $('fx-toggle').classList.toggle('active', this.settings.fx);
      $('fx-toggle').textContent = this.settings.fx ? 'ON' : 'OFF';
      $('lens-overlay').classList.toggle('off', !this.settings.fx);
      this.post.grade.uniforms.grain.value = this.settings.fx ? 0.035 : 0;
      this.saveSettings();
    });
  }

  applySettingsToUI() {
    $('sens').value = this.settings.sensitivity;
    $('sens-pause').value = this.settings.sensitivity;
    $('sens-val').textContent = this.settings.sensitivity.toFixed(2);
    $('volume').value = this.settings.volume;
    $('volume-pause').value = this.settings.volume;
    document.querySelectorAll('#quality-group button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.quality === this.settings.quality);
    });
    const notes = {
      cinematic: 'Soft 3K shadows · HDR bloom · SMAA · full atmospheric scattering. Best on a dedicated GPU.',
      balanced: '2K shadows · bloom · SMAA · reduced resolution scale. Great on laptops.',
      performance: '1K shadows · lightweight bloom · no SMAA · 1× resolution. Best for integrated graphics.',
    };
    $('quality-note').textContent = notes[this.settings.quality];
    $('fx-toggle').classList.toggle('active', this.settings.fx);
    $('fx-toggle').textContent = this.settings.fx ? 'ON' : 'OFF';
    $('lens-overlay').classList.toggle('off', !this.settings.fx);
  }

  saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch { /* storage disabled */ }
  }

  applyQuality() {
    const q = this.settings.quality;
    const cap = q === 'cinematic' ? 2 : q === 'balanced' ? 1.5 : 1;
    this.dprTarget = Math.min(window.devicePixelRatio || 1, cap);
    this.currentDpr = this.dprTarget;
    this.renderer.setPixelRatio(this.currentDpr);
    this.post.setPixelRatio(this.currentDpr);
    this.post.setQuality(q);
    this.resize();

    const shadowSize = q === 'cinematic' ? 3072 : q === 'balanced' ? 2048 : 1024;
    const shadow = this.atmosphere.sun.shadow;
    if (shadow.mapSize.x !== shadowSize) {
      shadow.mapSize.set(shadowSize, shadowSize);
      if (shadow.map) {
        shadow.map.dispose();
        shadow.map = null;
      }
    }
    this.post.grade.uniforms.grain.value = this.settings.fx ? (q === 'performance' ? 0.02 : 0.035) : 0;
  }

  showScreen(name) {
    for (const id of ['menu', 'pause', 'gameover', 'loading']) {
      $(id).classList.toggle('hidden', id !== name);
    }
  }

  hideScreens() {
    for (const id of ['menu', 'pause', 'gameover', 'loading']) $(id).classList.add('hidden');
  }

  /* ------------------------------------------------------------------ input */

  bindInput() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F5' || e.code === 'F12') return;
      if (this.chatOpen && document.activeElement === $('chat-input')) return;
      if (['Space', 'Tab', 'KeyR', 'KeyC', 'Digit1', 'Digit2', 'Digit3'].includes(e.code)) e.preventDefault();
      const i = this.input;
      if (e.repeat) return;
      switch (e.code) {
        case 'KeyW': case 'ArrowUp': i.forward = true; break;
        case 'KeyS': case 'ArrowDown': i.back = true; break;
        case 'KeyA': case 'ArrowLeft': i.left = true; break;
        case 'KeyD': case 'ArrowRight': i.right = true; break;
        case 'ShiftLeft': case 'ShiftRight': i.sprint = true; break;
        case 'ControlLeft': case 'KeyC': i.crouch = true; break;
        case 'Space': i.jump = true; break;
        case 'KeyR': i.reload = true; break;
        case 'Digit1': i.switchTo = 0; break;
        case 'Digit2': i.switchTo = 1; break;
        case 'Digit3': i.switchTo = 2; break;
        case 'KeyQ': i.switchTo = null; i.nextWeapon = true; break;
        case 'KeyT': if (this.state === 'playing' && this.multiplayer) this.toggleChat(true); break;
        case 'Enter': if (this.state === 'playing' && this.multiplayer && !this.chatOpen) this.toggleChat(true); break;
        default: break;
      }
    });

    window.addEventListener('wheel', (e) => {
      if (this.state !== 'playing') return;
      if (e.deltaY > 0) this.input.nextWeapon = true;
      else if (e.deltaY < 0) this.input.prevWeapon = true;
    }, { passive: true });

    window.addEventListener('keyup', (e) => {
      const i = this.input;
      switch (e.code) {
        case 'KeyW': case 'ArrowUp': i.forward = false; break;
        case 'KeyS': case 'ArrowDown': i.back = false; break;
        case 'KeyA': case 'ArrowLeft': i.left = false; break;
        case 'KeyD': case 'ArrowRight': i.right = false; break;
        case 'ShiftLeft': case 'ShiftRight': i.sprint = false; break;
        case 'ControlLeft': case 'KeyC': i.crouch = false; break;
        case 'Space': i.jump = false; break;
        case 'KeyR': i.reload = false; break;
        case 'KeyQ': i.nextWeapon = false; break;
        default: break;
      }
    });

    document.addEventListener('mousemove', (e) => {
      if (this.state !== 'playing') return;
      if (this.pointerLocked) {
        this.player.look(e.movementX || 0, e.movementY || 0, this.settings.sensitivity);
      } else if (this.fallbackMode) {
        this.aimX = (e.clientX / window.innerWidth - 0.5) * 2;
        this.aimY = (e.clientY / window.innerHeight - 0.5) * 2;
      }
    });

    window.addEventListener('mousedown', (e) => {
      if (this.state !== 'playing') return;
      if (!this.pointerLocked && !this.fallbackMode) {
        this.requestLock();
        return;
      }
      if (e.button === 0) this.input.fire = true;
      if (e.button === 2) this.input.ads = true;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.input.fire = false;
      if (e.button === 2) this.input.ads = false;
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !this.pointerLocked && !this.fallbackMode) this.requestLock();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (this.pointerLocked) {
        this.disableFallback();
        if (this.state === 'paused') this.resume();
      } else if (this.state === 'playing' && !this.fallbackMode) {
        this.pause();
      }
    });

    document.addEventListener('pointerlockerror', () => {
      this.enableFallback();
    });

    window.addEventListener('blur', () => {
      if (this.state === 'playing') this.pause();
      this.input.fire = false;
      this.input.ads = false;
    });

    window.addEventListener('resize', () => this.resize());
  }

  requestLock() {
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && p.catch) p.catch(() => this.enableFallback());
    } catch {
      this.enableFallback();
    }
    // if the browser never grants the lock (embedded frames often do not),
    // fall back to cursor steering so the game is still playable
    clearTimeout(this.lockProbe);
    this.lockProbe = setTimeout(() => {
      if (!this.pointerLocked && this.state === 'playing' && document.pointerLockElement !== this.canvas) {
        this.enableFallback();
      }
    }, 700);
  }

  enableFallback() {
    if (this.fallbackMode || this.pointerLocked) return;
    this.fallbackMode = true;
    document.body?.classList.add('fallback-aim');
    this.hud.toast('MOUSE CAPTURE UNAVAILABLE — CURSOR STEERING ACTIVE', 4);
  }

  disableFallback() {
    if (!this.fallbackMode) return;
    this.fallbackMode = false;
    document.body?.classList.remove('fallback-aim');
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.weapon.setAspect(w / h);
    this.post.setSize(w, h);
  }

  /* ------------------------------------------------------------- lifecycle */

  showMenu() {
    this.state = 'menu';
    $('pause').classList.add('hidden');
    $('gameover').classList.add('hidden');
    $('menu').classList.remove('hidden');
    this.hud.hide();
    this.post.viewmodelPass.enabled = false;
    this.post.grade.uniforms.fade.value = 0;
    this.enemies.reset();
    this.effects.clear();
    this.fade = 0;
    this.fadeTarget = 0;
  }

  toMenu() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.input.fire = false;
    this.input.ads = false;
    this.showMenu();
    this.audio.uiClick();
  }

  startRun() {
    this.audio.ensure();
    this.audio.setVolume(this.settings.volume);
    this.audio.uiClick();

    this.state = 'playing';
    this.hideScreens();
    this.hud.show();
    this.post.viewmodelPass.enabled = true;

    this.player.reset();
    this.weapon.reset();
    this.enemies.reset();
    this.effects.clear();
    this.player.lastDamage = -99;
    this.player.time = 0;
    this.player.updateCamera(0.016);

    this.score = 0;
    this.kills = 0;
    this.wave = 1;
    this.pendingSpawns = 0;
    this.waveState = 'active';
    this.waveTimer = 0;
    this.spawnTimer = 2;
    this.spawnIndex = 0;
    this.hpScale = 1;
    this.time = 0;
    this.lastDamageTime = -10;
    this.deathTimer = 0;
    this.gameOverShown = false;
    this.lowAmmoWarned = false;
    this.input.fire = false;
    this.input.ads = false;
    this.input.reload = false;
    this.fade = 1;
    this.fadeTarget = 0;
    this.camera.fov = 78;
    this.camera.updateProjectionMatrix();
    this.currentDpr = this.dprTarget;
    this.renderer.setPixelRatio(this.currentDpr);
    this.post.setPixelRatio(this.currentDpr);
    this.resize();

    this.hud.killfeed.innerHTML = '';
    this.hud.setVitals(100, 100);
    this.hud.setAmmo(this.weapon.mag, this.weapon.reserve, false, 0);
    this.hud.setWeapon(this.weapon.def);
    this.weapon.setIndex(0, true);
    this.hud.setScore(0, 0);
    this.hud.setPlayers(this.net.players, this.net.id, this.net.latency);
    this.hud.feed(`<b>${this.weapon.def.name}</b> · <em>WEAPONS FREE</em>`);
    if (this.multiplayer) this.hud.toast('MULTIPLAYER · THE ARENA IS SHARED', 3);
    this.hud.toast(`${this.level.map.name} — ${this.level.map.blurb}`, 5);
    this.startWave(1);
    this.spawnTimer = 2.2;

    this.requestLock();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.fire = false;
    this.input.ads = false;
    $('pause-wave').textContent = String(this.wave).padStart(2, '0');
    $('pause-kills').textContent = this.kills;
    $('pause-score').textContent = this.score.toLocaleString('en-US');
    this.showScreen('pause');
    if (document.pointerLockElement) document.exitPointerLock();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.hideScreens();
  }

  endRun() {
    if (this.gameOverShown) return;
    this.gameOverShown = true;
    this.state = 'dead';
    this.hud.banner('OPERATOR DOWN', '', 2);
    this.audio.death();
    const accuracy = this.weapon.shotsFired > 0
      ? Math.round((this.weapon.shotsHit / this.weapon.shotsFired) * 100)
      : 0;
    $('over-wave').textContent = this.wave;
    $('over-kills').textContent = this.kills;
    $('over-score').textContent = this.score.toLocaleString('en-US');
    $('over-accuracy').textContent = `ACCURACY ${accuracy}% · FIRE CONTROL ${this.weapon.shotsFired}`;
    this.deathTimer = 1.4;
  }

  /* ------------------------------------------------------------------ waves */

  startWave(n) {
    this.wave = n;
    this.pendingSpawns = 3 + Math.round(n * 1.8);
    this.aliveCap = Math.min(8, 2 + Math.ceil(n * 0.8));
    this.hpScale = 1 + (n - 1) * 0.15;
    this.waveState = 'active';
    this.spawnTimer = 0.9;
    this.hud.banner(
      `WAVE ${String(n).padStart(2, '0')}`,
      n === 1 ? 'HOSTILES INBOUND' : n % 3 === 0 ? 'SIEGE UNITS DETECTED' : 'KEEP THE COMPOUND',
      2.6,
    );
    this.audio.waveStart(Math.min(12, n));
    this.hud.setObjective(n, this.pendingSpawns);
  }

  updateWaves(dt) {
    if (this.waveState === 'intermission') {
      this.waveTimer -= dt;
      if (this.waveTimer <= 0) this.startWave(this.wave + 1);
      return;
    }

    if (this.pendingSpawns > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.enemies.aliveCount < this.aliveCap) {
        this.spawnEnemy();
      }
    } else if (this.enemies.aliveCount === 0) {
      this.waveState = 'intermission';
      this.waveTimer = 4.5;
      const bonus = 250 * this.wave;
      this.score += bonus;
      this.hud.setScore(this.score, this.kills);
      this.hud.banner('WAVE CLEARED', `+${bonus} · RESUPPLY INBOUND`, 2.8);
      this.audio.pickup();
      this.weapon.slots.forEach((slot) => {
        slot.reserve = Math.min(slot.def.maxReserve, slot.reserve + Math.round(slot.def.mag * 2));
      });
      this.player.health = Math.min(this.player.maxHealth, this.player.health + 25);
      this.hud.toast('AMMO +60 · HEALTH +25', 2.4);
    }
  }

  spawnEnemy() {
    this.pendingSpawns--;
    this.spawnTimer = Math.max(0.5, 1.45 - this.wave * 0.045);

    const points = this.level.spawnPoints;
    let best = null;
    for (let i = 0; i < 8; i++) {
      const p = points[(this.spawnIndex + i * 3 + Math.floor(Math.random() * 3)) % points.length];
      const d = Math.hypot(p.x - this.player.position.x, p.z - this.player.position.z);
      if (d > 14 && (!best || Math.random() < 0.5)) best = p;
    }
    const point = best || points[Math.floor(Math.random() * points.length)];
    this.spawnIndex++;

    const isHeavy = this.wave >= 3 && (this.spawnIndex % 4 === 0 || Math.random() < 0.16);
    const spawn = point.clone();
    spawn.x += (Math.random() - 0.5) * 2.5;
    spawn.z += (Math.random() - 0.5) * 2.5;
    this.enemies.spawn(isHeavy ? 'heavy' : 'scout', spawn, this.hpScale);
    this.hud.setObjective(this.wave, this.pendingSpawns + this.enemies.aliveCount);
  }

  /* -------------------------------------------------------------- shooting */

  handleShot(spread, shot = {}) {
    // camera matrices must be current for the muzzle transform
    this.camera.updateMatrixWorld(true);
    this.weapon.camera.updateMatrixWorld(true);
    this.weapon.group.updateMatrixWorld(true);

    const pellets = shot.pellets ?? 1;
    const coreDamage = shot.damage ?? 74;
    const bodyDamage = shot.bodyDamage ?? 30;
    const tracerColor = shot.tracer ?? 0xffe6b8;
    const weaponName = shot.name ?? this.weapon.def.name;

    this._origin.copy(this.camera.position);
    this.player.getViewDirection(this._dir);
    const muzzle = this.weapon.getMuzzleWorld(this.camera, this._muzzle);

    this.effects.muzzleFlash(muzzle, this._dir);
    this.effects.ejectShell(this.camera);
    if (this.multiplayer) this.net.sendShot(this._dir, tracerColor, this.weapon.def.id);
    this.player.addShake(0.06 + (pellets > 1 ? 0.16 : 0));

    let anyHit = false;
    for (let p = 0; p < pellets; p++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.sqrt(Math.random()) * spread * (pellets > 1 ? 1 + Math.random() * 0.5 : 1);
      const right = this._right.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const up = this._toSource.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
      this._dir
        .addScaledVector(right, Math.cos(angle) * radius)
        .addScaledVector(up, Math.sin(angle) * radius)
        .normalize();

      this.raycaster.set(this._origin, this._dir);
      this.raycaster.far = 190;
      const worldHits = this.raycaster.intersectObjects(this.level.shootables, false);
      const worldDist = worldHits.length ? worldHits[0].distance : 190;
      const enemyHit = this.enemies.raycast(this._origin, this._dir, worldDist);

      if (enemyHit) {
        anyHit = true;
        const point = this._point.copy(this._origin).addScaledVector(this._dir, enemyHit.distance);
        this.weapon.shotsHit++;
        const damage = enemyHit.core ? coreDamage : bodyDamage;
        const result = enemyHit.enemy.takeDamage(damage, point, enemyHit.core);
        this.effects.impact(point, this._toSource.copy(this._dir).negate(), 'metal', this.camera, false);
        this.effects.tracer(muzzle, point, tracerColor, 0.013);
        if (result.killed) this.onEnemyKilled(enemyHit.enemy, enemyHit.core, weaponName);
        continue;
      }

      // opposing operators
      if (this.multiplayer && this.avatars.size) {
        const groups = [...this.avatars.values()].map((a) => a.group);
        const avatarHits = this.raycaster.intersectObjects(groups, true);
        if (avatarHits.length && avatarHits[0].distance < worldDist) {
          const hit = avatarHits[0];
          let node = hit.object;
          let owner = null;
          while (node && !owner) {
            for (const [id, av] of this.avatars) if (av.group === node) owner = { id, av };
            node = node.parent;
          }
          if (owner && !owner.av.dead) {
            anyHit = true;
            this.net.sendHit(owner.id, Math.round(coreDamage * 0.5));
            this.effects.tracer(muzzle, hit.point, tracerColor, 0.013);
            this.effects.impact(hit.point, this._toSource.copy(this._dir).negate(), 'metal', this.camera, false);
            continue;
          }
        }
      }

      if (worldHits.length) {
        const hit = worldHits[0];
        const mat = Array.isArray(hit.object.material) ? hit.object.material[0] : hit.object.material;
        const metalness = mat?.metalness ?? 0;
        const kind = metalness > 0.55 ? 'metal' : 'concrete';
        this.effects.tracer(muzzle, hit.point, tracerColor, 0.012);
        this.effects.impact(
          hit.point,
          hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : this._toSource.copy(this._dir).negate(),
          kind,
          this.camera,
        );
      } else {
        this.effects.tracer(muzzle, this._point.copy(this._origin).addScaledVector(this._dir, 120), tracerColor, 0.01);
      }
    }

    if (anyHit) {
      this.hud.hitmarker(false);
      this.audio.hitmarker();
    }
  }

  onEnemyKilled(enemy, core, weaponName = this.weapon.def.name) {
    const extra = core ? 60 : 0;
    this.score += enemy.def.score + extra;
    this.kills++;
    this.hud.setScore(this.score, this.kills);
    this.hud.hitmarker(true);
    this.hud.feed(`<b>${weaponName}</b> · <em>${enemy.def.name}</em> +${enemy.def.score + extra}`);
    this.audio.killConfirm();
    const words = IMMEDIATE_WORDS[this.weapon.def.id] || IMMEDIATE_WORDS.vector;
    this.hud.pow(words[Math.floor(Math.random() * words.length)]);
    this.effects.explosion(enemy.center, enemy.type === 'heavy' ? 1.5 : 0.95, this.camera);

    const dist = this.player.position.distanceTo(enemy.center);
    if (dist < 14) this.player.addShake(clamp((14 - dist) / 14, 0, 1) * 0.9);

    enemy.startDeath();
    this.hud.setObjective(this.wave, this.pendingSpawns + this.enemies.aliveCount);
  }

  onPlayerDamaged(amount, sourcePosition) {
    this.lastDamageTime = this.time;
    this.hud.setVitals(this.player.health, this.player.maxHealth);
    this.audio.damage();

    if (sourcePosition) {
      this._toSource.copy(sourcePosition).sub(this.player.position);
      this._toSource.y = 0;
      this._toSource.normalize();
      this._fwd.set(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
      this._right.set(Math.cos(this.player.yaw), 0, -Math.sin(this.player.yaw));
      const angle = Math.atan2(this._toSource.dot(this._right), this._toSource.dot(this._fwd));
      this.hud.damage(angle, clamp(amount / 22, 0, 1));
    }
    this.player.addShake(clamp(amount / 40, 0.1, 0.8));

    if (this.player.health <= 0 && this.state === 'playing') {
      this.endRun();
    }
  }

  /* ----------------------------------------------------------------- update */

  update(dt) {
    this.time += dt;
    this.audio.update(dt);
    this.hud.update(dt);
    this.level.update(dt, this.time);
    this.atmosphere.update(dt);
    this.effects.update(dt, this.camera);

    // fade transitions
    if (this.fade !== this.fadeTarget) {
      this.fade = THREE.MathUtils.damp(this.fade, this.fadeTarget, 3.2, dt);
      if (Math.abs(this.fade - this.fadeTarget) < 0.002) this.fade = this.fadeTarget;
      this.post.grade.uniforms.fade.value = this.fade;
    }

    if (this.state === 'menu') {
      this.audio.setDroneProximity(0);
      this.updateMenuCamera(dt);
      return;
    }

    if (this.state === 'paused') {
      this.audio.setDroneProximity(0);
      return;
    }

    const active = this.state === 'playing';
    this.player.update(dt, this.input, active);

    if (active && this.fallbackMode && !this.pointerLocked) {
      const dz = (v) => (Math.abs(v) < 0.05 ? 0 : (v - Math.sign(v) * 0.05) / 0.95);
      const sens = this.settings.sensitivity;
      this.player.yaw -= dz(this.aimX) * 1.7 * sens * dt;
      this.player.pitch = clamp(this.player.pitch - dz(this.aimY) * 1.25 * sens * dt, -1.45, 1.45);
      this.player.swayX = clamp(this.player.swayX - dz(this.aimX) * 0.0006, -0.03, 0.03);
      this.player.updateCamera(dt);
    }

    this.camera.updateMatrixWorld(true);
    this.weapon.update(dt, this.player, this.input, active);
    this.updateAvatars(dt);
    if (this.multiplayer && this.net.connected && active) {
      this.netTimer += dt;
      if (this.netTimer > 1 / 15) {
        this.netTimer = 0;
        this.net.sendState(this.player, this.weapon.def.id, this.player.health);
        this.net.sendScore(this.score, this.kills);
      }
    }
    if (this.input.reload) this.input.reload = false;
    if (this.input.nextWeapon) this.input.nextWeapon = false;
    if (this.input.prevWeapon) this.input.prevWeapon = false;
    this.enemies.update(dt, this.player, active);

    if (active) {
      this.updateWaves(dt);
      this.updateAim(dt);
      this.updateHud(dt);
      this.updateAtmosphereAudio(dt);

      // burning wreck ambience
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.7 + Math.random() * 0.7;
        this.effects.smoke(
          this._point.set(-3.5 + (Math.random() - 0.5) * 1.4, 1.7, 10.5 + (Math.random() - 0.5) * 1.6),
          { scale: 0.5, endScale: 3.4, life: 3.2, opacity: 0.2, color: 0x6b655c, rise: 1.5 },
        );
      }

      // performance telemetry
      this.fpsAccum += dt;
      this.fpsFrames++;
      if (this.fpsAccum > 0.4) {
        this.currentFps = this.fpsFrames / this.fpsAccum;
        this.hud.setFps(this.currentFps);
        this.fpsAccum = 0;
        this.fpsFrames = 0;
        this.adaptResolution();
      }
    } else if (this.state === 'dead') {
      this.deathTimer -= dt;
      this.post.grade.uniforms.lowHealth.value = 0.6;
      if (this.deathTimer <= 0) {
        this.showScreen('gameover');
        this.state = 'gameover';
        this.hud.hide();
      }
      this.player.updateCamera(dt);
    }
  }

  updateAim(dt) {
    const targetFov = 78 - this.weapon.adsBlend * 26 + (this.player.sprinting ? 4 : 0);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 12, dt);
    this.camera.updateProjectionMatrix();
    this.weapon.setAspect(this.camera.aspect);

    if (this.weapon.mag <= 6 && !this.lowAmmoWarned && !this.weapon.reloading) {
      this.lowAmmoWarned = true;
      this.hud.toast('LOW AMMO — PRESS R', 1.8);
    }
    if (this.weapon.mag > 12) this.lowAmmoWarned = false;
  }

  updateHud(dt) {
    this.hud.setVitals(this.player.health, this.player.maxHealth);
    this.hud.setAmmo(this.weapon.mag, this.weapon.reserve, this.weapon.reloading, this.weapon.reloadT / this.weapon.reloadDuration);
    this.hud.setCrosshair(this.weapon.spread + this.player.moveSpeedNorm * 0.004, this.camera.fov, this.weapon.adsBlend);
    this.hud.setObjective(this.wave, this.pendingSpawns + this.enemies.aliveCount);

    const sinceDamage = this.time - this.lastDamageTime;
    const damagePulse = clamp(1 - sinceDamage / 0.5, 0, 1);
    this.post.grade.uniforms.damage.value = damagePulse * 0.85;
    this.post.grade.uniforms.lowHealth.value = clamp(1 - this.player.health / 35, 0, 1) * 0.9;
  }

  updateAtmosphereAudio(dt) {
    let nearest = Infinity;
    for (const e of this.enemies.enemies) {
      if (!e.alive) continue;
      const d = e.group.position.distanceTo(this.camera.position);
      if (d < nearest) nearest = d;
    }
    const prox = clamp(1 - (nearest - 3) / 26, 0, 1);
    this.audio.setDroneProximity(prox);

    this.heartbeatTimer = (this.heartbeatTimer ?? 0) - dt;
    if (this.heartbeatTimer <= 0) {
      this.heartbeatTimer = this.player.health < 35 ? 1.05 : 1.6;
      if (this.player.health < 35 && this.player.alive) this.audio.heartbeat();
    }
  }

  updateMenuCamera(dt) {
    // high establishing orbit: a splash-page view of the whole arena
    this.menuAngle += dt * 0.035;
    const r = 62;
    const x = Math.cos(this.menuAngle) * r;
    const z = Math.sin(this.menuAngle) * r;
    this.camera.position.set(x, 27 + Math.sin(this.menuAngle * 1.7) * 2.5, z);
    this.camera.lookAt(0, 2.5, 0);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 58, 4, dt);
    this.camera.updateProjectionMatrix();
  }

  adaptResolution() {
    if (this.settings.quality === 'performance' || this.time < this.adaptCooldown) return;
    if (this.currentFps < 45 && this.currentDpr > 0.68) {
      this.currentDpr = Math.max(0.68, this.currentDpr * 0.88);
      this.renderer.setPixelRatio(this.currentDpr);
      this.post.setPixelRatio(this.currentDpr);
      this.resize();
      this.adaptCooldown = this.time + 2.5;
    } else if (this.currentFps > 58 && this.currentDpr < this.dprTarget * 0.99) {
      this.currentDpr = Math.min(this.dprTarget, this.currentDpr * 1.05);
      this.renderer.setPixelRatio(this.currentDpr);
      this.post.setPixelRatio(this.currentDpr);
      this.resize();
      this.adaptCooldown = this.time + 5;
    }
  }

  render(dt) {
    this.post.render(dt);
  }
}
