# Neon Slither

A single-player, mobile-friendly Slither.io clone. Pure HTML/CSS/JavaScript on a
2D canvas — no build step, no dependencies, no network play.

## Run it

**On this PC:** double-click `index.html`.

**On your phone (same Wi-Fi):** start the bundled server and open the printed
address in your mobile browser.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-server.ps1
```

It prints something like `http://192.168.1.20:8080/`. If the phone can't
connect, allow the port through Windows Firewall for **Private** networks (or
accept the prompt Windows shows the first time). Use `-Port 8100` if 8080 is
taken.

**On the internet:** see [DEPLOY.md](DEPLOY.md). It's a static site, so hosting
is free and takes a couple of minutes.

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
DEPLOY.md         how to publish it publicly
js/config.js      tunables, skins, secret-name table, bot names
js/utils.js       math helpers + spatial hash grid
js/audio.js       WebAudio blips (no asset files)
js/input.js       mouse / keyboard / touch-joystick steering
js/snake.js       snake body model (trail buffer -> body segments)
js/world.js       food, bots, bot AI, collisions, leaderboard
js/render.js      camera, arena, snakes, effects, minimap
js/main.js        screen flow, game loop, HUD, buff wiring
```

Scripts load as plain `<script>` tags (not ES modules) so the game also works
straight off the file system without a server.

## Tuning

Almost everything worth tweaking lives in `js/config.js`: arena size, food
density, bot count, speeds, turn rate, boost cost, and how fast the body grows.
New secret names go in the `SECRETS` table — supported flags are `invincible`,
`infiniteBoost`, `startLengthMultiplier` and `skin`.
