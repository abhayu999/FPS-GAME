import * as THREE from 'three';
import { createMaterials, createSpriteTextures } from './gfx/textures.js';
import { createAtmosphere } from './gfx/atmosphere.js';
import { createPost } from './gfx/post.js';
import { Level } from './world/level.js';
import { getMap } from './world/maps.js';
import { Effects } from './fx/effects.js';
import { Weapon } from './entities/weapon.js';
import { EnemyManager } from './entities/enemies.js';
import { AudioEngine } from './core/audio.js';
import { HUD } from './ui/hud.js';
import { Game } from './game.js';

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function setProgress(pct, label) {
  $('load-fill').style.width = `${pct}%`;
  $('load-pct').textContent = `${Math.round(pct)}%`;
  if (label) $('load-label').textContent = label;
}

function fail(message) {
  $('loading').classList.add('hidden');
  $('error-msg').textContent = message;
  $('error').classList.remove('hidden');
}

async function boot() {
  const canvas = $('viewport');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    if (!renderer.capabilities.isWebGL2) throw new Error('WebGL 2 is required');
  } catch (err) {
    fail('This experience needs WebGL 2 with hardware acceleration. Enable it in your browser settings and reload.');
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // the comic look is flat: no filmic roll-off, hardware-simple colour
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.06, 900);
  camera.position.set(26, 6.4, 6);
  scene.add(camera);

  setProgress(6, 'INKING THE PAPER');
  await nextFrame();

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const materials = await createMaterials(maxAniso, (p, name) => {
    setProgress(8 + p * 52, `PRINTING SURFACE · ${name.toUpperCase()}`);
  });

  setProgress(60, 'INKING THE SKY');
  await nextFrame();
  const sprites = createSpriteTextures();
  const params = new URLSearchParams(location.search);
  // localStorage throws in sandboxed iframes, so never touch it unguarded
  let savedMap = 'reactor';
  try { savedMap = localStorage.getItem('aftermath.map') || 'reactor'; } catch { /* sandboxed */ }
  const mapId = params.get('map') || savedMap;
  const startMap = getMap(mapId);
  const atmosphere = createAtmosphere(renderer, scene, 'cinematic', {
    ...startMap.palette,
    sunTexture: sprites.sun,
    cloudTexture: sprites.cloud,
  });

  setProgress(70, `ASSEMBLING ${startMap.name}`);
  await nextFrame();
  const level = new Level(scene, materials, sprites, startMap.id);

  setProgress(79, 'SYNTHESISING AUDIO BUS');
  await nextFrame();
  const audio = new AudioEngine();

  setProgress(83, 'DEPLOYING SENTINELS');
  await nextFrame();
  const effects = new Effects(scene, camera, materials, sprites, audio);
  const weapon = new Weapon(scene.environment);
  weapon.setAspect(window.innerWidth / window.innerHeight);
  const enemies = new EnemyManager(scene, level, materials, sprites, effects, audio);
  const hud = new HUD();

  setProgress(93, 'LINKING POST PROCESSING');
  await nextFrame();
  const post = createPost(renderer, scene, camera, weapon.scene, weapon.camera);
  post.setSize(window.innerWidth, window.innerHeight);

  const game = new Game({
    canvas, renderer, scene, camera, post, audio, level, effects, weapon, enemies, hud, atmosphere,
    materials, sprites, mapId: startMap.id,
  });

  // pre-warm shaders so the first firefight does not stutter
  setProgress(97, 'WARMING SHADERS');
  await nextFrame();
  try {
    renderer.compile(scene, camera);
    renderer.compile(weapon.scene, weapon.camera);
  } catch { /* non fatal */ }
  await nextFrame();

  setProgress(100, 'READY');
  await new Promise((r) => setTimeout(r, 220));
  $('loading').classList.add('hidden');
  $('menu').classList.remove('hidden');
  game.showMenu();

  let last = performance.now();
  let frameErrors = 0;
  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    try {
      game.update(dt);
      game.render(dt);
    } catch (err) {
      frameErrors++;
      console.error('frame error', err);
      if (frameErrors >= 5) {
        fail(`Runtime fault: ${err.message}`);
      }
    }
  };
  requestAnimationFrame(frame);

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    fail('The GPU context was lost. Reload the page to redeploy.');
  });

  window.__AFTERMATH__ = { game, scene, renderer, THREE };
}

window.addEventListener('error', (e) => {
  console.error(e);
  if (!window.__AFTERMATH__ && $('loading') && !$('loading').classList.contains('hidden')) {
    fail(`Boot failure: ${e.message}`);
  }
});

boot().catch((err) => {
  console.error(err);
  fail(`Boot failure: ${err.message}`);
});
