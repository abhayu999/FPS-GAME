import * as THREE from 'three';
import { getComicGradient } from '../gfx/textures.js';

const damp = (c, t, l, dt) => c + (t - c) * (1 - Math.exp(-l * dt));
const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/**
 * Comic-book operator avatar used for other players on the network.
 * Flat toon materials, chunky silhouette, procedural walk/aim animation.
 */
export class Avatar {
  constructor(scene, name = 'OPERATOR', palette = {}) {
    const gradientMap = getComicGradient();
    const toon = (color) => new THREE.MeshToonMaterial({ color, gradientMap });
    this.materials = {
      cloth: toon(palette.cloth ?? 0x4a5a48),
      armor: toon(palette.armor ?? 0x2b3038),
      skin: toon(0xb98a63),
      visor: new THREE.MeshBasicMaterial({ color: 0x9fe8ff }),
      gun: toon(0x24262c),
      strap: toon(0x6b5436),
    };

    this.group = new THREE.Group();
    this.group.name = `avatar-${name}`;
    scene.add(this.group);

    this.body = new THREE.Group();
    this.group.add(this.body);

    const box = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      return m;
    };

    // hips + torso
    this.body.add(box(0.56, 0.26, 0.34, 0, 0.94, 0, this.materials.cloth));
    this.torso = new THREE.Group();
    this.torso.position.y = 1.06;
    this.body.add(this.torso);
    this.torso.add(box(0.62, 0.62, 0.36, 0, 0.28, 0, this.materials.cloth));
    this.torso.add(box(0.58, 0.3, 0.4, 0, 0.42, 0, this.materials.armor)); // chest rig
    this.torso.add(box(0.2, 0.26, 0.12, -0.18, 0.3, -0.22, this.materials.strap));
    this.torso.add(box(0.2, 0.26, 0.12, 0.18, 0.3, -0.22, this.materials.strap));
    // backpack
    this.torso.add(box(0.4, 0.44, 0.18, 0, 0.32, 0.26, this.materials.armor));

    // head
    this.head = new THREE.Group();
    this.head.position.set(0, 0.74, 0);
    this.torso.add(this.head);
    this.head.add(box(0.3, 0.3, 0.3, 0, 0.06, 0, this.materials.skin));
    const helmet = box(0.36, 0.2, 0.36, 0, 0.16, 0, this.materials.armor);
    this.head.add(helmet);
    const visor = box(0.3, 0.07, 0.04, 0, 0.06, -0.17, this.materials.visor);
    this.head.add(visor);

    // arms
    this.arms = new THREE.Group();
    this.torso.add(this.arms);
    this.armL = new THREE.Group();
    this.armL.position.set(-0.4, 0.5, 0);
    this.arms.add(this.armL);
    this.armL.add(box(0.18, 0.5, 0.18, 0, -0.22, 0, this.materials.cloth));
    this.armL.add(box(0.2, 0.14, 0.2, 0, -0.48, 0, this.materials.armor));
    this.armR = new THREE.Group();
    this.armR.position.set(0.4, 0.5, 0);
    this.arms.add(this.armR);
    this.armR.add(box(0.18, 0.5, 0.18, 0, -0.22, 0, this.materials.cloth));
    this.armR.add(box(0.2, 0.14, 0.2, 0, -0.48, 0, this.materials.armor));

    // legs
    this.legL = new THREE.Group();
    this.legL.position.set(-0.17, 0.86, 0);
    this.body.add(this.legL);
    this.legL.add(box(0.22, 0.86, 0.24, 0, -0.44, 0, this.materials.armor));
    this.legR = new THREE.Group();
    this.legR.position.set(0.17, 0.86, 0);
    this.body.add(this.legR);
    this.legR.add(box(0.22, 0.86, 0.24, 0, -0.44, 0, this.materials.armor));

    // rifle held across the chest
    this.rifle = new THREE.Group();
    this.rifle.position.set(0.06, 0.34, -0.34);
    this.torso.add(this.rifle);
    this.rifle.add(box(0.1, 0.12, 0.62, 0, 0, 0, this.materials.gun));
    this.rifle.add(box(0.06, 0.06, 0.34, 0, 0.02, -0.4, this.materials.gun));
    this.rifle.add(box(0.1, 0.16, 0.12, 0, -0.12, 0.06, this.materials.gun));

    this.muzzle = new THREE.Sprite(new THREE.SpriteMaterial({
      color: 0xffe25a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.muzzle.scale.setScalar(1.2);
    this.muzzle.position.set(0, 0.02, -0.62);
    this.rifle.add(this.muzzle);
    this.muzzleTimer = 0;

    // name tag
    this.label = makeLabel(name);
    this.label.position.set(0, 2.3, 0);
    this.group.add(this.label);

    // health pip
    this.hpBar = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 0.09),
      new THREE.MeshBasicMaterial({ color: 0x2f7f4a }),
    );
    this.hpBar.position.set(0, 2.08, 0);
    this.group.add(this.hpBar);

    this.target = { x: 0, y: 0, z: 0, r: 0, p: 0, hp: 100, a: 1, n: name, id: 0, w: 'vector' };
    this.current = { x: 0, y: 0, z: 0, r: 0, p: 0 };
    this.phase = Math.random() * 10;
    this.speed = 0;
    this.time = 0;
    this.dead = false;
  }

  setTarget(p) {
    if (typeof p.x === 'number') this.target.x = p.x;
    if (typeof p.y === 'number') this.target.y = p.y;
    if (typeof p.z === 'number') this.target.z = p.z;
    if (typeof p.r === 'number') this.target.r = p.r;
    if (typeof p.p === 'number') this.target.p = p.p;
    if (typeof p.hp === 'number') this.target.hp = p.hp;
    if (typeof p.a === 'number') this.target.a = p.a;
    if (p.n) {
      this.target.n = p.n;
      if (p.n !== this.lastName) {
        this.lastName = p.n;
        this.group.remove(this.label);
        this.label.material.map?.dispose();
        this.label.material.dispose();
        this.label = makeLabel(p.n);
        this.label.position.set(0, 2.3, 0);
        this.group.add(this.label);
      }
    }
    if (p.w) this.target.w = p.w;
  }

  flashMuzzle(color = 0xffe25a) {
    this.muzzle.material.color.setHex(color);
    this.muzzleTimer = 0.07;
  }

  update(dt, camera) {
    this.time += dt;
    const c = this.current;
    c.x = damp(c.x, this.target.x, 14, dt);
    c.y = damp(c.y, this.target.y, 14, dt);
    c.z = damp(c.z, this.target.z, 14, dt);
    c.r = lerpAngle(c.r, this.target.r, 1 - Math.exp(-14 * dt));
    c.p = damp(c.p, this.target.p, 12, dt);

    const dx = this.target.x - c.x;
    const dz = this.target.z - c.z;
    this.speed = damp(this.speed, Math.min(1, Math.hypot(dx, dz) * 7), 8, dt);

    this.group.position.set(c.x, c.y, c.z);
    this.group.rotation.y = c.r;
    // aim pitch on the torso only
    this.torso.rotation.x = THREE.MathUtils.clamp(-c.p, -0.9, 0.9) * 0.7;
    this.head.rotation.x = THREE.MathUtils.clamp(-c.p, -1.1, 1.1) * 0.3;

    const walk = this.time * 9;
    const s = this.speed;
    this.legL.rotation.x = Math.sin(walk) * 0.62 * s;
    this.legR.rotation.x = -Math.sin(walk) * 0.62 * s;
    this.armL.rotation.x = -Math.sin(walk) * 0.45 * s - 1.05;
    this.armR.rotation.x = Math.sin(walk) * 0.3 * s - 1.15;
    this.body.position.y = Math.abs(Math.sin(walk)) * 0.05 * s;
    this.torso.rotation.z = Math.sin(walk) * 0.05 * s;

    const alive = this.target.a > 0.5;
    this.dead = !alive;
    this.body.rotation.z = damp(this.body.rotation.z, alive ? 0 : Math.PI / 2.1, 5, dt);
    this.body.position.y += alive ? 0 : -0.1;
    this.hpBar.visible = alive;
    this.hpBar.material.color.setHex(this.target.hp > 55 ? 0x2f7f4a : this.target.hp > 25 ? 0xe0a32a : 0xe63946);
    this.hpBar.scale.x = clamp01(this.target.hp / 100);
    this.hpBar.position.x = -(1 - clamp01(this.target.hp / 100)) * 0.55;

    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      this.muzzle.material.opacity = Math.max(0, this.muzzleTimer / 0.07);
    } else {
      this.muzzle.material.opacity = 0;
    }

    if (camera) {
      this.label.quaternion.copy(camera.quaternion);
      // billboard the health pip through the parent's yaw
      this.hpBar.quaternion.copy(camera.quaternion);
      this.hpBar.quaternion.premultiply(this.group.quaternion.clone().invert());
    }
  }

  headPosition(target = new THREE.Vector3()) {
    return target.set(this.current.x, this.current.y + 1.75, this.current.z);
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh || o.isSprite) {
        o.geometry?.dispose();
        if (o.material?.map) o.material.map.dispose();
        o.material?.dispose();
      }
    });
    this.label.material.map?.dispose();
    this.label.material.dispose();
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function makeLabel(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.font = 'italic 900 64px Impact, "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#14121a';
  ctx.strokeText(String(name).toUpperCase(), 256, 64);
  ctx.fillStyle = '#fdf3dc';
  ctx.fillText(String(name).toUpperCase(), 256, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthWrite: false, depthTest: false,
  }));
  sprite.scale.set(3.2, 0.8, 1);
  sprite.renderOrder = 10;
  return sprite;
}
