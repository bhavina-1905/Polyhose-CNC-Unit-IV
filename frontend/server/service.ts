import type { AppConfig, BatchResult, LiveMachine, LiveState, Machine, MachineType, OeeResult, TimelineSeg, Win } from '../shared/types.ts'
import { getConfig, getObserved, getRejects, mergeObserved } from './config.ts'
import { IoSense, type LastDP } from './iosense.ts'
import { aggToResult } from '../shared/agg.ts'
import { aggregate, computeBatches, computeOee, emptyResult, type OeeInput, type Sample } from '../shared/oee.ts'
import { HourEngine } from './hours.ts'
import { S } from './sensors.ts'
import { HourStore } from './store.ts'
import { shiftWindow } from '../shared/range.ts'
import { breakIntervals } from '../shared/time.ts'

export { S } from './sensors.ts'
const LIVE_SENSORS = Object.values(S)
const OFFLINE_AFTER_S = 120

/** Sampling interval (s) for a window: near-raw for a shift, coarser (unbiased) for long ranges. */
export function dsFor(win: Win, detail: boolean): number {
  const spanS = (win.end - win.start) / 1000
  return detail ? Math.max(5, Math.ceil(spanS / 12000)) : Math.max(10, Math.ceil(spanS / 8640))
}

class Limiter {
  private active = 0
  private q: (() => void)[] = []
  private max: number
  constructor(max: number) { this.max = max }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.q.push(r))
    this.active++
    try { return await fn() } finally { this.active--; this.q.shift()?.() }
  }
}

interface Entry<T> { at: number; ttl: number; value: Promise<T> }
class TtlCache<T> {
  private m = new Map<string, Entry<T>>()
  private cap: number
  constructor(cap = 4000) { this.cap = cap }
  get(key: string, ttl: number, make: () => Promise<T>): Promise<T> {
    const hit = this.m.get(key)
    if (hit && Date.now() - hit.at < hit.ttl) return hit.value
    const value = make()
    this.m.set(key, { at: Date.now(), ttl, value })
    value.catch(() => { if (this.m.get(key)?.value === value) this.m.delete(key) })
    if (this.m.size > this.cap) this.m.delete(this.m.keys().next().value as string)
    return value
  }
}

const num = (x: LastDP[string] | undefined): number | null => {
  if (!x) return null
  const n = Number(x.value)
  return Number.isFinite(n) ? n : null
}

export function toLive(id: string, dp: LastDP, now: number): LiveMachine {
  const times = Object.values(dp).map((d) => Date.parse(d.time)).filter(Number.isFinite)
  const lastSeen = times.length ? Math.max(...times) : null
  const ageSec = lastSeen === null ? null : Math.max(0, Math.round((now - lastSeen) / 1000))
  const runState = num(dp[S.runState])
  const alarm = (num(dp[S.alarm]) ?? 0) > 0
  const estop = (num(dp[S.estop]) ?? 0) > 0
  const gateway = num(dp[S.status])
  let state: LiveState
  if (ageSec === null || ageSec > OFFLINE_AFTER_S || gateway === 0) state = 'offline' // gateway lost the CNC
  else if (alarm || estop) state = 'alarm'
  else if (runState === 3) state = 'running' // D0 = 3: cycle start
  else if (runState === 2) state = 'hold' // D0 = 2: feed hold
  else state = 'stopped' // D0 = 0 reset / idle, or 1 stop
  const prog = num(dp[S.program])
  return {
    id, state, runState, mode: num(dp[S.mode]), alarm, estop,
    alarmText: dp[S.alarmText]?.value && dp[S.alarmText].value !== '0' ? String(dp[S.alarmText].value).slice(0, 120) : null,
    program: prog === null ? null : String(Math.round(prog)),
    parts: num(dp[S.batch]), partsTotal: num(dp[S.total]),
    spindleSpeed: num(dp[S.spindle]), feedRate: num(dp[S.feed]),
    posX: num(dp[S.posX]), posZ: num(dp[S.posZ]), loadX: num(dp[S.loadX]), loadZ: num(dp[S.loadZ]),
    spindleLoad: num(dp[S.spindleLoad]), cycleTime: num(dp[S.cycle]), tempSpindle: num(dp[S.tempSpindle]),
    partsRequired: num(dp[S.partsRequired]), tempServo1: num(dp[S.tempServo1]), tempServo2: num(dp[S.tempServo2]), tempPulse1: num(dp[S.tempPulse1]), tempPulse2: num(dp[S.tempPulse2]),
    rssi: num(dp[S.rssi]), counterPower: num(dp[S.counterPower]), counterOperating: num(dp[S.counterOperating]), counterCutting: num(dp[S.counterCutting]),
    lastSeen, ageSec,
  }
}

export interface MachineCompute {
  result: OeeResult
  timeline: TimelineSeg[]
  partEvents: { t: number; qty: number; program: string }[]
  batches: BatchResult[]
}

export class Service {
  private io: IoSense
  private limiter = new Limiter(48)
  private machinesP: Promise<Machine[]> | null = null
  private machinesAt = 0
  private liveCache = new TtlCache<LiveMachine[]>(4)
  private oeeCache = new TtlCache<MachineCompute>(6000)

  readonly store = new HourStore()
  readonly hours: HourEngine

  constructor(io: IoSense) {
    this.io = io
    this.hours = new HourEngine({
      io, limiter: this.limiter, firstSeen: (id) => this.firstSeen(id), store: this.store,
      machineIds: async () => (await this.machines()).map((m) => m.id),
      activeIds: () => (this.liveLast ? this.liveLast.filter((l) => l.lastSeen !== null && Date.now() - l.lastSeen < 24 * 3_600_000).map((l) => l.id) : null),
    })
  }

  async machines(): Promise<Machine[]> {
    if (!this.machinesP || Date.now() - this.machinesAt > 10 * 60_000) {
      this.machinesAt = Date.now()
      this.machinesP = this.io.listDevices(['PIPLF_CT_', 'PIPLF_SH_']).then((rows) => {
        const out: Machine[] = []
        for (const r of rows) {
          const m = /^PIPLF_(CT|SH)_(\d+)$/.exec(r.devID)
          if (m) out.push({ id: r.devID, name: `${m[1]}-${m[2]}`, type: m[1] as MachineType, number: Number(m[2]) })
        }
        return out.sort((a, b) => (a.type === b.type ? a.number - b.number : a.type < b.type ? -1 : 1))
      })
      this.machinesP.catch(() => { this.machinesP = null })
    }
    return this.machinesP
  }

  private liveLast: LiveMachine[] | null = null
  private liveBusy: Promise<LiveMachine[]> | null = null

  /** Stale-while-revalidate: always answer instantly once a snapshot exists. */
  live(): Promise<LiveMachine[]> {
    const fresh = () => {
      if (!this.liveBusy) {
        this.liveBusy = this.liveCache.get('all', 4000, async () => {
          const ms = await this.machines()
          const now = Date.now()
          return Promise.all(ms.map((m) => this.limiter.run(async () => {
            try { return toLive(m.id, await this.io.lastDP(m.id, LIVE_SENSORS), now) }
            catch { return toLive(m.id, {}, now) }
          })))
        }).then((v) => { this.liveLast = v; return v }).finally(() => { this.liveBusy = null })
      }
      return this.liveBusy
    }
    const p = fresh()
    return this.liveLast ? Promise.resolve(this.liveLast) : p
  }

  async liveOne(id: string): Promise<LiveMachine> {
    return toLive(id, await this.io.lastDP(id, LIVE_SENSORS), Date.now())
  }

  /** Rejected parts entered for shifts that start inside the window; null if none were entered. */
  rejectsFor(machineId: string, win: Win, cfg: AppConfig): number | null {
    let sum = 0
    let any = false
    for (const [key, qty] of Object.entries(getRejects())) {
      const [id, date, shiftId] = key.split('|')
      if (id !== machineId) continue
      const w = shiftWindow(cfg, date, shiftId)
      if (w && w.start >= win.start && w.start < win.end) { sum += qty; any = true }
    }
    return any ? sum : null
  }

  private firstSeenCache = new Map<string, { at: number; value: Promise<number> }>()

  /** Time of the machine's first-ever datapoint (cached). Infinity = no data at all. Used so that time before a machine was commissioned is not counted as downtime. */
  firstSeen(id: string): Promise<number> {
    const hit = this.firstSeenCache.get(id)
    if (hit) {
      return hit.value
    }
    const value = (async () => {
      const now = Date.now()
      const coarse = await this.limiter.run(() => this.io.series(id, S.runState, now - 400 * 86_400_000, now, 86_400))
      if (!coarse.length) return Infinity
      const t0 = coarse[0].t
      const fine = await this.limiter.run(() => this.io.series(id, S.runState, t0, t0 + 2 * 86_400_000, 30))
      return fine[0]?.t ?? t0
    })()
    // only remember "no data" briefly; a real first-seen time never changes
    value.then((v) => { if (v === Infinity) setTimeout(() => this.firstSeenCache.delete(id), 10 * 60_000) }, () => this.firstSeenCache.delete(id))
    this.firstSeenCache.set(id, { at: Date.now(), value })
    return value
  }

  /** OEE for one machine over a window. Finished windows are cached; the running one refreshes every 30 s. */
  async machineOee(machineId: string, requested: Win, opts: { detail?: boolean } = {}): Promise<MachineCompute> {
    let first = 0
    try { first = await this.firstSeen(machineId) } catch { first = 0 }
    if (first >= requested.end) return { result: emptyResult(requested.start, requested.end), timeline: [], partEvents: [], batches: [] } // not commissioned yet
    const win: Win = first > requested.start ? { ...requested, start: first } : requested
    const cfg = getConfig()
    const ds = dsFor(win, opts.detail ?? false)
    const closed = win.fullEnd <= Date.now() - 120_000
    const rej = this.rejectsFor(machineId, win, cfg)
    const key = `${machineId}|${win.start}|${win.end}|${ds}|${closed ? 'c' : 'o'}|${rej}|${JSON.stringify([cfg.idealCycleTimes, cfg.breaks, cfg.gapSeconds, cfg.excludeOutageFromPlanned, cfg.lossCodeSensor])}`
    return this.oeeCache.get(key, closed ? 3_600_000 : 30_000, async () => {
      const get = (sensor: string): Promise<Sample[]> =>
        this.limiter.run(() => this.io.series(machineId, sensor, win.start, win.end, ds))
      // no run-state data at all in the window: the machine is off / not commissioned, so skip the other 8 sensors
      const runState = await get(S.runState)
      if (runState.length === 0) return { result: emptyResult(win.start, win.end), timeline: [], partEvents: [], batches: [] }
      const [mode, alarm, estop, program, parts, batchParts, cycle, status, lossCode] = await Promise.all([
        get(S.mode), get(S.alarm), get(S.estop), get(S.program), get(S.total), get(S.batch), get(S.cycle), get(S.status).catch(() => [] as Sample[]),
        cfg.lossCodeSensor ? get(cfg.lossCodeSensor) : Promise.resolve(undefined),
      ])
      // a silence must be longer than a few sample intervals before it counts as an outage
      const input: OeeInput = {
        start: win.start, end: win.end, runState, mode, alarm, estop, program, parts, batchParts, cycle, status, lossCode,
        breaks: breakIntervals(cfg, win.start, win.end), cfg: { ...cfg, gapSeconds: Math.max(cfg.gapSeconds, ds * 3) },
        observed: getObserved(), sampleSec: ds, rejects: rej,
      }
      const out = computeOee(input)
      mergeObserved(out.observedUpdates)
      return { result: out.result, timeline: out.timeline, partEvents: out.partEvents, batches: opts.detail ? computeBatches(input) : [] }
    })
  }

  /** OEE for one machine over any window: stored hours + live edges (fast), with current standards and rejects applied. */
  async oeeResult(id: string, win: Win): Promise<OeeResult> {
    const cfg = getConfig()
    const agg = await this.hours.rangeAgg(id, win)
    return aggToResult(agg, { cfg, observed: getObserved(), rejects: this.rejectsFor(id, win, cfg), start: win.start, end: win.end })
  }

  async scopeOee(ids: string[], win: Win): Promise<{ id: string; result: OeeResult }[]> {
    return Promise.all(ids.map(async (id) => {
      try { return { id, result: await this.oeeResult(id, win) } }
      catch { return { id, result: { ...aggregate([], win.start, win.end), machines: 0 } } }
    }))
  }
}
