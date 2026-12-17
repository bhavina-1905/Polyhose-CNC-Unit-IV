// usage: node scripts/shot.mjs <hash-route> <out.png> [waitText] [width] [height]
import { chromium } from '@playwright/test'
import { readdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [route, out, waitText = '', w = '1440', h = '900'] = process.argv.slice(2)
const base = join(homedir(), '.cache/ms-playwright')
const dir = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse().find((d) => existsSync(join(base, d, 'chrome-linux64/chrome')))
const browser = await chromium.launch({
  executablePath: join(base, dir, 'chrome-linux64/chrome'),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
})
const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, storageState: existsSync('e2e/.auth.json') ? 'e2e/.auth.json' : undefined })
const page = await ctx.newPage()
const problems = []
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`${m.type()}: ${m.text().slice(0, 300)}`) })
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message.slice(0, 300)}`))
page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url().slice(0, 120)}`))
const external = new Set()
page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) external.add(u.origin) })
await page.goto(`http://127.0.0.1:5173/#${route}`, { waitUntil: 'networkidle', timeout: 90000 })
if (waitText) await page.getByText(waitText).first().waitFor({ timeout: 90000 })
await page.waitForTimeout(2500)
await page.screenshot({ path: out, fullPage: process.env.FULL === '1' })
console.log('problems:', problems.length ? problems : 'none')
console.log('external origins contacted:', external.size ? [...external] : 'none')
await browser.close()
