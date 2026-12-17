import { dateShort, time12 } from '../lib/format.ts'

/** Parts made per time bucket (hour for a shift, day for a month...). */
export function PartsChart({ data, bucketMs, offset }: { data: { t: number; parts: number }[]; bucketMs: number; offset: number }) {
  const max = Math.max(1, ...data.map((d) => d.parts))
  const daily = bucketMs >= 24 * 3_600_000
  const label = (t: number) => (daily ? dateShort(t, offset).slice(0, -5) : time12(t, offset).replace(':00', ''))
  const every = Math.ceil(data.length / 12)
  return (
    <div role="img" aria-label="Parts made per period" style={{ display: 'flex', alignItems: 'flex-end', gap: data.length > 24 ? 3 : 8, height: 130, minWidth: 0, paddingBottom: 2 }}>
      {data.map((d, i) => (
        <div key={d.t} title={`${label(d.t)}: ${d.parts} parts`} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}>
          {data.length <= 16 && <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{d.parts}</span>}
          <div style={{ width: '100%', height: `${(d.parts / max) * 78}%`, minHeight: d.parts ? 3 : 1, background: d.parts ? 'var(--brand-500)' : 'var(--line)', borderRadius: '4px 4px 2px 2px', transition: 'height .5s' }} />
          <span className="muted" style={{ fontSize: 11, width: 0, height: 14, display: 'flex', justifyContent: 'center', whiteSpace: 'nowrap', overflow: 'visible' }}>{i % every === 0 ? label(d.t) : ''}</span>
        </div>
      ))}
    </div>
  )
}
