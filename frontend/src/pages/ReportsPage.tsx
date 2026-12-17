import { useMemo, useState } from 'react'
import type { OeeResult, ReportRow } from '../../shared/types.ts'
import { aggregate } from '../../shared/oee.ts'
import { api } from '../lib/api.ts'
import { bandColor, csvCell, download, dur, num, pct } from '../lib/format.ts'
import { useMeta } from '../lib/meta.tsx'

type Dim = 'machine' | 'type' | 'date' | 'shift'
interface Metric { id: string; label: string; kind: 'pct' | 'num' | 'dur'; get: (o: OeeResult) => number | null }

const METRICS: Metric[] = [
  { id: 'oee', label: 'OEE', kind: 'pct', get: (o) => o.oee },
  { id: 'availability', label: 'Availability', kind: 'pct', get: (o) => o.availability },
  { id: 'performance', label: 'Performance', kind: 'pct', get: (o) => o.performance },
  { id: 'quality', label: 'Quality', kind: 'pct', get: (o) => o.quality },
  { id: 'parts', label: 'Parts made', kind: 'num', get: (o) => o.partsMade },
  { id: 'good', label: 'Good parts', kind: 'num', get: (o) => o.goodParts },
  { id: 'rejects', label: 'Rejected', kind: 'num', get: (o) => o.rejects },
  { id: 'planned', label: 'Planned time', kind: 'dur', get: (o) => o.plannedMs },
  { id: 'run', label: 'Run time (cycle start)', kind: 'dur', get: (o) => o.runMs },
  { id: 'hold', label: 'Feed hold', kind: 'dur', get: (o) => o.holdMs },
  { id: 'restart', label: 'Power-off restart time', kind: 'dur', get: (o) => o.restartMs },
  { id: 'restarts', label: 'Restarts', kind: 'num', get: (o) => o.restarts },
  { id: 'stopped', label: 'Idle / stopped', kind: 'dur', get: (o) => o.stoppedMs },
  { id: 'nodata', label: 'No data (outage)', kind: 'dur', get: (o) => o.noDataMs },
  { id: 'stops', label: 'Stops', kind: 'num', get: (o) => o.stops },
  { id: 'mtbf', label: 'MTBF', kind: 'dur', get: (o) => o.mtbfMs },
  { id: 'mttr', label: 'MTTR', kind: 'dur', get: (o) => o.mttrMs },
]
const DIMS: { id: Dim; label: string }[] = [
  { id: 'date', label: 'Date' }, { id: 'shift', label: 'Shift' }, { id: 'machine', label: 'Machine' }, { id: 'type', label: 'Machine type' },
]
const DEFAULT_METRICS = ['oee', 'availability', 'performance', 'quality', 'parts', 'run', 'stopped']
const PRESET_KEY = 'polyhose.reportPresets.v1'

interface Preset { name: string; dims: Dim[]; metrics: string[]; shifts: string[]; scope: string }
const loadPresets = (): Preset[] => { try { return JSON.parse(localStorage.getItem(PRESET_KEY) ?? '[]') } catch { return [] } }

function fmt(m: Metric, v: number | null): string {
  return m.kind === 'pct' ? pct(v) : m.kind === 'dur' ? dur(v) : num(v)
}

export function ReportsPage() {
  const { config } = useMeta()
  const today = new Date(Date.now() + config.utcOffsetMinutes * 60_000).toISOString().slice(0, 10)
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [shifts, setShifts] = useState<string[]>(config.shifts.map((s) => s.id))
  const [scope, setScope] = useState('all')
  const [dims, setDims] = useState<Dim[]>(['date', 'shift'])
  const [metrics, setMetrics] = useState<string[]>(DEFAULT_METRICS)
  const [includeInactive, setIncludeInactive] = useState(false)
  const [view, setView] = useState<'summary' | 'product'>('summary')
  const [rows, setRows] = useState<ReportRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [presets, setPresets] = useState<Preset[]>(loadPresets)
  const [presetName, setPresetName] = useState('')

  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const run = async () => {
    setBusy(true); setErr(null)
    try {
      const q = new URLSearchParams({ from, to, shifts: shifts.join(','), scope })
      setRows((await api<{ rows: ReportRow[] }>(`/report?${q}`)).rows)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); setRows(null) } finally { setBusy(false) }
  }

  const cols = METRICS.filter((m) => metrics.includes(m.id))
  const usable = useMemo(() => (rows ?? []).filter((r) => includeInactive || r.oee.noDataMs < 0.98 * (r.oee.windowEnd - r.oee.windowStart)), [rows, includeInactive])

  const table = useMemo(() => {
    const groups = new Map<string, { keys: Record<Dim, string>; list: OeeResult[] }>()
    for (const r of usable) {
      const keys: Record<Dim, string> = { machine: r.machine, type: r.type, date: r.date, shift: r.shift }
      const k = dims.map((d) => keys[d]).join('|')
      const g = groups.get(k)
      if (g) g.list.push(r.oee)
      else groups.set(k, { keys, list: [r.oee] })
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, g]) => ({ k, keys: g.keys, o: aggregate(g.list, 0, 0) }))
  }, [usable, dims])

  const products = useMemo(() => {
    const m = new Map<string, { program: string; name: string | null; parts: number; runMs: number; ideal: number | null }>()
    for (const r of usable) for (const p of r.oee.programs) {
      const c = m.get(p.program)
      if (c) { c.parts += p.parts; c.runMs += p.runMs }
      else m.set(p.program, { program: p.program, name: p.name, parts: p.parts, runMs: p.runMs, ideal: p.idealCtSec })
    }
    return [...m.values()].sort((a, b) => b.parts - a.parts)
  }, [usable])

  const exportCsv = () => {
    const head = [...dims.map((d) => DIMS.find((x) => x.id === d)!.label), ...cols.map((c) => c.label)]
    const lines = [head.map(csvCell).join(',')]
    for (const r of table) {
      lines.push([...dims.map((d) => r.keys[d]), ...cols.map((c) => { const v = c.get(r.o); return v === null ? '' : c.kind === 'pct' ? (v * 100).toFixed(2) : c.kind === 'dur' ? Math.round(v / 1000) : v })].map(csvCell).join(','))
    }
    download(`polyhose-unit4-report_${from}_${to}.csv`, lines.join('\n'))
  }

  const savePreset = () => {
    const name = presetName.trim().slice(0, 40)
    if (!name) return
    const next = [...presets.filter((p) => p.name !== name), { name, dims, metrics, shifts, scope }]
    localStorage.setItem(PRESET_KEY, JSON.stringify(next)); setPresets(next); setPresetName('')
  }
  const applyPreset = (p: Preset) => { setDims(p.dims); setMetrics(p.metrics); setShifts(p.shifts); setScope(p.scope) }

  return (
    <div className="stack">
      <div className="page-head">
        <div><div className="eyebrow">Build, run, export</div><h1>Reports</h1></div>
        <div className="row" style={{ gap: 8 }}>
          {rows && <button className="btn" onClick={exportCsv}>Export CSV</button>}
          {rows && <button className="btn" onClick={() => window.print()}>Print</button>}
        </div>
      </div>

      <section className="card pad stack no-print">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 18 }}>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="eyebrow" style={{ marginBottom: 8 }}>Period</legend>
            <div className="row"><input type="date" aria-label="From" value={from} max={today} onChange={(e) => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" aria-label="To" value={to} max={today} onChange={(e) => setTo(e.target.value)} /></div>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="eyebrow" style={{ marginBottom: 8 }}>Shifts</legend>
            <div className="row" style={{ gap: 14 }}>{config.shifts.map((s) => <label key={s.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={shifts.includes(s.id)} onChange={() => setShifts(toggle(shifts, s.id))} />{s.name}</label>)}</div>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="eyebrow" style={{ marginBottom: 8 }}>Machines</legend>
            <select aria-label="Scope" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="all">Whole plant</option><option value="CT">CT machines</option><option value="SH">SH machines</option>
              {config.lines.map((l) => <option key={l.id} value={`line:${l.id}`}>Line: {l.name}</option>)}
            </select>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="eyebrow" style={{ marginBottom: 8 }}>Group rows by</legend>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>{DIMS.map((d) => <label key={d.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={dims.includes(d.id)} onChange={() => setDims(toggle(dims, d.id))} />{d.label}</label>)}</div>
          </fieldset>
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="eyebrow" style={{ marginBottom: 8 }}>Columns</legend>
          <div className="row" style={{ gap: '8px 16px', flexWrap: 'wrap' }}>{METRICS.map((m) => <label key={m.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={metrics.includes(m.id)} onChange={() => setMetrics(toggle(metrics, m.id))} />{m.label}</label>)}</div>
        </fieldset>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, borderTop: '1px solid var(--line-2)', paddingTop: 14 }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={run} disabled={busy || !shifts.length || from > to}>{busy ? 'Running…' : 'Run report'}</button>
            <label className="row muted" style={{ gap: 6 }}><input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} />Include machines with no data</label>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {presets.length > 0 && <select aria-label="Saved reports" value="" onChange={(e) => { const p = presets.find((x) => x.name === e.target.value); if (p) applyPreset(p) }}><option value="">Saved reports…</option>{presets.map((p) => <option key={p.name}>{p.name}</option>)}</select>}
            <input placeholder="Name this layout" value={presetName} onChange={(e) => setPresetName(e.target.value)} style={{ width: 160 }} aria-label="Preset name" />
            <button className="btn" onClick={savePreset} disabled={!presetName.trim()}>Save layout</button>
          </div>
        </div>
      </section>

      {err && <div className="note err">{err}</div>}
      {busy && <div className="skeleton" style={{ height: 160 }} />}

      {rows && !busy && (
        <section className="card pad stack">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <h2 style={{ fontSize: 19 }}>{from === to ? from : `${from} → ${to}`} · {usable.length} machine-shifts</h2>
            <div className="seg no-print" role="group" aria-label="View">
              <button aria-pressed={view === 'summary'} onClick={() => setView('summary')}>Summary</button>
              <button aria-pressed={view === 'product'} onClick={() => setView('product')}>By product</button>
            </div>
          </div>
          {view === 'summary' ? (
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead><tr>{dims.map((d) => <th key={d}>{DIMS.find((x) => x.id === d)!.label}</th>)}{cols.map((c) => <th key={c.id} className="num">{c.label}</th>)}</tr></thead>
                <tbody>
                  {table.map((r) => (
                    <tr key={r.k}>
                      {dims.map((d) => <td key={d}><b>{r.keys[d]}</b></td>)}
                      {cols.map((c) => { const v = c.get(r.o); return <td key={c.id} className="num" style={c.kind === 'pct' && c.id !== 'quality' ? { color: bandColor(v), fontWeight: 600 } : undefined}>{fmt(c, v)}</td> })}
                    </tr>
                  ))}
                  {table.length === 0 && <tr><td colSpan={dims.length + cols.length} className="muted">No data for this selection.</td></tr>}
                </tbody>
              </table>
            </div>
          ) : (
            <table className="table">
              <thead><tr><th>O-number</th><th>Product</th><th className="num">Parts</th><th className="num">Run time</th><th className="num">Ideal CT</th><th className="num">Actual CT</th><th className="num">Speed</th></tr></thead>
              <tbody>
                {products.map((p) => { const act = p.parts ? p.runMs / p.parts / 1000 : null; return (
                  <tr key={p.program}><td><b>O{p.program}</b></td><td>{p.name ?? <span className="muted">—</span>}</td><td className="num">{num(p.parts)}</td><td className="num">{dur(p.runMs)}</td><td className="num">{p.ideal ? dur(p.ideal * 1000) : '—'}</td><td className="num">{act ? dur(act * 1000) : '—'}</td><td className="num">{p.ideal && act ? pct(p.ideal / act, 0) : '—'}</td></tr>
                ) })}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  )
}
