import { lazy, Suspense, useState } from 'react'
import type { LiveMachine, MachineDetail, WindowInfo } from '../../shared/types.ts'
import { PartsChart } from '../components/HourlyParts.tsx'
import { OeeHero } from '../components/OeeHero.tsx'
import { Legend, Timeline } from '../components/Timeline.tsx'
import { api, usePoll } from '../lib/api.ts'
import { bandColor, cycleClock, dur, num, pct, STATE_LABEL, time12 } from '../lib/format.ts'
import { useLive } from '../lib/live.tsx'
import { useMeta } from '../lib/meta.tsx'
import { href, selectionFrom, selectionQuery, withSelection } from '../lib/router.ts'

const MachineTwin = lazy(() => import('../twin/MachineTwin.tsx').then((m) => ({ default: m.MachineTwin })))

type Detail = MachineDetail & { window: WindowInfo }

function Reading({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div style={{ padding: '10px 12px', border: '1px solid var(--line-2)', borderRadius: 10, background: '#fbfcfb' }}>
      <div className="eyebrow" style={{ marginBottom: 6 }}>{label}</div>
      <div style={{ font: '600 20px/1 var(--font-display)' }}>{value}{unit && <span className="muted" style={{ fontSize: 12, fontWeight: 500, marginLeft: 3 }}>{unit}</span>}</div>
    </div>
  )
}

function RejectsForm({ machineId, win, current, onSaved }: { machineId: string; win: WindowInfo; current: number; onSaved: () => void }) {
  const [qty, setQty] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!win.shiftRef) return <div className="muted">Rejected parts are entered per shift. Choose Current Shift, Previous Shift, or a custom range that is exactly one shift.</div>
  const ref = win.shiftRef
  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      await api('/rejects', { method: 'POST', body: { machineId, date: ref.date, shiftId: ref.shiftId, qty: Number(qty) } })
      setMsg('Saved'); setQty(''); onSaved()
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="muted">Rejected parts for this machine and shift. Until entered, Quality is assumed 100%. Currently {current ? `${current} rejected` : 'none entered'}.</div>
      <div className="row">
        <input type="number" min={0} step={1} placeholder="Rejected qty" value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 140 }} aria-label="Rejected quantity" />
        <button className="btn primary" disabled={busy || qty === '' || !Number.isInteger(Number(qty)) || Number(qty) < 0} onClick={save}>Save</button>
        {msg && <span className="muted" role="status">{msg}</span>}
      </div>
    </div>
  )
}

export function MachinePage({ id, params }: { id: string; params: URLSearchParams }) {
  const { config, machines } = useMeta()
  const machine = machines.find((m) => m.id === id)
  const sel = selectionFrom(params)
  const q = selectionQuery({ ...sel, scope: 'all' })
  const detail = usePoll<Detail>(`/machine/${id}?${q}`, 30_000)
  const liveAll = useLive()

  if (!machine) return <div className="card pad"><h2>Machine not found</h2><a href={href('/')} className="btn">Back to overview</a></div>
  const l: LiveMachine | undefined = liveAll.data?.find((x) => x.id === id)
  const d = detail.data
  const o = d?.oee
  const st = l?.state ?? 'offline'
  const offset = config.utcOffsetMinutes
  const back = `#/?${selectionQuery(sel)}`

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <a href={back} className="muted" style={{ fontSize: 13 }}>← Overview</a>
          <div className="row" style={{ gap: 14, marginTop: 6, flexWrap: 'wrap' }}>
            <h1>{machine.name}</h1>
            <span className="chip">{machine.type === 'CT' ? 'CT · multi-machine line' : 'SH · single machine, bar to finished part'}</span>
            <span className="chip" style={{ background: 'var(--brand-50)' }}><i className={`dot ${st}`} />{STATE_LABEL[st]}</span>
          </div>
        </div>
      </div>

      {detail.error && !d && <div className="note err">Couldn't load: {detail.error} <button className="btn" onClick={detail.reload}>Retry</button></div>}
      {!d && !detail.error && <div className="skeleton" style={{ height: 240 }} />}
      {o && <OeeHero o={o} scopeLabel={machine.name} kpiHref={(k) => withSelection(`/kpi/${k}`, { ...sel, scope: `machine:${id}` })} />}

      <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1.5fr) minmax(0,1fr)' }}>
        <Suspense fallback={<div className="skeleton" style={{ height: 460 }} />}>
          <MachineTwin type={machine.type} name={machine.name} live={l} />
        </Suspense>
        <section className="card pad stack" aria-label="Live readings">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 19 }}>Live readings</h2>
            <span className="muted" style={{ fontSize: 12 }}>{l?.ageSec !== null && l?.ageSec !== undefined ? `updated ${l.ageSec}s ago` : ''}</span>
          </div>
          {(l?.alarm || l?.estop) && <div className="note err"><b>{l.estop ? 'Emergency stop' : 'Alarm active'}</b>{l.alarmText ? ` · ${l.alarmText}` : ''}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 10 }}>
            <Reading label="Program (O-no.)" value={l?.program ? `O${l.program}` : '—'} />
            <Reading label="Parts (current)" value={num(l?.parts)} unit={l?.partsTotal != null ? `/ ${num(l.partsTotal)} total` : undefined} />
            <Reading label="Spindle speed" value={num(l?.spindleSpeed)} unit="rpm" />
            <Reading label="Feed rate" value={num(l?.feedRate)} unit="mm/min" />
            <Reading label="X axis (#1) position" value={num(l?.posX, 2)} unit="mm" />
            <Reading label="Z axis (#2) position" value={num(l?.posZ, 2)} unit="mm" />
            <Reading label="X servo load" value={num(l?.loadX)} unit="%" />
            <Reading label="Z servo load" value={num(l?.loadZ)} unit="%" />
            <Reading label="Spindle load" value={num(l?.spindleLoad)} unit="%" />
            <Reading label="Cycle timer" value={cycleClock(l?.cycleTime ?? null)} unit="min:s" />
            <Reading label="Spindle motor temp" value={num(l?.tempSpindle)} unit="°C" />
            <Reading label="Mode" value={l?.mode === 1 ? 'Auto' : l?.mode == null ? '—' : String(l.mode)} />
          </div>
        </section>
      </div>

      {d && o && (
        <>
          <section className="card pad stack">
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ fontSize: 19 }}>Machine state timeline</h2>
              <span className="muted" style={{ fontSize: 13 }}>{o.stops} stops · MTBF {dur(o.mtbfMs)} · MTTR {dur(o.mttrMs)}</span>
            </div>
            {d.timeline.length > 0 ? (
              <>
                <Timeline segs={d.timeline} start={d.window.start} end={d.window.end} offset={offset} />
                <Legend kinds={['run', 'hold', 'stop', 'idle', 'alarm', 'estop', 'restart', 'nodata']} />
              </>
            ) : <div className="muted">The minute-by-minute timeline is shown for periods up to 36 hours. The totals below cover the whole period.</div>}
            <div className="row muted" style={{ gap: 22, flexWrap: 'wrap', fontSize: 13 }}>
              <span>Cycle start (run time) <b style={{ color: 'var(--ink)' }}>{dur(o.runMs)}</b></span>
              <span>Feed hold <b style={{ color: 'var(--ink)' }}>{dur(o.holdMs)}</b></span>
              <span>Idle / stopped <b style={{ color: 'var(--ink)' }}>{dur(o.stoppedMs)}</b></span>
              <span>Power-off restarts <b style={{ color: 'var(--ink)' }}>{o.restarts}</b> ({dur(o.restartMs)})</span>
              <span>No data <b style={{ color: 'var(--ink)' }}>{dur(o.noDataMs)}</b></span>
            </div>
          </section>

          <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)' }}>
            <section className="card pad stack">
              <h2 style={{ fontSize: 19 }}>Products run (by O-number)</h2>
              <table className="table">
                <thead><tr><th>O-number</th><th>Product</th><th className="num">Parts</th><th className="num">Run time</th><th className="num">Ideal CT</th><th className="num">Actual CT</th><th className="num">Speed</th><th className="num">Cycles</th></tr></thead>
                <tbody>
                  {o.programs.map((p) => (
                    <tr key={p.program}>
                      <td><b>O{p.program}</b></td>
                      <td>{p.name ?? <span className="muted">—</span>}</td>
                      <td className="num">{num(p.parts)}</td>
                      <td className="num">{dur(p.runMs)}</td>
                      <td className="num">{p.idealCtSec ? <>{dur(p.idealCtSec * 1000)} <span className={`src ${p.idealSource}`} title={p.idealSource === 'standard' ? 'Standard cycle time from Settings' : 'Provisional: fastest cycle observed. Set the standard in Settings.'}>{p.idealSource === 'standard' ? 'std' : 'best'}</span></> : <a href={href('/settings', { tab: 'cycle' })} style={{ color: 'var(--brand)' }}>set</a>}</td>
                      <td className="num">{p.actualCtSec ? dur(p.actualCtSec * 1000) : '—'}</td>
                      <td className="num">{p.idealCtSec && p.actualCtSec ? pct(Math.min(1, p.idealCtSec / p.actualCtSec), 0) : '—'}</td>
                      <td className="num">{p.fullCycles}{p.shortCycles > 0 && <span className="muted"> + {p.shortCycles} short</span>}</td>
                    </tr>
                  ))}
                  {o.programs.length === 0 && <tr><td colSpan={8} className="muted">No program data in this period.</td></tr>}
                </tbody>
              </table>
              <div className="muted" style={{ fontSize: 12.5 }}>
                Actual cycle = the machine's own cycle timer (D20) at the end of each part, so it excludes load/unload time{o.cycleMethod === 'interval' ? '. This machine’s timer is unreliable, so cycle-run time between consecutive parts is used instead' : ''}. Short cycles (under 70% of normal) are partial runs, for example finishing an interrupted part after a restart.
              </div>
            </section>
            <div className="stack">
              <section className="card pad stack">
                <h2 style={{ fontSize: 19 }}>Parts made</h2>
                <PartsChart data={d.partBuckets} bucketMs={d.bucketMs} offset={offset} />
              </section>
              <section className="card pad stack">
                <h2 style={{ fontSize: 19 }}>Rejected parts</h2>
                <RejectsForm machineId={id} win={d.window} current={o.rejects} onSaved={detail.reload} />
              </section>
            </div>
          </div>

          {d.batches.length > 0 && (
            <section className="card pad stack">
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <h2 style={{ fontSize: 19 }}>Batches</h2>
                <span className="muted" style={{ fontSize: 13 }}>Split wherever the operator reset the batch counter (D39)</span>
              </div>
              <table className="table">
                <thead><tr><th>Batch window</th><th>Product</th><th className="num">Parts</th><th className="num">Availability</th><th className="num">Performance</th><th className="num">Quality</th><th className="num">OEE</th></tr></thead>
                <tbody>
                  {[...d.batches].reverse().map((b) => (
                    <tr key={b.start}>
                      <td>{time12(b.start, offset)} – {time12(b.end, offset)} <span className="muted">({dur(b.end - b.start)})</span></td>
                      <td>{b.program ? <b>O{b.program}</b> : '—'}</td>
                      <td className="num">{num(b.parts)}</td>
                      <td className="num">{pct(b.oee.availability, 0)}</td>
                      <td className="num">{pct(b.oee.performance, 0)}</td>
                      <td className="num">{pct(b.oee.quality, 0)}</td>
                      <td className="num"><b style={{ color: bandColor(b.oee.oee) }}>{pct(b.oee.oee, 0)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </div>
  )
}
