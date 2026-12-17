import type { ReactNode } from 'react'
import type { OeeResult } from '../../shared/types.ts'
import { KPI_ICON } from '../components/Icons.tsx'
import { usePoll } from '../lib/api.ts'
import { bandColor, dur, num, pct } from '../lib/format.ts'
import { useMeta } from '../lib/meta.tsx'
import { href, selectionFrom, selectionQuery, withSelection } from '../lib/router.ts'

type Kpi = 'availability' | 'performance' | 'quality'
const KPIS: Kpi[] = ['availability', 'performance', 'quality']
const TITLE: Record<Kpi, string> = { availability: 'Availability', performance: 'Performance', quality: 'Quality' }
const TARGET = 0.85

interface OeeResp {
  window: { start: number; end: number; live: boolean; sampleSec: number }
  total: OeeResult
  machines: { id: string; oee: OeeResult; inactive: boolean }[]
  groups: { id: string; name: string; oee: OeeResult }[]
  inactiveCount: number
}

function Step({ n, title, value, children }: { n: number; title: string; value: string; children?: ReactNode }) {
  return (
    <li className="kstep">
      <span className="kn">{n}</span>
      <div className="grow">
        <div className="row" style={{ justifyContent: 'space-between', gap: 12 }}><b>{title}</b><span className="mono" style={{ fontWeight: 700 }}>{value}</span></div>
        {children && <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>{children}</div>}
      </div>
    </li>
  )
}

function Cause({ label, ms, base, color, note }: { label: string; ms: number; base: number; color: string; note?: string }) {
  const share = base > 0 ? ms / base : 0
  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', gap: 12, marginBottom: 4 }}>
        <span style={{ fontWeight: 500 }}>{label}{note && <span className="muted" style={{ fontWeight: 400 }}> · {note}</span>}</span>
        <span className="mono muted" style={{ whiteSpace: 'nowrap' }}>{dur(ms)} · <b style={{ color: 'var(--ink)' }}>−{(share * 100).toFixed(1)} pts</b></span>
      </div>
      <div style={{ height: 8, borderRadius: 5, background: 'var(--line-2)', overflow: 'hidden' }}><div style={{ width: `${Math.min(100, share * 100 * 2.5)}%`, height: '100%', background: color, borderRadius: 5 }} /></div>
    </div>
  )
}

export function KpiPage({ kpi, params }: { kpi: string; params: URLSearchParams }) {
  const { machines, config } = useMeta()
  const sel = selectionFrom(params)
  const resp = usePoll<OeeResp>(`/oee?${selectionQuery(sel)}`, 30_000)
  const k = (KPIS.includes(kpi as Kpi) ? kpi : 'availability') as Kpi
  const Icon = KPI_ICON[k]
  const o = resp.data?.total
  const nameOf = (id: string) => machines.find((m) => m.id === id)?.name ?? id
  const single = sel.scope.startsWith('machine:')
  const scopeLabel = single ? nameOf(sel.scope.slice(8)) : sel.scope === 'all' ? 'All machines' : sel.scope.startsWith('line:') ? config.lines.find((l) => `line:${l.id}` === sel.scope)?.name ?? 'Line' : `${sel.scope} machines`
  const value = !o ? null : k === 'availability' ? o.availability : k === 'performance' ? o.performance : o.quality
  const back = single ? withSelection(`/machine/${sel.scope.slice(8)}`, { ...sel, scope: 'all' }) : withSelection('/', sel)
  const active = (resp.data?.machines ?? []).filter((m) => !m.inactive)
  const metric = (r: OeeResult): number | null => (k === 'availability' ? r.availability : k === 'performance' ? r.performance : r.quality)

  const ranked = active.filter((m) => metric(m.oee) !== null).sort((a, b) => metric(a.oee)! - metric(b.oee)!)
  const worst = ranked.slice(0, 10)
  const gap = value === null ? null : TARGET - value

  return (
    <div className="stack">
      <div className="page-head compact">
        <div>
          <a href={back} className="muted" style={{ fontSize: 13 }}>← {single ? scopeLabel : 'Overview'}</a>
          <h1 style={{ marginTop: 4 }}>How {TITLE[k].toLowerCase()} is calculated</h1>
        </div>
        <div className="seg" role="tablist" aria-label="KPI">
          {KPIS.map((x) => { const I = KPI_ICON[x]; return (
            <a key={x} role="tab" aria-selected={x === k} href={withSelection(`/kpi/${x}`, sel)} className={`segtab ${x === k ? 'on' : ''}`}><I size={16} /> {TITLE[x]}</a>
          ) })}
        </div>
      </div>

      {resp.error && !o && <div className="note err">Couldn't load: {resp.error} <button className="btn" onClick={resp.reload}>Retry</button></div>}
      {!o && !resp.error && <div className="skeleton" style={{ height: 300 }} />}

      {o && (
        <>
          <section className="card pad kpi-hero">
            <span className="tile-icon big"><Icon size={30} /></span>
            <div>
              <div className="eyebrow">{TITLE[k]} · {scopeLabel}{!single && ` · ${o.machines} machines`}</div>
              <div style={{ font: '700 56px/1 var(--font-display)', letterSpacing: '-0.03em', marginTop: 6, color: value === null ? 'var(--muted)' : 'var(--ink)' }}>
                {value === null ? '—' : (value * 100).toFixed(1)}{value !== null && <span style={{ fontSize: 24, color: 'var(--muted)' }}>%</span>}
              </div>
            </div>
            <div className="grow" style={{ minWidth: 220 }}>
              <div className="gauge"><div className="fill" style={{ width: `${(value ?? 0) * 100}%`, background: bandColor(value) }} /><div className="mark" title="World-class target 85%" /></div>
              <div className="row muted" style={{ justifyContent: 'space-between', fontSize: 12.5, marginTop: 6 }}><span>0%</span><span>World-class 85%</span><span>100%</span></div>
              <div style={{ marginTop: 10, fontWeight: 500 }}>
                {value === null ? 'Not enough information to calculate this yet.'
                  : gap! <= 0 ? 'At or above the 85% world-class benchmark.'
                  : <>{(gap! * 100).toFixed(1)} points below the 85% world-class benchmark.</>}
              </div>
            </div>
          </section>

          <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
            <section className="card pad stack">
              <h2 style={{ fontSize: 20 }}>How it’s calculated</h2>
              {k === 'availability' && (
                <>
                  <p className="muted" style={{ margin: 0 }}>Availability = <b>run time ÷ planned production time</b>. A machine counts as running <b>only when Run State (D0) = 3</b>, cycle start. Feed hold, idle, stop, e-stop, restarts and offline time are all downtime.</p>
                  <ol className="ksteps">
                    <Step n={1} title="Planned production time" value={dur(o.plannedMs)}>The full period. Planned breaks and shift changes are deducted once their times are set in Settings{o.noDataMs > 0 && '. Power-outage time stays in, so it counts against availability'}.</Step>
                    <Step n={2} title="Run time (D0 = 3)" value={dur(o.runMs)}>Seconds in cycle start. Not counted: feed hold {dur(o.holdMs)}, idle / stopped {dur(o.stoppedMs)}, restarts {dur(o.restartMs)}, no data {dur(o.noDataMs)}.</Step>
                    <Step n={3} title="Availability" value={pct(o.availability)}>{dur(o.runMs)} ÷ {dur(o.plannedMs)}</Step>
                  </ol>
                </>
              )}
              {k === 'performance' && (
                <>
                  <p className="muted" style={{ margin: 0 }}>Performance = <b>(ideal cycle time × parts made) ÷ run time</b>. Parts are every +1 step of the total part counter (D40, which never resets). The ideal time is set per product (O-number) and cycle type, then everything is added up as <b>times, not percentages</b>.</p>
                  <ol className="ksteps">
                    <Step n={1} title="Ideal time for the parts made" value={dur(o.idealMs)}>Σ (ideal cycle time × parts) over {num(o.knownParts)} of {num(o.partsMade)} parts. Cycles seen: {o.fullCycles} full{o.shortCycles > 0 && `, ${o.shortCycles} short (partial)`}.</Step>
                    <Step n={2} title="Run time on those products" value={dur(o.knownRunMs)}>Seconds in cycle start (D0 = 3) while those products were loaded.</Step>
                    <Step n={3} title="Performance" value={pct(o.performance)}>{dur(o.idealMs)} ÷ {dur(o.knownRunMs)}{o.performanceRaw !== null && o.performanceRaw > 1 && ` = ${pct(o.performanceRaw)}, capped at 100%`}</Step>
                  </ol>
                  {o.performanceProvisional && <div className="note"><b>Provisional.</b> Until standard times are set, the ideal for each product is the <b>fastest full cycle observed</b>. That makes Performance look good by construction and hides a product that is always slow. Replace it with the process-sheet time: <a href={href('/settings', { tab: 'cycle' })} style={{ color: 'var(--brand)', fontWeight: 600 }}>Set standards →</a></div>}
                  <div className="muted" style={{ fontSize: 12.5 }}>Cycle time per part = the CNC cycle timer (D20), which resets at cycle start and holds its final value at the end, so load–unload is excluded{o.cycleMethod === 'interval' ? '. Some machines have an unreliable timer; for those the cycle-run time between consecutive parts is used' : ''}. A cycle under 70% of normal length is a short (partial) cycle.</div>
                  {o.performance === null && <div className="note">No product has an ideal cycle time yet, so Performance can’t be calculated. <a href={href('/settings', { tab: 'cycle' })} style={{ color: 'var(--brand)', fontWeight: 600 }}>Set ideal cycle times →</a></div>}
                  {o.performance !== null && o.knownParts < o.partsMade && <div className="note">{num(o.partsMade - o.knownParts)} of {num(o.partsMade)} parts are left out because their products have no ideal cycle time. <a href={href('/settings', { tab: 'cycle' })} style={{ color: 'var(--brand)', fontWeight: 600 }}>Add them →</a></div>}
                </>
              )}
              {k === 'quality' && (
                <>
                  <p className="muted" style={{ margin: 0 }}>Quality = <b>good parts ÷ total parts</b>. Rejected parts are entered by the operator, QC or MES.</p>
                  <ol className="ksteps">
                    <Step n={1} title="Total parts made" value={num(o.partsMade)}>Counted from the machine’s part counter.</Step>
                    <Step n={2} title="Rejected parts" value={num(o.rejects)}>{o.qualityAssumed ? 'None entered yet.' : 'Entered per machine and shift.'}</Step>
                    <Step n={3} title="Good parts" value={num(o.goodParts)}>{num(o.partsMade)} − {num(o.rejects)}</Step>
                    <Step n={4} title="Quality" value={pct(o.quality)}>{num(o.goodParts)} ÷ {num(o.partsMade)}</Step>
                  </ol>
                  {o.qualityAssumed && <div className="note">Quality is <b>assumed 100%</b> because no rejected parts have been entered. Enter them on a machine’s page (per shift), or connect QC / MES, for a real figure.</div>}
                </>
              )}
              {resp.data!.window.sampleSec > 30 && <div className="note">Long period: data is sampled every {Math.round(resp.data!.window.sampleSec / 60)} min, so these figures are estimates.</div>}
            </section>

            <section className="card pad stack">
              <h2 style={{ fontSize: 20 }}>What’s pulling it down</h2>
              {k === 'availability' && (() => {
                const rows = o.losses.filter((l) => l.category === 'availability')
                const lost = o.plannedMs - o.runMs
                const top = rows[0]
                return (
                  <>
                    <p style={{ margin: 0 }}>
                      <b>{dur(Math.max(0, lost))}</b> of planned time was not running ({pct(o.plannedMs ? Math.max(0, lost) / o.plannedMs : null)} of the period).
                      {top && <> The biggest cause is <b>{top.label.toLowerCase()}</b>: {dur(top.ms)}, which costs {((top.ms / o.plannedMs) * 100).toFixed(1)} points.</>}
                    </p>
                    <div className="stack" style={{ gap: 12 }}>
                      {rows.slice(0, 8).map((l) => <Cause key={l.key} label={l.label} ms={l.ms} base={o.plannedMs} color="var(--brand-500)" />)}
                      {rows.length === 0 && <div className="muted">No downtime in this period.</div>}
                    </div>
                    {rows.some((l) => l.key === 'idle') && <div className="note">“Idle / reset” is time with the machine switched on but not in a cycle (D0 = 0): load–unload between parts, waiting for material or an operator. Capture the 16 loss codes to turn it into real reasons: <a href={href('/settings', { tab: 'loss' })} style={{ color: 'var(--brand)', fontWeight: 600 }}>Loss codes →</a></div>}
                  </>
                )
              })()}
              {k === 'performance' && (() => {
                const lostMs = Math.max(0, o.knownRunMs - o.idealMs)
                const slow = Math.min(lostMs, o.slowMs)
                const other = Math.max(0, lostMs - slow)
                return o.performance === null ? <div className="muted">Once ideal cycle times are set, this shows where run time is lost against the standard.</div> : (
                  <>
                    <p style={{ margin: 0 }}><b>{dur(lostMs)}</b> of run time was spent beyond the ideal cycle time ({pct(o.knownRunMs ? lostMs / o.knownRunMs : null)} of run time).</p>
                    <div className="stack" style={{ gap: 12 }}>
                      <Cause label="Slow cycles (cycle time above ideal)" ms={slow} base={o.knownRunMs} color="var(--brand-500)" />
                      <Cause label="Partial / unfinished cycles" ms={other} base={o.knownRunMs} color="var(--opt)" note="run time that did not end in a part" />
                    </div>
                  </>
                )
              })()}
              {k === 'quality' && (
                o.rejects > 0 ? (
                  <>
                    <p style={{ margin: 0 }}><b>{num(o.rejects)}</b> of {num(o.partsMade)} parts were rejected ({pct(o.partsMade ? o.rejects / o.partsMade : null, 2)}).</p>
                    <div className="stack" style={{ gap: 12 }}>
                      {active.filter((m) => m.oee.rejects > 0).sort((a, b) => b.oee.rejects - a.oee.rejects).slice(0, 8).map((m) => (
                        <Cause key={m.id} label={nameOf(m.id)} ms={m.oee.rejects * 60_000} base={Math.max(1, o.partsMade) * 60_000} color="var(--alarm)" note={`${m.oee.rejects} rejected`} />
                      ))}
                    </div>
                  </>
                ) : <div className="muted">Nothing is pulling quality down in the data, because no rejected parts have been recorded. That is different from zero defects. Entering rejects will make this meaningful.</div>
              )}
            </section>
          </div>

          {k === 'performance' && o.programs.length > 0 && (
            <section className="card pad stack">
              <h2 style={{ fontSize: 20 }}>By product</h2>
              <table className="table">
                <thead><tr><th>O-number</th><th>Product</th><th className="num">Parts</th><th className="num">Run time</th><th className="num">Ideal cycle</th><th className="num">Actual cycle</th><th className="num">Speed</th><th className="num">Time lost</th></tr></thead>
                <tbody>
                  {[...o.programs].filter((p) => p.parts > 0 || p.runMs > 60_000)
                    .sort((a, b) => (b.idealCtSec ? b.runMs - b.parts * b.idealCtSec * 1000 : -1) - (a.idealCtSec ? a.runMs - a.parts * a.idealCtSec * 1000 : -1)).slice(0, 14).map((p) => (
                    <tr key={p.program}>
                      <td><b>O{p.program}</b></td><td>{p.name ?? <span className="muted">—</span>}</td>
                      <td className="num">{num(p.parts)}</td><td className="num">{dur(p.runMs)}</td>
                      <td className="num">{p.idealCtSec ? <>{dur(p.idealCtSec * 1000)} <span className={`src ${p.idealSource}`}>{p.idealSource === 'standard' ? 'std' : 'best'}</span></> : <a href={href('/settings', { tab: 'cycle' })} style={{ color: 'var(--brand)' }}>set</a>}</td>
                      <td className="num">{p.actualCtSec ? dur(p.actualCtSec * 1000) : '—'}</td>
                      <td className="num">{p.idealCtSec && p.actualCtSec ? <b style={{ color: bandColor(Math.min(1, p.idealCtSec / p.actualCtSec)) }}>{pct(Math.min(1, p.idealCtSec / p.actualCtSec), 0)}</b> : '—'}</td>
                      <td className="num">{p.idealCtSec ? dur(Math.max(0, p.runMs - p.parts * p.idealCtSec * 1000)) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {!single && (
            <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1.5fr) minmax(0,1fr)' }}>
              <section className="card pad stack">
                <h2 style={{ fontSize: 20 }}>Where it’s lowest</h2>
                <table className="table">
                  <thead><tr><th>Machine</th><th className="num">{TITLE[k]}</th>{k === 'availability' && <><th className="num">Stopped</th><th className="num">No data</th><th className="num">Stops</th></>}{k === 'quality' && <th className="num">Rejected</th>}{k === 'performance' && <th className="num">Parts</th>}</tr></thead>
                  <tbody>
                    {worst.map((m) => (
                      <tr key={m.id}>
                        <td><a href={withSelection(`/machine/${m.id}`, { ...sel, scope: 'all' })} style={{ fontWeight: 600 }}>{nameOf(m.id)}</a></td>
                        <td className="num"><b style={{ color: bandColor(metric(m.oee)) }}>{pct(metric(m.oee), 0)}</b></td>
                        {k === 'availability' && <><td className="num">{dur(m.oee.stoppedMs)}</td><td className="num">{dur(m.oee.noDataMs)}</td><td className="num">{m.oee.stops}</td></>}
                        {k === 'quality' && <td className="num">{num(m.oee.rejects)}</td>}
                        {k === 'performance' && <td className="num">{num(m.oee.knownParts)}</td>}
                      </tr>
                    ))}
                    {worst.length === 0 && <tr><td colSpan={5} className="muted">Not enough data to rank machines.</td></tr>}
                  </tbody>
                </table>
              </section>
              <section className="card pad stack">
                <h2 style={{ fontSize: 20 }}>By group</h2>
                <table className="table">
                  <tbody>
                    {resp.data!.groups.map((g) => (
                      <tr key={g.id}>
                        <td><a href={withSelection(`/kpi/${k}`, { ...sel, scope: g.id })} style={{ fontWeight: 600 }}>{g.name}</a> <span className="muted">({g.oee.machines})</span></td>
                        <td className="num"><b style={{ color: bandColor(metric(g.oee)) }}>{pct(metric(g.oee), 1)}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  )
}
