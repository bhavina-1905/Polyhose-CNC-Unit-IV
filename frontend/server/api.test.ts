import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createApi } from './api.ts'

test('missing IOsense credentials never crash startup: the API answers 503 and says what to set', async () => {
  // this is exactly the first deploy: the server copy has no .env yet
  const api = createApi({ username: '', password: '', dataUrl: 'connector.iosense.io', origin: 'https://iosense.io' }) // must not throw
  const srv = createServer((req, res) => { void api(req, res) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
    for (const p of ['/meta', '/live', '/oee?r=current-shift']) {
      const res = await fetch(url + p)
      assert.equal(res.status, 503, p)
      const body = (await res.json()) as { error: string }
      assert.match(body.error, /IOSENSE_USERNAME \/ IOSENSE_PASSWORD/)
    }
  } finally { await new Promise((r) => srv.close(r)) }
})
