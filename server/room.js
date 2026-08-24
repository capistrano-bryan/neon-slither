/*
 * One room = one authoritative world. Humans are capped at two; the rest of the
 * arena is bots, exactly like single player.
 *
 * The room only ticks while at least one human is connected, so an idle
 * instance costs nothing.
 */

const { CONFIG, Protocol, World, SECRETS, PICKABLE_SKINS, pick, scoreForSegments } = require('./sim');

const TICK_HZ = 30;
const SNAP_HZ = 15;
const STEP = 1 / TICK_HZ;
// Windows timers only fire on ~16ms boundaries, so the loop is driven by an
// accumulator and a short poll rather than trusting the interval itself.
const POLL_MS = 8;
const MAX_CATCHUP = 4;
const MAX_HUMANS = 2;
const HUMAN_IDS = [1, 2];   // stable slots, so bot ids can start above them
const BOT_ID_BASE = 100;
const VIEW_MAX = 1500;      // hard cap on how far a client may ask to see
const VIEW_PAD = 140;       // margin so entities stream in before they appear
const MAX_FOOD_ADDS = 400;  // per snapshot, so joining never sends one huge frame
const EMPTY_GRACE_MS = 90 * 1000;

class Room {
  constructor(code) {
    this.code = code;
    this.world = new World();
    this.world.reset();
    this.members = new Map(); // slot id -> member
    this.timeMs = 0;
    this.timer = null;
    this.lastTick = 0;
    this.tickCount = 0;
    this.emptyAt = Date.now();
    this.rosterDirty = true;
    this.lbAt = 0;
    this.nextBotId = 0;

    // Sized for the worst case: max view radius full of pellets, all dropped at once.
    const buf = Protocol.maxSize(CONFIG.BOT_TARGET + MAX_HUMANS + 4, 1800);
    this.buffer = new ArrayBuffer(buf);
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }

  get isFull() {
    return this.members.size >= MAX_HUMANS;
  }

  /* --------------------------- membership --------------------------- */

  join(socket, opts) {
    const slot = HUMAN_IDS.find((id) => !this.members.has(id));
    if (slot === undefined) return null;

    const name = String(opts.name || 'snake').trim().slice(0, 14) || 'snake';
    const secret = SECRETS[name.toLowerCase()] || null;
    const skin = secret && secret.skin
      ? secret.skin
      : (PICKABLE_SKINS.includes(opts.skin) ? opts.skin : pick(PICKABLE_SKINS));

    const member = {
      id: slot,
      socket,
      name,
      skin,
      secret,
      snake: null,
      viewRadius: 700,
      alive: true,
      pending: [],
      knownFood: new Set(),
      knownSnakes: new Map(), // id -> name, so names are sent once each
    };
    member.snake = this.spawnFor(member);
    this.members.set(slot, member);
    this.rosterDirty = true;
    this.emptyAt = 0;
    this.start();
    return member;
  }

  spawnFor(member) {
    const secret = member.secret;
    return this.world.addHuman({
      name: member.name,
      skin: member.skin,
      score: secret && secret.startLengthMultiplier
        ? scoreForSegments(CONFIG.BASE_SEGMENTS * secret.startLengthMultiplier)
        : 0,
      invincible: !!(secret && secret.invincible),
      infiniteBoost: !!(secret && secret.infiniteBoost),
      near: this.partnerAnchor(member),
    });
  }

  /* Spawn next to the other human when there is one, so the room feels shared. */
  partnerAnchor(member) {
    for (const m of this.members.values()) {
      if (m === member || !m.snake || m.snake.dead) continue;
      return { x: m.snake.x, y: m.snake.y };
    }
    return null;
  }

  leave(member) {
    if (!this.members.has(member.id)) return;
    this.members.delete(member.id);
    if (member.snake) this.world.removeSnake(member.snake);
    this.rosterDirty = true;
    for (const m of this.members.values()) m.pending.push({ t: 'peer', name: member.name, gone: true });
    if (!this.members.size) {
      this.emptyAt = Date.now();
      this.stop();
    }
  }

  respawn(member) {
    if (member.snake) this.world.removeSnake(member.snake);
    member.snake = this.spawnFor(member);
    member.alive = true;
    this.rosterDirty = true;
    return member.snake;
  }

  memberFor(snake) {
    for (const m of this.members.values()) if (m.snake === snake) return m;
    return null;
  }

  /* Rank that still works for a snake that has just died. */
  rankFor(snake) {
    let rank = 1;
    let total = snake.dead ? 1 : 0;
    for (const s of this.world.snakes) {
      if (s.dead) continue;
      total++;
      if (s.score > snake.score) rank++;
    }
    return { rank, total };
  }

  /* ------------------------------ loop ------------------------------ */

  start() {
    if (this.timer) return;
    this.lastTick = Date.now();
    this.acc = 0;
    this.timer = setInterval(() => this.pump(), POLL_MS);
  }

  /* Advances the world in fixed steps so physics never depends on timer jitter. */
  pump() {
    const now = Date.now();
    this.acc += (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (this.acc > STEP * MAX_CATCHUP) this.acc = STEP * MAX_CATCHUP;

    let steps = 0;
    while (this.acc >= STEP && steps < MAX_CATCHUP) {
      this.acc -= STEP;
      steps++;
      this.tick(now);
    }
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  expired() {
    return !this.members.size && this.emptyAt && Date.now() - this.emptyAt > EMPTY_GRACE_MS;
  }

  tick(now) {
    this.timeMs += STEP * 1000;
    this.world.update(STEP);
    this.collectEvents();

    this.tickCount++;
    if (this.tickCount % Math.round(TICK_HZ / SNAP_HZ) === 0) this.broadcastSnapshots();
    for (const m of this.members.values()) this.flushPending(m);
    if (this.rosterDirty) this.broadcastRoster();
    if (now - this.lbAt > 400) { this.lbAt = now; this.broadcastLeaderboard(); }
  }

  /* Turns simulation events into per-member messages. */
  collectEvents() {
    for (const ev of this.world.events) {
      if (ev.type === 'eat') {
        const m = this.memberFor(ev.snake);
        if (m) m.pending.push({ t: 'eat', v: ev.value });
        continue;
      }
      if (ev.type !== 'death') continue;

      const victim = this.memberFor(ev.snake);
      const killer = ev.killer ? this.memberFor(ev.killer) : null;

      if (victim) {
        victim.alive = false;
        const board = this.rankFor(ev.snake);
        victim.pending.push({
          t: 'dead',
          by: ev.snake.killedBy || 'the wall',
          score: Math.floor(ev.snake.score),
          length: ev.snake.length,
          rank: board.rank,
          total: board.total,
        });
        this.rosterDirty = true;
      }
      if (killer) killer.pending.push({ t: 'kill', name: ev.snake.name, human: !!victim });

      // Only send the explosion to people who could actually see it.
      for (const m of this.members.values()) {
        if (!m.snake) continue;
        const reach = Math.min(m.viewRadius, VIEW_MAX) + 200;
        if (Math.abs(m.snake.x - ev.snake.x) > reach || Math.abs(m.snake.y - ev.snake.y) > reach) continue;
        m.pending.push({
          t: 'burst',
          x: Math.round(ev.snake.x),
          y: Math.round(ev.snake.y),
          c: ev.snake.skin.glow,
        });
      }
    }
  }

  /* --------------------------- messaging --------------------------- */

  send(member, obj) {
    if (member.socket.readyState !== 1) return;
    member.socket.send(JSON.stringify(obj));
  }

  flushPending(member) {
    if (!member.pending.length) return;
    this.send(member, { t: 'ev', evs: member.pending });
    member.pending.length = 0;
  }

  broadcastRoster() {
    this.rosterDirty = false;
    const humans = [];
    for (const m of this.members.values()) {
      humans.push({ id: m.id, name: m.name, alive: !!(m.snake && !m.snake.dead) });
    }
    for (const m of this.members.values()) {
      this.send(m, { t: 'roster', you: m.id, humans });
    }
  }

  broadcastLeaderboard() {
    const board = this.world.leaderboard(10);
    const rows = board.rows.map((s) => ({ n: s.name, s: Math.floor(s.score), h: !!s.isPlayer }));

    // Coarse positions for the minimap. Snapshots are view-culled, so without
    // this the map would be blank and the two of you could never find each other.
    const radar = [];
    for (const s of this.world.snakes) {
      if (s.dead) continue;
      const owner = s.isPlayer ? this.memberFor(s) : null;
      radar.push([Math.round(s.x), Math.round(s.y), owner ? owner.id : 0]);
    }

    for (const m of this.members.values()) {
      const mine = m.snake ? this.rankFor(m.snake) : null;
      this.send(m, {
        t: 'lb',
        rows,
        radar,
        total: mine ? mine.total : board.total,
        rank: m.snake && !m.snake.dead && mine ? mine.rank : 0,
        me: m.snake ? Math.floor(m.snake.score) : 0,
        len: m.snake ? m.snake.length : 0,
      });
    }
  }

  broadcastSnapshots() {
    for (const m of this.members.values()) {
      if (m.socket.readyState !== 1) continue;
      // A dead player keeps watching from where they fell.
      const centre = m.snake;
      if (!centre) continue;

      const half = Math.min(m.viewRadius, VIEW_MAX) + VIEW_PAD;
      const x0 = centre.x - half, x1 = centre.x + half;
      const y0 = centre.y - half, y1 = centre.y + half;

      const snakes = [];
      const newNames = [];
      const liveIds = new Set();
      for (const s of this.world.snakes) {
        if (s.dead) continue;
        if (s.maxX < x0 || s.minX > x1 || s.maxY < y0 || s.minY > y1) continue;
        const owner = s.isPlayer ? this.memberFor(s) : null;
        const id = owner ? owner.id : this.botId(s);
        snakes.push({ snake: s, id, human: !!s.isPlayer, you: s === m.snake });
        liveIds.add(id);
        if (m.knownSnakes.get(id) !== s.name) {
          m.knownSnakes.set(id, s.name);
          newNames.push([id, s.name]);
        }
      }
      // Names never change, so they travel out of band exactly once.
      if (newNames.length) this.send(m, { t: 'names', n: newNames });
      if (m.knownSnakes.size > 300) {
        for (const id of m.knownSnakes.keys()) if (!liveIds.has(id)) m.knownSnakes.delete(id);
      }

      // Pellets are near-static, so send only what changed for this player.
      const inView = new Set();
      const fresh = [];
      this.world.foodGrid.query(centre.x, centre.y, half, (f) => {
        if (f.gone) return;
        if (f.x < x0 || f.x > x1 || f.y < y0 || f.y > y1) return;
        inView.add(f.id);
        if (!m.knownFood.has(f.id)) fresh.push(f);
      });

      // Cap new pellets per snapshot; the rest arrive on following frames.
      const added = fresh.length > MAX_FOOD_ADDS ? fresh.slice(0, MAX_FOOD_ADDS) : fresh;
      const dropped = [];
      const known = new Set();
      for (const id of m.knownFood) {
        if (inView.has(id)) known.add(id);
        else dropped.push(id);
      }
      for (const f of added) known.add(f.id);
      m.knownFood = known;

      const len = Protocol.encodeSnapshot(this.view, this.timeMs, m.id, snakes, added, dropped);
      m.socket.send(this.bytes.slice(0, len));
    }
  }

  /* Stable id per bot so clients can interpolate them across snapshots. */
  botId(snake) {
    if (!snake._netId) {
      this.nextBotId = (this.nextBotId + 1) % 60000;
      snake._netId = BOT_ID_BASE + this.nextBotId;
    }
    return snake._netId;
  }
}

module.exports = { Room, TICK_HZ, SNAP_HZ, MAX_HUMANS, VIEW_MAX };
