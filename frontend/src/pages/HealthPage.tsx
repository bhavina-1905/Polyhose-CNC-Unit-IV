import { useState } from 'react'
import type { HealthLevel, HealthResponse, HealthSeries, MachineHealth } from '../../shared/types.ts'
import { Spark } from '../components/Charts.tsx'
import { SlowNote } from '../components/SlowNote.tsx'
import { usePoll } from '../lib/api.ts'
import { num } from '../lib/format.ts'
import { useMeta } from '../lib/meta.tsx'
import { href } from '../lib/router.ts'

type Filter = 'all' | 'attention' | 'watch' | 'rising' | 'alarms' | 'gateway' | 'maint'
const LEVEL: Record<HealthLevel, { label: string; bg: string; fg: string }> = {
  alert: { label: 'Needs attention', bg: '#fdeceb', fg: '#9b2a24' },
  watch: { label: 'Watch', bg: '#fff3d1', fg: '#7a5f12' },
  ok: { label: 'Healthy', bg: '#e5f3ea', fg: '#17703a' },
}
const has = (m: MachineHealth, p: string) => m.flags.some((f) => f.code.startsWith(p))
const worstMaint = (m: MachineHealth): number | null => { const v = m.maint.map((x) => x.pct).filter((x): x is number => x !== null); return v.length ? Math.max(...v) : null }

function Pill({ level }: { level: HealthLevel }) {
  const l = LEVEL[level]
  return <span className="chip" style={{ background: l.bg, color: l.fg }}>{l.label}</span>
}
const t = (v: number | null) => (v === null || v === 0 ? '—' : `${v}°`)

function Detail({ m, name, onClose }: { m: MachineHealth; name: string; onClose: () => void }) {
  const s = usePoll<HealthSeries>(`/health/series?id=${m.id}&hours=72`, 0)
  const S = s.data
  const chart = (title: string, key: string, unit: string, color?: string) => (
    <div><div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}><b>{title}</b><span className="muted">{(() => { const a = S?.series[key]?.filter((x): x is number => x !== null) ?? []; return a.length ? `now ${a[a.length - 1].toFixed(0)}${unit}` : '' })()}</span></div>
      <Spark values={S?.series[key] ?? []} unit={unit} color={color} /></div>
  )
  return (
    <aside className="drawer open" style={{ width: 'min(460px, 96%)', position: 'fixed', top: 'var(--topbar-h)', bottom: 0, right: 0, zIndex: 40 }} role="dialog" aria-label={`${name} health`}>
      <header className="drawer-head">
        <div className="grow"><h2 style={{ fontSize: 20 }}>{name}</h2><div className="row" style={{ gap: 8, marginTop: 4 }}><Pill level={m.level} /><a href={href(`/machine/${m.id}`)} style={{ color: 'var(--brand)', fontWeight: 600, fontSize: 13 }}>Open machine →</a></div></div>
        <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
      </header>
      <div style={{ padding: '4px 18px 24px', overflow: 'auto' }} className="stack">
        {m.flags.length === 0 ? <div className="note" style={{ background: '#eef7f0', borderColor: '#cfe6d6', color: '#17703a' }}>Nothing to flag for this machine.</div> : (
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>{m.flags.map((f) => <li key={f.code}><b style={{ color: LEVEL[f.level].fg }}>{LEVEL[f.level].label}:</b> {f.text}</li>)}</ul>
        )}
        {s.loading && <div className="skeleton" style={{ height: 200 }} />}
        {S && (
          <>
            <div className="eyebrow">Last 72 hours (hourly averages)</div>
            {chart('Spindle motor temperature', 'tSp', '°', '#d6682f')}
            {chart('Servo motor temperature (X)', 'tS1', '°', '#d6682f')}
            {chart('Servo motor temperature (Z)', 'tS2', '°', '#d6682f')}
            {chart('Spindle load', 'lSp', '%')}
            {chart('X servo load', 'lX', '%')}
            {chart('Z servo load', 'lZ', '%')}
            <div><div style={{ fontSize: 12.5 }}><b>Utilisation</b></div><Spark values={S.runPct.map((v) => (v === null ? null : v * 100))} unit="%" color="var(--run)" /></div>
            {S.alarms.length > 0 && (
              <div><div className="eyebrow" style={{ marginBottom: 6 }}>Alarms in this period</div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, display: 'grid', gap: 4 }}>
                  {Object.entries(S.alarms.reduce<Record<string, number>>((a, x) => ({ ...a, [x.text]: (a[x.text] ?? 0) + x.n }), {})).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([text, n]) => <li key={text}>{n}× {text}</li>)}
                </ul></div>
            )}
          </>
        )}
        {m.maint.length > 0 && (
          <div><div className="eyebrow" style={{ marginBottom: 6 }}>Maintenance</div>
            {m.maint.map((x) => <div key={x.taskId} className="row" style={{ justifyContent: 'space-between', fontSize: 13.5, padding: '4px 0' }}><span>{x.name}</span><span className="mono">{x.hoursSince === null ? <a href={href('/settings', { tab: 'maint' })} style={{ color: 'var(--brand)' }}>set baseline</a> : `${x.hoursSince.toFixed(0)} / ${x.everyHours} h`}</span></div>)}</div>
        )}
      </div>
    </aside>
  )
}

export function HealthPage() {
  const { machines } = useMeta()
  const h = usePoll<HealthResponse>('/health', 60_000)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const nm = (id: string) => machines.find((m) => m.id === id)?.name ?? id
  const d = h.data
  const rows = (d?.machines ?? []).filter((m) =>
    filter === 'all' ? true : filter === 'attention' ? m.level === 'alert' : filter === 'watch' ? m.level === 'watch' : filter === 'rising' ? has(m, 'rise-') || has(m, 'temp-') || has(m, 'load-')
      : filter === 'alarms' ? has(m, 'repeat-alarm') : filter === 'gateway' ? has(m, 'gateway') : m.maint.some((x) => x.pct !== null && x.pct >= 0.9))
  const sel = d?.machines.find((m) => m.id === open)

  const chips: { id: Filter; label: string; n: number | null }[] = [
    { id: 'all', label: 'All', n: d?.machines.length ?? null }, { id: 'attention', label: 'Needs attention', n: d?.summary.alert ?? null }, { id: 'watch', label: 'Watch', n: d?.summary.watch ?? null },
    { id: 'rising', label: 'Rising temperature or load', n: d?.summary.rising ?? null }, { id: 'alarms', label: 'Repeat alarms', n: d?.summary.repeatAlarms ?? null },
    { id: 'gateway', label: 'Connection', n: d?.summary.gateway ?? null }, { id: 'maint', label: 'Maintenance due', n: d?.summary.maintDue ?? null },
  ]

  return (
    <div className="stack">
      <div className="page-head compact">
        <div>
          <h1>Machine health</h1>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Temperature and load trends, repeat alarms, connection quality and maintenance hours. Refreshes every minute.</div>
        </div>
      </div>
      {h.error && !d && <div className="note err">Couldn't load: {h.error} <button className="btn" onClick={h.reload}>Retry</button></div>}
      {!d && !h.error && <><SlowNote loading={h.loading} /><div className="skeleton" style={{ height: 300 }} /></>}
      {d && (
        <>
          <div className="statusbar">
            {chips.map((c) => <button key={c.id} aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>{c.label}{c.n !== null && <b>{c.n}</b>}</button>)}
          </div>
          <section className="card pad">
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead><tr><th>Machine</th><th>Status</th><th>Why</th><th className="num">Spindle</th><th className="num">Servo X / Z</th><th className="num">Spindle load</th><th className="num">Alarms 24 h</th><th className="num">Data 24 h</th><th className="num">Service</th></tr></thead>
                <tbody>
                  {rows.map((m) => {
                    const wm = worstMaint(m)
                    return (
                      <tr key={m.id} onClick={() => setOpen(m.id)} style={{ cursor: 'pointer' }} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(m.id) }} aria-label={`${nm(m.id)} details`}>
                        <td><b>{nm(m.id)}</b></td>
                        <td><Pill level={m.level} /></td>
                        <td style={{ maxWidth: 380 }}>{m.flags.length ? <>{m.flags[0].text}{m.flags.length > 1 && <span className="muted"> +{m.flags.length - 1} more</span>}</> : <span className="muted">—</span>}</td>
                        <td className="num">{t(m.latest.tempSpindle)}{m.trend.tSp && m.trend.tSp.z > 3 && m.trend.tSp.delta >= 4 && <b style={{ color: 'var(--bad)' }}> ▲</b>}</td>
                        <td className="num">{t(m.latest.tempServo1)} / {t(m.latest.tempServo2)}</td>
                        <td className="num">{m.latest.spindleLoad === null ? '—' : `${m.latest.spindleLoad}%`}</td>
                        <td className="num">{num(m.alarms24.n)}</td>
                        <td className="num">{m.gateway24.onlinePct === null ? '—' : `${(m.gateway24.onlinePct * 100).toFixed(0)}%`}</td>
                        <td className="num">{wm === null ? '—' : <b style={{ color: wm >= 1 ? 'var(--bad)' : wm >= 0.9 ? 'var(--warn)' : 'inherit' }}>{(wm * 100).toFixed(0)}%</b>}</td>
                      </tr>
                    )
                  })}
                  {rows.length === 0 && <tr><td colSpan={9} className="muted">Nothing in this group.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          <div className="muted" style={{ fontSize: 12.5 }}>
            Rising trends compare about the last 3 hours with each machine’s own earlier hours (needs at least 12 hours of history; {d.historyHours} h stored so far). Set fixed temperature and load limits, and maintenance intervals, in <a href={href('/settings', { tab: 'maint' })} style={{ color: 'var(--brand)', fontWeight: 600 }}>Settings → Maintenance & health</a>. Machines that are switched off are not flagged for their connection.
          </div>
        </>
      )}
      {sel && <Detail m={sel} name={nm(sel.id)} onClose={() => setOpen(null)} />}
    </div>
  )
}
