import { bandColor, pct } from '../lib/format.ts'

interface Props { value: number | null; size?: number; stroke?: number; label?: string; sub?: string }

export function OeeRing({ value, size = 160, stroke = 14, label, sub }: Props) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const v = value === null ? 0 : Math.max(0, Math.min(1, value))
  return (
    <div style={{ position: 'relative', width: size, height: size, flex: 'none' }} role="img" aria-label={`${label ?? 'Value'} ${pct(value)}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line-2)" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={bandColor(value)} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${c * v} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray 0.6s cubic-bezier(.2,.8,.2,1), stroke 0.3s' }}
        />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div>
          <div style={{ font: `700 ${size * 0.25}px/1 var(--font-display)`, letterSpacing: '-0.03em' }}>{value === null ? '—' : (value * 100).toFixed(0)}
            {value !== null && <span style={{ fontSize: size * 0.11, marginLeft: 1, color: 'var(--muted)', fontWeight: 600 }}>%</span>}
          </div>
          {sub && <div className="eyebrow" style={{ marginTop: 6 }}>{sub}</div>}
        </div>
      </div>
    </div>
  )
}
