import { useEffect, useMemo, useState } from 'react'
import type { LiveMachine, LiveState, Machine, MachineType, OeeResult } from '../../shared/types.ts'
import { bandColor, pct, STATE_LABEL } from '../lib/format.ts'
import { withSelection, type Selection } from '../lib/router.ts'
import { TYPE_INFO } from './TwinPanel.tsx'

const RANK: Record<LiveState, number> = { alarm: 0, hold: 1, running: 2, stopped: 3, offline: 4 }
const FILTERS: (LiveState | 'all')[] = ['all', 'running', 'hold', 'alarm', 'stopped', 'offline']

/** Slides in from the right: every machine of one type with its live status. Click one for its detail page. */
export function MachineDrawer({ type, machines, live, oee, sel, onClose, onPreview }: {
  type: MachineType | null
  machines: Machine[]
  live: Map<string, LiveMachine>
  oee: Map<string, { oee: OeeResult; inactive: boolean }>
  sel: Selection
  onClose: () => void
  onPreview: (type: MachineType, id: string) => void
}) {
  const [filter, setFilter] = useState<LiveState | 'all'>('all')
  const [q, setQ] = useState('')
  useEffect(() => { setFilter('all'); setQ('') }, [type])
  useEffect(() => {
    if (!type) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [type, onClose])

  const list = useMemo(() => machines.filter((m) => m.type === type)
    .filter((m) => filter === 'all' || (live.get(m.id)?.state ?? 'offline') === filter)
    .filter((m) => !q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => RANK[live.get(a.id)?.state ?? 'offline'] - RANK[live.get(b.id)?.state ?? 'offline'] || a.number - b.number),
  [machines, type, filter, q, live])

  const all = machines.filter((m) => m.type === type)
  const count = (s: LiveState | 'all') => (s === 'all' ? all.length : all.filter((m) => (live.get(m.id)?.state ?? 'offline') === s).length)

  return (
    <aside id="machine-drawer" className={`drawer ${type ? 'open' : ''}`} role="dialog" aria-label={type ? `${type} machines` : 'Machines'} aria-hidden={!type}>
      {type && (
        <>
          <header className="drawer-head">
            <div className="grow">
              <h2 style={{ fontSize: 18 }}>{type} machines <span className="muted" style={{ fontWeight: 500 }}>({all.length})</span></h2>
              <div className="muted" style={{ fontSize: 12.5 }}>{TYPE_INFO[type].model} · live, sorted by attention</div>
            </div>
            <button className="btn ghost" onClick={onClose} aria-label="Close list">✕</button>
          </header>
          <div className="drawer-tools">
            <input type="search" placeholder={`Find ${type} machine…`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find machine" />
            <div className="statusbar" style={{ gap: 6 }}>
              {FILTERS.map((s) => count(s) > 0 || s === 'all' ? (
                <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)} style={{ padding: '4px 10px', fontSize: 12.5 }}>
                  {s !== 'all' && <i className={`dot ${s}`} />}{s === 'all' ? 'All' : STATE_LABEL[s].split(' / ')[0]} <b style={{ fontSize: 13 }}>{count(s)}</b>
                </button>
              ) : null)}
            </div>
          </div>
          <ul className="drawer-list">
            {list.map((m) => {
              const l = live.get(m.id)
              const st = l?.state ?? 'offline'
              const o = oee.get(m.id)
              return (
                <li key={m.id}>
                  <a href={withSelection(`/machine/${m.id}`, sel)} onMouseEnter={() => onPreview(type, m.id)} onFocus={() => onPreview(type, m.id)}>
                    <i className={`dot ${st}`} />
                    <span className="grow">
                      <b>{m.name}</b>
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>{STATE_LABEL[st]}{l?.program ? ` · O${l.program}` : ''}{l?.parts != null && st !== 'offline' ? ` · ${l.parts} pcs` : ''}</span>
                    </span>
                    {o && !o.inactive && <span className="mono" style={{ fontWeight: 700, color: bandColor(o.oee.oee ?? o.oee.availability) }} title={o.oee.oee === null ? 'Availability (OEE needs cycle times)' : 'OEE'}>{pct(o.oee.oee ?? o.oee.availability, 0)}{o.oee.oee === null && <small className="muted" style={{ fontWeight: 500 }}> A</small>}</span>}
                    <span aria-hidden className="muted">›</span>
                  </a>
                </li>
              )
            })}
            {list.length === 0 && <li className="muted" style={{ padding: 16 }}>No machines match.</li>}
          </ul>
        </>
      )}
    </aside>
  )
}
