/**
 * Fully procedural audio: every gunshot, ricochet, reload click and gust of wind
 * is synthesised at runtime with the WebAudio API. No sample downloads.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.7;
    this.time = 0;
    this.nextRumble = 6;
    this.ambientStarted = false;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      this.enabled = false;
      return null;
    }
    const ctx = new Ctx();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 22;
    this.compressor.ratio.value = 7;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.24;
    this.master.connect(this.compressor);
    this.compressor.connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);

    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.55;
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.makeImpulse(1.9, 2.6);
    this.reverb.connect(this.reverbSend);
    this.reverbSend.connect(this.master);

    this.ambient = ctx.createGain();
    this.ambient.gain.value = 0.0;
    this.ambient.connect(this.master);

    this.noiseBuffer = this.makeNoise(2.5);
    this.startAmbience();
    return ctx;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /* ----------------------------------------------------------- buffer helpers */

  makeNoise(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.22 + white * 0.78; // slight low-frequency emphasis
      d[i] = last;
    }
    return buf;
  }

  makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        // early reflections then diffuse tail, darkened over time
        const reflection = i < rate * 0.09 && Math.random() > 0.985 ? 2.4 : 1;
        const n = (Math.random() * 2 - 1) * env * reflection;
        lp = lp * 0.62 + n * 0.38;
        d[i] = lp;
      }
    }
    return buf;
  }

  /* ------------------------------------------------------------- primitives */

  noiseHit({
    duration = 0.2,
    freq = 1800,
    freqEnd = null,
    q = 1,
    gain = 0.5,
    type = 'lowpass',
    attack = 0.002,
    pan = 0,
    reverb = 0.15,
    playbackRate = 1,
    delay = 0,
  } = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = playbackRate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    if (freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) panner.pan.value = Math.max(-1, Math.min(1, pan));

    src.connect(filter);
    filter.connect(g);
    if (panner) {
      g.connect(panner);
      panner.connect(this.sfx);
      if (reverb > 0) {
        const send = ctx.createGain();
        send.gain.value = reverb;
        panner.connect(send);
        send.connect(this.reverb);
      }
    } else {
      g.connect(this.sfx);
    }
    src.start(t0, Math.random() * 1.4);
    src.stop(t0 + duration + 0.05);
  }

  tone({
    freq = 440,
    freqEnd = null,
    duration = 0.2,
    gain = 0.2,
    type = 'sine',
    attack = 0.003,
    pan = 0,
    reverb = 0.1,
    delay = 0,
    detune = 0,
  } = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(10, freqEnd), t0 + duration);
    osc.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) panner.pan.value = Math.max(-1, Math.min(1, pan));
    osc.connect(g);
    if (panner) {
      g.connect(panner);
      panner.connect(this.sfx);
      if (reverb > 0) {
        const send = ctx.createGain();
        send.gain.value = reverb;
        panner.connect(send);
        send.connect(this.reverb);
      }
    } else {
      g.connect(this.sfx);
    }
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }

  /* ------------------------------------------------------------ spatial help */

  spatial(position, camera) {
    if (!position || !camera) return { pan: 0, dist: 0 };
    const dx = position.x - camera.position.x;
    const dz = position.z - camera.position.z;
    const dist = Math.hypot(dx, dz);
    // project onto camera right vector
    const rightX = Math.cos(camera.rotation.y ?? 0);
    const rightZ = -Math.sin(camera.rotation.y ?? 0);
    const pan = Math.max(-0.9, Math.min(0.9, (dx * rightX + dz * rightZ) / Math.max(2, dist)));
    return { pan, dist };
  }

  attenuation(dist, near = 4, far = 55) {
    if (dist <= near) return 1;
    return Math.max(0, 1 - (dist - near) / (far - near)) ** 1.4;
  }

  /* --------------------------------------------------------------- weapons */

  gunshot() {
    const ctx = this.ensure();
    if (!ctx) return;
    // supersonic crack
    this.noiseHit({ duration: 0.075, freq: 8200, freqEnd: 2600, q: 0.7, gain: 0.5, type: 'bandpass', reverb: 0.12, playbackRate: 1.2 });
    // main report body
    this.noiseHit({ duration: 0.22, freq: 2100, freqEnd: 320, q: 0.9, gain: 0.75, type: 'lowpass', reverb: 0.55 });
    // low thump
    this.tone({ freq: 132, freqEnd: 46, duration: 0.17, gain: 0.65, type: 'sine', reverb: 0.2 });
    // mechanical action
    this.noiseHit({ duration: 0.05, freq: 3400, q: 3, gain: 0.09, type: 'bandpass', delay: 0.028, reverb: 0.02, playbackRate: 1.5 });
    // distant tail slap
    this.noiseHit({ duration: 0.5, freq: 900, freqEnd: 180, gain: 0.1, type: 'lowpass', delay: 0.09, reverb: 0.5 });
  }

  shotgun() {
    const ctx = this.ensure();
    if (!ctx) return;
    // wide, chesty boom
    this.noiseHit({ duration: 0.1, freq: 5600, freqEnd: 1800, q: 0.6, gain: 0.55, type: 'bandpass', reverb: 0.2 });
    this.noiseHit({ duration: 0.4, freq: 1500, freqEnd: 140, q: 0.7, gain: 0.9, type: 'lowpass', reverb: 0.6, playbackRate: 0.82 });
    this.tone({ freq: 94, freqEnd: 34, duration: 0.28, gain: 0.8, type: 'sine', reverb: 0.3 });
    // pump action
    this.noiseHit({ duration: 0.07, freq: 2200, q: 3, gain: 0.14, type: 'bandpass', delay: 0.36, reverb: 0.05 });
    this.noiseHit({ duration: 0.09, freq: 1500, q: 2, gain: 0.1, type: 'bandpass', delay: 0.44, reverb: 0.05 });
  }

  plasma() {
    const ctx = this.ensure();
    if (!ctx) return;
    // zappy capacitor discharge
    this.tone({ freq: 1650, freqEnd: 240, duration: 0.15, gain: 0.3, type: 'sawtooth', reverb: 0.18 });
    this.tone({ freq: 320, freqEnd: 1200, duration: 0.09, gain: 0.22, type: 'square', delay: 0.02, reverb: 0.1 });
    this.noiseHit({ duration: 0.16, freq: 4200, freqEnd: 1800, q: 1.4, gain: 0.4, type: 'bandpass', reverb: 0.3 });
    this.tone({ freq: 78, freqEnd: 42, duration: 0.14, gain: 0.4, type: 'sine', reverb: 0.15 });
  }

  dryFire() {
    this.noiseHit({ duration: 0.035, freq: 2600, q: 4, gain: 0.18, type: 'bandpass', reverb: 0 });
  }

  reload(stage) {
    if (stage === 'out') {
      this.noiseHit({ duration: 0.06, freq: 1800, q: 4, gain: 0.15, type: 'bandpass' });
      this.tone({ freq: 220, freqEnd: 140, duration: 0.09, gain: 0.08, type: 'square' });
    } else if (stage === 'in') {
      this.noiseHit({ duration: 0.05, freq: 1300, q: 2.5, gain: 0.2, type: 'bandpass' });
      this.tone({ freq: 160, freqEnd: 90, duration: 0.11, gain: 0.14, type: 'sine' });
    } else {
      this.noiseHit({ duration: 0.04, freq: 2600, q: 5, gain: 0.16, type: 'bandpass' });
      this.tone({ freq: 320, freqEnd: 220, duration: 0.07, gain: 0.1, type: 'square' });
    }
  }

  impact(kind = 'concrete', position, camera) {
    const { pan, dist } = this.spatial(position, camera);
    const att = this.attenuation(dist, 3, 45);
    if (att <= 0.01) return;
    if (kind === 'metal') {
      this.noiseHit({ duration: 0.1, freq: 4200, freqEnd: 1500, q: 6, gain: 0.16 * att, type: 'bandpass', pan, reverb: 0.3 });
      this.tone({ freq: 1750 + Math.random() * 900, freqEnd: 900, duration: 0.09, gain: 0.07 * att, type: 'triangle', pan });
    } else {
      this.noiseHit({ duration: 0.11, freq: 1400, freqEnd: 400, q: 1, gain: 0.2 * att, type: 'lowpass', pan, reverb: 0.22 });
    }
  }

  hitmarker() {
    this.tone({ freq: 1500, freqEnd: 1500, duration: 0.035, gain: 0.13, type: 'square', reverb: 0 });
  }

  killConfirm() {
    this.tone({ freq: 1320, duration: 0.05, gain: 0.1, type: 'square', reverb: 0.02 });
    this.tone({ freq: 1980, duration: 0.08, gain: 0.08, type: 'square', reverb: 0.05, delay: 0.05 });
  }

  enemyShot(position, camera) {
    const { pan, dist } = this.spatial(position, camera);
    const att = this.attenuation(dist, 4, 60);
    if (att <= 0.01) return;
    this.tone({ freq: 1150, freqEnd: 240, duration: 0.16, gain: 0.13 * att, type: 'sawtooth', pan, reverb: 0.3 });
    this.noiseHit({ duration: 0.08, freq: 3000, freqEnd: 800, q: 2, gain: 0.07 * att, type: 'bandpass', pan });
  }

  enemyCharge(position, camera) {
    const { pan, dist } = this.spatial(position, camera);
    const att = this.attenuation(dist, 4, 60);
    this.tone({ freq: 180, freqEnd: 900, duration: 0.6, gain: 0.06 * att, type: 'sawtooth', pan, reverb: 0.25 });
  }

  explosion(position, camera, scale = 1) {
    const { pan, dist } = this.spatial(position, camera);
    const att = this.attenuation(dist, 5, 70);
    if (att <= 0.01) return;
    this.noiseHit({ duration: 0.65 * scale, freq: 1400, freqEnd: 90, q: 0.8, gain: 0.55 * att * scale, type: 'lowpass', pan, reverb: 0.7, playbackRate: 0.9 });
    this.tone({ freq: 90, freqEnd: 28, duration: 0.5 * scale, gain: 0.5 * att * scale, type: 'sine', pan, reverb: 0.4 });
    this.noiseHit({ duration: 0.12, freq: 5200, freqEnd: 1200, q: 1.2, gain: 0.22 * att, type: 'bandpass', pan, reverb: 0.3 });
  }

  damage() {
    this.tone({ freq: 90, freqEnd: 44, duration: 0.28, gain: 0.32, type: 'sine', reverb: 0.1 });
    this.noiseHit({ duration: 0.16, freq: 700, freqEnd: 180, q: 1, gain: 0.16, type: 'lowpass' });
    this.tone({ freq: 3300, duration: 0.5, gain: 0.02, type: 'sine' });
  }

  footstep(sprint, crouch) {
    const g = crouch ? 0.035 : sprint ? 0.13 : 0.08;
    const f = 320 + Math.random() * 180;
    this.noiseHit({
      duration: 0.075 + Math.random() * 0.02,
      freq: f * 2.2,
      freqEnd: f * 0.6,
      q: 1.3,
      gain: g,
      type: 'lowpass',
      pan: (Math.random() - 0.5) * 0.3,
      reverb: 0.05,
      playbackRate: 0.8 + Math.random() * 0.5,
    });
    if (!crouch && sprint) this.noiseHit({ duration: 0.05, freq: 2200, freqEnd: 900, q: 2, gain: 0.03, type: 'bandpass' });
  }

  uiClick() {
    this.tone({ freq: 880, freqEnd: 660, duration: 0.05, gain: 0.07, type: 'square', reverb: 0 });
  }

  waveStart(wave) {
    const base = 55 + Math.min(20, wave * 2);
    this.tone({ freq: base, duration: 1.6, gain: 0.16, type: 'sawtooth', attack: 0.25, reverb: 0.5 });
    this.tone({ freq: base * 1.5, duration: 1.6, gain: 0.09, type: 'sawtooth', attack: 0.3, reverb: 0.5, detune: 7 });
    this.tone({ freq: base * 2, freqEnd: base * 2.02, duration: 1.2, gain: 0.05, type: 'triangle', attack: 0.4, reverb: 0.6 });
    this.noiseHit({ duration: 1.4, freq: 400, freqEnd: 120, q: 0.8, gain: 0.06, type: 'lowpass', reverb: 0.6 });
  }

  death() {
    this.tone({ freq: 220, freqEnd: 40, duration: 1.6, gain: 0.25, type: 'sawtooth', reverb: 0.6 });
    this.noiseHit({ duration: 1.8, freq: 900, freqEnd: 60, q: 0.7, gain: 0.2, type: 'lowpass', reverb: 0.8 });
  }

  whizz(position, camera) {
    const { pan, dist } = this.spatial(position, camera);
    const att = this.attenuation(dist, 1, 26);
    if (att <= 0.01) return;
    this.noiseHit({ duration: 0.14, freq: 5200, freqEnd: 1800, q: 2.5, gain: 0.13 * att, type: 'bandpass', pan, reverb: 0.05, playbackRate: 1.4 });
    this.tone({ freq: 2100, freqEnd: 900, duration: 0.12, gain: 0.03 * att, type: 'sine', pan, reverb: 0 });
  }

  heartbeat() {
    this.tone({ freq: 62, freqEnd: 38, duration: 0.17, gain: 0.3, type: 'sine', reverb: 0.05 });
    this.tone({ freq: 54, freqEnd: 32, duration: 0.14, gain: 0.2, type: 'sine', reverb: 0.05, delay: 0.19 });
  }

  setDroneProximity(v) {
    if (!this.ctx || !this.humGain) return;
    this.humGain.gain.setTargetAtTime(Math.max(0, Math.min(1, v)) * 0.42, this.ctx.currentTime, 0.12);
    this.humFilter.frequency.setTargetAtTime(230 + v * 620, this.ctx.currentTime, 0.2);
  }

  pickup() {
    this.tone({ freq: 620, duration: 0.1, gain: 0.08, type: 'triangle' });
    this.tone({ freq: 930, duration: 0.14, gain: 0.07, type: 'triangle', delay: 0.08 });
  }

  /* --------------------------------------------------------------- ambience */

  startAmbience() {
    const ctx = this.ctx;
    if (!ctx) return;
    // wind bed
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.Q.value = 0.6;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 780;
    bp.Q.value = 7;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.16;
    const whistleGain = ctx.createGain();
    whistleGain.gain.value = 0.012;
    src.connect(lp);
    lp.connect(windGain);
    lp.connect(bp);
    bp.connect(whistleGain);
    windGain.connect(this.ambient);
    whistleGain.connect(this.ambient);
    src.start();

    // sentinel rotor hum — gain is driven by proximity from the game loop
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 240;
    humFilter.Q.value = 6;
    const humGain = ctx.createGain();
    humGain.gain.value = 0;
    const rotorA = ctx.createOscillator();
    rotorA.type = 'sawtooth';
    rotorA.frequency.value = 56;
    const rotorB = ctx.createOscillator();
    rotorB.type = 'sawtooth';
    rotorB.frequency.value = 58.7;
    rotorA.connect(humFilter);
    rotorB.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(this.ambient);
    rotorA.start();
    rotorB.start();
    this.humGain = humGain;
    this.humFilter = humFilter;

    // slow LFO on the wind so it breathes
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.07;
    lfo.connect(lfoGain);
    lfoGain.connect(windGain.gain);
    lfo.start();

    this.ambient.gain.setTargetAtTime(0.55, ctx.currentTime, 2.5);
    this.ambientStarted = true;
  }

  update(dt) {
    if (!this.ctx || !this.enabled) return;
    this.time += dt;
    this.nextRumble -= dt;
    if (this.nextRumble <= 0) {
      this.nextRumble = 9 + Math.random() * 16;
      // distant thunder / collapse
      this.noiseHit({ duration: 2.4, freq: 240, freqEnd: 70, q: 0.6, gain: 0.1, type: 'lowpass', reverb: 0.8, playbackRate: 0.55 });
    }
  }
}
