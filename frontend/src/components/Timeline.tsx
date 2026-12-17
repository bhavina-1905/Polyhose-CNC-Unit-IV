import { useState } from 'react'
import type { TimelineKind, TimelineSeg } from '../../shared/types.ts'
import { clock, dur } from '../lib/format.ts'

export const KIND: Record<TimelineKind, { label: string; color: string }> = {
  run: { label: 'Cycle start (running)', color: 'var(--run)' },
  hold: { label: 'Feed hold', color: 'var(--hold)' },
  stop: { label: 'Stopped', color: 'var(--stop)' },
  idle: { label: 'Idle / reset (load–unload)', color: '#cfd6d0' },
  alarm: { label: 'Alarm', color: 'var(--alarm)' },
  estop: { label: 'Emergency stop', color: '#8f1d17' },
  restart: { label: 'CNC power-off restart', color: '#3f4f63' },
  nodata: { label: 'No data (outage)', color: 'repeating-linear-gradient(45deg,#e3e8e4,#e3e8e4 4px,#cdd4ce 4px,#cdd4ce 8px)' },
}

export function Timeline({ segs, start, end, offset, height = 34 }: { segs: TimelineSeg[]; start: number; end: number; offset: number; height?: number }) {
  const [tip, setTip] = useState<{ x: number; seg: TimelineSeg } | null>(null)
  const span = Math.max(1, end - start)
  const ticks: number[] = []
  const first = Math.ceil((start + offset * 60_000) / 3_600_000) * 3_600_000 - offset * 60_000
  for (let t = first; t < end; t += 3_600_000) ticks.push(t)
  return (
    <div>
      <div style={{ position: 'relative', height, borderRadius: 8, overflow: 'hidden', background: 'var(--line-2)' }} onMouseLeave={() => setTip(null)}>
        {segs.map((g, i) => (
          <div
            key={i}
            onMouseMove={(e) => setTip({ x: e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left, seg: g })}
            style={{ position: 'absolute', left: `${((g.s - start) / span) * 100}%`, width: `${Math.max(0.15, ((g.e - g.s) / span) * 100)}%`, top: 0, bottom: 0, background: KIND[g.kind].color }}
          />
        ))}
        {tip && (
          <div style={{ position: 'absolute', left: Math.min(tip.x, 9999), top: -2, transform: 'translate(-50%,-100%)', pointerEvents: 'none', background: 'var(--ink)', color: '#fff', padding: '5px 9px', borderRadius: 7, fontSize: 12, whiteSpace: 'nowrap', zIndex: 3 }}>
            {KIND[tip.seg.kind].label} · {clock(tip.seg.s, offset)}–{clock(tip.seg.e, offset)} · {dur(tip.seg.e - tip.seg.s)}{tip.seg.program ? ` · O${tip.seg.program}` : ''}
          </div>
        )}
      </div>
      <div style={{ position: 'relative', height: 18, marginTop: 4 }}>
        {ticks.map((t) => (
          <span key={t} className="muted" style={{ position: 'absolute', left: `${((t - start) / span) * 100}%`, transform: 'translateX(-50%)', fontSize: 11 }}>{clock(t, offset)}</span>
        ))}
      </div>
    </div>
  )
}

export function Legend({ kinds }: { kinds: TimelineKind[] }) {
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 14, fontSize: 12.5 }}>
      {kinds.map((k) => (
        <span key={k} className="row" style={{ gap: 6 }}>
          <span style={{ width: 12, height: 12, borderRadius: 3, background: KIND[k].color, display: 'inline-block' }} />
          {KIND[k].label}
        </span>
      ))}
    </div>
  )
}
