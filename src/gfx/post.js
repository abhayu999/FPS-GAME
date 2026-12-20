import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Renders the world into an offscreen target, then composites it through an
 * ink-line pass driven by the depth buffer and screen luma. Chunky black
 * contours + flat colour = the comic book read.
 */
class ComicScenePass extends Pass {
  constructor(renderer, scene, camera) {
    super();
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.target.depthTexture = new THREE.DepthTexture(size.x, size.y, THREE.UnsignedIntType);
    this.target.depthTexture.format = THREE.DepthFormat;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        resolution: { value: new THREE.Vector2(size.x, size.y) },
        cameraNear: { value: camera.near },
        cameraFar: { value: camera.far },
        inkStrength: { value: 1.0 },
        inkColor: { value: new THREE.Color(0x14121a) },
        depthScale: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 resolution;
        uniform float cameraNear;
        uniform float cameraFar;
        uniform float inkStrength;
        uniform vec3 inkColor;
        varying vec2 vUv;

        float linearDepth(vec2 uv) {
          float d = texture2D(tDepth, uv).x;
          float viewZ = perspectiveDepthToViewZ(d, cameraNear, cameraFar);
          return -viewZ;
        }
        float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

        void main() {
          vec3 col = texture2D(tDiffuse, vUv).rgb;
          vec2 px = 1.0 / resolution;

          // depth based silhouettes (near objects get thicker lines)
          float d0 = linearDepth(vUv);
          float dl = linearDepth(vUv - vec2(px.x, 0.0));
          float dr = linearDepth(vUv + vec2(px.x, 0.0));
          float dd = linearDepth(vUv - vec2(0.0, px.y));
          float du = linearDepth(vUv + vec2(0.0, px.y));
          // relative depth break: distance independent, so flat ground at a
          // grazing angle stays clean while real silhouettes ink up hard
          float rel = (abs(dl - d0) + abs(dr - d0) + abs(dd - d0) + abs(du - d0)) / max(d0, 0.4);
          float inked = smoothstep(0.05, 0.16, rel);

          // luma edges catch painted detail the depth buffer cannot see
          vec2 e = px * 1.35;
          float l0 = luma(col);
          float lx = luma(texture2D(tDiffuse, vUv + vec2(e.x, 0.0)).rgb) - luma(texture2D(tDiffuse, vUv - vec2(e.x, 0.0)).rgb);
          float ly = luma(texture2D(tDiffuse, vUv + vec2(0.0, e.y)).rgb) - luma(texture2D(tDiffuse, vUv - vec2(0.0, e.y)).rgb);
          float lumaEdge = smoothstep(0.16, 0.5, sqrt(lx * lx + ly * ly)) * smoothstep(0.06, 0.3, l0);

          float ink = clamp(max(inked, lumaEdge * 0.85) * inkStrength, 0.0, 1.0);
          col = mix(col, inkColor, ink * 0.92);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.material.depthTest = false;
    this.material.depthWrite = false;
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(w, h) {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target.setSize(size.x, size.y);
    this.material.uniforms.resolution.value.set(size.x, size.y);
    this.target.depthTexture.image.width = size.x;
    this.target.depthTexture.image.height = size.y;
    this.target.depthTexture.needsUpdate = true;
  }

  render(renderer, writeBuffer, readBuffer) {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.quad.dispose();
  }
}

/** Renders the first-person weapon on top of the world with a cleared depth buffer. */
class ViewmodelPass extends Pass {
  constructor(renderer, scene, camera) {
    super();
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
    this.enabled = true;
  }

  render(renderer, writeBuffer, readBuffer) {
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = oldAutoClear;
  }
}

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    resolution: { value: new THREE.Vector2(1, 1) },
    time: { value: 0 },
    vignette: { value: 0.3 },
    grain: { value: 0.05 },
    chroma: { value: 0.0006 },
    damage: { value: 0 },
    lowHealth: { value: 0 },
    saturation: { value: 1.16 },
    contrast: { value: 1.06 },
    sharpen: { value: 0.1 },
    fade: { value: 0 },
    halftone: { value: 0.5 },
    paper: { value: 0.5 },
    hatch: { value: 0.3 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 resolution;
    uniform float time;
    uniform float vignette;
    uniform float grain;
    uniform float chroma;
    uniform float damage;
    uniform float lowHealth;
    uniform float saturation;
    uniform float contrast;
    uniform float sharpen;
    uniform float fade;
    uniform float halftone;
    uniform float paper;
    uniform float hatch;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);

      float ca = chroma * (0.2 + r2 * 2.0) + damage * 0.002;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;

      vec2 px = 1.0 / resolution;
      vec3 blur = (
        texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb +
        texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb
      ) * 0.25;
      col += (col - blur) * sharpen;

      // flat poster palette: snap mid tones toward printed bands
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, saturation);
      col = (col - 0.5) * contrast + 0.5;

      // ben-day halftone dots, rotated like a print screen
      float ang = 0.46;
      mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
      vec2 hp = rot * (gl_FragCoord.xy / 5.2);
      float dots = length(fract(hp) - 0.5);
      float mid = smoothstep(0.85, 0.35, abs(luma - 0.5) * 2.0);
      float dotMask = smoothstep(0.46, 0.3, dots) * mid * halftone;
      col = mix(col, col * 0.86, dotMask * 0.55);

      // cross-hatching in the shadow masses
      float hatchA = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 5.0));
      float hatchB = step(0.5, fract((gl_FragCoord.x - gl_FragCoord.y) / 7.0));
      float shade = smoothstep(0.34, 0.02, dot(col, vec3(0.2126, 0.7152, 0.0722)));
      col = mix(col, vec3(0.09, 0.08, 0.12), hatchA * shade * hatch * 0.55);
      col = mix(col, vec3(0.09, 0.08, 0.12), hatchB * shade * shade * hatch * 0.35);

      // paper fibres
      float fibre = hash(floor(uv * resolution * 0.5));
      col = mix(col, col * (0.97 + fibre * 0.06), paper);
      col += (hash(uv * resolution) - 0.5) * grain * 0.35;

      // vignette
      float vig = smoothstep(1.05, 0.22, r2 * 1.6);
      col *= mix(1.0, vig, vignette);

      // damage feedback
      float edge = smoothstep(0.06, 0.5, r2);
      col = mix(col, vec3(0.72, 0.04, 0.02), damage * edge * 0.85);
      float pulse = 0.5 + 0.5 * sin(time * 6.5);
      col = mix(col, vec3(0.5, 0.02, 0.02), lowHealth * edge * (0.26 + pulse * 0.14));

      col *= 1.0 - fade;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createPost(renderer, scene, camera, weaponScene, weaponCamera) {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(size.x, size.y);

  const scenePass = new ComicScenePass(renderer, scene, camera);
  composer.addPass(scenePass);

  const viewmodelPass = new ViewmodelPass(renderer, weaponScene, weaponCamera);
  composer.addPass(viewmodelPass);

  const bloomSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  const bloom = new UnrealBloomPass(new THREE.Vector2(bloomSize.x, bloomSize.y), 0.34, 0.6, 0.86);
  composer.addPass(bloom);

  const output = new OutputPass();
  composer.addPass(output);

  const grade = new ShaderPass(GradeShader);
  grade.uniforms.resolution.value.set(size.x, size.y);
  composer.addPass(grade);

  const smaa = new SMAAPass();
  smaa.setSize(bloomSize.x, bloomSize.y);
  composer.addPass(smaa);

  return {
    composer,
    bloom,
    grade,
    smaa,
    scenePass,
    viewmodelPass,
    setSize(w, h) {
      composer.setSize(w, h);
      scenePass.setSize(w, h);
      const s = renderer.getDrawingBufferSize(new THREE.Vector2());
      grade.uniforms.resolution.value.set(s.x, s.y);
    },
    setPixelRatio(ratio) {
      composer.setPixelRatio(ratio);
      const s = renderer.getDrawingBufferSize(new THREE.Vector2());
      grade.uniforms.resolution.value.set(s.x, s.y);
    },
    render(dt) {
      grade.uniforms.time.value += dt;
      composer.render(dt);
    },
    setQuality(quality) {
      if (quality === 'performance') {
        bloom.strength = 0.26;
        smaa.enabled = false;
        grade.uniforms.halftone.value = 0.35;
        grade.uniforms.paper.value = 0.3;
        grade.uniforms.sharpen.value = 0.06;
        grade.uniforms.hatch.value = 0.18;
      } else if (quality === 'balanced') {
        bloom.strength = 0.32;
        smaa.enabled = true;
        grade.uniforms.halftone.value = 0.5;
        grade.uniforms.paper.value = 0.45;
        grade.uniforms.sharpen.value = 0.1;
        grade.uniforms.hatch.value = 0.26;
      } else {
        bloom.strength = 0.36;
        smaa.enabled = true;
        grade.uniforms.halftone.value = 0.55;
        grade.uniforms.paper.value = 0.55;
        grade.uniforms.sharpen.value = 0.1;
        grade.uniforms.hatch.value = 0.32;
      }
    },
  };
}
