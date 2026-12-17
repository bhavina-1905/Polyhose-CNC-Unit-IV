import type { LossSlice } from '../../shared/types.ts'
import { dur, pct } from '../lib/format.ts'

export function LossBars({ losses, plannedMs, max = 8 }: { losses: LossSlice[]; plannedMs: number; max?: number }) {
  const rows = losses.slice(0, max)
  const top = Math.max(1, ...rows.map((r) => r.ms))
  if (!rows.length) return <div className="muted">No losses recorded in this window.</div>
  return (
    <div style={{ display: 'grid', gap: 11 }}>
      {rows.map((l) => (
        <div key={l.key}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4, gap: 12 }}>
            <span style={{ fontWeight: 500 }}>{l.label}</span>
            <span className="muted mono" style={{ whiteSpace: 'nowrap' }}>{dur(l.ms)} · {pct(plannedMs ? l.ms / plannedMs : null, 1)}</span>
          </div>
          <div style={{ height: 8, borderRadius: 5, background: 'var(--line-2)', overflow: 'hidden' }}>
            <div style={{ width: `${(l.ms / top) * 100}%`, height: '100%', borderRadius: 5, background: l.category === 'performance' ? 'var(--opt)' : 'var(--brand-500)' }} />
          </div>
        </div>
      ))}
      <div className="row muted" style={{ gap: 16, fontSize: 12 }}>
        <span className="row" style={{ gap: 6 }}><i className="dot" style={{ background: 'var(--brand-500)' }} />Availability loss</span>
        <span className="row" style={{ gap: 6 }}><i className="dot" style={{ background: 'var(--opt)' }} />Slow cycles (performance)</span>
      </div>
    </div>
  )
}
