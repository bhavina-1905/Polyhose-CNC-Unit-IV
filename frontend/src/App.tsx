import { useEffect, useMemo, useState } from 'react'
import type { LiveMachine, MetaResponse } from '../shared/types.ts'
import { DateRangePicker } from './components/DateRangePicker.tsx'
import { SearchBox } from './components/SearchBox.tsx'
import { api, usePoll } from './lib/api.ts'
import { LiveCtx } from './lib/live.tsx'
import { MetaCtx } from './lib/meta.tsx'
import { href, selectionFrom, useRoute } from './lib/router.ts'
import { HealthPage } from './pages/HealthPage.tsx'
import { KpiPage } from './pages/KpiPage.tsx'
import { KpisPage } from './pages/KpisPage.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { MachinePage } from './pages/MachinePage.tsx'
import { Overview } from './pages/Overview.tsx'
import { ReportsPage } from './pages/ReportsPage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import './App.css'

const NAV = [
  { path: '/', label: 'Overview' },
  { path: '/kpis', label: 'KPIs' },
  { path: '/health', label: 'Health' },
  { path: '/reports', label: 'Reports' },
  { path: '/settings', label: 'Settings' },
]

export default function App() {
  const route = useRoute()
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [auth, setAuth] = useState<{ required: boolean; authed: boolean; misconfigured: boolean } | null>(null)
  const ready = auth !== null && (!auth.required || auth.authed)
  const [now, setNow] = useState(() => Date.now())
  const live = usePoll<LiveMachine[]>(meta && ready ? '/live' : null, 5_000)
  const liveMap = useMemo(() => new Map((live.data ?? []).map((l) => [l.id, l])), [live.data])

  useEffect(() => {
    let off = false
    api<{ required: boolean; authed: boolean; misconfigured: boolean }>('/auth/status').then((a) => { if (!off) setAuth(a) }, (e: Error) => { if (!off) setErr(e.message) })
    const expired = () => { setMeta(null); setAuth((a) => (a ? { ...a, required: true, authed: false } : a)) }
    window.addEventListener('ph:unauthorized', expired)
    return () => { off = true; window.removeEventListener('ph:unauthorized', expired) }
  }, [attempt])
  useEffect(() => {
    if (!ready) return
    let off = false
    api<MetaResponse>('/meta').then((m) => { if (!off) { setMeta(m); setErr(null) } }, (e: Error) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [attempt, ready])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t) }, [])

  const path = route.path
  const active = path.startsWith('/machine') || path.startsWith('/kpi') ? '/' : '/' + (path.split('/')[1] ?? '')
  const sel = selectionFrom(route.params)
  const dataPage = path === '/' || path.startsWith('/machine/') || path.startsWith('/kpi/') || path === '/kpis'

  return (
    <div className="shell">
      <header className="topbar">
        <a href="#/" className="brand" aria-label="Polyhose home">
          <img src={`${import.meta.env.BASE_URL}brand/logo-full.png`} alt="Polyhose" height={32} />
        </a>
        <div className="unit">
          <span className="eyebrow">Unit IV</span>
          <strong>CNC Division</strong>
        </div>
        <nav aria-label="Main">
          {NAV.map((n) => (
            <a key={n.path} href={href(n.path)} className={active === n.path ? 'on' : ''} aria-current={active === n.path ? 'page' : undefined}>{n.label}</a>
          ))}
        </nav>
        {meta && <SearchBox machines={meta.machines} live={liveMap} cfg={meta.config} sel={sel} />}
        <div className="grow" />
        {meta && dataPage && <DateRangePicker cfg={meta.config} sel={sel} now={now} />}
        {ready && auth?.required && <button className="btn ghost" onClick={async () => { await api('/auth/logout', { method: 'POST', body: {} }).catch(() => undefined); setMeta(null); setAuth({ required: true, authed: false, misconfigured: false }) }}>Sign out</button>}
      </header>
      <main className="page">
        {auth && auth.required && !auth.authed && <LoginPage misconfigured={auth.misconfigured} onDone={() => setAuth({ required: true, authed: true, misconfigured: false })} />}
        {err && !meta && ready && (
          <div className="card pad" style={{ maxWidth: 560, margin: '60px auto' }}>
            <h2>Can't reach the data service</h2>
            <p className="muted">{err}</p>
            <p className="muted">Check that <code>frontend/.env</code> has the IOsense credentials and the dev server is running.</p>
            <button className="btn primary" onClick={() => setAttempt((a) => a + 1)}>Retry</button>
          </div>
        )}
        {!meta && !err && ready && <div className="skeleton" style={{ height: 220, maxWidth: 1200, margin: '30px auto' }} />}
        {meta && (
          <MetaCtx.Provider value={meta}>
            <LiveCtx.Provider value={{ data: live.data, error: live.error }}>
              {path.startsWith('/machine/') ? <MachinePage id={decodeURIComponent(path.slice(9))} params={route.params} />
                : path.startsWith('/kpi/') ? <KpiPage kpi={path.slice(5)} params={route.params} />
                : path === '/kpis' ? <KpisPage params={route.params} />
                : path === '/health' ? <HealthPage />
                : path === '/reports' ? <ReportsPage />
                : path === '/settings' ? <SettingsPage onSaved={() => setAttempt((a) => a + 1)} />
                : <Overview params={route.params} />}
            </LiveCtx.Provider>
          </MetaCtx.Provider>
        )}
      </main>
    </div>
  )
}
