/*
 * Dev-only checks for the rules the server has to enforce on its own:
 * secret-name buffs, the two-human cap, and room isolation.
 *
 *   node test-rules.js [wsUrl]
 */

const WebSocket = require('ws');
const { Protocol, CONFIG, scoreForSegments } = require('./sim');

const URL = process.argv[2] || 'ws://127.0.0.1:8787';

function connect(name, room, opts = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL);
    const res = {
      name, welcome: null, full: false, deaths: 0, snapshots: 0,
      invincibleFlag: false, maxDistance: 0, humansSeen: new Set(), close: () => ws.close(),
    };
    let angle = 0;
    let timer = null;

    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'join', room, name, skin: 'mint', vr: 700 }));
      timer = setInterval(() => {
        // Aim outward from the centre to test the wall, or circle otherwise.
        ws.send(JSON.stringify({ t: 'in', a: opts.outward ? res.outAngle || 0 : (angle += 0.05), b: !!opts.boost }));
      }, 50);
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        const snap = Protocol.decodeSnapshot(buf);
        res.snapshots++;
        const me = snap.snakes.find((s) => s.you);
        if (me) {
          res.outAngle = Math.atan2(me.y, me.x);
          res.invincibleFlag = res.invincibleFlag || me.invincible;
          res.maxDistance = Math.max(res.maxDistance, Math.hypot(me.x, me.y));
          res.lastScore = me.score;
        }
        for (const s of snap.snakes) if (s.human && !s.you) res.humansSeen.add(s.id);
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.t === 'welcome') res.welcome = msg;
      else if (msg.t === 'full') res.full = true;
      else if (msg.t === 'ev') for (const ev of msg.evs) if (ev.t === 'dead') res.deaths++;
    });

    ws.on('close', () => clearInterval(timer));
    setTimeout(() => resolve(res), opts.runMs || 1500);
  });
}

const problems = [];
const check = (ok, label, detail) => {
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail ? ' \u2014 ' + detail : ''}`);
  if (!ok) problems.push(label);
};

(async () => {
  console.log('\nsecret names');
  // God mode drives straight at the wall for 14s and must survive, clamped inside.
  const god = await connect('BryanMahalKo', 'ruletest-god', { outward: true, boost: true, runMs: 14000 });
  check(!!god.welcome && god.welcome.buff && god.welcome.buff.title === 'GOD MODE',
    'BryanMahalKo gets GOD MODE', god.welcome && god.welcome.buff ? god.welcome.buff.buffs.join(', ') : 'no buff');
  check(god.welcome && god.welcome.spawn.invincible && god.welcome.spawn.infiniteBoost,
    'spawns invincible with infinite boost');
  check(god.invincibleFlag, 'other clients can see the invincible flag');
  check(god.deaths === 0, 'never dies', `deaths=${god.deaths}`);
  check(god.maxDistance <= CONFIG.WORLD_RADIUS + 1,
    'is clamped inside the arena instead of dying', `reached ${Math.round(god.maxDistance)} of ${CONFIG.WORLD_RADIUS}`);
  check(god.welcome && god.welcome.skin === 'rainbow', 'gets the rainbow skin');
  god.close();

  const titan = await connect('Heinz', 'ruletest-titan', { runMs: 1800 });
  const want = scoreForSegments(CONFIG.BASE_SEGMENTS * 10);
  check(!!titan.welcome && titan.welcome.buff && titan.welcome.buff.title === 'TITAN', 'Heinz gets TITAN');
  check(titan.welcome && titan.welcome.spawn.score >= want,
    'starts 10x longer', `score ${titan.welcome ? Math.round(titan.welcome.spawn.score) : 0} (expected >= ${want})`);
  check(titan.welcome && titan.welcome.skin === 'ketchup', 'gets the ketchup skin');
  titan.close();

  const plain = await connect('Someone', 'ruletest-plain', { runMs: 1500 });
  check(plain.welcome && !plain.welcome.buff, 'an ordinary name gets no buff');
  check(plain.welcome && plain.welcome.spawn.invincible === false, 'an ordinary name is mortal');
  plain.close();

  console.log('\nroom rules');
  const roomA1 = await connect('A1', 'ruleroom-a', { runMs: 2500 });
  const roomA2 = await connect('A2', 'ruleroom-a', { runMs: 2500 });
  const roomA3 = await connect('A3', 'ruleroom-a', { runMs: 2500 });
  check(!!roomA1.welcome && !!roomA2.welcome, 'two humans can share a room');
  check(roomA3.full && !roomA3.welcome, 'a third human is refused');
  check(roomA1.humansSeen.size >= 1 || roomA2.humansSeen.size >= 1,
    'room mates spawn within sight of each other');

  const roomB = await connect('B1', 'ruleroom-b', { runMs: 2500 });
  check(!!roomB.welcome, 'a different code opens a separate room');
  check(roomB.humansSeen.size === 0, 'rooms are isolated from each other');
  [roomA1, roomA2, roomA3, roomB].forEach((c) => c.close());

  console.log(problems.length ? `\nFAIL (${problems.length})` : '\nPASS: server enforces the rules');
  process.exit(problems.length ? 1 : 0);
})();
