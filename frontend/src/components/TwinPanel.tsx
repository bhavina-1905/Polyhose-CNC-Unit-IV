import { lazy, Suspense } from 'react'
import type { LiveMachine, LiveState, Machine, MachineType } from '../../shared/types.ts'
import { STATE_LABEL } from '../lib/format.ts'

const MachineTwin = lazy(() => import('../twin/MachineTwin.tsx').then((m) => ({ default: m.MachineTwin })))
const ORDER: LiveState[] = ['running', 'hold', 'alarm', 'stopped', 'offline']

export const TYPE_INFO: Record<MachineType, { title: string; model: string; blurb: string }> = {
  CT: { title: 'CT', model: 'CNC turning centre', blurb: 'Several machines per product' },
  SH: { title: 'SH', model: 'LNS Fedek J300 Jobber Elite', blurb: 'Bar in, finished part out' },
}

export function TwinPanel({ type, machines, live, featured, onOpen, open }: {
  type: MachineType
  machines: Machine[]
  live: Map<string, LiveMachine>
  featured: Machine | undefined
  onOpen: () => void
  open: boolean
}) {
  const info = TYPE_INFO[type]
  const counts: Record<LiveState, number> = { running: 0, hold: 0, alarm: 0, stopped: 0, offline: 0 }
  for (const m of machines) counts[live.get(m.id)?.state ?? 'offline']++
  const fl = featured ? live.get(featured.id) : undefined
  const st = fl?.state ?? 'offline'
  return (
    <section className="twin-card" aria-label={`${info.title} digital twin`}>
      <header className="twin-head">
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}>
            <h2 style={{ fontSize: 18 }}>{info.title}</h2>
            <span className="muted" style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{info.model} · {machines.length} machines</span>
          </div>
          <div className="row" style={{ gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
            {ORDER.filter((s) => counts[s] > 0).map((s) => <span key={s} className="row" style={{ gap: 5, fontSize: 12.5 }}><i className={`dot ${s}`} />{counts[s]} {STATE_LABEL[s].split(' / ')[0].toLowerCase()}</span>)}
          </div>
        </div>
        <button className="btn" onClick={onOpen} aria-expanded={open} aria-controls="machine-drawer">All {info.title} machines →</button>
      </header>
      <div className="twin-body">
        <Suspense fallback={<div className="skeleton" style={{ height: '100%' }} />}>
          <MachineTwin type={type} name={featured?.name ?? info.title} live={fl} height="100%" onActivate={onOpen} wide />
        </Suspense>
        <div className="twin-caption" aria-live="polite">
          <i className={`dot ${st}`} />
          <b>{featured?.name ?? '—'}</b> · {STATE_LABEL[st]}{fl?.program ? ` · O${fl.program}` : ''}
          <span className="muted"> — click the model for the full list</span>
        </div>
        <div className="lamp-key" aria-hidden>
          <span><i style={{ background: '#1fe06b' }} />Running</span><span><i style={{ background: '#ffc21a' }} />Idle / hold</span><span><i style={{ background: '#ff3b30' }} />Alarm</span>
        </div>
      </div>
    </section>
  )
}
