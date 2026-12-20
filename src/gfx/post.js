import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';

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
    vignette: { value: 0.42 },
    grain: { value: 0.035 },
    chroma: { value: 0.0016 },
    damage: { value: 0 },
    lowHealth: { value: 0 },
    saturation: { value: 1.06 },
    contrast: { value: 1.045 },
    sharpen: { value: 0.2 },
    fade: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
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

      // lateral chromatic aberration, growing toward the edges
      float ca = chroma * (0.25 + r2 * 3.0) + damage * 0.004;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;

      // unsharp mask for a crisp, filmic read
      vec2 px = 1.0 / resolution;
      vec3 blur = (
        texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb +
        texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb
      ) * 0.25;
      col += (col - blur) * sharpen;

      // tone shaping
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, saturation);
      col = (col - 0.5) * contrast + 0.5;

      // lens vignette
      float vig = smoothstep(1.05, 0.20, r2 * 1.75);
      col *= mix(1.0, vig, vignette);

      // damage + low health push to red at the edges
      float edge = smoothstep(0.06, 0.5, r2);
      col = mix(col, vec3(0.62, 0.035, 0.012), damage * edge * 0.9);
      float pulse = 0.5 + 0.5 * sin(time * 6.5);
      col = mix(col, vec3(0.42, 0.02, 0.01), lowHealth * edge * (0.28 + pulse * 0.16));

      // film grain
      float n = hash(uv * resolution + fract(time) * 137.0);
      col += (n - 0.5) * grain;

      // fade to black for transitions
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

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const viewmodelPass = new ViewmodelPass(renderer, weaponScene, weaponCamera);
  composer.addPass(viewmodelPass);

  const bloomSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  const bloom = new UnrealBloomPass(new THREE.Vector2(bloomSize.x, bloomSize.y), 0.52, 0.72, 0.82);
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
    viewmodelPass,
    setSize(w, h) {
      composer.setSize(w, h);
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
        bloom.strength = 0.4;
        smaa.enabled = false;
        grade.uniforms.grain.value = 0.02;
        grade.uniforms.sharpen.value = 0.1;
      } else if (quality === 'balanced') {
        bloom.strength = 0.48;
        smaa.enabled = true;
        grade.uniforms.grain.value = 0.03;
        grade.uniforms.sharpen.value = 0.16;
      } else {
        bloom.strength = 0.55;
        smaa.enabled = true;
        grade.uniforms.grain.value = 0.035;
        grade.uniforms.sharpen.value = 0.2;
      }
    },
  };
}
