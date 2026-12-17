import type { AppConfig, ShiftDef, Win } from './types.ts'

export interface ShiftWindow extends Win { label: string; date: string; shiftId: string }

const MIN = 60_000
const DAY = 24 * 60 * MIN

export function hhmm(s: string): number {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}

/** epoch ms of plant-local wall clock (y-m-d + minutes since midnight) */
export function localToEpoch(date: string, minutes: number, offsetMin: number): number {
  const [y, mo, d] = date.split('-').map(Number)
  return Date.UTC(y, mo - 1, d, 0, minutes) - offsetMin * MIN
}

export function epochToLocalDate(ms: number, offsetMin: number): string {
  return new Date(ms + offsetMin * MIN).toISOString().slice(0, 10)
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function shiftBounds(sh: ShiftDef, date: string, off: number): { start: number; fullEnd: number } {
  const start = localToEpoch(date, hhmm(sh.start), off)
  let len = hhmm(sh.end) - hhmm(sh.start)
  if (len <= 0) len += 24 * 60 // overnight shift
  return { start, fullEnd: start + len * MIN }
}

/** The shift (and its production date) that contains `now`. */
export function currentShift(cfg: AppConfig, now: number): { date: string; shiftId: string } {
  const today = epochToLocalDate(now, cfg.utcOffsetMinutes)
  for (const date of [addDays(today, -1), today]) {
    for (const sh of cfg.shifts) {
      const { start, fullEnd } = shiftBounds(sh, date, cfg.utcOffsetMinutes)
      if (now >= start && now < fullEnd) return { date, shiftId: sh.id }
    }
  }
  return { date: today, shiftId: cfg.shifts[0].id }
}

/** Resolve a shift/day selection into an epoch window clipped to `now`. */
export function resolveWindow(cfg: AppConfig, date: string, shiftId: string, now: number): ShiftWindow {
  const off = cfg.utcOffsetMinutes
  let start: number
  let fullEnd: number
  let label: string
  if (shiftId === 'day') {
    const first = shiftBounds(cfg.shifts[0], date, off)
    start = first.start
    fullEnd = first.start + DAY
    label = `Production day ${date}`
  } else {
    const sh = cfg.shifts.find((s) => s.id === shiftId)
    if (!sh) throw new Error('unknown shift')
    ;({ start, fullEnd } = shiftBounds(sh, date, off))
    label = `${sh.name} · ${date}`
  }
  return { start, fullEnd, end: Math.min(fullEnd, now), label, date, shiftId }
}

/** Planned breaks as epoch intervals overlapping [start, end]. */
export function breakIntervals(cfg: AppConfig, start: number, end: number): [number, number][] {
  const off = cfg.utcOffsetMinutes
  const out: [number, number][] = []
  const firstDay = epochToLocalDate(start, off)
  for (const date of [addDays(firstDay, -1), firstDay, addDays(firstDay, 1), addDays(firstDay, 2)]) {
    for (const b of cfg.breaks) {
      const bs = localToEpoch(date, hhmm(b.start), off)
      let len = hhmm(b.end) - hhmm(b.start)
      if (len <= 0) len += 24 * 60
      const be = bs + len * MIN
      if (be > start && bs < end) out.push([Math.max(bs, start), Math.min(be, end)])
    }
  }
  return out.sort((a, b) => a[0] - b[0])
}
