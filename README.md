<p align="center">
  <img src="assets/banner.svg" alt="Linear MultiBoard — all your Linear workspaces on one screen" width="100%" />
</p>

<h1 align="center">Linear MultiBoard</h1>

<p align="center">
  View <strong>all of your Linear workspaces</strong> as Kanban boards on one screen.<br/>
  Free, read-only, open source. <strong>Runs in your browser</strong>: no account, nothing stored on a server.
</p>

<p align="center">
  <a href="https://linearmultiboard.com"><strong>🌐 linearmultiboard.com</strong></a>
  &nbsp;·&nbsp;
  <a href="#self-hosting">Self-hosting</a>
  &nbsp;·&nbsp;
  <a href="#development">Development</a>
  &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-5e6ad2" />
  <img alt="Read-only" src="https://img.shields.io/badge/mode-read--only-3fb950" />
  <img alt="Docker" src="https://img.shields.io/badge/deploy-docker-2496ed" />
  <img alt="Built with Vite + React" src="https://img.shields.io/badge/vite%20%2B%20react-646cff" />
</p>

<p align="center">
  <img src="assets/board-preview.svg" alt="Linear MultiBoard showing several Linear workspaces as Kanban columns" width="100%" />
</p>

---

- One tab per Linear workspace across the top, plus an **All Issues** board that
  merges every workspace.
- Columns ordered Triage → Backlog → Todo → In Progress; cards show identifier,
  priority, labels, and assignee. Click a card to open it in Linear.
- Read-only: nothing is ever written back to Linear.
- No account and no database. Connect with Linear (or paste API keys) and your browser
  talks to Linear directly; keys, tokens and issues never reach the server.

Use it at **[linearmultiboard.com](https://linearmultiboard.com)**, or host it yourself.

## Self-hosting

With Docker and Compose, no configuration needed:

```bash
git clone https://github.com/mistryb/linear-multiboard.git
cd linear-multiboard
docker compose up -d
```

Open http://localhost:3000. Set `APP_PORT` to use a different port. Put it behind a
TLS-terminating reverse proxy (Caddy, nginx, Traefik, a cloud load balancer) for
anything beyond localhost.

**Without Docker:** use Node 22.12+ and run `npm ci && npm run build && npm start`
(`PORT` defaults to 3000). `GET /healthz` is a health check.

`PORTFOLIO_MCP_TOKEN` (optional, 32+ characters) turns on `/mcp/portfolio`, a read-only MCP endpoint for the operator's own metrics.

### Optional: "Connect with Linear"

Without any setup, people connect by pasting API keys. To offer OAuth sign-in too,
[create an OAuth app in Linear](https://linear.app/settings/api/applications/new) with
`https://<your host>/app` as a callback URL. Make it **Public** if people will connect
workspaces other than the one it's created in. Then set its client ID when you build:

```bash
VITE_LINEAR_CLIENT_ID=<client id> docker compose up -d --build
```

The client secret isn't needed. OAuth only works over `https://` or on `localhost`.

## How it works

```
browser ──(your token or API key per workspace)──▶ api.linear.app
   ▲
   └── static files ── Node server (Hono)
```

Each workspace is connected separately, in one of two ways:

- **Connect with Linear** uses OAuth with PKCE, asking only for the `read` scope. PKCE
  needs no client secret, so there's no backend involved. Access tokens last 24 hours
  and are renewed automatically; after 30 days without a visit, connect again.
- **An API key**, created in that workspace under **Settings → Security & access →
  Personal API keys**. Read permission is enough.

What's kept, and where:

- **Keys and tokens** are kept in the tab's `sessionStorage` and cleared when it closes.
  Tick **Remember my workspaces on this device** to keep them in `localStorage` instead.
  They aren't encrypted there, so don't tick it on a shared computer. **Forget all
  workspaces** in Settings removes them.
- **Issues** are only held in memory, and are fetched again on every visit.
- A Content-Security-Policy (`server/index.ts`) limits the page to connecting to
  itself, `api.linear.app` and the analytics host.

Boards fetch up to 200 active (non-done, non-canceled) issues per workspace, plus up
to 10 labels per card. These page sizes are kept modest to stay under Linear's GraphQL
complexity limit.

## Analytics

The hosted site uses [Umami](https://umami.is), a cookieless analytics service,
to count page views and a few product events (for example, connecting a workspace
or refreshing the board). It never sends keys, tokens, issues or workspace names, and it
strips query strings from recorded URLs.

The tracker is set to record only on `linearmultiboard.com`
(`data-domains` in `index.html` and `app/index.html`), so **self-hosted copies
send nothing**. To leave the script out completely, delete the Umami `<script>`
tag from both HTML files. The app's event calls in `src/analytics.ts` do nothing
when the script isn't loaded.

## Development

```bash
npm install
npm run dev                       # Vite on http://localhost:5173
```

To work on OAuth, put `VITE_LINEAR_CLIENT_ID` in `.env` and add
`http://localhost:5173/app` to the app's callback URLs.

The marketing page is at `/` and the app at `/app`. `npm run typecheck` checks the
client and server; `npm test` runs the server's tests; `npm run build` produces `dist/`
(UI) and `build/` (server).

## Project layout

```
index.html         marketing page with the connect form, served at / (plain HTML + inline CSS)
app/index.html     app entry, served at /app
src/
  landing.ts       the marketing page's connect form
  App.tsx          workspace tabs, board, settings
  workspaces.ts    connected workspaces and their keys or tokens, in browser storage
  oauth.ts         "Connect with Linear" (OAuth with PKCE)
  linear.ts        Linear GraphQL client
  components/      IssueBoard, IssueCard, SettingsScreen
  hooks/           useAllIssues
server/index.ts    static file server and security headers
server/portfolio/  the optional MCP endpoint
public/            favicon + social image shared by both pages
Dockerfile, docker-compose.yml
```

## License

Licensed under the [MIT License](LICENSE) — free to use, modify, and distribute,
including commercially. Just keep the copyright and license notice.

© 2026 Bhavik Mistry

Not affiliated with or endorsed by Linear. “Linear” is a trademark of Linear
Orbit, Inc.
