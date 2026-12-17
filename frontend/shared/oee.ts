// Pure OEE engine. No I/O: takes sensor series, returns Availability / Performance / Quality.
//
// Raw FOCAS data, about 1 sample per second per machine.
//   D0  run status   0 reset / idle (load-unload, waiting) · 1 stop · 2 feed hold · 3 cycle start
//   D1  mode         1 = MEM (automatic). 0 MDI, 4 HANDLE, 5 JOG, 9 REF ...
//   D3  e-stop       non-zero = emergency stop
//   D4  alarm        non-zero = alarm active
//   D7  program number (O-number), used as the product id for now
//   D20 CNC cycle timer (ms): resets at cycle start, holds its final value when the cycle ends
//   D39 batch counter (operator resets it by hand), D40 total counter (never resets)
//   Status  0 = the gateway lost its connection to the CNC
//
//   Availability = run time / planned production time      run time = seconds with D0 = 3 only
//   Performance  = (ideal cycle time x parts) / run time   parts = steps of D40, ideal per program and cycle type
//   Quality      = good parts / parts produced             100% until rejects are entered
import type { AppConfig, BatchResult, LossSlice, OeeResult, ProgAgg, ProgramStat, TimelineKind, TimelineSeg } from './types.ts'

export interface Sample {
  t: number // epoch ms
  v: number
}

export type Observed = Record<string, { full?: number; short?: number }> // fastest cycle seen per program, seconds

export interface OeeInput {
  start: number
  end: number
  runState: Sample[] // D0
  mode?: Sample[] // D1
  alarm: Sample[] // D4
  estop: Sample[] // D3
  program: Sample[] // D7
  parts: Sample[] // D40 total parts counter
  batchParts?: Sample[] // D39 batch counter (marks batch boundaries)
  cycle?: Sample[] // D20 cycle timer
  status?: Sample[] // gateway status, 0 = offline
  lossCode?: Sample[] // optional operator-selected loss code
  breaks: [number, number][]
  cfg: Pick<AppConfig, 'idealCycleTimes' | 'gapSeconds' | 'excludeOutageFromPlanned' | 'lossCodes'>
  observed?: Observed
  sampleSec?: number // sampling interval of the series (10 for a shift, larger for long ranges)
  rejects: number | null
  continuedAtStart?: boolean // window starts inside a stop that began earlier: do not count that stop again
}

export interface PartEvent {
  t: number
  qty: number
  program: string
  cycleMs: number | null
}

export interface OeeOutput {
  result: OeeResult
  timeline: TimelineSeg[]
  partEvents: PartEvent[]
  observedUpdates: Observed
  cycleStats: Record<string, ProgAgg>
}

interface Seg {
  s: number
  e: number
  state: number | null // null = no data / offline
  restart?: boolean
}

const MIN_STOP_MS = 60_000
const SHORT_CYCLE_RATIO = 0.7 // a cycle under 70% of the program's usual length is a short (partial) cycle
const MAX_CYCLE_MS = 6 * 3_600_000
const RESTART_MIN_MS = 60_000
const RESTART_MAX_MS = 240_000

function valueAt(arr: Sample[] | undefined, cursor: { i: number }, t: number): number | null {
  if (!arr || arr.length === 0) return null
  while (cursor.i + 1 < arr.length && arr[cursor.i + 1].t <= t) cursor.i++
  if (arr[0].t > t) return arr[0].v // hold the first value backwards
  return arr[cursor.i].v
}

function inRange(arr: Sample[] | undefined, a: number, b: number): Sample[] {
  if (!arr) return []
  return arr.filter((p) => p.t >= a && p.t <= b)
}

function medianSpacing(a: Sample[]): number {
  if (a.length < 3) return 10_000
  const d: number[] = []
  for (let i = 1; i < Math.min(a.length, 400); i++) d.push(a[i].t - a[i - 1].t)
  d.sort((x, y) => x - y)
  return d[Math.floor(d.length / 2)] || 10_000
}

function median(a: number[]): number | null {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function buildSegments(samples: Sample[], start: number, end: number, gapMs: number): Seg[] {
  const s = samples.filter((p) => p.t >= start && p.t <= end && Number.isFinite(p.v)).sort((a, b) => a.t - b.t)
  if (end <= start) return []
  if (s.length === 0) return [{ s: start, e: end, state: null }]
  const nominal = Math.min(medianSpacing(s), gapMs)
  const out: Seg[] = []
  if (s[0].t - start > gapMs) out.push({ s: start, e: s[0].t, state: null })
  else if (s[0].t > start) out.push({ s: start, e: s[0].t, state: s[0].v })
  for (let i = 0; i < s.length; i++) {
    const next = i + 1 < s.length ? s[i + 1].t : end
    const dur = next - s[i].t
    if (dur <= gapMs) out.push({ s: s[i].t, e: next, state: s[i].v })
    else {
      out.push({ s: s[i].t, e: s[i].t + nominal, state: s[i].v })
      out.push({ s: s[i].t + nominal, e: next, state: null })
    }
  }
  return out.filter((g) => g.e > g.s)
}

function minusBreaks(s: number, e: number, breaks: [number, number][]): [number, number][] {
  let pieces: [number, number][] = [[s, e]]
  for (const [bs, be] of breaks) {
    const next: [number, number][] = []
    for (const [ps, pe] of pieces) {
      if (be <= ps || bs >= pe) next.push([ps, pe])
      else {
        if (bs > ps) next.push([ps, bs])
        if (be < pe) next.push([be, pe])
      }
    }
    pieces = next
  }
  return pieces
}

export function emptyResult(start: number, end: number): OeeResult {
  return {
    windowStart: start, windowEnd: end, plannedMs: 0, runMs: 0, holdMs: 0, stoppedMs: 0, restartMs: 0, noDataMs: 0,
    availability: null, partsMade: 0, knownParts: 0, idealMs: 0, knownRunMs: 0, performance: null, performanceRaw: null,
    performanceProvisional: false, slowMs: 0, fullCycles: 0, shortCycles: 0, cycleMethod: 'none',
    rejects: 0, goodParts: 0, quality: null, qualityAssumed: true, oee: null, stops: 0, restarts: 0, mtbfMs: null, mttrMs: null,
    losses: [], programs: [], machines: 0,
  }
}

const LOSS_LABEL: Record<string, string> = {
  hold: 'Feed hold',
  stop: 'Cycle stopped',
  idle: 'Idle / reset (load–unload, waiting)',
  manual: 'Setup / manual mode (MDI, JOG, HANDLE, REF)',
  alarm: 'Alarm',
  estop: 'Emergency stop',
  restart: 'CNC power-off restart',
  nodata: 'No data (power outage / comms loss)',
  slow: 'Slow cycles (above ideal cycle time)',
}

export function computeOee(input: OeeInput): OeeOutput {
  const { start, end, cfg, breaks } = input
  const ds = input.sampleSec ?? 10
  const gapMs = cfg.gapSeconds * 1000

  // ---- 1. machine state timeline from D0, masked by gateway status and merged gaps
  let segs = buildSegments(input.runState, start, end, gapMs)
  const cStatus = { i: 0 }
  segs = segs.map((g) => (g.state !== null && input.status && valueAt(input.status, cStatus, g.s) === 0 ? { ...g, state: null } : g))
  const merged: Seg[] = []
  for (const g of segs) {
    const last = merged[merged.length - 1]
    if (last && last.state === null && g.state === null && last.e === g.s) last.e = g.e
    else merged.push({ ...g })
  }
  segs = merged

  // D20 is only trusted when (almost) all its samples are plausible cycle times; some machines send junk
  const cyc = input.cycle ?? []
  const d20ok = cyc.length > 10 && cyc.filter((p) => p.v >= 0 && p.v < MAX_CYCLE_MS).length / cyc.length >= 0.9

  // ---- 2. power-off restart: offline 60-240 s, then e-stop + mode change + cycle timer reset
  for (const g of segs) {
    if (g.state !== null) continue
    const dur = g.e - g.s
    if (dur < RESTART_MIN_MS || dur > RESTART_MAX_MS || g.e >= end) continue
    const after = (arr?: Sample[]) => inRange(arr, g.e, g.e + 45_000)
    const estopAfter = after(input.estop).some((p) => p.v > 0)
    const modeAfter = after(input.mode).some((p) => p.v !== 1)
    const before = valueAt(cyc, { i: 0 }, g.s - 1)
    const lowAfter = Math.min(Infinity, ...after(input.cycle).map((p) => p.v))
    const reset = d20ok ? lowAfter < 5000 || (before !== null && lowAfter < before - 1000) : true
    if (estopAfter && modeAfter && reset) g.restart = true
  }

  const cAlarm = { i: 0 }, cEstop = { i: 0 }, cProg = { i: 0 }, cLoss = { i: 0 }, cMode = { i: 0 }
  const r = emptyResult(start, end)
  const lossMs = new Map<string, LossSlice>()
  const addLoss = (key: string, label: string, ms: number, category: 'availability' | 'performance' = 'availability') => {
    const cur = lossMs.get(key)
    if (cur) cur.ms += ms
    else lossMs.set(key, { key, label, ms, category })
  }
  const progRun = new Map<string, number>()
  const runIntervals: [number, number][] = []
  const timeline: TimelineSeg[] = []
  const codeName = new Map(cfg.lossCodes.map((l) => [l.code, l]))

  let episodeMs = 0, episodes = 0, episodeTotal = 0, episodeAtStart = false
  const closeEpisode = () => { if (episodeMs >= MIN_STOP_MS) { if (!(episodeAtStart && input.continuedAtStart)) episodes++; episodeTotal += episodeMs } episodeMs = 0; episodeAtStart = false }

  for (const g of segs) {
    const live = g.state !== null
    const alarm = live && (valueAt(input.alarm, cAlarm, g.s) ?? 0) > 0
    const estop = live && (valueAt(input.estop, cEstop, g.s) ?? 0) > 0
    const modeV = live ? valueAt(input.mode, cMode, g.s) : null
    const manual = modeV !== null && modeV !== 1
    const progV = valueAt(input.program, cProg, g.s)
    const program = progV === null ? null : String(Math.round(progV))
    const lossV = input.lossCode ? valueAt(input.lossCode, cLoss, g.s) : null

    let kind: TimelineKind
    if (!live) kind = g.restart ? 'restart' : 'nodata'
    else if (g.state === 3) kind = 'run'
    else if (estop) kind = 'estop'
    else if (alarm) kind = 'alarm'
    else if (g.state === 2) kind = 'hold'
    else if (g.state === 1) kind = 'stop'
    else kind = 'idle'
    const last = timeline[timeline.length - 1]
    if (last && last.kind === kind && last.program === program && last.e === g.s) last.e = g.e
    else timeline.push({ s: g.s, e: g.e, kind, program })

    if (kind === 'stop' || kind === 'alarm' || kind === 'estop' || kind === 'restart' || kind === 'nodata') { if (episodeMs === 0) episodeAtStart = g.s <= start; episodeMs += g.e - g.s }
    else closeEpisode()
    if (kind === 'restart') r.restarts++

    for (const [ps, pe] of minusBreaks(g.s, g.e, breaks)) {
      const ms = pe - ps
      if (!live) {
        if (g.restart) { r.restartMs += ms; r.plannedMs += ms; addLoss('restart', LOSS_LABEL.restart, ms) }
        else { r.noDataMs += ms; addLoss('nodata', LOSS_LABEL.nodata, ms); if (!cfg.excludeOutageFromPlanned) r.plannedMs += ms }
        continue
      }
      r.plannedMs += ms
      if (g.state === 3) {
        r.runMs += ms
        runIntervals.push([ps, pe])
        const key = program ?? '—'
        progRun.set(key, (progRun.get(key) ?? 0) + ms)
        continue
      }
      // every non-cycle-start second is downtime
      if (g.state === 2) r.holdMs += ms
      else r.stoppedMs += ms
      const lc = lossV !== null && lossV > 0 ? codeName.get(Math.round(lossV)) : undefined
      if (kind === 'estop') addLoss('estop', LOSS_LABEL.estop, ms)
      else if (kind === 'alarm') addLoss('alarm', LOSS_LABEL.alarm, ms)
      else if (lc) addLoss(`code:${lc.code}`, `${lc.code}. ${lc.name}`, ms)
      else if (g.state === 2) addLoss('hold', LOSS_LABEL.hold, ms)
      else if (manual) addLoss('manual', LOSS_LABEL.manual, ms)
      else if (g.state === 1) addLoss('stop', LOSS_LABEL.stop, ms)
      else addLoss('idle', LOSS_LABEL.idle, ms)
    }
  }
  closeEpisode()
  r.stops = episodes
  r.mttrMs = episodes ? episodeTotal / episodes : null
  r.mtbfMs = episodes ? r.runMs / episodes : null

  // ---- 3. parts made: every +1 step of D40 (never resets). D39 is only the fallback.
  const useD40 = input.parts.length >= 2
  const series = (useD40 ? input.parts : input.batchParts ?? []).filter((p) => p.t >= start && p.t <= end && Number.isFinite(p.v)).sort((a, b) => a.t - b.t)
  const cap = Math.max(20, ds * 2) // more than this in one sample interval is a counter glitch, not production
  const cp = { i: 0 }
  const events: PartEvent[] = []
  for (let i = 1; i < series.length; i++) {
    let delta = series[i].v - series[i - 1].v
    if (!useD40 && delta < 0) delta = series[i].v // D39 manual reset
    if (delta <= 0 || delta > cap) continue
    const pv = valueAt(input.program, cp, series[i].t)
    events.push({ t: series[i].t, qty: delta, program: pv === null ? '—' : String(Math.round(pv)), cycleMs: null })
    r.partsMade += delta
  }

  // ---- 4. cycle time per part: D20 final value, or (if D20 is junk) the cycle-run time between consecutive parts
  const runWithin = (a: number, b: number): number => runIntervals.reduce((m, [s, e]) => m + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0)
  let method: OeeResult['cycleMethod'] = 'none'
  if (ds <= 15 && events.length) {
    if (d20ok) {
      method = 'd20'
      for (const ev of events) {
        if (ev.qty !== 1) continue
        const near = inRange(cyc, ev.t - 2 * ds * 1000, ev.t + 2 * ds * 1000).filter((p) => p.v > 5000 && p.v < MAX_CYCLE_MS)
        if (near.length) ev.cycleMs = Math.max(...near.map((p) => p.v))
      }
    } else {
      method = 'interval'
      for (let i = 1; i < events.length; i++) {
        if (events[i].qty !== 1 || events[i].program !== events[i - 1].program) continue
        const ms = runWithin(events[i - 1].t, events[i].t)
        if (ms > 5000 && ms < MAX_CYCLE_MS) events[i].cycleMs = ms
      }
    }
  }
  r.cycleMethod = method

  // ---- 5. per program: full vs short cycles, ideal cycle time (standard, else fastest observed), performance
  const progs = new Set<string>([...progRun.keys(), ...events.map((e) => e.program)])
  const stats: ProgramStat[] = []
  const observedUpdates: Observed = {}
  const cycleStats: Record<string, ProgAgg> = {}
  let slowMs = 0
  for (const key of progs) {
    const evs = events.filter((e) => e.program === key)
    const std = cfg.idealCycleTimes[key]
    const cycles = evs.filter((e) => e.cycleMs !== null).map((e) => e.cycleMs as number)
    const ref = std ? std.ctSec * 1000 : median(cycles)
    const isShort = (ms: number | null) => ms !== null && ref !== null && ms < SHORT_CYCLE_RATIO * ref
    const fullC = cycles.filter((c) => !isShort(c))
    const shortC = cycles.filter((c) => isShort(c))
    const winBestFull = fullC.length ? Math.min(...fullC) / 1000 : undefined
    const winBestShort = shortC.length ? Math.min(...shortC) / 1000 : undefined
    if (ds <= 10 && (winBestFull || winBestShort)) observedUpdates[key] = { full: winBestFull, short: winBestShort }
    const stored = input.observed?.[key]
    const obsFull = [stored?.full, winBestFull].filter((x): x is number => !!x).reduce<number | undefined>((m, x) => (m === undefined ? x : Math.min(m, x)), undefined)
    const obsShort = [stored?.short, winBestShort].filter((x): x is number => !!x).reduce<number | undefined>((m, x) => (m === undefined ? x : Math.min(m, x)), undefined)
    const idealFull = std?.ctSec ?? obsFull ?? null
    const idealShort = std?.shortSec ?? obsShort ?? null
    const source: ProgramStat['idealSource'] = std ? 'standard' : idealFull !== null ? 'observed' : null

    let parts = 0, shortParts = 0
    for (const ev of evs) {
      parts += ev.qty
      const sh = isShort(ev.cycleMs)
      const ideal = sh ? idealShort ?? idealFull : idealFull
      if (sh) shortParts += ev.qty
      if (ideal !== null) {
        r.knownParts += ev.qty
        r.idealMs += ev.qty * ideal * 1000
        if (ev.cycleMs !== null) slowMs += Math.max(0, ev.cycleMs - ideal * 1000)
      }
    }
    const runMs = progRun.get(key) ?? 0
    if (idealFull !== null) r.knownRunMs += runMs
    if (source === 'observed' && parts > 0) r.performanceProvisional = true
    const sum = fullC.reduce((a, b) => a + b, 0) / 1000
    stats.push({
      program: key, name: std?.name ?? null, parts, runMs, idealCtSec: idealFull, idealSource: source, idealShortSec: idealShort,
      fullCycles: fullC.length, shortCycles: shortC.length, bestCtSec: winBestFull ?? null,
      medianCtSec: median(fullC) !== null ? (median(fullC) as number) / 1000 : null,
      cycleSumSec: sum, cycleN: fullC.length,
      actualCtSec: fullC.length ? sum / fullC.length : parts > 0 ? runMs / parts / 1000 : null,
    })
    cycleStats[key] = { runMs, parts, cycles: cycles.map((c) => Math.round(c / 100) / 10) }
    r.fullCycles += fullC.length
    r.shortCycles += shortC.length
  }
  r.programs = stats.sort((a, b) => b.runMs - a.runMs)
  r.slowMs = slowMs
  if (slowMs > 0) addLoss('slow', LOSS_LABEL.slow, slowMs, 'performance')

  r.availability = r.plannedMs > 0 ? r.runMs / r.plannedMs : null
  if (r.knownRunMs > 0) {
    r.performanceRaw = r.idealMs / r.knownRunMs
    r.performance = Math.min(1, r.performanceRaw)
  }
  r.rejects = input.rejects ?? 0
  r.qualityAssumed = input.rejects === null
  r.goodParts = Math.max(0, r.partsMade - r.rejects)
  r.quality = r.partsMade > 0 ? r.goodParts / r.partsMade : 1
  r.oee = r.availability !== null && r.performance !== null && r.quality !== null ? r.availability * r.performance * r.quality : null
  r.losses = [...lossMs.values()].filter((l) => l.ms > 0).sort((a, b) => b.ms - a.ms)
  r.machines = 1
  return { result: r, timeline, partEvents: events, observedUpdates, cycleStats }
}

/** Split the window at every manual reset of D39 (count drops) and work out A, P, Q and OEE for each batch. */
export function computeBatches(input: OeeInput): BatchResult[] {
  const b39 = (input.batchParts ?? []).filter((p) => p.t >= input.start && p.t <= input.end).sort((a, b) => a.t - b.t)
  const cuts: number[] = []
  for (let i = 1; i < b39.length; i++) if (b39[i].v < b39[i - 1].v) cuts.push(b39[i].t)
  if (!cuts.length) return []
  const edges = [input.start, ...cuts, input.end]
  const slice = (a: Sample[] | undefined, s: number, e: number) => a?.filter((p) => p.t >= s && p.t < e)
  const out: BatchResult[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const s = edges[i], e = edges[i + 1]
    if (e - s < 60_000) continue
    const res = computeOee({
      ...input, start: s, end: e,
      runState: slice(input.runState, s, e) ?? [], mode: slice(input.mode, s, e), alarm: slice(input.alarm, s, e) ?? [],
      estop: slice(input.estop, s, e) ?? [], program: slice(input.program, s, e) ?? [], parts: slice(input.parts, s, e) ?? [],
      batchParts: slice(input.batchParts, s, e), cycle: slice(input.cycle, s, e), status: slice(input.status, s, e),
      lossCode: slice(input.lossCode, s, e), breaks: input.breaks.filter(([bs, be]) => be > s && bs < e), rejects: null,
    }).result
    out.push({ start: s, end: e, program: res.programs.find((p) => p.runMs > 0)?.program ?? null, parts: res.partsMade, oee: res })
  }
  return out.slice(-30)
}

/** Combine machines (line / type / plant). Ratios are time- and count-weighted, not averages of averages. */
export function aggregate(list: OeeResult[], start: number, end: number): OeeResult {
  const r = emptyResult(start, end)
  const losses = new Map<string, LossSlice>()
  const progs = new Map<string, ProgramStat>()
  let epiTotal = 0
  const methods = new Set<string>()
  for (const m of list) {
    r.plannedMs += m.plannedMs; r.runMs += m.runMs; r.holdMs += m.holdMs; r.stoppedMs += m.stoppedMs
    r.restartMs += m.restartMs; r.noDataMs += m.noDataMs; r.restarts += m.restarts
    r.partsMade += m.partsMade; r.knownParts += m.knownParts; r.idealMs += m.idealMs; r.knownRunMs += m.knownRunMs
    r.slowMs += m.slowMs; r.fullCycles += m.fullCycles; r.shortCycles += m.shortCycles
    r.rejects += m.rejects; r.stops += m.stops; r.machines += m.machines
    if (m.performanceProvisional) r.performanceProvisional = true
    if (m.cycleMethod !== 'none') methods.add(m.cycleMethod)
    epiTotal += (m.mttrMs ?? 0) * m.stops
    for (const l of m.losses) {
      const c = losses.get(l.key)
      if (c) c.ms += l.ms
      else losses.set(l.key, { ...l })
    }
    for (const p of m.programs) {
      const c = progs.get(p.program)
      if (c) {
        c.parts += p.parts; c.runMs += p.runMs; c.fullCycles += p.fullCycles; c.shortCycles += p.shortCycles
        c.cycleSumSec += p.cycleSumSec; c.cycleN += p.cycleN
        if (p.bestCtSec !== null) c.bestCtSec = c.bestCtSec === null ? p.bestCtSec : Math.min(c.bestCtSec, p.bestCtSec)
        if (c.idealCtSec === null) { c.idealCtSec = p.idealCtSec; c.idealSource = p.idealSource; c.idealShortSec = p.idealShortSec }
      } else progs.set(p.program, { ...p })
    }
  }
  r.qualityAssumed = list.length === 0 || list.every((m) => m.qualityAssumed)
  r.cycleMethod = methods.size === 0 ? 'none' : methods.size === 1 ? ([...methods][0] as OeeResult['cycleMethod']) : 'd20'
  r.availability = r.plannedMs > 0 ? r.runMs / r.plannedMs : null
  if (r.knownRunMs > 0) { r.performanceRaw = r.idealMs / r.knownRunMs; r.performance = Math.min(1, r.performanceRaw) }
  r.goodParts = Math.max(0, r.partsMade - r.rejects)
  r.quality = r.partsMade > 0 ? r.goodParts / r.partsMade : list.length ? 1 : null
  r.oee = r.availability !== null && r.performance !== null && r.quality !== null ? r.availability * r.performance * r.quality : null
  r.mttrMs = r.stops ? epiTotal / r.stops : null
  r.mtbfMs = r.stops ? r.runMs / r.stops : null
  r.losses = [...losses.values()].sort((a, b) => b.ms - a.ms)
  r.programs = [...progs.values()]
    .map((p) => ({ ...p, actualCtSec: p.cycleN ? p.cycleSumSec / p.cycleN : p.parts > 0 ? p.runMs / p.parts / 1000 : null }))
    .sort((a, b) => b.runMs - a.runMs)
  return r
}
