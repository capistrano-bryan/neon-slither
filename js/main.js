/* Screen flow, game loop and the secret-name buffs. */

(function () {
  const el = (id) => document.getElementById(id);

  const canvas = el('game');
  const hud = el('hud');
  const menu = el('menu');
  const gameover = el('gameover');
  const nameInput = el('nameInput');
  const secretHint = el('secretHint');
  const boardList = el('boardList');
  const minimap = el('minimap');
  const toasts = el('toasts');

  const STORE_NAME = 'neonslither.name';
  const STORE_SKIN = 'neonslither.skin';
  const STORE_BEST = 'neonslither.best';

  const state = {
    mode: 'menu', // menu | playing | dead
    skin: 'mint',
    best: 0,
    lastFrame: 0,
    boardTimer: 0,
    buff: null,
  };

  const world = new World();

  /* ------------------------------ persistence ---------------------------- */

  function load() {
    try {
      nameInput.value = localStorage.getItem(STORE_NAME) || '';
      state.skin = localStorage.getItem(STORE_SKIN) || 'mint';
      state.best = parseInt(localStorage.getItem(STORE_BEST) || '0', 10) || 0;
    } catch (e) { /* private mode - just use defaults */ }
    el('bestScore').textContent = state.best;
  }

  function save(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
  }

  /* -------------------------------- skins -------------------------------- */

  function buildSkinPicker() {
    const row = el('skinPicker');
    row.innerHTML = '';
    PICKABLE_SKINS.forEach((key) => {
      const skin = SKINS[key];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (key === state.skin ? ' sel' : '');
      b.style.background = `radial-gradient(circle at 35% 30%, ${skin.glow}, ${skin.base} 60%, ${skin.accent})`;
      b.setAttribute('aria-label', key);
      b.addEventListener('click', () => {
        state.skin = key;
        save(STORE_SKIN, key);
        row.querySelectorAll('.swatch').forEach((s) => s.classList.remove('sel'));
        b.classList.add('sel');
      });
      row.appendChild(b);
    });
  }

  /* ---------------------------- secret names ----------------------------- */

  function secretFor(name) {
    return SECRETS[name.trim().toLowerCase()] || null;
  }

  function refreshHint() {
    const secret = secretFor(nameInput.value);
    if (secret) {
      secretHint.textContent = secret.hint;
      secretHint.classList.remove('hidden');
    } else {
      secretHint.classList.add('hidden');
    }
  }

  /* ------------------------------ game flow ------------------------------ */

  function startGame() {
    const raw = nameInput.value.trim();
    const name = raw || 'Anonymous';
    save(STORE_NAME, raw);
    nameInput.blur(); // dismiss the mobile keyboard

    const secret = secretFor(name);
    state.buff = secret;

    const opts = {
      name,
      skin: (secret && secret.skin) || state.skin,
      score: 0,
      invincible: !!(secret && secret.invincible),
      infiniteBoost: !!(secret && secret.infiniteBoost),
    };

    if (secret && secret.startLengthMultiplier) {
      opts.score = scoreForSegments(CONFIG.BASE_SEGMENTS * secret.startLengthMultiplier);
    }

    world.reset(opts);
    Renderer.centerOn(world.player);
    Input.reset();
    Input.aimAngle = world.player.angle;
    Input.hasAim = true;

    if (secret) {
      el('buffTitle').textContent = secret.title;
      el('buffList').textContent = secret.buffs.join(' \u00b7 ');
      el('buffBadge').classList.remove('hidden');
      toast(secret.title + ' active: ' + secret.buffs.join(', '));
    } else {
      el('buffBadge').classList.add('hidden');
    }

    menu.classList.add('hidden');
    gameover.classList.add('hidden');
    hud.classList.remove('hidden');
    state.mode = 'playing';

    Sfx.init();
    Sfx.resume();
    Sfx.start();
  }

  function endGame() {
    const p = world.player;
    const board = world.leaderboard(10);
    const score = Math.floor(p.score);

    if (score > state.best) {
      state.best = score;
      save(STORE_BEST, String(score));
      el('bestScore').textContent = score;
    }

    el('finalScore').textContent = score;
    el('finalLength').textContent = p.length;
    el('finalRank').textContent = board.total ? Math.min(board.rank || board.total + 1, board.total + 1) : 1;
    el('finalKiller').textContent = p.killedBy ? 'Ran into ' + p.killedBy : '';

    state.mode = 'dead';
    Renderer.shake = 14;
    Sfx.death();
    setTimeout(() => {
      if (state.mode !== 'dead') return;
      gameover.classList.remove('hidden');
    }, 700);
  }

  function toMenu() {
    state.mode = 'menu';
    hud.classList.add('hidden');
    gameover.classList.add('hidden');
    menu.classList.remove('hidden');
    refreshHint();
  }

  function toast(text) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    toasts.appendChild(t);
    setTimeout(() => t.remove(), 2100);
  }

  /* -------------------------------- HUD ---------------------------------- */

  function updateHud(dt) {
    const p = world.player;
    el('statScore').textContent = Math.floor(p.score);
    el('statLength').textContent = p.length;

    state.boardTimer -= dt;
    if (state.boardTimer > 0) return;
    state.boardTimer = 0.25;

    const board = world.leaderboard(10);
    el('statRank').textContent = board.rank > 0 ? board.rank + '/' + board.total : '-';

    let html = '';
    board.rows.forEach((s, i) => {
      const cls = s.isPlayer ? ' class="me"' : '';
      html += `<li${cls}><span class="nm">${i + 1}. ${escapeHtml(s.name)}</span>`
        + `<span class="sc">${Math.floor(s.score)}</span></li>`;
    });
    boardList.innerHTML = html;

    Renderer.drawMinimap(minimap, world);
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function handleEvents() {
    for (const ev of world.events) {
      if (ev.type !== 'death') continue;
      if (ev.snake.isPlayer) continue;
      if (ev.killer && ev.killer.isPlayer) {
        toast('You took out ' + ev.snake.name + '!');
        Sfx.kill();
        Renderer.shake = 6;
      }
    }
  }

  /* ------------------------------ main loop ------------------------------ */

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - state.lastFrame) / 1000 || 0, CONFIG.MAX_DT);
    state.lastFrame = now;
    if (dt <= 0) return;

    if (state.mode === 'playing' || state.mode === 'dead') {
      const p = world.player;
      if (state.mode === 'playing') {
        const aim = Input.sample(p.angle);
        world.update(dt, aim, Input.boosting);
        handleEvents();
        if (p.dead) endGame();
      } else {
        // Keep the world alive behind the death panel.
        world.update(dt, p.angle, false);
      }
      Renderer.follow(p, dt);
      Renderer.draw(world, dt);
      if (state.mode === 'playing') updateHud(dt);
    }
  }

  /* ------------------------------- wiring ------------------------------- */

  Renderer.init(canvas);
  Input.attach(canvas, el('boostBtn'));
  load();
  buildSkinPicker();
  refreshHint();

  nameInput.addEventListener('input', refreshHint);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); startGame(); }
  });
  el('playBtn').addEventListener('click', startGame);
  el('againBtn').addEventListener('click', startGame);
  el('menuBtn').addEventListener('click', toMenu);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (state.mode === 'dead' && !gameover.classList.contains('hidden')) startGame();
  });

  el('soundBtn').addEventListener('click', (e) => {
    e.preventDefault();
    Sfx.enabled = !Sfx.enabled;
    el('soundBtn').classList.toggle('off', !Sfx.enabled);
    if (Sfx.enabled) { Sfx.init(); Sfx.resume(); Sfx.start(); }
  });

  document.addEventListener('visibilitychange', () => {
    // Avoid a huge catch-up step when returning to the tab.
    state.lastFrame = performance.now();
  });

  requestAnimationFrame((t) => { state.lastFrame = t; requestAnimationFrame(frame); });
})();
