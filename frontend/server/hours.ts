// Hour engine: closed hours are computed once from raw data, stored, and every range is the sum of stored hours
// plus the (small) partial hours at its edges. A background warmer keeps recent hours ready while people use the app.
import { createHash } from 'node:crypto'
import type { Win } from '../shared/types.ts'
import { computeHourAgg, emptyAgg, mergeInto, windowBests, type HourAgg, type TextSample } from '../shared/agg.ts'
import type { Sample } from '../shared/oee.ts'
import { breakIntervals } from '../shared/time.ts'
import { getConfig, getObserved, mergeObserved } from './config.ts'
import type { IoSense } from './iosense.ts'
import { ANALOG_SENSORS, S } from './sensors.ts'
import type { HourStore } from './store.ts'

export const H = 3_600_000

/** Hour buckets follow the plant's local clock (IST is UTC+5:30), so shift and day boundaries land exactly on bucket edges. */
export function gridOff(): number { return (((getConfig().utcOffsetMinutes * 60_000) % H) + H) % H }
export const floorH = (t: number): number => Math.floor((t - gridOff()) / H) * H + gridOff()
export const ceilH = (t: number): number => Math.ceil((t - gridOff()) / H) * H + gridOff()
const DS = 5 // state sampling, seconds
const DS_FINE = 2 // cycle timer and part counter
const DS_SLOW = 60 // temperatures, loads, signal strength
const CHUNK = 6 // hours fetched per request
const SAFE_MS = 120_000 // an hour is stored only once it is this old (late data)

export interface Limiter { run<T>(fn: () => Promise<T>): Promise<T> }
export interface Deps {
  io: IoSense
  limiter: Limiter
  firstSeen(id: string): Promise<number>
  store: HourStore
  machineIds(): Promise<string[]>
  activeIds(): string[] | null
}

interface Core { d0: Sample[]; mode: Sample[]; estop: Sample[]; alarm: Sample[]; program: Sample[]; status: Sample[]; cycle: Sample[]; parts: Sample[] }
const EMPTY: Core = { d0: [], mode: [], estop: [], alarm: [], program: [], status: [], cycle: [], parts: [] }

export interface RangeParts { lead: HourAgg | null; leadAt: number; rows: { hour: number; agg: HourAgg }[]; trail: HourAgg | null; trailAt: number }

export class HourEngine {
  private d: Deps
  private partials = new Map<string, { at: number; v: Promise<HourAgg>; busy?: boolean }>()
  private inflight = new Map<string, Promise<void>>()
  private lastTouch = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private busy = false
  readonly warmHours: number

  constructor(d: Deps, warmHours = Number(process.env.WARM_HOURS ?? 72)) { this.d = d; this.warmHours = warmHours }

  /** Version of everything baked into a stored hour. Changing breaks / gap rules recomputes lazily. */
  ver(): string {
    const c = getConfig()
    return 'v4:' + createHash('sha1').update(JSON.stringify([c.utcOffsetMinutes, c.breaks, c.gapSeconds, c.excludeOutageFromPlanned, c.lossCodeSensor, c.lossCodes.map((l) => [l.code, l.name])])).digest('hex').slice(0, 8)
  }

  // ------------------------------------------------------------------ raw fetch + compute
  private get(id: string, sensor: string, s: number, e: number, ds: number): Promise<Sample[]> {
    return this.d.limiter.run(() => this.d.io.series(id, sensor, s, e, ds))
  }

  private async fetchCore(id: string, s: number, e: number): Promise<Core | null> {
    const d0 = await this.get(id, S.runState, s, e, DS)
    if (!d0.length) return null // off / not commissioned: skip the other sensors
    const [mode, estop, alarm, program, status, cycle, parts] = await Promise.all([
      this.get(id, S.mode, s, e, DS), this.get(id, S.estop, s, e, DS), this.get(id, S.alarm, s, e, DS), this.get(id, S.program, s, e, DS),
      this.get(id, S.status, s, e, DS).catch(() => [] as Sample[]), this.get(id, S.cycle, s, e, DS_FINE), this.get(id, S.total, s, e, DS_FINE),
    ])
    return { d0, mode, estop, alarm, program, status, cycle, parts }
  }

  private async fetchAnalog(id: string, s: number, e: number): Promise<Record<string, Sample[]>> {
    const out: Record<string, Sample[]> = {}
    await Promise.all(Object.entries(ANALOG_SENSORS).map(async ([k, sensor]) => { out[k] = await this.get(id, sensor, s, e, DS_SLOW).catch(() => [] as Sample[]) }))
    return out
  }

  /** Alarm message at the start of each alarm episode (a few small raw reads, only when alarms happened). */
  private async fetchAlarmText(id: string, alarm: Sample[], s: number, e: number): Promise<TextSample[]> {
    const onsets: number[] = []
    for (let i = 0; i < alarm.length && onsets.length < 12; i++) if (alarm[i].v > 0 && (i === 0 || alarm[i - 1].v <= 0) && alarm[i].t >= s && alarm[i].t < e) onsets.push(alarm[i].t)
    const parts = await Promise.all(onsets.map((t) => this.d.limiter.run(() => this.d.io.seriesText(id, S.alarmText, t - 5000, t + 30_000)).catch(() => [] as TextSample[])))
    return parts.flat()
  }

  private agg(core: Core | null, s: number, e: number, continued: boolean, analog: Record<string, Sample[]>, text: TextSample[]): HourAgg {
    const c = core ?? EMPTY
    const cfg = getConfig()
    const { agg } = computeHourAgg({
      start: s, end: e, runState: c.d0, mode: c.mode, alarm: c.alarm, estop: c.estop, program: c.program, parts: c.parts, cycle: c.cycle, status: c.status,
      breaks: breakIntervals(cfg, s, e), cfg: { ...cfg, gapSeconds: Math.max(cfg.gapSeconds, DS * 3) }, observed: getObserved(), sampleSec: DS,
      rejects: null, continuedAtStart: continued,
    }, { alarmText: text, analog })
    return agg
  }

  /**
   * Partial window (<= about one hour). Finished windows are cached for good. The open (live) window is served instantly
   * from a copy up to two minutes old while a fresh one is computed in the background, so views never wait for it.
   */
  private partial(id: string, s: number, e0: number, continued: boolean, force = false): Promise<HourAgg> {
    const now = Date.now()
    const open = e0 > now - SAFE_MS
    const key = open ? `${id}|${s}|open|${continued}|${this.ver()}` : `${id}|${s}|${e0}|${continued}|${this.ver()}`
    const hit = this.partials.get(key)
    if (hit) {
      if (!open) return hit.v
      const age = now - hit.at
      if (!force && age < 20_000) return hit.v
      if (!force && age < 120_000) { if (!hit.busy) this.recompute(key, id, s, e0, continued, hit); return hit.v }
    }
    return this.recompute(key, id, s, e0, continued, hit)
  }

  private recompute(key: string, id: string, s: number, e0: number, continued: boolean, prev?: { busy?: boolean }): Promise<HourAgg> {
    const e = e0 > Date.now() - SAFE_MS ? Math.max(s + 1, Math.min(e0, Date.now())) : e0
    if (prev) prev.busy = true
    const v = (async () => {
      const core = await this.fetchCore(id, s, Math.min(e + 60_000, Date.now()))
      const text = core ? await this.fetchAlarmText(id, core.alarm, s, e) : []
      return this.agg(core, s, e, continued, {}, text)
    })()
    v.then(
      () => { this.partials.set(key, { at: Date.now(), v }) },
      () => { if (prev) prev.busy = false; if (!prev) this.partials.delete(key) },
    )
    if (!prev) this.partials.set(key, { at: Date.now(), v, busy: true })
    if (this.partials.size > 3000) this.partials.delete(this.partials.keys().next().value as string)
    return v
  }

  private async computeChunk(id: string, hours: number[]): Promise<{ machine: string; hour: number; ver: string; agg: HourAgg }[]> {
    const first = await this.d.firstSeen(id)
    const s = hours[0], e = hours[hours.length - 1] + H
    const core = await this.fetchCore(id, s, e + 60_000)
    const analog = core ? await this.fetchAnalog(id, s, e) : {}
    const text = core ? await this.fetchAlarmText(id, core.alarm, s, e) : []
    const ver = this.ver()
    const rows: { machine: string; hour: number; ver: string; agg: HourAgg }[] = []
    for (const h of hours) {
      if (h + H <= first) continue
      const hs = Math.max(h, first)
      rows.push({ machine: id, hour: h, ver, agg: this.agg(core, hs, h + H, hs === h, analog, text) })
    }
    return rows
  }

  /** Compute and store these closed hours (grouped into chunks, de-duplicated across concurrent requests). */
  async ensureHours(id: string, hours: number[]): Promise<void> {
    const sorted = [...hours].sort((a, b) => a - b)
    const chunks: number[][] = []
    for (const h of sorted) {
      const last = chunks[chunks.length - 1]
      if (last && h === last[last.length - 1] + H && last.length < CHUNK) last.push(h)
      else chunks.push([h])
    }
    const ver = this.ver()
    for (const ch of chunks) {
      const key = `${id}|${ver}|${ch[0]}|${ch.length}`
      let p = this.inflight.get(key)
      if (!p) {
        p = this.computeChunk(id, ch).then((rows) => this.d.store.put(rows)).finally(() => this.inflight.delete(key))
        this.inflight.set(key, p)
      }
      await p
    }
  }

  /** Stored closed hours covering the range (computing any that are missing) + live edges. */
  async rangeParts(id: string, win: Win): Promise<RangeParts> {
    this.touch()
    const first = await this.d.firstSeen(id)
    const s0 = Math.max(win.start, first)
    const e0 = win.end
    if (!(e0 > s0)) return { lead: null, leadAt: s0, rows: [], trail: null, trailAt: e0 }
    const safeEnd = floorH(Math.min(e0, Date.now() - SAFE_MS))
    const a = ceilH(s0)
    if (a >= safeEnd) return { lead: await this.partial(id, s0, e0, false), leadAt: s0, rows: [], trail: null, trailAt: e0 }
    const [lead, trail] = await Promise.all([
      s0 < a ? this.partial(id, s0, a, false) : Promise.resolve(null),
      safeEnd < e0 ? this.partial(id, safeEnd, e0, true) : Promise.resolve(null),
    ])
    const ver = this.ver()
    const have = this.d.store.covered(id, a, safeEnd, ver)
    const missing: number[] = []
    for (let h = a; h < safeEnd; h += H) if (!have.has(h)) missing.push(h)
    if (missing.length) await this.ensureHours(id, missing)
    return { lead, leadAt: s0, rows: this.d.store.get(id, a, safeEnd, ver), trail, trailAt: safeEnd }
  }

  async rangeAgg(id: string, win: Win): Promise<HourAgg> {
    const p = await this.rangeParts(id, win)
    const acc = emptyAgg()
    if (p.lead) mergeInto(acc, p.lead)
    for (const r of p.rows) mergeInto(acc, r.agg)
    if (p.trail) mergeInto(acc, p.trail)
    if (acc.run > 30 * 60_000) mergeObserved(windowBests(acc)) // learn the "fastest full cycle" benchmark, only from ranges with enough cycles
    return acc
  }

  /** Make sure all closed hours of these machines in [from, to) are stored (for heatmaps / health). */
  async ensureRange(ids: string[], from: number, to: number): Promise<void> {
    const safeEnd = floorH(Math.min(to, Date.now() - SAFE_MS))
    const a = ceilH(from)
    const ver = this.ver()
    await Promise.all(ids.map(async (id) => {
      const first = await this.d.firstSeen(id)
      if (!Number.isFinite(first)) return
      const have = this.d.store.covered(id, a, safeEnd, ver)
      const missing: number[] = []
      for (let h = a; h < safeEnd; h += H) if (h + H > first && !have.has(h)) missing.push(h)
      if (missing.length) await this.ensureHours(id, missing)
    }))
  }

  // ------------------------------------------------------------------ background warmer
  touch(): void {
    this.lastTouch = Date.now()
    if (!this.timer) {
      this.timer = setInterval(() => { void this.tick() }, 30_000)
      this.timer.unref?.()
      void this.tick()
    }
  }

  /** While the app is in use: keep the last `warmHours` closed hours and the open hour ready, so views never wait. */
  private async tick(): Promise<void> {
    if (this.busy || Date.now() - this.lastTouch > 10 * 60_000) return
    this.busy = true
    try {
      const ids = this.d.activeIds() ?? (await this.d.machineIds())
      const now = Date.now()
      const to = floorH(now - SAFE_MS)
      const from = to - this.warmHours * H
      for (let i = 0; i < ids.length; i += 6) {
        await Promise.all(ids.slice(i, i + 6).map(async (id) => {
          try {
            await this.ensureRange([id], from, to)
            const hs = floorH(now)
            if (now - hs > 5_000) await this.partial(id, hs, now, true, true)
          } catch { /* retry next tick */ }
        }))
      }
    } finally { this.busy = false }
  }
}
