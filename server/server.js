/*
 * Authoritative multiplayer server for Neon Slither.
 *
 * Clients send only their aim angle and boost state; every collision, bot and
 * pellet is decided here. Rooms hold at most two humans and fill the rest of
 * the arena with bots.
 */

const http = require('http');
const { WebSocketServer } = require('ws');
const { Room, TICK_HZ, SNAP_HZ, MAX_HUMANS, VIEW_MAX } = require('./room');
const { CONFIG } = require('./sim');

const PORT = process.env.PORT || 8787;
const MAX_ROOMS = 12;
const IDLE_KICK_MS = 5 * 60 * 1000;

const rooms = new Map();

function normaliseCode(raw) {
  const code = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  return code || 'lobby';
}

function getRoom(code) {
  let room = rooms.get(code);
  if (!room) {
    if (rooms.size >= MAX_ROOMS) return null;
    room = new Room(code);
    rooms.set(code, room);
  }
  return room;
}

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    const body = JSON.stringify({
      ok: true,
      rooms: [...rooms.values()].map((r) => ({ code: r.code, humans: r.members.size, snakes: r.world.snakes.length })),
      uptime: Math.round(process.uptime()),
    });
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(body);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });

wss.on('connection', (socket) => {
  let room = null;
  let member = null;
  let lastSeen = Date.now();

  socket.on('message', (data, isBinary) => {
    if (isBinary) return;
    lastSeen = Date.now();

    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch (e) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.t) {
      case 'join': {
        if (member) return;
        room = getRoom(normaliseCode(msg.room));
        if (!room) return socket.send(JSON.stringify({ t: 'error', why: 'server busy' }));
        member = room.join(socket, { name: msg.name, skin: msg.skin });
        if (!member) {
          socket.send(JSON.stringify({ t: 'full', max: MAX_HUMANS }));
          room = null;
          return;
        }
        if (typeof msg.vr === 'number') member.viewRadius = clampView(msg.vr);
        socket.send(JSON.stringify({
          t: 'welcome',
          id: member.id,
          room: room.code,
          tickHz: TICK_HZ,
          snapHz: SNAP_HZ,
          worldRadius: CONFIG.WORLD_RADIUS,
          buff: member.secret ? { title: member.secret.title, buffs: member.secret.buffs } : null,
          skin: member.skin,
          spawn: headState(member.snake),
        }));
        for (const other of room.members.values()) {
          if (other !== member) other.pending.push({ t: 'peer', name: member.name, gone: false });
        }
        break;
      }

      case 'in': {
        if (!member || !member.snake) return;
        const a = Number(msg.a);
        if (Number.isFinite(a)) member.snake.input.aim = a;
        member.snake.input.boost = !!msg.b;
        break;
      }

      case 'view': {
        if (!member) return;
        member.viewRadius = clampView(Number(msg.vr));
        break;
      }

      case 'respawn': {
        if (!member || !room) return;
        if (member.snake && !member.snake.dead) return;
        const snake = room.respawn(member);
        socket.send(JSON.stringify({ t: 'respawned', spawn: headState(snake) }));
        break;
      }

      case 'ping':
        socket.send(JSON.stringify({ t: 'pong', c: msg.c }));
        break;
    }
  });

  socket.on('close', () => {
    if (room && member) room.leave(member);
    room = null;
    member = null;
  });

  socket.on('error', () => socket.terminate());

  socket.isAlive = true;
  socket.on('pong', () => { socket.isAlive = true; lastSeen = Date.now(); });
  socket.idleCheck = () => Date.now() - lastSeen > IDLE_KICK_MS;
});

function clampView(v) {
  if (!Number.isFinite(v)) return 900;
  return Math.max(300, Math.min(VIEW_MAX, v));
}

function headState(snake) {
  if (!snake) return null;
  return {
    x: snake.x,
    y: snake.y,
    angle: snake.angle,
    score: snake.score,
    invincible: snake.invincible,
    infiniteBoost: snake.infiniteBoost,
  };
}

// Drop sockets that stopped answering, and free rooms nobody came back to.
setInterval(() => {
  for (const socket of wss.clients) {
    if (socket.isAlive === false || (socket.idleCheck && socket.idleCheck())) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
  for (const [code, room] of rooms) {
    if (room.expired()) {
      room.stop();
      rooms.delete(code);
    }
  }
}, 20000);

server.listen(PORT, () => {
  console.log(`neon-slither server listening on :${PORT} (tick ${TICK_HZ}Hz, snapshots ${SNAP_HZ}Hz)`);
});
