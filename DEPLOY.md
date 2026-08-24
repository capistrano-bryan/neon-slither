# Putting Neon Slither on the internet

There are two pieces, and you only need the second one if you want **Together**
mode:

1. **The page** — static files. Any static host works, all options below are
   free. Solo mode needs nothing else.
2. **The game server** — a small Node process for two-player games. See
   [Together mode](#together-mode-the-game-server) at the end.

## Option A — Netlify Drop (fastest, ~2 minutes)

Best if you just want a link to send right now.

1. Build the upload folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\package-site.ps1
```

2. Open <https://app.netlify.com/drop> and drag the generated `dist` folder (or
   `dist.zip`) onto the page.
3. You get a live URL like `https://witty-name-123456.netlify.app` — that's the
   link to send.

Notes: the site is live immediately and anonymous, but you must claim it with a
free account within 24 hours or it expires. Once claimed you can rename it to
something like `neon-slither.netlify.app`. To update the game later, re-run
`package-site.ps1` and drag the folder again (or connect the repo, see B).

## Option B — GitHub Pages (permanent, auto-deploys on push)

Best if you want the site to update itself whenever you commit.

1. Create an empty repo on GitHub (public is simplest — Pages sites are public
   regardless, and private repos need a paid plan for Pages).
2. Point this repo at it:

```powershell
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

3. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub
   Actions**. This must be done by hand once — the workflow token is not
   allowed to enable Pages itself.
4. The included workflow (`.github/workflows/deploy-pages.yml`) then runs on
   every push to `main`. Watch it under the **Actions** tab; when it finishes it
   prints the URL, normally `https://<you>.github.io/<repo>/`.

Deploying from a non-default branch is possible but needs the `github-pages`
environment to allow that branch (**Settings → Environments → github-pages →
Deployment branches**), so publishing from `main` is the path of least
resistance.

The workflow copies only `index.html`, `style.css`, `manifest.webmanifest`, `js`
and `icons` — the PowerShell scripts and docs stay out of the published site.

## Option C — Cloudflare Pages

Same idea as Netlify: run `package-site.ps1`, then in the Cloudflare dashboard
choose **Workers & Pages → Create → Pages → Upload assets** and drop the `dist`
folder. Needs a free Cloudflare account. Fastest network of the three.

## After it's live

- **Send her the link.** It works in any modern mobile browser; nothing to
  install.
- **Optional but nice:** on her phone she can use *Share → Add to Home Screen*
  (iOS) or *Install app* (Android Chrome). The manifest and icons are already
  set up, so it launches fullscreen with the snake icon and no browser bars.
- **Scores are per-device.** Best score lives in that browser's `localStorage`;
  there's no shared leaderboard, so hers and yours are separate.
- **Updating:** HTML is served with `no-cache` and JS/CSS with a 5 minute cache
  (see `netlify.toml`), so changes show up quickly. If a phone looks stale, pull
  to refresh or close the tab and reopen.
- **Custom domain** is optional on all three hosts and free to attach if you
  already own one.

## Together mode: the game server

Solo mode is finished at this point. Two-player games need a process that stays
running and speaks WebSocket, which GitHub Pages and the other static hosts
cannot do. `render.yaml` sets this up on [Render](https://render.com)'s free
plan.

1. Push this repo (the server lives in `server/`).
2. On Render: **New → Blueprint**, pick this repo, apply. It reads
   `render.yaml`, installs `server/`'s one dependency and starts it.
3. Copy the service URL it gives you. Open `js/net-config.js` and set
   `SERVER_URL` to the same host with `wss://`:

```js
SERVER_URL: 'wss://neon-slither-server.onrender.com',
```

4. Commit that change. Pages redeploys, and **Together** now works from
   anywhere.

Check it any time by opening `https://<your-service>.onrender.com/health` in a
browser — it reports the live rooms and how many humans are in each.

### Things worth knowing about the free plan

- **The first connection is slow.** The server sleeps after 15 idle minutes and
  takes about a minute to wake. Whoever presses PLAY TOGETHER first sees
  *"Waking the server…"* while that happens; it is not broken. WebSocket traffic
  counts as activity, so it will not fall asleep mid-game.
- **Bandwidth.** Each player receives 12–23 KB/s depending on how crowded their
  screen is, so two of you costs 80–160 MB an hour. The 5 GB monthly allowance
  is roughly 30–60 hours of play. `node server/test-bandwidth.js` measures it,
  and lowering `SNAP_HZ` in `server/room.js` is the dial if you ever need more.
- **Region.** `render.yaml` deploys to Singapore. If you are both somewhere
  else, change `region` before applying the blueprint — it decides your ping.
- **Never sleeping** costs $7/month for the smallest paid instance, which is the
  only thing that removes the wake-up wait.

### Room codes

Both of you type the same code in the **Room code** box. A room fits two humans
and turns away a third, so an unusual code is effectively a private game. You
can also share a link that fills it in: `https://your-site/?room=ourcode`.

### Playing at home instead

If you are on the same Wi-Fi you do not need any of this. Run
`node server.js` in `server/` alongside `start-server.ps1`, and open the printed
`http://192.168.x.x:8080/` address on both devices — a page opened from a home
network address looks for the server on that same machine automatically.
