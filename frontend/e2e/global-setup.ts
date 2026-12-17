import { request, type FullConfig } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

// Sign in once with the access code from .env and keep the session cookie for the whole run.
export default async function globalSetup(config: FullConfig): Promise<void> {
  try { process.loadEnvFile('.env') } catch { /* no .env */ }
  mkdirSync('e2e', { recursive: true })
  const code = process.env.APP_ACCESS_CODE
  const baseURL = config.projects[0].use.baseURL
  if (!code) { writeFileSync('e2e/.auth.json', JSON.stringify({ cookies: [], origins: [] })); return }
  const ctx = await request.newContext({ baseURL })
  const res = await ctx.post('/api/auth/login', { data: { code }, headers: { 'X-Polyhose': '1' } })
  if (!res.ok()) throw new Error(`Sign-in failed during test setup: HTTP ${res.status()}`)
  await ctx.storageState({ path: 'e2e/.auth.json' })
  await ctx.dispose()
}
