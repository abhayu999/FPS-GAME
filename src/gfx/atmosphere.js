import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

/**
 * Golden-hour sky dome + image based lighting + sun rig.
 * The sky is rendered into a PMREM probe so every PBR surface gets correct
 * environment reflections and ambient bounce.
 */
export function createAtmosphere(renderer, scene, quality = 'cinematic') {
  const sky = new Sky();
  sky.scale.setScalar(700);
  sky.frustumCulled = false;
  const uniforms = sky.material.uniforms;
  uniforms.turbidity.value = 5.2;
  uniforms.rayleigh.value = 2.1;
  uniforms.mieCoefficient.value = 0.0065;
  uniforms.mieDirectionalG.value = 0.84;
  uniforms.cloudCoverage.value = 0.42;
  uniforms.cloudDensity.value = 0.55;
  uniforms.cloudElevation.value = 0.62;
  uniforms.cloudScale.value = 0.00018;
  uniforms.showSunDisc.value = 1;

  const sunDirection = new THREE.Vector3();
  const elevation = THREE.MathUtils.degToRad(26);
  const azimuth = THREE.MathUtils.degToRad(58);
  sunDirection.setFromSphericalCoords(1, Math.PI / 2 - elevation, azimuth);
  uniforms.sunPosition.value.copy(sunDirection);

  // The probe is rendered from a dedicated scene that still owns the sky mesh,
  // with a dull ground disc so the IBL has something to bounce off.
  const skyScene = new THREE.Scene();
  skyScene.add(sky);
  const envGround = new THREE.Mesh(
    new THREE.CircleGeometry(340, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x3b3227 }),
  );
  envGround.position.y = -6;
  skyScene.add(envGround);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromScene(skyScene, 0.02, 1, 1000000);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.9;

  // now hand the sky over to the visible scene
  skyScene.remove(envGround);
  envGround.geometry.dispose();
  envGround.material.dispose();
  scene.add(sky);

  // Sun
  const sun = new THREE.DirectionalLight(0xffd7a8, 4.2);
  sun.position.copy(sunDirection).multiplyScalar(90);
  sun.castShadow = true;
  const shadowSize = quality === 'performance' ? 1024 : quality === 'balanced' ? 2048 : 3072;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.028;
  sun.shadow.radius = quality === 'performance' ? 2 : 3.5;
  sun.shadow.blurSamples = 12;
  const cam = sun.shadow.camera;
  cam.left = -42;
  cam.right = 42;
  cam.top = 42;
  cam.bottom = -42;
  cam.near = 1;
  cam.far = 260;
  cam.updateProjectionMatrix();
  sun.target.position.set(0, 0, 0);
  scene.add(sun);
  scene.add(sun.target);

  // cool sky bounce / warm ground bounce
  const hemi = new THREE.HemisphereLight(0x9fb6d8, 0x4a3a2a, 0.55);
  scene.add(hemi);

  // subtle rim light from the opposite side keeps silhouettes readable
  const fill = new THREE.DirectionalLight(0x88a4c8, 0.5);
  fill.position.set(-sunDirection.x * 50, 26, -sunDirection.z * 50);
  scene.add(fill);

  // Fog matched to the horizon so geometry melts into the haze
  scene.fog = new THREE.FogExp2(0x9a9083, 0.0068);

  // ------------------------------------------------ distant scenery silhouette
  const distant = new THREE.Group();
  distant.name = 'distant';
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x3a352d, roughness: 1, metalness: 0 });
  const ruinMat = new THREE.MeshStandardMaterial({ color: 0x2b2a27, roughness: 0.95, metalness: 0.05 });

  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  // rolling dunes / hills
  const hillGeo = new THREE.ConeGeometry(1, 1, 7, 1);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rand() * 0.16;
    const r = 150 + rand() * 90;
    const h = 14 + rand() * 26;
    const w = 45 + rand() * 60;
    const m = new THREE.Mesh(hillGeo, hillMat);
    m.position.set(Math.cos(a) * r, h * 0.32 - 2, Math.sin(a) * r);
    m.scale.set(w, h, w * (0.7 + rand() * 0.6));
    m.rotation.y = rand() * Math.PI;
    distant.add(m);
  }

  // broken skyline blocks
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rand() * 0.3;
    const r = 105 + rand() * 55;
    const h = 8 + rand() * 26;
    const w = 8 + rand() * 16;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * 0.8), ruinMat);
    m.position.set(Math.cos(a) * r, h * 0.5 - 1, Math.sin(a) * r);
    m.rotation.y = rand() * Math.PI;
    distant.add(m);
  }

  // radio mast with beacon
  const mast = new THREE.Group();
  const mastGeo = new THREE.CylinderGeometry(0.35, 1.1, 62, 6);
  const mastMesh = new THREE.Mesh(mastGeo, ruinMat);
  mastMesh.position.y = 31;
  mast.add(mastMesh);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3322 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 8), beaconMat);
  beacon.position.y = 62;
  mast.add(beacon);
  mast.position.set(-118, 0, -88);
  distant.add(mast);

  distant.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
      o.frustumCulled = true;
    }
  });
  scene.add(distant);

  // dust motes drifting through the light
  const dustCount = quality === 'performance' ? 350 : 900;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (rand() - 0.5) * 80;
    dustPos[i * 3 + 1] = rand() * 14 + 0.2;
    dustPos[i * 3 + 2] = (rand() - 0.5) * 80;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    size: 0.035,
    color: 0xffe6c4,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  let time = 0;
  const beaconBase = new THREE.Color(0xff3322);
  const beaconOff = new THREE.Color(0x220806);

  function update(dt) {
    time += dt;
    uniforms.time.value = time;
    // slow drifting dust
    const arr = dustGeo.attributes.position.array;
    for (let i = 0; i < dustCount; i++) {
      arr[i * 3] += dt * 0.16;
      arr[i * 3 + 1] += Math.sin(time * 0.7 + i) * dt * 0.045;
      if (arr[i * 3] > 40) arr[i * 3] = -40;
    }
    dustGeo.attributes.position.needsUpdate = true;
    // beacon blink
    const on = Math.sin(time * 2.2) > 0.55;
    beaconMat.color.copy(on ? beaconBase : beaconOff);
  }

  return { sky, sun, sunDirection, hemi, fill, dust, distant, update, skyScene };
}
