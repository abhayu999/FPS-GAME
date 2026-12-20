import * as THREE from 'three';

const MAG_SIZE = 30;
const RESERVE_START = 150;
const RELOAD_TIME = 2.15;
const FIRE_INTERVAL = 0.092;
const clamp = THREE.MathUtils.clamp;
const damp = (c, t, l, dt) => c + (t - c) * (1 - Math.exp(-l * dt));

/**
 * MK-4 "VECTOR" — first person weapon.
 * Rendered in its own scene so it never clips through the world.
 */
export class Weapon {
  constructor(environment) {
    this.scene = new THREE.Scene();
    this.scene.environment = environment;
    this.scene.environmentIntensity = 1.1;
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.01, 12);
    this.scene.add(this.camera);

    // studio-ish rig so the gun reads well against any background
    const key = new THREE.DirectionalLight(0xfff0d8, 3.2);
    key.position.set(-0.7, 1.1, 0.5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc6ff, 2.2);
    rim.position.set(1.0, 0.4, -0.8);
    this.scene.add(rim);
    const bounce = new THREE.HemisphereLight(0xaebfd6, 0x2b2118, 0.9);
    this.scene.add(bounce);
    this.flashLight = new THREE.PointLight(0xffb05a, 0, 1.4, 2);
    this.flashLight.position.set(0, 0.05, -0.85);
    this.scene.add(this.flashLight);
    this.flashTimer = 0;

    this.group = new THREE.Group();
    this.group.position.set(0.16, -0.2, -0.34);
    this.group.rotation.set(0, 0.05, 0);
    this.camera.add(this.group);
    this.model = new THREE.Group();
    this.group.add(this.model);

    this.materials = this.buildMaterials();
    this.buildModel();

    this.basePos = new THREE.Vector3(0.16, -0.2, -0.34);
    this.adsPos = new THREE.Vector3(0, -0.13, -0.255);

    this.mag = MAG_SIZE;
    this.reserve = RESERVE_START;
    this.maxReserve = 240;
    this.reloading = false;
    this.reloadT = 0;
    this.fireTimer = 0;
    this.adsBlend = 0;
    this.sprintBlend = 0;
    this.kick = 0;
    this.kickVel = 0;
    this.rotKick = 0;
    this.rotKickVel = 0;
    this.heat = 0;
    this.time = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.reloadSoundStage = 0;
    this.onFire = null;
    this.onRecoil = null;
    this.onSound = null;
    this.muzzleLocal = new THREE.Vector3(0, 0.02, -0.95);
    this._muzzleWorld = new THREE.Vector3();
    this._dir = new THREE.Vector3();
  }

  buildMaterials() {
    const gunmetal = new THREE.MeshStandardMaterial({
      color: 0x2a2e31, roughness: 0.38, metalness: 1, envMapIntensity: 1.4,
    });
    const polymer = new THREE.MeshStandardMaterial({
      color: 0x1b1e1c, roughness: 0.72, metalness: 0.12, envMapIntensity: 0.8,
    });
    const tan = new THREE.MeshStandardMaterial({
      color: 0x4a4636, roughness: 0.78, metalness: 0.05, envMapIntensity: 0.7,
    });
    const steel = new THREE.MeshStandardMaterial({
      color: 0x5b6166, roughness: 0.28, metalness: 1, envMapIntensity: 1.6,
    });
    const glove = new THREE.MeshStandardMaterial({
      color: 0x24221e, roughness: 0.92, metalness: 0.02,
    });
    const sleeve = new THREE.MeshStandardMaterial({
      color: 0x3a3d31, roughness: 0.97, metalness: 0,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x123040, roughness: 0.06, metalness: 0.6, transparent: true, opacity: 0.55,
      envMapIntensity: 2.2, side: THREE.DoubleSide,
    });
    const dot = new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
    return { gunmetal, polymer, tan, steel, glove, sleeve, glass, dot };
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

  buildModel() {
    const M = this.materials;
    const body = new THREE.Group();
    this.model.add(body);

    // ------------------------------------------------------------- receiver
    this.addBox(body, 0.078, 0.108, 0.46, 0, 0, -0.15, M.gunmetal);
    this.addBox(body, 0.084, 0.028, 0.3, 0, 0.062, -0.19, M.gunmetal);
    this.addBox(body, 0.06, 0.038, 0.44, 0, 0.083, -0.17, M.steel); // top rail base
    for (let i = 0; i < 9; i++) {
      this.addBox(body, 0.064, 0.012, 0.02, 0, 0.103, -0.35 + i * 0.045, M.steel);
    }
    // ejection port
    this.addBox(body, 0.004, 0.032, 0.1, 0.041, 0.012, -0.09, M.polymer);
    // charging handle
    this.addBox(body, 0.05, 0.014, 0.024, 0.02, 0.058, 0.03, M.steel);

    // ------------------------------------------------------------ handguard
    this.addBox(body, 0.072, 0.082, 0.36, 0, 0.002, -0.53, M.polymer);
    for (let i = 0; i < 6; i++) {
      this.addBox(body, 0.078, 0.016, 0.038, 0, 0.008, -0.66 + i * 0.055, M.gunmetal);
    }
    this.addBox(body, 0.074, 0.014, 0.34, 0, 0.046, -0.52, M.steel);
    this.addBox(body, 0.02, 0.016, 0.34, 0, -0.038, -0.52, M.steel);

    // ---------------------------------------------------------------- barrel
    this.addCyl(body, 0.0135, 0.0135, 0.34, 0, 0.014, -0.72, M.steel);
    this.addCyl(body, 0.02, 0.02, 0.065, 0, 0.014, -0.89, M.gunmetal);
    this.addBox(body, 0.044, 0.014, 0.02, 0, 0.026, -0.875, M.polymer);
    this.addBox(body, 0.044, 0.014, 0.02, 0, 0.002, -0.875, M.polymer);
    // front sight / gas block
    this.addBox(body, 0.034, 0.05, 0.05, 0, 0.048, -0.66, M.gunmetal);
    this.addBox(body, 0.008, 0.036, 0.014, 0, 0.085, -0.66, M.steel);
    // laser module
    this.addBox(body, 0.036, 0.03, 0.07, 0.042, 0.03, -0.5, M.polymer);
    this.addCyl(body, 0.009, 0.009, 0.012, 0.042, 0.03, -0.539, M.glass, { rx: Math.PI / 2 });

    // --------------------------------------------------------------- trigger
    this.addBox(body, 0.05, 0.016, 0.09, 0, -0.064, -0.02, M.gunmetal);
    this.addBox(body, 0.026, 0.014, 0.012, 0, -0.05, -0.03, M.steel);
    this.addBox(body, 0.008, 0.022, 0.01, 0, -0.058, -0.055, M.polymer);

    // ------------------------------------------------------------------ grip
    const grip = this.addBox(body, 0.05, 0.12, 0.07, 0, -0.108, 0.042, M.polymer, { rx: -0.3 });
    grip.rotation.z = 0.04;
    for (let i = 0; i < 4; i++) {
      this.addBox(body, 0.052, 0.006, 0.062, 0, -0.085 - i * 0.02, 0.05 + i * 0.006, M.gunmetal);
    }

    // ---------------------------------------------------------------- magazine
    this.magGroup = new THREE.Group();
    this.magGroup.position.set(0, -0.11, -0.115);
    body.add(this.magGroup);
    const mag = this.addBox(this.magGroup, 0.052, 0.16, 0.088, 0, -0.075, 0, M.tan, { rx: 0.16 });
    mag.geometry.translate(0, 0, 0);
    for (let i = 0; i < 3; i++) {
      this.addBox(this.magGroup, 0.056, 0.008, 0.09, 0, -0.02 - i * 0.042, -0.002 - i * 0.004, M.polymer, { rx: 0.16 });
    }
    this.addBox(this.magGroup, 0.062, 0.014, 0.096, 0, -0.152, -0.014, M.polymer, { rx: 0.16 });

    // ------------------------------------------------------------------ stock
    this.addCyl(body, 0.026, 0.026, 0.18, 0, 0.012, 0.18, M.gunmetal);
    this.addBox(body, 0.058, 0.09, 0.19, 0, 0.005, 0.255, M.tan);
    this.addBox(body, 0.062, 0.104, 0.022, 0, 0.002, 0.355, M.polymer);
    this.addBox(body, 0.026, 0.02, 0.05, 0, -0.05, 0.28, M.polymer);
    // sling loop
    this.addBox(body, 0.008, 0.03, 0.008, 0.036, 0.045, 0.32, M.steel);

    // ------------------------------------------------------------------ optic
    const optic = new THREE.Group();
    optic.position.set(0, 0.13, -0.15);
    body.add(optic);
    this.addBox(optic, 0.03, 0.032, 0.09, 0, -0.02, 0, M.gunmetal);
    this.addCyl(optic, 0.031, 0.031, 0.13, 0, 0, 0, M.gunmetal);
    this.addCyl(optic, 0.036, 0.031, 0.03, 0, 0, -0.068, M.steel);
    this.addCyl(optic, 0.032, 0.034, 0.024, 0, 0, 0.062, M.steel);
    // glass
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 20), M.glass);
    lens.position.set(0, 0, -0.084);
    optic.add(lens);
    const lensBack = new THREE.Mesh(new THREE.CircleGeometry(0.026, 20), M.glass);
    lensBack.position.set(0, 0, 0.074);
    lensBack.rotation.y = Math.PI;
    optic.add(lensBack);
    // red dot
    this.dotMesh = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 10), M.dot);
    this.dotMesh.position.set(0, 0, -0.0835);
    optic.add(this.dotMesh);
    // turrets
    this.addCyl(optic, 0.012, 0.012, 0.02, 0, 0.034, 0, M.steel, { rx: 0 });
    this.addCyl(optic, 0.012, 0.012, 0.02, 0.034, 0, 0, M.steel, { rz: Math.PI / 2 });
    // backup iron sight
    this.addBox(body, 0.032, 0.026, 0.012, 0, 0.115, -0.42, M.gunmetal);

    // ------------------------------------------------------------------ hands
    const rightHand = new THREE.Group();
    rightHand.position.set(0.006, -0.1, 0.055);
    body.add(rightHand);
    this.addBox(rightHand, 0.07, 0.065, 0.115, 0, 0, 0, M.glove, { rx: -0.2 });
    this.addBox(rightHand, 0.026, 0.07, 0.05, -0.03, 0.02, -0.03, M.glove, { rx: -0.6 });
    this.addBox(rightHand, 0.022, 0.055, 0.04, -0.034, -0.02, 0.012, M.glove, { rx: -0.2 });
    const rightArm = this.addCyl(rightHand, 0.038, 0.05, 0.34, 0.05, -0.06, 0.16, M.sleeve, { rx: 1.15, ry: -0.25, seg: 10 });
    rightArm.rotation.z = 0.22;

    const leftHand = new THREE.Group();
    leftHand.position.set(-0.004, -0.045, -0.52);
    body.add(leftHand);
    this.addBox(leftHand, 0.078, 0.06, 0.13, 0, 0, 0, M.glove, { rz: 0.08 });
    for (let i = 0; i < 3; i++) {
      this.addBox(leftHand, 0.078, 0.02, 0.024, 0, 0.028, -0.05 + i * 0.028, M.glove);
    }
    this.addBox(leftHand, 0.03, 0.06, 0.05, 0.042, -0.01, 0.01, M.glove, { rz: 0.4 });
    const leftArm = this.addCyl(leftHand, 0.036, 0.048, 0.3, -0.055, -0.055, 0.11, M.sleeve, { rx: 1.3, ry: 0.45, seg: 10 });
    leftArm.rotation.z = -0.16;

    this.model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
      }
    });

    // cache muzzle bone in model space
    this.muzzleAnchor = new THREE.Object3D();
    this.muzzleAnchor.position.set(0, 0.022, -0.95);
    body.add(this.muzzleAnchor);

    this.parts = { body, optic, magGroup: this.magGroup };
  }

  /* ------------------------------------------------------------------ state */

  reset() {
    this.mag = MAG_SIZE;
    this.reserve = RESERVE_START;
    this.reloading = false;
    this.reloadT = 0;
    this.fireTimer = 0;
    this.heat = 0;
    this.adsBlend = 0;
    this.sprintBlend = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.kick = 0;
    this.kickVel = 0;
    this.rotKick = 0;
    this.rotKickVel = 0;
    this.flashLight.intensity = 0;
  }

  startReload() {
    if (this.reloading || this.mag >= MAG_SIZE || this.reserve <= 0) return;
    this.reloading = true;
    this.reloadT = 0;
    this.reloadSoundStage = 0;
    this.onSound?.('reload-out');
  }

  finishReload() {
    const needed = MAG_SIZE - this.mag;
    const take = Math.min(needed, this.reserve);
    this.mag += take;
    this.reserve -= take;
    this.reloading = false;
    this.onSound?.('reload-end');
  }

  get spread() {
    const base = THREE.MathUtils.lerp(0.017, 0.0022, this.adsBlend);
    return base + this.heat * 0.006;
  }

  tryFire() {
    if (this.reloading || this.fireTimer > 0) return false;
    if (this.mag <= 0) {
      if (this.reserve > 0) this.startReload();
      else this.onSound?.('dry');
      this.fireTimer = 0.25;
      return false;
    }
    this.mag--;
    this.fireTimer = FIRE_INTERVAL;
    this.shotsFired++;
    const spread = this.spread;
    this.heat = Math.min(1, this.heat + 0.14);
    this.kickVel += 3.6;
    this.rotKickVel += 7.5;
    this.flashLight.intensity = 22;
    this.flashTimer = 0.05;
    this.onSound?.('shot');
    const recoilScale = this.adsBlend > 0.5 ? 0.72 : 1;
    this.onRecoil?.((0.62 + Math.random() * 0.2) * recoilScale, (Math.random() - 0.5) * 0.34 * recoilScale);
    this.onFire?.(spread);
    return true;
  }

  getMuzzleWorld(camera, target) {
    // viewmodel space is camera space: transform the muzzle by the weapon rig
    const local = this._muzzleWorld;
    this.muzzleAnchor.getWorldPosition(local);
    // group transform is relative to vm camera at origin
    return target.copy(local).applyMatrix4(camera.matrixWorld);
  }

  /* ----------------------------------------------------------------- update */

  update(dt, player, input, active) {
    this.time += dt;
    this.fireTimer = Math.max(0, this.fireTimer - dt);
    this.heat = Math.max(0, this.heat - dt * 0.55);

    const canAct = active && player.alive;

    if (this.reloading) {
      this.reloadT += dt;
      if (this.reloadT > RELOAD_TIME) this.finishReload();
      else {
        const p = this.reloadT / RELOAD_TIME;
        if (this.reloadSoundStage === 0 && p > 0.12) { this.reloadSoundStage = 1; this.onSound?.('reload-in'); }
        if (this.reloadSoundStage === 1 && p > 0.76) { this.reloadSoundStage = 2; this.onSound?.('reload-lock'); }
      }
    }

    if (canAct && input.fire) this.tryFire();
    if (canAct && input.reload) this.startReload();

    const wantsAds = canAct && input.ads && !this.reloading && !player.sprinting;
    this.adsBlend = damp(this.adsBlend, wantsAds ? 1 : 0, 13, dt);
    this.sprintBlend = damp(this.sprintBlend, player.sprinting ? 1 : 0, 8, dt);

    // spring the recoil
    this.kickVel += (-this.kick * 210 - this.kickVel * 22) * dt;
    this.kick += this.kickVel * dt;
    this.rotKickVel += (-this.rotKick * 190 - this.rotKickVel * 20) * dt;
    this.rotKick += this.rotKickVel * dt;

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      this.flashLight.intensity = Math.max(0, this.flashTimer / 0.05) * 22;
    } else {
      this.flashLight.intensity = 0;
    }

    // ------------------------------------------------------------- transforms
    const g = this.group;
    const hip = this.basePos;
    const ads = this.adsPos;
    const adsB = this.adsBlend;

    const bx = Math.cos(player.bobPhase * 0.5) * 0.012 * player.moveSpeedNorm * (1 - adsB * 0.95);
    const by = Math.abs(Math.sin(player.bobPhase * 0.5)) * 0.01 * player.moveSpeedNorm * (1 - adsB * 0.95);
    const idle = Math.sin(this.time * 1.25) * 0.0022 * (1 - adsB * 0.6);
    const idleY = Math.cos(this.time * 0.9) * 0.0018 * (1 - adsB * 0.6);

    const targetX = THREE.MathUtils.lerp(hip.x, ads.x, adsB) + bx - player.swayX * (1 - adsB * 0.93);
    const targetY = THREE.MathUtils.lerp(hip.y, ads.y, adsB) + by + idleY - player.swayY * (1 - adsB * 0.93);
    const targetZ = THREE.MathUtils.lerp(hip.z, ads.z, adsB) + this.kick * 0.075;

    // sprint pose
    const sx = this.sprintBlend;
    g.position.x = damp(g.position.x, targetX + sx * 0.035, 20, dt);
    g.position.y = damp(g.position.y, targetY - sx * 0.045 + idle, 20, dt);
    g.position.z = damp(g.position.z, targetZ + sx * 0.05, 20, dt);

    const reloadProgress = this.reloading ? clamp(this.reloadT / RELOAD_TIME, 0, 1) : 0;
    const reloadArc = this.reloading ? Math.sin(reloadProgress * Math.PI) : 0;
    const reloadTwist = this.reloading ? Math.sin(reloadProgress * Math.PI * 1.35) : 0;

    // sight picture must stay aligned while aiming, so damp the visual kick in ADS
    const adsRecoil = 1 - adsB * 0.88;
    g.rotation.x = damp(g.rotation.x, this.rotKick * 0.09 * adsRecoil - sx * 0.25 + reloadArc * -0.16 + player.swayY * 0.35 * adsRecoil, 18, dt);
    g.rotation.y = damp(g.rotation.y, THREE.MathUtils.lerp(0.05, 0, adsB) + sx * 0.45 + reloadTwist * 0.2 - player.swayX * 0.5, 18, dt);
    g.rotation.z = damp(g.rotation.z, sx * 0.32 + reloadArc * 0.35 + THREE.MathUtils.lerp(0.01, 0, adsB), 18, dt);

    // magazine drops out and back in during reload
    const magOut = reloadProgress > 0.12 && reloadProgress < 0.7
      ? Math.sin(clamp((reloadProgress - 0.12) / 0.58, 0, 1) * Math.PI)
      : 0;
    this.magGroup.position.y = -0.11 - magOut * 0.28;
    this.magGroup.position.z = -0.115 - magOut * 0.03;
    this.magGroup.rotation.x = -magOut * 0.4;

    // red dot visibility: it is dim from the hip, crisp while aiming
    this.dotMesh.material.opacity = 1;
    this.dotMesh.scale.setScalar(0.8 + adsB * 0.7);

    // keep the vm camera in sync with the main camera projection
    this.camera.aspect = player.camera.aspect;
    this.camera.fov = 58 - adsB * 6;
    this.camera.updateProjectionMatrix();
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
