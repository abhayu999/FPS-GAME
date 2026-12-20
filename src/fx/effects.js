import * as THREE from 'three';
import { getComicGradient } from '../gfx/textures.js';

const rand = (a, b) => a + Math.random() * (b - a);

/* ---------------------------------------------------------------- sparks */

class SparkSystem {
  constructor(scene, capacity = 900) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.cursor = 0;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setDrawRange(0, capacity);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {},
      vertexShader: /* glsl */`
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (320.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */`
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.02, d) * vAlpha;
          gl_FragColor = vec4(vColor * (0.7 + (0.5 - d) * 1.6), a);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);
    this.geo = geo;
  }

  spawn(x, y, z, vx, vy, vz, life, size, color, gravity = 9, drag = 1.2) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = color.r;
    this.col[i * 3 + 1] = color.g;
    this.col[i * 3 + 2] = color.b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.alpha[i] = 1;
    this.gravity[i] = gravity;
    this.drag[i] = drag;
  }

  update(dt) {
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) {
        if (this.alpha[i] !== 0) this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.gravity[i] * dt;
      this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02) {
        this.pos[i * 3 + 1] = 0.02;
        this.vel[i * 3 + 1] *= -0.32;
        this.vel[i * 3] *= 0.6;
        this.vel[i * 3 + 2] *= 0.6;
      }
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      this.alpha[i] = Math.min(1, t * 1.8);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.alpha.fill(0);
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

/* ----------------------------------------------------------------- effects */

export class Effects {
  constructor(scene, camera, materials, sprites, audio) {
    this.scene = scene;
    this.camera = camera;
    this.materials = materials;
    this.sprites = sprites;
    this.audio = audio;

    this.sparks = new SparkSystem(scene, 1100);
    this.time = 0;

    // smoke sprites
    this.smokePool = [];
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.SpriteMaterial({
        map: sprites.smoke,
        transparent: true,
        depthWrite: false,
        opacity: 0,
        color: 0xbdb6ab,
        sizeAttenuation: true,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 3;
      scene.add(sprite);
      this.smokePool.push({
        sprite, mat, life: 0, maxLife: 1, vel: new THREE.Vector3(),
        startScale: 1, endScale: 2, startOpacity: 0.4, rise: 0.4,
      });
    }
    this.smokeCursor = 0;

    // decals
    this.decalMat = new THREE.MeshBasicMaterial({
      map: sprites.hole,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      color: 0xffffff,
    });
    this.decalPool = [];
    const decalGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 110; i++) {
      const m = new THREE.Mesh(decalGeo, this.decalMat);
      m.visible = false;
      m.renderOrder = 2;
      scene.add(m);
      this.decalPool.push(m);
    }
    this.decalCursor = 0;

    // tracers
    this.tracerGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    this.tracerGeo.translate(0, 0.5, 0);
    this.tracers = [];
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0, maxLife: 0.07 });
    }
    this.tracerCursor = 0;
    this._up = new THREE.Vector3(0, 1, 0);
    this._dir = new THREE.Vector3();
    this._quat = new THREE.Quaternion();

    // explosion rings
    this.rings = [];
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.sprites.ring, transparent: true, opacity: 0, color: 0xffc58a,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.visible = false;
      mesh.renderOrder = 6;
      scene.add(mesh);
      this.rings.push({ mesh, mat, life: 0, maxLife: 0.5 });
    }
    this.ringCursor = 0;

    // muzzle + explosion flash lights
    this.flashLights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffc07a, 0, 26, 2);
      scene.add(l);
      this.flashLights.push({ light: l, life: 0, maxLife: 0.09, peak: 0 });
    }
    this.flashCursor = 0;

    // debris
    this.debris = [];
    const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 34; i++) {
      const mat = (i % 3 === 0 ? materials.rust : i % 3 === 1 ? materials.metal : materials.painted).clone();
      const mesh = new THREE.Mesh(debrisGeo, mat);
      mesh.visible = false;
      mesh.castShadow = false;
      scene.add(mesh);
      this.debris.push({
        mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, maxLife: 3, size: 0.1,
      });
    }
    this.debrisCursor = 0;

    // shell casings
    this.shells = [];
    const shellGeo = new THREE.CylinderGeometry(0.008, 0.0095, 0.045, 7);
    const shellMat = new THREE.MeshToonMaterial({ color: 0xd8b25e, gradientMap: getComicGradient() });
    for (let i = 0; i < 20; i++) {
      const mesh = new THREE.Mesh(shellGeo, shellMat);
      mesh.visible = false;
      mesh.castShadow = false;
      scene.add(mesh);
      this.shells.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, grounded: false });
    }
    this.shellCursor = 0;

    // muzzle flash billboard
    this.muzzleSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sprites.flash, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, depthTest: false, color: 0xffd9a8,
    }));
    this.muzzleSprite.visible = false;
    this.muzzleSprite.renderOrder = 8;
    scene.add(this.muzzleSprite);
    this.muzzleTimer = 0;

    this._color = new THREE.Color();
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
  }

  /* ------------------------------------------------------------------ smoke */

  smoke(position, opts = {}) {
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokePool.length;
    const {
      scale = 0.7, endScale = 2.4, life = 1.4, opacity = 0.34, color = 0xb9b2a6, rise = 0.5,
      vel = null,
    } = opts;
    p.sprite.visible = true;
    p.sprite.position.copy(position);
    p.sprite.scale.setScalar(scale);
    p.mat.opacity = opacity;
    p.mat.color.setHex(color);
    p.mat.rotation = Math.random() * Math.PI * 2;
    p.life = life;
    p.maxLife = life;
    p.startScale = scale;
    p.endScale = endScale;
    p.startOpacity = opacity;
    p.rise = rise;
    p.vel.set(vel?.x ?? rand(-0.25, 0.25), vel?.y ?? rise, vel?.z ?? rand(-0.25, 0.25));
  }

  /* ------------------------------------------------------------------ spark */

  sparkBurst(position, normal, count = 14, opts = {}) {
    const {
      color = 0xffc06a, speed = 7, size = 2.2, life = 0.5, spread = 1.6, gravity = 11,
    } = opts;
    this._color.setHex(color);
    for (let i = 0; i < count; i++) {
      const vx = (normal.x + rand(-spread, spread)) * speed * rand(0.2, 1);
      const vy = (normal.y + rand(-spread, spread)) * speed * rand(0.2, 1);
      const vz = (normal.z + rand(-spread, spread)) * speed * rand(0.2, 1);
      this.sparks.spawn(
        position.x, position.y, position.z,
        vx, vy, vz,
        life * rand(0.5, 1.4), size * rand(0.6, 1.6), this._color, gravity, 1.6,
      );
    }
  }

  /* ----------------------------------------------------------------- impact */

  impact(point, normal, kind = 'concrete', camera, decal = true) {
    this.audio?.impact(kind, point, camera);

    if (kind === 'metal') {
      this.sparkBurst(point, normal, 18, { color: 0xffb25a, speed: 9, size: 2.4, life: 0.45, spread: 1.4 });
      this.sparkBurst(point, normal, 5, { color: 0xfff0c0, speed: 5, size: 3.6, life: 0.14, spread: 0.7, gravity: 2 });
      this.smoke(point, { scale: 0.25, endScale: 0.9, life: 0.7, opacity: 0.14, color: 0x8f8b82, rise: 0.8 });
    } else {
      this.sparkBurst(point, normal, 8, { color: 0xffa952, speed: 6, size: 1.8, life: 0.35, spread: 1.7, gravity: 14 });
      this.smoke(point, { scale: 0.3, endScale: 1.15, life: 1.05, opacity: 0.34, color: 0xb3ab9e, rise: 0.55 });
      this.smoke(point, { scale: 0.2, endScale: 0.9, life: 0.8, opacity: 0.28, color: 0x9c9488, rise: 0.8, vel: { x: -normal.x * 0.4, y: 0.7, z: -normal.z * 0.4 } });
    }
    if (decal) this.addDecal(point, normal, kind === 'metal' ? 0.1 : 0.16);
  }

  addDecal(point, normal, size = 0.15) {
    const m = this.decalPool[this.decalCursor];
    this.decalCursor = (this.decalCursor + 1) % this.decalPool.length;
    m.visible = true;
    m.position.copy(point).addScaledVector(normal, 0.008);
    this._quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    m.quaternion.copy(this._quat);
    m.rotateZ(Math.random() * Math.PI * 2);
    m.scale.setScalar(size * rand(0.8, 1.2));
  }

  /* --------------------------------------------------------------- tracers */

  tracer(from, to, color = 0xffd9a0, width = 0.014) {
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;
    this._dir.copy(to).sub(from);
    const len = this._dir.length();
    if (len < 0.1) return;
    this._dir.normalize();
    t.mesh.visible = true;
    t.mesh.position.copy(from);
    t.mesh.quaternion.setFromUnitVectors(this._up, this._dir);
    t.mesh.scale.set(width, len, width);
    t.mat.color.setHex(color);
    t.mat.opacity = 0.85;
    t.life = t.maxLife;
  }

  enemyBoltTrail(from, to, color = 0xff5a3c) {
    this.tracer(from, to, color, 0.028);
  }

  muzzleFlash(worldPosition, direction) {
    // world light + flash sprite
    const l = this.flashLights[this.flashCursor];
    this.flashCursor = (this.flashCursor + 1) % this.flashLights.length;
    l.light.position.copy(worldPosition).addScaledVector(direction, 0.25);
    l.light.intensity = 34;
    l.light.color.setHex(0xffbf7a);
    l.life = 0.075;
    l.maxLife = 0.075;
    l.peak = 34;

    this.muzzleSprite.visible = true;
    this.muzzleSprite.position.copy(worldPosition).addScaledVector(direction, 0.08);
    this.muzzleSprite.material.opacity = 0.95;
    this.muzzleSprite.scale.setScalar(rand(0.32, 0.46));
    this.muzzleSprite.material.rotation = Math.random() * Math.PI * 2;
    this.muzzleTimer = 0.055;

    this.sparkBurst(worldPosition, direction, 4, { color: 0xffd39a, speed: 5, size: 2.6, life: 0.09, spread: 0.5, gravity: 1 });
    this.smoke(worldPosition, {
      scale: 0.12, endScale: 0.7, life: 0.55, opacity: 0.18, color: 0xb8afa0, rise: 0.3,
      vel: { x: direction.x * 1.1, y: 0.5, z: direction.z * 1.1 },
    });
  }

  /* ------------------------------------------------------------------ shells */

  ejectShell(camera) {
    const s = this.shells[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shells.length;
    s.mesh.visible = true;
    s.mesh.position.copy(camera.position);
    // offset to the right / below the muzzle in camera space
    this._v1.set(0.16, -0.1, -0.38).applyMatrix4(camera.matrixWorld);
    s.mesh.position.copy(this._v1);
    this._v2.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this._v3.set(0, 1, 0).applyQuaternion(camera.quaternion);
    s.vel.copy(this._v2).multiplyScalar(rand(1.4, 2.6)).addScaledVector(this._v3, rand(1.0, 2.0));
    s.spin.set(rand(-22, 22), rand(-22, 22), rand(-22, 22));
    s.life = 2.8;
    s.grounded = false;
  }

  /* -------------------------------------------------------------- explosions */

  explosion(position, scale = 1, camera = null) {
    this.audio?.explosion(position, camera, scale);
    this.sparkBurst(position, this._v1.set(0, 1, 0), Math.round(38 * scale), {
      color: 0xffa347, speed: 13 * scale, size: 2.8, life: 0.7, spread: 1.1, gravity: 12,
    });
    this.sparkBurst(position, this._v1, 14, { color: 0xfff2c4, speed: 7 * scale, size: 4.4, life: 0.22, spread: 1.2, gravity: 3 });
    for (let i = 0; i < 5 * scale; i++) {
      this.smoke(position, {
        scale: 0.8 * scale, endScale: 3.6 * scale, life: rand(1.4, 2.6), opacity: 0.4,
        color: i % 2 ? 0x504a44 : 0x8a7f72, rise: rand(0.6, 1.6),
      });
    }
    // fireball flash
    this.muzzleSprite.position.copy(position);
    this.muzzleSprite.visible = true;
    this.muzzleSprite.material.opacity = 0.95;
    this.muzzleSprite.scale.setScalar(2.2 * scale);
    this.muzzleSprite.material.color.setHex(0xff9a4c);
    this.muzzleTimer = 0.14;

    const ring = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    ring.mesh.visible = true;
    ring.mesh.position.copy(position);
    ring.mesh.quaternion.copy(this.camera.quaternion);
    ring.mesh.scale.setScalar(0.6 * scale);
    ring.mat.opacity = 0.9;
    ring.life = 0.42;
    ring.maxLife = 0.42;

    const l = this.flashLights[this.flashCursor];
    this.flashCursor = (this.flashCursor + 1) % this.flashLights.length;
    l.light.position.copy(position);
    l.light.color.setHex(0xff7a33);
    l.light.intensity = 120 * scale;
    l.life = 0.32;
    l.maxLife = 0.32;
    l.peak = 120 * scale;

    for (let i = 0; i < Math.round(7 * scale); i++) {
      const d = this.debris[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % this.debris.length;
      d.mesh.visible = true;
      d.mesh.position.copy(position);
      d.size = rand(0.06, 0.16);
      d.mesh.scale.setScalar(d.size);
      d.vel.set(rand(-1, 1), rand(0.2, 1.5), rand(-1, 1)).normalize().multiplyScalar(rand(4, 11));
      d.spin.set(rand(-14, 14), rand(-14, 14), rand(-14, 14));
      d.life = rand(1.6, 3.2);
      d.maxLife = d.life;
    }
  }

  /* ------------------------------------------------------------------- update */

  update(dt, camera) {
    this.time += dt;
    this.sparks.update(dt);

    // smoke
    for (const p of this.smokePool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      p.vel.multiplyScalar(Math.exp(-1.4 * dt));
      p.vel.y += p.rise * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.sprite.scale.setScalar(p.startScale + (p.endScale - p.startScale) * Math.sqrt(t));
      p.mat.opacity = p.startOpacity * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5) * (1 - t) ** 0.7;
      p.mat.rotation += dt * 0.25;
    }

    // tracers
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.mat.opacity = Math.max(0, (t.life / t.maxLife) * 0.9);
      if (t.life <= 0) t.mesh.visible = false;
    }

    // rings
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) { r.mesh.visible = false; continue; }
      const t = 1 - r.life / r.maxLife;
      r.mesh.scale.setScalar(0.6 + t * 7);
      r.mat.opacity = 0.9 * (1 - t) ** 1.5;
      if (camera) r.mesh.quaternion.copy(camera.quaternion);
    }

    // flash lights
    for (const f of this.flashLights) {
      if (f.life <= 0) {
        if (f.light.intensity !== 0) f.light.intensity = 0;
        continue;
      }
      f.life -= dt;
      f.light.intensity = Math.max(0, f.life / f.maxLife) * f.peak;
      if (f.life <= 0) f.light.intensity = 0;
    }

    // muzzle sprite
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleSprite.visible = false;
        this.muzzleSprite.material.color.setHex(0xffd9a8);
      } else {
        this.muzzleSprite.material.opacity = Math.max(0, this.muzzleTimer * 12);
      }
    }

    // debris
    for (const d of this.debris) {
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) { d.mesh.visible = false; continue; }
      d.vel.y -= 22 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      if (d.mesh.position.y < d.size * 0.5) {
        d.mesh.position.y = d.size * 0.5;
        d.vel.y *= -0.36;
        d.vel.x *= 0.72;
        d.vel.z *= 0.72;
        d.spin.multiplyScalar(0.7);
      }
      if (d.life < 0.4) d.mesh.scale.setScalar(d.size * (d.life / 0.4));
    }

    // shells
    for (const s of this.shells) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) { s.mesh.visible = false; continue; }
      if (!s.grounded) {
        s.vel.y -= 20 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.spin.x * dt;
        s.mesh.rotation.y += s.spin.y * dt;
        s.mesh.rotation.z += s.spin.z * dt;
        if (s.mesh.position.y < 0.012) {
          s.mesh.position.y = 0.012;
          s.grounded = true;
          s.mesh.rotation.z = Math.PI / 2;
          s.mesh.rotation.x = 0;
        }
      }
      if (s.life < 0.5) s.mesh.visible = false;
    }
  }

  clear() {
    this.sparks.clear();
    for (const p of this.smokePool) { p.life = 0; p.sprite.visible = false; }
    for (const t of this.tracers) { t.life = 0; t.mesh.visible = false; }
    for (const r of this.rings) { r.life = 0; r.mesh.visible = false; }
    for (const d of this.debris) { d.life = 0; d.mesh.visible = false; }
    for (const s of this.shells) { s.life = 0; s.mesh.visible = false; }
    for (const f of this.flashLights) { f.life = 0; f.light.intensity = 0; }
    for (const m of this.decalPool) m.visible = false;
    this.muzzleSprite.visible = false;
    this.muzzleTimer = 0;
  }
}
