import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { readFile } from 'node:fs/promises'
import { definition } from './portfolio/app'
import { portfolio } from './portfolio/server'

// Serves the built UI (dist/): the landing page at / and the app (a single-page
// app) under /app. There is no storage, and no API that the pages use: the browser
// talks to Linear directly, so users' keys and issues never reach this server.
const PORT = Number(process.env.PORT || 3000)
const STATIC_ROOT = process.env.STATIC_ROOT ?? './dist'
const UMAMI = 'https://umami.shashushi.com'

const app = new Hono()

app.use(
  '*',
  secureHeaders({
    // The page holds Linear API keys, so only let it run our own scripts (plus
    // analytics) and connect to Linear (plus analytics).
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", UMAMI],
      connectSrc: ["'self'", 'https://api.linear.app', UMAMI],
      styleSrc: ["'self'", "'unsafe-inline'"],
      // Workspace logos and avatars come from several hosts.
      imgSrc: ["'self'", 'data:', 'https:'],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  }),
)

app.get('/healthz', (c) => c.text('ok'))

// Optional, for whoever runs the server. Answers 401 unless PORTFOLIO_MCP_TOKEN is set.
// Before the static files and the app fallback below, or those would answer instead.
app.route('/mcp/portfolio', portfolio(definition))

app.use('/*', serveStatic({ root: STATIC_ROOT }))
app.get('*', async (c) => {
  const path = c.req.path
  // Anything else is a real 404, so crawlers asking for a missing file (or a page
  // that never existed) don't get the homepage back.
  if (path !== '/app' && !path.startsWith('/app/')) return c.text('Not found', 404)
  try {
    return c.html(await readFile(`${STATIC_ROOT}/app/index.html`, 'utf8'))
  } catch {
    return c.text('UI not built — run `npm run build`, or use `npm run dev` for development.', 404)
  }
})

serve({ fetch: app.fetch, port: PORT }, ({ port }) => {
  console.log(`[server] listening on :${port}`)
})
