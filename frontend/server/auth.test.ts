import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { withAuth } from './auth.ts'

const CODE = 'correct-horse-battery'
const H = { 'Content-Type': 'application/json', 'X-Polyhose': '1' }

async function boot(opts: Parameters<typeof withAuth>[1]): Promise<{ url: string; close: () => Promise<void> }> {
  const inner = (_req: unknown, res: { setHeader: (k: string, v: string) => void; end: (b: string) => void }) => { res.setHeader('Content-Type', 'application/json'); res.end('{"secret":"plant data"}') }
  const srv: Server = createServer(withAuth(inner as never, opts))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => new Promise((r) => srv.close(() => r())) }
}
const json = async (r: Response): Promise<Record<string, unknown>> => (await r.json()) as Record<string, unknown>
const login = (url: string, code: string) => fetch(`${url}/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ code }) })

test('data is refused without a session, allowed with one', async () => {
  const s = await boot({ code: CODE, requireCode: true })
  try {
    assert.equal((await fetch(`${s.url}/meta`)).status, 401)
    const st = await json(await fetch(`${s.url}/auth/status`))
    assert.deepEqual(st, { required: true, authed: false, misconfigured: false })
    const ok = await login(s.url, CODE)
    assert.equal(ok.status, 200)
    const cookie = ok.headers.get('set-cookie')!
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/)
    const sess = cookie.split(';')[0]
    const r = await fetch(`${s.url}/meta`, { headers: { cookie: sess } })
    assert.equal(r.status, 200)
    assert.equal((await json(r)).secret, 'plant data')
    assert.equal((await json(await fetch(`${s.url}/auth/status`, { headers: { cookie: sess } }))).authed, true)
  } finally { await s.close() }
})

test('wrong code, tampered cookie and expired cookie are rejected', async () => {
  const s = await boot({ code: CODE, requireCode: true })
  try {
    assert.equal((await login(s.url, 'nope')).status, 401)
    const good = (await login(s.url, CODE)).headers.get('set-cookie')!.split(';')[0]
    const [name, val] = good.split('=')
    const [exp, sig] = val.split('.')
    assert.equal((await fetch(`${s.url}/meta`, { headers: { cookie: `${name}=${exp}.${sig.slice(0, -2)}xx` } })).status, 401) // bad signature
    assert.equal((await fetch(`${s.url}/meta`, { headers: { cookie: `${name}=${Number(exp) + 1000}.${sig}` } })).status, 401) // payload changed
    const key = createHmac('sha256', 'ph-session-v1').update(CODE).digest()
    const past = String(Date.now() - 1000)
    const expired = `${past}.${createHmac('sha256', key).update(past).digest('base64url')}`
    assert.equal((await fetch(`${s.url}/meta`, { headers: { cookie: `${name}=${expired}` } })).status, 401) // validly signed but expired
    // a session made for a different code is useless
    const other = await boot({ code: 'another-code', requireCode: true })
    try { assert.equal((await fetch(`${other.url}/meta`, { headers: { cookie: good } })).status, 401) } finally { await other.close() }
  } finally { await s.close() }
})

test('login is rate limited: 5 wrong attempts lock the client out, even for the right code', async () => {
  const s = await boot({ code: CODE, requireCode: true })
  try {
    for (let i = 0; i < 5; i++) assert.equal((await login(s.url, `bad${i}`)).status, 401)
    assert.equal((await login(s.url, CODE)).status, 429)
    assert.equal((await fetch(`${s.url}/meta`)).status, 401)
  } finally { await s.close() }
})

test('login and logout need the custom header (CSRF) and a same-origin Origin', async () => {
  const s = await boot({ code: CODE, requireCode: true })
  try {
    assert.equal((await fetch(`${s.url}/auth/login`, { method: 'POST', body: JSON.stringify({ code: CODE }) })).status, 403)
    assert.equal((await fetch(`${s.url}/auth/login`, { method: 'POST', headers: { ...H, Origin: 'https://evil.example' }, body: JSON.stringify({ code: CODE }) })).status, 403)
    const out = await fetch(`${s.url}/auth/logout`, { method: 'POST', headers: H, body: '{}' })
    assert.equal(out.status, 200)
    assert.match(out.headers.get('set-cookie')!, /Max-Age=0/)
  } finally { await s.close() }
})

test('production without an access code fails closed; dev without one stays open', async () => {
  const prod = await boot({ code: undefined, requireCode: true })
  try {
    assert.equal((await fetch(`${prod.url}/meta`)).status, 503)
    assert.equal((await login(prod.url, 'anything')).status, 503)
    assert.equal((await json(await fetch(`${prod.url}/auth/status`))).misconfigured, true)
  } finally { await prod.close() }
  const dev = await boot({ code: undefined, requireCode: false })
  try {
    assert.equal((await fetch(`${dev.url}/meta`)).status, 200)
    assert.equal((await json(await fetch(`${dev.url}/auth/status`))).required, false)
  } finally { await dev.close() }
})
