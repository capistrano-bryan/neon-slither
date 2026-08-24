/*
 * Multiplayer client.
 *
 * The server owns the world; this file turns the snapshot stream into
 * something the existing renderer can draw. Two tricks make it feel local:
 *
 *   - Other snakes and pellets are drawn slightly in the past and interpolated
 *     between snapshots, so 15 updates a second look smooth.
 *   - Your own snake is simulated locally from your own input, so steering has
 *     no round-trip lag. The server stays authoritative: it owns your score and
 *     your death, and a large positional disagreement snaps you back.
 */

const Net = {
  INTERP_MS: 110,        // how far behind the newest snapshot we draw others
  INPUT_HZ: 20,
  SNAP_KEEP: 12,
  DESYNC_SNAP: 130,      // world units of disagreement before we hard-correct
  CONNECT_SLOW_MS: 3500, // after this we tell the player the host is waking up
  CONNECT_GIVEUP_MS: 95000,

  ws: null,
  status: 'idle',        // idle | connecting | waking | joined | full | error | closed
  statusText: '',
  youId: 0,
  room: '',
  buff: null,

  local: null,           // locally predicted copy of your own snake
  dead: null,            // death summary from the server
  hud: { score: 0, length: 0, rank: 0, total: 0, rows: [] },
  radar: [],
  peers: [],

  world: null,           // shadow world handed to the renderer
  snaps: [],
  names: new Map(),
  food: new Map(),
  foodDirty: true,
  renderTime: 0,
  lastSnapAt: 0,
  ping: 0,

  _inputAt: 0,
  _pingAt: 0,
  _openedAt: 0,
  _onEvent: null,

  /* ------------------------------ lifecycle ------------------------------ */

  init() {
    this.world = {
      snakes: [],
      food: [],
      foodGrid: new SpatialGrid(CONFIG.GRID_CELL),
      bursts: [],
      time: 0,
    };
    this._scratchX = new Float32Array(CONFIG.MAX_SEGMENTS);
    this._scratchY = new Float32Array(CONFIG.MAX_SEGMENTS);
  },

  /*
   * Where the server lives: an explicit ?server= wins, a page opened from home
   * talks to a server on the same machine, and anything else uses the deployed
   * address from net-config.js.
   */
  serverUrl() {
    const param = new URLSearchParams(location.search).get('server');
    if (param) return param;

    const host = location.hostname;
    const atHome = host === 'localhost' || host === '127.0.0.1'
      || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
    if (atHome) return `ws://${host}:${NET_CONFIG.LOCAL_PORT}`;

    if (NET_CONFIG.SERVER_URL) return NET_CONFIG.SERVER_URL;
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  },

  connect(opts, onEvent) {
    this.disconnect();
    if (!this.world) this.init();

    this._onEvent = onEvent || null;
    this.status = 'connecting';
    this.statusText = 'Connecting\u2026';
    this.youId = 0;
    this.dead = null;
    this.local = null;
    this.buff = null;
    this.peers = [];
    this.snaps.length = 0;
    this.names.clear();
    this.food.clear();
    this.world.snakes.length = 0;
    this.world.bursts.length = 0;
    this.renderTime = 0;
    this.foodDirty = true;
    this._openedAt = Date.now();
    this._joinOpts = opts;

    let ws;
    try {
      ws = new WebSocket(this.serverUrl());
    } catch (e) {
      return this._fail('Bad server address');
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.statusText = 'Joining\u2026';
      ws.send(JSON.stringify({
        t: 'join',
        room: opts.room,
        name: opts.name,
        skin: opts.skin,
        vr: opts.viewRadius || 700,
      }));
    };
    ws.onmessage = (e) => this._onMessage(e);
    ws.onerror = () => {
      if (this.status !== 'joined') this._fail('Could not reach the server');
    };
    ws.onclose = () => {
      if (this.status === 'joined') {
        this.status = 'closed';
        this.statusText = 'Connection lost';
        this._emit({ t: 'closed' });
      } else if (this.status === 'connecting' || this.status === 'waking') {
        this._fail('Could not reach the server');
      }
    };

    // Cold-started free hosting can take up to a minute to answer.
    this._watchdog = setInterval(() => {
      if (this.status !== 'connecting' && this.status !== 'waking') return;
      const waited = Date.now() - this._openedAt;
      if (waited > this.CONNECT_GIVEUP_MS) return this._fail('Server did not answer');
      if (waited > this.CONNECT_SLOW_MS) {
        this.status = 'waking';
        this.statusText = 'Waking the server\u2026 this takes up to a minute on the free plan';
        this._emit({ t: 'status' });
      }
    }, 1000);
  },

  disconnect() {
    if (this._watchdog) { clearInterval(this._watchdog); this._watchdog = null; }
    if (this.ws) {
      this.ws.onopen = this.ws.onmessage = this.ws.onerror = this.ws.onclose = null;
      try { this.ws.close(); } catch (e) { /* already gone */ }
      this.ws = null;
    }
    if (this.status === 'joined') this.status = 'closed';
  },

  get connected() {
    return this.status === 'joined' && this.ws && this.ws.readyState === 1;
  },

  _fail(why) {
    this.status = 'error';
    this.statusText = why;
    if (this._watchdog) { clearInterval(this._watchdog); this._watchdog = null; }
    this._emit({ t: 'error', why });
  },

  _emit(ev) {
    if (this._onEvent) this._onEvent(ev);
  },

  _send(obj) {
    if (!this.ws || this.ws.readyState !== 1) return;
    this.ws.send(JSON.stringify(obj));
  },

  /* ------------------------------ messages ------------------------------ */

  _onMessage(e) {
    if (typeof e.data !== 'string') return this._onSnapshot(e.data);

    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch (err) {
      return;
    }

    switch (msg.t) {
      case 'welcome':
        this.status = 'joined';
        this.statusText = '';
        this.youId = msg.id;
        this.room = msg.room;
        this.buff = msg.buff;
        // A secret name can override the chosen skin, so remember what we got.
        this.skin = msg.skin;
        if (this._watchdog) { clearInterval(this._watchdog); this._watchdog = null; }
        this._spawnLocal(msg.spawn, this.skin);
        this._emit({ t: 'joined', welcome: msg });
        break;

      case 'full':
        this.status = 'full';
        this.statusText = 'That room already has two players';
        this._emit({ t: 'full' });
        break;

      case 'error':
        this._fail(msg.why || 'Server error');
        break;

      case 'names':
        for (const [id, name] of msg.n) this.names.set(id, name);
        break;

      case 'roster':
        this.peers = msg.humans || [];
        this._emit({ t: 'roster', humans: this.peers });
        break;

      case 'lb':
        this.hud.rows = msg.rows || [];
        this._setRadar(msg.radar);
        this.hud.rank = msg.rank;
        this.hud.total = msg.total;
        this.hud.score = msg.me;
        this.hud.length = msg.len;
        // The server owns growth, so mirror it onto the predicted snake.
        if (this.local && !this.local.dead) this.local.score = msg.me;
        break;

      case 'respawned':
        this.dead = null;
        this._spawnLocal(msg.spawn, this.skin);
        this._emit({ t: 'respawned' });
        break;

      case 'pong':
        this.ping = Date.now() - msg.c;
        break;

      case 'ev':
        for (const ev of msg.evs) this._onGameEvent(ev);
        break;
    }
  },

  /* Minimap blips for every live snake, including the ones out of view. */
  _setRadar(radar) {
    this.radar.length = 0;
    if (!radar) return;
    for (const [x, y, owner] of radar) {
      this.radar.push({ x, y, isPlayer: owner === this.youId, isHuman: owner > 0 });
    }
  },

  _onGameEvent(ev) {
    switch (ev.t) {
      case 'dead':
        this.dead = ev;
        if (this.local) this.local.dead = true;
        this._emit({ t: 'dead', info: ev });
        break;
      case 'burst':
        this.world.bursts.push({ x: ev.x, y: ev.y, t: 0, life: 0.55, color: ev.c });
        break;
      default:
        this._emit(ev);
    }
  },

  _onSnapshot(buffer) {
    const snap = Protocol.decodeSnapshot(buffer);
    if (!snap) return;

    for (const f of snap.added) this.food.set(f.id, f);
    for (const id of snap.dropped) this.food.delete(id);
    if (snap.added.length || snap.dropped.length) this.foodDirty = true;

    this.snaps.push(snap);
    while (this.snaps.length > this.SNAP_KEEP) this.snaps.shift();
    this.lastSnapAt = snap.time;

    const mine = snap.snakes.find((s) => s.you);
    if (mine) this._reconcile(mine);
  },

  /* ---------------------------- own snake ---------------------------- */

  _spawnLocal(spawn, skin) {
    if (!spawn) return;
    this.local = new Snake({
      name: (this._joinOpts && this._joinOpts.name) || 'you',
      isPlayer: true,
      skin: skin || (this._joinOpts && this._joinOpts.skin),
      x: spawn.x,
      y: spawn.y,
      angle: spawn.angle,
      score: spawn.score,
      invincible: spawn.invincible,
      infiniteBoost: spawn.infiniteBoost,
    });
  },

  /*
   * The server's copy of us is always a little behind, so small differences are
   * expected and ignored. A big gap means something happened that prediction
   * could not know about, and we jump to the truth.
   */
  _reconcile(serverSnake) {
    const p = this.local;
    if (!p || p.dead) return;
    p.score = serverSnake.score;
    const drift = Math.hypot(serverSnake.x - p.x, serverSnake.y - p.y);
    if (drift > this.DESYNC_SNAP) {
      p.x = serverSnake.x;
      p.y = serverSnake.y;
      p.angle = serverSnake.angle;
      p._seedTrail();
      p.rebuildSegments();
    }
  },

  /* Advances prediction and rebuilds the shadow world for this frame. */
  step(dt, aim, boosting) {
    if (!this.world) this.init();

    if (this.local && !this.local.dead) {
      this.local.update(dt, aim, this.local.canBoost && boosting);
      const now = Date.now();
      if (now - this._inputAt > 1000 / this.INPUT_HZ) {
        this._inputAt = now;
        this._send({ t: 'in', a: aim, b: !!boosting });
      }
      if (now - this._pingAt > 4000) {
        this._pingAt = now;
        this._send({ t: 'ping', c: now });
      }
    }

    this._advanceClock(dt);
    this._buildSnakes();
    this._buildFood();
    this._tickBursts(dt);
    this.world.time = this.renderTime / 1000;
  },

  reportViewRadius(r) {
    const rounded = Math.round(r / 50) * 50;
    if (rounded === this._lastView) return;
    this._lastView = rounded;
    this._send({ t: 'view', vr: rounded });
  },

  respawn() {
    this.dead = null;
    this._send({ t: 'respawn' });
  },

  /* Playback clock: chases the newest snapshot while advancing in real time. */
  _advanceClock(dt) {
    if (!this.snaps.length) return;
    const target = this.lastSnapAt - this.INTERP_MS;
    if (!this.renderTime || Math.abs(this.renderTime - target) > 600) {
      this.renderTime = target;
      return;
    }
    this.renderTime += dt * 1000;
    // Gently pull toward the target instead of jumping, to avoid visible hitches.
    this.renderTime += (target - this.renderTime) * Math.min(1, dt * 3);
  },

  _bracket() {
    const t = this.renderTime;
    let a = null, b = null;
    for (let i = this.snaps.length - 1; i >= 0; i--) {
      if (this.snaps[i].time <= t) { a = this.snaps[i]; b = this.snaps[i + 1] || null; break; }
    }
    if (!a) { a = this.snaps[0]; b = this.snaps[1] || null; }
    return { a, b };
  },

  _buildSnakes() {
    const out = this.world.snakes;
    out.length = 0;
    if (!this.snaps.length) {
      if (this.local && !this.local.dead) out.push(this.local);
      return;
    }

    const { a, b } = this._bracket();
    let f = 0;
    if (b && b.time > a.time) f = clamp((this.renderTime - a.time) / (b.time - a.time), 0, 1);
    const older = new Map();
    for (const s of a.snakes) older.set(s.id, s);

    const newest = b || a;
    for (const s of newest.snakes) {
      if (s.you) continue; // drawn from local prediction instead
      const prev = b ? older.get(s.id) : null;
      out.push(this._shadow(s, prev, f));
    }

    if (this.local && !this.local.dead) out.push(this.local);
  },

  /* Turns one decoded snake into an object the renderer understands. */
  _shadow(s, prev, f) {
    const view = this._viewFor(s.id);
    const lerpable = prev && prev.n === s.n;

    view.x = lerpable ? lerp(prev.x, s.x, f) : s.x;
    view.y = lerpable ? lerp(prev.y, s.y, f) : s.y;
    view.angle = lerpable ? prev.angle + angleDiff(s.angle, prev.angle) * f : s.angle;
    view.score = s.score;
    view.radius = s.radius;
    view.skinName = s.skinName;
    view.skin = SKINS[s.skinName] || SKINS.mint;
    view.boosting = s.boosting;
    view.invincible = s.invincible;
    view.isHuman = s.human;
    view.isPlayer = false;
    view.dead = false;
    view.name = this.names.get(s.id) || '';

    // Interpolate the wire polyline, then resample it to the density the
    // renderer's banding expects.
    const n = s.n;
    const wx = this._scratchX;
    const wy = this._scratchY;
    for (let i = 0; i < n; i++) {
      wx[i] = lerpable ? lerp(prev.px[i], s.px[i], f) : s.px[i];
      wy[i] = lerpable ? lerp(prev.py[i], s.py[i], f) : s.py[i];
    }

    const target = clamp(
      CONFIG.BASE_SEGMENTS + Math.floor(s.score / CONFIG.SCORE_PER_SEGMENT),
      CONFIG.BASE_SEGMENTS,
      CONFIG.MAX_SEGMENTS
    );
    view.segN = resamplePolyline(wx, wy, n, view.segX, view.segY, target);

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < view.segN; i++) {
      const x = view.segX[i], y = view.segY[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    view.minX = minX; view.maxX = maxX;
    view.minY = minY; view.maxY = maxY;
    return view;
  },

  /* Reused per-id so we are not allocating segment arrays every frame. */
  _viewFor(id) {
    if (!this._views) this._views = new Map();
    let v = this._views.get(id);
    if (!v) {
      v = {
        id,
        segX: new Float32Array(CONFIG.MAX_SEGMENTS),
        segY: new Float32Array(CONFIG.MAX_SEGMENTS),
        segN: 0,
      };
      this._views.set(id, v);
      if (this._views.size > 80) {
        // Bots come and go; drop the oldest entries so this cannot grow forever.
        const keys = [...this._views.keys()].slice(0, 20);
        for (const k of keys) if (k !== id) this._views.delete(k);
      }
    }
    return v;
  },

  _buildFood() {
    if (!this.foodDirty) return;
    this.foodDirty = false;
    const list = this.world.food;
    list.length = 0;
    this.world.foodGrid.clear();
    for (const f of this.food.values()) {
      list.push(f);
      this.world.foodGrid.insert(f.x, f.y, f);
    }
  },

  _tickBursts(dt) {
    const b = this.world.bursts;
    for (let i = b.length - 1; i >= 0; i--) {
      b[i].t += dt;
      if (b[i].t >= b[i].life) b.splice(i, 1);
    }
  },
};

/*
 * Redistributes a polyline into exactly `target` evenly spaced points, so a
 * decimated body ends up with the same segment density it had on the server.
 */
function resamplePolyline(px, py, n, outX, outY, target) {
  if (n <= 0) return 0;
  if (n === 1 || target <= 1) {
    outX[0] = px[0];
    outY[0] = py[0];
    return 1;
  }

  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
  if (total <= 0) {
    outX[0] = px[0];
    outY[0] = py[0];
    return 1;
  }

  const step = total / (target - 1);
  outX[0] = px[0];
  outY[0] = py[0];

  let seg = 1;
  let segStart = 0;
  let segLen = Math.hypot(px[1] - px[0], py[1] - py[0]);
  let k = 1;

  for (; k < target - 1; k++) {
    let want = k * step;
    while (seg < n - 1 && want > segStart + segLen) {
      segStart += segLen;
      seg++;
      segLen = Math.hypot(px[seg] - px[seg - 1], py[seg] - py[seg - 1]);
    }
    const t = segLen > 0 ? clamp((want - segStart) / segLen, 0, 1) : 0;
    outX[k] = lerp(px[seg - 1], px[seg], t);
    outY[k] = lerp(py[seg - 1], py[seg], t);
  }

  outX[target - 1] = px[n - 1];
  outY[target - 1] = py[n - 1];
  return target;
}
