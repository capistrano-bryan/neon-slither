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
  const roomInput = el('roomInput');
  const netStatus = el('netStatus');
  const playersTag = el('players');
  const playBtn = el('playBtn');

  const STORE_NAME = 'neonslither.name';
  const STORE_SKIN = 'neonslither.skin';
  const STORE_BEST = 'neonslither.best';
  const STORE_ROOM = 'neonslither.room';
  const STORE_MODE = 'neonslither.mode';

  const state = {
    mode: 'menu',   // menu | connecting | playing | dead
    online: false,
    skin: 'mint',
    best: 0,
    lastFrame: 0,
    boardTimer: 0,
    buff: null,
  };

  const world = new World();

  /* The active world and the snake the camera follows, whichever mode we're in. */
  function activeWorld() { return state.online ? Net.world : world; }
  function activeSnake() { return state.online ? Net.local : world.player; }

  /* ------------------------------ persistence ---------------------------- */

  function load() {
    let room = '';
    let mode = '';
    try {
      nameInput.value = localStorage.getItem(STORE_NAME) || '';
      state.skin = localStorage.getItem(STORE_SKIN) || 'mint';
      state.best = parseInt(localStorage.getItem(STORE_BEST) || '0', 10) || 0;
      room = localStorage.getItem(STORE_ROOM) || '';
      mode = localStorage.getItem(STORE_MODE) || '';
    } catch (e) { /* private mode - just use defaults */ }

    const params = new URLSearchParams(location.search);
    // A shared link can drop straight into the right room.
    const linkRoom = params.get('room');
    roomInput.value = linkRoom || room || NET_CONFIG.DEFAULT_ROOM;
    el('bestScore').textContent = state.best;
    setMode(linkRoom ? true : mode === 'duo');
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

  /* -------------------------------- modes -------------------------------- */

  function setMode(duo) {
    state.online = !!duo;
    el('modeSolo').classList.toggle('sel', !duo);
    el('modeDuo').classList.toggle('sel', !!duo);
    el('modeSolo').setAttribute('aria-selected', String(!duo));
    el('modeDuo').setAttribute('aria-selected', String(!!duo));
    el('roomField').classList.toggle('hidden', !duo);
    playBtn.textContent = duo ? 'PLAY TOGETHER' : 'PLAY';
    setNetStatus('');
    save(STORE_MODE, duo ? 'duo' : 'solo');
  }

  function setNetStatus(text, kind) {
    netStatus.textContent = text || '';
    netStatus.classList.toggle('hidden', !text);
    netStatus.classList.toggle('bad', kind === 'bad');
  }

  /* ------------------------------ game flow ------------------------------ */

  function playerName() {
    const raw = nameInput.value.trim();
    save(STORE_NAME, raw);
    return raw || 'Anonymous';
  }

  function showBuff(secret) {
    if (secret) {
      el('buffTitle').textContent = secret.title;
      el('buffList').textContent = secret.buffs.join(' \u00b7 ');
      el('buffBadge').classList.remove('hidden');
      toast(secret.title + ' active: ' + secret.buffs.join(', '));
    } else {
      el('buffBadge').classList.add('hidden');
    }
  }

  function enterPlaying() {
    menu.classList.add('hidden');
    gameover.classList.add('hidden');
    hud.classList.remove('hidden');
    state.mode = 'playing';
    Sfx.init();
    Sfx.resume();
    Sfx.start();
  }

  function startGame() {
    if (state.mode === 'connecting') return;
    nameInput.blur(); // dismiss the mobile keyboard
    roomInput.blur();
    if (state.online) startOnline();
    else startSolo();
  }

  function startSolo() {
    const name = playerName();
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

    showBuff(secret);
    playersTag.classList.add('hidden');
    enterPlaying();
  }

  function startOnline() {
    const name = playerName();
    const room = (roomInput.value.trim() || NET_CONFIG.DEFAULT_ROOM).slice(0, 24);
    roomInput.value = room;
    save(STORE_ROOM, room);

    state.mode = 'connecting';
    playBtn.disabled = true;
    setNetStatus('Connecting\u2026');

    const view = Renderer.viewBounds(0);
    Net.connect({
      room,
      name,
      skin: state.skin,
      viewRadius: Math.max(view.halfW, view.halfH),
    }, onNetEvent);
  }

  function onNetEvent(ev) {
    switch (ev.t) {
      case 'joined': {
        playBtn.disabled = false;
        setNetStatus('');
        state.buff = Net.buff;
        Input.reset();
        Input.aimAngle = Net.local ? Net.local.angle : 0;
        Input.hasAim = true;
        if (Net.local) Renderer.centerOn(Net.local);
        showBuff(Net.buff);
        renderPlayers();
        enterPlaying();
        toast('Room "' + Net.room + '" \u2014 waiting for your partner');
        break;
      }

      case 'roster':
        renderPlayers();
        break;

      case 'peer':
        toast(ev.gone ? ev.name + ' left' : ev.name + ' joined!');
        break;

      case 'eat':
        Sfx.eat();
        break;

      case 'kill':
        toast('You took out ' + ev.name + '!');
        Sfx.kill();
        Renderer.shake = ev.human ? 12 : 6;
        break;

      case 'dead':
        endOnlineGame(ev.info);
        break;

      case 'full':
        playBtn.disabled = false;
        setNetStatus('That room is full \u2014 try another code.', 'bad');
        state.mode = 'menu';
        break;

      case 'error':
        playBtn.disabled = false;
        setNetStatus(ev.why + '. Solo still works offline.', 'bad');
        state.mode = 'menu';
        break;

      case 'closed':
        if (state.mode === 'playing' || state.mode === 'dead') {
          setNetStatus('Connection lost.', 'bad');
          toMenu();
        }
        break;

      case 'status':
        setNetStatus(Net.statusText);
        break;
    }
  }

  function renderPlayers() {
    if (!state.online) return playersTag.classList.add('hidden');
    const others = Net.peers.filter((p) => p.id !== Net.youId);
    playersTag.classList.remove('hidden');
    if (!others.length) {
      playersTag.innerHTML = '<span class="waiting">Waiting for player 2\u2026</span>';
      return;
    }
    playersTag.innerHTML = others
      .map((p) => `<span class="peer${p.alive ? '' : ' out'}">${escapeHtml(p.name)}${p.alive ? '' : ' (out)'}</span>`)
      .join('');
  }

  function endGame() {
    const p = world.player;
    const board = world.leaderboard(10);
    showDeath({
      score: Math.floor(p.score),
      length: p.length,
      rank: board.total ? Math.min(board.rank || board.total + 1, board.total + 1) : 1,
      by: p.killedBy,
    });
  }

  function endOnlineGame(info) {
    showDeath({
      score: info.score,
      length: info.length,
      rank: info.rank || info.total,
      by: info.by,
    });
  }

  function showDeath(res) {
    if (res.score > state.best) {
      state.best = res.score;
      save(STORE_BEST, String(res.score));
      el('bestScore').textContent = res.score;
    }

    el('finalScore').textContent = res.score;
    el('finalLength').textContent = res.length;
    el('finalRank').textContent = res.rank;
    el('finalKiller').textContent = res.by ? 'Ran into ' + res.by : '';

    state.mode = 'dead';
    Renderer.shake = 14;
    Sfx.death();
    setTimeout(() => {
      if (state.mode !== 'dead') return;
      gameover.classList.remove('hidden');
    }, 700);
  }

  /* Play again: online keeps the connection and just asks for a new snake. */
  function playAgain() {
    if (!state.online) return startSolo();
    if (!Net.connected) return startOnline();
    Net.respawn();
    Input.reset();
    gameover.classList.add('hidden');
    state.mode = 'playing';
  }

  function toMenu() {
    if (state.online) Net.disconnect();
    state.mode = 'menu';
    hud.classList.add('hidden');
    gameover.classList.add('hidden');
    menu.classList.remove('hidden');
    playBtn.disabled = false;
    playersTag.classList.add('hidden');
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
    if (state.online) updateOnlineHud(dt);
    else updateSoloHud(dt);
  }

  function updateSoloHud(dt) {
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

  /* Online numbers come from the server, which is the only honest source. */
  function updateOnlineHud(dt) {
    const hudData = Net.hud;
    el('statScore').textContent = hudData.score;
    el('statLength').textContent = hudData.length;

    state.boardTimer -= dt;
    if (state.boardTimer > 0) return;
    state.boardTimer = 0.25;

    el('statRank').textContent = hudData.rank > 0 ? hudData.rank + '/' + hudData.total : '-';

    const me = Net.local ? Net.local.name : '';
    let html = '';
    hudData.rows.forEach((row, i) => {
      const cls = row.h && row.n === me ? ' class="me"' : row.h ? ' class="human"' : '';
      html += `<li${cls}><span class="nm">${i + 1}. ${escapeHtml(row.n)}</span>`
        + `<span class="sc">${row.s}</span></li>`;
    });
    boardList.innerHTML = html;

    const view = Renderer.viewBounds(0);
    Net.reportViewRadius(Math.max(view.halfW, view.halfH));
    Renderer.drawMinimap(minimap, Net.world, Net.radar);
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function handleEvents() {
    for (const ev of world.events) {
      if (ev.type === 'eat') {
        if (ev.snake.isPlayer) Sfx.eat();
      } else if (ev.type === 'death' && !ev.snake.isPlayer) {
        if (ev.killer && ev.killer.isPlayer) {
          toast('You took out ' + ev.snake.name + '!');
          Sfx.kill();
          Renderer.shake = 6;
        }
      }
    }
  }

  /* ------------------------------ main loop ------------------------------ */

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - state.lastFrame) / 1000 || 0, CONFIG.MAX_DT);
    state.lastFrame = now;
    if (dt <= 0) return;

    if (state.mode !== 'playing' && state.mode !== 'dead') return;

    const p = activeSnake();
    if (!p) return;

    if (state.online) {
      Net.step(dt, Input.sample(p.angle), Input.boosting);
    } else if (state.mode === 'playing') {
      p.input.aim = Input.sample(p.angle);
      p.input.boost = Input.boosting;
      world.update(dt);
      handleEvents();
      if (p.dead) endGame();
    } else {
      // Keep the world alive behind the death panel.
      world.update(dt);
    }

    Renderer.follow(p, dt);
    Renderer.draw(activeWorld(), dt);
    if (state.mode === 'playing') updateHud(dt);
  }

  /* ------------------------------- wiring ------------------------------- */

  Renderer.init(canvas);
  Input.attach(canvas, el('boostBtn'));
  Net.init();
  load();
  buildSkinPicker();
  refreshHint();

  nameInput.addEventListener('input', refreshHint);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); startGame(); }
  });
  roomInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); roomInput.blur(); startGame(); }
  });
  el('modeSolo').addEventListener('click', () => setMode(false));
  el('modeDuo').addEventListener('click', () => setMode(true));
  playBtn.addEventListener('click', startGame);
  el('againBtn').addEventListener('click', playAgain);
  el('menuBtn').addEventListener('click', toMenu);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (state.mode === 'dead' && !gameover.classList.contains('hidden')) playAgain();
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
