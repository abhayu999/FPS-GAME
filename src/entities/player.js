import * as THREE from 'three';

const GRAVITY = 22;
const STEP_HEIGHT = 0.46;
const RADIUS = 0.4;
const STAND_HEIGHT = 1.72;
const CROUCH_HEIGHT = 1.12;
const JUMP_SPEED = 6.4;
const WALK_SPEED = 5.6;
const SPRINT_SPEED = 8.8;
const CROUCH_SPEED = 2.9;
const ADS_SPEED = 3.4;

const clamp = THREE.MathUtils.clamp;
const damp = (current, target, lambda, dt) => current + (target - current) * (1 - Math.exp(-lambda * dt));

export class Player {
  constructor(camera, level) {
    this.camera = camera;
    this.level = level;
    this.halfLimit = (level?.half ?? 32) - 1.6;
    this.spawn = new THREE.Vector3(0, 0, (level?.half ?? 32) - 12);

    this.position = new THREE.Vector3().copy(this.spawn);
    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI * 0.02;
    this.pitch = -0.02;

    this.height = STAND_HEIGHT;
    this.eyeHeight = STAND_HEIGHT;
    this.crouching = false;
    this.grounded = true;
    this.ads = false;
    this.sprinting = false;
    this.health = 100;
    this.maxHealth = 100;
    this.alive = true;
    this.lastDamage = -99;
    this.deathTime = 0;

    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilVelPitch = 0;
    this.recoilVelYaw = 0;

    this.shake = 0;
    this.shakeTime = 0;
    this.landDip = 0;
    this.landVel = 0;

    this.bobPhase = 0;
    this.bobOffset = new THREE.Vector3();
    this.moveSpeedNorm = 0;
    this.strafeLean = 0;
    this.swayX = 0;
    this.swayY = 0;

    this.stepAccumulator = 0;
    this.onFootstep = null;
    this.onDamage = null;

    this.time = 0;
    this._tmpDir = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._supportY = 0;
    this._wasGrounded = true;
  }

  setLevel(level) {
    this.level = level;
    this.halfLimit = (level?.half ?? 32) - 1.6;
    const spawns = level?.playerSpawns;
    if (spawns?.length) this.spawn.copy(spawns[Math.floor(Math.random() * spawns.length)]);
  }

  teleport(pos) {
    if (pos) this.spawn.copy(pos);
    this.position.copy(this.spawn);
    this.position.y = 0;
    this.velocity.set(0, 0, 0);
    this.grounded = true;
  }

  reset() {
    this.position.copy(this.spawn);
    this.velocity.set(0, 0, 0);
    this.yaw = Math.PI * 0.02;
    this.pitch = -0.02;
    this.health = this.maxHealth;
    this.alive = true;
    this.lastDamage = -99;
    this.recoilPitch = this.recoilYaw = this.recoilVelPitch = this.recoilVelYaw = 0;
    this.shake = 0;
    this.crouching = false;
    this.ads = false;
    this.grounded = true;
    this.landDip = 0;
    this.landVel = 0;
  }

  /* ---------------------------------------------------------------- input */

  look(dx, dy, sensitivity) {
    if (!this.alive) return;
    const s = 0.0021 * sensitivity;
    this.yaw -= dx * s;
    this.pitch -= dy * s;
    this.pitch = clamp(this.pitch, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02);
    // weapon sway follows fast mouse movement
    this.swayX = clamp(this.swayX + dx * 0.00035, -0.03, 0.03);
    this.swayY = clamp(this.swayY + dy * 0.00035, -0.03, 0.03);
  }

  addRecoil(pitchKick, yawKick) {
    this.recoilVelPitch += pitchKick;
    this.recoilVelYaw += yawKick;
  }

  addShake(amount) {
    this.shake = Math.min(1.6, this.shake + amount);
  }

  takeDamage(amount, fromPosition) {
    if (!this.alive) return;
    this.health = Math.max(0, this.health - amount);
    this.lastDamage = this.time;
    this.addShake(0.5 + amount * 0.025);
    if (this.onDamage) this.onDamage(amount, fromPosition);
    if (this.health <= 0) {
      this.alive = false;
      this.deathTime = 0;
    }
  }

  /* -------------------------------------------------------------- movement */

  isBlocked(x, z, feetY, headY) {
    for (const c of this.level.colliders) {
      if (c.maxY <= feetY + STEP_HEIGHT) continue; // low enough to step up onto
      if (c.minY >= headY) continue;
      const nx = clamp(x, c.minX, c.maxX);
      const nz = clamp(z, c.minZ, c.maxZ);
      const dx = x - nx;
      const dz = z - nz;
      if (dx * dx + dz * dz < RADIUS * RADIUS) return c;
    }
    return null;
  }

  groundHeightAt(x, z, feetY) {
    let support = 0;
    for (const c of this.level.colliders) {
      if (c.maxY > feetY + STEP_HEIGHT) continue;
      if (x > c.minX - RADIUS * 0.7 && x < c.maxX + RADIUS * 0.7 &&
          z > c.minZ - RADIUS * 0.7 && z < c.maxZ + RADIUS * 0.7) {
        if (c.maxY > support) support = c.maxY;
      }
    }
    return support;
  }

  update(dt, input, active) {
    this.time += dt;

    if (!this.alive) {
      this.deathTime += dt;
      // crumple
      this.eyeHeight = damp(this.eyeHeight, 0.35, 4, dt);
      this.pitch = damp(this.pitch, -0.5, 3, dt);
      this.shake = damp(this.shake, 0, 3, dt);
      this.updateCamera(dt);
      return;
    }

    if (!active) {
      this.updateCamera(dt);
      return;
    }

    const forward = this._tmpDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = this._tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    let ix = 0;
    let iz = 0;
    if (input.forward) iz += 1;
    if (input.back) iz -= 1;
    if (input.right) ix += 1;
    if (input.left) ix -= 1;
    const inputLen = Math.hypot(ix, iz) || 1;
    ix /= inputLen;
    iz /= inputLen;

    this.crouching = input.crouch;
    this.ads = input.ads && !this.sprinting;
    const wantsSprint = input.sprint && iz > 0.2 && !this.crouching && !input.ads;
    this.sprinting = wantsSprint;

    let speed = this.crouching ? CROUCH_SPEED : this.sprinting ? SPRINT_SPEED : this.ads ? ADS_SPEED : WALK_SPEED;
    const wishX = (forward.x * iz + right.x * ix) * speed;
    const wishZ = (forward.z * iz + right.z * ix) * speed;

    const accel = this.grounded ? 48 : 10;
    this.velocity.x = damp(this.velocity.x, wishX, accel, dt);
    this.velocity.z = damp(this.velocity.z, wishZ, accel, dt);
    if (this.grounded && inputLen > 0) {
      // extra ground friction so stopping is snappy
      this.velocity.x = damp(this.velocity.x, wishX, 12, dt);
      this.velocity.z = damp(this.velocity.z, wishZ, 12, dt);
    }

    // crouch / stand with clearance check
    const targetHeight = this.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
    const wouldHit = this.crouching ? false : this.isBlocked(this.position.x, this.position.z, this.position.y, this.position.y + STAND_HEIGHT);
    if (!wouldHit) {
      this.height = damp(this.height, targetHeight, 14, dt);
      this.eyeHeight = damp(this.eyeHeight, targetHeight, 14, dt);
    } else {
      this.eyeHeight = damp(this.eyeHeight, CROUCH_HEIGHT, 14, dt);
    }

    // jump
    if (input.jump && this.grounded) {
      this.velocity.y = JUMP_SPEED;
      this.grounded = false;
      this.landVel = 0;
    }

    // vertical integration
    this.velocity.y -= GRAVITY * dt;
    let nextY = this.position.y + this.velocity.y * dt;
    const supportY = this.groundHeightAt(this.position.x, this.position.z, this.position.y);
    if (nextY <= supportY) {
      if (!this._wasGrounded && this.velocity.y < -3) {
        this.landVel = clamp(-this.velocity.y * 0.012, 0, 0.14);
      }
      nextY = supportY;
      this.velocity.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }
    this.position.y = nextY;

    // horizontal movement with axis separation
    const headY = this.position.y + this.eyeHeight;
    const dx = this.velocity.x * dt;
    const dz = this.velocity.z * dt;

    let nx = this.position.x + dx;
    let nz = this.position.z;
    for (let i = 0; i < 4; i++) {
      const hit = this.isBlocked(nx, nz, this.position.y, headY);
      if (!hit) break;
      if (dx > 0) nx = Math.min(nx, hit.minX - RADIUS);
      else if (dx < 0) nx = Math.max(nx, hit.maxX + RADIUS);
      else break;
      this.velocity.x *= 0.1;
    }
    this.position.x = clamp(nx, -this.halfLimit, this.halfLimit);

    nz = this.position.z + dz;
    for (let i = 0; i < 4; i++) {
      const hit = this.isBlocked(this.position.x, nz, this.position.y, headY);
      if (!hit) break;
      if (dz > 0) nz = Math.min(nz, hit.minZ - RADIUS);
      else if (dz < 0) nz = Math.max(nz, hit.maxZ + RADIUS);
      else break;
      this.velocity.z *= 0.1;
    }
    this.position.z = clamp(nz, -this.halfLimit, this.halfLimit);

    // footsteps
    const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.moveSpeedNorm = clamp(horizontalSpeed / SPRINT_SPEED, 0, 1);
    this.stepAccumulator += horizontalSpeed * dt;
    if (this.grounded && this.stepAccumulator > (this.sprinting ? 2.0 : 1.45)) {
      this.stepAccumulator = 0;
      if (this.onFootstep) this.onFootstep(this.sprinting, this.crouching);
    }

    // bob
    if (this.grounded) this.bobPhase += dt * (this.sprinting ? 13.5 : 9.5) * (0.4 + this.moveSpeedNorm);
    const bobAmp = this.ads ? 0.008 : this.crouching ? 0.012 : 0.032;
    this.bobOffset.x = Math.cos(this.bobPhase * 0.5) * bobAmp * this.moveSpeedNorm * 1.4;
    this.bobOffset.y = Math.abs(Math.sin(this.bobPhase * 0.5)) * bobAmp * 2 * this.moveSpeedNorm;

    // strafe lean
    const localStrafe = this.velocity.x * right.x + this.velocity.z * right.z;
    this.strafeLean = damp(this.strafeLean, -localStrafe * 0.008, 6, dt);

    // landing dip spring
    this.landVel += (-this.landDip * 120 - this.landVel * 16) * dt;
    this.landDip += this.landVel * dt;

    // recoil spring back
    this.recoilVelPitch += (-this.recoilPitch * 140 - this.recoilVelPitch * 15) * dt;
    this.recoilVelYaw += (-this.recoilYaw * 140 - this.recoilVelYaw * 15) * dt;
    this.recoilPitch += this.recoilVelPitch * dt;
    this.recoilYaw += this.recoilVelYaw * dt;

    // shake decay
    this.shake = damp(this.shake, 0, 7, dt);
    this.shakeTime += dt;

    // weapon sway relax
    this.swayX = damp(this.swayX, 0, 7, dt);
    this.swayY = damp(this.swayY, 0, 7, dt);

    // health regen after 7 seconds without damage
    if (this.time - this.lastDamage > 7 && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + 7.5 * dt);
    }

    this._wasGrounded = this.grounded;
    this.updateCamera(dt);
  }

  updateCamera(dt) {
    const shakeX = this.shake * Math.sin(this.shakeTime * 61.0) * 0.022;
    const shakeY = this.shake * Math.sin(this.shakeTime * 47.0 + 1.3) * 0.018;
    const shakeRoll = this.shake * Math.sin(this.shakeTime * 39.0 + 2.1) * 0.03;

    const cam = this.camera;
    cam.position.set(
      this.position.x + this.bobOffset.x * 0.6,
      this.position.y + this.eyeHeight + this.bobOffset.y - this.landDip,
      this.position.z,
    );
    cam.rotation.set(
      this.pitch + this.recoilPitch + shakeY,
      this.yaw + this.recoilYaw + shakeX,
      this.strafeLean + shakeRoll,
      'YXZ',
    );
  }

  getEyePosition(target) {
    return target.copy(this.camera.position);
  }

  getViewDirection(target) {
    return target.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
  }

  get isMoving() {
    return Math.hypot(this.velocity.x, this.velocity.z) > 0.8;
  }
}

