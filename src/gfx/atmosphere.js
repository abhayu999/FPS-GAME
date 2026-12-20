import * as THREE from 'three';

/**
 * Comic-book sky: a banded gradient dome with printed halftone dots, a huge
 * ink-outlined sun, drifting puffy clouds, flat silhouettes on the horizon and
 * a matching directional sun rig. Palettes are swappable per map.
 */
export function createAtmosphere(renderer, scene, quality = 'cinematic', palette) {
  void renderer;
  const skyGeo = new THREE.SphereGeometry(470, 32, 16);
  const skyUniforms = {
    topColor: { value: new THREE.Color(0x2f7fc4) },
    horizonColor: { value: new THREE.Color(0xffd28a) },
    groundColor: { value: new THREE.Color(0xc99f63) },
    sunColor: { value: new THREE.Color(0xfff3c0) },
    sunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
    bands: { value: 9.0 },
    dotSize: { value: 26.0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform vec3 topColor, horizonColor, groundColor, sunColor, sunDir;
      uniform float bands, dotSize;
      void main() {
        vec3 dir = normalize(vDir);
        float h = dir.y;
        vec3 col = mix(groundColor, horizonColor, smoothstep(-0.18, 0.06, h));
        col = mix(col, topColor, smoothstep(0.05, 0.55, h));
        // hard cel bands
        col = floor(col * bands + 0.5) / bands;
        // sun disc and concentric comic rings
        float d = max(dot(dir, normalize(sunDir)), 0.0);
        float disc = smoothstep(0.9975, 0.9985, d);
        float ring = smoothstep(0.982, 0.984, d) * (1.0 - smoothstep(0.988, 0.99, d));
        col = mix(col, sunColor, ring * 0.55);
        col = mix(col, vec3(1.0, 0.99, 0.92), disc);
        // printed halftone dots in the upper sky
        vec2 cell = floor(gl_FragCoord.xy / dotSize);
        vec2 f = fract(gl_FragCoord.xy / dotSize) - 0.5;
        float dotMask = 1.0 - smoothstep(0.16, 0.24, length(f));
        col = mix(col, vec3(1.0), dotMask * 0.055 * smoothstep(0.1, 0.7, h));
        // paper grain
        float g = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        col += (g - 0.5) * 0.012;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  // ------------------------------------------------------------------ sun rig
  const sunDirection = new THREE.Vector3();
  const sun = new THREE.DirectionalLight(0xfff0c0, 2.9);
  sun.castShadow = true;
  const shadowSize = quality === 'performance' ? 1024 : quality === 'balanced' ? 2048 : 3072;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = quality === 'performance' ? 1.5 : 2.2;
  const cam = sun.shadow.camera;
  cam.left = -72;
  cam.right = 72;
  cam.top = 72;
  cam.bottom = -72;
  cam.near = 1;
  cam.far = 320;
  cam.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xbfe0ff, 0xb08a5e, 1.0);
  scene.add(hemi);

  const fill = new THREE.DirectionalLight(0xbfd0ff, 0.35);
  scene.add(fill);

  scene.fog = new THREE.FogExp2(0xf0c489, 0.0042);

  // -------------------------------------------------------------- sun + clouds
  const cloudTex = palette?.cloudTexture || null;
  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: palette?.sunTexture || null,
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.NormalBlending,
  }));
  sunSprite.scale.setScalar(150);
  sunSprite.renderOrder = -9;
  scene.add(sunSprite);

  const clouds = new THREE.Group();
  clouds.name = 'comic-clouds';
  scene.add(clouds);

  const cloudData = [];
  let seed = 20260101;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 16; i++) {
    const mat = new THREE.SpriteMaterial({
      map: cloudTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      fog: false,
    });
    const sprite = new THREE.Sprite(mat);
    const a = rand() * Math.PI * 2;
    const r = 170 + rand() * 190;
    const y = 80 + rand() * 120;
    sprite.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    const s = 90 + rand() * 130;
    sprite.scale.set(s * (1.6 + rand() * 0.7), s, 1);
    sprite.userData.speed = 0.6 + rand() * 1.1;
    sprite.userData.radius = r;
    sprite.userData.angle = a;
    sprite.userData.baseY = y;
    sprite.userData.phase = rand() * 10;
    clouds.add(sprite);
    cloudData.push(sprite);
  }

  // -------------------------------------------------------- distant silhouettes
  const distant = new THREE.Group();
  distant.name = 'distant';
  const farMat = new THREE.MeshBasicMaterial({ color: 0x8d6f52, fog: true });
  const ruinMat = new THREE.MeshBasicMaterial({ color: 0x6f5642, fog: true });

  const hillGeo = new THREE.ConeGeometry(1, 1, 6, 1);
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2 + rand() * 0.12;
    const r = 170 + rand() * 110;
    const h = 16 + rand() * 34;
    const w = 40 + rand() * 70;
    const m = new THREE.Mesh(hillGeo, farMat);
    m.position.set(Math.cos(a) * r, h * 0.3 - 4, Math.sin(a) * r);
    m.scale.set(w, h, w * (0.7 + rand() * 0.5));
    m.rotation.y = rand() * Math.PI;
    distant.add(m);
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + rand() * 0.24;
    const r = 112 + rand() * 46;
    const h = 10 + rand() * 30;
    const w = 9 + rand() * 18;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * 0.8), ruinMat);
    m.position.set(Math.cos(a) * r, h * 0.5 - 2, Math.sin(a) * r);
    m.rotation.y = rand() * Math.PI;
    distant.add(m);
  }
  // radio mast
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.4, 74, 6), ruinMat);
  mast.position.set(-132, 35, -104);
  distant.add(mast);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3322 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 8), beaconMat);
  beacon.position.set(-132, 72, -104);
  distant.add(beacon);
  distant.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  scene.add(distant);

  // ------------------------------------------------------------------- dust
  const dustCount = quality === 'performance' ? 260 : 620;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (rand() - 0.5) * 110;
    dustPos[i * 3 + 1] = rand() * 18 + 0.2;
    dustPos[i * 3 + 2] = (rand() - 0.5) * 110;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    size: 0.07,
    color: 0xfff6e2,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  let time = 0;
  const beaconBase = new THREE.Color(0xff3322);
  const beaconOff = new THREE.Color(0x220806);

  function applyPalette(p) {
    if (!p) return;
    skyUniforms.topColor.value.setHex(p.skyTop);
    skyUniforms.horizonColor.value.setHex(p.skyHorizon);
    skyUniforms.groundColor.value.setHex(p.groundColor);
    skyUniforms.sunColor.value.setHex(p.sunColor);
    scene.fog.color.setHex(p.fog);
    scene.fog.density = p.fogDensity;
    sun.color.setHex(p.sunColor);
    sun.intensity = p.sunIntensity;
    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGround);
    hemi.intensity = p.hemiIntensity;
    fill.color.setHex(p.hemiSky);
    farMat.color.setHex(p.far);
    ruinMat.color.setHex(new THREE.Color(p.far).multiplyScalar(0.78).getHex());
    dustMat.color.setHex(p.paper);
    for (const c of cloudData) c.material.color.setHex(p.paper);

    const elev = THREE.MathUtils.degToRad(p.sunElevation);
    const azim = THREE.MathUtils.degToRad(p.sunAzimuth);
    sunDirection.setFromSphericalCoords(1, Math.PI / 2 - elev, azim);
    sun.position.copy(sunDirection).multiplyScalar(110);
    sun.target.position.set(0, 0, 0);
    sun.target.updateMatrixWorld();
    fill.position.copy(sunDirection).multiplyScalar(-70).setY(40);
    skyUniforms.sunDir.value.copy(sunDirection);
    sunSprite.position.copy(sunDirection).multiplyScalar(430);
    sunSprite.material.color.setHex(p.sunColor);
  }

  applyPalette(palette || {
    skyTop: 0x2f7fc4, skyHorizon: 0xffd28a, groundColor: 0xc99f63, fog: 0xf0c489,
    fogDensity: 0.0042, sunColor: 0xfff0c0, sunIntensity: 2.9, sunElevation: 34,
    sunAzimuth: 62, hemiSky: 0xbfe0ff, hemiGround: 0xb08a5e, hemiIntensity: 1.0,
    far: 0x8d6f52, paper: 0xfff6e2,
  });

  function update(dt) {
    time += dt;
    const arr = dustGeo.attributes.position.array;
    for (let i = 0; i < dustCount; i++) {
      arr[i * 3] += dt * 0.4;
      arr[i * 3 + 1] += Math.sin(time * 0.7 + i) * dt * 0.06;
      if (arr[i * 3] > 55) arr[i * 3] = -55;
    }
    dustGeo.attributes.position.needsUpdate = true;
    for (const c of cloudData) {
      const d = c.userData;
      d.angle += dt * 0.0055 * d.speed;
      c.position.x = Math.cos(d.angle) * d.radius;
      c.position.z = Math.sin(d.angle) * d.radius;
      c.position.y = d.baseY + Math.sin(time * 0.22 + d.phase) * 2.4;
    }
    const on = Math.sin(time * 2.2) > 0.5;
    beaconMat.color.copy(on ? beaconBase : beaconOff);
  }

  return { sky, sun, sunDirection, hemi, fill, dust, distant, clouds, sunSprite, update, applyPalette };
}
