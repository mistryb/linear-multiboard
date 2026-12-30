import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

// The server as it is deployed (build/server.js), with and without a token for /mcp/portfolio.

// Obviously fake.
const TOKEN = 'fake-portfolio-token-0123456789a'
const PAGE = '<!doctype html><title>Test page</title>'
const CSP =
  "default-src 'self'; script-src 'self' https://umami.shashushi.com; connect-src 'self' https://api.linear.app https://umami.shashushi.com; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

let root: string
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'multiboard-'))
  await mkdir(join(root, 'app'))
  await writeFile(join(root, 'index.html'), PAGE)
  await writeFile(join(root, 'app/index.html'), PAGE)
  // The real files, as the build copies them from public/ into dist/.
  await copyFile('public/robots.txt', join(root, 'robots.txt'))
  await copyFile('public/sitemap.xml', join(root, 'sitemap.xml'))
})
after(() => rm(root, { recursive: true, force: true }))

for (const token of [undefined, '', TOKEN]) {
  describe(token ? 'with a token' : `with ${token === '' ? 'an empty' : 'no'} token`, () => {
    let url: string
    let stop: () => void

    before(async () => {
      const { PORTFOLIO_MCP_TOKEN: _, ...env } = process.env
      const server = spawn(process.execPath, ['build/server.js'], {
        env: { ...env, PORT: '0', STATIC_ROOT: root, ...(token === undefined ? {} : { PORTFOLIO_MCP_TOKEN: token }) },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      stop = () => server.kill()
      const port = await new Promise<string>((resolve, reject) => {
        server.once('exit', () => reject(new Error('the server stopped before it was listening')))
        server.stdout.on('data', (data) => {
          const found = String(data).match(/listening on :(\d+)/)
          if (found) resolve(found[1])
        })
      })
      url = `http://127.0.0.1:${port}`
    })
    after(() => stop())

    const get = (path: string) => fetch(url + path, { redirect: 'manual' })
    const post = (authorization?: string) =>
      fetch(`${url}/mcp/portfolio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"app_info","arguments":{}}}',
        redirect: 'manual',
      })

    test('the endpoint only answers to its token', async () => {
      for (const header of [undefined, 'Bearer ', 'Bearer undefined', `Bearer ${'x'.repeat(32)}`]) {
        const response = await post(header)
        assert.equal(response.status, 401)
        assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer')
      }
      const response = await post(`Bearer ${TOKEN}`)
      assert.equal(response.status, token ? 200 : 401)
      if (token) assert.match(await response.text(), /"key":"linear-multiboard"/)
    })

    test('it is never a redirect or a page', async () => {
      const response = await get('/mcp/portfolio')
      assert.equal(response.status, 405)
      assert.equal(await response.text(), '')
    })

    test('the pages, health check and security headers are as they were', async () => {
      for (const path of ['/', '/app', '/app/settings']) {
        const response = await get(path)
        assert.equal(response.status, 200, path)
        assert.equal(await response.text(), PAGE)
        assert.equal(response.headers.get('Content-Security-Policy'), CSP)
      }
      assert.equal(await (await get('/healthz')).text(), 'ok')
      for (const path of ['/nothing-here', '/robots.txt.bak', '/apps']) {
        const unknown = await get(path)
        assert.equal(unknown.status, 404, path)
        assert.equal(unknown.headers.get('Location'), null)
      }
    })

    test('robots.txt and sitemap.xml are served for crawlers', async () => {
      const robots = await get('/robots.txt')
      assert.equal(robots.status, 200)
      assert.match(robots.headers.get('Content-Type') ?? '', /^text\/plain/)
      const rules = await robots.text()
      assert.match(rules, /^User-agent: \*$/m)
      assert.doesNotMatch(rules, /^Disallow: \/\s*$/m)
      assert.match(rules, /^Sitemap: https:\/\/linearmultiboard\.com\/sitemap\.xml$/m)

      const sitemap = await get('/sitemap.xml')
      assert.equal(sitemap.status, 200)
      assert.match(sitemap.headers.get('Content-Type') ?? '', /xml/)
      assert.match(await sitemap.text(), /<loc>https:\/\/linearmultiboard\.com\/<\/loc>/)
    })
  })
}
