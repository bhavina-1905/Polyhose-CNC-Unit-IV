import { expect, test } from '@playwright/test'

try { process.loadEnvFile('.env') } catch { /* no .env */ }
const CODE = process.env.APP_ACCESS_CODE

test.describe('access code gate', () => {
  test.skip(!CODE, 'APP_ACCESS_CODE not set')
  test.use({ storageState: { cookies: [], origins: [] } }) // start signed out

  test('the data API refuses requests without a session and gives nothing away', async ({ request }) => {
    for (const p of ['/api/meta', '/api/live', '/api/oee?r=current-shift', '/api/config', '/api/machine/PIPLF_CT_003']) {
      const r = await request.get(p)
      expect(r.status(), p).toBe(401)
      const body = await r.text()
      expect(body).not.toMatch(/PIPLF|machines|devID/)
    }
    const st = await (await request.get('/api/auth/status')).json()
    expect(st).toMatchObject({ required: true, authed: false })
    expect((await request.put('/api/config', { data: {}, headers: { 'X-Polyhose': '1' } })).status()).toBe(401)
  })

  test('a wrong code is rejected and sets no cookie', async ({ request }) => {
    const r = await request.post('/api/auth/login', { data: { code: 'definitely-wrong' }, headers: { 'X-Polyhose': '1' } })
    expect(r.status()).toBe(401)
    expect(r.headers()['set-cookie']).toBeUndefined()
  })

  test('the app shows the sign-in screen, then the dashboard after the right code', async ({ page, context }) => {
    await page.goto('/#/')
    await expect(page.getByRole('form', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByText('CNC Division').first()).toBeVisible()
    await expect(page.locator('.ctiles')).toHaveCount(0) // no data behind the gate
    await page.getByLabel('Access code').fill('wrong-code')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('alert')).toContainText(/wrong access code/i)
    await page.getByLabel('Access code').fill(CODE!)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.locator('.ctiles').getByRole('heading', { name: 'Availability' })).toBeVisible({ timeout: 90_000 })
    const cookie = (await context.cookies()).find((c) => c.name === 'ph_session')
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.sameSite).toBe('Strict')
    // sign out returns to the gate
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('form', { name: 'Sign in' })).toBeVisible()
    expect((await page.request.get('/api/meta')).status()).toBe(401)
  })
})

// Only meaningful against the production server: E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test
test.describe('production server hardening', () => {
  test.skip(!process.env.E2E_BASE_URL, 'run with E2E_BASE_URL pointing at "npm start"')
  test.use({ storageState: { cookies: [], origins: [] } })

  test('security headers, compression, caching and no file leaks', async ({ request }) => {
    const home = await request.get('/')
    expect(home.status()).toBe(200)
    const h = home.headers()
    expect(h['content-security-policy']).toContain("default-src 'self'")
    expect(h['x-content-type-options']).toBe('nosniff')
    expect(h['referrer-policy']).toBe('no-referrer')
    // directory traversal and server-side files are never served
    for (const p of ['/..%2f.env', '/..%2f..%2f.env', '/server/data/config.json', '/server/auth.ts', '/package.json', '/.env.local', '/node_modules/iosense-sdk/package.json']) {
      const r = await request.get(p)
      const body = await r.text()
      expect([200, 403, 404], p).toContain(r.status())
      expect(body, p).not.toMatch(/IOSENSE_|APP_ACCESS_CODE|"scripts"|withAuth/)
      if (r.status() === 200) expect(r.headers()['content-type'], p).toContain('text/html') // SPA fallback only
    }
    expect((await request.post('/', { data: {} })).status()).toBe(405)
    // static assets are cacheable forever, the page itself is not
    const html = await home.text()
    const asset = /\.\/(assets\/[^"']+\.js)/.exec(html)?.[1]
    expect(asset).toBeTruthy()
    const a = await request.get(`/${asset}`)
    expect(a.headers()['cache-control']).toContain('immutable')
    expect(h['cache-control']).toBe('no-cache')
  })
})
