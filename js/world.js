/* Simulation: food, snakes, bot AI, collisions. Rendering lives elsewhere. */

const SEG_STRIDE = 2; // only every Nth segment goes in the collision grid
const FOOD_REGRID = 0.25; // seconds; pellets barely move, so a full rebuild is rare
const NO_INPUT = { aim: undefined, boost: false };

class World {
  constructor() {
    this.food = [];
    this.snakes = [];
    this.player = null;
    this.foodGrid = new SpatialGrid(CONFIG.GRID_CELL);
    this.bodyGrid = new SpatialGrid(CONFIG.GRID_CELL);
    this.bursts = [];
    this.pendingBots = [];
    this.events = [];
    this.time = 0;
    this.usedNames = new Set();
    this.foodRegridAt = 0;
    this.foodSeq = 0;
  }

  /* -------------------------------- setup -------------------------------- */

  /* Pass playerOpts for single player; omit it when the server adds humans later. */
  reset(playerOpts) {
    this.food.length = 0;
    this.snakes.length = 0;
    this.bursts.length = 0;
    this.pendingBots.length = 0;
    this.events.length = 0;
    this.usedNames.clear();
    this.foodGrid.clear();
    this.time = 0;
    this.foodRegridAt = 0;

    for (let i = 0; i < CONFIG.FOOD_TARGET; i++) this.spawnFood();

    // Bots first, so humans can be placed somewhere genuinely clear.
    for (let i = 0; i < CONFIG.BOT_TARGET; i++) this.spawnBot(true);

    this.player = playerOpts ? this.addHuman(playerOpts) : null;
  }

  /*
   * Adds a human-controlled snake. Steer it by setting snake.input each tick.
   * Pass opts.near to drop them close to a friend instead of anywhere in the
   * arena, which is what makes a two-player room feel shared.
   */
  addHuman(opts) {
    const spot = opts.near
      ? this.findSafeSpawnNear(opts.near.x, opts.near.y, 260, 620, 300)
      : this.findSafeSpawn(CONFIG.WORLD_RADIUS * 0.75, 420);
    const snake = new Snake({
      name: opts.name,
      isPlayer: true,
      skin: opts.skin,
      x: spot.x,
      y: spot.y,
      score: opts.score || 0,
      invincible: opts.invincible,
      infiniteBoost: opts.infiniteBoost,
    });
    snake.input = { aim: snake.angle, boost: false };
    this.snakes.push(snake);
    this.usedNames.add(String(opts.name).toLowerCase());
    return snake;
  }

  removeSnake(snake) {
    const i = this.snakes.indexOf(snake);
    if (i >= 0) this.snakes.splice(i, 1);
    this.usedNames.delete(String(snake.name).toLowerCase());
  }

  /* Random spot that keeps its distance from every existing body. */
  findSafeSpawn(maxRadius, clearance) {
    return this._safeSpawn(() => randomPointInCircle(maxRadius), clearance);
  }

  /* Same, but in a ring around a point, so friends land within sight. */
  findSafeSpawnNear(cx, cy, minDist, maxDist, clearance) {
    const limit = CONFIG.WORLD_RADIUS - 140;
    return this._safeSpawn(() => {
      const a = Math.random() * TAU;
      const d = lerp(minDist, maxDist, Math.random());
      let x = cx + Math.cos(a) * d;
      let y = cy + Math.sin(a) * d;
      const out = Math.hypot(x, y);
      if (out > limit) { const k = limit / out; x *= k; y *= k; }
      return { x, y };
    }, clearance);
  }

  _safeSpawn(sample, clearance) {
    const need = clearance * clearance;
    let fallback = null;
    let fallbackDist = -1;
    for (let attempt = 0; attempt < 40; attempt++) {
      const p = sample();
      let nearest = Infinity;
      for (const s of this.snakes) {
        if (s.dead) continue;
        for (let i = 0; i < s.segN; i += 4) {
          const dx = p.x - s.segX[i];
          const dy = p.y - s.segY[i];
          const d2 = dx * dx + dy * dy;
          if (d2 < nearest) nearest = d2;
        }
      }
      if (nearest >= need) return p;
      if (nearest > fallbackDist) { fallbackDist = nearest; fallback = p; }
    }
    return fallback;
  }

  spawnFood(x, y, value, hue) {
    if (x === undefined) {
      const p = randomPointInCircle(CONFIG.WORLD_RADIUS - 40);
      x = p.x;
      y = p.y;
    }
    const v = value !== undefined ? value : randInt(CONFIG.FOOD_MIN_VALUE, CONFIG.FOOD_MAX_VALUE);
    const f = {
      id: ++this.foodSeq,
      x, y,
      value: v,
      r: lerp(CONFIG.FOOD_MIN_R, CONFIG.FOOD_MAX_R, clamp((v - 1) / 8, 0, 1)),
      hue: hue !== undefined ? hue : randInt(0, 359),
      phase: Math.random() * TAU,
      gone: false,
    };
    this.food.push(f);
    this.foodGrid.insert(f.x, f.y, f);
  }

  spawnBot(initial) {
    const spot = this.findSafeSpawn(CONFIG.WORLD_RADIUS * 0.9, 320);
    let name = pick(BOT_NAMES);
    let guard = 0;
    while (this.usedNames.has(name.toLowerCase()) && guard++ < 40) name = pick(BOT_NAMES);
    if (this.usedNames.has(name.toLowerCase())) name += ' ' + randInt(2, 99);
    this.usedNames.add(name.toLowerCase());

    const bot = new Snake({
      name,
      skin: pick(PICKABLE_SKINS),
      x: spot.x,
      y: spot.y,
      score: initial ? randInt(0, 700) : randInt(0, 220),
    });
    bot.ai = { retarget: 0, wander: bot.angle, target: null, boostFor: 0, panic: 0 };
    this.snakes.push(bot);
    return bot;
  }

  /* -------------------------------- update ------------------------------- */

  update(dt) {
    this.time += dt;
    this.events.length = 0;

    for (const s of this.snakes) {
      if (s.dead) continue;
      let aim, boost;
      if (s.isPlayer) {
        const inp = s.input || NO_INPUT;
        aim = inp.aim !== undefined ? inp.aim : s.angle;
        boost = !!inp.boost;
      } else {
        const plan = this._thinkBot(s, dt);
        aim = plan.aim;
        boost = plan.boost;
      }
      const drop = s.update(dt, aim, boost);
      if (drop) this.spawnFood(drop.x, drop.y, drop.value, s.skin.rainbow ? randInt(0, 359) : undefined);
      if (s.enforceBounds()) this._kill(s, null, 'the wall');
    }

    this._buildGrids();
    this._eatFood(dt);
    this._collide();
    this._maintainPopulation(dt);
    this._updateBursts(dt);
  }

  _buildGrids() {
    // Pellets are near-static and new ones are inserted on spawn, so a full
    // food rebuild only needs to run often enough to catch magnet drift.
    if (this.time >= this.foodRegridAt) {
      this.foodRegridAt = this.time + FOOD_REGRID;
      this.foodGrid.clear();
      for (let i = 0; i < this.food.length; i++) {
        const f = this.food[i];
        this.foodGrid.insert(f.x, f.y, f);
      }
    }

    this.bodyGrid.clear();
    for (let si = 0; si < this.snakes.length; si++) {
      const s = this.snakes[si];
      if (s.dead) continue;
      for (let i = 0; i < s.segN; i += SEG_STRIDE) {
        this.bodyGrid.insert(s.segX[i], s.segY[i], si * 512 + i);
      }
    }
  }

  _eatFood(dt) {
    let eaten = 0;
    for (const s of this.snakes) {
      if (s.dead) continue;
      const r = s.radius;
      const reach = r * CONFIG.MAGNET_RANGE;
      this.foodGrid.query(s.x, s.y, reach, (f) => {
        if (f.gone) return;
        const dx = s.x - f.x;
        const dy = s.y - f.y;
        const d = Math.hypot(dx, dy);
        if (d > reach) return;
        if (d < r + f.r) {
          f.gone = true;
          eaten++;
          s.grow(f.value);
          this.events.push({ type: 'eat', snake: s, value: f.value });
        } else {
          // Gentle magnet so near-misses still feel rewarding.
          const pull = (1 - d / reach) * 260 * dt;
          f.x += (dx / d) * pull;
          f.y += (dy / d) * pull;
        }
      });
    }
    if (!eaten) return;
    // Eaten pellets stay in the grid until the next rebuild; readers skip them.
    let w = 0;
    for (let i = 0; i < this.food.length; i++) {
      const f = this.food[i];
      if (!f.gone) this.food[w++] = f;
    }
    this.food.length = w;
    while (this.food.length < CONFIG.FOOD_TARGET) this.spawnFood();
  }

  _collide() {
    for (const s of this.snakes) {
      if (s.dead) continue;
      const reach = s.radius + CONFIG.MAX_RADIUS;
      let hitSnake = null;
      this.bodyGrid.query(s.x, s.y, reach, (code) => {
        if (hitSnake) return;
        const si = code >> 9;
        const seg = code & 511;
        const other = this.snakes[si];
        if (!other || other === s || other.dead || seg >= other.segN) return;
        const dx = s.x - other.segX[seg];
        const dy = s.y - other.segY[seg];
        const lim = s.radius * 0.6 + other.radius * 0.9;
        if (dx * dx + dy * dy < lim * lim) hitSnake = other;
      });
      if (!hitSnake) continue;

      if (s.invincible) {
        // Nothing can stop this snake, so the obstacle bursts instead.
        this._kill(hitSnake, s, s.name);
      } else {
        this._kill(s, hitSnake, hitSnake.name);
      }
    }
  }

  _kill(snake, killer, killerName) {
    if (snake.dead || snake.invincible) return;
    snake.dead = true;
    snake.killedBy = killerName || 'the wall';

    // Scatter the body as food, keeping the pellet count sane for long snakes.
    const step = Math.max(2, Math.ceil(snake.segN / 60));
    const perPellet = clamp((snake.score * 0.7) / Math.max(1, snake.segN / step), 2, 16);
    for (let i = 0; i < snake.segN; i += step) {
      this.spawnFood(
        snake.segX[i] + rand(-6, 6),
        snake.segY[i] + rand(-6, 6),
        Math.round(perPellet),
        snake.skin.rainbow ? randInt(0, 359) : undefined
      );
    }
    this.bursts.push({ x: snake.x, y: snake.y, t: 0, life: 0.55, color: snake.skin.glow });

    if (killer && killer !== snake) killer.grow(Math.min(snake.score * 0.25, 400));

    this.events.push({ type: 'death', snake, killer });

    if (!snake.isPlayer) {
      this.usedNames.delete(snake.name.toLowerCase());
      this.pendingBots.push(CONFIG.BOT_RESPAWN_DELAY);
    }
  }

  _maintainPopulation(dt) {
    for (let i = this.pendingBots.length - 1; i >= 0; i--) {
      this.pendingBots[i] -= dt;
      if (this.pendingBots[i] <= 0) {
        this.pendingBots.splice(i, 1);
        this.spawnBot(false);
      }
    }
    // Drop corpses once their food has been scattered.
    for (let i = this.snakes.length - 1; i >= 0; i--) {
      const s = this.snakes[i];
      if (s.dead && !s.isPlayer) this.snakes.splice(i, 1);
    }
  }

  _updateBursts(dt) {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      if (b.t >= b.life) this.bursts.splice(i, 1);
    }
  }

  /* -------------------------------- bot AI -------------------------------- */

  _thinkBot(bot, dt) {
    const ai = bot.ai;
    let aim = bot.angle;

    ai.retarget -= dt;
    if (ai.retarget <= 0) {
      ai.retarget = rand(0.25, 0.6);
      ai.target = this._findFoodFor(bot);
      ai.wander = bot.angle + rand(-0.9, 0.9);
    }

    const distFromCentre = Math.hypot(bot.x, bot.y);
    const edge = CONFIG.WORLD_RADIUS - 320;
    if (distFromCentre > edge) {
      // Curve back inside before clipping the wall.
      const inward = Math.atan2(-bot.y, -bot.x);
      const urgency = clamp((distFromCentre - edge) / 260, 0, 1);
      aim = bot.angle + angleDiff(inward, bot.angle) * lerp(0.2, 1, urgency);
    } else if (ai.target) {
      aim = Math.atan2(ai.target.y - bot.y, ai.target.x - bot.x);
    } else {
      aim = ai.wander;
    }

    // Look ahead for other snakes and swerve around them.
    const probe = bot.radius * 4 + 46;
    const px = bot.x + Math.cos(bot.angle) * probe;
    const py = bot.y + Math.sin(bot.angle) * probe;
    let threatX = 0, threatY = 0, threats = 0;
    this.bodyGrid.query(px, py, bot.radius * 3.4, (code) => {
      const si = code >> 9;
      const seg = code & 511;
      // The grid is one frame old, so the index may no longer be valid.
      const other = this.snakes[si];
      if (!other || other === bot || other.dead || seg >= other.segN) return;
      const dx = px - other.segX[seg];
      const dy = py - other.segY[seg];
      const lim = bot.radius * 3.4 + other.radius;
      if (dx * dx + dy * dy > lim * lim) return;
      threatX += other.segX[seg];
      threatY += other.segY[seg];
      threats++;
    });

    if (threats) {
      const toThreat = Math.atan2(threatY / threats - bot.y, threatX / threats - bot.x);
      const side = angleDiff(toThreat, bot.angle) >= 0 ? -1 : 1;
      aim = bot.angle + side * 1.5;
      ai.panic = 0.5;
    }

    ai.panic = Math.max(0, ai.panic - dt);
    ai.boostFor = Math.max(-3, ai.boostFor - dt);
    if (ai.boostFor <= -2 && bot.score > 220 && Math.random() < 0.006) ai.boostFor = rand(0.4, 1.4);
    const boost = ai.boostFor > 0 || (ai.panic > 0 && bot.score > 400);

    return { aim, boost };
  }

  _findFoodFor(bot) {
    let best = null;
    let bestScore = -Infinity;
    const range = 620;
    this.foodGrid.query(bot.x, bot.y, range, (f) => {
      if (f.gone) return;
      const d = Math.hypot(f.x - bot.x, f.y - bot.y);
      if (d > range) return;
      // Prefer big pellets nearby, and pellets roughly ahead of us.
      const ahead = Math.cos(angleDiff(Math.atan2(f.y - bot.y, f.x - bot.x), bot.angle));
      const s = f.value * 12 - d + ahead * 120;
      if (s > bestScore) { bestScore = s; best = f; }
    });
    return best;
  }

  /* ------------------------------ queries -------------------------------- */

  leaderboard(limit, forSnake) {
    const list = this.snakes
      .filter((s) => !s.dead)
      .sort((a, b) => b.score - a.score);
    const rank = list.indexOf(forSnake || this.player) + 1;
    return { rows: list.slice(0, limit), rank, total: list.length };
  }
}
