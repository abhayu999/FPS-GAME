const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.root = $('hud');
    this.healthNum = $('health-num');
    this.healthFill = $('health-fill');
    this.statusText = $('status-text');
    this.fps = $('fps');
    this.ammoMag = $('ammo-mag');
    this.ammoReserve = $('ammo-reserve');
    this.reloadWrap = $('reload-bar-wrap');
    this.reloadBar = $('reload-bar');
    this.waveNum = $('wave-num');
    this.enemiesLeft = $('enemies-left');
    this.score = $('score');
    this.kills = $('kills');
    this.crosshair = $('crosshair');
    this.hitmarkerEl = $('hitmarker');
    this.hitmarkerKillEl = $('hitmarker-kill');
    this.damageVignette = $('damage-vignette');
    this.damageDirs = $('damage-dirs');
    this.killfeed = $('killfeed');
    this.bannerEl = $('banner');
    this.bannerTitle = $('banner-title');
    this.bannerSub = $('banner-sub');
    this.toastEl = $('toast');
    this.lens = $('lens-overlay');
    this.weaponName = $('weapon-name');
    this.weaponRole = $('weapon-role');
    this.powEl = $('pow');
    this.chatLog = $('chat-log');
    this.playerList = $('player-list');
    this.netBadge = $('net-badge');

    this.bannerTimer = 0;
    this.toastTimer = 0;
    this.vignetteTimer = 0;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.lastMag = -1;
  }

  show() {
    this.root.classList.remove('hidden');
    requestAnimationFrame(() => this.root.classList.add('ready'));
  }

  hide() {
    this.root.classList.add('hidden');
    this.root.classList.remove('ready');
  }

  update(dt) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerEl.classList.remove('show');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
    if (this.vignetteTimer > 0) {
      this.vignetteTimer -= dt;
      if (this.vignetteTimer <= 0) this.damageVignette.classList.remove('flash');
    }
  }

  setVitals(health, max) {
    const pct = Math.max(0, Math.min(1, health / max));
    this.healthNum.textContent = Math.ceil(health);
    this.healthFill.style.width = `${pct * 100}%`;
    this.healthFill.classList.toggle('warn', pct <= 0.55 && pct > 0.25);
    this.healthFill.classList.toggle('crit', pct <= 0.25);
    let status = 'COMBAT READY';
    let cls = '';
    if (pct <= 0.25) { status = 'CRITICAL'; cls = 'crit'; }
    else if (pct <= 0.55) { status = 'WOUNDED'; cls = 'warn'; }
    this.statusText.textContent = status;
    this.statusText.className = cls;
  }

  setAmmo(mag, reserve, reloading, progress) {
    if (this.lastMag !== mag) {
      this.lastMag = mag;
      this.ammoMag.textContent = mag;
      this.ammoMag.classList.toggle('low', mag <= 6);
    }
    this.ammoReserve.textContent = reserve;
    this.reloadWrap.classList.toggle('on', reloading);
    if (reloading) this.reloadBar.style.width = `${Math.min(100, progress * 100)}%`;
  }

  setObjective(wave, enemies) {
    this.waveNum.textContent = String(wave).padStart(2, '0');
    this.enemiesLeft.textContent = `${enemies} HOSTILE${enemies === 1 ? '' : 'S'}`;
  }

  setScore(score, kills) {
    this.score.textContent = score.toLocaleString('en-US');
    this.kills.textContent = kills;
  }

  setCrosshair(spread, fov, adsBlend) {
    const h = window.innerHeight;
    const px = (Math.tan(spread) * (h / 2)) / Math.tan((fov * Math.PI) / 360);
    const spreadPx = Math.max(3, Math.min(34, px));
    this.crosshair.style.setProperty('--spread', `${spreadPx.toFixed(1)}px`);
    this.crosshair.classList.toggle('hide', adsBlend > 0.55);
  }

  hitmarker(kill = false) {
    const el = kill ? this.hitmarkerKillEl : this.hitmarkerEl;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  damage(angle, severity = 1) {
    this.damageVignette.classList.add('flash');
    this.vignetteTimer = 0.18;
    if (severity > 0.7) {
      this.damageVignette.style.opacity = '1';
      setTimeout(() => { this.damageVignette.style.opacity = ''; }, 130);
    }
    const arc = document.createElement('div');
    arc.className = 'dmg-arc';
    arc.style.transform = `rotate(${angle}rad)`;
    this.damageDirs.appendChild(arc);
    setTimeout(() => arc.remove(), 950);
  }

  banner(title, sub = '', duration = 2.6) {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.bannerEl.classList.add('show');
    this.bannerTimer = duration;
  }

  toast(text, duration = 2) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    this.toastTimer = duration;
  }

  feed(html) {
    const div = document.createElement('div');
    div.innerHTML = html;
    this.killfeed.appendChild(div);
    while (this.killfeed.children.length > 5) this.killfeed.firstChild.remove();
    setTimeout(() => {
      div.style.transition = 'opacity .4s';
      div.style.opacity = '0';
      setTimeout(() => div.remove(), 420);
    }, 3800);
  }

  setWeapon(def) {
    if (!def) return;
    if (this.weaponName) this.weaponName.textContent = def.name;
    if (this.weaponRole) this.weaponRole.textContent = def.role;
    const mode = $('fire-mode');
    if (mode) mode.textContent = def.pellets > 1 ? 'PUMP' : 'AUTO';
    document.querySelectorAll('#arsenal .slot').forEach((el) => {
      el.classList.toggle('active', el.dataset.weapon === def.id);
    });
  }

  /** Comic onomatopoeia burst. */
  pow(word) {
    if (!this.powEl) return;
    this.powEl.textContent = word;
    this.powEl.classList.remove('pop');
    void this.powEl.offsetWidth;
    this.powEl.style.setProperty('--tilt', `${(Math.random() * 18 - 9).toFixed(1)}deg`);
    this.powEl.style.setProperty('--x', `${(Math.random() * 10 - 5).toFixed(1)}%`);
    this.powEl.classList.add('pop');
  }

  chat(name, text) {
    if (!this.chatLog) return;
    const line = document.createElement('div');
    line.className = 'chat-line';
    const who = document.createElement('b');
    who.textContent = String(name).toUpperCase();
    const body = document.createElement('span');
    body.textContent = `: ${text}`;
    line.append(who, body);
    this.chatLog.appendChild(line);
    while (this.chatLog.children.length > 6) this.chatLog.firstChild.remove();
    setTimeout(() => {
      line.style.transition = 'opacity .6s';
      line.style.opacity = '0';
      setTimeout(() => line.remove(), 650);
    }, 7000);
  }

  resetChat() {
    if (this.chatLog) this.chatLog.innerHTML = '';
  }

  setPlayers(players, selfId, latency) {
    if (!this.playerList) return;
    const src = players || [];
    const sig = `${src.map((p) => `${p.id}:${p.n}:${p.k}:${p.s}:${p.a}:${p.hp}`).join('|')}#${selfId}#${latency}`;
    if (sig === this._playerSig) return;
    this._playerSig = sig;
    const list = src.slice().sort((a, b) => (b.s || 0) - (a.s || 0));
    this.playerList.innerHTML = '';
    for (const p of list) {
      const row = document.createElement('div');
      row.className = `player-row${p.id === selfId ? ' self' : ''}`;
      const nm = document.createElement('b');
      nm.textContent = p.n + (p.id === selfId ? ' (YOU)' : '');
      const st = document.createElement('span');
      st.textContent = p.a ? `${p.k} K · ${p.s}` : 'DOWN';
      row.append(nm, st);
      this.playerList.appendChild(row);
    }
    if (this.netBadge) {
      this.netBadge.textContent = list.length ? `ONLINE ${list.length} · ${latency || 0}MS` : 'OFFLINE';
      this.netBadge.classList.toggle('on', list.length > 0);
    }
  }

  setNetStatus(text, kind) {
    const el = $('net-status');
    if (el) {
      el.textContent = text;
      el.className = `net-status ${kind || ''}`;
    }
  }

  setFps(fps) {
    this.fps.textContent = `${Math.round(fps)} FPS`;
  }
}
