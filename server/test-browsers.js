/*
 * Dev-only end-to-end test: serves the real site, opens it in two headless
 * Chrome windows, joins both to one room and checks that each browser actually
 * sees the other human, grows, and renders. Not part of the published site.
 *
 *   node mptest.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const STATIC_PORT = 8080;
const GAME_PORT = 8787;
const ROOM = 'autotest';
const PLAY_MS = 16000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const CHROME_CANDIDATES = [
  path.join(process.env['ProgramFiles'] || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['LOCALAPPDATA'] || '', 'Google/Chrome/Application/chrome.exe'),
];

function findChrome() {
  for (const c of CHROME_CANDIDATES) if (c && fs.existsSync(c)) return c;
  throw new Error('Chrome not found');
}

/* ------------------------------ static host ------------------------------ */

function serveStatic() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('nope');
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(STATIC_PORT, () => resolve(server)));
}

/* --------------------------------- CDP ---------------------------------- */

function httpJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Page {
  constructor(label, port, profile, proc) {
    this.label = label;
    this.port = port;
    this.profile = profile;
    this.proc = proc;
    this.nextId = 1;
    this.waiting = new Map();
    this.errors = [];
  }

  static async open(label, port, url) {
    const profile = path.join(os.tmpdir(), `neonslither-${label}-${Date.now()}`);
    const proc = spawn(findChrome(), [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--window-size=900,620',
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      url,
    ], { stdio: 'ignore' });

    const page = new Page(label, port, profile, proc);
    await page.attach();
    return page;
  }

  async attach() {
    let targets = null;
    for (let i = 0; i < 60; i++) {
      try {
        const list = await httpJson(`http://127.0.0.1:${this.port}/json/list`);
        targets = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (targets.length) break;
      } catch (e) { /* browser still starting */ }
      await sleep(300);
    }
    if (!targets || !targets.length) throw new Error(`${this.label}: no debuggable page`);

    this.ws = new WebSocket(targets[0].webSocketDebuggerUrl, { perMessageDeflate: false });
    await new Promise((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('error', rej);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.errors.push(d.exception ? (d.exception.description || d.exception.value) : d.text);
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        this.errors.push(msg.params.entry.text);
      }
    });

    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('Page.enable');
  }

  send(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => {
        if (this.waiting.has(id)) {
          this.waiting.delete(id);
          reject(new Error(`${this.label}: ${method} timed out`));
        }
      }, 20000);
    });
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`${this.label} eval failed: ${JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails.text)}`);
    }
    return r.result.value;
  }

  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }

  async close() {
    try { this.ws.close(); } catch (e) { /* ignore */ }
    try { this.proc.kill(); } catch (e) { /* ignore */ }
  }
}

/* -------------------------------- the test ------------------------------- */

const url = `http://127.0.0.1:${STATIC_PORT}/?server=ws://127.0.0.1:${GAME_PORT}`;

async function joinAs(page, name, spin, room = ROOM) {
  await page.eval(`(() => {
    window.__t = { spin: ${spin} };
    window.__seenOther = false;
    window.__maxRadarHumans = 0;
    window.__respawns = 0;
    document.getElementById('modeDuo').click();
    document.getElementById('nameInput').value = ${JSON.stringify(name)};
    document.getElementById('roomInput').value = ${JSON.stringify(room)};
    document.getElementById('playBtn').click();

    // Steer in a lazy circle so the snake keeps eating without my hands.
    window.__steer = setInterval(() => {
      Input.aimAngle += window.__t.spin;
      Input.hasAim = true;
    }, 120);

    // Bots kill people. Get back in so the run keeps testing two live players.
    window.__respawner = setInterval(() => {
      const panel = document.getElementById('gameover');
      if (!panel.classList.contains('hidden')) {
        document.getElementById('againBtn').click();
        window.__respawns++;
      }
    }, 400);

    // Sample continuously: whether they met matters over the whole run, not at
    // the instant the test happens to look.
    window.__watch = setInterval(() => {
      if (Net.world.snakes.some((s) => s.isHuman && !s.isPlayer)) window.__seenOther = true;
      const humans = Net.radar.filter((b) => b.isHuman).length;
      if (humans > window.__maxRadarHumans) window.__maxRadarHumans = humans;
    }, 200);
    return true;
  })()`);
}

async function waitJoined(page) {
  for (let i = 0; i < 120; i++) {
    const s = await page.eval('Net.status');
    if (s === 'joined') return true;
    if (s === 'error' || s === 'full') throw new Error(`${page.label} could not join: ${await page.eval('Net.statusText')}`);
    await sleep(250);
  }
  throw new Error(`${page.label} never joined`);
}

async function stats(page) {
  return page.eval(`(() => {
    const others = Net.world.snakes.filter((s) => s.isHuman && !s.isPlayer);
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    // Sample the canvas to prove something was actually drawn.
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let i = 0; i < px.length; i += 4 * 97) {
      if (px[i] > 24 || px[i + 1] > 24 || px[i + 2] > 34) lit++;
    }
    return {
      status: Net.status,
      hudVisible: !document.getElementById('hud').classList.contains('hidden'),
      youId: Net.youId,
      room: Net.room,
      score: Net.hud.score,
      length: Net.hud.length,
      rank: Net.hud.rank,
      total: Net.hud.total,
      ping: Net.ping,
      snakes: Net.world.snakes.length,
      food: Net.world.food.length,
      otherHumans: others.map((s) => ({ name: s.name, score: s.score, segN: s.segN })),
      localSegN: Net.local ? Net.local.segN : 0,
      localScore: Net.local ? Math.round(Net.local.score) : 0,
      peers: Net.peers.map((p) => p.name + (p.alive ? '' : ' (out)')),
      playersTag: document.getElementById('players').textContent.trim(),
      deaths: Net.dead ? 1 : 0,
      litSamples: lit,
      boardRows: document.querySelectorAll('#boardList li').length,
      buff: Net.buff ? Net.buff.title : null,
      radar: Net.radar.length,
      radarHumans: Net.radar.filter((b) => b.isHuman).length,
      sawOther: !!window.__seenOther,
      maxRadarHumans: window.__maxRadarHumans || 0,
      respawns: window.__respawns || 0,
    };
  })()`);
}

/* Steers straight at the wall until the server says we died. */
async function suicide(page) {
  await page.eval(`(() => {
    clearInterval(window.__steer);
    clearInterval(window.__respawner);
    window.__steer = setInterval(() => {
      if (!Net.local) return;
      Input.aimAngle = Math.atan2(Net.local.y, Net.local.x);
      Input.hasAim = true;
    }, 100);
    return true;
  })()`);

  for (let i = 0; i < 140; i++) {
    if (await page.eval('!!Net.dead')) return true;
    await sleep(250);
  }
  return false;
}

/* A third player must be turned away: the room is for two. */
function thirdWheel() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${GAME_PORT}`);
    let verdict = 'no reply';
    const done = setTimeout(() => { ws.close(); resolve(verdict); }, 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', room: ROOM, name: 'Gatecrasher', skin: 'rose' })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) { verdict = 'let in (got a snapshot)'; return; }
      const msg = JSON.parse(data.toString());
      if (msg.t === 'full') { verdict = 'full'; clearTimeout(done); ws.close(); resolve(verdict); }
      if (msg.t === 'welcome') { verdict = 'let in (welcomed)'; clearTimeout(done); ws.close(); resolve(verdict); }
    });
    ws.on('error', () => { verdict = 'connection error'; resolve(verdict); });
  });
}

/* Solo mode shares the simulation code, so it needs checking too. */
async function soloRun(page) {
  await page.eval(`(() => {
    document.getElementById('modeSolo').click();
    document.getElementById('nameInput').value = 'SoloTester';
    document.getElementById('playBtn').click();
    window.__steer = setInterval(() => { Input.aimAngle += 0.05; Input.hasAim = true; }, 120);
    return true;
  })()`);
  await sleep(9000);
  return page.eval(`(() => {
    const canvas = document.getElementById('game');
    const px = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let i = 0; i < px.length; i += 4 * 97) if (px[i] > 24 || px[i + 1] > 24 || px[i + 2] > 34) lit++;
    return {
      hudVisible: !document.getElementById('hud').classList.contains('hidden'),
      score: parseInt(document.getElementById('statScore').textContent, 10),
      rank: document.getElementById('statRank').textContent,
      boardRows: document.querySelectorAll('#boardList li').length,
      netUsed: Net.status !== 'idle',
      litSamples: lit,
    };
  })()`);
}

(async () => {
  const statics = await serveStatic();
  console.log(`static site on :${STATIC_PORT}, game server expected on :${GAME_PORT}`);

  const a = await Page.open('bryan', 9222, url);
  const b = await Page.open('ella', 9223, url);

  try {
    await sleep(1200);
    console.log('checking solo mode still works\u2026');
    const solo = await soloRun(a);
    console.log(`  solo: score=${solo.score} rank=${solo.rank} board=${solo.boardRows} lit=${solo.litSamples} usedNetwork=${solo.netUsed}`);
    await a.eval(`(() => {
      clearInterval(window.__steer);
      document.getElementById('menuBtn').click();
      return true;
    })()`);
    await sleep(500);
    await joinAs(a, 'Bryan', 0.05);
    await waitJoined(a);
    console.log('Bryan joined');

    await sleep(600);
    await joinAs(b, 'Ella', -0.042);
    await waitJoined(b);
    console.log('Ella joined');

    console.log(`playing for ${PLAY_MS / 1000}s\u2026`);
    await sleep(PLAY_MS);

    const sa = await stats(a);
    const sb = await stats(b);

    for (const [label, s] of [['Bryan', sa], ['Ella', sb]]) {
      console.log(`\n[${label}] room=${s.room} id=${s.youId} status=${s.status} hud=${s.hudVisible}`);
      console.log(`  score=${s.score} length=${s.length} rank=${s.rank}/${s.total} ping=${s.ping}ms`);
      console.log(`  visible snakes=${s.snakes} pellets=${s.food} leaderboard rows=${s.boardRows}`);
      console.log(`  predicted body segments=${s.localSegN} predicted score=${s.localScore}`);
      console.log(`  met the other human=${s.sawOther} (in view now: ${JSON.stringify(s.otherHumans)})`);
      console.log(`  radar blips=${s.radar} humans on radar (peak)=${s.maxRadarHumans}`);
      console.log(`  roster=${JSON.stringify(s.peers)} tag="${s.playersTag}" respawns=${s.respawns}`);
      console.log(`  canvas lit samples=${s.litSamples} buff=${s.buff}`);
    }

    await a.screenshot(path.join(__dirname, 'shot-bryan.png'));
    await b.screenshot(path.join(__dirname, 'shot-ella.png'));

    // A third player should be refused while the two of them are in.
    const gate = await thirdWheel();
    console.log(`\nthird player joining "${ROOM}": ${gate}`);

    // Death and respawn, without reconnecting.
    console.log('driving Bryan into the wall\u2026');
    const died = await suicide(a);
    let panelShown = false;
    let respawned = null;
    if (died) {
      await sleep(1200);
      panelShown = await a.eval("!document.getElementById('gameover').classList.contains('hidden')");
      await a.eval("document.getElementById('againBtn').click()");
      await sleep(1500);
      respawned = await a.eval(`({
        dead: !!Net.dead,
        status: Net.status,
        panel: !document.getElementById('gameover').classList.contains('hidden'),
        score: Net.local ? Math.round(Net.local.score) : -1,
        segN: Net.local ? Net.local.segN : 0,
      })`);
    }
    console.log(`  died=${died} death panel=${panelShown} after respawn=${JSON.stringify(respawned)}`);

    // No ?server= override: a page opened from home should find the local server.
    console.log('\nchecking zero-config local connection\u2026');
    const plain = await Page.open('plain', 9224, `http://127.0.0.1:${STATIC_PORT}/`);
    await sleep(1000);
    const resolved = await plain.eval('Net.serverUrl()');
    await joinAs(plain, 'Homebody', 0.04, 'zeroconf');
    let plainStatus = 'never joined';
    for (let i = 0; i < 40; i++) {
      plainStatus = await plain.eval('Net.status');
      if (plainStatus === 'joined' || plainStatus === 'error') break;
      await sleep(250);
    }
    console.log(`  resolved server=${resolved} status=${plainStatus}`);
    await plain.close();

    const problems = [];
    if (resolved !== `ws://127.0.0.1:${GAME_PORT}`) problems.push(`wrong local server url: ${resolved}`);
    if (plainStatus !== 'joined') problems.push(`zero-config connection failed (${plainStatus})`);
    if (!solo.hudVisible || solo.score <= 0) problems.push('solo mode did not play');
    if (solo.boardRows < 5 || solo.litSamples < 50) problems.push('solo mode did not render');
    if (solo.netUsed) problems.push('solo mode opened a network connection');
    if (gate !== 'full') problems.push(`third player was not refused (${gate})`);
    if (!died) problems.push('wall death never registered');
    if (died && !panelShown) problems.push('game over panel did not appear');
    if (respawned && (respawned.dead || respawned.panel || respawned.segN < 5)) {
      problems.push('respawn did not put the player back in');
    }
    if (respawned && respawned.status !== 'joined') problems.push('respawn dropped the connection');
    if (sa.radar < 5 || sb.radar < 5) problems.push('minimap radar empty');
    if (sa.maxRadarHumans < 2 || sb.maxRadarHumans < 2) problems.push('radar missing a human');
    if (!sa.hudVisible || !sb.hudVisible) problems.push('a client never entered the game');
    if (!sa.sawOther) problems.push('Bryan never saw Ella');
    if (!sb.sawOther) problems.push('Ella never saw Bryan');
    if (sa.score <= 0 && sb.score <= 0) problems.push('nobody scored');
    if (sa.litSamples < 50 || sb.litSamples < 50) problems.push('canvas looks blank');
    if (sa.food < 20 || sb.food < 20) problems.push('pellets missing');
    if (sa.localSegN < 5 || sb.localSegN < 5) problems.push('predicted body missing');
    if (sa.peers.length < 2 || sb.peers.length < 2) problems.push('roster did not show both humans');
    for (const [label, page] of [['Bryan', a], ['Ella', b]]) {
      const real = page.errors.filter((e) => !/favicon|manifest|AudioContext|autoplay/i.test(e));
      if (real.length) problems.push(`${label} JS errors: ${real.slice(0, 3).join(' | ')}`);
    }

    console.log(problems.length ? `\nFAIL\n - ${problems.join('\n - ')}` : '\nPASS: two browsers played together');
    await a.close();
    await b.close();
    statics.close();
    process.exit(problems.length ? 1 : 0);
  } catch (err) {
    console.error('\nERROR:', err.message);
    console.error('bryan errors:', a.errors.slice(0, 5));
    console.error('ella errors:', b.errors.slice(0, 5));
    await a.close();
    await b.close();
    statics.close();
    process.exit(1);
  }
})();
