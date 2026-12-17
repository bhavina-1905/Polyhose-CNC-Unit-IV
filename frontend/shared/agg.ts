// Mergeable per-hour aggregates. A closed hour is computed once from raw data, stored, and every later view
// (a shift, a month, a year) is built by adding stored hours together. Ideal cycle times, rejects and
// the "fastest observed" benchmark are applied at query time, so changing them never needs a recompute.
import type { AppConfig, LossSlice, OeeResult, ProgAgg, ProgramStat, TimelineSeg } from './types.ts'
import { computeOee, type Observed, type OeeInput, type Sample } from './oee.ts'

export interface TextSample { t: number; s: string }
export interface Stat { n: number; sum: number; max: number; min: number }

export interface Extras {
  alarms: Record<string, { n: number; ms: number }> // by alarm message
  hold: { n: number; ms: number; microN: number; microMs: number } // feed-hold episodes; micro = under 60 s
  change: { n: number; ms: number } // program changeovers
  idle: { shortN: number; shortMs: number; longMs: number } // D0 = 0 episodes; short (<= 5 min) = load / unload
  cut: { n: number; sp: number; air: number; x: number; z: number } // samples while cycle start: spindle load sum, air-cutting count, servo sums
  analog: Record<string, Stat> // tSp tS1 tS2 tP1 tP2 lSp lX lZ rssi
}

export interface HourAgg {
  planned: number; run: number; hold: number; stopped: number; restart: number; nodata: number
  parts: number; stops: number; stopMs: number; restarts: number
  losses: Record<string, { label: string; ms: number; cat: 'availability' | 'performance' }>
  programs: Record<string, ProgAgg>
  firstRun: number | null
  lastRun: number | null
  cm: 0 | 1 | 2 // cycle method seen: 0 none, 1 interval, 2 D20
  x: Extras
}

export const ANALOG_KEYS = ['tSp', 'tS1', 'tS2', 'tP1', 'tP2', 'lSp', 'lX', 'lZ', 'rssi'] as const

export function emptyExtras(): Extras {
  return { alarms: {}, hold: { n: 0, ms: 0, microN: 0, microMs: 0 }, change: { n: 0, ms: 0 }, idle: { shortN: 0, shortMs: 0, longMs: 0 }, cut: { n: 0, sp: 0, air: 0, x: 0, z: 0 }, analog: {} }
}
export function emptyAgg(): HourAgg {
  return { planned: 0, run: 0, hold: 0, stopped: 0, restart: 0, nodata: 0, parts: 0, stops: 0, stopMs: 0, restarts: 0, losses: {}, programs: {}, firstRun: null, lastRun: null, cm: 0, x: emptyExtras() }
}

/** Add `b` into `a` (in place) and return `a`. */
export function mergeInto(a: HourAgg, b: HourAgg): HourAgg {
  a.planned += b.planned; a.run += b.run; a.hold += b.hold; a.stopped += b.stopped; a.restart += b.restart; a.nodata += b.nodata
  a.parts += b.parts; a.stops += b.stops; a.stopMs += b.stopMs; a.restarts += b.restarts
  for (const [k, l] of Object.entries(b.losses)) { const c = a.losses[k]; if (c) c.ms += l.ms; else a.losses[k] = { ...l } }
  for (const [k, p] of Object.entries(b.programs)) {
    const c = a.programs[k]
    if (!c) { a.programs[k] = { runMs: p.runMs, parts: p.parts, cycles: [...p.cycles] }; continue }
    c.runMs += p.runMs; c.parts += p.parts
    for (const v of p.cycles) c.cycles.push(v)
  }
  if (b.firstRun !== null) a.firstRun = a.firstRun === null ? b.firstRun : Math.min(a.firstRun, b.firstRun)
  if (b.lastRun !== null) a.lastRun = a.lastRun === null ? b.lastRun : Math.max(a.lastRun, b.lastRun)
  a.cm = Math.max(a.cm, b.cm) as HourAgg['cm']
  const x = a.x, y = b.x
  for (const [k, v] of Object.entries(y.alarms)) { const c = x.alarms[k]; if (c) { c.n += v.n; c.ms += v.ms } else x.alarms[k] = { ...v } }
  x.hold.n += y.hold.n; x.hold.ms += y.hold.ms; x.hold.microN += y.hold.microN; x.hold.microMs += y.hold.microMs
  x.change.n += y.change.n; x.change.ms += y.change.ms
  x.idle.shortN += y.idle.shortN; x.idle.shortMs += y.idle.shortMs; x.idle.longMs += y.idle.longMs
  x.cut.n += y.cut.n; x.cut.sp += y.cut.sp; x.cut.air += y.cut.air; x.cut.x += y.cut.x; x.cut.z += y.cut.z
  for (const [k, v] of Object.entries(y.analog)) {
    const c = x.analog[k]
    if (c) { c.n += v.n; c.sum += v.sum; c.max = Math.max(c.max, v.max); c.min = Math.min(c.min, v.min) } else x.analog[k] = { ...v }
  }
  return a
}

// ---------------------------------------------------------------- extras from one window of raw series

export interface ExtraInput {
  start: number
  end: number
  timeline: TimelineSeg[]
  runState: Sample[]
  alarm: Sample[]
  alarmText: TextSample[]
  program: Sample[]
  analog: Record<string, Sample[] | undefined>
}

const overlap = (a: number, b: number, s: number, e: number): number => Math.max(0, Math.min(b, e) - Math.max(a, s))

function stateAtFn(rs: Sample[]): (t: number) => number | null {
  return (t) => {
    if (!rs.length || rs[0].t > t) return rs.length ? rs[0].v : null
    let lo = 0, hi = rs.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rs[m].t <= t) lo = m; else hi = m - 1 }
    return rs[lo].v
  }
}

export function normalizeAlarm(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, 80) : 'Alarm (no message)'
}

export function computeExtras(i: ExtraInput): { x: Extras; firstRun: number | null; lastRun: number | null } {
  const x = emptyExtras()
  const { start, end } = i
  const MIN = 60_000

  // alarm episodes: counted in the window where they start, time counted where it falls
  const al = i.alarm
  for (let k = 0; k < al.length; k++) {
    if (!(al[k].v > 0) || (k > 0 && al[k - 1].v > 0)) continue
    let j = k
    while (j + 1 < al.length && al[j + 1].v > 0) j++
    const t0 = al[k].t
    const t1 = j + 1 < al.length ? al[j + 1].t : Math.min(end, al[j].t + 10_000)
    if (t1 <= start || t0 >= end) continue
    const txt = i.alarmText.find((p) => p.s.trim() !== '' && p.t >= t0 - 5000 && p.t <= t1)
    const key = normalizeAlarm(txt?.s ?? '')
    const c = (x.alarms[key] ??= { n: 0, ms: 0 })
    if (t0 >= start) c.n++
    c.ms += overlap(t0, t1, start, end)
    k = j
  }

  let firstRun: number | null = null
  let lastRun: number | null = null
  for (const g of i.timeline) {
    const d = g.e - g.s
    if (g.kind === 'hold') { x.hold.n++; x.hold.ms += d; if (d < MIN) { x.hold.microN++; x.hold.microMs += d } }
    else if (g.kind === 'idle') { if (d <= 5 * MIN) { x.idle.shortN++; x.idle.shortMs += d } else x.idle.longMs += d }
    else if (g.kind === 'run') { firstRun = firstRun === null ? g.s : Math.min(firstRun, g.s); lastRun = lastRun === null ? g.e : Math.max(lastRun, g.e) }
  }

  // changeovers: the product program changes. Only programs that stay loaded for 5 minutes or more count, so sub-program
  // calls (O9021 and the like, which flip the number for seconds) are ignored. Time = end of the last cycle of the old
  // product to the start of the first cycle of the new one.
  const runs = i.timeline.filter((g) => g.kind === 'run')
  const ps = [...i.program].sort((a, b) => a.t - b.t)
  const stable: { v: number; s: number }[] = []
  for (let k = 0; k < ps.length;) {
    let j = k
    while (j + 1 < ps.length && ps[j + 1].v === ps[k].v) j++
    const endT = j + 1 < ps.length ? ps[j + 1].t : ps[j].t + 10_000
    if (endT - ps[k].t >= 5 * MIN && ps[k].v > 0) {
      if (!stable.length || stable[stable.length - 1].v !== ps[k].v) stable.push({ v: ps[k].v, s: ps[k].t })
    }
    k = j + 1
  }
  for (let k = 1; k < stable.length; k++) {
    const tc = stable[k].s
    if (tc < start || tc >= end) continue
    const before = [...runs].reverse().find((g) => g.s < tc)
    const after = runs.find((g) => g.s >= tc)
    const from = before ? Math.min(before.e, tc) : tc
    const to = after ? after.s : end
    x.change.n++; x.change.ms += Math.max(0, to - from)
  }

  // cutting efficiency and analog trends
  const st = stateAtFn(i.runState)
  const A = i.analog
  const inWin = (a?: Sample[]) => (a ?? []).filter((p) => p.t >= start && p.t < end && Number.isFinite(p.v))
  for (const key of ANALOG_KEYS) {
    const ss = inWin(A[key])
    if (!ss.length) continue
    const sum = ss.reduce((m, p) => m + p.v, 0)
    x.analog[key] = { n: ss.length, sum, max: Math.max(...ss.map((p) => p.v)), min: Math.min(...ss.map((p) => p.v)) }
  }
  for (const p of inWin(A.lSp)) {
    if (st(p.t) !== 3) continue
    x.cut.n++; x.cut.sp += p.v; if (p.v < 5) x.cut.air++
  }
  for (const p of inWin(A.lX)) if (st(p.t) === 3) x.cut.x += p.v
  for (const p of inWin(A.lZ)) if (st(p.t) === 3) x.cut.z += p.v
  return { x, firstRun, lastRun }
}

/** One window of raw data -> one mergeable aggregate (+ the fastest cycles seen, for the benchmark store). */
export function computeHourAgg(input: OeeInput, ex: { alarmText?: TextSample[]; analog?: ExtraInput['analog'] } = {}): { agg: HourAgg; observedUpdates: Observed } {
  const out = computeOee(input)
  const r = out.result
  const { x, firstRun, lastRun } = computeExtras({
    start: input.start, end: input.end, timeline: out.timeline, runState: input.runState, alarm: input.alarm,
    alarmText: ex.alarmText ?? [], program: input.program, analog: ex.analog ?? {},
  })
  const agg = emptyAgg()
  agg.planned = r.plannedMs; agg.run = r.runMs; agg.hold = r.holdMs; agg.stopped = r.stoppedMs; agg.restart = r.restartMs; agg.nodata = r.noDataMs
  agg.parts = r.partsMade; agg.stops = r.stops; agg.stopMs = Math.round((r.mttrMs ?? 0) * r.stops); agg.restarts = r.restarts
  for (const l of r.losses) if (l.key !== 'slow') agg.losses[l.key] = { label: l.label, ms: l.ms, cat: l.category }
  agg.programs = out.cycleStats
  agg.firstRun = firstRun; agg.lastRun = lastRun
  agg.cm = r.cycleMethod === 'd20' ? 2 : r.cycleMethod === 'interval' ? 1 : 0
  agg.x = x
  return { agg, observedUpdates: out.observedUpdates }
}

// ---------------------------------------------------------------- aggregate -> OEE result

export interface ResultCtx {
  cfg: Pick<AppConfig, 'idealCycleTimes'>
  observed?: Observed
  rejects: number | null
  start: number
  end: number
  machines?: number
}

export function aggToResult(a: HourAgg, ctx: ResultCtx): OeeResult {
  const r: OeeResult = {
    windowStart: ctx.start, windowEnd: ctx.end, plannedMs: a.planned, runMs: a.run, holdMs: a.hold, stoppedMs: a.stopped, restartMs: a.restart,
    noDataMs: a.nodata, availability: null, partsMade: a.parts, knownParts: 0, idealMs: 0, knownRunMs: 0, performance: null, performanceRaw: null,
    performanceProvisional: false, slowMs: 0, fullCycles: 0, shortCycles: 0, cycleMethod: a.cm === 2 ? 'd20' : a.cm === 1 ? 'interval' : 'none',
    rejects: 0, goodParts: 0, quality: null, qualityAssumed: true, oee: null, stops: a.stops, restarts: a.restarts, mtbfMs: null, mttrMs: null,
    losses: [], programs: [], machines: ctx.machines ?? (a.planned > 0 ? 1 : 0),
  }
  const stats: ProgramStat[] = []
  let slow = 0
  for (const [prog, p] of Object.entries(a.programs)) {
    const std = ctx.cfg.idealCycleTimes[prog]
    const stored = ctx.observed?.[prog]
    const min = (...v: (number | null | undefined)[]) => v.filter((x): x is number => !!x).reduce<number | null>((m, x) => (m === null ? x : Math.min(m, x)), null)
    // full vs short is decided against the whole range (not each hour): a cycle under 70% of the usual one is a partial run
    const ref = std ? std.ctSec : medianOf(p.cycles)
    const fullC = p.cycles.filter((c) => !(ref !== null && c < 0.7 * ref))
    const shortC = p.cycles.filter((c) => ref !== null && c < 0.7 * ref)
    const bestFull = fullC.length ? Math.min(...fullC) : null
    const bestShort = shortC.length ? Math.min(...shortC) : null
    const idealFull = std?.ctSec ?? min(stored?.full, bestFull)
    const idealShort = std?.shortSec ?? min(stored?.short, bestShort)
    const source: ProgramStat['idealSource'] = std ? 'standard' : idealFull !== null ? 'observed' : null
    const partsShort = shortC.length
    const fullParts = p.parts - partsShort
    const cycSum = fullC.reduce((m, c) => m + c, 0)
    if (idealFull !== null) { r.knownParts += fullParts; r.idealMs += fullParts * idealFull * 1000; r.knownRunMs += p.runMs }
    const shortIdeal = idealShort ?? idealFull
    if (shortIdeal !== null) { r.knownParts += partsShort; r.idealMs += partsShort * shortIdeal * 1000 }
    if (idealFull !== null && fullC.length > 0) slow += Math.max(0, cycSum - fullC.length * idealFull) * 1000
    if (source === 'observed' && p.parts > 0) r.performanceProvisional = true
    r.fullCycles += fullC.length; r.shortCycles += shortC.length
    stats.push({
      program: prog, name: std?.name ?? null, parts: p.parts, runMs: p.runMs, idealCtSec: idealFull, idealSource: source, idealShortSec: idealShort,
      fullCycles: fullC.length, shortCycles: shortC.length, bestCtSec: bestFull, medianCtSec: medianOf(fullC), cycleSumSec: cycSum, cycleN: fullC.length,
      actualCtSec: fullC.length ? cycSum / fullC.length : p.parts > 0 ? p.runMs / p.parts / 1000 : null,
    })
  }
  r.programs = stats.sort((x, y) => y.runMs - x.runMs)
  r.slowMs = slow
  r.availability = a.planned > 0 ? a.run / a.planned : null
  if (r.knownRunMs > 0) { r.performanceRaw = r.idealMs / r.knownRunMs; r.performance = Math.min(1, r.performanceRaw) }
  r.rejects = ctx.rejects ?? 0
  r.qualityAssumed = ctx.rejects === null
  r.goodParts = Math.max(0, r.partsMade - r.rejects)
  r.quality = r.partsMade > 0 ? r.goodParts / r.partsMade : a.planned > 0 ? 1 : null
  r.oee = r.availability !== null && r.performance !== null && r.quality !== null ? r.availability * r.performance * r.quality : null
  r.mttrMs = a.stops ? a.stopMs / a.stops : null
  r.mtbfMs = a.stops ? a.run / a.stops : null
  const losses: LossSlice[] = Object.entries(a.losses).filter(([, l]) => l.ms > 0).map(([key, l]) => ({ key, label: l.label, ms: l.ms, category: l.cat }))
  if (slow > 0) losses.push({ key: 'slow', label: 'Slow cycles (above ideal cycle time)', ms: slow, category: 'performance' })
  r.losses = losses.sort((x, y) => y.ms - x.ms)
  return r
}

export function medianOf(a: number[]): number | null {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Fastest full / short cycle per program in this range, only where there are enough cycles for a reliable "usual" cycle. */
export function windowBests(a: HourAgg, minCycles = 5): Record<string, { full?: number; short?: number }> {
  const out: Record<string, { full?: number; short?: number }> = {}
  for (const [prog, p] of Object.entries(a.programs)) {
    if (p.cycles.length < minCycles) continue
    const ref = medianOf(p.cycles)
    if (ref === null) continue
    const full = p.cycles.filter((c) => c >= 0.7 * ref), short = p.cycles.filter((c) => c < 0.7 * ref)
    out[prog] = { full: full.length ? Math.min(...full) : undefined, short: short.length ? Math.min(...short) : undefined }
  }
  return out
}
