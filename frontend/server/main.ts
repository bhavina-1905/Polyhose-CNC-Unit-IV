// Production server: serves the built UI (dist/) and the read-only IOsense data API from one process.
//   npm run build && npm start        (PORT, HOST from the environment; IOSENSE_* and APP_ACCESS_CODE from the
//                                      environment or a .env file in this folder)
// Fails closed: with no APP_ACCESS_CODE the data API refuses every request.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'

try { process.loadEnvFile('.env') } catch { /* no .env file: use the real environment */ }

const { createApi } = await import('./api.ts')
const { withAuth } = await import('./auth.ts')

const env = process.env
const PORT = Number(env.PORT ?? 3000)
const HOST = env.HOST ?? '0.0.0.0'
const DIST = resolve(process.cwd(), 'dist')
const PROD = env.NODE_ENV === 'production'

if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`[polyhose] ${DIST}/index.html not found. Run "npm run build" first.`)
  process.exit(1)
}
if (!env.IOSENSE_USERNAME || !env.IOSENSE_PASSWORD) console.error('[polyhose] IOSENSE_USERNAME / IOSENSE_PASSWORD are not set: data requests will fail.')
if (!env.APP_ACCESS_CODE) console.error(`[polyhose] APP_ACCESS_CODE is not set: ${PROD ? 'the data API will refuse all requests' : 'the app is open (non-production)'}.`)

const api = withAuth(createApi({
  username: env.IOSENSE_USERNAME ?? '',
  password: env.IOSENSE_PASSWORD ?? '',
  dataUrl: env.IOSENSE_DATA_URL || 'connector.iosense.io',
  origin: env.IOSENSE_ORIGIN || 'https://iosense.io',
}), { code: env.APP_ACCESS_CODE, requireCode: PROD })

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
}
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg'])
const gz = new Map<string, { mtime: number; body: Buffer }>()

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ')

function secure(res: import('node:http').ServerResponse, https: boolean): void {
  res.setHeader('Content-Security-Policy', CSP)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
}

const server = createServer((req, res) => {
  const https = req.headers['x-forwarded-proto'] === 'https'
  secure(res, https)
  const url = new URL(req.url ?? '/', 'http://localhost')

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    req.url = (url.pathname.slice(4) || '/') + url.search // same shape the dev middleware gives the handler
    Promise.resolve(api(req, res)).catch(() => { if (!res.headersSent) { res.statusCode = 500; res.end() } })
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end(); return }

  let rel: string
  try { rel = decodeURIComponent(url.pathname) } catch { res.statusCode = 400; res.end(); return }
  if (rel.includes('\0')) { res.statusCode = 400; res.end(); return }
  let file = normalize(join(DIST, rel))
  if (file !== DIST && !file.startsWith(DIST + sep)) { res.statusCode = 403; res.end(); return } // path traversal
  let spa = false
  if (!existsSync(file) || !statSync(file).isFile()) {
    if (extname(rel)) { res.statusCode = 404; res.end('Not found'); return }
    file = join(DIST, 'index.html'); spa = true
  }
  const ext = extname(file)
  const st = statSync(file)
  res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream')
  res.setHeader('Cache-Control', !spa && rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  if (COMPRESS.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    let c = gz.get(file)
    if (!c || c.mtime !== st.mtimeMs) { c = { mtime: st.mtimeMs, body: gzipSync(readFileSync(file)) }; gz.set(file, c) }
    res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); res.setHeader('Content-Length', c.body.length)
    res.end(req.method === 'HEAD' ? undefined : c.body)
    return
  }
  res.setHeader('Content-Length', st.size)
  if (req.method === 'HEAD') { res.end(); return }
  createReadStream(file).pipe(res)
})

server.requestTimeout = 180_000
server.listen(PORT, HOST, () => console.log(`[polyhose] listening on http://${HOST}:${PORT} (${PROD ? 'production' : env.NODE_ENV ?? 'development'})`))
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => server.close(() => process.exit(0)))
