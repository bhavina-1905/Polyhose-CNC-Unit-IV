import type { LiveState, OeeResult } from '../../shared/types.ts'

export const pct = (v: number | null | undefined, digits = 1): string =>
  v === null || v === undefined || Number.isNaN(v) ? '—' : `${(v * 100).toFixed(digits)}%`

export const num = (v: number | null | undefined, digits = 0): string =>
  v === null || v === undefined || Number.isNaN(v) ? '—' : v.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits })

export function dur(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

export function clock(ms: number, offsetMin: number): string {
  const d = new Date(ms + offsetMin * 60_000)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

export function oeeBand(v: number | null | undefined): 'good' | 'warn' | 'bad' | 'none' {
  if (v === null || v === undefined) return 'none'
  return v >= 0.85 ? 'good' : v >= 0.6 ? 'warn' : 'bad'
}
export const bandColor = (v: number | null | undefined): string =>
  ({ good: 'var(--good)', warn: 'var(--warn)', bad: 'var(--bad)', none: 'var(--off)' })[oeeBand(v)]

export const STATE_LABEL: Record<LiveState, string> = {
  running: 'Running', hold: 'Feed hold', alarm: 'Alarm', stopped: 'Idle / stopped', offline: 'No data',
}
export const STATE_COLOR: Record<LiveState, string> = {
  running: 'var(--run)', hold: 'var(--hold)', alarm: 'var(--alarm)', stopped: 'var(--opt)', offline: 'var(--off)',
}
export const STATE_HEX: Record<LiveState, string> = {
  running: '#1fa356', hold: '#eab308', alarm: '#dc3b32', stopped: '#f4c95d', offline: '#4a554e',
}

/** Controller cycle timer (D20) arrives in milliseconds. */
export function cycleClock(ms: number | null): string {
  // Some controllers expose a cumulative timer on this channel; only show plausible per-cycle values (< 6 h).
  if (ms === null || ms < 0 || ms > 6 * 3_600_000) return '—'
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}` // neutralise spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function download(name: string, text: string, type = 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const sumLoss = (o: OeeResult, cat: 'availability' | 'performance'): number =>
  o.losses.filter((l) => l.category === cat).reduce((a, l) => a + l.ms, 0)

// ---- plant-local date / time formatting (12-hour clock) ----
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const p2 = (n: number): string => String(n).padStart(2, '0')
const local = (ms: number, off: number): Date => new Date(ms + off * 60_000)

export function time12(ms: number, off: number): string {
  const d = local(ms, off)
  const h = d.getUTCHours()
  return `${h % 12 || 12}:${p2(d.getUTCMinutes())} ${h >= 12 ? 'PM' : 'AM'}`
}
export function dateShort(ms: number, off: number): string {
  const d = local(ms, off)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
export function dateLong(ms: number, off: number): string {
  return `${DAYS[local(ms, off).getUTCDay()]}, ${dateShort(ms, off)}`
}
export const localDay = (ms: number, off: number): string => local(ms, off).toISOString().slice(0, 10)

/** "Wed, 16 Dec 2026 · 11:00 PM – 11:31 PM" for one day, else "Wed, 16 Dec, 10:00 PM – Thu, 17 Dec 2026, 12:39 AM". */
export function rangeLabel(start: number, end: number, live: boolean, off: number): string {
  const e = live ? end : end - 60_000 // exclusive midnight ends read better as 11:59 PM
  if (localDay(start, off) === localDay(e, off)) return `${dateLong(start, off)} · ${time12(start, off)} – ${time12(e, off)}`
  const noYear = (ms: number) => dateLong(ms, off).replace(/ \d{4}$/, '')
  return `${noYear(start)}, ${time12(start, off)} – ${dateLong(e, off)}, ${time12(e, off)}`
}
