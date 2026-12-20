import * as THREE from 'three';
import { getComicGradient } from '../gfx/textures.js';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;

export const ENEMY_TYPES = {
  scout: {
    name: 'SCOUT DRONE',
    hp: 70,
    scale: 1,
    speed: 4.6,
    preferredRange: 12,
    fireInterval: 2.4,
    burst: 2,
    damage: 8,
    projectileSpeed: 27,
    score: 100,
    radius: 0.62,
    coreRadius: 0.17,
    hover: 2.9,
    color: 0xff4a2e,
  },
  heavy: {
    name: 'SIEGE DRONE',
    hp: 240,
    scale: 1.55,
    speed: 2.6,
    preferredRange: 10,
    fireInterval: 3.2,
    burst: 1,
    damage: 17,
    projectileSpeed: 21,
    score: 260,
    radius: 0.95,
    coreRadius: 0.2,
    hover: 3.5,
    color: 0xff7a1e,
  },
};

/* --------------------------------------------------------------- ray helpers */

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = cx - ox;
  const ly = cy - oy;
  const lz = cz - oz;
  const b = lx * dx + ly * dy + lz * dz;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  let t = b - sq;
  if (t < 0) t = b + sq;
  return t >= 0 ? t : -1;
}

/* -------------------------------------------------------------------- drone */

class Drone {
  constructor(type, scene, materials, sprites, position, hpScale = 1, audio = null) {
    this.type = type;
    this.def = ENEMY_TYPES[type];
    this.audio = audio;
    this.scene = scene;
    this.sprites = sprites;
    this.materials = materials;
    this.radius = this.def.radius;
    this.coreRadius = this.def.coreRadius;
    this.maxHp = Math.round(this.def.hp * hpScale);
    this.hp = this.maxHp;
    this.alive = true;
    this.dying = false;
    this.deathTimer = 0;
    this.state = 'spawn';
    this.spawnTimer = 0;
    this.spawnDuration = 1.5;
    this.fireTimer = rand(0.8, 2.2);
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.chargeTimer = 0;
    this.charging = false;
    this.hitFlash = 0;
    this.time = rand(0, 10);
    this.orbitDir = Math.random() < 0.5 ? -1 : 1;
    this.orbitPhase = rand(0, Math.PI * 2);
    this.velocity = new THREE.Vector3();
    this.hover = this.def.hover;
    this.damageDealt = 0;

    this.group = new THREE.Group();
    this.group.position.copy(position);
    this.group.position.y = position.y + 12;
    this.group.scale.setScalar(this.def.scale);
    scene.add(this.group);
    this.buildModel();
    this.center = new THREE.Vector3();
    this.core = new THREE.Vector3();
    this.healthBarTimer = 0;
  }

  buildModel() {
    const gradientMap = getComicGradient();
    const metal = new THREE.MeshToonMaterial({ color: 0xbac6d0, gradientMap });
    const armor = new THREE.MeshToonMaterial({
      color: this.type === 'heavy' ? 0x2c3a52 : 0x4d6070, gradientMap,
    });
    const trim = new THREE.MeshToonMaterial({ color: 0x14161c, gradientMap });
    const emissive = new THREE.MeshToonMaterial({
      color: 0x05070a, emissive: new THREE.Color(this.def.color), emissiveIntensity: 1.1, gradientMap,
    });
    this.flashMats = [metal, armor, trim];
    this.eyeMat = emissive;
    this.baseEyeIntensity = 1.1;

    const bodyGeo = new THREE.IcosahedronGeometry(0.42, 2);
    const body = new THREE.Mesh(bodyGeo, metal);
    body.scale.set(1, 0.78, 1.1);
    this.group.add(body);

    // armour petals
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.5), armor);
      plate.position.set(Math.cos(a) * 0.4, 0.12, Math.sin(a) * 0.4);
      plate.rotation.y = -a;
      plate.rotation.z = 0.28 * (i % 2 ? 1 : -1);
      plate.rotation.x = 0.18;
      this.group.add(plate);
    }
    // lower skirt
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 0.16, 8), trim);
    skirt.position.y = -0.24;
    this.group.add(skirt);

    // eye housing + lens
    const housing = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 12), trim);
    housing.position.set(0, 0.02, -0.36);
    housing.scale.set(1, 0.9, 0.7);
    this.group.add(housing);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), emissive);
    lens.position.set(0, 0.02, -0.47);
    lens.scale.set(1, 1, 0.6);
    this.group.add(lens);
    this.eye = lens;

    // eye glow sprite
    const eyeGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.sprites.glow, color: this.def.color, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    eyeGlow.position.set(0, 0.02, -0.5);
    eyeGlow.scale.setScalar(1.15);
    this.group.add(eyeGlow);
    this.eyeGlow = eyeGlow;

    // rotor arms + blades
    this.rotors = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.62, 6), metal);
      arm.position.set(Math.cos(a) * 0.42, 0.15, Math.sin(a) * 0.42);
      arm.rotation.z = Math.PI / 2;
      arm.rotation.y = -a;
      this.group.add(arm);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.09, 8), trim);
      hub.position.set(Math.cos(a) * 0.68, 0.22, Math.sin(a) * 0.68);
      this.group.add(hub);

      const bladeGroup = new THREE.Group();
      bladeGroup.position.copy(hub.position);
      bladeGroup.position.y += 0.06;
      this.group.add(bladeGroup);
      const bladeMat = new THREE.MeshBasicMaterial({
        color: 0x2a3238, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false,
      });
      for (let b = 0; b < 2; b++) {
        const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.055), bladeMat);
        blade.rotation.y = (b / 2) * Math.PI;
        bladeGroup.add(blade);
      }
      const disc = new THREE.Mesh(
        new THREE.RingGeometry(0.1, 0.3, 20),
        new THREE.MeshBasicMaterial({ color: 0x7f98a8, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.copy(bladeGroup.position);
      this.group.add(disc);
      this.rotors.push({ group: bladeGroup, speed: rand(38, 52) });
    }

    // thruster glow underneath
    for (const dx of [-0.18, 0.18]) {
      const thruster = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 8), trim);
      thruster.position.set(dx, -0.3, 0.15);
      thruster.rotation.x = Math.PI;
      this.group.add(thruster);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.sprites.glow, color: 0x6fd0ff, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      glow.position.set(dx, -0.44, 0.15);
      glow.scale.setScalar(0.55);
      this.group.add(glow);
    }

    // antenna
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 4), trim);
    antenna.position.set(0.22, 0.36, 0.18);
    antenna.rotation.z = -0.25;
    this.group.add(antenna);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), this.eyeMat);
    tip.position.set(0.26, 0.53, 0.18);
    this.group.add(tip);

    if (this.type === 'heavy') {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.6, 0.035, 8, 32),
        new THREE.MeshToonMaterial({
          color: 0x14161c, emissive: new THREE.Color(0xff7a1e), emissiveIntensity: 0.8,
          gradientMap: getComicGradient(),
        }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -0.1;
      this.group.add(ring);
      this.shieldRing = ring;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.14, 0.7), armor);
      plate.position.set(0, 0.34, 0);
      this.group.add(plate);
    }

    this.group.traverse((o) => {
      if (!o.isMesh) return;
      const solid = o.geometry.type === 'IcosahedronGeometry' || o.geometry.type === 'BoxGeometry' || o.geometry.type === 'CylinderGeometry';
      o.castShadow = solid;
      o.receiveShadow = true;
    });
  }

  takeDamage(amount, point, core) {
    if (!this.alive) return { killed: false };
    this.hp -= amount;
    this.hitFlash = 1;
    this.healthBarTimer = 2.5;
    // small physical kick away from the impact
    if (point) {
      const kx = this.group.position.x - point.x;
      const kz = this.group.position.z - point.z;
      const kl = Math.hypot(kx, kz) || 1;
      this.group.position.x += (kx / kl) * 0.06;
      this.group.position.z += (kz / kl) * 0.06;
    }
    if (this.hp <= 0) {
      this.hp = 0;
      return { killed: true, overkill: -this.hp };
    }
    return { killed: false };
  }

  updateHitSpheres() {
    this.group.updateMatrixWorld();
    this.center.setFromMatrixPosition(this.group.matrixWorld);
    this.center.y += 0.02 * this.def.scale;
    // eye / weak point sits in front of the chassis (local -Z)
    this.core.x = this.center.x - Math.sin(this.group.rotation.y) * 0.44 * this.def.scale;
    this.core.z = this.center.z - Math.cos(this.group.rotation.y) * 0.44 * this.def.scale;
    this.core.y = this.center.y + 0.02 * this.def.scale;
  }

  startDeath() {
    this.alive = false;
    this.dying = true;
    this.deathTimer = 0.7;
    this.eyeMat.emissiveIntensity = 0;
    this.eyeGlow.material.opacity = 0;
  }

  destroy() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh || o.isSprite) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      }
    });
  }

  update(dt, player, manager, active) {
    this.time += dt;

    if (this.dying) {
      this.deathTimer -= dt;
      this.group.position.y -= dt * 5.5;
      this.group.rotation.z += dt * 3;
      this.group.scale.multiplyScalar(1 - dt * 1.2);
      return 'dying';
    }
    if (!this.alive) return false;

    // handle spawn descent
    if (this.state === 'spawn') {
      this.spawnTimer += dt;
      const t = clamp(this.spawnTimer / this.spawnDuration, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      this.group.position.y = this.spawnTargetY + (1 - ease) * 11;
      if (t >= 1) this.state = 'active';
      this.group.rotation.y = Math.sin(this.time * 2) * 0.4;
      this.updateHitSpheres();
      return true;
    }

    const p = player.position;
    const targetY = this.hover + Math.sin(this.time * 1.6 + this.orbitPhase) * 0.22;
    this.orbitPhase += dt * 0.5 * this.orbitDir;

    // steering
    const dx = p.x - this.group.position.x;
    const dz = p.z - this.group.position.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const toX = dx / dist;
    const toZ = dz / dist;
    const orbitX = -toZ * this.orbitDir;
    const orbitZ = toX * this.orbitDir;

    const rangeError = dist - this.def.preferredRange;
    const radial = clamp(rangeError * 0.34, -1, 1);
    const strafe = Math.sin(this.time * 0.85 + this.orbitPhase) * 0.85;
    let wishX = toX * radial + orbitX * strafe;
    let wishZ = toZ * radial + orbitZ * strafe;
    const wl = Math.hypot(wishX, wishZ);
    if (wl > 0.001) {
      wishX /= wl;
      wishZ /= wl;
    }

    // separation from other drones
    for (const other of manager.enemies) {
      if (other === this || !other.alive) continue;
      const ox = this.group.position.x - other.group.position.x;
      const oz = this.group.position.z - other.group.position.z;
      const od = Math.hypot(ox, oz);
      const minD = (this.radius + other.radius) * 2.2;
      if (od > 0.001 && od < minD) {
        wishX += (ox / od) * (1 - od / minD) * 1.7;
        wishZ += (oz / od) * (1 - od / minD) * 1.7;
      }
    }

    // obstacle avoidance (only obstacles tall enough to matter at hover height)
    const nx = this.group.position.x + wishX * this.def.speed * dt;
    const nz = this.group.position.z + wishZ * this.def.speed * dt;
    const limit = (manager.level.half ?? 48) - 3.5;
    let px = clamp(nx, -limit, limit);
    let pz = clamp(nz, -limit, limit);
    for (const c of manager.level.colliders) {
      if (c.maxY < this.group.position.y - 0.6) continue; // below the drone
      if (c.minY > this.group.position.y + 0.8) continue; // roof / catwalk overhead
      const cx = clamp(px, c.minX, c.maxX);
      const cz = clamp(pz, c.minZ, c.maxZ);
      const ddx = px - cx;
      const ddz = pz - cz;
      const rr = this.radius;
      if (ddx * ddx + ddz * ddz < rr * rr) {
        const d = Math.hypot(ddx, ddz) || 0.001;
        px = cx + (ddx / d) * rr;
        pz = cz + (ddz / d) * rr;
      }
    }

    const desiredVy = clamp((targetY - this.group.position.y) * 3, -3, 3);
    this.group.position.x += (px - this.group.position.x) * Math.min(1, dt * 6);
    this.group.position.z += (pz - this.group.position.z) * Math.min(1, dt * 6);
    this.group.position.y += desiredVy * dt;

    // facing
    const desiredYaw = Math.atan2(-dx, -dz);
    let yawDiff = desiredYaw - this.group.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.group.rotation.y += yawDiff * Math.min(1, dt * 3.5);
    this.group.rotation.z = THREE.MathUtils.damp(this.group.rotation.z, -yawDiff * 0.25, 5, dt);
    this.group.rotation.x = THREE.MathUtils.damp(this.group.rotation.x, -0.06 + Math.sin(this.time * 2) * 0.02, 5, dt);

    // rotors
    for (const r of this.rotors) r.group.rotation.y += r.speed * dt;

    // hit flash
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 5);
      const f = this.hitFlash;
      for (const m of this.flashMats) {
        m.emissive.setRGB(f * 0.95, f * 0.8, f * 0.6);
        m.emissiveIntensity = 0.9;
      }
    } else {
      for (const m of this.flashMats) m.emissiveIntensity = 0;
    }

    // eye pulse + aim charge
    const charge = this.charging ? clamp(1 - this.chargeTimer / 0.45, 0, 1) : 0;
    this.eyeMat.emissiveIntensity = this.baseEyeIntensity + charge * 3.2 + Math.sin(this.time * 6) * 0.18;
    this.eyeGlow.material.opacity = 0.6 + charge * 0.4;
    this.eyeGlow.scale.setScalar(1.05 + charge * 0.7);

    this.updateHitSpheres();

    // firing
    if (active) {
      const distToPlayer = this.group.position.distanceTo(player.camera.position);

      if (this.charging) {
        this.chargeTimer -= dt;
        if (this.chargeTimer <= 0) {
          this.charging = false;
          manager.fireProjectile(this, player);
          this.burstLeft = this.def.burst - 1;
          this.burstTimer = 0.17;
          this.fireTimer = this.def.fireInterval * rand(0.85, 1.2);
        }
      } else if (this.burstLeft > 0) {
        this.burstTimer -= dt;
        if (this.burstTimer <= 0) {
          manager.fireProjectile(this, player);
          this.burstLeft--;
          this.burstTimer = 0.17;
        }
      } else {
        this.fireTimer -= dt;
        if (this.fireTimer <= 0 && distToPlayer < 46) {
          if (manager.hasLineOfSight(this.core, player.camera.position)) {
            this.charging = true;
            this.chargeTimer = 0.45;
            this.audio?.enemyCharge?.(this.core, player.camera);
          } else {
            this.fireTimer = 0.3;
          }
        }
      }
    }

    return true;
  }
}

/* ------------------------------------------------------------------ manager */

export class EnemyManager {
  constructor(scene, level, materials, sprites, effects, audio) {
    this.scene = scene;
    this.level = level;
    this.materials = materials;
    this.sprites = sprites;
    this.effects = effects;
    this.audio = audio;
    this.enemies = [];
    this.projectiles = [];
    this.time = 0;
    this.raycaster = new THREE.Raycaster();
    this._dir = new THREE.Vector3();
    this._origin = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._prev = new THREE.Vector3();

    this.projectileGeo = new THREE.SphereGeometry(0.075, 10, 8);
    this.projectileMat = new THREE.MeshBasicMaterial({ color: 0xff6a3a, toneMapped: false });
    this.projectileGlowMat = new THREE.SpriteMaterial({
      map: sprites.glow, color: 0xff6030, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });

    for (let i = 0; i < 44; i++) {
      const group = new THREE.Group();
      const core = new THREE.Mesh(this.projectileGeo, this.projectileMat);
      group.add(core);
      const glowMat = this.projectileGlowMat.clone();
      const glow = new THREE.Sprite(glowMat);
      glow.scale.setScalar(1.1);
      group.add(glow);
      const trailMat = new THREE.MeshBasicMaterial({
        color: 0xff5a2a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const trail = new THREE.Mesh(this.tracerCylinderGeo(), trailMat);
      trail.position.z = 0.7;
      group.add(trail);
      group.visible = false;
      scene.add(group);
      this.projectiles.push({
        group, core, glow, glowMat, trail, mat: trailMat,
        active: false, velocity: new THREE.Vector3(), life: 0, damage: 8, owner: null,
      });
    }
    this.projCursor = 0;
  }

  tracerCylinderGeo() {
    // length runs along -Z from 0 to -1.4
    const geo = new THREE.CylinderGeometry(0.022, 0.05, 1.4, 6, 1, true);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 0.7);
    return geo;
  }

  reset() {
    for (const e of this.enemies) e.destroy();
    this.enemies.length = 0;
    for (const p of this.projectiles) {
      p.active = false;
      p.group.visible = false;
    }
  }

  spawn(type, position, hpScale = 1) {
    const drone = new Drone(type, this.scene, this.materials, this.sprites, position, hpScale, this.audio);
    drone.spawnTargetY = position.y + drone.hover;
    this.enemies.push(drone);
    return drone;
  }

  get aliveCount() {
    return this.enemies.reduce((n, e) => n + (e.alive ? 1 : 0), 0);
  }

  /* ---------------------------------------------------------- hit detection */

  raycast(origin, dir, maxDist) {
    let best = null;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const coreT = raySphere(
        origin.x, origin.y, origin.z, dir.x, dir.y, dir.z,
        e.core.x, e.core.y, e.core.z, e.coreRadius,
      );
      const bodyT = raySphere(
        origin.x, origin.y, origin.z, dir.x, dir.y, dir.z,
        e.center.x, e.center.y, e.center.z, e.radius,
      );
      let t = -1;
      let core = false;
      if (coreT > 0 && (bodyT < 0 || coreT <= bodyT)) { t = coreT; core = true; }
      else if (bodyT > 0) t = bodyT;
      if (t > 0 && t < maxDist && (!best || t < best.distance)) {
        best = { enemy: e, distance: t, core };
      }
    }
    return best;
  }

  hasLineOfSight(origin, target) {
    this._dir.copy(target).sub(origin);
    const dist = this._dir.length();
    if (dist < 0.01) return true;
    this._dir.divideScalar(dist);
    this.raycaster.set(origin, this._dir);
    this.raycaster.far = dist - 0.4;
    const hits = this.raycaster.intersectObjects(this.level.shootables, false);
    return hits.length === 0;
  }

  /* ---------------------------------------------------------------- firing */

  fireProjectile(enemy, player) {
    const p = this.projectiles[this.projCursor];
    this.projCursor = (this.projCursor + 1) % this.projectiles.length;

    this._origin.copy(enemy.core);
    // slight lead / inaccuracy
    this._target.copy(player.position);
    this._target.y += 1.15;
    const dist = this._origin.distanceTo(this._target);
    const travel = dist / enemy.def.projectileSpeed;
    this._target.addScaledVector(player.velocity, travel * 0.55);
    this._target.x += rand(-0.28, 0.28);
    this._target.y += rand(-0.2, 0.2);
    this._target.z += rand(-0.28, 0.28);

    p.velocity.copy(this._target).sub(this._origin).normalize().multiplyScalar(enemy.def.projectileSpeed);
    p.active = true;
    p.group.visible = true;
    p.group.position.copy(this._origin);
    p.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), p.velocity.clone().normalize());
    p.life = 4.5;
    p.damage = enemy.def.damage;
    p.owner = enemy;
    p.whizzed = false;
    p.mat.opacity = 0.6;
    this.effects.sparkBurst(this._origin, this._dir.copy(p.velocity).normalize(), 8, {
      color: 0xff8050, speed: 5, size: 2.4, life: 0.16, spread: 0.7, gravity: 0,
    });
    this.audio?.enemyShot(this._origin, player.camera);
  }

  /* --------------------------------------------------------------- update */

  update(dt, player, active) {
    this.time += dt;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const status = e.update(dt, player, this, active);
      if (status === 'dead' || (e.dying && e.deathTimer <= 0)) {
        e.destroy();
        this.enemies.splice(i, 1);
      }
    }

    // projectiles
    for (const p of this.projectiles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.group.visible = false;
        continue;
      }
      this._prev.copy(p.group.position);
      p.group.position.addScaledVector(p.velocity, dt);
      const pos = p.group.position;

      // near miss
      if (!p.whizzed && pos.distanceTo(player.camera.position) < 2.4) {
        p.whizzed = true;
        this.audio?.whizz(pos, player.camera);
      }

      // player collision (capsule approximated by two spheres)
      if (player.alive) {
        const hitHead = pos.distanceToSquared(this._target.set(player.position.x, player.position.y + 1.55, player.position.z)) < 0.42 * 0.42;
        const hitBody = pos.distanceToSquared(this._target.set(player.position.x, player.position.y + 1.0, player.position.z)) < 0.45 * 0.45;
        const hitLegs = pos.distanceToSquared(this._target.set(player.position.x, player.position.y + 0.45, player.position.z)) < 0.4 * 0.4;
        if (hitHead || hitBody || hitLegs) {
          player.takeDamage(p.damage, pos);
          this.effects.impact(pos, p.velocity.clone().normalize().negate(), 'metal', player.camera);
          p.active = false;
          p.group.visible = false;
          continue;
        }
      }

      // world collision
      if (pos.y < 0.06) {
        this.effects.impact(pos, new THREE.Vector3(0, 1, 0), 'concrete', player.camera);
        p.active = false;
        p.group.visible = false;
        continue;
      }
      let hitWorld = false;
      for (const c of this.level.colliders) {
        if (pos.x > c.minX && pos.x < c.maxX && pos.z > c.minZ && pos.z < c.maxZ &&
            pos.y > c.minY && pos.y < c.maxY) {
          hitWorld = true;
          break;
        }
      }
      if (hitWorld) {
        this.effects.impact(this._prev.clone(), p.velocity.clone().normalize().negate(), 'concrete', player.camera);
        p.active = false;
        p.group.visible = false;
        continue;
      }

      // trail flicker
      p.mat.opacity = 0.35 + Math.random() * 0.3;
      p.glowMat.opacity = 0.7 + Math.random() * 0.2;
    }
  }
}
