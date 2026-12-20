import * as THREE from 'three';

/* ============================================================================
 * Procedural, tileable PBR texture library.
 * Everything is generated at boot from deterministic noise — no network assets.
 * Each surface yields: albedo (sRGB), tangent-space normal map, and a packed
 * ORM map (R = ambient occlusion, G = roughness, B = metalness).
 * ==========================================================================*/

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** fast deterministic integer hash → [0,1) */
function ihash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** tileable value noise with independent X/Y periods */
function vnoise(x, y, px, py, seed) {
  const X = x * px;
  const Y = y * py;
  const xi = Math.floor(X);
  const yi = Math.floor(Y);
  const fx = X - xi;
  const fy = Y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % px) + px) % px;
  const y0 = ((yi % py) + py) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const a = ihash(x0, y0, seed);
  const b = ihash(x1, y0, seed);
  const c = ihash(x0, y1, seed);
  const d = ihash(x1, y1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

/** fractal Brownian motion; px/py are the base lattice periods (keep integers) */
function fbm(x, y, px, py, octaves, seed, gain = 0.5) {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let ax = px;
  let ay = py;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x, y, Math.max(1, Math.round(ax)), Math.max(1, Math.round(ay)), seed + i * 977);
    norm += amp;
    amp *= gain;
    ax *= 2;
    ay *= 2;
  }
  return sum / norm;
}

/** ridged noise — sharp creases, good for cracks and veins */
function ridge(x, y, px, py, octaves, seed) {
  const n = fbm(x, y, px, py, octaves, seed);
  return 1 - Math.abs(n * 2 - 1);
}

function makeDataTexture(data, size, colorSpace, anisotropy) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = colorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a PBR surface from a per-pixel sampler.
 * sampler(u, v, px, py) -> { h, r, g, b, rough, metal, ao }
 */
function buildSurface(size, sampler, anisotropy = 4) {
  const n = size * size;
  const albedo = new Uint8Array(n * 4);
  const orm = new Uint8Array(n * 4);
  const height = new Float32Array(n);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const s = sampler(x / size, y / size, x, y);
      height[i] = s.h;
      const o = i * 4;
      albedo[o] = clamp01(s.r) * 255;
      albedo[o + 1] = clamp01(s.g) * 255;
      albedo[o + 2] = clamp01(s.b) * 255;
      albedo[o + 3] = 255;
      orm[o] = clamp01(s.ao ?? 1) * 255;
      orm[o + 1] = clamp01(s.rough ?? 0.8) * 255;
      orm[o + 2] = clamp01(s.metal ?? 0) * 255;
      orm[o + 3] = 255;
    }
  }

  const normal = new Uint8Array(n * 4);
  const strength = 2.2;
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * size + x) * 4;
      normal[o] = (nx * 0.5 + 0.5) * 255;
      normal[o + 1] = (ny * 0.5 + 0.5) * 255;
      normal[o + 2] = (nz * 0.5 + 0.5) * 255;
      normal[o + 3] = 255;
    }
  }

  return {
    albedo,
    map: makeDataTexture(albedo, size, THREE.SRGBColorSpace, anisotropy),
    normalMap: makeDataTexture(normal, size, THREE.NoColorSpace, anisotropy),
    orm: makeDataTexture(orm, size, THREE.NoColorSpace, anisotropy),
  };
}

/* ------------------------------------------------------------------ surfaces */

function concreteSample(u, v, px, py) {
  const f = fbm(u, v, 8, 8, 4, 11);
  const grain = fbm(u, v, 96, 96, 3, 23);
  const big = fbm(u, v, 2, 2, 4, 37);
  const crack = ridge(u, v, 5, 5, 5, 51);
  const crackMask = smoothstep(0.965, 0.998, crack);
  const speck = ihash(px, py, 91);
  const isStone = speck > 0.982 ? 1 : 0;

  let base = 0.5 + (f - 0.5) * 0.16 + (grain - 0.5) * 0.2;
  base *= 0.78 + big * 0.32;
  base *= 1 - crackMask * 0.5;
  if (isStone) base *= 0.58;
  if (speck < 0.012) base *= 1.16;

  const h = f * 0.55 + grain * 0.4 - crackMask * 0.22;
  const stain = smoothstep(0.55, 0.78, big);
  const rough = 0.84 + (grain - 0.5) * 0.1 - stain * 0.16 - isStone * 0.12;
  return {
    h,
    r: base * 1.02,
    g: base,
    b: base * 0.93,
    rough,
    metal: 0.0,
    ao: 0.72 + h * 0.3,
  };
}

function floorSample(u, v, px, py) {
  const f = fbm(u, v, 10, 10, 4, 61);
  const grain = fbm(u, v, 128, 128, 3, 71);
  const big = fbm(u, v, 3, 3, 4, 83);
  const crack = ridge(u, v, 4, 4, 5, 97);
  const crackMask = smoothstep(0.972, 0.999, crack);
  const oil = smoothstep(0.58, 0.8, fbm(u, v, 2, 2, 3, 131));
  const stainPatch = smoothstep(0.62, 0.85, big);

  let base = 0.34 + (f - 0.5) * 0.2 + (grain - 0.5) * 0.19;
  base *= 0.72 + big * 0.4;
  base *= 1 - crackMask * 0.55;
  base *= 1 - oil * 0.35;

  const h = f * 0.5 + grain * 0.35 - crackMask * 0.25;
  const speck = ihash(px, py, 151);
  if (speck > 0.988) base *= 0.66;

  const rough = 0.8 + (grain - 0.5) * 0.1 - stainPatch * 0.1 - oil * 0.5;
  return {
    h,
    r: base * 1.02,
    g: base * 0.99,
    b: base * 0.94,
    rough,
    metal: oil * 0.06,
    ao: 0.7 + h * 0.34,
  };
}

function wallSample(u, v, px, py) {
  const f = fbm(u, v, 8, 8, 4, 211);
  const grain = fbm(u, v, 96, 96, 3, 223);
  const streak = fbm(u, v, 24, 2, 4, 227);
  const seam = Math.max(smoothstep(0.0, 0.012, u) * smoothstep(1.0, 0.988, u), smoothstep(0.0, 0.02, v) * smoothstep(1.0, 0.98, v));
  const seamLine = 1 - seam;
  const stainMask = smoothstep(0.5, 0.8, streak);

  let base = 0.56 + (f - 0.5) * 0.14 + (grain - 0.5) * 0.16;
  base *= 0.82 + fbm(u, v, 2, 2, 3, 233) * 0.26;
  base *= 1 - stainMask * 0.22;
  base *= 1 - seamLine * 0.35;

  const h = f * 0.4 + grain * 0.35 - seamLine * 0.4;
  return {
    h,
    r: base,
    g: base * 0.98,
    b: base * 0.92,
    rough: 0.88 - stainMask * 0.1,
    metal: 0,
    ao: 0.55 + h * 0.45 - seamLine * 0.25,
  };
}

function metalSample(u, v, px, py) {
  const brushed = fbm(u, v, 4, 160, 3, 311);
  const blotch = fbm(u, v, 4, 4, 4, 317);
  const scratch = ridge(u, v, 160, 3, 2, 331);
  const scratchMask = smoothstep(0.93, 0.995, scratch);
  let base = 0.2 + (brushed - 0.5) * 0.12 + (blotch - 0.5) * 0.1;
  base += scratchMask * 0.22;
  const h = brushed * 0.4 + blotch * 0.3 + scratchMask * 0.3;
  return {
    h,
    r: base,
    g: base * 1.01,
    b: base * 1.04,
    rough: 0.3 + (blotch - 0.5) * 0.16 - scratchMask * 0.1,
    metal: 1.0,
    ao: 0.8 + h * 0.2,
  };
}

function gunmetalSample(u, v, px, py) {
  const brushed = fbm(u, v, 2, 220, 3, 401);
  const blotch = fbm(u, v, 6, 6, 4, 409);
  const wear = smoothstep(0.62, 0.78, fbm(u, v, 5, 5, 4, 419));
  let base = 0.11 + (brushed - 0.5) * 0.05 + (blotch - 0.5) * 0.05;
  base += wear * 0.09;
  return {
    h: brushed * 0.6 + blotch * 0.4,
    r: base * 1.02,
    g: base,
    b: base * 0.97,
    rough: 0.28 + (blotch - 0.5) * 0.14 + wear * 0.12,
    metal: 1,
    ao: 0.9,
  };
}

function paintedSample(u, v, px, py) {
  const f = fbm(u, v, 8, 8, 4, 501);
  const chipNoise = fbm(u, v, 10, 10, 4, 509);
  const rusty = fbm(u, v, 14, 5, 4, 521);
  const chip = smoothstep(0.66, 0.69, chipNoise);
  const rustMask = smoothstep(0.6, 0.75, rusty) * (0.3 + chip * 0.7);
  const paint = [0.2, 0.225, 0.17];
  const bare = 0.34 + (f - 0.5) * 0.1;
  const rustCol = [0.38, 0.17, 0.09];
  const r = lerp(lerp(paint[0], bare, chip), rustCol[0], rustMask * 0.85);
  const g = lerp(lerp(paint[1], bare, chip), rustCol[1], rustMask * 0.85);
  const b = lerp(lerp(paint[2], bare, chip), rustCol[2], rustMask * 0.85);
  return {
    h: f * 0.5 + chip * 0.3 + rustMask * 0.2,
    r,
    g,
    b,
    rough: lerp(lerp(0.6, 0.32, chip), 0.92, rustMask),
    metal: lerp(lerp(0.05, 0.95, chip), 0.25, rustMask),
    ao: 0.85 + f * 0.15,
  };
}

function rustSample(u, v, px, py) {
  const f = fbm(u, v, 8, 8, 5, 601);
  const flake = fbm(u, v, 40, 40, 3, 607);
  const big = fbm(u, v, 3, 3, 4, 613);
  let t = clamp01(f * 1.2 + (big - 0.5) * 0.6);
  const base = 0.18 + t * 0.3 + (flake - 0.5) * 0.16;
  return {
    h: f * 0.7 + flake * 0.3,
    r: base * 1.65,
    g: base * 0.85,
    b: base * 0.45,
    rough: 0.92 - flake * 0.1,
    metal: 0.35,
    ao: 0.7 + f * 0.3,
  };
}

function woodSample(u, v, px, py) {
  const boards = 4;
  const bv = v * boards;
  const board = Math.floor(bv);
  const localV = bv - board;
  const seam = smoothstep(0.0, 0.06, localV) * smoothstep(1.0, 0.94, localV);
  const seamLine = 1 - seam;
  const boardTint = ihash(board, 0, 701) * 0.35;
  const grain = fbm(u, localV, 5, 90, 4, 709 + board);
  const fibers = fbm(u, localV, 60, 6, 3, 719);
  const knot = smoothstep(0.85, 1.0, ridge(u, localV, 7, 4, 3, 727)) * 0.6;
  let base = 0.3 + boardTint + (grain - 0.5) * 0.14 + (fibers - 0.5) * 0.07 - knot * 0.2;
  base *= 0.82 + seam * 0.25;

  return {
    h: grain * 0.5 + fibers * 0.35 - seamLine * 0.3,
    r: base * 1.42,
    g: base * 1.05,
    b: base * 0.7,
    rough: 0.72 + (fibers - 0.5) * 0.12,
    metal: 0,
    ao: 0.7 + seam * 0.3,
  };
}

function sandbagSample(u, v, px, py) {
  const weaveX = Math.sin(u * Math.PI * 2 * 48) * 0.5 + 0.5;
  const weaveY = Math.sin(v * Math.PI * 2 * 48) * 0.5 + 0.5;
  const weave = weaveX * 0.5 + weaveY * 0.5;
  const f = fbm(u, v, 24, 24, 4, 801);
  const dirt = smoothstep(0.55, 0.8, fbm(u, v, 3, 3, 3, 811));
  let base = 0.42 + (f - 0.5) * 0.14 + (weave - 0.5) * 0.12;
  base *= 1 - dirt * 0.35;
  return {
    h: f * 0.5 + weave * 0.5,
    r: base * 1.16,
    g: base * 1.05,
    b: base * 0.78,
    rough: 0.93,
    metal: 0,
    ao: 0.65 + weave * 0.35,
  };
}

function containerSample(tintR, tintG, tintB, seed) {
  return (u, v, px, py) => {
    const rib = Math.sin(u * Math.PI * 2 * 12);
    const ribN = rib * 0.5 + 0.5;
    const f = fbm(u, v, 6, 6, 4, seed);
    const rustStreak = fbm(u, v, 26, 3, 4, seed + 7);
    const rust = smoothstep(0.6, 0.86, rustStreak) * smoothstep(0.0, 0.55, v);
    const dent = smoothstep(0.72, 0.9, fbm(u, v, 4, 4, 3, seed + 13));
    const shade = 0.8 + ribN * 0.22 + (f - 0.5) * 0.12 + dent * 0.06;
    const rustCol = [0.36, 0.16, 0.08];
    const k = rust * 0.9;
    return {
      h: ribN * 0.75 + f * 0.25,
      r: lerp(tintR * shade, rustCol[0], k),
      g: lerp(tintG * shade, rustCol[1], k),
      b: lerp(tintB * shade, rustCol[2], k),
      rough: lerp(0.5 + (f - 0.5) * 0.14, 0.94, rust),
      metal: lerp(0.55, 0.2, rust),
      ao: 0.6 + ribN * 0.4,
    };
  };
}

function sandSample(u, v, px, py) {
  const f = fbm(u, v, 200, 200, 4, 901);
  const dune = fbm(u, v, 6, 6, 3, 907);
  const pebble = ihash(px, py, 911);
  let base = 0.44 + (f - 0.5) * 0.22 + (dune - 0.5) * 0.1;
  if (pebble > 0.99) base *= 0.6;
  return {
    h: f * 0.8 + dune * 0.2,
    r: base * 1.12,
    g: base * 1.02,
    b: base * 0.8,
    rough: 0.96,
    metal: 0,
    ao: 0.8 + f * 0.2,
  };
}

/* ------------------------------------------------------------------ materials */

/* -------------------------------------------------------------- comic look */

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Quantise a generated albedo into flat "printed" bands with a dot dither. */
function posterizeAlbedo(albedo, size, levels = 6, saturation = 1.3, contrast = 1.12) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      let r = albedo[o] / 255;
      let g = albedo[o + 1] / 255;
      let b = albedo[o + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = l + (r - l) * saturation;
      g = l + (g - l) * saturation;
      b = l + (b - l) * saturation;
      r = (r - 0.5) * contrast + 0.5;
      g = (g - 0.5) * contrast + 0.5;
      b = (b - 0.5) * contrast + 0.5;
      const d = (BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * (0.9 / levels);
      albedo[o] = Math.round(clamp01((Math.round(clamp01(r) * levels) / levels) + d) * 255);
      albedo[o + 1] = Math.round(clamp01((Math.round(clamp01(g) * levels) / levels) + d) * 255);
      albedo[o + 2] = Math.round(clamp01((Math.round(clamp01(b) * levels) / levels) + d) * 255);
    }
  }
}

let gradientMap = null;
/** 5 hard cel bands shared by every toon material. */
export function getComicGradient() {
  if (gradientMap) return gradientMap;
  const steps = [0.3, 0.52, 0.72, 0.88, 1.0];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => {
    data[i * 4] = v * 255;
    data[i * 4 + 1] = v * 255;
    data[i * 4 + 2] = v * 255;
    data[i * 4 + 3] = 255;
  });
  gradientMap = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  gradientMap.minFilter = THREE.NearestFilter;
  gradientMap.magFilter = THREE.NearestFilter;
  gradientMap.generateMipmaps = false;
  gradientMap.needsUpdate = true;
  return gradientMap;
}

function toon(mat, opts = {}) {
  const m = new THREE.MeshToonMaterial({
    map: mat.map,
    normalMap: mat.normalMap,
    aoMap: mat.orm,
    aoMapIntensity: 0.8,
    gradientMap: getComicGradient(),
    color: opts.color ?? 0xffffff,
  });
  m.normalScale.setScalar(opts.normalScale ?? 0.45);
  return m;
}

/* ------------------------------------------------------------------ materials */

export async function createMaterials(anisotropy = 4, onProgress = null) {
  const jobs = [
    ['concrete', 512, concreteSample, { normalScale: 0.6 }],
    ['floor', 512, floorSample, { normalScale: 0.55 }],
    ['wall', 512, wallSample, { normalScale: 0.5 }],
    ['metal', 512, metalSample, { normalScale: 0.4 }],
    ['gunmetal', 256, gunmetalSample, { normalScale: 0.35 }],
    ['painted', 512, paintedSample, { normalScale: 0.45 }],
    ['rust', 256, rustSample, { normalScale: 0.6 }],
    ['wood', 512, woodSample, { normalScale: 0.6 }],
    ['sandbag', 256, sandbagSample, { normalScale: 0.7 }],
    ['containerTeal', 512, containerSample(0.1, 0.27, 0.3, 1001), { normalScale: 0.7 }],
    ['containerRed', 512, containerSample(0.42, 0.13, 0.09, 1101), { normalScale: 0.7 }],
    ['sand', 512, sandSample, { normalScale: 0.5 }],
  ];

  const out = {};
  for (let i = 0; i < jobs.length; i++) {
    const [name, size, sampler, opts] = jobs[i];
    const surface = buildSurface(size, sampler, anisotropy);
    posterizeAlbedo(surface.albedo, size);
    out[name] = toon(surface, opts);
    onProgress?.((i + 1) / jobs.length, name);
    // let the loading UI paint between surfaces
    await new Promise((r) => setTimeout(r, 0));
  }

  out.lampGlass = new THREE.MeshBasicMaterial({ color: 0xfff0b0 });
  out.rubber = new THREE.MeshToonMaterial({ color: 0x1f2024, gradientMap: getComicGradient() });
  out.darkSteel = new THREE.MeshToonMaterial({ color: 0x4b5158, gradientMap: getComicGradient() });
  out.ink = new THREE.MeshBasicMaterial({ color: 0x14131a });
  return out;
}

/* ------------------------------------------------------------------ sprites */

function canvasTexture(size, draw, colorSpace = THREE.SRGBColorSpace) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = colorSpace;
  tex.needsUpdate = true;
  return tex;
}

function strokePath(ctx, fill, stroke, width) {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

/** Generate the comic-book sprite atlas. */
export function createSpriteTextures() {
  const glow = canvasTexture(128, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,240,200,0.55)');
    g.addColorStop(0.62, 'rgba(255,190,90,0.16)');
    g.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  // bold starburst: muzzle flashes, explosions, impact pops
  const star = canvasTexture(256, (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    const points = 14;
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
      const r = s * (i % 2 === 0 ? 0.46 : 0.19) * (0.82 + Math.random() * 0.3);
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    strokePath(ctx, '#ffe25a', '#16141c', 9);
    // hot core
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.15, 0, Math.PI * 2);
    strokePath(ctx, '#fffbe8', '#16141c', 6);
  });

  // blue-white plasma burst
  const starBlue = canvasTexture(256, (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    const points = 12;
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
      const r = s * (i % 2 === 0 ? 0.44 : 0.18) * (0.8 + Math.random() * 0.3);
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    strokePath(ctx, '#9fd8ff', '#141a2c', 9);
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.14, 0, Math.PI * 2);
    strokePath(ctx, '#ffffff', '#141a2c', 6);
  });

  // comic smoke puff
  const puff = canvasTexture(256, (ctx, s) => {
    const blobs = [
      [0.5, 0.58, 0.24], [0.32, 0.6, 0.18], [0.68, 0.6, 0.18],
      [0.42, 0.42, 0.19], [0.6, 0.42, 0.16], [0.5, 0.7, 0.2],
    ];
    ctx.beginPath();
    for (const [x, y, r] of blobs) {
      ctx.moveTo(x * s + r * s, y * s);
      ctx.arc(x * s, y * s, r * s, 0, Math.PI * 2);
    }
    ctx.fillStyle = '#f4f0e6';
    ctx.fill();
    ctx.strokeStyle = '#17151d';
    ctx.lineWidth = 8;
    ctx.stroke();
    // inner shading arcs
    ctx.strokeStyle = 'rgba(23,21,29,0.35)';
    ctx.lineWidth = 4;
    for (const [x, y, r] of blobs) {
      ctx.beginPath();
      ctx.arc(x * s, y * s, r * s * 0.72, 0.5, 2.4);
      ctx.stroke();
    }
  });

  // ink bullet hole
  const hole = canvasTexture(128, (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    ctx.beginPath();
    const spikes = 9;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const r = s * (i % 2 === 0 ? 0.4 : 0.16) * (0.7 + Math.random() * 0.5);
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    strokePath(ctx, '#17151d', '#17151d', 4);
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = '#000000';
    ctx.fill();
  });

  // impact ring
  const ring = canvasTexture(128, (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.36, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff4d0';
    ctx.lineWidth = 16;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.36, 0, Math.PI * 2);
    ctx.strokeStyle = '#17151d';
    ctx.lineWidth = 4;
    ctx.stroke();
  });

  // puffy sky cloud with heavy ink
  const cloud = canvasTexture(512, (ctx, s) => {
    const blobs = [
      [0.5, 0.62, 0.17], [0.33, 0.66, 0.13], [0.67, 0.66, 0.14],
      [0.42, 0.48, 0.14], [0.58, 0.5, 0.12], [0.24, 0.7, 0.09], [0.76, 0.7, 0.1],
    ];
    ctx.beginPath();
    for (const [x, y, r] of blobs) {
      ctx.moveTo(x * s + r * s, y * s);
      ctx.arc(x * s, y * s, r * s, 0, Math.PI * 2);
    }
    ctx.fillStyle = '#fdf6e3';
    ctx.fill();
    ctx.strokeStyle = '#1b1a22';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.save();
    ctx.fillStyle = 'rgba(150,178,206,0.35)';
    ctx.translate(s * 0.52, s * 0.75);
    ctx.scale(1, 0.23);
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // comic sun with rays
  const sun = canvasTexture(256, (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const w = 0.12;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a - w) * s * 0.22, Math.sin(a - w) * s * 0.22);
      ctx.lineTo(Math.cos(a) * s * 0.49, Math.sin(a) * s * 0.49);
      ctx.lineTo(Math.cos(a + w) * s * 0.22, Math.sin(a + w) * s * 0.22);
      ctx.closePath();
      ctx.fillStyle = '#ffd23f';
      ctx.fill();
      ctx.strokeStyle = '#1b1a22';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3b0';
    ctx.fill();
    ctx.strokeStyle = '#1b1a22';
    ctx.lineWidth = 6;
    ctx.stroke();
  });

  return { glow, flash: star, star, starBlue, smoke: puff, puff, hole, ring, cloud, sun };
}

/* ------------------------------------------------------------------ uv utils */

/** Re-map BoxGeometry UVs so texture density is in world units. */
export function setBoxUV(geometry, w, h, d, texel = 2) {
  const uv = geometry.attributes.uv;
  const faceScales = [
    [d / texel, h / texel], // +X
    [d / texel, h / texel], // -X
    [w / texel, d / texel], // +Y
    [w / texel, d / texel], // -Y
    [w / texel, h / texel], // +Z
    [w / texel, h / texel], // -Z
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faceScales[f];
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
  return geometry;
}

export function scaleUV(geometry, su, sv) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geometry;
}
