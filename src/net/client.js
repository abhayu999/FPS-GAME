/**
 * WebSocket client for the AFTERMATH relay. Handles connect/reconnect, state
 * streaming, latency and the small message vocabulary the server speaks.
 */
export class NetClient {
  constructor() {
    this.ws = null;
    this.id = 0;
    this.connected = false;
    this.connecting = false;
    this.name = 'OPERATOR';
    this.map = 'reactor';
    this.players = [];
    this.latency = 0;
    this.chat = [];
    this.lastState = 0;
    this.serverTime = 0;

    this.onStatus = null;
    this.onPlayers = null;
    this.onChat = null;
    this.onHit = null;
    this.onShot = null;
    this.onWave = null;
    this.onWelcome = null;

    this._pingTimer = null;
    this._pingSent = 0;
    this._url = '';
  }

  static resolveUrl(input) {
    const raw = (input || '').trim();
    const secure = location.protocol === 'https:';
    if (!raw) {
      return `${secure ? 'wss' : 'ws'}://${location.host}/ws`;
    }
    if (/^wss?:\/\//i.test(raw)) return raw.replace(/\/$/, '') + (raw.endsWith('/ws') ? '' : '/ws');
    const host = raw.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    return `${secure ? 'wss' : 'ws'}://${host}/ws`;
  }

  connect(input, name, map) {
    this.disconnect();
    this.name = String(name || 'OPERATOR').slice(0, 16) || 'OPERATOR';
    this.map = map || 'reactor';
    this._url = NetClient.resolveUrl(input);
    this.connecting = true;
    this.onStatus?.(`LINKING ${this._url}`, 'pending');

    let opened = false;
    let ws;
    try {
      ws = new WebSocket(this._url);
    } catch (err) {
      this.connecting = false;
      this.onStatus?.(`INVALID SERVER ADDRESS`, 'error');
      return;
    }
    this.ws = ws;
    const failTimer = setTimeout(() => {
      if (!opened) {
        try { ws.close(); } catch { /* ignore */ }
        this.connecting = false;
        this.connected = false;
        this.onStatus?.('NO RESPONSE — IS THE RELAY RUNNING?', 'error');
      }
    }, 6500);

    ws.addEventListener('open', () => {
      opened = true;
      clearTimeout(failTimer);
      this.connected = true;
      this.connecting = false;
      this.send({ t: 'join', name: this.name, map: this.map });
      this.onStatus?.('CONNECTED — RELAY ONLINE', 'ok');
      clearInterval(this._pingTimer);
      this._pingTimer = setInterval(() => {
        this._pingSent = performance.now();
        this.send({ t: 'ping', c: Math.round(this._pingSent) });
      }, 2000);
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      this.handle(msg);
    });

    ws.addEventListener('close', () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.connecting = false;
      this.id = 0;
      this.players = [];
      clearInterval(this._pingTimer);
      this.onPlayers?.([]);
      if (wasConnected) this.onStatus?.('DISCONNECTED', 'error');
    });

    ws.addEventListener('error', () => {
      this.onStatus?.('LINK ERROR — CHECK ADDRESS / FIREWALL', 'error');
    });
  }

  handle(msg) {
    switch (msg.t) {
      case 'welcome':
        this.id = msg.id;
        this.serverTime = msg.tick;
        this.players = msg.players || [];
        this.onPlayers?.(this.players);
        this.onWelcome?.(msg);
        break;
      case 'snapshot':
        this.players = msg.players || [];
        this.onPlayers?.(this.players);
        break;
      case 'joined':
      case 'left':
        if (msg.p) {
          this.players = [...this.players.filter((p) => p.id !== msg.p.id), msg.p];
          this.onPlayers?.(this.players);
        } else {
          this.players = this.players.filter((p) => p.id !== msg.id);
          this.onPlayers?.(this.players);
        }
        break;
      case 'chat':
        this.chat.push(msg);
        if (this.chat.length > 40) this.chat.shift();
        this.onChat?.(msg);
        break;
      case 'hit':
        this.onHit?.(msg);
        break;
      case 'shot':
        this.onShot?.(msg);
        break;
      case 'wave':
        this.onWave?.(msg);
        break;
      case 'pong':
        if (this._pingSent) this.latency = Math.round(performance.now() - this._pingSent);
        this._pingSent = 0;
        break;
      default:
        break;
    }
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  /** stream local transform, throttled by the caller */
  sendState(player, weaponId, hp) {
    if (!this.connected) return;
    this.send({
      t: 'state',
      x: player.position.x,
      y: player.position.y,
      z: player.position.z,
      r: player.yaw,
      p: player.pitch,
      hp: player.health,
      a: player.alive ? 1 : 0,
      w: weaponId,
    });
  }

  sendShot(dir, color, weaponId) {
    this.send({ t: 'shot', d: [dir.x, dir.y, dir.z], c: color, w: weaponId });
  }

  sendHit(target, damage) {
    this.send({ t: 'hit', target, damage });
  }

  sendChat(text) {
    this.send({ t: 'chat', text });
  }

  sendWave(n) {
    this.send({ t: 'wave', n });
  }

  sendScore(score, kills) {
    this.send({ t: 'score', score, kills });
  }

  disconnect() {
    clearInterval(this._pingTimer);
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
      this.ws = null;
    }
    this.connected = false;
    this.connecting = false;
    this.id = 0;
    this.players = [];
  }
}
