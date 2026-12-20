#!/usr/bin/env node
/**
 * AFTERMATH LAN / internet relay server.
 *
 *   node server/index.js            # serves dist/ + websockets on :8787
 *   PORT=9000 node server/index.js  # custom port
 *
 * The server keeps room membership, relays player transforms at 20 Hz, chat,
 * hits and shot tracers. Simulation stays client-side so a single node process
 * comfortably handles a LAN party.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 8787);
const TICK = 1000 / 20;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

const clampNum = (v, min, max, fallback = 0) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const sanitizeName = (v) => String(v || 'OPERATOR').replace(/[^\w \-.]/g, '').slice(0, 16) || 'OPERATOR';

/** roomId -> Map<id, player> */
const rooms = new Map();
let nextId = 1;

function roomFor(map) {
  const key = String(map || 'reactor').slice(0, 24);
  let room = rooms.get(key);
  if (!room) {
    room = new Map();
    rooms.set(key, room);
  }
  return room;
}

function publicPlayer(p) {
  return {
    id: p.id,
    n: p.name,
    x: +p.x.toFixed(2),
    y: +p.y.toFixed(2),
    z: +p.z.toFixed(2),
    r: +p.yaw.toFixed(3),
    p: +p.pitch.toFixed(3),
    hp: Math.round(p.hp),
    a: p.alive ? 1 : 0,
    w: p.weapon,
    k: p.kills,
    s: p.score,
    m: p.map,
  };
}

// ---------------------------------------------------------------- http static
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: [...rooms].map(([k, v]) => [k, v.size]), uptime: process.uptime() }));
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !rel) rel = '/index.html';
  let file = path.join(DIST, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(DIST)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Build not found. Run "npm run build" first, then reload. The relay is live on /ws.');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    'cache-control': path.basename(file) === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(file).pipe(res);
});

// ------------------------------------------------------------------- sockets
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const player = {
    id: nextId++,
    name: 'OPERATOR',
    map: 'reactor',
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0,
    hp: 100, alive: true, weapon: 'vector', kills: 0, score: 0,
  };
  ws.player = player;
  player.ws = ws;
  ws.room = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;

    switch (msg.t) {
      case 'join': {
        player.name = sanitizeName(msg.name);
        player.map = String(msg.map || 'reactor').slice(0, 24);
        const room = roomFor(player.map);
        ws.room = room;
        room.set(player.id, player);
        ws.send(JSON.stringify({
          t: 'welcome',
          id: player.id,
          map: player.map,
          tick: TICK,
          players: [...room.values()].map(publicPlayer),
        }));
        broadcast(room, { t: 'joined', p: publicPlayer(player) }, player.id);
        log(`${player.name} joined ${player.map} (${room.size} online)`);
        break;
      }
      case 'state': {
        if (!ws.room) return;
        player.x = clampNum(msg.x, -400, 400);
        player.y = clampNum(msg.y, -50, 200);
        player.z = clampNum(msg.z, -400, 400);
        player.yaw = clampNum(msg.r, -10, 10);
        player.pitch = clampNum(msg.p, -2, 2);
        player.hp = clampNum(msg.hp, 0, 200, 100);
        player.alive = !!msg.a;
        player.weapon = String(msg.w || 'vector').slice(0, 12);
        break;
      }
      case 'wave': {
        if (!ws.room) return;
        broadcast(ws.room, { t: 'wave', n: Math.round(clampNum(msg.n, 1, 999, 1)), by: player.id });
        break;
      }
      case 'shot': {
        if (!ws.room) return;
        broadcast(ws.room, {
          t: 'shot',
          id: player.id,
          d: [clampNum(msg.d?.[0], -1, 1), clampNum(msg.d?.[1], -1, 1), clampNum(msg.d?.[2], -1, 1)],
          c: clampNum(msg.c, 0, 0xffffff, 0xffd27a),
          w: String(msg.w || 'vector').slice(0, 12),
        }, player.id);
        break;
      }
      case 'hit': {
        if (!ws.room) return;
        const target = ws.room.get(Number(msg.target));
        if (!target || target.id === player.id) return;
        const damage = clampNum(msg.damage, 0, 60, 0);
        target.ws?.send(JSON.stringify({ t: 'hit', from: player.id, name: player.name, damage }));
        player.score = clampNum(player.score, 0, 1e9) + Math.round(damage);
        break;
      }
      case 'score': {
        if (!ws.room) return;
        player.score = clampNum(msg.score, 0, 1e9);
        player.kills = clampNum(msg.kills, 0, 1e9);
        break;
      }
      case 'chat': {
        if (!ws.room) return;
        const text = String(msg.text || '').slice(0, 120).replace(/[\u0000-\u001f]/g, ' ');
        if (!text.trim()) return;
        broadcast(ws.room, { t: 'chat', name: player.name, text, id: player.id });
        break;
      }
      case 'ping':
        ws.send(JSON.stringify({ t: 'pong', c: msg.c }));
        break;
      case 'leave':
        cleanup();
        break;
      default:
        break;
    }
  });

  ws.on('close', cleanup);

  function cleanup() {
    if (!ws.room) return;
    ws.room.delete(player.id);
    broadcast(ws.room, { t: 'left', id: player.id, name: player.name });
    log(`${player.name} left (${ws.room.size} online)`);
    if (ws.room.size === 0) rooms.delete(player.map);
    ws.room = null;
  }
});

function broadcast(room, payload, exceptId) {
  const data = JSON.stringify(payload);
  for (const p of room.values()) {
    if (p.id === exceptId) continue;
    const socket = p.ws;
    if (socket && socket.readyState === socket.OPEN) socket.send(data);
  }
}

function log(text) {
  const stamp = new Date().toISOString().slice(11, 19);
  console.log(`[${stamp}] ${text}`);
}

// --------------------------------------------------------------------- loops
setInterval(() => {
  for (const [roomId, room] of rooms) {
    const players = [...room.values()].map(publicPlayer);
    const data = JSON.stringify({ t: 'snapshot', players, wave: roomId });
    for (const client of wss.clients) {
      if (client.readyState === 1 && client.player?.map === roomId) client.send(data);
    }
  }
}, TICK);

setInterval(() => {
  for (const client of wss.clients) {
    if (!client.isAlive) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    try { client.ping(); } catch { /* ignore */ }
  }
}, 30000);

server.listen(PORT, '0.0.0.0', () => {
  const nets = os.networkInterfaces();
  const lan = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) lan.push(net.address);
    }
  }
  log(`AFTERMATH relay listening on 0.0.0.0:${PORT}`);
  log(`local   http://localhost:${PORT}`);
  for (const ip of lan) log(`LAN     http://${ip}:${PORT}`);
  log('share a LAN address (same Wi-Fi) or forward the port for internet play');
});

process.on('SIGINT', () => {
  log('shutting down');
  wss.close();
  server.close(() => process.exit(0));
});
