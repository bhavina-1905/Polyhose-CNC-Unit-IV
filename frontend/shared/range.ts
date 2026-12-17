// Time-range presets (Current Shift, Yesterday, Previous Month, ...) resolved in plant-local time.
// Shared by the UI (picker label) and the API (the window actually queried).
import type { AppConfig } from './types.ts'
import { addDays, currentShift, epochToLocalDate, hhmm, localToEpoch, shiftBounds } from './time.ts'

export type RangeId =
  | 'custom' | 'current-shift' | 'previous-shift' | 'today' | 'yesterday' | 'current-week' | 'previous-week'
  | 'previous-7-days' | 'current-month' | 'previous-month' | 'previous-3-months' | 'previous-12-months'
  | 'current-year' | 'previous-year'

export const PRESETS: { id: RangeId; label: string; live: boolean }[] = [
  { id: 'custom', label: 'Custom', live: false },
  { id: 'current-shift', label: 'Current Shift', live: true },
  { id: 'previous-shift', label: 'Previous Shift', live: false },
  { id: 'today', label: 'Today', live: true },
  { id: 'yesterday', label: 'Yesterday', live: false },
  { id: 'current-week', label: 'Current Week', live: true },
  { id: 'previous-week', label: 'Previous Week', live: false },
  { id: 'previous-7-days', label: 'Previous 7 Days', live: false },
  { id: 'current-month', label: 'Current Month', live: true },
  { id: 'previous-month', label: 'Previous Month', live: false },
  { id: 'previous-3-months', label: 'Previous 3 Months', live: false },
  { id: 'previous-12-months', label: 'Previous 12 Months', live: false },
  { id: 'current-year', label: 'Current Year', live: true },
  { id: 'previous-year', label: 'Previous Year', live: false },
]
export const RANGE_IDS = new Set<string>(PRESETS.map((p) => p.id))
export const MAX_RANGE_MS = 366 * 24 * 3_600_000

export interface ResolvedRange {
  id: RangeId
  start: number
  end: number // clipped to now
  fullEnd: number
  live: boolean
}

type Cfg = Pick<AppConfig, 'utcOffsetMinutes' | 'shifts'>

function addMonths(date: string, n: number): string {
  const [y, m] = date.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}
function mondayOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay() // 0 = Sunday
  return addDays(date, -((dow + 6) % 7))
}

export function resolveRange(id: RangeId, cfg: Cfg, now: number, custom?: { from: number; to: number }): ResolvedRange {
  const off = cfg.utcOffsetMinutes
  const day = (d: string) => localToEpoch(d, 0, off)
  const today = epochToLocalDate(now, off)
  const span = (from: string, to: string, live = false): ResolvedRange => {
    const start = day(from), fullEnd = day(to)
    return { id, start, fullEnd, end: live ? now : Math.min(fullEnd, now), live }
  }
  switch (id) {
    case 'current-shift': {
      const cur = currentShift(cfg as AppConfig, now)
      const sh = cfg.shifts.find((s) => s.id === cur.shiftId)!
      const b = shiftBounds(sh, cur.date, off)
      return { id, start: b.start, fullEnd: b.fullEnd, end: now, live: true }
    }
    case 'previous-shift': {
      const cur = currentShift(cfg as AppConfig, now)
      const curStart = shiftBounds(cfg.shifts.find((s) => s.id === cur.shiftId)!, cur.date, off).start
      let best: { start: number; fullEnd: number } | null = null
      for (const date of [addDays(cur.date, -2), addDays(cur.date, -1), cur.date])
        for (const s of cfg.shifts) {
          const b = shiftBounds(s, date, off)
          if (b.fullEnd <= curStart && (!best || b.fullEnd > best.fullEnd)) best = b
        }
      const b = best ?? { start: curStart - 8 * 3_600_000, fullEnd: curStart }
      return { id, start: b.start, fullEnd: b.fullEnd, end: Math.min(b.fullEnd, now), live: false }
    }
    case 'today': return span(today, addDays(today, 1), true)
    case 'yesterday': return span(addDays(today, -1), today)
    case 'current-week': return span(mondayOf(today), addDays(mondayOf(today), 7), true)
    case 'previous-week': return span(addDays(mondayOf(today), -7), mondayOf(today))
    case 'previous-7-days': return span(addDays(today, -7), today)
    case 'current-month': { const m = `${today.slice(0, 7)}-01`; return span(m, addMonths(m, 1), true) }
    case 'previous-month': { const m = `${today.slice(0, 7)}-01`; return span(addMonths(m, -1), m) }
    case 'previous-3-months': { const m = `${today.slice(0, 7)}-01`; return span(addMonths(m, -3), m) }
    case 'previous-12-months': { const m = `${today.slice(0, 7)}-01`; return span(addMonths(m, -12), m) }
    case 'current-year': return span(`${today.slice(0, 4)}-01-01`, `${Number(today.slice(0, 4)) + 1}-01-01`, true)
    case 'previous-year': return span(`${Number(today.slice(0, 4)) - 1}-01-01`, `${today.slice(0, 4)}-01-01`)
    default: {
      const from = custom?.from ?? now - 8 * 3_600_000
      const to = custom?.to ?? now
      return { id: 'custom', start: from, fullEnd: to, end: Math.min(to, now), live: false }
    }
  }
}

/** Start/end of the shift `shiftId` on plant-local `date`, as epoch ms. */
export function shiftWindow(cfg: Cfg, date: string, shiftId: string): { start: number; end: number } | null {
  const s = cfg.shifts.find((x) => x.id === shiftId)
  if (!s) return null
  const b = shiftBounds(s, date, cfg.utcOffsetMinutes)
  return { start: b.start, end: b.fullEnd }
}
export { hhmm }
