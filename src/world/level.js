import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setBoxUV, scaleUV } from '../gfx/textures.js';

const HALF = 32; // arena half-extent
const WALL_H = 10;

/**
 * Static arena. Geometry is accumulated per-material and merged into a handful
 * of draw calls; collision volumes are kept as simple world AABBs.
 */
export class Level {
  constructor(scene, materials, sprites) {
    this.scene = scene;
    this.materials = materials;
    this.sprites = sprites;
    this.colliders = [];
    this.shootables = [];
    this.spawnPoints = [];
    this.lights = [];
    this.group = new THREE.Group();
    this.group.name = 'arena';
    scene.add(this.group);
    this.batches = new Map();
    this._tmpMat4 = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpVec = new THREE.Vector3();
    this._tmpScale = new THREE.Vector3(1, 1, 1);

    this.glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1114, roughness: 0.08, metalness: 0.9, envMapIntensity: 1.6,
    });
    this.puddleMat = new THREE.MeshStandardMaterial({
      color: 0x1a2026, roughness: 0.045, metalness: 0.28, envMapIntensity: 2.1,
      transparent: true, opacity: 0.86, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.stripeMat = new THREE.MeshStandardMaterial({
      color: 0x8b7626, roughness: 0.82, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.emberMat = new THREE.MeshBasicMaterial({ color: 0xff5a1e, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });

    this.build();
    this.finalise();
  }

  /* --------------------------------------------------------------- primitives */

  pushGeometry(key, geo) {
    // keep every batch non-indexed so mixed primitive types merge cleanly
    const flat = geo.index ? geo.toNonIndexed() : geo;
    if (flat !== geo) geo.dispose();
    geo = flat;
    let arr = this.batches.get(key);
    if (!arr) {
      arr = [];
      this.batches.set(key, arr);
    }
    arr.push(geo);
  }

  makeMatrix(pos, rotY = 0, rotX = 0, rotZ = 0, scale = null) {
    const e = new THREE.Euler(rotX, rotY, rotZ, 'YXZ');
    this._tmpQuat.setFromEuler(e);
    this._tmpVec.set(pos[0], pos[1], pos[2]);
    this._tmpScale.set(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1);
    return this._tmpMat4.compose(this._tmpVec, this._tmpQuat, this._tmpScale);
  }

  /** solid box primitive */
  box(key, size, pos, opts = {}) {
    const { rotY = 0, texel = 2, solid = true, rotX = 0, rotZ = 0, cast = true } = opts;
    const [w, h, d] = size;
    const geo = new THREE.BoxGeometry(w, h, d);
    setBoxUV(geo, w, h, d, texel);
    geo.applyMatrix4(this.makeMatrix(pos, rotY, rotX, rotZ));
    this.pushGeometry(key, geo);

    if (solid) {
      // axis-aligned collider from the rotated footprint
      const c = Math.abs(Math.cos(rotY));
      const s = Math.abs(Math.sin(rotY));
      const ex = (w * c + d * s) / 2;
      const ez = (w * s + d * c) / 2;
      this.colliders.push({
        minX: pos[0] - ex, maxX: pos[0] + ex,
        minY: 0, maxY: pos[1] + h / 2,
        minZ: pos[2] - ez, maxZ: pos[2] + ez,
      });
    }
    return geo;
  }

  cyl(key, r, h, pos, opts = {}) {
    const { rotY = 0, rotX = 0, rotZ = 0, seg = 18, texel = 1.5, solid = false, rTop = null } = opts;
    const geo = new THREE.CylinderGeometry(rTop ?? r, r, h, seg, 1);
    scaleUV(geo, (Math.PI * 2 * r) / texel, h / texel);
    geo.applyMatrix4(this.makeMatrix(pos, rotY, rotX, rotZ));
    this.pushGeometry(key, geo);
    if (solid) {
      this.colliders.push({
        minX: pos[0] - r, maxX: pos[0] + r,
        minY: 0, maxY: pos[1] + h / 2,
        minZ: pos[2] - r, maxZ: pos[2] + r,
      });
    }
    return geo;
  }

  detail(key, geo, pos, rot = [0, 0, 0]) {
    geo.applyMatrix4(this.makeMatrix(pos, rot[1], rot[0], rot[2]));
    this.pushGeometry(key, geo);
  }

  /* ------------------------------------------------------------------- build */

  build() {
    const M = this.materials;
    const stone = 'concrete';
    const metal = 'metal';

    // ----------------------------------------------------------- ground plane
    const groundGeo = new THREE.PlaneGeometry(64, 64);
    scaleUV(groundGeo, 64 / 3, 64 / 3);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, M.floor);
    ground.receiveShadow = true;
    ground.position.y = 0;
    this.group.add(ground);
    this.shootables.push(ground);

    const outerGeo = new THREE.PlaneGeometry(700, 700);
    scaleUV(outerGeo, 700 / 7, 700 / 7);
    outerGeo.rotateX(-Math.PI / 2);
    const outer = new THREE.Mesh(outerGeo, M.sand);
    outer.position.y = -0.08;
    outer.receiveShadow = true;
    this.group.add(outer);
    this.shootables.push(outer);

    // ------------------------------------------------------------- perimeter
    // walls (solid, they also define the playable volume)
    this.box('wall', [64, WALL_H, 1.8], [0, WALL_H / 2, -HALF], { texel: 2.5 });
    this.box('wall', [64, WALL_H, 1.8], [0, WALL_H / 2, HALF], { texel: 2.5 });
    this.box('wall', [1.8, WALL_H, 64], [-HALF, WALL_H / 2, 0], { texel: 2.5 });
    this.box('wall', [1.8, WALL_H, 64], [HALF, WALL_H / 2, 0], { texel: 2.5 });

    // wall pilasters
    for (let i = -3; i <= 3; i++) {
      const x = i * 8.4;
      this.box('wall', [1.2, WALL_H, 0.9], [x, WALL_H / 2, -HALF + 1.2], { texel: 2.5 });
      this.box('wall', [1.2, WALL_H, 0.9], [x, WALL_H / 2, HALF - 1.2], { texel: 2.5 });
    }
    for (let i = -3; i <= 3; i++) {
      const z = i * 8.4;
      this.box('wall', [0.9, WALL_H, 1.2], [-HALF + 1.2, WALL_H / 2, z], { texel: 2.5 });
      this.box('wall', [0.9, WALL_H, 1.2], [HALF - 1.2, WALL_H / 2, z], { texel: 2.5 });
    }

    // metal coping along wall tops
    this.box(metal, [64, 0.35, 2.0], [0, WALL_H + 0.15, -HALF], { texel: 1.5, solid: false });
    this.box(metal, [64, 0.35, 2.0], [0, WALL_H + 0.15, HALF], { texel: 1.5, solid: false });
    this.box(metal, [2.0, 0.35, 64], [-HALF, WALL_H + 0.15, 0], { texel: 1.5, solid: false });
    this.box(metal, [2.0, 0.35, 64], [HALF, WALL_H + 0.15, 0], { texel: 1.5, solid: false });

    // catwalk along north wall
    this.box(metal, [40, 0.25, 2.6], [0, 5.2, -29.8], { texel: 1.2, solid: false });
    this.box(metal, [40, 0.5, 0.28], [0, 5.55, -28.5], { texel: 1.2, solid: false });
    for (let i = -9; i <= 9; i++) {
      this.box(metal, [0.09, 1.05, 0.09], [i * 2.1, 5.95, -28.55], { texel: 1, solid: false });
    }
    this.box(metal, [40, 0.09, 0.12], [0, 6.45, -28.55], { texel: 1, solid: false });
    this.box(metal, [40, 0.09, 0.12], [0, 6.05, -28.55], { texel: 1, solid: false });
    for (let i = -9; i <= 9; i += 2) {
      this.box(metal, [0.14, 0.14, 1.4], [i * 2.1, 5.0, -30.6], { rotX: 0.5, texel: 1, solid: false });
    }
    // catwalk ladder
    for (let i = 0; i < 9; i++) {
      this.box(metal, [0.07, 0.07, 0.8], [18, 0.6 + i * 0.55, -30.4], { texel: 1, solid: false });
    }
    this.box(metal, [0.1, 5.4, 0.1], [17.5, 2.7, -30.5], { texel: 1, solid: false });
    this.box(metal, [0.1, 5.4, 0.1], [18.5, 2.7, -30.5], { texel: 1, solid: false });

    // wall pipes & conduits
    for (let x = -20; x <= 20; x += 20) {
      this.cyl(metal, 0.22, 8.4, [x + 3, 5.2, HALF - 1.1], { rotX: Math.PI / 2, rotZ: Math.PI / 2, texel: 1.2, seg: 12 });
      for (let i = 0; i < 4; i++) {
        this.box(metal, [0.16, 0.16, 0.5], [x + 3, 2 + i * 2, HALF - 1.05], { texel: 1, solid: false });
      }
    }
    // wall mounted AC units
    for (const [x, z, ry] of [[-24, -30.4, 0], [24, 30.4, Math.PI], [-30.4, 20, Math.PI / 2]]) {
      this.box(metal, [2.4, 1.5, 0.9], [x, 6.2, z], { rotY: ry, texel: 1.2, solid: false });
      this.box('rust', [1.8, 0.1, 0.05], [x, 6.2, z + (ry === 0 ? 0.47 : -0.47)], { rotY: ry, texel: 1, solid: false });
    }

    // ------------------------------------------------------- central bunker
    this.box(stone, [9, 3.4, 0.7], [0, 1.7, -4.5], { texel: 2 });
    this.box(stone, [0.7, 3.4, 6], [-4.15, 1.7, -1.8], { texel: 2 });
    this.box(stone, [9.7, 0.28, 7.2], [0, 3.5, -1.8], { texel: 2, solid: false });
    // sandbags on bunker roof
    for (let i = 0; i < 8; i++) {
      this.box('sandbag', [0.9, 0.35, 0.6], [-3.9 + i * 0.95, 3.8, -4.7], { rotY: 0.06 * i, texel: 0.8, solid: false });
    }
    this.box('sandbag', [3.6, 0.5, 0.9], [-2, 3.85, -7.6], { texel: 0.8, solid: false });

    // ------------------------------------------------------------ containers
    const container = (key, w, h, d, pos, rotY = 0) => {
      this.box(key, [w, h, d], pos, { rotY, texel: 2.2 });
      // framework edges
      const edgeMat = 'metal';
      const hh = h / 2;
      const ww = w / 2;
      const dd = d / 2;
      const marks = [
        [ww - 0.06, hh, 0], [-ww + 0.06, hh, 0],
      ];
      for (const [ox] of marks) {
        this.box(edgeMat, [0.14, h, 0.14], [pos[0] + ox, pos[1], pos[2] + dd - 0.06], { rotY, texel: 1, solid: false });
        this.box(edgeMat, [0.14, h, 0.14], [pos[0] + ox, pos[1], pos[2] - dd + 0.06], { rotY, texel: 1, solid: false });
      }
      // door seams
      this.box('rust', [0.06, h * 0.86, 0.04], [pos[0] + (rotY ? 0 : ww), pos[1], pos[2] + (rotY ? dd : 0)], { rotY, texel: 0.8, solid: false });
    };

    container('containerTeal', 6.2, 2.6, 2.5, [-15, 1.3, 8]);
    container('containerRed', 6.2, 2.6, 2.5, [15, 1.3, -6], Math.PI / 2);
    container('containerTeal', 6.2, 2.6, 2.5, [15, 3.9, -6], Math.PI / 2);
    container('containerRed', 6.2, 2.6, 2.5, [-12, 1.3, -18]);

    // ---------------------------------------------------------------- crates
    const crate = (x, z, s = 1.35, y = s / 2, rotY = 0) => {
      this.box('wood', [s, s, s], [x, y, z], { rotY, texel: 0.9 });
      // corner braces
      this.box('rust', [s * 1.02, 0.07, 0.07], [x, y + s * 0.34, z + s / 2], { rotY, texel: 0.6, solid: false });
      this.box('rust', [s * 1.02, 0.07, 0.07], [x, y - s * 0.34, z + s / 2], { rotY, texel: 0.6, solid: false });
    };
    crate(-20.5, 12.5, 1.5, 0.75, 0.14);
    crate(-19.2, 13.4, 1.2, 0.6, -0.2);
    crate(-19.5, 12.6, 1.25, 1.85, 0.3);
    crate(20, 10.5, 1.4, 0.7, -0.1);
    crate(20.2, 10.3, 1.1, 1.95, 0.4);
    crate(-7, 15, 1.3, 0.65, 0.2);
    crate(-6.2, 16.2, 1.15, 0.58, -0.35);
    crate(7, -19, 1.45, 0.72, 0.22);
    crate(8.4, -18.4, 1.2, 0.6, -0.15);
    crate(7.6, -19.2, 1.1, 1.75, 0.4);
    crate(26, -20, 1.5, 0.75, 0.1);
    crate(-26.5, -18, 1.3, 0.65, -0.2);

    // -------------------------------------------------------------- sandbags
    const sandbagWall = (x, z, len, rotY = 0) => {
      const rows = 4;
      for (let r = 0; r < rows; r++) {
        const count = Math.floor(len / 0.95);
        for (let i = 0; i < count; i++) {
          const ox = -len / 2 + 0.5 + i * 0.95 + (r % 2 ? 0.22 : 0);
          const oz = Math.sin(i * 2.1 + r) * 0.05;
          this.detail('sandbag', new THREE.BoxGeometry(0.92, 0.3, 0.62), [
            x + ox * Math.cos(rotY) - 0 * Math.sin(rotY), 0.16 + r * 0.3, z + ox * Math.sin(rotY) + oz,
          ], [0, rotY, 0]);
        }
      }
      const c = Math.abs(Math.cos(rotY));
      const s = Math.abs(Math.sin(rotY));
      this.colliders.push({
        minX: x - (len * c + 0.7 * s) / 2, maxX: x + (len * c + 0.7 * s) / 2,
        minY: 0, maxY: 1.3,
        minZ: z - (len * s + 0.7 * c) / 2, maxZ: z + (len * s + 0.7 * c) / 2,
      });
    };
    sandbagWall(-19, -4, 4.8);
    sandbagWall(19.5, 4.5, 5.2, 0.08);
    sandbagWall(2, 19, 4.4, Math.PI / 2);
    sandbagWall(-2, -12, 3.6, 0.12);
    sandbagWall(24, 22, 3.8, Math.PI / 2);

    // --------------------------------------------------------- jersey barriers
    const barrier = (x, z, rotY = 0, len = 3.6) => {
      this.box(stone, [len, 0.55, 0.85], [x, 0.275, z], { rotY, texel: 1.4 });
      this.box(stone, [len, 0.6, 0.5], [x, 0.8, z], { rotY, texel: 1.4, solid: false });
      this.box('rust', [len * 0.9, 0.12, 0.03], [x, 0.75, z + 0.26], { rotY, texel: 0.8, solid: false });
    };
    barrier(10.5, 12, 0);
    barrier(-11, 14.5, 0.15);
    barrier(-23, 8, Math.PI / 2);
    barrier(22, -14, Math.PI / 2);
    barrier(-9, -22, 0.05);

    // ---------------------------------------------------------------- barrels
    const barrel = (x, z, y = 0.58, rotZ = 0, rotX = 0, key = 'rust') => {
      this.cyl(key, 0.42, 1.15, [x, y, z], { rotZ, rotX, texel: 0.9, solid: rotZ === 0 && rotX === 0, seg: 16 });
      if (rotZ === 0 && rotX === 0) {
        this.cyl('metal', 0.44, 0.06, [x, y + 0.42, z], { texel: 0.9, seg: 16 });
        this.cyl('metal', 0.44, 0.06, [x, y - 0.42, z], { texel: 0.9, seg: 16 });
      }
    };
    barrel(-9.4, 9.2);
    barrel(-8.4, 9.9, 0.58, 0, 0, 'containerTeal');
    barrel(-9.1, 10.4, 0.58, 0, 0, 'metal');
    barrel(6, 6.5);
    barrel(6.9, 7.1, 0.58, 0, 0, 'containerRed');
    barrel(24, -9.5);
    barrel(24.7, -8.8, 0.58, 0, 0, 'metal');
    barrel(-24.5, -7);
    barrel(-25.2, -6.3, 0.58, 0, 0, 'containerTeal');
    barrel(-25.8, -7.8, 0.58, 0, 0, 'rust');
    // toppled barrels
    barrel(-10.6, 10.6, 0.42, Math.PI / 2, 0.2);
    barrel(25.5, -10.4, 0.42, Math.PI / 2, -0.3);

    // ---------------------------------------------------------------- pillars
    for (const [x, z] of [[-18, 18], [18, -18], [-18, -18], [18, 18]]) {
      this.box(stone, [1.3, 8.4, 1.3], [x, 4.2, z], { texel: 2 });
      this.box(stone, [1.7, 0.3, 1.7], [x, 0.15, z], { texel: 2, solid: false });
      this.box(metal, [1.6, 0.25, 1.6], [x, 8.5, z], { texel: 1.2, solid: false });
    }

    // -------------------------------------------------------------- wrecked APC
    this.buildWreck(-3.5, 10.5, 0.34);

    // ------------------------------------------------------------- lamp posts
    this.buildLamp(-25, -25, Math.PI * 0.25);
    this.buildLamp(25, -25, Math.PI * 0.75);
    this.buildLamp(25, 25, Math.PI * 1.25);
    this.buildLamp(-25, 25, Math.PI * 1.75);

    // ------------------------------------------------------------ floor decals
    this.buildFloorDetails();

    // -------------------------------------------------------------- spawn ring
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + 0.12;
      const r = 24 + (i % 3) * 1.4;
      this.spawnPoints.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
  }

  buildWreck(x, z, rotY) {
    const key = 'rust';
    // hull
    this.box(key, [2.5, 0.85, 4.6], [x, 0.85, z], { rotY, texel: 1.3 });
    this.box(key, [2.35, 0.9, 2.3], [x, 1.75, z - 0.3], { rotY, texel: 1.3 });
    this.box('painted', [2.42, 0.55, 1.4], [x, 1.15, z + 1.55], { rotY, texel: 1.2, solid: false });
    // glass
    const glass = new THREE.BoxGeometry(2.0, 0.6, 0.06);
    this.detail('_glass', glass, [x, 1.9, z + 0.9 + 0.0], [0, rotY, 0]);
    // wheels
    const wheelGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.34, 14);
    scaleUV(wheelGeo, 4, 0.4);
    for (const [dx, dz] of [[-1.25, -1.5], [1.25, -1.5], [-1.25, 1.5], [1.25, 1.5]]) {
      const g = wheelGeo.clone();
      this.detail('_rubber', g, [x + dx, 0.5, z + dz], [Math.PI / 2, rotY, 0]);
    }
    // turret ring + barrel stub
    this.cyl('metal', 0.62, 0.42, [x, 2.35, z - 0.55], { rotY, texel: 1, solid: false, seg: 14 });
    this.cyl('metal', 0.11, 2.4, [x + 0.5, 2.42, z - 1.6], { rotX: Math.PI / 2, rotY, texel: 0.8, solid: false, seg: 10 });
    // exposed frame / broken hatch
    this.box('metal', [0.12, 0.9, 1.1], [x - 0.7, 2.45, z - 0.1], { rotY, rotZ: 0.35, texel: 0.9, solid: false });
    // embers
    for (let i = 0; i < 3; i++) {
      const ember = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), this.emberMat);
      ember.position.set(x + (Math.random() - 0.5) * 1.2, 1.1 + Math.random() * 0.5, z + (Math.random() - 0.5) * 1.6);
      this.group.add(ember);
    }
    const emberLight = new THREE.PointLight(0xff6a22, 6, 8, 2);
    emberLight.position.set(x, 1.4, z);
    this.group.add(emberLight);
    this.lights.push({ light: emberLight, base: 6, flicker: 2.6 });

    // solid collider covering the footprint
    this.colliders.push({
      minX: x - 1.9, maxX: x + 1.9,
      minY: 0, maxY: 2.4,
      minZ: z - 2.6, maxZ: z + 2.6,
    });
  }

  buildLamp(x, z, rotY) {
    this.cyl('metal', 0.13, 7.2, [x, 3.6, z], { texel: 1, seg: 10, solid: true });
    this.box('metal', [0.16, 0.16, 1.6], [x, 7.15, z], { rotY, texel: 1, solid: false, rotX: -0.06 });
    const hx = x + Math.sin(rotY) * 1.3;
    const hz = z + Math.cos(rotY) * 1.3;
    this.box('metal', [0.7, 0.34, 0.95], [hx, 7.05, hz], { rotY, texel: 1, solid: false });
    // lamp glass
    const lampGeo = new THREE.BoxGeometry(0.56, 0.06, 0.8);
    const lampMesh = new THREE.Mesh(lampGeo, this.materials.lampGlass);
    lampMesh.position.set(hx, 6.87, hz);
    lampMesh.rotation.y = rotY;
    this.group.add(lampMesh);

    const light = new THREE.PointLight(0xffb060, 24, 22, 2);
    light.position.set(hx, 6.7, hz);
    this.group.add(light);
    this.lights.push({ light, base: 24, flicker: Math.random() < 0.35 ? 1.2 : 0, phase: Math.random() * 10 });
    // light pool decal on the ground
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 7),
      new THREE.MeshBasicMaterial({
        map: this.sprites.glow, transparent: true, opacity: 0.14,
        blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffb060,
      }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(hx, 0.03, hz);
    this.group.add(pool);
  }

  buildFloorDetails() {
    // safety stripes
    for (const [x, z, w, d, ry] of [[0, 12, 0.24, 7, 0], [6, -8, 0.24, 5, 0], [-16, 1, 6, 0.24, 0]]) {
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, this.stripeMat);
      m.position.set(x, 0.012, z);
      m.rotation.y = ry;
      m.receiveShadow = true;
      this.group.add(m);
    }

    // puddles
    const puddleGeo = new THREE.CircleGeometry(1, 20);
    const puddleSpots = [
      [-6, 6, 2.6, 1.3], [12, -2, 2.0, 1.6], [-18, 15, 3.2, 1.7], [4, 22, 2.2, 1.2],
      [-14, -8, 2.7, 1.5], [21, -20, 2.4, 1.9], [-27, 3, 1.8, 1.1], [8, 14, 1.6, 0.9],
      [-2, -19, 2.2, 1.4], [17, 16, 2.9, 1.3],
    ];
    for (const [x, z, sx, sz] of puddleSpots) {
      const m = new THREE.Mesh(puddleGeo, this.puddleMat);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = Math.random() * Math.PI;
      m.scale.set(sx, sz, 1);
      m.position.set(x, 0.02, z);
      m.receiveShadow = true;
      this.group.add(m);
    }

    // scattered debris, planks, rubble — no collision, pure detail
    let s = 7;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let i = 0; i < 90; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 4 + rnd() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const kind = rnd();
      if (kind < 0.45) {
        const w = 0.12 + rnd() * 0.5;
        const h = 0.04 + rnd() * 0.08;
        const d = 0.4 + rnd() * 1.1;
        const geo = new THREE.BoxGeometry(w, h, d);
        setBoxUV(geo, w, h, d, 0.5);
        this.detail('wood', geo, [x, h / 2 + 0.005, z], [0, rnd() * Math.PI, 0]);
      } else if (kind < 0.78) {
        const rr = 0.06 + rnd() * 0.14;
        const geo = new THREE.DodecahedronGeometry(rr, 0);
        scaleUV(geo, 0.5, 0.5);
        this.detail('concrete', geo, [x, rr * 0.7, z], [rnd(), rnd() * Math.PI, rnd()]);
      } else {
        const geo = new THREE.CylinderGeometry(0.035, 0.035, 0.22, 6);
        scaleUV(geo, 1, 1);
        this.detail('metal', geo, [x, 0.035, z], [Math.PI / 2, rnd() * Math.PI, 0]);
      }
    }
  }

  /* ---------------------------------------------------------------- finalise */

  finalise() {
    this._glassGeo = this.batches.get('_glass') || [];
    this._rubberGeo = this.batches.get('_rubber') || [];
    this.batches.delete('_glass');
    this.batches.delete('_rubber');

    for (const [key, geos] of this.batches) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mat = this.materials[key];
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.group.add(mesh);
      this.shootables.push(mesh);
      for (const g of geos) g.dispose();
    }
    this.batches.clear();

    if (this._glassGeo.length) {
      const g = mergeGeometries(this._glassGeo, false);
      const m = new THREE.Mesh(g, this.glassMat);
      m.castShadow = false;
      m.receiveShadow = true;
      this.group.add(m);
      this.shootables.push(m);
    }
    if (this._rubberGeo.length) {
      const g = mergeGeometries(this._rubberGeo, false);
      const m = new THREE.Mesh(g, this.materials.rubber);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      this.shootables.push(m);
    }
  }

  /* ------------------------------------------------------------------ update */

  update(dt, time) {
    for (const entry of this.lights) {
      if (!entry.flicker) continue;
      const phase = entry.phase ?? 0;
      const n = Math.sin(time * 11.3 + phase) * Math.sin(time * 3.1 + phase * 2.2);
      entry.light.intensity = entry.base * (0.82 + 0.18 * n) * (Math.sin(time * entry.flicker + phase) > -0.92 ? 1 : 0.25);
    }
  }
}
