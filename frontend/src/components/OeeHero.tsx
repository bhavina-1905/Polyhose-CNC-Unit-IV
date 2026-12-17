import type { OeeResult } from '../../shared/types.ts'
import { bandColor, dur, num, pct } from '../lib/format.ts'
import { ChevronIcon, KPI_ICON } from './Icons.tsx'
import { OeeRing } from './OeeRing.tsx'

export type Kpi = 'availability' | 'performance' | 'quality'
const TITLE: Record<Kpi, string> = { availability: 'Availability', performance: 'Performance', quality: 'Quality' }
const LETTER: Record<Kpi, string> = { availability: 'A', performance: 'P', quality: 'Q' }

function content(o: OeeResult) {
  return {
    availability: {
      value: o.availability, formula: 'Run time ÷ planned production time', detail: `${dur(o.runMs)} ÷ ${dur(o.plannedMs)}`,
      warn: o.noDataMs > 0 ? `${dur(o.noDataMs)} no data (power outage) counted as downtime` : undefined,
    },
    performance: {
      value: o.performance, formula: 'Ideal cycle time × parts ÷ run time',
      detail: o.knownRunMs > 0 ? `${dur(o.idealMs)} ÷ ${dur(o.knownRunMs)} · ${num(o.knownParts)} parts` : `${num(o.partsMade)} parts made`,
      warn: o.performance === null ? 'Ideal cycle times not set yet (Settings → Ideal cycle times)' : o.knownParts < o.partsMade ? `${num(o.partsMade - o.knownParts)} parts have no ideal cycle time yet` : undefined,
    },
    quality: {
      value: o.quality, formula: 'Good parts ÷ total parts',
      detail: `${num(o.goodParts)} ÷ ${num(o.partsMade)} parts${o.rejects ? ` · ${num(o.rejects)} rejected` : ''}`,
      warn: o.qualityAssumed ? 'Assumed 100%: no rejected parts entered yet' : undefined,
    },
  } satisfies Record<Kpi, { value: number | null; formula: string; detail: string; warn?: string }>
}

function TileTitle({ k }: { k: Kpi }) {
  const Icon = KPI_ICON[k]
  return (
    <div className="tile-title">
      <span className="tile-icon"><Icon size={20} /></span>
      <h3>{TITLE[k]}</h3>
      <span className="chip tile-letter">{LETTER[k]}</span>
      <span className="tile-more">How it’s calculated <ChevronIcon size={14} /></span>
    </div>
  )
}

/** Three tiles in one compact row. Each opens the "how it is calculated / what is pulling it down" page. */
export function CompactTiles({ o, kpiHref }: { o: OeeResult; kpiHref: (k: Kpi) => string }) {
  const c = content(o)
  return (
    <div className="ctiles">
      {(['availability', 'performance', 'quality'] as Kpi[]).map((k) => (
        <a key={k} href={kpiHref(k)} className="card ctile tile-link" aria-label={`${TITLE[k]} ${pct(c[k].value)}. How it is calculated`}>
          <TileTitle k={k} />
          <div className="row" style={{ alignItems: 'flex-end', gap: 14 }}>
            <div className="big" style={{ color: c[k].value === null ? 'var(--muted)' : 'var(--ink)' }}>
              {c[k].value === null ? '—' : (c[k].value! * 100).toFixed(1)}{c[k].value !== null && <span>%</span>}
            </div>
            <div className="grow muted" style={{ fontSize: 12.5, lineHeight: 1.35, paddingBottom: 3 }}>
              <div>{c[k].formula}</div>
              <div style={{ color: 'var(--ink-2)', fontWeight: 600 }}>{c[k].detail}</div>
            </div>
          </div>
          <div style={{ height: 5, borderRadius: 4, background: 'var(--line-2)', overflow: 'hidden' }}>
            <div style={{ width: `${(c[k].value ?? 0) * 100}%`, height: '100%', background: bandColor(c[k].value), transition: 'width .6s cubic-bezier(.2,.8,.2,1)' }} />
          </div>
          <div className="ctile-warn" title={c[k].warn}>{c[k].warn ?? ' '}</div>
        </a>
      ))}
    </div>
  )
}

/** Larger version with the OEE ring (machine page). */
export function OeeHero({ o, scopeLabel, kpiHref }: { o: OeeResult; scopeLabel: string; kpiHref: (k: Kpi) => string }) {
  const c = content(o)
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 300px) repeat(3, minmax(0, 1fr))', gap: 16 }} className="oee-hero">
      <section className="card pad" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, justifyContent: 'center', background: 'linear-gradient(160deg, var(--brand-50), #fff 70%)' }}>
        <div className="eyebrow">OEE · {scopeLabel}</div>
        <OeeRing value={o.oee} size={168} label="OEE" sub={o.oee === null ? 'needs cycle times' : o.knownParts < o.partsMade ? `partial · ${pct(o.partsMade ? o.knownParts / o.partsMade : null, 0)} of parts` : 'overall'} />
        <div className="muted" style={{ fontSize: 12.5, textAlign: 'center' }}>
          Availability × Performance × Quality<br />
          <span className="mono" style={{ color: 'var(--ink-2)', fontWeight: 600 }}>{pct(o.availability, 0)} × {pct(o.performance, 0)} × {pct(o.quality, 0)}</span>
        </div>
      </section>
      {(['availability', 'performance', 'quality'] as Kpi[]).map((k) => (
        <a key={k} href={kpiHref(k)} className="card pad tile-link" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }} aria-label={`${TITLE[k]} ${pct(c[k].value)}. How it is calculated`}>
          <TileTitle k={k} />
          <div style={{ font: '700 44px/1 var(--font-display)', letterSpacing: '-0.03em', color: c[k].value === null ? 'var(--muted)' : 'var(--ink)' }}>
            {c[k].value === null ? '—' : (c[k].value! * 100).toFixed(1)}{c[k].value !== null && <span style={{ fontSize: 20, color: 'var(--muted)', marginLeft: 2 }}>%</span>}
          </div>
          <div style={{ height: 6, borderRadius: 4, background: 'var(--line-2)', overflow: 'hidden' }}>
            <div style={{ width: `${(c[k].value ?? 0) * 100}%`, height: '100%', background: bandColor(c[k].value), transition: 'width .6s cubic-bezier(.2,.8,.2,1)' }} />
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>{c[k].formula}</div>
          <div style={{ fontWeight: 500 }}>{c[k].detail}</div>
          {c[k].warn && <div className="note" style={{ fontSize: 12.5 }}>{c[k].warn}</div>}
        </a>
      ))}
    </div>
  )
}
