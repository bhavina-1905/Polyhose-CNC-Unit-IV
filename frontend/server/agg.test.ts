import test from 'node:test'
import assert from 'node:assert/strict'
import { aggToResult, computeHourAgg, emptyAgg, mergeInto, type HourAgg } from '../shared/agg.ts'
import { computeOee, type OeeInput, type Sample } from '../shared/oee.ts'

const S = 1000, H = 3600 * S
const cfg: OeeInput['cfg'] = { idealCycleTimes: { '7896': { ctSec: 580 }, '2310': { ctSec: 580 } }, gapSeconds: 60, excludeOutageFromPlanned: false, lossCodes: [] }
const N = 4 * 360 // 4 hours at 10 s
const ser = (f: (i: number) => number): Sample[] => Array.from({ length: N }, (_, i) => ({ t: i * 10 * S, v: f(i) }))
const min = (i: number) => (i * 10) / 60 // minutes

// production: 600 s cycles (580 s cycle start + 20 s idle), program changes at minute 150, feed hold at 70-75 min,
// alarm from minute 118 to 128 (crosses the 2 h boundary), a 4 minute offline gap at minute 200
const pos = (i: number) => i % 60
const stateAt = (i: number) => {
  const m = min(i)
  if (m >= 118 && m < 128) return 0
  if (m >= 70 && m < 75) return 2
  if (m >= 148 && m < 151) return 0
  return pos(i) < 58 ? 3 : 0
}
const gap = (p: Sample) => !(min(p.t / 10_000) >= 200 && min(p.t / 10_000) < 204)
const series = {
  runState: ser(stateAt).filter(gap),
  mode: ser(() => 1).filter(gap), estop: ser(() => 0).filter(gap),
  alarm: ser((i) => (min(i) >= 118 && min(i) < 128 ? 1 : 0)).filter(gap),
  program: ser((i) => (min(i) < 150 ? 7896 : 2310)).filter(gap),
  parts: ser((i) => 1000 + Math.floor(i / 60) + (pos(i) >= 58 ? 1 : 0)).filter(gap),
  cycle: ser((i) => (pos(i) < 58 ? pos(i) * 10_000 : 580_000)).filter(gap),
  status: ser(() => 1).filter(gap),
}
const base = (start: number, end: number, extra: Partial<OeeInput> = {}): OeeInput => ({ start, end, ...series, breaks: [], cfg, rejects: null, sampleSec: 10, ...extra })
const alarmText = [{ t: 118 * 60 * S, s: '1086 A8.6:TOOL 7 WORNOUT, CHANGE INSERT' }, { t: 119 * 60 * S, s: '1086 A8.6:TOOL 7 WORNOUT, CHANGE INSERT' }]

function merged(): HourAgg {
  const acc = emptyAgg()
  for (let h = 0; h < 4; h++) mergeInto(acc, computeHourAgg(base(h * H, (h + 1) * H, { continuedAtStart: h > 0 }), { alarmText }).agg)
  return acc
}

test('summing four hourly aggregates matches computing the whole window at once', () => {
  const whole = computeOee(base(0, 4 * H)).result
  const m = aggToResult(merged(), { cfg, rejects: null, start: 0, end: 4 * H })
  assert.ok(Math.abs(m.plannedMs - whole.plannedMs) < 20 * S, `planned ${m.plannedMs} vs ${whole.plannedMs}`)
  assert.ok(Math.abs(m.runMs - whole.runMs) < 30 * S, `run ${m.runMs} vs ${whole.runMs}`)
  assert.ok(Math.abs(m.holdMs - whole.holdMs) < 20 * S)
  assert.ok(Math.abs(m.noDataMs - whole.noDataMs) < 30 * S, `nodata ${m.noDataMs} vs ${whole.noDataMs}`)
  assert.equal(m.partsMade, whole.partsMade)
  assert.ok(Math.abs(m.availability! - whole.availability!) < 0.01)
  assert.ok(Math.abs(m.performance! - whole.performance!) < 0.03, `P ${m.performance} vs ${whole.performance}`)
  assert.equal(m.stops, whole.stops, 'an alarm crossing the hour boundary is one stop, not two')
})

test('alarm, hold, changeover and idle extras survive the merge', () => {
  const a = merged()
  const al = Object.entries(a.x.alarms)
  assert.equal(al.length, 1)
  assert.match(al[0][0], /TOOL 7 WORNOUT/)
  assert.equal(al[0][1].n, 1, 'counted once, in the hour where it starts')
  assert.ok(Math.abs(al[0][1].ms - 10 * 60 * S) < 30 * S, `alarm time ${al[0][1].ms}`)
  assert.ok(a.x.hold.n >= 1 && a.x.hold.ms >= 4 * 60 * S)
  assert.equal(a.x.change.n, 1)
  assert.ok(a.x.change.ms > 0)
  assert.ok(a.x.idle.shortN > 5 && a.x.idle.longMs >= 0)
})

test('a stored aggregate survives JSON and keeps the cycle benchmark', () => {
  const a = JSON.parse(JSON.stringify(merged())) as HourAgg
  const p = a.programs['7896']
  assert.ok(p.parts > 0 && p.cycles.length > 5 && Math.abs(Math.min(...p.cycles) - 580) < 2)
})

test('ideal cycle times are applied at query time: changing the standard needs no recompute', () => {
  const a = merged()
  const fast = aggToResult(a, { cfg: { idealCycleTimes: { '7896': { ctSec: 400 }, '2310': { ctSec: 400 } } }, rejects: null, start: 0, end: 4 * H })
  const slow = aggToResult(a, { cfg: { idealCycleTimes: { '7896': { ctSec: 580 }, '2310': { ctSec: 580 } } }, rejects: null, start: 0, end: 4 * H })
  assert.ok(fast.performance! < slow.performance!)
  assert.equal(slow.programs.find((p) => p.program === '7896')!.idealSource, 'standard')
  assert.ok(fast.slowMs > slow.slowMs)
  const prov = aggToResult(a, { cfg: { idealCycleTimes: {} }, rejects: null, start: 0, end: 4 * H })
  assert.equal(prov.performanceProvisional, true)
  assert.equal(aggToResult(a, { cfg, rejects: 2, start: 0, end: 4 * H }).rejects, 2)
})

test('empty aggregate (machine with no data) is harmless', () => {
  const r = aggToResult(emptyAgg(), { cfg, rejects: null, start: 0, end: H })
  assert.equal(r.availability, null)
  assert.equal(r.machines, 0)
})

test('full vs short is decided over the whole range, so one hour with a lone partial cycle cannot set the benchmark', () => {
  const a = emptyAgg()
  a.programs['1'] = { runMs: 0, parts: 20, cycles: [90, 91, 92, 90, 93, 91, 90, 92, 91, 90, 93, 92, 91, 90, 91, 92, 90, 91, 92, 15] } // one 15 s partial cycle
  const r = aggToResult(a, { cfg: { idealCycleTimes: {} }, rejects: null, start: 0, end: H })
  const p = r.programs[0]
  assert.equal(p.shortCycles, 1)
  assert.equal(p.bestCtSec, 90)
  assert.equal(p.idealCtSec, 90, 'benchmark is the fastest FULL cycle')
})
