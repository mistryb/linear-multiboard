import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// Two pages: the marketing site at / (index.html) and the app, a single-page
// app, at /app (app/index.html). In production a small Node server serves the
// built dist/ (see server/index.ts).

// Dev only: send /app and anything under it to the app's HTML.
function appRoutesFallback(): Plugin {
  return {
    name: 'app-routes-fallback',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        if ((path === '/app' || path.startsWith('/app/')) && !path.includes('.')) {
          req.url = '/app/index.html' + (req.url!.includes('?') ? req.url!.slice(req.url!.indexOf('?')) : '')
        }
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), appRoutesFallback()],
  build: {
    rollupOptions: {
      input: {
        landing: fileURLToPath(new URL('./index.html', import.meta.url)),
        app: fileURLToPath(new URL('./app/index.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 5173,
  },
})
