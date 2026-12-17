import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppConfig } from '../../shared/types.ts'
import { PRESETS, resolveRange, shiftWindow, type RangeId } from '../../shared/range.ts'
import { addDays, epochToLocalDate, localToEpoch } from '../../shared/time.ts'
import { rangeLabel } from '../lib/format.ts'
import { applyRange, type Selection } from '../lib/router.ts'
import { CalendarIcon, ChevronIcon } from './Icons.tsx'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const p2 = (n: number): string => String(n).padStart(2, '0')

const minutesOfDay = (ms: number, off: number): number => {
  const d = new Date(ms + off * 60_000)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}
const hm = (min: number): string => `${p2(Math.floor(min / 60))}:${p2(min % 60)}`
const dmy = (date: string): string => date.split('-').reverse().join('-')

function timeOptions(extra: number): string[] {
  const all = new Set<number>()
  for (let m = 0; m < 24 * 60; m += 15) all.add(m)
  all.add(23 * 60 + 59)
  all.add(extra)
  return [...all].sort((a, b) => a - b).map(hm)
}

interface Props { cfg: AppConfig; sel: Selection; now: number }

export function DateRangePicker({ cfg, sel, now }: Props) {
  const off = cfg.utcOffsetMinutes
  const current = useMemo(
    () => resolveRange(sel.r as RangeId, cfg, now, sel.r === 'custom' ? { from: Number(sel.from), to: Number(sel.to) } : undefined),
    [sel.r, sel.from, sel.to, cfg, now],
  )
  const preset = PRESETS.find((p) => p.id === current.id)!
  const today = epochToLocalDate(now, off)

  const [open, setOpen] = useState(false)
  const [id, setId] = useState<RangeId>(current.id)
  const [start, setStart] = useState(current.start)
  const [end, setEnd] = useState(current.end)
  const [step, setStep] = useState<'start' | 'end'>('start')
  const [view, setView] = useState(() => { const [y, m] = epochToLocalDate(current.start, off).split('-').map(Number); return { y, m: m - 1 } })
  const box = useRef<HTMLDivElement>(null)

  const choose = (pid: RangeId) => {
    setId(pid)
    if (pid !== 'custom') {
      const r = resolveRange(pid, cfg, now)
      setStart(r.start); setEnd(r.end)
      const [y, m] = epochToLocalDate(r.start, off).split('-').map(Number)
      setView({ y, m: m - 1 })
    }
    setStep('start')
  }

  const toggle = () => {
    if (!open) {
      setId(current.id); setStart(current.start); setEnd(current.end); setStep('start')
      const [y, m] = epochToLocalDate(current.start, off).split('-').map(Number)
      setView({ y, m: m - 1 })
    }
    setOpen(!open)
  }
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open])

  const startDate = epochToLocalDate(start, off)
  const endDate = epochToLocalDate(end, off)
  const locked = id !== 'custom'
  const valid = end > start && start < now

  const pickDay = (d: string) => {
    if (d > today) return
    if (locked || step === 'start') {
      setId('custom')
      const sMin = locked ? 0 : minutesOfDay(start, off)
      setStart(localToEpoch(d, sMin, off))
      setEnd(localToEpoch(d, 23 * 60 + 59, off))
      setStep('end')
    } else {
      if (d < startDate) { setStart(localToEpoch(d, minutesOfDay(start, off), off)); setEnd(localToEpoch(startDate, 23 * 60 + 59, off)) }
      else setEnd(localToEpoch(d, minutesOfDay(end, off), off))
      setStep('start')
    }
  }
  const setTime = (which: 'start' | 'end', value: string) => {
    const [h, m] = value.split(':').map(Number)
    setId('custom')
    if (which === 'start') setStart(localToEpoch(startDate, h * 60 + m, off))
    else setEnd(localToEpoch(endDate, h * 60 + m, off))
  }
  const quickShift = (shiftId: string) => {
    const w = shiftWindow(cfg, startDate, shiftId)
    if (!w) return
    setId('custom'); setStart(w.start); setEnd(Math.min(w.end, now)); setStep('start')
  }
  const apply = () => {
    if (id !== 'custom') applyRange(id)
    else applyRange('custom', start, Math.min(end, now))
    setOpen(false)
  }

  // calendar cells (Monday first)
  const cells = useMemo(() => {
    const first = `${view.y}-${p2(view.m + 1)}-01`
    const dow = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7
    const out: { date: string; inMonth: boolean }[] = []
    for (let i = 0; i < 42; i++) { const date = addDays(first, i - dow); out.push({ date, inMonth: Number(date.slice(5, 7)) === view.m + 1 }) }
    return out
  }, [view])
  const shiftView = (n: number) => setView((v) => { const d = new Date(Date.UTC(v.y, v.m + n, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() } })

  const label = rangeLabel(current.start, current.end, current.live, off)

  return (
    <div className="rp" ref={box}>
      <button className="rp-trigger" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label={`Time range: ${preset.label}. ${label}`}>
        <span className="rp-dur">Duration:</span>
        <span className="rp-pill">{preset.label}</span>
        <span className="rp-label">{label}</span>
        {current.live && <span className="live-btn" title="Live: updating in real time"><i />Live</span>}
        <CalendarIcon size={18} />
      </button>
      {open && (
        <div className="rp-pop" role="dialog" aria-label="Choose time range">
          <ul className="rp-presets">
            {PRESETS.map((p) => (
              <li key={p.id}><button className={id === p.id ? 'on' : ''} onClick={() => choose(p.id)}>{p.label}{p.live && <i className="dot running" title="Live" style={{ marginLeft: 8, width: 7, height: 7 }} />}</button></li>
            ))}
          </ul>
          <div className="rp-main">
            <div className="rp-fields">
              <label>Start Date *<input readOnly value={dmy(startDate)} aria-label="Start date" /></label>
              <label>Start Time *
                <select value={hm(minutesOfDay(start, off))} disabled={locked} onChange={(e) => setTime('start', e.target.value)} aria-label="Start time">
                  {timeOptions(minutesOfDay(start, off)).map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label>End Date *<input readOnly value={dmy(endDate)} aria-label="End date" /></label>
              <label>End Time *
                <select value={hm(minutesOfDay(end, off))} disabled={locked} onChange={(e) => setTime('end', e.target.value)} aria-label="End time">
                  {timeOptions(minutesOfDay(end, off)).map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
            </div>
            {!locked && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="muted" style={{ fontSize: 12.5 }}>Quick fill for {dmy(startDate)}:</span>
                {cfg.shifts.map((s) => <button key={s.id} className="btn" style={{ padding: '3px 10px', fontSize: 12.5 }} onClick={() => quickShift(s.id)}>{s.name} ({s.start}–{s.end})</button>)}
              </div>
            )}
            <div className="rp-cal">
              <div className="rp-calhead">
                <button className="btn" onClick={() => shiftView(-1)} aria-label="Previous month"><ChevronIcon dir="left" size={16} /></button>
                <b>{MONTHS[view.m]} {view.y}</b>
                <button className="btn" onClick={() => shiftView(1)} aria-label="Next month"><ChevronIcon size={16} /></button>
              </div>
              <div className="rp-grid" role="grid">
                {DOW.map((d) => <span key={d} className="rp-dow">{d}</span>)}
                {cells.map(({ date, inMonth }) => {
                  const future = date > today
                  const isStart = date === startDate, isEnd = date === endDate
                  const between = date > startDate && date < endDate
                  return (
                    <button key={date} disabled={future} onClick={() => pickDay(date)} aria-label={dmy(date)} aria-pressed={isStart || isEnd}
                      className={`rp-day ${inMonth ? '' : 'out'} ${isStart ? 'edge s' : ''} ${isEnd ? 'edge e' : ''} ${between ? 'mid' : ''} ${date === today ? 'today' : ''}`}>
                      {Number(date.slice(8))}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              {locked ? (preset.live ? 'Live range: the end follows the current time.' : 'Preset range. Choose a date to make it custom.') : step === 'end' ? 'Now click an end date.' : 'Click a start date, then an end date.'}
            </div>
            <div className="rp-actions">
              <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn primary" onClick={apply} disabled={!valid}>Apply</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
