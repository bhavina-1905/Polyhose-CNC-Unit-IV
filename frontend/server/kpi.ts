// KPI tab: everything is built from stored hours (fast) for the selected range and scope.
import { aggToResult, emptyAgg, medianOf, mergeInto, type HourAgg } from '../shared/agg.ts'
import { shiftWindow } from '../shared/range.ts'
import { addDays, epochToLocalDate } from '../shared/time.ts'
import type { AppConfig, KpiResponse, MachineCount, WindowInfo } from '../shared/types.ts'
import { getObserved } from './config.ts'
import { floorH, H } from './hours.ts'
import type { Service } from './service.ts'

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const top = <T,>(a: T[], k: (x: T) => number, n: number): T[] => [...a].sort((x, y) => k(y) - k(x)).slice(0, n)

export async function buildKpis(svc: Service, ids: string[], win: WindowInfo, cfg: AppConfig): Promise<KpiResponse> {
  const off = cfg.utcOffsetMinutes * 60_000
  const span = win.end - win.start
  const per = await Promise.all(ids.map(async (id) => {
    try {
      const p = await svc.hours.rangeParts(id, win)
      const acc = emptyAgg()
      if (p.lead) mergeInto(acc, p.lead)
      for (const r of p.rows) mergeInto(acc, r.agg)
      if (p.trail) mergeInto(acc, p.trail)
      return { id, p, acc }
    } catch { return { id, p: { lead: null, leadAt: win.start, rows: [], trail: null, trailAt: win.end }, acc: emptyAgg() } }
  }))
  const act = per.filter((m) => m.acc.planned > 0 && m.acc.nodata < 0.98 * span)
  const total = emptyAgg()
  for (const m of act) mergeInto(total, m.acc)
  let rej: number | null = null
  for (const m of act) { const r = svc.rejectsFor(m.id, win, cfg); if (r !== null) rej = (rej ?? 0) + r }
  const res = aggToResult(total, { cfg, observed: getObserved(), rejects: rej, start: win.start, end: win.end, machines: act.length })

  // ---- TEEP and loss waterfall (machine-time)
  const calendar = act.length * span
  const planned = total.planned
  const steps: KpiResponse['waterfall'] = [{ key: 'calendar', label: 'Calendar time', ms: calendar, kind: 'total' }]
  if (calendar - planned > 1000) steps.push({ key: 'unscheduled', label: 'Not scheduled (breaks, before commissioning)', ms: calendar - planned, kind: 'loss' })
  steps.push({ key: 'planned', label: 'Planned production time', ms: planned, kind: 'total' })
  for (const l of res.losses.filter((x) => x.category === 'availability')) steps.push({ key: l.key, label: l.label, ms: l.ms, kind: 'loss' })
  steps.push({ key: 'run', label: 'Run time (cycle start)', ms: total.run, kind: 'total' })
  const unscored = Math.max(0, total.run - res.knownRunMs)
  const other = Math.max(0, res.knownRunMs - res.idealMs - res.slowMs)
  const rejLoss = res.quality !== null ? res.idealMs * (1 - res.quality) : 0
  if (res.slowMs > 1000) steps.push({ key: 'slow', label: 'Slow cycles', ms: res.slowMs, kind: 'loss' })
  if (other > 1000) steps.push({ key: 'partial', label: 'Partial / unfinished cycles', ms: other, kind: 'loss' })
  if (unscored > 1000) steps.push({ key: 'unscored', label: 'Run time of products without an ideal cycle time', ms: unscored, kind: 'loss' })
  if (rejLoss > 1000) steps.push({ key: 'rejects', label: 'Rejected parts', ms: rejLoss, kind: 'loss' })
  steps.push({ key: 'productive', label: 'Fully productive time', ms: Math.max(0, total.run - res.slowMs - other - unscored - rejLoss), kind: 'result' })

  // ---- heatmap (utilisation by hour) and throughput (parts per bucket)
  const days = span <= 31 * 24 * H
  const cell = new Map<string, { run: number; planned: number }>()
  const labelOf = new Map<string, string>()
  const bucketMs = [H, 2 * H, 3 * H, 6 * H, 12 * H, 24 * H, 48 * H, 7 * 24 * H, 14 * 24 * H, 30 * 24 * H].find((b) => span / b <= 48) ?? 30 * 24 * H
  const origin = bucketMs >= 24 * H ? Math.floor((win.start + off) / (24 * H)) * 24 * H - off : win.start
  const nb = Math.max(1, Math.ceil((win.end - origin) / bucketMs))
  const thr = Array.from({ length: nb }, (_, i) => ({ t: origin + i * bucketMs, parts: 0 }))
  const addPoint = (hourStart: number, a: HourAgg) => {
    const d = new Date(hourStart + off)
    const day = d.toISOString().slice(0, 10)
    const key = days ? `${day}|${d.getUTCHours()}` : `${d.getUTCDay()}|${d.getUTCHours()}`
    labelOf.set(days ? day : String(d.getUTCDay()), days ? `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}` : DOW[d.getUTCDay()])
    const c = cell.get(key) ?? { run: 0, planned: 0 }
    c.run += a.run; c.planned += a.planned; cell.set(key, c)
    thr[Math.min(nb - 1, Math.max(0, Math.floor((hourStart - origin) / bucketMs)))].parts += a.parts
  }
  for (const m of act) {
    if (m.p.lead) addPoint(floorH(m.p.leadAt), m.p.lead)
    for (const r of m.p.rows) addPoint(r.hour, r.agg)
    if (m.p.trail) addPoint(m.p.trailAt, m.p.trail)
  }
  const keys = [...new Set([...cell.keys()].map((k) => k.split('|')[0]))].sort((a, b) => (days ? a.localeCompare(b) : ((Number(a) + 6) % 7) - ((Number(b) + 6) % 7)))
  const heat: KpiResponse['heat'] = {
    mode: days ? 'days' : 'dow',
    rows: keys.map((k) => ({ label: labelOf.get(k) ?? k, cells: Array.from({ length: 24 }, (_, h) => { const c = cell.get(`${k}|${h}`); return c && c.planned > 0 ? c.run / c.planned : null }) })),
  }

  // ---- alarms
  const alarmMachines = new Map<string, number>()
  for (const m of act) for (const t of Object.keys(m.acc.x.alarms)) alarmMachines.set(t, (alarmMachines.get(t) ?? 0) + 1)
  const alarmRows = Object.entries(total.x.alarms).map(([text, v]) => ({ text, n: v.n, ms: v.ms, machines: alarmMachines.get(text) ?? 1 }))
  const alarmN = alarmRows.reduce((s, r) => s + r.n, 0), alarmMs = alarmRows.reduce((s, r) => s + r.ms, 0)

  // ---- per-machine tables
  const byM = (f: (a: HourAgg) => number): MachineCount[] => top(act.map((m) => ({ id: m.id, n: f(m.acc), ms: 0 })).filter((x) => x.n > 0), (x) => x.n, 8)
  const stopsTop = top(act.filter((m) => m.acc.x.hold.microN > 0).map((m) => ({ id: m.id, n: m.acc.x.hold.microN, ms: m.acc.x.hold.microMs })), (x) => x.n, 8)
  const chgTop = top(act.filter((m) => m.acc.x.change.n > 0).map((m) => ({ id: m.id, n: m.acc.x.change.n, ms: m.acc.x.change.ms })), (x) => x.n, 8)
  void byM

  // ---- cycle-time drift: first third vs last third of the range, per product
  const drift: KpiResponse['drift'] = []
  if (span >= 6 * H) {
    const a = win.start + span / 3, c = win.start + (2 * span) / 3
    const first = new Map<string, number[]>(), last = new Map<string, number[]>(), all = new Map<string, number[]>()
    for (const m of act) for (const r of m.p.rows) for (const [prog, p] of Object.entries(r.agg.programs)) {
      if (!p.cycles.length) continue
      const push = (mp: Map<string, number[]>) => { const l = mp.get(prog) ?? []; l.push(...p.cycles); mp.set(prog, l) }
      push(all)
      if (r.hour < a) push(first); else if (r.hour >= c) push(last)
    }
    for (const [prog, cyc] of all) {
      const ref = cfg.idealCycleTimes[prog]?.ctSec ?? medianOf(cyc)
      if (ref === null) continue
      const fl = (first.get(prog) ?? []).filter((x) => x >= 0.7 * ref), ll = (last.get(prog) ?? []).filter((x) => x >= 0.7 * ref)
      if (fl.length < 8 || ll.length < 8) continue
      const f = fl.reduce((s, x) => s + x, 0) / fl.length, l = ll.reduce((s, x) => s + x, 0) / ll.length
      drift.push({ program: prog, name: cfg.idealCycleTimes[prog]?.name ?? null, firstSec: f, lastSec: l, pct: (l - f) / f, n: Math.min(fl.length, ll.length) })
    }
    drift.sort((x, y) => Math.abs(y.pct) - Math.abs(x.pct))
  }

  // ---- shift start-up loss: time from shift start to the first cycle start
  const startupRows: KpiResponse['startup']['rows'] = []
  const firstDay = addDays(epochToLocalDate(win.start, cfg.utcOffsetMinutes), -1)
  const lastDay = epochToLocalDate(win.end, cfg.utcOffsetMinutes)
  const dayList: string[] = []
  for (let d = firstDay; d <= lastDay && dayList.length < 22; d = addDays(d, 1)) dayList.push(d)
  for (const date of dayList.slice(-21)) for (const sh of cfg.shifts) {
    const w = shiftWindow(cfg, date, sh.id)
    if (!w || w.start < win.start - 1 || w.start >= win.end) continue
    const delays: number[] = []
    for (const m of act) {
      let fr: number | null = null
      const consider = (t: number, a: HourAgg | null) => { if (a && a.firstRun !== null && a.run > 0 && t >= floorH(w.start) && t < w.end && a.firstRun >= w.start && a.firstRun < w.end) fr = fr === null ? a.firstRun : Math.min(fr, a.firstRun) }
      consider(floorH(m.p.leadAt), m.p.lead)
      for (const r of m.p.rows) consider(r.hour, r.agg)
      consider(m.p.trailAt, m.p.trail)
      if (fr !== null) delays.push((fr - w.start) / 60_000)
    }
    if (delays.length) startupRows.push({ date, shift: sh.name, avgMin: delays.reduce((s, x) => s + x, 0) / delays.length, ran: delays.length })
  }

  // ---- live: job progress and shift forecast
  const live = await svc.live()
  const now = Date.now()
  const jobs: KpiResponse['jobs'] = []
  for (const l of live) {
    if (!ids.includes(l.id) || !l.partsRequired || l.partsRequired <= 0 || l.parts === null) continue
    const rem = l.partsRequired - l.parts
    const acc = per.find((p) => p.id === l.id)?.acc
    const cyc = l.program && acc?.programs[l.program]?.cycles.length ? medianOf(acc.programs[l.program].cycles) : (l.program ? cfg.idealCycleTimes[l.program]?.ctSec ?? null : null)
    jobs.push({ id: l.id, program: l.program, made: l.parts, required: l.partsRequired, etaMs: rem <= 0 ? 0 : cyc ? now + rem * cyc * 1000 : null })
  }
  jobs.sort((x, y) => (x.etaMs ?? Infinity) - (y.etaMs ?? Infinity))
  let forecast: KpiResponse['forecast'] = null
  if (win.live && win.shiftRef && span >= 10 * 60_000) {
    const sh = cfg.shifts.find((s) => s.id === win.shiftRef!.shiftId)
    const fullMs = win.fullEnd - win.start
    forecast = { shiftName: sh?.name ?? 'Shift', parts: total.parts, elapsedMs: span, fullMs, projected: Math.round((total.parts / span) * fullMs) }
  }

  const cutN = total.x.cut.n
  const rssi = total.x.analog.rssi
  return {
    window: win,
    machines: { active: act.length, inactive: per.length - act.length },
    teep: { calendarMs: calendar, plannedMs: planned, runMs: total.run, teep: calendar > 0 ? total.run / calendar : null, utilisation: planned > 0 ? total.run / planned : null },
    waterfall: steps, heat, throughput: thr, bucketMs,
    alarms: { top: top(alarmRows, (r) => r.ms, 10), total: { n: alarmN, ms: alarmMs }, repeat: alarmRows.filter((r) => r.n >= 3).length, mtbaMs: alarmN > 0 ? calendar / alarmN : null },
    stops: { holds: { n: total.x.hold.n, ms: total.x.hold.ms }, micro: { n: total.x.hold.microN, ms: total.x.hold.microMs }, top: stopsTop },
    changeover: { n: total.x.change.n, ms: total.x.change.ms, avgMs: total.x.change.n ? total.x.change.ms / total.x.change.n : null, byMachine: chgTop },
    loadUnload: {
      secPerPart: total.parts > 0 ? total.x.idle.shortMs / 1000 / total.parts : null, shortMs: total.x.idle.shortMs, longMs: total.x.idle.longMs,
      byMachine: top(act.filter((m) => m.acc.parts >= 5).map((m) => ({ id: m.id, secPerPart: m.acc.x.idle.shortMs / 1000 / m.acc.parts })), (x) => x.secPerPart, 8),
    },
    drift: drift.slice(0, 10),
    cutting: {
      avgSpindle: cutN ? total.x.cut.sp / cutN : null, airShare: cutN ? total.x.cut.air / cutN : null, avgX: cutN ? total.x.cut.x / cutN : null, avgZ: cutN ? total.x.cut.z / cutN : null,
      byMachine: top(act.filter((m) => m.acc.x.cut.n >= 10).map((m) => ({ id: m.id, spindle: m.acc.x.cut.sp / m.acc.x.cut.n, air: m.acc.x.cut.air / m.acc.x.cut.n })), (x) => x.air, 8),
    },
    startup: { avgMin: startupRows.length ? startupRows.reduce((s, r) => s + r.avgMin, 0) / startupRows.length : null, rows: startupRows.slice(-12) },
    gateway: {
      onlinePct: total.planned > 0 ? 1 - total.nodata / total.planned : null, nodataMs: total.nodata, restarts: total.restarts, restartMs: total.restart,
      rssiAvg: rssi && rssi.n ? rssi.sum / rssi.n : null, rssiMin: rssi && rssi.n ? rssi.min : null,
      byMachine: top(act.filter((m) => m.acc.planned > 0).map((m) => ({ id: m.id, onlinePct: 1 - m.acc.nodata / m.acc.planned, restarts: m.acc.restarts })), (x) => 1 - x.onlinePct + x.restarts, 8),
    },
    jobs: jobs.slice(0, 15), forecast, energy: null,
  }
}
