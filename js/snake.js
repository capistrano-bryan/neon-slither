/* A snake: a head that moves forward, plus body segments sampled along its
   trail. Players and bots use the same class; only the steering differs. */

const PATH_CAP = Math.ceil(
  (CONFIG.MAX_SEGMENTS * CONFIG.MAX_RADIUS * CONFIG.SEG_SPACING_RATIO) / CONFIG.PATH_STEP
) + 16;

function scoreForSegments(segments) {
  return Math.max(0, (segments - CONFIG.BASE_SEGMENTS) * CONFIG.SCORE_PER_SEGMENT);
}

class Snake {
  constructor(opts) {
    this.name = opts.name || 'snake';
    this.isPlayer = !!opts.isPlayer;
    this.skinName = opts.skin || 'mint';
    this.skin = SKINS[this.skinName] || SKINS.mint;

    this.x = opts.x || 0;
    this.y = opts.y || 0;
    this.angle = opts.angle !== undefined ? opts.angle : Math.random() * TAU;
    this.score = opts.score || 0;

    this.invincible = !!opts.invincible;
    this.infiniteBoost = !!opts.infiniteBoost;

    this.boosting = false;
    this.dead = false;
    this.killedBy = null;
    this.wobble = Math.random() * 100;
    this.dropDebt = 0;

    // Trail ring buffer: index 0 is the newest point (just behind the head).
    this.px = new Float32Array(PATH_CAP);
    this.py = new Float32Array(PATH_CAP);
    this.pHead = 0;
    this.pCount = 0;

    this.segX = new Float32Array(CONFIG.MAX_SEGMENTS);
    this.segY = new Float32Array(CONFIG.MAX_SEGMENTS);
    this.segN = 0;

    this._seedTrail();
    this.rebuildSegments();
  }

  get radius() {
    const t = Math.min(this.score, CONFIG.RADIUS_SCORE_CAP) / CONFIG.RADIUS_SCORE_CAP;
    return CONFIG.BASE_RADIUS + (CONFIG.MAX_RADIUS - CONFIG.BASE_RADIUS) * Math.pow(t, 0.6);
  }

  get segCount() {
    const n = CONFIG.BASE_SEGMENTS + Math.floor(this.score / CONFIG.SCORE_PER_SEGMENT);
    return clamp(n, CONFIG.BASE_SEGMENTS, CONFIG.MAX_SEGMENTS);
  }

  get segSpacing() {
    return this.radius * CONFIG.SEG_SPACING_RATIO;
  }

  get canBoost() {
    return this.infiniteBoost || this.score > CONFIG.BOOST_MIN_SCORE;
  }

  get length() {
    return this.segCount;
  }

  _seedTrail() {
    // Lay the starting body out straight behind the head.
    const need = Math.min(PATH_CAP, Math.ceil((this.segCount * this.segSpacing) / CONFIG.PATH_STEP) + 4);
    const dx = -Math.cos(this.angle) * CONFIG.PATH_STEP;
    const dy = -Math.sin(this.angle) * CONFIG.PATH_STEP;
    for (let i = 0; i < need; i++) this._pushPoint(this.x + dx * i, this.y + dy * i);
  }

  _pushPoint(x, y) {
    this.pHead = (this.pHead - 1 + PATH_CAP) % PATH_CAP;
    this.px[this.pHead] = x;
    this.py[this.pHead] = y;
    if (this.pCount < PATH_CAP) this.pCount++;
  }

  pointX(i) { return this.px[(this.pHead + i) % PATH_CAP]; }
  pointY(i) { return this.py[(this.pHead + i) % PATH_CAP]; }

  /* Sample body segment centres at even spacing along the trail. */
  rebuildSegments() {
    const n = this.segCount;
    const step = this.segSpacing / CONFIG.PATH_STEP;
    const last = this.pCount - 1;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const t = i * step;
      const i0 = Math.min(Math.floor(t), last);
      const i1 = Math.min(i0 + 1, last);
      const f = t - i0;
      const x = lerp(this.pointX(i0), this.pointX(i1), f);
      const y = lerp(this.pointY(i0), this.pointY(i1), f);
      this.segX[i] = x;
      this.segY[i] = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    this.segN = n;
    this.minX = minX; this.maxX = maxX;
    this.minY = minY; this.maxY = maxY;
  }

  /* Steers toward targetAngle, advances, and returns food to drop (or null). */
  update(dt, targetAngle, wantBoost) {
    this.wobble += dt;

    this.boosting = !!wantBoost && this.canBoost;

    const rate = CONFIG.TURN_RATE * Math.pow(CONFIG.BASE_RADIUS / this.radius, 0.4)
      * (this.boosting ? 0.92 : 1);
    const maxTurn = rate * dt;
    this.angle += clamp(angleDiff(targetAngle, this.angle), -maxTurn, maxTurn);
    if (this.angle > Math.PI) this.angle -= TAU;
    if (this.angle < -Math.PI) this.angle += TAU;

    const speed = this.boosting ? CONFIG.BOOST_SPEED : CONFIG.BASE_SPEED;
    this.x += Math.cos(this.angle) * speed * dt;
    this.y += Math.sin(this.angle) * speed * dt;

    // Extend the trail in fixed-length steps so segment spacing is uniform.
    let dx = this.x - this.pointX(0);
    let dy = this.y - this.pointY(0);
    let d = Math.hypot(dx, dy);
    let guard = 0;
    while (d >= CONFIG.PATH_STEP && guard++ < 64) {
      const t = CONFIG.PATH_STEP / d;
      this._pushPoint(this.pointX(0) + dx * t, this.pointY(0) + dy * t);
      dx = this.x - this.pointX(0);
      dy = this.y - this.pointY(0);
      d = Math.hypot(dx, dy);
    }

    let drop = null;
    if (this.boosting && !this.infiniteBoost) {
      this.score = Math.max(0, this.score - CONFIG.BOOST_DRAIN * dt);
      this.dropDebt += CONFIG.BOOST_DRAIN * dt;
      if (this.dropDebt >= 3) {
        this.dropDebt = 0;
        const tail = Math.max(0, this.segN - 1);
        drop = { x: this.segX[tail] + rand(-4, 4), y: this.segY[tail] + rand(-4, 4), value: 2 };
      }
    }

    this.rebuildSegments();
    return drop;
  }

  /* Keeps the snake inside the arena. Returns true if it should die. */
  enforceBounds() {
    const limit = CONFIG.WORLD_RADIUS - this.radius;
    const d = Math.hypot(this.x, this.y);
    if (d <= limit) return false;
    if (!this.invincible) return true;
    const k = limit / d;
    this.x *= k;
    this.y *= k;
    return false;
  }

  grow(value) {
    this.score += value;
  }

  headDistanceTo(x, y) {
    return Math.hypot(x - this.x, y - this.y);
  }
}
