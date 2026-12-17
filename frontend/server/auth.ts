// Shared access-code gate for the data API (dev server and production server).
//   POST /auth/login {code}  -> sets an HttpOnly signed session cookie (12 h)
//   POST /auth/logout        -> clears it
//   GET  /auth/status        -> { required, authed, misconfigured }
// Every other route needs a valid session. Without a configured code:
//   production -> the API refuses everything (fail closed), dev -> open (local use only).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void

export interface AuthOptions {
  code: string | undefined
  requireCode: boolean // true in production: no code configured = refuse to serve data
}

const COOKIE = 'ph_session'
const TTL_MS = 12 * 3_600_000
const MAX_FAILS = 5
const LOCK_MS = 15 * 60_000

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
  res.end(JSON.stringify(body))
}

const sha = (s: string): Buffer => createHash('sha256').update(s).digest()
const equal = (a: string, b: string): boolean => timingSafeEqual(sha(a), sha(b))

export function withAuth(inner: Handler, opts: AuthOptions): Handler {
  const code = opts.code?.trim() || undefined
  const mode: 'on' | 'off' | 'misconfigured' = code ? 'on' : opts.requireCode ? 'misconfigured' : 'off'
  const key = createHmac('sha256', 'ph-session-v1').update(code ?? '').digest()
  const sign = (payload: string): string => createHmac('sha256', key).update(payload).digest('base64url')
  const fails = new Map<string, { n: number; until: number }>()

  const ipOf = (req: IncomingMessage): string => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '?').split(',')[0].trim()
  const secure = (req: IncomingMessage): boolean => req.headers['x-forwarded-proto'] === 'https' || Boolean((req.socket as { encrypted?: boolean }).encrypted)

  const cookieOf = (req: IncomingMessage): string | null => {
    for (const part of String(req.headers.cookie ?? '').split(';')) {
      const [k, ...v] = part.trim().split('=')
      if (k === COOKIE) return v.join('=')
    }
    return null
  }
  const authed = (req: IncomingMessage): boolean => {
    if (mode === 'off') return true
    if (mode !== 'on') return false
    const tok = cookieOf(req)
    if (!tok) return false
    const [exp, sig] = tok.split('.')
    if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false
    return equal(sig, sign(exp))
  }
  const sessionCookie = (req: IncomingMessage, value: string, maxAge: number): string =>
    `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`

  async function readCode(req: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req) {
      size += (c as Buffer).length
      if (size > 2048) throw new Error('too large')
      chunks.push(c as Buffer)
    }
    const j = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { code?: unknown }
    return typeof j.code === 'string' ? j.code : ''
  }

  return async function handler(req, res) {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '')
    const method = req.method ?? 'GET'

    if (path === '/auth/status' && method === 'GET') return send(res, 200, { required: mode !== 'off', authed: authed(req), misconfigured: mode === 'misconfigured' })

    if (path === '/auth/login' || path === '/auth/logout') {
      const origin = req.headers.origin
      if (method !== 'POST' || (origin && new URL(origin).host !== req.headers.host) || req.headers['x-polyhose'] !== '1') return send(res, 403, { error: 'forbidden' })
      if (path === '/auth/logout') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) })
      if (mode !== 'on') return send(res, 503, { error: 'Access code is not configured on the server' })
      const ip = ipOf(req)
      const f = fails.get(ip)
      if (f && f.until > Date.now()) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' })
      let given = ''
      try { given = await readCode(req) } catch { return send(res, 400, { error: 'invalid request' }) }
      if (given && equal(given, code!)) {
        fails.delete(ip)
        const exp = String(Date.now() + TTL_MS)
        return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, `${exp}.${sign(exp)}`, TTL_MS / 1000) })
      }
      const n = (f?.n ?? 0) + 1
      fails.set(ip, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 })
      if (fails.size > 5000) fails.delete(fails.keys().next().value as string)
      await new Promise((r) => setTimeout(r, 500)) // slow down guessing
      return send(res, 401, { error: 'Wrong access code' })
    }

    if (mode === 'misconfigured') return send(res, 503, { error: 'Access code is not configured on the server (APP_ACCESS_CODE)' })
    if (!authed(req)) return send(res, 401, { error: 'Sign in required' })
    return inner(req, res)
  }
}
