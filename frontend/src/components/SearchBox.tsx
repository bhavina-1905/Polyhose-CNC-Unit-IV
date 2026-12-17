import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppConfig, LiveMachine, Machine } from '../../shared/types.ts'
import { STATE_LABEL } from '../lib/format.ts'
import { href, withSelection, type Selection } from '../lib/router.ts'
import { SearchIcon } from './Icons.tsx'

interface Item { group: string; label: string; sub?: string; href: string; state?: string; score: number }

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

const PAGES = [
  { label: 'Overview', sub: 'OEE tiles and digital twin', href: '/', kw: 'home dashboard landing twin plant division' },
  { label: 'KPIs', sub: 'TEEP, loss waterfall, alarms, changeovers, heatmap', href: '/kpis', kw: 'teep utilisation heatmap alarm pareto changeover micro stop drift cutting startup gateway waterfall' },
  { label: 'Machine health', sub: 'Temperature and load trends, repeat alarms, maintenance', href: '/health', kw: 'maintenance temperature load trend anomaly repeat alarm gateway service due' },
  { label: 'Maintenance & health settings', sub: 'Settings · service intervals, temperature limits', href: '/settings?tab=maint', kw: 'maintenance service interval hours limit temperature' },
  { label: 'Reports', sub: 'Build, run and export reports', href: '/reports', kw: 'report export csv print download' },
  { label: 'Settings', sub: 'Cycle times, shifts, loss codes, lines', href: '/settings', kw: 'configure config' },
  { label: 'Ideal cycle times', sub: 'Settings · per O-number', href: '/settings?tab=cycle', kw: 'standard cycle time product performance onumber' },
  { label: 'Shifts & breaks', sub: 'Settings · planned production time', href: '/settings?tab=shifts', kw: 'shift timings planned break' },
  { label: 'Loss codes', sub: 'Settings · 16 losses fault codes', href: '/settings?tab=loss', kw: 'fault 16 losses downtime reasons' },
  { label: 'Lines', sub: 'Settings · group CT machines', href: '/settings?tab=lines', kw: 'production line ct group' },
  { label: 'Data rules', sub: 'Settings · power outage gap', href: '/settings?tab=data', kw: 'power outage no data gap' },
]
const KPIS = [
  { label: 'Availability: how it is calculated', href: '/kpi/availability', kw: 'availability run time planned production downtime' },
  { label: 'Performance: how it is calculated', href: '/kpi/performance', kw: 'performance ideal cycle time speed slow' },
  { label: 'Quality: how it is calculated', href: '/kpi/quality', kw: 'quality good parts rejected rework scrap' },
]

function score(q: string, text: string): number {
  const t = norm(text)
  if (!q || !t) return 0
  if (t === q) return 100
  if (t.startsWith(q)) return 80
  if (t.includes(q)) return 50
  return 0
}

function build(q: string, machines: Machine[], live: Map<string, LiveMachine>, cfg: AppConfig, sel: Selection): Item[] {
  const qn = norm(q)
  if (!qn) return []
  const out: Item[] = []
  const m = /^(ct|sh)0*(\d+)$/.exec(qn)

  // machines: by name (ct3 / ct-003 / sh1), by live state ("alarm"), by running product
  for (const mc of machines) {
    const l = live.get(mc.id)
    let s = m ? (mc.type === m[1].toUpperCase() && mc.number === Number(m[2]) ? 100 : 0) : 0
    s = Math.max(s, score(qn, mc.name), score(qn, mc.id))
    if (!s && qn.length >= 3 && l && l.state !== 'offline') s = Math.max(score(qn, STATE_LABEL[l.state]) - 30, 0)
    if (s) out.push({ group: 'Machines', label: mc.name, sub: `${mc.type === 'CT' ? 'CNC turning centre' : 'Jobber Elite J 300 LM'} · ${l ? STATE_LABEL[l.state] : 'No data'}${l?.program ? ` · O${l.program}` : ''}`, href: withSelection(`/machine/${mc.id}`, sel), state: l?.state ?? 'offline', score: s })
  }
  // products (O-numbers): running now, or configured
  const progs = new Map<string, string[]>()
  for (const [id, l] of live) if (l.program && l.state !== 'offline') progs.set(l.program, [...(progs.get(l.program) ?? []), machines.find((x) => x.id === id)?.name ?? id])
  for (const k of Object.keys(cfg.idealCycleTimes)) if (!progs.has(k)) progs.set(k, [])
  const digits = qn.replace(/^o/, '')
  for (const [p, on] of progs) {
    const name = cfg.idealCycleTimes[p]?.name ?? ''
    const s = Math.max(/^\d+$/.test(digits) ? score(digits, p) : 0, name ? score(qn, name) : 0)
    if (s) {
      const first = machines.find((x) => x.name === on[0])
      out.push({ group: 'Products (O-number)', label: `O${p}${name ? ` · ${name}` : ''}`, sub: on.length ? `Running on ${on.slice(0, 3).join(', ')}${on.length > 3 ? ` +${on.length - 3}` : ''}` : 'Not running now', href: first ? withSelection(`/machine/${first.id}`, sel) : href('/settings', { tab: 'cycle' }), score: s - 5 })
    }
  }
  for (const p of PAGES) { const s = Math.max(score(qn, p.label), score(qn, p.kw) - 20); if (s > 0) out.push({ group: 'Pages & settings', label: p.label, sub: p.sub, href: `#${p.href}`, score: s }) }
  for (const k of KPIS) { const s = Math.max(score(qn, k.label), score(qn, k.kw) - 20); if (s > 0) out.push({ group: 'KPIs', label: k.label, href: withSelection(k.href, sel), score: s }) }
  for (const l of cfg.lossCodes) { const s = Math.max(score(qn, l.name), qn === String(l.code) ? 40 : 0); if (s > 0) out.push({ group: 'Loss codes', label: `${l.code}. ${l.name}`, sub: l.category, href: href('/settings', { tab: 'loss' }), score: s - 10 }) }
  for (const sh of cfg.shifts) { const s = Math.max(score(qn, sh.name), score(qn, `shift${sh.id}`)); if (s > 0) out.push({ group: 'Pages & settings', label: sh.name, sub: `${sh.start} – ${sh.end} · Settings`, href: href('/settings', { tab: 'shifts' }), score: s - 10 }) }
  return out
}

const LIMITS: Record<string, number> = { Machines: 8, 'Products (O-number)': 4, 'Pages & settings': 5, KPIs: 3, 'Loss codes': 4 }

export function SearchBox({ machines, live, cfg, sel }: { machines: Machine[]; live: Map<string, LiveMachine>; cfg: AppConfig; sel: Selection }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)

  const items = useMemo(() => {
    const all = build(q, machines, live, cfg, sel).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, undefined, { numeric: true }))
    const counts: Record<string, number> = {}
    const kept = all.filter((i) => (counts[i.group] = (counts[i.group] ?? 0) + 1) <= (LIMITS[i.group] ?? 4))
    const order = ['Machines', 'Products (O-number)', 'KPIs', 'Pages & settings', 'Loss codes']
    return kept.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
  }, [q, machines, live, cfg, sel])

  useEffect(() => { setIdx(0) }, [q])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); input.current?.focus(); input.current?.select() }
    }
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('keydown', key)
    document.addEventListener('mousedown', down)
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('mousedown', down) }
  }, [])

  const go = (i: Item) => { window.location.hash = i.href.replace(/^#/, ''); setQ(''); setOpen(false); input.current?.blur() }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter' && items[idx]) go(items[idx])
    else if (e.key === 'Escape') { setOpen(false); input.current?.blur() }
  }

  let last = ''
  return (
    <div className="search" ref={box} role="search">
      <SearchIcon size={17} />
      <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onKeyDown={onKey}
        placeholder="Search CT, SH, O-number, pages…" aria-label="Search" role="combobox" aria-expanded={open && q.length > 0} aria-controls="search-results" autoComplete="off" />
      <kbd>/</kbd>
      {open && q.trim() && (
        <ul className="search-pop" id="search-results" role="listbox">
          {items.length === 0 && <li className="muted" style={{ padding: '14px 16px' }}>No matches for “{q}”. Try CT-003, SH-01, O7896, “alarm” or “settings”.</li>}
          {items.map((it, i) => {
            const head = it.group !== last ? it.group : null
            last = it.group
            return (
              <li key={`${it.group}-${it.label}-${i}`} role="presentation">
                {head && <div className="search-group">{head}</div>}
                <a role="option" aria-selected={i === idx} className={i === idx ? 'on' : ''} href={it.href} onMouseEnter={() => setIdx(i)} onClick={(e) => { e.preventDefault(); go(it) }}>
                  {it.state && <i className={`dot ${it.state}`} />}
                  <span className="grow"><b>{it.label}</b>{it.sub && <small>{it.sub}</small>}</span>
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
