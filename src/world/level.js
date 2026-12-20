import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setBoxUV, scaleUV, getComicGradient } from '../gfx/textures.js';
import { getMap } from './maps.js';

/**
 * Large comic-book arenas. Geometry is merged per material into a handful of
 * draw calls; every solid prop registers a world AABB with a real vertical
 * extent so rooftops, catwalks and staircases are all walkable.
 */
export class Level {
  constructor(scene, materials, sprites, mapId = 'reactor') {
    this.scene = scene;
    this.sprites = sprites;
    this.map = getMap(mapId);
    this.mapId = this.map.id;
    this.half = this.map.size / 2;
    this.materials = this.tintMaterials(materials);

    this.colliders = [];
    this.shootables = [];
    this.spawnPoints = [];
    this.playerSpawns = [];
    this.lights = [];
    this.group = new THREE.Group();
    this.group.name = `arena-${this.mapId}`;
    scene.add(this.group);

    this.clearZones = [];
    this.batches = new Map();
    this._tmpMat4 = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpVec = new THREE.Vector3();
    this._tmpScale = new THREE.Vector3(1, 1, 1);

    this.glassMat = new THREE.MeshBasicMaterial({
      color: 0x9fe8ff, transparent: true, opacity: 0.35, depthWrite: false,
    });
    this.puddleMat = new THREE.MeshBasicMaterial({
      color: 0x8fd8e8, transparent: true, opacity: 0.38,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false,
    });
    this.stripeMat = new THREE.MeshBasicMaterial({
      color: 0xffd23f, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.emberMat = new THREE.MeshBasicMaterial({ color: 0xff7a2a });

    this.rngState = 1337;
    this.build();
    this.finalise();
  }

  tintMaterials(materials) {
    const out = { ...materials };
    for (const [key, color] of Object.entries(this.map.tints || {})) {
      if (!materials[key]) continue;
      const clone = materials[key].clone();
      clone.color.setHex(color);
      out[key] = clone;
    }
    return out;
  }

  rnd() {
    this.rngState = (this.rngState * 16807) % 2147483647;
    return this.rngState / 2147483647;
  }

  /* --------------------------------------------------------------- geometry */

  pushGeometry(key, geo) {
    const flat = geo.index ? geo.toNonIndexed() : geo;
    if (flat !== geo) geo.dispose();
    let arr = this.batches.get(key);
    if (!arr) {
      arr = [];
      this.batches.set(key, arr);
    }
    arr.push(flat);
  }

  makeMatrix(pos, rotY = 0, rotX = 0, rotZ = 0) {
    const e = new THREE.Euler(rotX, rotY, rotZ, 'YXZ');
    this._tmpQuat.setFromEuler(e);
    this._tmpVec.set(pos[0], pos[1], pos[2]);
    this._tmpScale.set(1, 1, 1);
    return this._tmpMat4.compose(this._tmpVec, this._tmpQuat, this._tmpScale);
  }

  box(key, size, pos, opts = {}) {
    const { rotY = 0, texel = 2, solid = true, rotX = 0, rotZ = 0 } = opts;
    const [w, h, d] = size;
    const geo = new THREE.BoxGeometry(w, h, d);
    setBoxUV(geo, w, h, d, texel);
    geo.applyMatrix4(this.makeMatrix(pos, rotY, rotX, rotZ));
    this.pushGeometry(key, geo);

    if (solid) {
      const c = Math.abs(Math.cos(rotY));
      const s = Math.abs(Math.sin(rotY));
      const ex = (w * c + d * s) / 2;
      const ez = (w * s + d * c) / 2;
      this.colliders.push({
        minX: pos[0] - ex, maxX: pos[0] + ex,
        minY: pos[1] - h / 2, maxY: pos[1] + h / 2,
        minZ: pos[2] - ez, maxZ: pos[2] + ez,
      });
    }
    return geo;
  }

  cyl(key, r, h, pos, opts = {}) {
    const { rotX = 0, rotY = 0, rotZ = 0, seg = 16, texel = 1.5, solid = false } = opts;
    const geo = new THREE.CylinderGeometry(r, r, h, seg, 1);
    scaleUV(geo, (Math.PI * 2 * r) / texel, h / texel);
    geo.applyMatrix4(this.makeMatrix(pos, rotY, rotX, rotZ));
    this.pushGeometry(key, geo);
    if (solid) {
      this.colliders.push({
        minX: pos[0] - r, maxX: pos[0] + r,
        minY: pos[1] - h / 2, maxY: pos[1] + h / 2,
        minZ: pos[2] - r, maxZ: pos[2] + r,
      });
    }
    return geo;
  }

  detail(key, geo, pos, rot = [0, 0, 0]) {
    geo.applyMatrix4(this.makeMatrix(pos, rot[1], rot[0], rot[2]));
    this.pushGeometry(key, geo);
  }

  addLight(x, y, z, color, intensity, distance, flicker = 0) {
    const light = new THREE.PointLight(color, intensity, distance, 2);
    light.position.set(x, y, z);
    this.group.add(light);
    this.lights.push({ light, base: intensity, flicker, phase: Math.random() * 10 });
  }

  addSpawn(x, z) {
    this.spawnPoints.push(new THREE.Vector3(x, 0, z));
  }

  /* ------------------------------------------------------------- primitives */

  groundPlane(width, key, texel) {
    const geo = new THREE.PlaneGeometry(width, width);
    scaleUV(geo, width / texel, width / texel);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this.materials[key]);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.shootables.push(mesh);
  }

  wallRun(x, z, len, height, thickness, axis, gaps = [], key = 'wall', texel = 2.6) {
    // axis 'x' means the run extends along X
    const segments = [];
    let cursor = -len / 2;
    const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
    for (const [g0, g1] of sorted) {
      if (g0 > cursor) segments.push([cursor, g0]);
      cursor = Math.max(cursor, g1);
    }
    if (cursor < len / 2) segments.push([cursor, len / 2]);
    for (const [a, b] of segments) {
      const l = b - a;
      if (l <= 0.05) continue;
      const mid = (a + b) / 2;
      if (axis === 'x') this.box(key, [l, height, thickness], [x + mid, height / 2, z], { texel });
      else this.box(key, [thickness, height, l], [x, height / 2, z + mid], { texel });
    }
  }

  building(opts) {
    const {
      x = 0, z = 0, w = 20, d = 14, h = 6, wallKey = 'wall', roofKey = 'metal',
      doors = { south: [-3, 3] }, roof = true, roofStuff = true,
    } = opts;
    const t = 0.6;
    // walls (4 sides), doors carved out of the requested sides
    const gaps = (gap) => (gap ? [gap] : []);
    this.wallRun(x, z + d / 2, w, h, t, 'x', gaps(doors.south), wallKey);
    this.wallRun(x, z - d / 2, w, h, t, 'x', gaps(doors.north), wallKey);
    this.wallRun(x - w / 2, z, d, h, t, 'z', gaps(doors.west), wallKey);
    this.wallRun(x + w / 2, z, d, h, t, 'z', gaps(doors.east), wallKey);

    if (roof) {
      this.box(roofKey, [w + 1.2, 0.5, d + 1.2], [x, h + 0.25, z], { texel: 1.6 });
      // low parapet — high enough to read, low enough to vault
      const ph = 0.45;
      this.box(wallKey, [w + 1.2, ph, 0.4], [x, h + 0.72, z + d / 2 + 0.4], { texel: 2 });
      this.box(wallKey, [w + 1.2, ph, 0.4], [x, h + 0.72, z - d / 2 - 0.4], { texel: 2 });
      this.box(wallKey, [0.4, ph, d + 1.2], [x - w / 2 - 0.4, h + 0.72, z], { texel: 2 });
      this.box(wallKey, [0.4, ph, d + 1.2], [x + w / 2 + 0.4, h + 0.72, z], { texel: 2 });
      if (roofStuff) {
        for (let i = 0; i < 4; i++) {
          const rx = x + (this.rnd() - 0.5) * w * 0.7;
          const rz = z + (this.rnd() - 0.5) * d * 0.7;
          this.box('metal', [1.4, 0.8, 1.4], [rx, h + 0.9, rz], { texel: 1.2 });
        }
        this.sandbagWall(x + w * 0.25, z + d * 0.3, 4, 0, h + 0.5, 1);
      }
    }
    // interior floor accent
    const floorGeo = new THREE.PlaneGeometry(w - 0.8, d - 0.8);
    scaleUV(floorGeo, (w - 0.8) / 2, (d - 0.8) / 2);
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, this.materials.concrete);
    floor.position.set(x, 0.02, z);
    floor.receiveShadow = true;
    this.group.add(floor);
  }

  inClearZone(x, z) {
    for (const zone of this.clearZones) {
      if (x > zone.minX && x < zone.maxX && z > zone.minZ && z < zone.maxZ) return true;
    }
    return false;
  }

  stairs(x, z, dir, steps = 16, stepH = 0.36, stepD = 0.95, width = 3.4, material = 'concrete') {
    const dz = dir === 'north' ? -1 : dir === 'south' ? 1 : 0;
    const dx = dir === 'east' ? 1 : dir === 'west' ? -1 : 0;
    // keep the approach and the flight itself free of scattered clutter
    const endX = x + dx * (steps - 1) * stepD;
    const endZ = z + dz * (steps - 1) * stepD;
    const pad = 1.8;
    this.clearZones.push({
      minX: Math.min(x, endX) - (dx ? stepD : width) / 2 - pad,
      maxX: Math.max(x, endX) + (dx ? stepD : width) / 2 + pad,
      minZ: Math.min(z, endZ) - (dz ? stepD : width) / 2 - pad,
      maxZ: Math.max(z, endZ) + (dz ? stepD : width) / 2 + pad,
    });
    for (let i = 0; i < steps; i++) {
      const h = (i + 1) * stepH;
      const px = x + dx * i * stepD;
      const pz = z + dz * i * stepD;
      const w = dx ? stepD : width;
      const d = dz ? stepD : width;
      this.box(material, [w, h, d], [px, h / 2, pz], { texel: 2 });
    }
    // side rails
    const railX = dx ? 1 : 0;
    const railZ = dz ? 1 : 0;
    for (let i = 0; i < steps; i += 2) {
      const h = (i + 1) * stepH;
      const px = x + dx * i * stepD;
      const pz = z + dz * i * stepD;
      const off = width / 2 - 0.1;
      if (railX || railZ) {
        this.box('metal', [0.09, 1.0, 0.09], [px + railZ * off, h + 0.5, pz + railX * off], { solid: false, texel: 1 });
        this.box('metal', [0.09, 1.0, 0.09], [px - railZ * off, h + 0.5, pz - railX * off], { solid: false, texel: 1 });
      }
    }
  }

  /** Staircase + landing that reliably connects ground to a rooftop. */
  roofAccess(x, z, w, d, h, side = 'east') {
    const roofY = h + 0.5;
    const stepH = 0.34;
    const stepD = 0.9;
    const steps = Math.ceil(roofY / stepH);
    const topY = steps * stepH;
    const sign = side === 'east' ? 1 : -1;
    const edge = x + sign * (w / 2);
    const xStart = edge + sign * (4 + (steps - 1) * stepD);
    this.stairs(xStart, z, side === 'east' ? 'west' : 'east', steps, stepH, stepD, 3.4);
    this.box('metal', [5.5, 0.4, 4], [edge + sign * 1.25, topY - 0.2, z], { texel: 1.4 });
  }

  container(x, z, rotY = 0, key = 'containerTeal', y = 0, stack = 1) {
    const w = 7.2;
    const h = 2.7;
    const d = 2.7;
    for (let s = 0; s < stack; s++) {
      this.box(key, [w, h, d], [x, y + h / 2 + s * h, z], { rotY, texel: 2.4 });
      // frame ribs
      const c = Math.cos(rotY);
      const sn = Math.sin(rotY);
      for (const ox of [-w / 2 + 0.1, w / 2 - 0.1]) {
        for (const oz of [-d / 2 + 0.1, d / 2 - 0.1]) {
          this.box('metal', [0.15, h, 0.15], [x + ox * c - oz * sn, y + h / 2 + s * h, z + ox * sn + oz * c], { texel: 1, solid: false });
        }
      }
    }
  }

  crate(x, z, size = 1.5, y = null, rotY = 0, stack = 1) {
    if (y === null && this.inClearZone(x, z)) return;
    for (let s = 0; s < stack; s++) {
      const yy = (y ?? size / 2) + s * size;
      this.box('wood', [size, size, size], [x, yy, z], { rotY, texel: 0.9 });
      for (const oy of [0.34, -0.34]) {
        this.box('rust', [size * 1.02, 0.08, 0.08], [x, yy + oy * size, z + size / 2], { rotY, texel: 0.6, solid: false });
      }
    }
  }

  sandbagWall(x, z, len, rotY = 0, baseY = 0, rows = 4) {
    const count = Math.max(2, Math.floor(len / 1.0));
    for (let r = 0; r < rows; r++) {
      for (let i = 0; i < count; i++) {
        const ox = -len / 2 + 0.55 + i * 1.0 + (r % 2 ? 0.2 : 0);
        const px = x + ox * Math.cos(rotY);
        const pz = z + ox * Math.sin(rotY);
        this.box('sandbag', [0.98, 0.34, 0.68], [px, baseY + 0.17 + r * 0.33, pz], { rotY, texel: 0.7, solid: false });
      }
    }
    const c = Math.abs(Math.cos(rotY));
    const s = Math.abs(Math.sin(rotY));
    this.colliders.push({
      minX: x - (len * c + 0.8 * s) / 2, maxX: x + (len * c + 0.8 * s) / 2,
      minY: baseY, maxY: baseY + rows * 0.33,
      minZ: z - (len * s + 0.8 * c) / 2, maxZ: z + (len * s + 0.8 * c) / 2,
    });
  }

  barrier(x, z, rotY = 0, len = 4) {
    this.box('concrete', [len, 0.6, 0.9], [x, 0.3, z], { rotY, texel: 1.5 });
    this.box('concrete', [len, 0.62, 0.55], [x, 0.9, z], { rotY, texel: 1.5 });
    this.box('stripe', [len * 0.9, 0.12, 0.05], [x, 0.85, z + 0.32], { rotY, texel: 0.8, solid: false });
  }

  barrel(x, z, key = 'rust', rot = false) {
    if (this.inClearZone(x, z)) return;
    if (rot) {
      this.cyl(key, 0.42, 1.1, [x, 0.42, z], { rotZ: Math.PI / 2, rotX: 0.2, texel: 0.9 });
      return;
    }
    this.cyl(key, 0.42, 1.12, [x, 0.56, z], { texel: 0.9, solid: true });
    this.cyl('metal', 0.45, 0.07, [x, 0.98, z], { texel: 0.9 });
    this.cyl('metal', 0.45, 0.07, [x, 0.2, z], { texel: 0.9 });
  }

  lamp(x, z, rotY = 0, color = 0xffe8a8) {
    this.cyl('metal', 0.14, 8, [x, 4, z], { texel: 1, seg: 10, solid: true });
    this.box('metal', [0.16, 0.16, 2.0], [x, 8, z], { rotY, rotX: -0.06, texel: 1, solid: false });
    const hx = x + Math.sin(rotY) * 1.7;
    const hz = z + Math.cos(rotY) * 1.7;
    this.box('metal', [0.9, 0.35, 1.1], [hx, 7.95, hz], { rotY, texel: 1, solid: false });
    const lampGeo = new THREE.BoxGeometry(0.7, 0.08, 0.9);
    const lampMesh = new THREE.Mesh(lampGeo, this.materials.lampGlass);
    lampMesh.position.set(hx, 7.74, hz);
    lampMesh.rotation.y = rotY;
    this.group.add(lampMesh);
    this.addLight(hx, 7.5, hz, color, 11, 22, Math.random() < 0.3 ? 1.5 : 0);
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 9),
      new THREE.MeshBasicMaterial({
        map: this.sprites.glow, transparent: true, opacity: 0.24,
        blending: THREE.AdditiveBlending, depthWrite: false, color,
      }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(hx, 0.03, hz);
    this.group.add(pool);
  }

  billboard(x, z, rotY = 0, accent = 0xffd23f) {
    this.cyl('metal', 0.24, 9, [x - 2.2, 4.5, z], { texel: 1, solid: true, seg: 10 });
    this.cyl('metal', 0.24, 9, [x + 2.2, 4.5, z], { texel: 1, solid: true, seg: 10 });
    this.box('metal', [6.6, 3.4, 0.3], [x, 8.2, z], { rotY, texel: 1.2, solid: false });
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(6.2, 3.0),
      new THREE.MeshBasicMaterial({ color: accent }),
    );
    face.position.set(x + Math.sin(rotY) * 0.17, 8.2, z + Math.cos(rotY) * 0.17);
    face.rotation.y = rotY;
    this.group.add(face);
    // stripes on the poster
    for (let i = 0; i < 3; i++) {
      this.box('ink', [5.4, 0.22, 0.05], [x + Math.sin(rotY) * 0.19, 8.8 - i * 0.55, z + Math.cos(rotY) * 0.19], { rotY, solid: false });
    }
    this.addSpawn(x + 8, z + 6);
  }

  car(x, z, rotY = 0, key = 'containerRed') {
    this.box(key, [2.1, 0.85, 4.4], [x, 0.75, z], { rotY, texel: 1.2 });
    this.box(key, [1.95, 0.8, 2.1], [x, 1.55, z - 0.2], { rotY, texel: 1.2 });
    this.box('ink', [1.75, 0.55, 0.1], [x, 1.6, z + 0.85], { rotY, texel: 1, solid: false });
    for (const [ox, oz] of [[-1.0, -1.4], [1.0, -1.4], [-1.0, 1.4], [1.0, 1.4]]) {
      const px = x + ox * Math.cos(rotY) - oz * Math.sin(rotY);
      const pz = z + ox * Math.sin(rotY) + oz * Math.cos(rotY);
      this.cyl('rubber', 0.45, 0.32, [px, 0.45, pz], { rotZ: Math.PI / 2, rotY, texel: 0.6 });
    }
  }

  pipeRack(x, z, len, dir = 'x', height = 5) {
    const n = Math.max(2, Math.round(len / 8));
    for (let i = 0; i <= n; i++) {
      const t = -len / 2 + (len / n) * i;
      const px = dir === 'x' ? x + t : x;
      const pz = dir === 'x' ? z : z + t;
      this.box('metal', [0.4, height, 0.4], [px - (dir === 'x' ? 1.4 : 0), height / 2, pz - (dir === 'x' ? 0 : 1.4)], { texel: 1.2 });
      this.box('metal', [0.4, height, 0.4], [px + (dir === 'x' ? 1.4 : 0), height / 2, pz + (dir === 'x' ? 0 : 1.4)], { texel: 1.2 });
      this.box('metal', [dir === 'x' ? 0.4 : 3.2, 0.3, dir === 'x' ? 3.2 : 0.4], [px, height, pz], { texel: 1.2, solid: false });
    }
    for (let i = -1; i <= 1; i++) {
      const off = i * 0.8;
      this.cyl('rust', 0.32, len, [x + (dir === 'x' ? 0 : off), height + 0.5 + i * 0.7, z + (dir === 'x' ? off : 0)], {
        rotZ: dir === 'x' ? Math.PI / 2 : 0, rotX: dir === 'x' ? 0 : Math.PI / 2, texel: 1, seg: 10,
      });
    }
  }

  tank(x, z, r = 4, h = 8, key = 'metal') {
    this.cyl(key, r, h, [x, h / 2, z], { texel: 2, seg: 24, solid: true });
    this.cyl('metal', r + 0.15, 0.4, [x, h - 0.2, z], { texel: 2, seg: 24 });
    this.cyl('metal', r * 0.35, 0.8, [x, h + 0.5, z], { texel: 1.5, seg: 12 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.box('metal', [0.16, h * 0.8, 0.16], [x + Math.cos(a) * (r + 0.06), h * 0.45, z + Math.sin(a) * (r + 0.06)], { texel: 1, solid: false });
    }
  }

  guardTower(x, z, h = 7) {
    this.box('concrete', [6, h, 6], [x, h / 2, z], { texel: 2.2 });
    this.box('metal', [7, 0.4, 7], [x, h + 0.2, z], { texel: 1.4 });
    this.box('wall', [7, 0.35, 0.3], [x, h + 0.6, z + 3.4], { texel: 2 });
    this.box('wall', [7, 0.35, 0.3], [x, h + 0.6, z - 3.4], { texel: 2 });
    this.roofAccess(x, z, 6, 6, h, 'east');
    this.sandbagWall(x - 1.2, z + 1.6, 3.2, 0, h + 0.4, 2);
    this.addLight(x, h + 3.2, z, 0xffe0a0, 8, 18);
  }

  fence(x, z, len, dir = 'x', height = 3) {
    const posts = Math.max(2, Math.round(len / 4));
    for (let i = 0; i <= posts; i++) {
      const t = -len / 2 + (len / posts) * i;
      const px = dir === 'x' ? x + t : x;
      const pz = dir === 'x' ? z : z + t;
      this.box('metal', [0.14, height, 0.14], [px, height / 2, pz], { texel: 1 });
    }
    const px = dir === 'x' ? x : x + 0.02;
    const pz = dir === 'x' ? z + 0.02 : z;
    this.box('fence', [dir === 'x' ? len : 0.06, height - 0.2, dir === 'x' ? 0.06 : len], [px, height / 2, pz], {
      texel: 1, solid: false,
    });
  }

  wreck(x, z, rotY = 0) {
    this.box('rust', [2.6, 0.9, 4.8], [x, 0.85, z], { rotY, texel: 1.3 });
    this.box('rust', [2.4, 0.95, 2.4], [x, 1.8, z - 0.4], { rotY, texel: 1.3 });
    this.box('ink', [2.0, 0.6, 0.08], [x, 1.9, z + 0.9], { rotY, texel: 1, solid: false });
    this.cyl('metal', 0.65, 0.45, [x, 2.4, z - 0.6], { rotY, texel: 1, seg: 12 });
    this.cyl('metal', 0.12, 2.2, [x + 0.6, 2.45, z - 1.7], { rotX: Math.PI / 2, rotY, texel: 0.8, seg: 8 });
    for (const [ox, oz] of [[-1.3, -1.5], [1.3, -1.5], [-1.3, 1.5], [1.3, 1.5]]) {
      this.cyl('rubber', 0.55, 0.36, [x + ox, 0.5, z + oz], { rotZ: Math.PI / 2, texel: 0.6 });
    }
    this.addLight(x, 1.6, z, 0xff7a2a, 5, 9, 3.2);
    for (let i = 0; i < 4; i++) {
      this.box('stripe', [0.14, 0.14, 0.14], [x + (this.rnd() - 0.5) * 1.4, 0.4 + this.rnd(), z + (this.rnd() - 0.5) * 1.8], { solid: false });
    }
  }

  /* --------------------------------------------------------------- map build */

  build() {
    const H = this.half;

    // ground
    this.groundPlane(this.map.size, this.mapId === 'dockside' ? 'floor' : this.mapId === 'crossing' ? 'sand' : 'concrete', 3);
    const outer = new THREE.PlaneGeometry(800, 800);
    scaleUV(outer, 800 / 8, 800 / 8);
    outer.rotateX(-Math.PI / 2);
    const outerMesh = new THREE.Mesh(outer, this.materials[this.mapId === 'crossing' ? 'sand' : 'floor']);
    outerMesh.position.y = -0.12;
    outerMesh.receiveShadow = true;
    this.group.add(outerMesh);
    this.shootables.push(outerMesh);

    // perimeter
    const wallH = this.mapId === 'crossing' ? 9 : 12;
    this.box('wall', [H * 2 + 4, wallH, 2.2], [0, wallH / 2, -H - 1], { texel: 2.6 });
    this.box('wall', [H * 2 + 4, wallH, 2.2], [0, wallH / 2, H + 1], { texel: 2.6 });
    this.box('wall', [2.2, wallH, H * 2 + 4], [-H - 1, wallH / 2, 0], { texel: 2.6 });
    this.box('wall', [2.2, wallH, H * 2 + 4], [H + 1, wallH / 2, 0], { texel: 2.6 });
    for (let i = -3; i <= 3; i++) {
      const o = i * 13;
      this.box('wall', [1.4, wallH, 1.0], [o, wallH / 2, -H + 0.1], { texel: 2.6 });
      this.box('wall', [1.4, wallH, 1.0], [o, wallH / 2, H - 0.1], { texel: 2.6 });
      this.box('wall', [1.0, wallH, 1.4], [-H + 0.1, wallH / 2, o], { texel: 2.6 });
      this.box('wall', [1.0, wallH, 1.4], [H - 0.1, wallH / 2, o], { texel: 2.6 });
    }
    this.box('metal', [H * 2, 0.5, 3], [0, wallH + 0.2, -H - 1], { texel: 1.4, solid: false });
    this.box('metal', [H * 2, 0.5, 3], [0, wallH + 0.2, H + 1], { texel: 1.4, solid: false });

    if (this.mapId === 'dockside') this.buildDockside();
    else if (this.mapId === 'crossing') this.buildCrossing();
    else this.buildReactor();
    // scattered clutter is placed last so it can dodge staircase approaches
    this.buildPropsShared();

    // player spawns
    this.playerSpawns = [
      new THREE.Vector3(0, 0, H - 10),
      new THREE.Vector3(-H + 10, 0, 0),
      new THREE.Vector3(H - 10, 0, 0),
      new THREE.Vector3(0, 0, -H + 10),
      new THREE.Vector3(-H * 0.5, 0, H * 0.5),
      new THREE.Vector3(H * 0.5, 0, H * 0.5),
    ];

    // guaranteed ring of drone spawns
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + 0.1;
      const r = H - 8 - (i % 3) * 2;
      this.addSpawn(Math.cos(a) * r, Math.sin(a) * r);
    }
  }

  buildPropsShared() {
    const H = this.half;
    // dust / debris scatter
    for (let i = 0; i < 130; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 8 + this.rnd() * (H - 12);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const kind = this.rnd();
      if (this.inClearZone(x, z)) continue;
      if (kind < 0.5) {
        const w = 0.14 + this.rnd() * 0.5;
        const hh = 0.05 + this.rnd() * 0.09;
        const d = 0.5 + this.rnd() * 1.2;
        const geo = new THREE.BoxGeometry(w, hh, d);
        setBoxUV(geo, w, hh, d, 0.5);
        this.detail('wood', geo, [x, hh / 2 + 0.01, z], [0, this.rnd() * Math.PI, 0]);
      } else if (kind < 0.82) {
        const rr = 0.08 + this.rnd() * 0.16;
        const geo = new THREE.DodecahedronGeometry(rr, 0);
        scaleUV(geo, 0.5, 0.5);
        this.detail('concrete', geo, [x, rr * 0.7, z], [this.rnd(), this.rnd() * Math.PI, this.rnd()]);
      } else {
        const geo = new THREE.CylinderGeometry(0.04, 0.04, 0.24, 6);
        scaleUV(geo, 1, 1);
        this.detail('metal', geo, [x, 0.04, z], [Math.PI / 2, this.rnd() * Math.PI, 0]);
      }
    }
    // puddles
    const puddleGeo = new THREE.CircleGeometry(1, 18);
    for (let i = 0; i < 12; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 10 + this.rnd() * (H - 16);
      const m = new THREE.Mesh(puddleGeo, this.puddleMat);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = this.rnd() * Math.PI;
      m.scale.set(1.4 + this.rnd() * 2.4, 1.0 + this.rnd() * 1.6, 1);
      m.position.set(Math.cos(a) * r, 0.015, Math.sin(a) * r);
      this.group.add(m);
    }
    // painted lane markings
    for (let i = -3; i <= 3; i++) {
      const geo = new THREE.PlaneGeometry(0.35, 5);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, this.stripeMat);
      m.position.set(i * 6, 0.012, H * 0.35);
      this.group.add(m);
    }
  }

  /* ------------------------------------------------------------ reactor yard */

  buildReactor() {
    const H = this.half;
    // reactor hall
    this.building({
      x: -2, z: -8, w: 30, d: 20, h: 8, wallKey: 'concrete',
      doors: { south: [-4, 4], west: [1, 5] },
      roofStuff: true,
    });
    this.roofAccess(-2, -8, 30, 20, 8, 'east');
    // reactor machine
    this.cyl('metal', 5.2, 7.2, [-2, 3.6, -10], { texel: 2, seg: 28, solid: true });
    this.cyl('lampGlass', 5.35, 0.5, [-2, 5.2, -10], { texel: 2, seg: 28 });
    this.cyl('lampGlass', 5.35, 0.5, [-2, 2.4, -10], { texel: 2, seg: 28 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.box('metal', [0.5, 7.4, 0.6], [-2 + Math.cos(a) * 5.5, 3.7, -10 + Math.sin(a) * 5.5], { rotY: -a, texel: 1.2 });
    }
    this.cyl('lampGlass', 2.2, 0.4, [-2, 7.5, -10], { texel: 2, seg: 20 });
    this.addLight(-2, 6.2, -10, 0x8fffe0, 14, 20, 1.4);
    this.addLight(-2, 2.4, -10, 0x8fffe0, 9, 13);
    // interior cover
    this.crate(-12, -12, 1.6, 0.8, 0.3, 2);
    this.crate(8, -3, 1.5, 0.75, -0.2, 2);
    this.sandbagWall(6, -14, 5, 0.2, 0, 4);
    this.container(-10, 2, 0, 'containerRed', 0, 1);
    this.container(11, -14, Math.PI / 2, 'containerTeal', 0, 1);

    // cooling towers
    this.cyl('concrete', 9, 16, [-32, 8, 20], { texel: 3, seg: 30, solid: true });
    this.cyl('ink', 7.4, 0.6, [-32, 16.2, 20], { texel: 3, seg: 30 });
    this.cyl('concrete', 5.5, 10, [30, 5, 26], { texel: 3, seg: 26, solid: true });
    this.cyl('ink', 4.5, 0.5, [30, 10.2, 26], { texel: 3, seg: 26 });

    // pipe racks
    this.pipeRack(-24, -26, 30, 'x', 5.4);
    this.pipeRack(26, 6, 22, 'z', 4.8);

    // container yard
    this.container(20, -30, 0, 'containerTeal', 0, 2);
    this.container(28, -30, 0.06, 'containerRed', 0, 1);
    this.container(24, -22, Math.PI / 2, 'containerRed', 0, 1);
    this.container(-30, -4, 0, 'containerTeal', 0, 1);
    this.container(-38, 8, Math.PI / 2, 'containerRed', 0, 2);
    this.container(34, 18, 0.1, 'containerTeal', 0, 1);
    this.container(-16, 30, Math.PI / 2, 'containerTeal', 0, 2);
    this.container(8, 30, 0, 'containerRed', 0, 1);

    // guards
    this.guardTower(-40, -40, 7);
    this.guardTower(40, 40, 7);
    // cover clusters
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3;
      const r = 24 + (i % 3) * 8;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      this.barrier(x, z, a * 0.5, 4.4);
      this.crate(x + 2.4, z + 1.6, 1.4, 0.7, a, 1);
      this.barrel(x - 2.2, z + 2.0);
    }
    this.sandbagWall(-14, 22, 6, 0.15);
    this.sandbagWall(22, 10, 5, Math.PI / 2);
    this.sandbagWall(-6, -30, 5, 0);
    for (let i = 0; i < 12; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 14 + this.rnd() * 28;
      this.barrel(Math.cos(a) * r, Math.sin(a) * r, this.rnd() < 0.5 ? 'containerTeal' : 'rust', this.rnd() < 0.2);
    }
    this.wreck(26, -8, 0.4);
    this.wreck(-28, 34, -0.7);
    for (let i = 0; i < 5; i++) {
      const x = -H + 8 + i * 11;
      this.lamp(x, H - 7, Math.PI, 0xffe8a8);
    }
    this.lamp(-H + 7, 8, Math.PI / 2, 0xffe8a8);
    this.lamp(H - 7, -12, -Math.PI / 2, 0xffe8a8);
  }

  /* ---------------------------------------------------------------- dockside */

  buildDockside() {
    const H = this.half;
    // warehouses
    this.building({ x: -26, z: -24, w: 24, d: 16, h: 7, doors: { east: [-3, 3], south: [2, 8] } });
    this.roofAccess(-26, -24, 24, 16, 7, 'east');
    this.building({ x: 28, z: 12, w: 18, d: 14, h: 6, doors: { west: [-3, 3] } });
    this.roofAccess(28, 12, 18, 14, 6, 'west');

    // container canyons
    const lanes = [
      [-38, -6, 0], [-26, -6, 0], [-14, -6, 0], [-2, -6, 0], [10, -6, 0], [22, -6, 0], [34, -6, 0],
      [-34, 26, Math.PI / 2], [-20, 26, Math.PI / 2], [-6, 26, Math.PI / 2], [8, 26, Math.PI / 2], [22, 26, Math.PI / 2],
    ];
    for (const [x, z, r] of lanes) {
      const stack = 1 + Math.floor(this.rnd() * 3);
      this.container(x, z, r, this.rnd() < 0.5 ? 'containerTeal' : 'containerRed', 0, stack);
      if (this.rnd() < 0.6) this.container(x + 8, z, r, 'containerTeal', 0, 1);
    }
    // crane
    this.box('ink', [1.2, 26, 1.2], [-40, 13, 40], { texel: 2 });
    this.box('ink', [1.2, 26, 1.2], [-28, 13, 40], { texel: 2 });
    this.box('ink', [26, 1.4, 1.6], [-34, 26, 40], { texel: 2, solid: false });
    this.box('containerRed', [3.2, 2.4, 2.4], [-22, 24, 40], { texel: 1.5, solid: false });
    this.cyl('metal', 0.14, 12, [-22, 18, 40], { texel: 1, seg: 8 });
    this.addLight(-22, 24, 40, 0xff4a3a, 6, 14, 2.2);
    this.addSpawn(-34, 36);

    // bollards + crates
    for (let i = 0; i < 10; i++) {
      const x = -H + 10 + i * 8;
      this.cyl('rust', 0.45, 1.1, [x, 0.55, -H + 7], { texel: 0.8, solid: true, seg: 12 });
    }
    for (let i = 0; i < 10; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 12 + this.rnd() * 30;
      this.crate(Math.cos(a) * r, Math.sin(a) * r, 1.4, 0.7, this.rnd(), 1 + Math.floor(this.rnd() * 2));
    }
    for (let i = 0; i < 14; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 10 + this.rnd() * 32;
      this.barrel(Math.cos(a) * r, Math.sin(a) * r, this.rnd() < 0.5 ? 'rust' : 'containerTeal');
    }
    // floodlights
    for (const [x, z, ry] of [[-40, 34, 0.8], [40, -34, 3.9], [40, 34, 2.4], [-40, -34, 5.1]]) {
      this.cyl('metal', 0.2, 12, [x, 6, z], { texel: 1, seg: 8, solid: true });
      this.box('metal', [2.4, 0.6, 0.7], [x, 12, z], { rotY: ry, texel: 1, solid: false });
      this.addLight(x, 11.6, z, 0xbfe4ff, 18, 28);
    }
    this.wreck(4, 12, 0.9);
    this.wreck(-6, -32, -0.3);
    this.billboard(-2, 36, Math.PI, 0x7fe0d0);
    this.billboard(30, -28, 0, 0xffd23f);
    // fence inside the yard
    this.fence(-H + 6, -18, 24, 'z', 3.2);
    this.pipeRack(-18, 34, 20, 'x', 4.2);
    for (let i = 0; i < 4; i++) this.lamp(-30 + i * 20, -H + 10, 0, 0xbfe4ff);
  }

  /* ---------------------------------------------------------------- crossing */

  buildCrossing() {
    const H = this.half;
    // elevated highway along X, deck at y=7
    const deckY = 7;
    for (let x = -H + 6; x <= H - 6; x += 12) {
      this.box('round', [3.2, deckY, 3.2], [x, deckY / 2, 0], { texel: 2, solid: true });
      this.box('concrete', [2.4, 0.6, 5], [x, deckY - 0.3, 0], { texel: 2, solid: false });
    }
    this.box('concrete', [H * 2 - 4, 0.7, 15], [0, deckY + 0.35, 0], { texel: 3 });
    // railings, split so the two access landings can actually reach the deck
    for (const zz of [-7.2, 7.2]) {
      this.box('round', [24, 1.1, 0.4], [-34, deckY + 1.2, zz], { texel: 2 });
      this.box('round', [20, 1.1, 0.4], [0, deckY + 1.2, zz], { texel: 2 });
      this.box('round', [24, 1.1, 0.4], [34, deckY + 1.2, zz], { texel: 2 });
      // gate posts either side of the openings
      for (const gx of [-22, -10, 10, 22]) {
        this.box('metal', [0.5, 1.6, 0.5], [gx, deckY + 1.4, zz], { texel: 1.2 });
      }
    }
    for (let x = -H + 8; x <= H - 8; x += 6) {
      this.box('metal', [0.14, 1.0, 0.14], [x, deckY + 1.9, -7.2], { texel: 1, solid: false });
      this.box('metal', [0.14, 1.0, 0.14], [x, deckY + 1.9, 7.2], { texel: 1, solid: false });
    }
    // access ramps from the dirt up to the deck
    this.stairs(-H + 12, 14, 'east', 22, 0.34, 0.9, 3.6);
    this.stairs(H - 12, -14, 'west', 22, 0.34, 0.9, 3.6);
    this.box('metal', [7, 0.4, 8], [-H + 31.5, 7.3, 10.6], { texel: 1.4 });
    this.box('metal', [7, 0.4, 8], [H - 31.5, 7.3, -10.6], { texel: 1.4 });
    // underpass props
    for (let i = 0; i < 8; i++) {
      const x = -30 + i * 9;
      this.car(x, (i % 2 ? 3.4 : -3.6), (i % 3 - 1) * 0.3, i % 2 ? 'containerRed' : 'containerTeal');
    }
    this.car(-4, 3.2, 0.5, 'containerTeal');
    this.car(12, -3.6, -0.4, 'containerRed');
    this.barrier(-20, 6, 0.1, 5);
    this.barrier(18, -6, 0.2, 5);

    // diner
    this.building({ x: -30, z: 28, w: 18, d: 12, h: 5.5, doors: { north: [-3, 3] }, roofStuff: true });
    this.roofAccess(-30, 28, 18, 12, 5.5, 'east');
    this.billboard(-30, 40, Math.PI, 0xff8a6a);
    this.addLight(-30, 3.2, 28, 0xffd0a0, 10, 16);

    // garage
    this.building({ x: 30, z: -28, w: 16, d: 12, h: 6, doors: { west: [-3, 3] } });
    this.roofAccess(30, -28, 16, 12, 6, 'west');

    // roadside clutter
    for (let i = 0; i < 12; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 14 + this.rnd() * 30;
      this.barrel(Math.cos(a) * r, Math.sin(a) * r, this.rnd() < 0.5 ? 'rust' : 'containerTeal', this.rnd() < 0.25);
    }
    for (let i = 0; i < 10; i++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 16 + this.rnd() * 28;
      this.crate(Math.cos(a) * r, Math.sin(a) * r, 1.5, 0.75, this.rnd(), 1 + Math.floor(this.rnd() * 2));
    }
    this.container(-38, -30, 0, 'containerTeal', 0, 2);
    this.container(38, 30, Math.PI / 2, 'containerRed', 0, 1);
    this.sandbagWall(0, 14, 6, 0);
    this.sandbagWall(4, -12, 5, 0.2);
    this.wreck(-12, 26, 0.6);
    this.wreck(18, 20, -0.5);
    this.guardTower(-40, 40, 6);
    for (let i = 0; i < 4; i++) this.lamp(-24 + i * 16, 18, Math.PI, 0xffd0a0);
    this.addLight(0, 9.5, 0, 0xffb0c0, 12, 24);
  }

  /* ---------------------------------------------------------------- finalise */

  finalise() {
    const glassGeos = this.batches.get('_glass') || [];
    this.batches.delete('_glass');
    this.batches.delete('_rubber');

    for (const [key, geos] of this.batches) {
      if (!geos.length) continue;
      let mat = this.materials[key];
      if (!mat) {
        if (key === 'stripe') mat = this.stripeMat;
        else if (key === 'fence') mat = this.materials.fence || this.materials.metal;
        else if (key === 'round') mat = this.materials.concrete;
        else mat = this.materials.concrete;
      }
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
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

    if (glassGeos.length) {
      const g = mergeGeometries(glassGeos, false);
      const m = new THREE.Mesh(g, this.glassMat);
      this.group.add(m);
      this.shootables.push(m);
    }
  }

  update(dt, time) {
    for (const entry of this.lights) {
      if (!entry.flicker) continue;
      const phase = entry.phase ?? 0;
      const n = Math.sin(time * 11.3 + phase) * Math.sin(time * 3.1 + phase * 2.2);
      entry.light.intensity = entry.base * (0.82 + 0.18 * n) * (Math.sin(time * entry.flicker + phase) > -0.92 ? 1 : 0.3);
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      if (o.geometry) o.geometry.dispose();
    });
    for (const entry of this.lights) entry.light.dispose?.();
  }
}

export { getComicGradient };
