/*
 * Dev-only harness: connects two scripted players to a running server and
 * reports what each of them actually receives. Not shipped to the site.
 *
 *   node probe.js [wsUrl] [room]
 */

const WebSocket = require('ws');
const { Protocol } = require('./sim');

const URL = process.argv[2] || 'ws://127.0.0.1:8787';
const ROOM = process.argv[3] || 'testroom';
const RUN_MS = 12000;

function player(name, skin, steer) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL);
    const stat = {
      name, snapshots: 0, bytes: 0, welcome: null, deaths: 0, kills: 0, eats: 0,
      peers: new Set(), sawOtherHuman: false, maxSnakes: 0, lastScore: 0, lastRank: 0,
      seenIds: new Set(), foodSeen: 0, food: new Map(), jsonBytes: 0, err: null,
    };
    let angle = Math.random() * Math.PI * 2;
    let inputTimer = null;

    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'join', room: ROOM, name, skin, vr: 900 }));
      inputTimer = setInterval(() => {
        angle = steer(angle);
        ws.send(JSON.stringify({ t: 'in', a: angle, b: false }));
      }, 50);
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        const snap = Protocol.decodeSnapshot(buf);
        stat.snapshots++;
        stat.bytes += data.byteLength;
        stat.maxSnakes = Math.max(stat.maxSnakes, snap.snakes.length);
        for (const f of snap.added) stat.food.set(f.id, f);
        for (const id of snap.dropped) stat.food.delete(id);
        stat.foodSeen = Math.max(stat.foodSeen, stat.food.size);
        for (const s of snap.snakes) {
          stat.seenIds.add(s.id);
          if (s.human && !s.you) stat.sawOtherHuman = true;
        }
        return;
      }
      stat.jsonBytes += data.length;
      const msg = JSON.parse(data.toString());
      if (msg.t === 'welcome') stat.welcome = msg;
      else if (msg.t === 'lb') { stat.lastScore = msg.me; stat.lastRank = msg.rank; stat.lbRows = msg.rows.length; }
      else if (msg.t === 'full') stat.err = 'room full';
      else if (msg.t === 'ev') {
        for (const ev of msg.evs) {
          if (ev.t === 'dead') { stat.deaths++; stat.lastDeath = ev; ws.send(JSON.stringify({ t: 'respawn' })); }
          else if (ev.t === 'kill') stat.kills++;
          else if (ev.t === 'eat') stat.eats++;
          else if (ev.t === 'peer') stat.peers.add(ev.name + (ev.gone ? ' (left)' : ' (joined)'));
        }
      }
    });

    ws.on('error', (e) => { stat.err = e.message; });

    setTimeout(() => {
      clearInterval(inputTimer);
      ws.close();
      resolve(stat);
    }, RUN_MS);
  });
}

(async () => {
  const [a, b] = await Promise.all([
    player('Bryan', 'mint', (x) => x + 0.06),
    player('Ella', 'cyan', (x) => x - 0.045),
  ]);

  const secs = RUN_MS / 1000;
  for (const s of [a, b]) {
    const snapRate = s.bytes / 1024 / secs;
    const jsonRate = s.jsonBytes / 1024 / secs;
    console.log(`\n[${s.name}] id=${s.welcome ? s.welcome.id : '-'} err=${s.err || 'none'}`);
    console.log(`  snapshots=${s.snapshots} (${(s.snapshots / secs).toFixed(1)}/s)`);
    console.log(`  down: ${snapRate.toFixed(1)}KB/s snapshots + ${jsonRate.toFixed(1)}KB/s messages`
      + ` = ${(snapRate + jsonRate).toFixed(1)}KB/s (${((snapRate + jsonRate) * 3600 / 1024).toFixed(0)}MB/hour)`);
    console.log(`  snakes visible (max)=${s.maxSnakes} distinct ids=${s.seenIds.size} food in view (max)=${s.foodSeen}`);
    console.log(`  saw other human=${s.sawOtherHuman} peers=${[...s.peers].join(', ') || 'none'}`);
    console.log(`  eats=${s.eats} kills=${s.kills} deaths=${s.deaths} score=${s.lastScore} rank=${s.lastRank}/  lbRows=${s.lbRows}`);
    if (s.lastDeath) console.log(`  last death: by ${s.lastDeath.by}, score ${s.lastDeath.score}, rank ${s.lastDeath.rank}/${s.lastDeath.total}`);
  }

  const ok = a.sawOtherHuman && b.sawOtherHuman;
  console.log(`\n${ok ? 'PASS' : 'FAIL'}: both clients saw the other human snake`);
  process.exit(ok ? 0 : 1);
})();
