/* Unified steering input: mouse aim, keyboard, and a touch joystick. */

const Input = {
  aimAngle: 0,
  hasAim: false,
  boosting: false,

  // Drawn by the renderer when steering with a finger.
  stick: { active: false, ox: 0, oy: 0, x: 0, y: 0, dead: 16 },

  _touches: new Map(),
  _keys: new Set(),
  _mouseDown: false,
  _btnBoost: false,
  _stickId: null,
  _boostBtn: null,

  attach(canvas, boostBtn) {
    this._boostBtn = boostBtn;
    canvas.addEventListener('pointerdown', (e) => this._down(e, canvas), { passive: false });
    canvas.addEventListener('pointermove', (e) => this._move(e, canvas), { passive: false });
    canvas.addEventListener('pointerup', (e) => this._up(e));
    canvas.addEventListener('pointercancel', (e) => this._up(e));
    canvas.addEventListener('pointerleave', (e) => this._up(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') e.preventDefault();
      this._keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this._keys.delete(e.code));
    window.addEventListener('blur', () => {
      this._keys.clear();
      this._touches.clear();
      this._mouseDown = false;
      this._btnBoost = false;
      this.stick.active = false;
    });

    if (boostBtn) {
      const on = (e) => { e.preventDefault(); this._btnBoost = true; boostBtn.classList.add('on'); };
      const off = () => { this._btnBoost = false; boostBtn.classList.remove('on'); };
      boostBtn.addEventListener('pointerdown', on);
      boostBtn.addEventListener('pointerup', off);
      boostBtn.addEventListener('pointercancel', off);
      boostBtn.addEventListener('pointerleave', off);
    }
  },

  _down(e, canvas) {
    e.preventDefault();
    if (e.pointerType === 'mouse') {
      this._mouseDown = true;
      this._aimFromScreen(e, canvas);
      return;
    }
    this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this._stickId === null) {
      this._stickId = e.pointerId;
      this.stick.active = true;
      this.stick.ox = this.stick.x = e.clientX;
      this.stick.oy = this.stick.y = e.clientY;
    }
  },

  _move(e, canvas) {
    e.preventDefault();
    if (e.pointerType === 'mouse') {
      this._aimFromScreen(e, canvas);
      return;
    }
    const t = this._touches.get(e.pointerId);
    if (t) { t.x = e.clientX; t.y = e.clientY; }
    if (e.pointerId !== this._stickId) return;

    this.stick.x = e.clientX;
    this.stick.y = e.clientY;
    const dx = this.stick.x - this.stick.ox;
    const dy = this.stick.y - this.stick.oy;
    const len = Math.hypot(dx, dy);
    if (len > this.stick.dead) {
      this.aimAngle = Math.atan2(dy, dx);
      this.hasAim = true;
      // Let the stick trail the finger so long drags stay comfortable.
      const maxLen = 90;
      if (len > maxLen) {
        this.stick.ox = this.stick.x - (dx / len) * maxLen;
        this.stick.oy = this.stick.y - (dy / len) * maxLen;
      }
    }
  },

  _up(e) {
    if (e.pointerType === 'mouse') { this._mouseDown = false; return; }
    this._touches.delete(e.pointerId);
    if (e.pointerId === this._stickId) {
      this._stickId = null;
      this.stick.active = false;
      // Hand the stick over to another finger that is still down.
      for (const [id, t] of this._touches) {
        this._stickId = id;
        this.stick.active = true;
        this.stick.ox = this.stick.x = t.x;
        this.stick.oy = this.stick.y = t.y;
        break;
      }
    }
  },

  _aimFromScreen(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    if (Math.hypot(dx, dy) < 8) return;
    this.aimAngle = Math.atan2(dy, dx);
    this.hasAim = true;
  },

  /* Arrow keys / WASD override the pointer while held. */
  _keyAngle() {
    let x = 0, y = 0;
    const k = this._keys;
    if (k.has('ArrowLeft') || k.has('KeyA')) x -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) x += 1;
    if (k.has('ArrowUp') || k.has('KeyW')) y -= 1;
    if (k.has('ArrowDown') || k.has('KeyS')) y += 1;
    return x || y ? Math.atan2(y, x) : null;
  },

  /* Called once per frame; returns the angle the snake should steer toward. */
  sample(fallbackAngle) {
    const ka = this._keyAngle();
    if (ka !== null) { this.aimAngle = ka; this.hasAim = true; }

    this.boosting = this._btnBoost
      || this._mouseDown
      || this._touches.size >= 2
      || this._keys.has('Space')
      || this._keys.has('ShiftLeft')
      || this._keys.has('ShiftRight');

    return this.hasAim ? this.aimAngle : fallbackAngle;
  },

  reset() {
    this.hasAim = false;
    this.boosting = false;
    this._mouseDown = false;
    this._btnBoost = false;
    this._touches.clear();
    this._keys.clear();
    this._stickId = null;
    this.stick.active = false;
    if (this._boostBtn) this._boostBtn.classList.remove('on');
  },
};
