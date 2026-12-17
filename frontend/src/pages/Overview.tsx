import { useCallback, useEffect, useMemo, useState } from 'react'
import type { LiveMachine, LiveState, Machine, MachineType, OeeResult } from '../../shared/types.ts'
import { LossBars } from '../components/LossBars.tsx'
import { CompactTiles } from '../components/OeeHero.tsx'
import { MachineDrawer } from '../components/MachineDrawer.tsx'
import { TwinPanel } from '../components/TwinPanel.tsx'
import { ScopePicker } from '../components/Pickers.tsx'
import { usePoll } from '../lib/api.ts'
import { useLive } from '../lib/live.tsx'
import { dur, num, pct, STATE_COLOR, STATE_LABEL, bandColor } from '../lib/format.ts'
import { useMeta } from '../lib/meta.tsx'
import { selectionFrom, selectionQuery, withSelection, type Selection } from '../lib/router.ts'

interface OeeResp {
  window: { start: number; end: number; live: boolean; sampleSec: number }
  total: OeeResult
  machines: { id: string; oee: OeeResult; inactive: boolean }[]
  groups: { id: string; name: string; oee: OeeResult }[]
  inactiveCount: number
}

const ORDER: LiveState[] = ['running', 'hold', 'alarm', 'stopped', 'offline']

function MachineCard({ m, live, oee, inactive, sel }: { m: Machine; live?: LiveMachine; oee?: OeeResult; inactive: boolean; sel: Selection }) {
  const st: LiveState = live?.state ?? 'offline'
  return (
    <a className={`mcard ${inactive && st === 'offline' ? 'dim' : ''}`} style={{ ['--c' as string]: STATE_COLOR[st] }}
      href={withSelection(`/machine/${m.id}`, sel)} aria-label={`${m.name}, ${STATE_LABEL[st]}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="nm">{m.name}</span>
        <span className="row" style={{ gap: 6, fontSize: 12, color: 'var(--ink-2)' }}><i className={`dot ${st}`} />{STATE_LABEL[st].split(' / ')[0]}</span>
      </div>
      <div className="sub">
        <span>{live?.program ? `O${live.program}` : '—'}</span>
        <span>{live?.parts !== null && live?.parts !== undefined ? `${live.parts} pcs` : ''}</span>
      </div>
      {oee && !inactive ? (
        <>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
            <span className="muted" style={{ fontSize: 11.5 }}>OEE</span>
            <b style={{ fontFamily: 'var(--font-display)', color: oee.oee === null ? 'var(--muted)' : bandColor(oee.oee) }}>{pct(oee.oee, 0)}</b>
          </div>
          <div className="bar3" title={`A ${pct(oee.availability, 0)} · P ${pct(oee.performance, 0)} · Q ${pct(oee.quality, 0)}`}>
            {[oee.availability, oee.performance, oee.quality].map((v, i) => <i key={i} style={{ ['--w' as string]: `${(v ?? 0) * 100}%` }} />)}
          </div>
        </>
      ) : <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>{inactive ? 'No data this window' : '…'}</div>}
    </a>
  )
}

export function Overview({ params }: { params: URLSearchParams }) {
  const { config, machines } = useMeta()
  const sel = selectionFrom(params)
  const setSel = (s: Selection) => { window.location.hash = `/?${selectionQuery(s)}` }
  const q = selectionQuery(sel)
  const oee = usePoll<OeeResp>(`/oee?${q}`, 30_000)
  const live = useLive()
  const [filter, setFilter] = useState<LiveState | 'all'>('all')
  const [sort, setSort] = useState<'name' | 'oee'>('name')
  const [drawer, setDrawer] = useState<MachineType | null>(null)
  const [preview, setPreview] = useState<Record<MachineType, string | null>>({ CT: null, SH: null })
  const closeDrawer = useCallback(() => setDrawer(null), [])
  const onPreview = useCallback((t: MachineType, id: string) => setPreview((p) => ({ ...p, [t]: id })), [])

  const liveBy = useMemo(() => new Map((live.data ?? []).map((l) => [l.id, l])), [live.data])
  const oeeBy = useMemo(() => new Map((oee.data?.machines ?? []).map((m) => [m.id, m])), [oee.data])
  const inScope = useMemo(() => new Set(oee.data?.machines.map((m) => m.id) ?? machines.map((m) => m.id)), [oee.data, machines])
  const list = machines.filter((m) => inScope.has(m.id))
  const counts = useMemo(() => {
    const c: Record<LiveState, number> = { running: 0, hold: 0, alarm: 0, stopped: 0, offline: 0 }
    for (const m of list) c[liveBy.get(m.id)?.state ?? 'offline']++
    return c
  }, [list, liveBy])

  const shown = list
    .filter((m) => filter === 'all' || (liveBy.get(m.id)?.state ?? 'offline') === filter)
    .sort((a, b) => sort === 'oee'
      ? (oeeBy.get(b.id)?.oee.oee ?? oeeBy.get(b.id)?.oee.availability ?? -1) - (oeeBy.get(a.id)?.oee.oee ?? oeeBy.get(a.id)?.oee.availability ?? -1)
      : 0)

  const o = oee.data?.total
  // The model for each type shows one machine: the one hovered in the list, else a running one (kept stable once chosen).
  const [picked, setPicked] = useState<Record<MachineType, string | null>>({ CT: null, SH: null })
  useEffect(() => {
    if (!live.data) return
    setPicked((p) => {
      const next = { ...p }
      for (const t of ['CT', 'SH'] as const) {
        const ofType = machines.filter((m) => m.type === t)
        const cur = p[t] && liveBy.get(p[t]!)
        if (cur && cur.state !== 'offline') continue
        next[t] = (ofType.find((m) => liveBy.get(m.id)?.state === 'running') ?? ofType.find((m) => liveBy.get(m.id)?.state && liveBy.get(m.id)!.state !== 'offline') ?? ofType[0])?.id ?? null
      }
      return next
    })
  }, [live.data, machines, liveBy])
  const featuredOf = (t: MachineType) => machines.find((m) => m.id === (preview[t] ?? picked[t]))
  const alarms = list.map((m) => liveBy.get(m.id)).filter((l): l is LiveMachine => !!l && l.state === 'alarm')
  const worst = (oee.data?.machines ?? []).filter((m) => !m.inactive && m.oee.availability !== null).sort((a, b) => a.oee.availability! - b.oee.availability!).slice(0, 5)
  const nameOf = (id: string) => machines.find((m) => m.id === id)?.name ?? id

  return (
    <div className="stack">
      <div className="landing">
        <div className="page-head compact">
          <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
            <h1>Overview</h1>
            {o && (
              <span className="chip oee-chip" title="Availability × Performance × Quality" style={{ background: o.oee === null ? 'var(--line-2)' : 'var(--brand-50)' }}>
                OEE <b style={{ color: o.oee === null ? 'var(--muted)' : bandColor(o.oee) }}>{o.oee === null ? 'needs cycle times' : pct(o.oee, 1)}</b>
              </span>
            )}
          </div>
          <ScopePicker sel={sel} cfg={config} onChange={setSel} />
        </div>

        {oee.error && !o && <div className="note err">Couldn't load OEE: {oee.error} <button className="btn" onClick={oee.reload}>Retry</button></div>}
        {!o && !oee.error && <div className="skeleton" style={{ height: 118 }} />}
        {o && <CompactTiles o={o} kpiHref={(k) => withSelection(`/kpi/${k}`, sel)} />}

        <div className="twin-stage">
          <div className="twin-grid">
            <TwinPanel type="CT" machines={machines.filter((m) => m.type === 'CT')} live={liveBy} featured={featuredOf('CT')} open={drawer === 'CT'} onOpen={() => setDrawer('CT')} />
            <TwinPanel type="SH" machines={machines.filter((m) => m.type === 'SH')} live={liveBy} featured={featuredOf('SH')} open={drawer === 'SH'} onOpen={() => setDrawer('SH')} />
          </div>
          {drawer && <button className="scrim" aria-label="Close machine list" onClick={closeDrawer} />}
          <MachineDrawer type={drawer} machines={machines} live={liveBy} oee={oeeBy} sel={sel} onClose={closeDrawer} onPreview={onPreview} />
        </div>
      </div>

      {o && oee.data!.inactiveCount > 0 && (
        <div className="muted" style={{ fontSize: 12.5 }}>
          Based on {o.machines} machines with data. {oee.data!.inactiveCount} machines sent no data in this period and are excluded (powered off or not commissioned).{oee.data!.window.sampleSec > 30 && ` Long range: data sampled every ${Math.round(oee.data!.window.sampleSec / 60)} min, so figures are estimates.`}
        </div>
      )}

      <section className="card pad stack" aria-label="Live machine status">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <h2 style={{ fontSize: 19 }}>Live status</h2>
          <div className="row" style={{ gap: 10 }}>
            <div className="seg" role="group" aria-label="Sort">
              <button aria-pressed={sort === 'name'} onClick={() => setSort('name')}>By machine</button>
              <button aria-pressed={sort === 'oee'} onClick={() => setSort('oee')}>By OEE</button>
            </div>
          </div>
        </div>
        <div className="statusbar">
          <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <b>{list.length}</b></button>
          {ORDER.map((s) => (
            <button key={s} aria-pressed={filter === s} onClick={() => setFilter(filter === s ? 'all' : s)}>
              <i className={`dot ${s}`} />{STATE_LABEL[s]} <b>{counts[s]}</b>
            </button>
          ))}
        </div>
        {live.error && !live.data && <div className="note err">Live data unavailable: {live.error}</div>}
        {!live.data && !live.error && <div className="skeleton" style={{ height: 160 }} />}
        <div className="mgrid">
          {shown.map((m) => <MachineCard key={m.id} m={m} live={liveBy.get(m.id)} oee={oeeBy.get(m.id)?.oee} inactive={oeeBy.get(m.id)?.inactive ?? false} sel={sel} />)}
        </div>
        {live.data && shown.length === 0 && <div className="muted">No machines in this state.</div>}
      </section>

      {o && (
        <div className="cols">
          <section className="card pad stack">
            <h2 style={{ fontSize: 19 }}>Where the time went</h2>
            <LossBars losses={o.losses} plannedMs={o.plannedMs} />
            {o.stops > 0 && (
              <div className="row muted" style={{ gap: 22, flexWrap: 'wrap', borderTop: '1px solid var(--line-2)', paddingTop: 12 }}>
                <span><b style={{ color: 'var(--ink)' }}>{num(o.stops)}</b> stops</span>
                <span>MTBF <b style={{ color: 'var(--ink)' }}>{dur(o.mtbfMs)}</b></span>
                <span>MTTR <b style={{ color: 'var(--ink)' }}>{dur(o.mttrMs)}</b></span>
                <span>Power-off restarts <b style={{ color: 'var(--ink)' }}>{num(o.restarts)}</b></span>
              </div>
            )}
          </section>
          <div className="stack">
            {oee.data!.groups.length > 0 && (
              <section className="card pad">
                <h2 style={{ fontSize: 19, marginBottom: 6 }}>By group</h2>
                <table className="table">
                  <thead><tr><th>Group</th><th className="num">A</th><th className="num">P</th><th className="num">OEE</th></tr></thead>
                  <tbody>
                    {oee.data!.groups.map((g) => (
                      <tr key={g.id}>
                        <td><a href={withSelection('/', { ...sel, scope: g.id })} style={{ fontWeight: 600 }}>{g.name}</a> <span className="muted">({g.oee.machines})</span></td>
                        <td className="num">{pct(g.oee.availability, 0)}</td>
                        <td className="num">{pct(g.oee.performance, 0)}</td>
                        <td className="num"><b style={{ color: bandColor(g.oee.oee) }}>{pct(g.oee.oee, 0)}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <section className="card pad">
              <h2 style={{ fontSize: 19, marginBottom: 6 }}>Needs attention</h2>
              <ul className="attn">
                {alarms.map((a) => (
                  <li key={a.id}>
                    <span className="row" style={{ gap: 8 }}><i className="dot alarm" /><a href={withSelection(`/machine/${a.id}`, sel)} style={{ fontWeight: 600 }}>{nameOf(a.id)}</a></span>
                    <span className="muted" style={{ textAlign: 'right' }}>{a.estop ? 'Emergency stop' : a.alarmText ?? 'Alarm active'}</span>
                  </li>
                ))}
                {worst.map((w) => (
                  <li key={w.id}>
                    <a href={withSelection(`/machine/${w.id}`, sel)} style={{ fontWeight: 600 }}>{nameOf(w.id)}</a>
                    <span className="muted">Availability <b style={{ color: bandColor(w.oee.availability) }}>{pct(w.oee.availability, 0)}</b> · {dur(w.oee.stoppedMs)} stopped</span>
                  </li>
                ))}
                {alarms.length === 0 && worst.length === 0 && <li className="muted">Nothing to flag.</li>}
              </ul>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
