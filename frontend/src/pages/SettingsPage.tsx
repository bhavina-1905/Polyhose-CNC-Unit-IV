import { useEffect, useMemo, useState } from 'react'
import type { AppConfig, IdealCycle, OeeResult } from '../../shared/types.ts'
import { api, usePoll } from '../lib/api.ts'
import { dur, num } from '../lib/format.ts'
import { useMeta } from '../lib/meta.tsx'
import { href, useRoute } from '../lib/router.ts'

const TABS = [
  { id: 'cycle', label: 'Ideal cycle times' },
  { id: 'shifts', label: 'Shifts & breaks' },
  { id: 'loss', label: 'Loss codes' },
  { id: 'lines', label: 'Lines' },
  { id: 'maint', label: 'Maintenance & health' },
  { id: 'data', label: 'Data rules' },
]

function StoreInfo() {
  const st = usePoll<{ rows: number; machines: number; from: number | null; to: number | null; warmHours: number }>('/store', 0)
  const { config } = useMeta()
  const d = st.data
  const fmt = (ms: number | null) => (ms === null ? '—' : new Date(ms + config.utcOffsetMinutes * 60_000).toISOString().slice(0, 16).replace('T', ' '))
  return (
    <div className="note" style={{ background: '#eef7f0', borderColor: '#cfe6d6', color: '#245c38' }}>
      <b>Stored history (makes screens open fast).</b> {d ? <>{num(d.rows)} machine-hours for {d.machines} machines, {fmt(d.from)} to {fmt(d.to)}. While the app is in use, the last {d.warmHours} hours are kept ready automatically. Older periods are built the first time you open them, then saved.</> : 'Loading…'}
    </div>
  )
}

export function SettingsPage({ onSaved }: { onSaved: () => void }) {
  const { config: saved, machines } = useMeta()
  const saved_ = saved
  const route = useRoute()
  const tab = route.params.get('tab') ?? 'cycle'
  const [cfg, setCfg] = useState<AppConfig>(saved)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [paste, setPaste] = useState('')
  const seen = usePoll<{ total: OeeResult }>('/oee?shift=day&scope=all', 0)
  useEffect(() => setCfg(saved), [saved])
  const dirty = useMemo(() => JSON.stringify(cfg) !== JSON.stringify(saved), [cfg, saved])

  const save = async () => {
    setBusy(true); setMsg(null)
    try { await api('/config', { method: 'PUT', body: cfg }); setMsg({ ok: true, text: 'Saved. OEE figures now use these settings.' }); onSaved() }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Save failed' }) } finally { setBusy(false) }
  }

  const ct = Object.entries(cfg.idealCycleTimes).sort((a, b) => Number(a[0]) - Number(b[0]))
  const setCt = (key: string, v: IdealCycle | null, newKey?: string) => {
    const next = { ...cfg.idealCycleTimes }
    delete next[key]
    if (v) next[newKey ?? key] = v
    setCfg({ ...cfg, idealCycleTimes: next })
  }
  const importPaste = () => {
    const next = { ...cfg.idealCycleTimes }
    for (const line of paste.split('\n')) {
      const [prog, sec, ...name] = line.split(/[\t,;]/).map((s) => s.trim())
      if (/^\d+$/.test(prog ?? '') && Number(sec) > 0) next[prog] = { ctSec: Number(sec), ...(name.join(' ') ? { name: name.join(' ') } : {}) }
    }
    setCfg({ ...cfg, idealCycleTimes: next }); setPaste('')
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div><div className="eyebrow">Client-confirmed inputs</div><h1>Settings</h1></div>
        <div className="row" style={{ gap: 10 }}>
          {msg && <span role="status" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)', fontWeight: 500 }}>{msg.text}</span>}
          <button className="btn" disabled={!dirty || busy} onClick={() => setCfg(saved)}>Discard</button>
          <button className="btn primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
      <div className="seg" role="tablist" style={{ alignSelf: 'start', flexWrap: 'wrap' }}>
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} aria-pressed={tab === t.id} onClick={() => { window.location.hash = href('/settings', { tab: t.id }).slice(1) }}>{t.label}</button>)}
      </div>

      {tab === 'cycle' && (
        <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1.5fr) minmax(0,1fr)' }}>
          <section className="card pad stack">
            <h2 style={{ fontSize: 19 }}>Standard cycle time per product</h2>
            <p className="muted" style={{ margin: 0 }}>Key = Running Program Number (O-number). Performance = ideal cycle time × parts ÷ run time. <b>Until a standard is entered here, the fastest full cycle observed for that program is used</b> (marked “best”, provisional). The short-cycle column is optional: it is the standard for a partial run, for example finishing an interrupted part after a restart.</p>
            <table className="table">
              <thead><tr><th>O-number</th><th>Product name</th><th className="num">Full cycle (s)</th><th className="num">Short cycle (s)</th><th /></tr></thead>
              <tbody>
                {ct.map(([k, v]) => (
                  <tr key={k}>
                    <td><input aria-label="O-number" value={k} inputMode="numeric" style={{ width: 90 }} onChange={(e) => setCt(k, v, e.target.value.replace(/\D/g, ''))} /></td>
                    <td><input aria-label="Product name" value={v.name ?? ''} style={{ width: '100%' }} onChange={(e) => setCt(k, { ...v, name: e.target.value })} /></td>
                    <td className="num"><input aria-label="Ideal cycle time in seconds" type="number" min={1} value={v.ctSec} style={{ width: 110, textAlign: 'right' }} onChange={(e) => setCt(k, { ...v, ctSec: Number(e.target.value) })} /></td>
                    <td className="num"><input aria-label="Short cycle time in seconds" type="number" min={1} placeholder="optional" value={v.shortSec ?? ''} style={{ width: 100, textAlign: 'right' }} onChange={(e) => setCt(k, { ...v, shortSec: e.target.value === '' ? undefined : Number(e.target.value) })} /></td>
                    <td className="num"><button className="btn ghost" aria-label={`Remove O${k}`} onClick={() => setCt(k, null)}>✕</button></td>
                  </tr>
                ))}
                {ct.length === 0 && <tr><td colSpan={5} className="muted">No standards yet: the fastest observed cycle is used as a provisional ideal. Add the process-sheet times below or paste from Excel.</td></tr>}
              </tbody>
            </table>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn" onClick={() => { let n = 1; while (cfg.idealCycleTimes[String(n)]) n++; setCt('', { ctSec: 60 }, String(n)) }}>+ Add product</button>
            </div>
            <label className="stack" style={{ gap: 6 }}>
              <span className="eyebrow">Paste from Excel (O-number, seconds, name)</span>
              <textarea rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'7896\t1200\tHose ferrule 12mm'} style={{ font: 'inherit', border: '1px solid var(--line)', borderRadius: 9, padding: 8 }} />
              <div><button className="btn" onClick={importPaste} disabled={!paste.trim()}>Import rows</button></div>
            </label>
          </section>
          <section className="card pad stack">
            <h2 style={{ fontSize: 19 }}>Seen on the floor today</h2>
            <p className="muted" style={{ margin: 0 }}>Cycle times come from the machine’s own cycle timer (D20), so load–unload is excluded. “Best” is the fastest full cycle seen. Only use it as a standard if that cycle was normal.</p>
            {!seen.data && !seen.error && <div className="skeleton" style={{ height: 120 }} />}
            <table className="table">
              <tbody>
                {seen.data?.total.programs.filter((p) => p.program !== '—' && p.parts > 0).slice(0, 14).map((p) => {
                  const best = p.bestCtSec ?? p.idealCtSec
                  return (
                  <tr key={p.program}>
                    <td><b>O{p.program}</b><div className="muted" style={{ fontSize: 12 }}>{num(p.parts)} parts · best {best ? dur(best * 1000) : '—'} · average {p.actualCtSec ? dur(p.actualCtSec * 1000) : '—'}{p.shortCycles > 0 ? ` · ${p.shortCycles} short` : ''}</div></td>
                    <td className="num">{cfg.idealCycleTimes[p.program] ? <span className="chip">set</span> : best ? <button className="btn" onClick={() => setCt('', { ctSec: Math.round(best) }, p.program)}>Use {Math.round(best)}s</button> : null}</td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {tab === 'shifts' && (
        <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
          <section className="card pad stack">
            <h2 style={{ fontSize: 19 }}>Shifts</h2>
            {cfg.shifts.map((s, i) => (
              <div key={s.id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input aria-label="Shift name" value={s.name} style={{ width: 130 }} onChange={(e) => setCfg({ ...cfg, shifts: cfg.shifts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input aria-label="Start" type="time" value={s.start} onChange={(e) => setCfg({ ...cfg, shifts: cfg.shifts.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                <span className="muted">to</span>
                <input aria-label="End" type="time" value={s.end} onChange={(e) => setCfg({ ...cfg, shifts: cfg.shifts.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
              </div>
            ))}
            <div className="muted" style={{ fontSize: 12.5 }}>Times are plant time (IST). A shift that ends before it starts runs overnight (Shift C).</div>
          </section>
          <section className="card pad stack">
            <h2 style={{ fontSize: 19 }}>Planned breaks</h2>
            <p className="muted" style={{ margin: 0 }}>Planned production time = shift time − breaks. Break time never counts as downtime.</p>
            {cfg.breaks.map((b, i) => (
              <div key={b.id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input aria-label="Break name" value={b.name} style={{ width: 130 }} onChange={(e) => setCfg({ ...cfg, breaks: cfg.breaks.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input aria-label="Break start" type="time" value={b.start} onChange={(e) => setCfg({ ...cfg, breaks: cfg.breaks.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                <span className="muted">to</span>
                <input aria-label="Break end" type="time" value={b.end} onChange={(e) => setCfg({ ...cfg, breaks: cfg.breaks.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                <button className="btn ghost" aria-label="Remove break" onClick={() => setCfg({ ...cfg, breaks: cfg.breaks.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}
            <div><button className="btn" onClick={() => setCfg({ ...cfg, breaks: [...cfg.breaks, { id: `b${Date.now()}`, name: 'Break', start: '10:00', end: '10:15' }] })}>+ Add break</button></div>
          </section>
        </div>
      )}

      {tab === 'loss' && (
        <section className="card pad stack">
          <h2 style={{ fontSize: 19 }}>16 losses → fault codes</h2>
          <div className="note">Default list is the standard TPM “16 major losses”. Replace it with Polyhose’s own fault-code table and tell us which IOsense sensor carries the active code, then downtime is attributed to these reasons automatically.</div>
          <label className="row" style={{ gap: 10 }}><span className="eyebrow">Loss-code sensor</span><input placeholder="e.g. D120 (not set)" value={cfg.lossCodeSensor ?? ''} style={{ width: 160 }} onChange={(e) => setCfg({ ...cfg, lossCodeSensor: e.target.value.trim() ? e.target.value.trim().toUpperCase() : null })} /></label>
          <table className="table">
            <thead><tr><th style={{ width: 80 }}>Code</th><th>Loss</th><th style={{ width: 170 }}>Category</th></tr></thead>
            <tbody>
              {cfg.lossCodes.map((l, i) => (
                <tr key={i}>
                  <td><input aria-label="Code" type="number" value={l.code} style={{ width: 70 }} onChange={(e) => setCfg({ ...cfg, lossCodes: cfg.lossCodes.map((x, j) => (j === i ? { ...x, code: Number(e.target.value) } : x)) })} /></td>
                  <td><input aria-label="Loss name" value={l.name} style={{ width: '100%' }} onChange={(e) => setCfg({ ...cfg, lossCodes: cfg.lossCodes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></td>
                  <td><select aria-label="Category" value={l.category} onChange={(e) => setCfg({ ...cfg, lossCodes: cfg.lossCodes.map((x, j) => (j === i ? { ...x, category: e.target.value as AppConfig['lossCodes'][number]['category'] } : x)) })}><option value="availability">Availability</option><option value="performance">Performance</option><option value="quality">Quality</option></select></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'lines' && (
        <section className="card pad stack">
          <h2 style={{ fontSize: 19 }}>Production lines (CT)</h2>
          <p className="muted" style={{ margin: 0 }}>CT products need several machines in sequence. Group them into a line to get line-level OEE (time- and count-weighted across its machines). Enter machine numbers like <code>CT-003, CT-004</code>.</p>
          {cfg.lines.map((l, i) => {
            const text = l.machines.map((id) => id.replace('PIPLF_', '').replace('_', '-')).join(', ')
            return (
              <div key={l.id} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'start' }}>
                <input aria-label="Line name" value={l.name} style={{ width: 160 }} onChange={(e) => setCfg({ ...cfg, lines: cfg.lines.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input aria-label="Machines in line" defaultValue={text} key={text} className="grow" placeholder="CT-003, CT-004, CT-005"
                  onBlur={(e) => {
                    const ids = e.target.value.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean).map((s) => `PIPLF_${s.replace('-', '_')}`).filter((id) => machines.some((m) => m.id === id))
                    setCfg({ ...cfg, lines: cfg.lines.map((x, j) => (j === i ? { ...x, machines: ids } : x)) })
                  }} />
                <button className="btn ghost" aria-label="Remove line" onClick={() => setCfg({ ...cfg, lines: cfg.lines.filter((_, j) => j !== i) })}>✕</button>
              </div>
            )
          })}
          <div><button className="btn" onClick={() => setCfg({ ...cfg, lines: [...cfg.lines, { id: `l${Date.now().toString(36)}`, name: `Line ${cfg.lines.length + 1}`, machines: [] }] })}>+ Add line</button></div>
        </section>
      )}

      {tab === 'maint' && (
        <div className="stack">
          <section className="card pad stack">
            <h2 style={{ fontSize: 19 }}>Service intervals</h2>
            <p className="muted" style={{ margin: 0 }}>Each task counts machine hours from the machine’s own hour meter (cutting, operating or power-on time). Press “Mark serviced now” when the work is done: the current meter readings become the starting point.</p>
            <table className="table">
              <thead><tr><th>Task</th><th>Machines</th><th>Counts</th><th className="num">Every (hours)</th><th>Last serviced</th><th /></tr></thead>
              <tbody>
                {cfg.maintenance.map((t, i) => {
                  const saved = saved_.maintenance.find((x) => x.id === t.id)
                  const set = (patch: Partial<typeof t>) => setCfg({ ...cfg, maintenance: cfg.maintenance.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
                  return (
                    <tr key={t.id}>
                      <td><input aria-label="Task name" value={t.name} onChange={(e) => set({ name: e.target.value })} style={{ width: '100%' }} /></td>
                      <td><select aria-label="Machines" value={t.scope} onChange={(e) => set({ scope: e.target.value as typeof t.scope })}><option value="all">All</option><option value="CT">CT</option><option value="SH">SH</option></select></td>
                      <td><select aria-label="Hour meter" value={t.counter} onChange={(e) => set({ counter: e.target.value as typeof t.counter })}><option value="cutting">Cutting time</option><option value="operating">Operating time</option><option value="power">Power-on time</option></select></td>
                      <td className="num"><input aria-label="Interval in hours" type="number" min={1} value={t.everyHours} onChange={(e) => set({ everyHours: Number(e.target.value) })} style={{ width: 100, textAlign: 'right' }} /></td>
                      <td className="muted">{saved?.servicedAt ? new Date(saved.servicedAt + saved_.utcOffsetMinutes * 60_000).toISOString().slice(0, 16).replace('T', ' ') : 'never'}{saved?.servicedAt ? ` · ${Object.keys(saved.baselines).length} machines` : ''}</td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn" disabled={!saved || dirty} title={!saved || dirty ? 'Save the task first' : 'Record the current hour-meter readings as service done'} onClick={async () => {
                          setMsg(null)
                          try { const r = await api<{ machines: number }>('/maintenance/service', { method: 'POST', body: { taskId: t.id } }); setMsg({ ok: true, text: `Recorded for ${r.machines} machines.` }); onSaved() }
                          catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' }) }
                        }}>Mark serviced now</button>
                        <button className="btn ghost" aria-label="Remove task" onClick={() => setCfg({ ...cfg, maintenance: cfg.maintenance.filter((_, j) => j !== i) })}>✕</button>
                      </td>
                    </tr>
                  )
                })}
                {cfg.maintenance.length === 0 && <tr><td colSpan={6} className="muted">No tasks yet. Examples: spindle lubrication every 500 cutting hours, coolant change every 2000 operating hours.</td></tr>}
              </tbody>
            </table>
            <div><button className="btn" onClick={() => setCfg({ ...cfg, maintenance: [...cfg.maintenance, { id: `m${Date.now().toString(36)}`, name: 'New task', scope: 'all', counter: 'cutting', everyHours: 500, servicedAt: null, baselines: {} }] })}>+ Add task</button></div>
          </section>
          <section className="card pad stack" style={{ maxWidth: 720 }}>
            <h2 style={{ fontSize: 19 }}>Fixed limits (optional)</h2>
            <p className="muted" style={{ margin: 0 }}>Trends are always checked against each machine’s own history. Add fixed limits if the machine maker gives them; leave empty to skip.</p>
            <label className="row" style={{ gap: 10 }}>Motor temperature warning <input aria-label="Temperature warning" type="number" min={1} placeholder="e.g. 70" value={cfg.health.tempWarnC ?? ''} style={{ width: 90 }} onChange={(e) => setCfg({ ...cfg, health: { ...cfg.health, tempWarnC: e.target.value === '' ? null : Number(e.target.value) } })} /> °C</label>
            <label className="row" style={{ gap: 10 }}>Motor temperature critical <input aria-label="Temperature critical" type="number" min={1} placeholder="e.g. 85" value={cfg.health.tempCritC ?? ''} style={{ width: 90 }} onChange={(e) => setCfg({ ...cfg, health: { ...cfg.health, tempCritC: e.target.value === '' ? null : Number(e.target.value) } })} /> °C</label>
            <label className="row" style={{ gap: 10 }}>Flag a machine when the same alarm repeats <input aria-label="Repeat alarm count" type="number" min={2} value={cfg.health.repeatAlarmN} style={{ width: 80 }} onChange={(e) => setCfg({ ...cfg, health: { ...cfg.health, repeatAlarmN: Number(e.target.value) } })} /> times in 24 h (needs attention at 4× that)</label>
            <label className="row" style={{ gap: 10 }}>Spindle load warning (3 h average) <input aria-label="Load warning" type="number" min={1} placeholder="e.g. 80" value={cfg.health.loadWarnPct ?? ''} style={{ width: 90 }} onChange={(e) => setCfg({ ...cfg, health: { ...cfg.health, loadWarnPct: e.target.value === '' ? null : Number(e.target.value) } })} /> %</label>
          </section>
        </div>
      )}

      {tab === 'data' && (
        <section className="card pad stack" style={{ maxWidth: 640 }}>
          <StoreInfo />
          <h2 style={{ fontSize: 19 }}>Power outage & data gaps</h2>
          <p className="muted" style={{ margin: 0 }}>When a machine stops sending data (power outage), the gap is shown as “No data”.</p>
          <label className="row" style={{ gap: 10 }}>Treat a silence longer than <input type="number" min={10} max={3600} value={cfg.gapSeconds} style={{ width: 90 }} onChange={(e) => setCfg({ ...cfg, gapSeconds: Number(e.target.value) })} /> seconds as an outage</label>
          <label className="row" style={{ gap: 10 }}><input type="checkbox" checked={cfg.excludeOutageFromPlanned} onChange={(e) => setCfg({ ...cfg, excludeOutageFromPlanned: e.target.checked })} />Remove outage time from planned production time (otherwise it counts against Availability)</label>
        </section>
      )}
    </div>
  )
}
