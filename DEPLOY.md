# Putting Neon Slither on the internet

The game is static files with no backend, so any static host works and all of
the options below are free. Pick one.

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

## What is *not* needed

No server, database, Node, or build step. No API keys. The game never talks to
the network after the page loads, so there is nothing to secure and no running
costs.
