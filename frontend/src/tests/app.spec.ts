import { expect, test, type Page } from '@playwright/test'

const SHOTS = 'test-results/screenshots'

function watch(page: Page) {
  const errors: string[] = []
  const external = new Set<string>()
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.protocol.startsWith('http') && u.hostname !== '127.0.0.1') external.add(u.origin)
  })
  return { errors, external }
}

test.describe('Polyhose Unit IV app (real IOsense data)', () => {
  test('overview shows A / P / Q tiles, live status and real machine data', async ({ page }) => {
    const w = watch(page)
    await page.goto('/#/')
    await expect(page.locator('.ctiles').getByRole('heading', { name: 'Availability' })).toBeVisible({ timeout: 90_000 })
    await expect(page.locator('.ctiles').getByRole('heading', { name: 'Performance' })).toBeVisible()
    await expect(page.locator('.ctiles').getByRole('heading', { name: 'Quality' })).toBeVisible()
    await expect(page.getByText(/Based on \d+ machines with data/)).toBeVisible()
    // 136 machines (97 CT + 39 SH) come from the live IOsense account, not mock data
    await expect(page.locator('.mcard')).toHaveCount(136, { timeout: 60_000 })
    await expect(page.locator('.mcard', { hasText: 'CT-003' })).toBeVisible()
    await expect(page.locator('.mcard', { hasText: 'SH-01' })).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/overview.png`, fullPage: true })
    expect(w.errors).toEqual([])
    expect([...w.external]).toEqual([])
  })

  test('machine page: OEE tiles, 3D twin canvas, timeline, live readings', async ({ page }) => {
    const w = watch(page)
    await page.goto('/#/machine/PIPLF_CT_003')
    await expect(page.getByRole('heading', { name: 'CT-003' })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('Machine state timeline')).toBeVisible({ timeout: 90_000 })
    await expect(page.locator('canvas')).toBeVisible()
    await expect(page.getByText('Live readings')).toBeVisible()
    await expect(page.getByText('O7896').first()).toBeVisible({ timeout: 30_000 }) // program of CT-003
    // new run-state logic: only cycle start counts as run; legend uses the D0 meanings
    for (const t of ['Cycle start (running)', 'Feed hold', 'Idle / reset', 'CNC power-off restart']) await expect(page.locator('main').getByText(t).first()).toBeVisible()
    await expect(page.getByText('Products run (by O-number)')).toBeVisible()
    await expect(page.locator('.src').first()).toBeVisible() // ideal cycle source: std / best
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${SHOTS}/machine.png`, fullPage: true })
    expect(w.errors).toEqual([])
    expect([...w.external]).toEqual([])
  })

  test('landing: A/P/Q tiles and both twins are visible in one screen; lists open from the models', async ({ page }) => {
    const w = watch(page)
    await page.goto('/#/')
    const tiles = page.locator('.ctiles')
    await expect(tiles.getByRole('heading', { name: 'Availability' })).toBeVisible({ timeout: 90_000 })
    await expect(page.locator('.twin-card canvas')).toHaveCount(2, { timeout: 60_000 })
    await expect(page.getByText(/Jobber Elite J 300 LM/)).toBeVisible()
    // everything fits the first screen (1440x900): no scrolling needed
    for (const sel of ['.ctiles', '.twin-grid']) {
      const box = await page.locator(sel).boundingBox()
      expect(box!.y + box!.height).toBeLessThanOrEqual(900)
    }
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${SHOTS}/landing.png` })

    // CT: open the list, see every CT machine with live status, click one to reach its detail page
    await page.getByRole('button', { name: /All CT machines/ }).click()
    const drawer = page.locator('#machine-drawer')
    await expect(drawer).toHaveClass(/open/)
    await expect(drawer.locator('li')).toHaveCount(97)
    await expect(drawer.getByText(/Running|Stopped|Idle|Alarm|No data/).first()).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/landing-drawer-ct.png` })
    await drawer.getByRole('link', { name: /CT-003/ }).click()
    await expect(page.getByRole('heading', { name: 'CT-003' })).toBeVisible({ timeout: 60_000 })

    // SH: same flow from its own model
    await page.goto('/#/')
    await page.getByRole('button', { name: /All SH machines/ }).click()
    await expect(page.locator('#machine-drawer li')).toHaveCount(39)
    await page.getByRole('button', { name: 'Close list' }).click()
    await expect(page.locator('#machine-drawer')).not.toHaveClass(/open/)
    expect(w.errors).toEqual([])
    expect([...w.external]).toEqual([])
  })

  test('top bar: CNC Division, no "Live from IOsense", live badge follows the picked range, 12-hour times with day and date', async ({ page }) => {
    await page.goto('/#/')
    const bar = page.locator('.topbar')
    await expect(bar.getByText('CNC Division')).toBeVisible({ timeout: 60_000 })
    await expect(bar).not.toContainText(/Live from IOsense/i)
    await expect(bar).not.toContainText(/CNC Plant/i)
    await expect(page.locator('body')).not.toContainText(/production day/i)
    // live preset: green Live button, 12-hour time (AM/PM), weekday + date
    const trigger = page.locator('.rp-trigger')
    await expect(trigger).toContainText('Current Shift')
    await expect(trigger.locator('.live-btn')).toBeVisible()
    await expect(trigger).toContainText(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2} [A-Z][a-z]{2} \d{4}/)
    await expect(trigger).toContainText(/\d{1,2}:\d{2} (AM|PM) – (?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2} [A-Z][a-z]{2}(?: \d{4})?, )?\d{1,2}:\d{2} (AM|PM)/) // the night shift crosses midnight
    await expect(trigger).not.toContainText('IST')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true) // no sideways scroll

    // pick a past range: Live button disappears, the chosen range is shown top right
    await trigger.click()
    await expect(page.locator('.rp-pop')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/picker.png` })
    await page.locator('.rp-presets').getByRole('button', { name: 'Yesterday' }).click()
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(trigger).toContainText('Yesterday')
    await expect(trigger.locator('.live-btn')).toHaveCount(0)
    await expect(page).toHaveURL(/r=yesterday/)
    await expect(page.locator('.ctiles').getByRole('heading', { name: 'Availability' })).toBeVisible({ timeout: 120_000 })

    // custom range via calendar
    await trigger.click()
    await page.locator('.rp-presets').getByRole('button', { name: 'Custom' }).click()
    const days = page.locator('.rp-day:not(.out):not([disabled])')
    await days.nth(0).click()
    await days.nth(1).click()
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(trigger).toContainText('Custom')
    await expect(trigger.locator('.live-btn')).toHaveCount(0)
    await expect(page).toHaveURL(/r=custom&from=\d+&to=\d+/)

    // back to live
    await trigger.click()
    await page.locator('.rp-presets').getByRole('button', { name: 'Current Shift' }).click()
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(trigger.locator('.live-btn')).toBeVisible()
  })

  test('universal search finds machines, products, states and pages', async ({ page }) => {
    await page.goto('/#/')
    const search = page.getByRole('combobox', { name: 'Search' })
    await search.fill('ct3')
    await expect(page.locator('.search-pop').getByText('CT-003').first()).toBeVisible({ timeout: 30_000 })
    await search.fill('sh-1')
    await expect(page.locator('.search-pop').getByText('SH-01').first()).toBeVisible()
    await search.fill('7896')
    await expect(page.locator('.search-pop').getByText(/O7896/)).toBeVisible()
    await search.fill('loss')
    await expect(page.locator('.search-pop').getByText('Loss codes').first()).toBeVisible()
    await search.fill('settings')
    await expect(page.locator('.search-pop').getByText('Settings').first()).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/search.png` })
    await search.fill('ct-003')
    await search.press('Enter')
    await expect(page.getByRole('heading', { name: 'CT-003' })).toBeVisible({ timeout: 60_000 })
    // "/" focuses the search box
    await page.locator('body').click({ position: { x: 5, y: 300 } })
    await page.keyboard.press('/')
    await expect(search).toBeFocused()
  })

  test('tiles open the "how it is calculated" page with causes', async ({ page }) => {
    const w = watch(page)
    await page.goto('/#/')
    const tile = page.locator('.ctile', { hasText: 'Availability' })
    await expect(tile).toBeVisible({ timeout: 90_000 })
    // bigger title, hover reveals the hint
    const fs = await tile.locator('h3').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(fs).toBeGreaterThanOrEqual(20)
    await tile.hover()
    await expect(tile.locator('.tile-more')).toBeVisible()
    await tile.click()
    await expect(page).toHaveURL(/#\/kpi\/availability/)
    await expect(page.getByRole('heading', { name: 'How availability is calculated' })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('Planned production time').first()).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText(/only when Run State \(D0\) = 3/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'What’s pulling it down' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Where it’s lowest' })).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/kpi-availability.png`, fullPage: true })
    await page.getByRole('tab', { name: /Performance/ }).click()
    await expect(page.getByRole('heading', { name: 'How performance is calculated' })).toBeVisible()
    await expect(page.getByText(/D40, which never resets/)).toBeVisible()
    await expect(page.getByText(/fastest full cycle observed/)).toBeVisible() // provisional ideal until standards exist
    await page.getByRole('tab', { name: /Quality/ }).click()
    await expect(page.getByRole('heading', { name: 'How quality is calculated' })).toBeVisible()
    await expect(page.getByText(/assumed 100%/i).first()).toBeVisible()
    expect(w.errors).toEqual([])
  })

  test('twin zoom slider and reset work; Outfit font everywhere; tiles have icons', async ({ page }) => {
    await page.goto('/#/')
    await expect(page.locator('.twin-card canvas')).toHaveCount(2, { timeout: 60_000 })
    const slider = page.locator('.twin-card').first().getByRole('slider', { name: 'Zoom' })
    const val = page.locator('.twin-card').first().locator('.zoom-val')
    await expect(val).toHaveText('100%')
    await slider.fill('1.8')
    await expect(val).toHaveText('180%')
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${SHOTS}/zoomed.png` })
    await page.locator('.twin-card').first().getByRole('button', { name: 'Reset view' }).click()
    await expect(val).toHaveText('100%')
    // the other model is independent
    await expect(page.locator('.twin-card').nth(1).locator('.zoom-val')).toHaveText('100%')
    // fonts
    const fams = await page.evaluate(() => ['body', 'input', 'button', 'h1', '.search input', '.rp-trigger'].map((s) => getComputedStyle(document.querySelector(s)!).fontFamily))
    for (const f of fams) expect(f).toContain('Outfit')
    // icons on all three tiles
    await expect(page.locator('.ctile .tile-icon svg')).toHaveCount(3)
  })

  test('KPIs tab renders every KPI card with real data and follows the date picker', async ({ page }) => {
    const w = watch(page)
    await page.goto('/#/kpis')
    await expect(page.getByRole('heading', { name: 'TEEP' })).toBeVisible({ timeout: 150_000 })
    for (const h of ['Where the time went', 'Utilisation by hour', 'Parts produced', 'Job progress', 'Alarms', 'Feed holds and micro-stops', 'Changeovers', 'Load / unload time', 'Cutting efficiency', 'Cycle-time drift', 'Shift start-up', 'Data connection', 'Energy per part'])
      await expect(page.getByRole('heading', { name: h })).toBeVisible()
    // real alarm messages from the machines, a loss waterfall that ends in fully productive time
    await expect(page.getByText(/Fully productive time/)).toBeVisible()
    await expect(page.locator('main').getByText(/\d{4} .*(ALARM|TRIP|STOCK|EMERGENCY|OVERTRAVEL)/i).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await page.screenshot({ path: `${SHOTS}/kpis.png`, fullPage: true })
    await page.locator('.rp-trigger').click()
    await page.locator('.rp-presets').getByRole('button', { name: 'Yesterday' }).click()
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page).toHaveURL(/r=yesterday/)
    await expect(page.getByRole('heading', { name: 'TEEP' })).toBeVisible({ timeout: 150_000 })
    expect(w.errors).toEqual([])
    expect([...w.external]).toEqual([])
  })

  test('Health tab lists machines with reasons, filters, and opens a trend drawer', async ({ page }) => {
    const w = watch(page)
    await page.goto('/#/health')
    await expect(page.getByRole('heading', { name: 'Machine health' })).toBeVisible()
    const rows = page.locator('tbody tr[aria-label$="details"]')
    await expect(rows.first()).toBeVisible({ timeout: 180_000 })
    await expect(page.getByRole('button', { name: /^All \d+/ })).toBeVisible()
    const all = await rows.count()
    await page.getByRole('button', { name: /Needs attention/ }).click()
    expect(await rows.count()).toBeLessThanOrEqual(all)
    await page.getByRole('button', { name: /^All/ }).click()
    await rows.first().click()
    const dlg = page.getByRole('dialog')
    await expect(dlg).toBeVisible()
    await expect(dlg.getByText('Last 72 hours (hourly averages)')).toBeVisible({ timeout: 60_000 })
    await expect(dlg.getByText('Spindle motor temperature')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/health.png` })
    await dlg.getByRole('button', { name: 'Close' }).click()
    await expect(dlg).toHaveCount(0)
    expect(w.errors).toEqual([])
  })

  test('maintenance task: add, save, mark serviced from the machine hour meters, see it on Health, then restore', async ({ page, request }) => {
    const before = await (await request.get('/api/config')).json()
    try {
      await page.goto('/#/settings?tab=maint')
      await expect(page.getByRole('heading', { name: 'Service intervals' })).toBeVisible()
      await page.getByRole('button', { name: '+ Add task' }).click()
      await page.getByLabel('Task name').last().fill('Spindle lubrication')
      await page.getByLabel('Interval in hours').last().fill('500')
      await page.getByRole('button', { name: 'Save changes' }).click()
      await expect(page.getByText(/Saved\./)).toBeVisible()
      await page.getByRole('button', { name: 'Mark serviced now' }).last().click()
      await expect(page.getByText(/Recorded for \d+ machines/)).toBeVisible({ timeout: 90_000 })
      await page.goto('/#/health')
      await expect(page.locator('tbody tr[aria-label$="details"]').first()).toBeVisible({ timeout: 120_000 })
      const cfg = await (await request.get('/api/config')).json()
      const t = cfg.maintenance.find((x: { name: string }) => x.name === 'Spindle lubrication')
      expect(Object.keys(t.baselines).length).toBeGreaterThan(5)
      expect(t.servicedAt).toBeGreaterThan(0)
    } finally {
      await request.put('/api/config', { data: { maintenance: before.maintenance, health: before.health }, headers: { 'X-Polyhose': '1' } })
    }
  })

  test('speed: repeat views come from stored hours (fleet OEE, KPIs, health all under 1.5 s)', async ({ request }) => {
    for (const p of ['/api/oee?r=current-shift&scope=all', '/api/kpis?r=current-shift&scope=all', '/api/health']) {
      const first = await request.get(p, { timeout: 240_000 })
      expect(first.ok(), p).toBe(true)
      const t0 = Date.now()
      const again = await request.get(p)
      const ms = Date.now() - t0
      expect(again.ok(), p).toBe(true)
      expect(ms, `${p} took ${ms} ms`).toBeLessThan(1500)
    }
    const st = await (await request.get('/api/store')).json()
    expect(st.rows).toBeGreaterThan(100)
    expect(st.machines).toBeGreaterThan(20)
  })

  test('a standard cycle time replaces the provisional "fastest observed" one, then restores', async ({ page, request }) => {
    const before = await (await request.get('/api/config')).json()
    try {
      // without standards, Performance is already provisional (fastest observed cycle)
      await page.goto('/#/')
      const perf = page.locator('.ctile', { hasText: 'Performance' })
      await expect(perf).toContainText('%', { timeout: 90_000 })
      await page.goto('/#/settings?tab=cycle')
      const useBtn = page.getByRole('button', { name: /^Use \d+s$/ }).first()
      await expect(useBtn).toBeVisible({ timeout: 90_000 })
      await useBtn.click()
      await expect(page.getByLabel('Short cycle time in seconds').first()).toBeVisible()
      await page.getByRole('button', { name: 'Save changes' }).click()
      await expect(page.getByText(/Saved\. OEE figures now use/)).toBeVisible()
      await page.goto('/#/')
      await expect(page.locator('.oee-chip')).toContainText('%', { timeout: 90_000 })
      await page.screenshot({ path: `${SHOTS}/overview-with-standard.png` })
    } finally {
      await request.put('/api/config', { data: { idealCycleTimes: before.idealCycleTimes }, headers: { 'X-Polyhose': '1' } })
    }
  })

  test('reports builder runs and exports', async ({ page }) => {
    await page.goto('/#/reports')
    await page.getByRole('button', { name: 'Run report' }).click()
    await expect(page.getByText(/machine-shifts/)).toBeVisible({ timeout: 120_000 })
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()])
    expect(dl.suggestedFilename()).toMatch(/^polyhose-unit4-report_\d{4}-\d{2}-\d{2}_/)
    await page.screenshot({ path: `${SHOTS}/reports.png`, fullPage: true })
  })

  test('API is read-only toward IOsense, same-origin only, and leaks no secrets', async ({ request }) => {
    // writes to the local store need the custom header (blocks cross-site form posts)
    const noHeader = await request.post('/api/rejects', { data: { machineId: 'PIPLF_CT_003', date: '2026-01-01', shiftId: 'A', qty: 1 } })
    expect(noHeader.status()).toBe(403)
    const crossOrigin = await request.post('/api/rejects', { data: {}, headers: { 'X-Polyhose': '1', Origin: 'https://evil.example' } })
    expect(crossOrigin.status()).toBe(403)
    const bad = await request.put('/api/config', { data: { gapSeconds: 5 }, headers: { 'X-Polyhose': '1' } })
    expect(bad.status()).toBe(400)
    for (const path of ['/api/meta', '/api/config', '/api/live']) {
      const body = (await (await request.get(path)).text()).toLowerCase()
      for (const word of ['password', 'authorization', 'bearer', 'refresh_token', 'iftoken']) expect(body).not.toContain(word)
    }
    const cors = await request.get('/api/meta', { headers: { Origin: 'https://evil.example' } })
    expect(cors.headers()['access-control-allow-origin']).toBeUndefined()
  })
})
