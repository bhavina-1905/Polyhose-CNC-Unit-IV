import type { ReactNode } from 'react'
import type { KpiResponse } from '../../shared/types.ts'
import { PartsChart } from '../components/HourlyParts.tsx'
import { Heatmap } from '../components/Charts.tsx'
import { ScopePicker } from '../components/Pickers.tsx'
import { usePoll } from '../lib/api.ts'
import { bandColor, dur, num, pct } from '../lib/format.ts'
import { useMeta } from '../lib/meta.tsx'
import { selectionFrom, selectionQuery, withSelection, type Selection } from '../lib/router.ts'
import { SlowNote } from '../components/SlowNote.tsx'

function Card({ title, sub, children, wide }: { title: string; sub?: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className="card pad stack" style={{ gridColumn: wide ? '1 / -1' : undefined, alignContent: 'start' }}>
      <div><h2 style={{ fontSize: 18 }}>{title}</h2>{sub && <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{sub}</div>}</div>
      {children}
    </section>
  )
}
const Big = ({ v, unit }: { v: string; unit?: string }) => <div style={{ font: '700 32px/1 var(--font-display)', letterSpacing: '-0.02em' }}>{v}{unit && <span style={{ fontSize: 15, color: 'var(--muted)', marginLeft: 3 }}>{unit}</span>}</div>
const Bar = ({ w, c = 'var(--brand-500)' }: { w: number; c?: string }) => <div style={{ height: 7, borderRadius: 4, background: 'var(--line-2)', overflow: 'hidden' }}><div style={{ width: `${Math.max(1, Math.min(100, w * 100))}%`, height: '100%', background: c, borderRadius: 4 }} /></div>
const Empty = ({ children }: { children: ReactNode }) => <div className="muted" style={{ fontSize: 13 }}>{children}</div>

export function KpisPage({ params }: { params: URLSearchParams }) {
  const { config, machines } = useMeta()
  const sel = selectionFrom(params)
  const q = selectionQuery(sel)
  const { data: k, error, loading, reload } = usePoll<KpiResponse>(`/kpis?${q}`, 30_000)
  const setSel = (s: Selection) => { window.location.hash = `/kpis?${selectionQuery(s)}` }
  const off = config.utcOffsetMinutes
  const nm = (id: string) => machines.find((m) => m.id === id)?.name ?? id
  const link = (id: string) => <a href={withSelection(`/machine/${id}`, { ...sel, scope: 'all' })} style={{ fontWeight: 600 }}>{nm(id)}</a>

  return (
    <div className="stack">
      <div className="page-head compact">
        <div>
          <h1>KPIs</h1>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Beyond OEE: utilisation, losses, alarms, changeovers and more, for the period and machines you choose.</div>
        </div>
        <ScopePicker sel={sel} cfg={config} onChange={setSel} />
      </div>

      {error && !k && <div className="note err">Couldn't load: {error} <button className="btn" onClick={reload}>Retry</button></div>}
      {!k && !error && <><SlowNote loading={loading} /><div className="skeleton" style={{ height: 320 }} /></>}

      {k && (
        <>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {k.machines.active} machines with data{k.machines.inactive > 0 ? ` · ${k.machines.inactive} without data are left out` : ''}. Figures use completed hours plus the live hour; cutting and signal figures use completed hours only.
          </div>

          <div className="kgrid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            <Card title="TEEP" sub="Run time ÷ calendar time"><Big v={k.teep.teep === null ? '—' : (k.teep.teep * 100).toFixed(1)} unit="%" /><Bar w={k.teep.teep ?? 0} c={bandColor(k.teep.teep)} /></Card>
            <Card title="Utilisation" sub="Run time ÷ planned time"><Big v={k.teep.utilisation === null ? '—' : (k.teep.utilisation * 100).toFixed(1)} unit="%" /><Bar w={k.teep.utilisation ?? 0} c={bandColor(k.teep.utilisation)} /></Card>
            <Card title="Machine run hours" sub="Cycle-start time, all machines"><Big v={num(k.teep.runMs / 3_600_000, 0)} unit="h" /><div className="muted" style={{ fontSize: 12.5 }}>of {num(k.teep.calendarMs / 3_600_000, 0)} h calendar time</div></Card>
            <Card title="Throughput" sub="Parts produced"><Big v={num(k.throughput.reduce((s, b) => s + b.parts, 0))} unit="parts" /><div className="muted" style={{ fontSize: 12.5 }}>{k.forecast ? `${k.forecast.shiftName} forecast: about ${num(k.forecast.projected)} parts` : 'Pick "Current Shift" for a forecast'}</div></Card>
          </div>

          <Card title="Where the time went" sub="One picture from calendar time down to fully productive time (machine-hours)" wide>
            <div className="stack" style={{ gap: 9 }}>
              {k.waterfall.map((w) => (
                <div key={w.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(150px, 280px) 1fr 120px', gap: 12, alignItems: 'center' }}>
                  <span style={{ fontWeight: w.kind === 'loss' ? 400 : 700, paddingLeft: w.kind === 'loss' ? 14 : 0 }}>{w.kind === 'loss' ? '− ' : ''}{w.label}</span>
                  <Bar w={k.teep.calendarMs ? w.ms / k.teep.calendarMs : 0} c={w.kind === 'loss' ? (['slow', 'partial', 'unscored', 'rejects'].includes(w.key) ? 'var(--opt)' : '#cf6a62') : w.kind === 'result' ? 'var(--run)' : 'var(--brand)'} />
                  <span className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{dur(w.ms)} <span className="muted">· {pct(k.teep.calendarMs ? w.ms / k.teep.calendarMs : null, 0)}</span></span>
                </div>
              ))}
            </div>
          </Card>

          <Card title="Utilisation by hour" sub={k.heat.mode === 'days' ? 'Share of planned time in cycle start, per day and hour (plant time)' : 'Average by weekday and hour (plant time)'} wide>
            <Heatmap rows={k.heat.rows} />
          </Card>

          <div className="kgrid">
            <Card title="Parts produced" sub="Per hour or day depending on the period">
              <PartsChart data={k.throughput} bucketMs={k.bucketMs} offset={off} />
            </Card>

            <Card title="Job progress" sub="Live: machines with a “parts required” target set">
              {k.jobs.length === 0 ? <Empty>No machine has a parts-required target (D41) set right now, so there is nothing to track. Set it on the CNC to see progress and finish times.</Empty> : (
                <table className="table"><thead><tr><th>Machine</th><th>Product</th><th className="num">Made / required</th><th className="num">Done</th></tr></thead>
                  <tbody>{k.jobs.map((j) => (
                    <tr key={j.id}><td>{link(j.id)}</td><td>{j.program ? `O${j.program}` : '—'}</td><td className="num">{j.made} / {j.required}</td>
                      <td className="num">{j.etaMs === 0 ? 'done' : j.etaMs ? (() => { const d = new Date(j.etaMs + off * 60_000), n = new Date(Date.now() + off * 60_000); const hm = d.toISOString().slice(11, 16); return d.toISOString().slice(0, 10) === n.toISOString().slice(0, 10) ? hm : `${d.getUTCDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${hm}` })() : '—'}</td></tr>
                  ))}</tbody></table>
              )}
            </Card>
          </div>

          <div className="kgrid">
            <Card title="Alarms" sub={`${num(k.alarms.total.n)} alarms · ${dur(k.alarms.total.ms)} · ${k.alarms.repeat} repeating (3 or more)`}>
              {k.alarms.top.length === 0 ? <Empty>No alarms in this period.</Empty> : (
                <div className="stack" style={{ gap: 11 }}>
                  {k.alarms.top.map((a) => (
                    <div key={a.text}>
                      <div className="row" style={{ justifyContent: 'space-between', gap: 10, marginBottom: 3 }}>
                        <span style={{ fontWeight: 500, minWidth: 0 }}>{a.text}{a.n >= 3 && <span className="chip" style={{ marginLeft: 8, background: '#fdeceb', color: '#9b2a24' }}>repeat</span>}</span>
                        <span className="mono muted" style={{ whiteSpace: 'nowrap' }}>{a.n}× · {dur(a.ms)} · {a.machines} machine{a.machines > 1 ? 's' : ''}</span>
                      </div>
                      <Bar w={a.ms / Math.max(1, k.alarms.top[0].ms)} c="var(--alarm)" />
                    </div>
                  ))}
                  {k.alarms.mtbaMs && <div className="muted" style={{ fontSize: 12.5 }}>On average one alarm per {dur(k.alarms.mtbaMs)} of machine time.</div>}
                </div>
              )}
            </Card>

            <Card title="Feed holds and micro-stops" sub="Micro-stop = a hold under one minute">
              <div className="row" style={{ gap: 26, flexWrap: 'wrap' }}>
                <div><Big v={num(k.stops.micro.n)} /><div className="muted" style={{ fontSize: 12.5 }}>micro-stops · {dur(k.stops.micro.ms)}</div></div>
                <div><Big v={num(k.stops.holds.n)} /><div className="muted" style={{ fontSize: 12.5 }}>all feed holds · {dur(k.stops.holds.ms)}</div></div>
              </div>
              {k.stops.top.length > 0 && <table className="table"><thead><tr><th>Most micro-stops</th><th className="num">Count</th><th className="num">Time</th></tr></thead><tbody>{k.stops.top.map((m) => <tr key={m.id}><td>{link(m.id)}</td><td className="num">{m.n}</td><td className="num">{dur(m.ms)}</td></tr>)}</tbody></table>}
            </Card>
          </div>

          <div className="kgrid">
            <Card title="Changeovers" sub="A product program stays loaded 5 min or more, then another takes over">
              {k.changeover.n === 0 ? <Empty>No product changes in this period.</Empty> : (
                <>
                  <div className="row" style={{ gap: 26 }}><div><Big v={num(k.changeover.n)} /><div className="muted" style={{ fontSize: 12.5 }}>changeovers</div></div><div><Big v={dur(k.changeover.avgMs)} /><div className="muted" style={{ fontSize: 12.5 }}>average, last cycle to first cycle</div></div></div>
                  <table className="table"><tbody>{k.changeover.byMachine.map((m) => <tr key={m.id}><td>{link(m.id)}</td><td className="num">{m.n}×</td><td className="num">{dur(m.ms)}</td></tr>)}</tbody></table>
                </>
              )}
            </Card>

            <Card title="Load / unload time" sub="Idle gaps of 5 minutes or less between cycles, per part">
              <Big v={k.loadUnload.secPerPart === null ? '—' : k.loadUnload.secPerPart.toFixed(1)} unit="s / part" />
              <div className="muted" style={{ fontSize: 12.5 }}>{dur(k.loadUnload.shortMs)} short gaps · {dur(k.loadUnload.longMs)} longer waits</div>
              {k.loadUnload.byMachine.length > 0 && <table className="table"><thead><tr><th>Slowest to reload</th><th className="num">s / part</th></tr></thead><tbody>{k.loadUnload.byMachine.map((m) => <tr key={m.id}><td>{link(m.id)}</td><td className="num">{m.secPerPart.toFixed(1)}</td></tr>)}</tbody></table>}
            </Card>

            <Card title="Cutting efficiency" sub="While in cycle start, completed hours">
              {k.cutting.avgSpindle === null ? <Empty>Not enough completed hours yet.</Empty> : (
                <>
                  <div className="row" style={{ gap: 26 }}><div><Big v={k.cutting.avgSpindle.toFixed(0)} unit="%" /><div className="muted" style={{ fontSize: 12.5 }}>avg spindle load</div></div><div><Big v={((k.cutting.airShare ?? 0) * 100).toFixed(0)} unit="%" /><div className="muted" style={{ fontSize: 12.5 }}>of the time under 5% load (cutting air)</div></div></div>
                  <table className="table"><thead><tr><th>Most air-cutting</th><th className="num">Air</th><th className="num">Load</th></tr></thead><tbody>{k.cutting.byMachine.map((m) => <tr key={m.id}><td>{link(m.id)}</td><td className="num">{(m.air * 100).toFixed(0)}%</td><td className="num">{m.spindle.toFixed(0)}%</td></tr>)}</tbody></table>
                </>
              )}
            </Card>
          </div>

          <div className="kgrid">
            <Card title="Cycle-time drift" sub="Average full cycle, first third of the period vs the last third">
              {k.drift.length === 0 ? <Empty>Needs a period of 6 hours or more with enough cycles per product.</Empty> : (
                <table className="table"><thead><tr><th>Product</th><th className="num">First</th><th className="num">Last</th><th className="num">Change</th></tr></thead>
                  <tbody>{k.drift.map((d) => <tr key={d.program}><td><b>O{d.program}</b>{d.name ? ` ${d.name}` : ''}</td><td className="num">{dur(d.firstSec * 1000)}</td><td className="num">{dur(d.lastSec * 1000)}</td>
                    <td className="num"><b style={{ color: d.pct > 0.05 ? 'var(--bad)' : d.pct < -0.05 ? 'var(--good)' : 'inherit' }}>{d.pct > 0 ? '+' : ''}{(d.pct * 100).toFixed(1)}%</b></td></tr>)}</tbody></table>
              )}
            </Card>

            <Card title="Shift start-up" sub="Time from shift start to the first cycle start">
              {k.startup.rows.length === 0 ? <Empty>No shift starts in this period.</Empty> : (
                <>
                  <Big v={k.startup.avgMin === null ? '—' : k.startup.avgMin.toFixed(1)} unit="min on average" />
                  <table className="table"><tbody>{k.startup.rows.map((r) => <tr key={r.date + r.shift}><td>{r.date.slice(5)} · {r.shift}</td><td className="num">{r.avgMin.toFixed(1)} min</td><td className="num muted">{r.ran} machines</td></tr>)}</tbody></table>
                </>
              )}
            </Card>

            <Card title="Data connection" sub="Gateway uptime, restarts and signal">
              <div className="row" style={{ gap: 26, flexWrap: 'wrap' }}>
                <div><Big v={k.gateway.onlinePct === null ? '—' : (k.gateway.onlinePct * 100).toFixed(1)} unit="%" /><div className="muted" style={{ fontSize: 12.5 }}>time with data</div></div>
                <div><Big v={num(k.gateway.restarts)} /><div className="muted" style={{ fontSize: 12.5 }}>CNC power-off restarts</div></div>
                <div><Big v={k.gateway.rssiAvg === null ? '—' : k.gateway.rssiAvg.toFixed(0)} /><div className="muted" style={{ fontSize: 12.5 }}>avg signal{k.gateway.rssiMin !== null ? ` (min ${k.gateway.rssiMin})` : ''}</div></div>
              </div>
              {k.gateway.byMachine.filter((m) => m.onlinePct < 0.995 || m.restarts > 0).length > 0 && (
                <table className="table"><thead><tr><th>Least reliable</th><th className="num">Data</th><th className="num">Restarts</th></tr></thead>
                  <tbody>{k.gateway.byMachine.filter((m) => m.onlinePct < 0.995 || m.restarts > 0).map((m) => <tr key={m.id}><td>{link(m.id)}</td><td className="num">{(m.onlinePct * 100).toFixed(1)}%</td><td className="num">{m.restarts}</td></tr>)}</tbody></table>
              )}
            </Card>

            <Card title="Energy per part" sub="Not available yet">
              <Empty>The machines’ energy-demand channels (Demand15 / Demand30) are not sending data, so cost per part can’t be worked out. Once they report, this card can show it.</Empty>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
