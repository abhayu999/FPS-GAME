import * as THREE from 'three';
import { getComicGradient } from '../gfx/textures.js';

const clamp = THREE.MathUtils.clamp;
const damp = (c, t, l, dt) => c + (t - c) * (1 - Math.exp(-l * dt));

/**
 * Weapon roster. Every entry is a complete first-person model + stat block.
 * All three share the same animation rig so swapping feels continuous.
 */
export const WEAPONS = [
  {
    id: 'vector',
    name: 'MK-4 VECTOR',
    role: 'ASSAULT RIFLE',
    slot: '1',
    auto: true,
    mag: 30,
    reserve: 150,
    maxReserve: 240,
    reload: 2.05,
    interval: 0.092,
    pellets: 1,
    damage: 74,
    bodyDamage: 30,
    spreadHip: 0.017,
    spreadAds: 0.0022,
    kick: 3.6,
    rotKick: 7.5,
    recoil: 0.72,
    tracer: 0xffd27a,
    hip: [0.16, -0.2, -0.34],
    ads: [0, -0.13, -0.255],
    fov: 58,
    sound: 'rifle',
  },
  {
    id: 'breaker',
    name: 'BR-12 BREAKER',
    role: 'COMBAT SHOTGUN',
    slot: '2',
    auto: false,
    mag: 6,
    reserve: 48,
    maxReserve: 72,
    reload: 2.9,
    interval: 0.68,
    pellets: 9,
    damage: 16,
    bodyDamage: 11,
    spreadHip: 0.062,
    spreadAds: 0.045,
    kick: 10.5,
    rotKick: 16,
    recoil: 1.35,
    tracer: 0xffb347,
    hip: [0.17, -0.22, -0.32],
    ads: [0, -0.11, -0.235],
    fov: 62,
    sound: 'shotgun',
  },
  {
    id: 'spark',
    name: 'SPARK-9',
    role: 'PLASMA SMG',
    slot: '3',
    auto: true,
    mag: 45,
    reserve: 270,
    maxReserve: 405,
    reload: 2.35,
    interval: 0.062,
    pellets: 1,
    damage: 46,
    bodyDamage: 22,
    spreadHip: 0.024,
    spreadAds: 0.006,
    kick: 2.4,
    rotKick: 5.2,
    recoil: 0.5,
    tracer: 0x8fe3ff,
    hip: [0.14, -0.19, -0.3],
    ads: [0, -0.12, -0.23],
    fov: 60,
    sound: 'plasma',
  },
];

export class Weapon {
  constructor(environment) {
    this.scene = new THREE.Scene();
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.7;
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.01, 12);
    this.scene.add(this.camera);

    const key = new THREE.DirectionalLight(0xfff0d8, 1.55);
    key.position.set(-0.7, 1.1, 0.5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc6ff, 0.95);
    rim.position.set(1.0, 0.4, -0.8);
    this.scene.add(rim);
    const bounce = new THREE.HemisphereLight(0xaebfd6, 0x2b2118, 0.7);
    this.scene.add(bounce);
    this.flashLight = new THREE.PointLight(0xffb05a, 0, 1.6, 2);
    this.flashLight.position.set(0, 0.05, -0.85);
    this.scene.add(this.flashLight);
    this.flashTimer = 0;

    this.group = new THREE.Group();
    this.group.position.set(0.16, -0.2, -0.34);
    this.group.rotation.set(0, 0.05, 0);
    this.camera.add(this.group);

    this.rig = new THREE.Group();
    this.group.add(this.rig);

    this.materials = this.buildMaterials();
    this.slots = WEAPONS.map((def) => this.buildSlot(def));
    this.index = 0;
    for (let i = 0; i < this.slots.length; i++) this.slots[i].group.visible = i === 0;

    this.adsBlend = 0;
    this.sprintBlend = 0;
    this.switchBlend = 0;
    this.switchTarget = 1;
    this.pendingIndex = null;
    this.switchLock = 0;
    this.kick = 0;
    this.kickVel = 0;
    this.rotKick = 0;
    this.rotKickVel = 0;
    this.time = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.reloadSoundStage = 0;
    this.onFire = null;
    this.onRecoil = null;
    this.onSound = null;
    this.onSwitch = null;
    this._muzzleWorld = new THREE.Vector3();
  }

  /* ------------------------------------------------------------- materials */

  buildMaterials() {
    const gradientMap = getComicGradient();
    const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap, ...extra });
    const gunmetal = toon(0x3d4450);
    const polymer = toon(0x24262c);
    const tan = toon(0x8a7448);
    const steel = toon(0xa8b0b8);
    const wood = toon(0x7a4a2c);
    const glove = toon(0x2c2a30);
    const sleeve = toon(0x5d6a4a);
    const glass = new THREE.MeshBasicMaterial({ color: 0x2b6f8a, transparent: true, opacity: 0.5 });
    const dot = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    const plasma = new THREE.MeshBasicMaterial({ color: 0x9fe8ff });
    const plasmaDim = new THREE.MeshBasicMaterial({ color: 0x2b6f8a });
    this.outlineMat = new THREE.MeshBasicMaterial({ color: 0x14121a, side: THREE.BackSide });
    return { gunmetal, polymer, tan, steel, wood, glove, sleeve, glass, dot, plasma, plasmaDim };
  }

  addBox(parent, w, h, d, x, y, z, mat, opts = {}) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    parent.add(mesh);
    return mesh;
  }

  addCyl(parent, r1, r2, len, x, y, z, mat, opts = {}) {
    const geo = new THREE.CylinderGeometry(r1, r2, len, opts.seg ?? 14);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.x = opts.rx ?? Math.PI / 2;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    parent.add(mesh);
    return mesh;
  }

  addInk(root) {
    const shells = [];
    const add = (mesh) => {
      const shell = new THREE.Mesh(mesh.geometry, this.outlineMat);
      shell.scale.setScalar(1.065);
      shell.renderOrder = -1;
      mesh.add(shell);
      shells.push(shell);
    };
    root.traverse((o) => {
      if (o.isMesh && o.material !== this.outlineMat) add(o);
    });
    this.shells = (this.shells || []).concat(shells);
  }

  /* --------------------------------------------------------------- models */

  buildSlot(def) {
    const slot = {
      def,
      group: new THREE.Group(),
      magGroup: null,
      muzzleAnchor: new THREE.Object3D(),
      dot: null,
      mag: def.mag,
      reserve: def.reserve,
      reloading: false,
      reloadT: 0,
      fireTimer: 0,
      heat: 0,
      pump: 0,
      coils: [],
    };
    this.rig.add(slot.group);
    if (def.id === 'breaker') this.buildShotgun(slot);
    else if (def.id === 'spark') this.buildPlasma(slot);
    else this.buildRifle(slot);

    slot.muzzleAnchor.position.fromArray(def.id === 'breaker' ? [0, 0.02, -1.02] : def.id === 'spark' ? [0, 0.03, -0.78] : [0, 0.022, -0.95]);
    slot.group.add(slot.muzzleAnchor);

    slot.group.visible = false;
    slot.group.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
      }
    });
    this.addInk(slot.group);
    return slot;
  }

  buildRifle(slot) {
    const M = this.materials;
    const body = new THREE.Group();
    slot.group.add(body);

    this.addBox(body, 0.078, 0.108, 0.46, 0, 0, -0.15, M.gunmetal);
    this.addBox(body, 0.084, 0.028, 0.3, 0, 0.062, -0.19, M.gunmetal);
    this.addBox(body, 0.06, 0.038, 0.44, 0, 0.083, -0.17, M.steel);
    for (let i = 0; i < 9; i++) this.addBox(body, 0.064, 0.012, 0.02, 0, 0.103, -0.35 + i * 0.045, M.steel);
    this.addBox(body, 0.004, 0.032, 0.1, 0.041, 0.012, -0.09, M.polymer);
    this.addBox(body, 0.05, 0.014, 0.024, 0.02, 0.058, 0.03, M.steel);
    // handguard
    this.addBox(body, 0.072, 0.082, 0.36, 0, 0.002, -0.53, M.polymer);
    for (let i = 0; i < 6; i++) this.addBox(body, 0.078, 0.016, 0.038, 0, 0.008, -0.66 + i * 0.055, M.gunmetal);
    this.addBox(body, 0.074, 0.014, 0.34, 0, 0.046, -0.52, M.steel);
    this.addBox(body, 0.02, 0.016, 0.34, 0, -0.038, -0.52, M.steel);
    // barrel
    this.addCyl(body, 0.0135, 0.0135, 0.34, 0, 0.014, -0.72, M.steel);
    this.addCyl(body, 0.02, 0.02, 0.065, 0, 0.014, -0.89, M.gunmetal);
    this.addBox(body, 0.044, 0.014, 0.02, 0, 0.026, -0.875, M.polymer);
    this.addBox(body, 0.034, 0.05, 0.05, 0, 0.048, -0.66, M.gunmetal);
    this.addBox(body, 0.008, 0.036, 0.014, 0, 0.085, -0.66, M.steel);
    this.addBox(body, 0.036, 0.03, 0.07, 0.042, 0.03, -0.5, M.polymer);
    // trigger + grip
    this.addBox(body, 0.05, 0.016, 0.09, 0, -0.064, -0.02, M.gunmetal);
    this.addBox(body, 0.026, 0.014, 0.012, 0, -0.05, -0.03, M.steel);
    const grip = this.addBox(body, 0.05, 0.12, 0.07, 0, -0.108, 0.042, M.polymer, { rx: -0.3 });
    grip.rotation.z = 0.04;
    // magazine
    slot.magGroup = new THREE.Group();
    slot.magGroup.position.set(0, -0.11, -0.115);
    body.add(slot.magGroup);
    this.addBox(slot.magGroup, 0.052, 0.16, 0.088, 0, -0.075, 0, M.tan, { rx: 0.16 });
    for (let i = 0; i < 3; i++) this.addBox(slot.magGroup, 0.056, 0.008, 0.09, 0, -0.02 - i * 0.042, -0.002 - i * 0.004, M.polymer, { rx: 0.16 });
    this.addBox(slot.magGroup, 0.062, 0.014, 0.096, 0, -0.152, -0.014, M.polymer, { rx: 0.16 });
    // stock
    this.addCyl(body, 0.026, 0.026, 0.18, 0, 0.012, 0.18, M.gunmetal);
    this.addBox(body, 0.058, 0.09, 0.19, 0, 0.005, 0.255, M.tan);
    this.addBox(body, 0.062, 0.104, 0.022, 0, 0.002, 0.355, M.polymer);
    // optic
    const optic = new THREE.Group();
    optic.position.set(0, 0.13, -0.15);
    body.add(optic);
    this.addBox(optic, 0.03, 0.032, 0.09, 0, -0.02, 0, M.gunmetal);
    this.addCyl(optic, 0.031, 0.031, 0.13, 0, 0, 0, M.gunmetal);
    this.addCyl(optic, 0.036, 0.031, 0.03, 0, 0, -0.068, M.steel);
    this.addCyl(optic, 0.032, 0.034, 0.024, 0, 0, 0.062, M.steel);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 20), M.glass);
    lens.position.set(0, 0, -0.084);
    optic.add(lens);
    const lensBack = new THREE.Mesh(new THREE.CircleGeometry(0.026, 20), M.glass);
    lensBack.position.set(0, 0, 0.074);
    lensBack.rotation.y = Math.PI;
    optic.add(lensBack);
    slot.dot = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 10), M.dot);
    slot.dot.position.set(0, 0, -0.0835);
    optic.add(slot.dot);
    this.addCyl(optic, 0.012, 0.012, 0.02, 0, 0.034, 0, M.steel, { rx: 0 });
    this.addBox(body, 0.032, 0.026, 0.012, 0, 0.115, -0.42, M.gunmetal);

    this.addHands(body, [-0.004, -0.045, -0.52]);
  }

  buildShotgun(slot) {
    const M = this.materials;
    const body = new THREE.Group();
    slot.group.add(body);
    // receiver
    this.addBox(body, 0.085, 0.115, 0.34, 0, 0, 0.02, M.gunmetal);
    this.addBox(body, 0.09, 0.03, 0.24, 0, 0.072, 0.04, M.steel);
    // barrel + tube
    this.addCyl(body, 0.023, 0.023, 0.72, 0, 0.03, -0.52, M.steel);
    this.addCyl(body, 0.019, 0.019, 0.66, 0, -0.038, -0.5, M.gunmetal);
    this.addBox(body, 0.032, 0.03, 0.06, 0, 0.062, -0.86, M.gunmetal);
    this.addBox(body, 0.008, 0.02, 0.012, 0, 0.084, -0.86, M.steel);
    // pump
    slot.pumpGroup = new THREE.Group();
    slot.pumpGroup.position.set(0, -0.036, -0.52);
    body.add(slot.pumpGroup);
    this.addBox(slot.pumpGroup, 0.078, 0.06, 0.2, 0, 0, 0, M.wood);
    for (let i = 0; i < 5; i++) this.addBox(slot.pumpGroup, 0.082, 0.008, 0.02, 0, 0.03, -0.075 + i * 0.038, M.polymer);
    // wooden stock
    this.addCyl(body, 0.028, 0.028, 0.14, 0, 0.005, 0.24, M.gunmetal);
    this.addBox(body, 0.062, 0.1, 0.24, 0, -0.005, 0.34, M.wood, { rx: 0.08 });
    this.addBox(body, 0.066, 0.11, 0.024, 0, -0.02, 0.46, M.polymer);
    // trigger guard + grip
    this.addBox(body, 0.044, 0.016, 0.1, 0, -0.075, 0.06, M.steel);
    const grip = this.addBox(body, 0.05, 0.11, 0.07, 0, -0.115, 0.135, M.wood, { rx: -0.34 });
    grip.rotation.z = 0.05;
    // shell holder
    this.addBox(body, 0.02, 0.07, 0.16, 0.055, -0.03, 0.08, M.polymer);
    for (let i = 0; i < 4; i++) {
      this.addCyl(body, 0.008, 0.008, 0.05, 0.062, -0.055 + i * 0.032, 0.04, i % 2 ? M.dot : M.plasmaDim, { rx: 0 });
    }
    // bead sight
    this.addCyl(body, 0.004, 0.004, 0.01, 0, 0.075, -0.84, M.steel, { rx: Math.PI / 2 });
    slot.magGroup = new THREE.Group();
    body.add(slot.magGroup);

    this.addHands(body, [0.0, -0.05, -0.5]);
  }

  buildPlasma(slot) {
    const M = this.materials;
    const body = new THREE.Group();
    slot.group.add(body);
    // chunky body
    this.addBox(body, 0.1, 0.13, 0.4, 0, 0, 0.02, M.polymer);
    this.addBox(body, 0.104, 0.03, 0.3, 0, 0.086, 0.02, M.gunmetal);
    // coil shroud
    for (let i = 0; i < 5; i++) {
      const ring = this.addCyl(body, 0.028 + i * 0.002, 0.028 + i * 0.002, 0.026, 0, 0.02, -0.3 - i * 0.062, M.gunmetal, { seg: 16 });
      slot.coils.push(ring);
    }
    this.addCyl(body, 0.021, 0.021, 0.3, 0, 0.02, -0.42, M.steel);
    this.addBox(body, 0.03, 0.09, 0.1, 0, 0.02, -0.58, M.gunmetal);
    // glowing core
    slot.core = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.26, 10), M.plasma);
    slot.core.rotation.x = Math.PI / 2;
    slot.core.position.set(0, 0.02, -0.42);
    slot.core.scale.set(1, 1, 1);
    body.add(slot.core);
    // vents
    for (let i = 0; i < 4; i++) {
      this.addBox(body, 0.104, 0.012, 0.04, 0, 0.05 - i * 0.024, -0.06, M.plasmaDim);
    }
    // side cell
    slot.magGroup = new THREE.Group();
    slot.magGroup.position.set(0.06, -0.06, -0.02);
    body.add(slot.magGroup);
    this.addBox(slot.magGroup, 0.04, 0.14, 0.1, 0, 0, 0, M.plasmaDim);
    this.addBox(slot.magGroup, 0.044, 0.02, 0.104, 0, 0.06, 0, M.gunmetal);
    // grip + trigger
    this.addBox(body, 0.05, 0.12, 0.07, 0, -0.115, 0.14, M.polymer, { rx: -0.3 });
    this.addBox(body, 0.05, 0.016, 0.1, 0, -0.075, 0.05, M.steel);
    // holo sight
    const sight = new THREE.Group();
    sight.position.set(0, 0.135, -0.02);
    body.add(sight);
    this.addBox(sight, 0.055, 0.024, 0.09, 0, 0, 0, M.gunmetal);
    const holo = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.036), M.glass);
    holo.rotation.x = -0.2;
    holo.position.set(0, 0.03, -0.02);
    sight.add(holo);
    slot.dot = new THREE.Mesh(new THREE.CircleGeometry(0.0018, 10), M.dot);
    slot.dot.position.set(0, 0.03, -0.015);
    sight.add(slot.dot);
    // stock strut
    this.addBox(body, 0.03, 0.05, 0.2, 0, 0.01, 0.24, M.gunmetal);
    this.addBox(body, 0.07, 0.1, 0.03, 0, -0.005, 0.35, M.polymer);

    this.addHands(body, [0, -0.05, -0.36]);
  }

  addHands(body, leftPos) {
    const M = this.materials;
    const rightHand = new THREE.Group();
    rightHand.position.set(0.006, -0.1, 0.09);
    body.add(rightHand);
    this.addBox(rightHand, 0.07, 0.065, 0.115, 0, 0, 0, M.glove, { rx: -0.2 });
    this.addBox(rightHand, 0.026, 0.07, 0.05, -0.03, 0.02, -0.03, M.glove, { rx: -0.6 });
    this.addBox(rightHand, 0.022, 0.055, 0.04, -0.034, -0.02, 0.012, M.glove, { rx: -0.2 });
    const rightArm = this.addCyl(rightHand, 0.038, 0.05, 0.34, 0.05, -0.06, 0.16, M.sleeve, { rx: 1.15, ry: -0.25, seg: 10 });
    rightArm.rotation.z = 0.22;

    const leftHand = new THREE.Group();
    leftHand.position.fromArray(leftPos);
    body.add(leftHand);
    this.addBox(leftHand, 0.078, 0.06, 0.13, 0, 0, 0, M.glove, { rz: 0.08 });
    for (let i = 0; i < 3; i++) this.addBox(leftHand, 0.078, 0.02, 0.024, 0, 0.028, -0.05 + i * 0.028, M.glove);
    this.addBox(leftHand, 0.03, 0.06, 0.05, 0.042, -0.01, 0.01, M.glove, { rz: 0.4 });
    const leftArm = this.addCyl(leftHand, 0.036, 0.048, 0.3, -0.055, -0.055, 0.11, M.sleeve, { rx: 1.3, ry: 0.45, seg: 10 });
    leftArm.rotation.z = -0.16;
  }

  /* ----------------------------------------------------------------- state */

  get slot() {
    return this.slots[this.index];
  }

  get def() {
    return this.slot.def;
  }

  get mag() {
    return this.slot.mag;
  }

  get reserve() {
    return this.slot.reserve;
  }

  set reserve(v) {
    this.slot.reserve = clamp(v, 0, this.def.maxReserve);
  }

  get maxReserve() {
    return this.def.maxReserve;
  }

  get reloading() {
    return this.slot.reloading;
  }

  get reloadT() {
    return this.slot.reloadT;
  }

  get reloadDuration() {
    return this.def.reload;
  }

  reset() {
    this.slots.forEach((slot) => {
      slot.mag = slot.def.mag;
      slot.reserve = slot.def.reserve;
      slot.reloading = false;
      slot.reloadT = 0;
      slot.fireTimer = 0;
      slot.heat = 0;
      slot.pump = 0;
    });
    this.adsBlend = 0;
    this.sprintBlend = 0;
    this.switchBlend = 0;
    this.switchTarget = 1;
    this.pendingIndex = null;
    this.kick = 0;
    this.kickVel = 0;
    this.rotKick = 0;
    this.rotKickVel = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.flashLight.intensity = 0;
    this.setIndex(0, true);
  }

  addReserve(amount) {
    this.slot.reserve = clamp(this.slot.reserve + amount, 0, this.def.maxReserve);
  }

  setIndex(i, instant = false) {
    if (i < 0 || i >= this.slots.length || i === this.index && !instant) return;
    this.index = i;
    this.slots.forEach((s, idx) => { s.group.visible = idx === i; });
    this.slot.reloading = false;
    this.slot.reloadT = 0;
    this.slot.fireTimer = 0.12;
    if (instant) {
      this.switchBlend = 1;
      this.switchTarget = 1;
    } else {
      this.switchBlend = 0;
      this.switchTarget = 1;
    }
    this.onSwitch?.(this.def);
  }

  requestSwitch(i) {
    if (i === this.index) return;
    if (i < 0 || i >= this.slots.length) return;
    this.pendingIndex = i;
    this.switchTarget = 0;
  }

  cycle(dir) {
    const n = this.slots.length;
    this.requestSwitch((this.index + dir + n) % n);
  }

  startReload() {
    const s = this.slot;
    if (s.reloading || s.mag >= this.def.mag || s.reserve <= 0) return;
    s.reloading = true;
    s.reloadT = 0;
    this.reloadSoundStage = 0;
    this.onSound?.('reload-out');
  }

  finishReload() {
    const s = this.slot;
    const needed = this.def.mag - s.mag;
    const take = Math.min(needed, s.reserve);
    s.mag += take;
    s.reserve -= take;
    s.reloading = false;
    this.onSound?.('reload-end');
  }

  get spread() {
    const d = this.def;
    return THREE.MathUtils.lerp(d.spreadHip, d.spreadAds, this.adsBlend) + this.slot.heat * 0.007;
  }

  tryFire() {
    const s = this.slot;
    if (s.reloading || s.fireTimer > 0 || this.switchBlend < 0.82) return false;
    if (s.mag <= 0) {
      if (s.reserve > 0) this.startReload();
      else this.onSound?.('dry');
      s.fireTimer = 0.25;
      return false;
    }
    s.mag--;
    s.fireTimer = this.def.interval;
    this.shotsFired++;
    const spread = this.spread;
    s.heat = Math.min(1, s.heat + 0.14);
    s.pump = 1;
    this.kickVel += this.def.kick * 1.15;
    this.rotKickVel += this.def.rotKick * 0.85;
    this.flashTimer = 0.055;
    this.flashLight.color.setHex(this.def.tracer);
    this.onSound?.(this.def.sound);
    const adsScale = this.adsBlend > 0.5 ? 0.75 : 1;
    const scale = this.def.recoil * adsScale;
    this.onRecoil?.((0.62 + Math.random() * 0.2) * 1.6 * scale, (Math.random() - 0.5) * 0.34 * 1.4 * scale);
    this.onFire?.(spread, {
      pellets: this.def.pellets,
      damage: this.def.damage,
      bodyDamage: this.def.bodyDamage,
      tracer: this.def.tracer,
      id: this.def.id,
      name: this.def.name,
    });
    return true;
  }

  getMuzzleWorld(camera, target) {
    this.slot.muzzleAnchor.getWorldPosition(this._muzzleWorld);
    return target.copy(this._muzzleWorld).applyMatrix4(camera.matrixWorld);
  }

  /* ---------------------------------------------------------------- update */

  update(dt, player, input, active) {
    this.time += dt;
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.flashLight.intensity = this.flashTimer > 0 ? (this.flashTimer / 0.055) * 26 : 0;

    // weapon swap: lower, swap, raise
    if (this.pendingIndex !== null) {
      this.switchTarget = 0;
      if (this.switchBlend < 0.02) {
        const next = this.pendingIndex;
        this.pendingIndex = null;
        this.setIndex(next);
      }
    }
    this.switchBlend = damp(this.switchBlend, this.switchTarget, 11, dt);
    if (this.pendingIndex === null && this.switchTarget === 0) this.switchTarget = 1;

    for (const s of this.slots) {
      s.fireTimer = Math.max(0, s.fireTimer - dt);
      s.heat = Math.max(0, s.heat - dt * 0.55);
      s.pump = damp(s.pump, 0, 9, dt);
    }

    const s = this.slot;
    const d = this.def;
    const canAct = active && player.alive && this.switchBlend > 0.72 && this.pendingIndex === null;

    if (s.reloading) {
      s.reloadT += dt;
      if (s.reloadT > d.reload) this.finishReload();
      else {
        const p = s.reloadT / d.reload;
        if (this.reloadSoundStage === 0 && p > 0.12) { this.reloadSoundStage = 1; this.onSound?.('reload-in'); }
        if (this.reloadSoundStage === 1 && p > 0.76) { this.reloadSoundStage = 2; this.onSound?.('reload-lock'); }
      }
    }

    if (canAct && (d.auto ? input.fire : input.fire && !this.triggerDown)) this.tryFire();
    this.triggerDown = canAct && input.fire;
    if (canAct && input.reload) this.startReload();
    if (canAct && input.nextWeapon) this.cycle(1);
    if (canAct && input.prevWeapon) this.cycle(-1);
    if (canAct && input.switchTo !== undefined && input.switchTo !== null) {
      this.requestSwitch(input.switchTo);
      input.switchTo = null;
    }

    const wantsAds = canAct && input.ads && !s.reloading && !player.sprinting;
    this.adsBlend = damp(this.adsBlend, wantsAds ? 1 : 0, 13, dt);
    this.sprintBlend = damp(this.sprintBlend, player.sprinting && !s.reloading ? 1 : 0, 8, dt);

    // recoil spring
    this.kickVel += (-this.kick * 210 - this.kickVel * 22) * dt;
    this.kick += this.kickVel * dt;
    this.rotKickVel += (-this.rotKick * 190 - this.rotKickVel * 20) * dt;
    this.rotKick += this.rotKickVel * dt;

    const bx = Math.cos(player.bobPhase * 0.5) * 0.012 * player.moveSpeedNorm * (1 - this.adsBlend * 0.95);
    const by = Math.abs(Math.sin(player.bobPhase * 0.5)) * 0.01 * player.moveSpeedNorm * (1 - this.adsBlend * 0.95);
    const idle = Math.sin(this.time * 1.25) * 0.0022 * (1 - this.adsBlend * 0.6);
    const idleY = Math.cos(this.time * 0.9) * 0.0018 * (1 - this.adsBlend * 0.6);

    const hip = d.hip;
    const ads = d.ads;
    const adsB = this.adsBlend;
    const targetX = THREE.MathUtils.lerp(hip[0], ads[0], adsB) + bx - player.swayX * (1 - adsB * 0.93);
    const targetY = THREE.MathUtils.lerp(hip[1], ads[1], adsB) + by + idleY - player.swayY * (1 - adsB * 0.93) - (1 - this.switchBlend) * 0.22;
    const targetZ = THREE.MathUtils.lerp(hip[2], ads[2], adsB) + this.kick * 0.055;

    const sx = this.sprintBlend;
    const g = this.group;
    g.position.x = damp(g.position.x, targetX + sx * 0.035, 20, dt);
    g.position.y = damp(g.position.y, targetY - sx * 0.045 + idle, 20, dt);
    g.position.z = damp(g.position.z, targetZ + sx * 0.05, 20, dt);

    const reloadProgress = s.reloading ? clamp(s.reloadT / d.reload, 0, 1) : 0;
    const reloadArc = s.reloading ? Math.sin(reloadProgress * Math.PI) : 0;
    const reloadTwist = s.reloading ? Math.sin(reloadProgress * Math.PI * 1.35) : 0;
    const switchArc = 1 - this.switchBlend;

    const adsRecoil = 1 - adsB * 0.88;
    const kick = s.heat * (d.id === 'breaker' ? 1.4 : 1);
    g.rotation.x = damp(g.rotation.x, -switchArc * 0.9 + kick * 0.028 * adsRecoil + this.rotKick * 0.09 * adsRecoil + reloadArc * -0.16 + player.swayY * 0.35 * adsRecoil, 22, dt);
    g.rotation.y = damp(g.rotation.y, THREE.MathUtils.lerp(0.05, 0, adsB) + sx * 0.45 + reloadTwist * 0.2 - player.swayX * 0.5, 18, dt);
    g.rotation.z = damp(g.rotation.z, sx * 0.32 + reloadArc * 0.35 + THREE.MathUtils.lerp(0.01, 0, adsB) + switchArc * 0.25, 18, dt);

    if (s.magGroup) {
      const magOut = reloadProgress > 0.12 && reloadProgress < 0.7
        ? Math.sin(clamp((reloadProgress - 0.12) / 0.58, 0, 1) * Math.PI)
        : 0;
      s.magGroup.position.y = (s.def.id === 'spark' ? -0.06 : -0.11) - magOut * 0.26;
      s.magGroup.position.z = (s.def.id === 'spark' ? -0.02 : -0.115) - magOut * 0.03;
      s.magGroup.rotation.x = -magOut * 0.4;
    }
    if (s.pumpGroup) s.pumpGroup.position.z = -0.52 + s.pump * 0.075;
    if (s.core) {
      const heat = s.heat;
      s.core.material.color.setHSL(0.53, 0.85, 0.55 + heat * 0.3);
      s.core.scale.setScalar(1 + heat * 0.35 + Math.sin(this.time * 14) * 0.04);
    }
    for (const coil of s.coils || []) {
      coil.rotation.z = Math.sin(this.time * 2 + coil.position.z) * 0.02;
    }

    if (s.dot) {
      s.dot.material.opacity = 1;
      s.dot.scale.setScalar(0.8 + adsB * 0.7);
    }

    this.camera.aspect = player.camera.aspect;
    this.camera.fov = d.fov - adsB * 6;
    this.camera.updateProjectionMatrix();

    // muzzle flash light follows the barrel
    this.flashLight.position.set(0, 0.05, -0.85);
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
