import { useState } from 'react'

/** Heat colour: 0 = pale, 1 = brand green. */
function heat(v: number | null): string {
  if (v === null) return 'repeating-linear-gradient(45deg,#f1f3f1,#f1f3f1 3px,#e7ebe8 3px,#e7ebe8 6px)'
  const t = Math.max(0, Math.min(1, v))
  const a = [233, 243, 235], b = [18, 86, 41]
  const c = a.map((x, i) => Math.round(x + (b[i] - x) * t))
  return `rgb(${c[0]} ${c[1]} ${c[2]})`
}

/** Utilisation by hour of day (columns) and day or weekday (rows). */
export function Heatmap({ rows }: { rows: { label: string; cells: (number | null)[] }[] }) {
  const [tip, setTip] = useState<string | null>(null)
  if (!rows.length) return <div className="muted">No data in this period.</div>
  return (
    <div>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '84px repeat(24, minmax(16px, 1fr))', gap: 2, minWidth: 560, alignItems: 'center' }} role="img" aria-label="Utilisation by hour of day">
          <span />
          {Array.from({ length: 24 }, (_, h) => <span key={h} className="muted" style={{ fontSize: 10.5, textAlign: 'center' }}>{h % 3 === 0 ? h : ''}</span>)}
          {rows.map((r) => (
            <div key={r.label} style={{ display: 'contents' }}>
              <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{r.label}</span>
              {r.cells.map((v, h) => (
                <span key={h} onMouseEnter={() => setTip(`${r.label} · ${String(h).padStart(2, '0')}:00 · ${v === null ? 'no data' : `${(v * 100).toFixed(0)}% utilisation`}`)} onMouseLeave={() => setTip(null)}
                  style={{ height: 22, borderRadius: 3, background: heat(v) }} title={`${r.label} ${String(h).padStart(2, '0')}:00 — ${v === null ? 'no data' : `${(v * 100).toFixed(0)}%`}`} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="row muted" style={{ justifyContent: 'space-between', marginTop: 8, fontSize: 12 }}>
        <span style={{ minHeight: 16 }}>{tip ?? 'Hover a cell for details'}</span>
        <span className="row" style={{ gap: 6 }}>0% <i style={{ width: 90, height: 8, borderRadius: 4, background: 'linear-gradient(90deg, rgb(233 243 235), rgb(18 86 41))', display: 'inline-block' }} /> 100%</span>
      </div>
    </div>
  )
}

/** Small line chart with min / max labels. */
export function Spark({ values, color = 'var(--brand-500)', unit = '', height = 54 }: { values: (number | null)[]; color?: string; unit?: string; height?: number }) {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null)
  if (pts.length < 2) return <div className="muted" style={{ height, display: 'grid', placeItems: 'center', fontSize: 12 }}>not enough data</div>
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v))
  const span = hi - lo || 1
  const n = Math.max(1, values.length - 1)
  const d = pts.map((p, k) => `${k ? 'L' : 'M'}${((p.i / n) * 100).toFixed(2)},${(height - 4 - ((p.v - lo) / span) * (height - 10)).toFixed(2)}`).join(' ')
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" width="100%" height={height} role="img" aria-label={`trend from ${lo.toFixed(1)} to ${hi.toFixed(1)} ${unit}`}>
        <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="muted mono" style={{ position: 'absolute', right: 0, top: -2, fontSize: 11 }}>{hi.toFixed(0)}{unit}</span>
      <span className="muted mono" style={{ position: 'absolute', right: 0, bottom: -2, fontSize: 11 }}>{lo.toFixed(0)}{unit}</span>
    </div>
  )
}
