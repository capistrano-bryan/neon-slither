/* Canvas drawing: camera, arena, food, snakes, effects, minimap. */

const Renderer = {
  canvas: null,
  ctx: null,
  dpr: 1,
  w: 0,
  h: 0,
  cam: { x: 0, y: 0, zoom: 1 },
  shake: 0,

  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
  },

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = this.canvas.clientWidth || window.innerWidth;
    this.h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  },

  centerOn(snake) {
    this.cam.x = snake.x;
    this.cam.y = snake.y;
    this.cam.zoom = this.zoomFor(snake);
  },

  zoomFor(snake) {
    // Keep the snake a comfortable size on any screen, then pull back as it grows.
    const base = clamp(Math.min(this.w, this.h) / 420, 0.6, 1.8);
    return base * Math.pow(CONFIG.BASE_RADIUS / snake.radius, 0.45);
  },

  follow(snake, dt) {
    const k = 1 - Math.exp(-dt * 9);
    this.cam.x = lerp(this.cam.x, snake.x, k);
    this.cam.y = lerp(this.cam.y, snake.y, k);
    this.cam.zoom = lerp(this.cam.zoom, this.zoomFor(snake), 1 - Math.exp(-dt * 2.5));
  },

  worldTransform() {
    const ctx = this.ctx;
    const s = this.dpr * this.cam.zoom;
    let ox = this.w * this.dpr * 0.5;
    let oy = this.h * this.dpr * 0.5;
    if (this.shake > 0) {
      ox += rand(-1, 1) * this.shake * this.dpr;
      oy += rand(-1, 1) * this.shake * this.dpr;
    }
    ctx.setTransform(s, 0, 0, s, ox - this.cam.x * s, oy - this.cam.y * s);
  },

  screenTransform() {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  },

  viewBounds(pad) {
    const halfW = this.w / (2 * this.cam.zoom) + pad;
    const halfH = this.h / (2 * this.cam.zoom) + pad;
    return {
      x0: this.cam.x - halfW, x1: this.cam.x + halfW,
      y0: this.cam.y - halfH, y1: this.cam.y + halfH,
      halfW, halfH,
    };
  },

  draw(world, dt) {
    const ctx = this.ctx;
    this.shake = Math.max(0, this.shake - dt * 40);

    this.screenTransform();
    ctx.fillStyle = '#05060f';
    ctx.fillRect(0, 0, this.w, this.h);

    this.worldTransform();
    const view = this.viewBounds(80);

    this._drawGrid(view);
    this._drawBorder();
    this._drawFood(world, view);

    const visible = [];
    for (const s of world.snakes) {
      if (s.dead) continue;
      if (s.maxX < view.x0 || s.minX > view.x1 || s.maxY < view.y0 || s.minY > view.y1) continue;
      visible.push(s);
    }
    // Names go underneath so bodies never get lost behind the text.
    for (const s of visible) this._drawName(s, s.radius);
    for (const s of visible) this._drawSnake(s, world.time);
    this._drawBursts(world);

    this.screenTransform();
    this._drawStick();
  },

  _drawGrid(view) {
    const ctx = this.ctx;
    const step = 90;
    const x0 = Math.floor(view.x0 / step) * step;
    const y0 = Math.floor(view.y0 / step) * step;
    ctx.fillStyle = 'rgba(94, 129, 199, 0.16)';
    const dot = clamp(1.4 / this.cam.zoom, 0.6, 3);
    for (let x = x0; x < view.x1; x += step) {
      for (let y = y0; y < view.y1; y += step) {
        ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
      }
    }
  },

  _drawBorder() {
    const ctx = this.ctx;
    const R = CONFIG.WORLD_RADIUS;
    ctx.save();
    ctx.lineWidth = 12 / this.cam.zoom + 6;
    ctx.strokeStyle = 'rgba(255, 76, 108, 0.75)';
    ctx.shadowColor = 'rgba(255, 76, 108, 0.65)';
    ctx.shadowBlur = 26;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R + 4000, 0, TAU);
    ctx.arc(0, 0, R, 0, TAU, true);
    ctx.fillStyle = 'rgba(120, 12, 32, 0.20)';
    ctx.fill();
    ctx.restore();
  },

  _drawFood(world, view) {
    const ctx = this.ctx;
    const t = world.time;
    world.foodGrid.query(
      this.cam.x, this.cam.y,
      Math.max(view.halfW, view.halfH) + 60,
      (f) => {
        if (f.gone) return;
        if (f.x < view.x0 || f.x > view.x1 || f.y < view.y0 || f.y > view.y1) return;
        const pulse = 0.75 + 0.25 * Math.sin(t * 3 + f.phase);
        ctx.fillStyle = `hsla(${f.hue}, 95%, 62%, 0.16)`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r * 2.6 * pulse, 0, TAU);
        ctx.fill();
        ctx.fillStyle = `hsl(${f.hue}, 95%, 68%)`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r * pulse, 0, TAU);
        ctx.fill();
      }
    );
  },

  _drawSnake(s, time) {
    const ctx = this.ctx;
    const r = s.radius;
    const skin = s.skin;
    const rainbow = !!skin.rainbow;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const body = new Path2D();
    body.moveTo(s.segX[0], s.segY[0]);
    for (let i = 1; i < s.segN; i++) body.lineTo(s.segX[i], s.segY[i]);
    if (s.segN === 1) body.lineTo(s.segX[0] + 0.01, s.segY[0]);

    // Dark outline gives the body definition against the food glow.
    ctx.strokeStyle = 'rgba(3, 6, 14, 0.85)';
    ctx.lineWidth = r * 2 + 4;
    ctx.stroke(body);

    const glowing = s.isPlayer || s.isHuman || s.boosting || rainbow;
    if (glowing) {
      ctx.save();
      ctx.shadowColor = skin.glow;
      ctx.shadowBlur = s.boosting ? 34 : 18;
    }
    ctx.strokeStyle = skin.base;
    ctx.lineWidth = r * 2;
    ctx.stroke(body);
    if (glowing) ctx.restore();

    // Alternating rings across the full body width, as in the original.
    const bandLen = 2;
    const bandStep = 5;
    ctx.lineCap = 'butt';
    ctx.lineWidth = r * 2;
    if (rainbow) {
      for (let i = 1; i + bandLen < s.segN; i += bandStep) {
        ctx.strokeStyle = `hsl(${(i * 11 + time * 150) % 360}, 100%, 60%)`;
        ctx.beginPath();
        ctx.moveTo(s.segX[i], s.segY[i]);
        for (let j = 1; j <= bandLen; j++) ctx.lineTo(s.segX[i + j], s.segY[i + j]);
        ctx.stroke();
      }
    } else {
      // One path for every band keeps this to a single stroke call.
      const bands = new Path2D();
      for (let i = 1; i + bandLen < s.segN; i += bandStep) {
        bands.moveTo(s.segX[i], s.segY[i]);
        for (let j = 1; j <= bandLen; j++) bands.lineTo(s.segX[i + j], s.segY[i + j]);
      }
      ctx.strokeStyle = skin.accent;
      ctx.stroke(bands);
    }
    ctx.lineCap = 'round';

    this._drawHead(s, r, time);
  },

  _drawHead(s, r, time) {
    const ctx = this.ctx;
    const cos = Math.cos(s.angle);
    const sin = Math.sin(s.angle);

    if (s.invincible) {
      ctx.save();
      ctx.strokeStyle = `hsla(${(time * 220) % 360}, 100%, 70%, 0.9)`;
      ctx.lineWidth = 3;
      ctx.shadowColor = '#ffe27a';
      ctx.shadowBlur = 26;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r * 1.5 + Math.sin(time * 8) * 2, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = s.skin.base;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r * 1.06, 0, TAU);
    ctx.fill();

    for (const sign of [1, -1]) {
      const eyeX = s.x + (-sin * r * 0.5) * sign + cos * r * 0.36;
      const eyeY = s.y + (cos * r * 0.5) * sign + sin * r * 0.36;
      ctx.fillStyle = '#fdfdff';
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, r * 0.31, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#0a0d18';
      ctx.beginPath();
      ctx.arc(eyeX + cos * r * 0.12, eyeY + sin * r * 0.12, r * 0.155, 0, TAU);
      ctx.fill();
    }
  },

  _drawName(s, r) {
    const ctx = this.ctx;
    const size = clamp(13 / this.cam.zoom, 8, 30);
    ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // The other human stands out from the bots without stealing your own colour.
    ctx.fillStyle = s.isPlayer ? 'rgba(255,255,255,0.92)'
      : s.isHuman ? 'rgba(255,214,102,0.95)'
      : 'rgba(210,225,255,0.5)';
    ctx.fillText(s.name, s.x, s.y - r * 2.1 - size * 0.3);
  },

  _drawBursts(world) {
    const ctx = this.ctx;
    for (const b of world.bursts) {
      const p = b.t / b.life;
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 6 * (1 - p) + 1;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 30 + p * 150, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  },

  _drawStick() {
    if (!Input.stick.active) return;
    const ctx = this.ctx;
    const st = Input.stick;
    ctx.save();
    ctx.strokeStyle = 'rgba(230, 240, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(st.ox, st.oy, 46, 0, TAU);
    ctx.stroke();

    const dx = st.x - st.ox;
    const dy = st.y - st.oy;
    const len = Math.min(Math.hypot(dx, dy), 46);
    const a = Math.atan2(dy, dx);
    ctx.fillStyle = 'rgba(70, 229, 183, 0.55)';
    ctx.beginPath();
    ctx.arc(st.ox + Math.cos(a) * len, st.oy + Math.sin(a) * len, 20, 0, TAU);
    ctx.fill();
    ctx.restore();
  },

  /* Pass blips to draw positions the client only knows coarsely (multiplayer). */
  drawMinimap(mapCanvas, world, blips) {
    const ctx = mapCanvas.getContext('2d');
    const size = mapCanvas.width;
    const c = size / 2;
    const scale = (size / 2 - 4) / CONFIG.WORLD_RADIUS;
    ctx.clearRect(0, 0, size, size);

    ctx.fillStyle = 'rgba(8, 12, 26, 0.75)';
    ctx.beginPath();
    ctx.arc(c, c, size / 2 - 2, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 76, 108, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (const s of blips && blips.length ? blips : world.snakes) {
      if (s.dead) continue;
      const x = c + s.x * scale;
      const y = c + s.y * scale;
      ctx.fillStyle = s.isPlayer ? '#7dffd0' : s.isHuman ? '#ffd666' : 'rgba(180, 200, 240, 0.55)';
      ctx.beginPath();
      ctx.arc(x, y, s.isPlayer || s.isHuman ? 3.4 : 1.9, 0, TAU);
      ctx.fill();
    }
  },
};
