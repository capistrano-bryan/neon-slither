# Neon Slither

A mobile-friendly Slither.io clone with two modes: **Solo**, which runs entirely
in your browser, and **Together**, where two humans share one arena and
everything else is a bot. Pure HTML/CSS/JavaScript on a 2D canvas, no build step.

## Run it

**Solo on this PC:** double-click `index.html`. No server, no network.

**On your phone (same Wi-Fi):** start the bundled static server and open the
printed address in your mobile browser.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-server.ps1
```

It prints something like `http://192.168.1.20:8080/`. If the phone can't
connect, allow the port through Windows Firewall for **Private** networks (or
accept the prompt Windows shows the first time). Use `-Port 8100` if 8080 is
taken.

**Together, at home:** also run the game server, then pick *Together* in the
menu. A page opened from a `localhost` or home network address automatically
looks for the server on that same machine, so there is nothing to configure.

```powershell
cd server
npm install
node server.js
```

**Together, over the internet:** see [DEPLOY.md](DEPLOY.md). The page itself is
a static site, but Together needs the small server from `server/` running
somewhere that speaks `wss://`.

## Controls

| | Steer | Boost |
|---|---|---|
| Mobile | Drag anywhere on screen (a joystick appears under your thumb) | Hold the **BOOST** button, or hold a second finger anywhere |
| Desktop | Move the mouse | Hold left click, `Space`, or `Shift` |

Arrow keys / WASD also steer. `Enter` starts or restarts a run.

## How it plays

- Eat glowing pellets to grow. Bigger snake = wider body and a wider camera.
- Your head touching **any** other snake's body kills you. Their head touching
  **your** body kills them, and you inherit a share of their score.
- Boosting is fast but burns score, which drops behind you as pellets.
- Touching the red arena wall is fatal.
- 14 bots hunt food, dodge bodies, and occasionally sprint. Kills scatter the
  whole body as high-value pellets — a big kill is a big meal.
- Score, length, live leaderboard, rank and a minimap are on the HUD. Best score
  is saved in `localStorage`.

## Playing together

Pick **Together**, agree on a room code, and you both land in the same arena
within sight of each other. A room holds two humans; the third person to try the
same code is turned away. Everyone else in the arena is a bot, exactly as in
solo.

The other human is easy to pick out: their name is gold, their body glows, and
they show as a gold dot on the minimap so you can go and find each other. The
leaderboard marks you in green and them in gold. Dying keeps you connected —
**PLAY AGAIN** drops you straight back into the same arena.

Secret names still work, so god mode applies against each other too.

The server decides everything that matters: collisions, food, bots, scores and
deaths. Your browser only sends which way you are pointing and whether you are
boosting, then predicts your own snake locally so steering never feels laggy.
Other snakes are drawn a fraction of a second in the past and smoothed between
updates, which is how the real game does it too.

## Secret names

Type one of these as your name on the start screen (case-insensitive) and the
buff applies for that run:

| Name | Buff |
|---|---|
| `BryanMahalKo` | **God mode** — invincible (walls and snakes can't kill you; snakes you run into explode instead) and unlimited boost that costs no score. Comes with a rainbow skin. |
| `Heinz` | **Titan** — starts at 10x the default body length (120 segments instead of 12), with a ketchup skin. |

Any other name plays a normal run with the skin you picked.

## Files

```
index.html        markup: canvas, HUD, start / game-over screens
style.css         neon UI styling, mobile-safe layout
manifest.webmanifest  installable-app metadata (fullscreen, icons)
icons/            app icons, regenerate with icons/make-icons.ps1
start-server.ps1  dependency-free static server for phone testing
package-site.ps1  copies the playable files into dist/ + dist.zip
netlify.toml      host config: cache headers for a hashless static site
render.yaml       blueprint that deploys server/ to Render
DEPLOY.md         how to publish the page and the server
js/config.js      tunables, skins, secret-name table, bot names
js/utils.js       math helpers + spatial hash grid
js/protocol.js    binary snapshot format, shared with the server
js/audio.js       WebAudio blips (no asset files)
js/input.js       mouse / keyboard / touch-joystick steering
js/snake.js       snake body model (trail buffer -> body segments)
js/world.js       food, bots, bot AI, collisions, leaderboard
js/render.js      camera, arena, snakes, effects, minimap
js/net-config.js  which server Together mode connects to
js/net.js         multiplayer client: interpolation and local prediction
js/main.js        screen flow, game loop, HUD, buff wiring
```

The server reuses the client's simulation rather than reimplementing it:

```
server/server.js      WebSocket front door, room codes, message handling
server/room.js        one authoritative world per room, snapshot broadcasting
server/sim.js         loads js/config,utils,protocol,snake,world into Node
server/test-rules.js      checks buffs, the two-human cap, room isolation
server/test-bandwidth.js  two scripted players, reports bytes per second
server/test-browsers.js   drives two real headless browsers end to end
```

Scripts load as plain `<script>` tags (not ES modules) so the game also works
straight off the file system without a server. `server/sim.js` evaluates those
same files in Node, so bots, collisions and growth are guaranteed identical in
both modes — there is no second copy of the game rules to keep in sync.

## Tuning

Almost everything worth tweaking lives in `js/config.js`: arena size, food
density, bot count, speeds, turn rate, boost cost, and how fast the body grows.
New secret names go in the `SECRETS` table — supported flags are `invincible`,
`infiniteBoost`, `startLengthMultiplier` and `skin`. Because the server loads
the same file, a change there applies to both modes.

Multiplayer knobs live at the top of `server/room.js`: `TICK_HZ` (simulation
rate), `SNAP_HZ` (updates sent per second) and `MAX_HUMANS`. `js/net.js` holds
the client-side feel: `INTERP_MS` trades smoothness against how far in the past
other snakes are drawn, and `DESYNC_SNAP` is how much disagreement is tolerated
before your snake is pulled back to where the server says it is.

## Checking it still works

With `node server.js` running in one terminal:

```powershell
cd server
node test-rules.js       # secret buffs, two-human cap, room isolation
node test-bandwidth.js   # two scripted players, prints KB/s per client
node test-browsers.js    # solo + two real headless Chrome players
```

`test-browsers.js` needs Chrome installed and writes `shot-bryan.png` and
`shot-ella.png` so you can see what each player actually rendered.
