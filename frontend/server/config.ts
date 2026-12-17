import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AppConfig, LossCode } from '../shared/types.ts'

const DATA_DIR = join(process.cwd(), 'server', 'data')
const CONFIG_FILE = join(DATA_DIR, 'config.json')
const REJECTS_FILE = join(DATA_DIR, 'rejects.json')
const OBSERVED_FILE = join(DATA_DIR, 'observed.json')

// Default 16 major losses (TPM). Placeholder until Polyhose confirms its own
// fault-code table and which IOsense sensor carries the code.
const DEFAULT_LOSSES: LossCode[] = [
  { code: 1, name: 'Equipment failure / breakdown', category: 'availability' },
  { code: 2, name: 'Setup and adjustment', category: 'availability' },
  { code: 3, name: 'Tool / insert change', category: 'availability' },
  { code: 4, name: 'Start-up loss', category: 'availability' },
  { code: 5, name: 'Minor stoppage and idling', category: 'performance' },
  { code: 6, name: 'Reduced speed', category: 'performance' },
  { code: 7, name: 'Defects and rework', category: 'quality' },
  { code: 8, name: 'Planned shutdown', category: 'availability' },
  { code: 9, name: 'Management loss (waiting for decision)', category: 'availability' },
  { code: 10, name: 'Operating motion loss', category: 'performance' },
  { code: 11, name: 'Line organisation (waiting for material)', category: 'availability' },
  { code: 12, name: 'Logistics (waiting for transport)', category: 'availability' },
  { code: 13, name: 'Measurement and adjustment', category: 'performance' },
  { code: 14, name: 'Energy loss', category: 'performance' },
  { code: 15, name: 'Yield loss', category: 'quality' },
  { code: 16, name: 'Die / jig / tool loss', category: 'availability' },
]

export function defaultConfig(): AppConfig {
  return {
    utcOffsetMinutes: 330, // IST
    shifts: [
      { id: 'A', name: 'Shift A', start: '06:00', end: '14:00' },
      { id: 'B', name: 'Shift B', start: '14:00', end: '22:00' },
      { id: 'C', name: 'Shift C', start: '22:00', end: '06:00' },
    ],
    breaks: [], // planned breaks: client to confirm
    idealCycleTimes: {}, // per O-number: client to provide
    lossCodes: DEFAULT_LOSSES,
    lossCodeSensor: null,
    lines: [],
    gapSeconds: 60,
    excludeOutageFromPlanned: false,
    maintenance: [],
    health: { tempWarnC: null, tempCritC: null, loadWarnPct: null, repeatAlarmN: 10 },
  }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, file)
}

let cached: AppConfig | null = null

export function getConfig(): AppConfig {
  if (!cached) {
    const d = defaultConfig()
    const f = readJson<Partial<AppConfig>>(CONFIG_FILE, {})
    cached = { ...d, ...f, health: { ...d.health, ...(f.health ?? {}) }, maintenance: f.maintenance ?? d.maintenance }
  }
  return cached
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/** Validate + persist a config submitted from the UI. Throws on bad input. */
export function saveConfig(input: unknown): AppConfig {
  if (!input || typeof input !== 'object') throw new Error('invalid config')
  const c = input as Partial<AppConfig>
  const base = getConfig()
  const next: AppConfig = { ...base }

  if (c.shifts) {
    if (!Array.isArray(c.shifts) || c.shifts.length === 0 || c.shifts.length > 6) throw new Error('shifts: 1-6 required')
    for (const s of c.shifts) if (!HHMM.test(s.start) || !HHMM.test(s.end) || !s.id) throw new Error('shifts: bad time')
    next.shifts = c.shifts.map((s) => ({ id: String(s.id).slice(0, 8), name: String(s.name).slice(0, 40), start: s.start, end: s.end }))
  }
  if (c.breaks) {
    if (!Array.isArray(c.breaks) || c.breaks.length > 20) throw new Error('breaks: max 20')
    for (const b of c.breaks) if (!HHMM.test(b.start) || !HHMM.test(b.end)) throw new Error('breaks: bad time')
    next.breaks = c.breaks.map((b, i) => ({ id: String(b.id || `b${i}`).slice(0, 16), name: String(b.name).slice(0, 40), start: b.start, end: b.end }))
  }
  if (c.idealCycleTimes) {
    const out: AppConfig['idealCycleTimes'] = {}
    for (const [k, v] of Object.entries(c.idealCycleTimes)) {
      if (!/^\d{1,9}$/.test(k)) throw new Error(`program "${k}" must be a number`)
      const ct = Number(v?.ctSec)
      if (!Number.isFinite(ct) || ct <= 0 || ct > 86400) throw new Error(`program ${k}: cycle time must be 1-86400 s`)
      const sh = v.shortSec === undefined || v.shortSec === null || (v.shortSec as unknown) === '' ? undefined : Number(v.shortSec)
      if (sh !== undefined && (!Number.isFinite(sh) || sh <= 0 || sh > 86400)) throw new Error(`program ${k}: short cycle time must be 1-86400 s`)
      out[k] = { ctSec: ct, ...(sh !== undefined ? { shortSec: sh } : {}), ...(v.name ? { name: String(v.name).slice(0, 60) } : {}) }
    }
    next.idealCycleTimes = out
  }
  if (c.lossCodes) {
    if (!Array.isArray(c.lossCodes) || c.lossCodes.length > 64) throw new Error('lossCodes: max 64')
    next.lossCodes = c.lossCodes.map((l) => ({
      code: Number(l.code),
      name: String(l.name).slice(0, 80),
      category: l.category === 'performance' || l.category === 'quality' ? l.category : 'availability',
    }))
  }
  if (c.lossCodeSensor !== undefined) {
    if (c.lossCodeSensor !== null && !/^D\d{1,4}$/.test(c.lossCodeSensor)) throw new Error('lossCodeSensor must look like D123')
    next.lossCodeSensor = c.lossCodeSensor
  }
  if (c.lines) {
    if (!Array.isArray(c.lines) || c.lines.length > 50) throw new Error('lines: max 50')
    next.lines = c.lines.map((l) => ({
      id: String(l.id).slice(0, 24),
      name: String(l.name).slice(0, 40),
      machines: (l.machines ?? []).filter((m) => /^PIPLF_(CT|SH)_\d+$/.test(m)),
    }))
  }
  if (c.gapSeconds !== undefined) {
    const g = Number(c.gapSeconds)
    if (!Number.isFinite(g) || g < 10 || g > 3600) throw new Error('gapSeconds: 10-3600')
    next.gapSeconds = g
  }
  if (c.excludeOutageFromPlanned !== undefined) next.excludeOutageFromPlanned = Boolean(c.excludeOutageFromPlanned)
  if (c.maintenance) {
    if (!Array.isArray(c.maintenance) || c.maintenance.length > 30) throw new Error('maintenance: max 30 tasks')
    next.maintenance = c.maintenance.map((t, i) => {
      const hrs = Number(t.everyHours)
      if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 100000) throw new Error('maintenance: interval must be 1-100000 hours')
      const old = base.maintenance.find((x) => x.id === t.id)
      return {
        id: String(t.id || `m${i}`).slice(0, 24), name: String(t.name).slice(0, 60),
        scope: t.scope === 'CT' || t.scope === 'SH' ? t.scope : 'all',
        counter: t.counter === 'operating' || t.counter === 'power' ? t.counter : 'cutting',
        everyHours: hrs,
        servicedAt: old?.servicedAt ?? null, baselines: old?.baselines ?? {}, // only "mark serviced" may change these
      }
    })
  }
  if (c.health) {
    const lim = (v: unknown, max: number): number | null => { if (v === null || v === undefined || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n <= 0 || n > max) throw new Error('health: limits must be positive numbers'); return n }
    next.health = { tempWarnC: lim(c.health.tempWarnC, 300), tempCritC: lim(c.health.tempCritC, 300), loadWarnPct: lim(c.health.loadWarnPct, 500), repeatAlarmN: Math.round(lim(c.health.repeatAlarmN ?? 10, 1000) ?? 10) }
  }

  writeJson(CONFIG_FILE, next)
  cached = next
  return next
}

/** Record "serviced now": remembers each machine's hour-meter reading so hours since service can be counted. */
export function markServiced(taskId: string, baselines: Record<string, number>): AppConfig {
  const cfg = getConfig()
  const t = cfg.maintenance.find((x) => x.id === taskId)
  if (!t) throw new Error('bad task')
  const next: AppConfig = { ...cfg, maintenance: cfg.maintenance.map((x) => (x.id === taskId ? { ...x, servicedAt: Date.now(), baselines: { ...x.baselines, ...baselines } } : x)) }
  writeJson(CONFIG_FILE, next)
  cached = next
  return next
}

// ---- rejected parts (operator / QC / MES entry). key: machineId|date|shiftId
type Rejects = Record<string, number>
export function getRejects(): Rejects {
  return readJson<Rejects>(REJECTS_FILE, {})
}
export function setRejects(machineId: string, date: string, shiftId: string, qty: number): void {
  if (!/^PIPLF_(CT|SH)_\d+$/.test(machineId)) throw new Error('bad machine')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('bad date')
  if (!/^[A-Za-z0-9]{1,8}$/.test(shiftId)) throw new Error('bad shift')
  if (!Number.isInteger(qty) || qty < 0 || qty > 100000) throw new Error('bad quantity')
  const all = getRejects()
  all[`${machineId}|${date}|${shiftId}`] = qty
  writeJson(REJECTS_FILE, all)
}

// ---- fastest cycle time seen per program (seconds): the provisional "ideal" until standard times are set
type ObservedMap = Record<string, { full?: number; short?: number }>
let observed: ObservedMap | null = null
let observedDirty = false
export function getObserved(): ObservedMap {
  if (!observed) observed = readJson<ObservedMap>(OBSERVED_FILE, {})
  return observed
}
export function mergeObserved(updates: ObservedMap): void {
  const cur = getObserved()
  for (const [prog, u] of Object.entries(updates)) {
    if (!/^\d{1,9}$/.test(prog)) continue
    const c = (cur[prog] ??= {})
    for (const k of ['full', 'short'] as const) {
      const v = u[k]
      if (v && Number.isFinite(v) && v > 1 && (c[k] === undefined || v < c[k]!)) { c[k] = v; observedDirty = true }
    }
  }
  if (observedDirty) {
    observedDirty = false
    try { writeJson(OBSERVED_FILE, cur) } catch { /* non-fatal: keep in memory */ }
  }
}
