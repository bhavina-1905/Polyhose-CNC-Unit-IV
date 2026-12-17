import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregate, computeBatches, computeOee, type OeeInput, type Sample } from '../shared/oee.ts'

const S = 1000
const cfg: OeeInput['cfg'] = { idealCycleTimes: {}, gapSeconds: 60, excludeOutageFromPlanned: false, lossCodes: [{ code: 3, name: 'Tool change', category: 'availability' }] }
// 1 sample / 10 s over one hour
const series = (f: (i: number) => number, n = 360): Sample[] => Array.from({ length: n }, (_, i) => ({ t: i * 10 * S, v: f(i) }))

// A production hour: 6 cycles of 600 s. Cycle start (D0=3) for 580 s, then 20 s reset/idle (load-unload).
// D20 climbs during the cycle and holds its final value (580 s). D40 steps +1 at the end of each cycle.
const pos = (i: number) => i % 60
const base = (over: Partial<OeeInput> = {}): OeeInput => ({
  start: 0, end: 3600 * S,
  runState: series((i) => (pos(i) < 58 ? 3 : 0)),
  mode: series(() => 1), alarm: series(() => 0), estop: series(() => 0),
  program: series(() => 7896),
  parts: series((i) => 1000 + Math.floor(i / 60) + (pos(i) >= 58 ? 1 : 0)),
  batchParts: series((i) => 5 + Math.floor(i / 60) + (pos(i) >= 58 ? 1 : 0)),
  cycle: series((i) => (pos(i) < 58 ? pos(i) * 10_000 : 580_000)),
  status: series(() => 1),
  breaks: [], cfg, rejects: null, sampleSec: 10, ...over,
})

test('only D0 = 3 counts as run time; reset/idle, stop and feed hold are downtime', () => {
  // 0-15 min idle (0), 15-30 feed hold (2), 30-45 stopped (1), 45-60 cycle start (3)
  const { result } = computeOee(base({ runState: series((i) => (i < 90 ? 0 : i < 180 ? 2 : i < 270 ? 1 : 3)) }))
  assert.ok(Math.abs(result.availability! - 0.25) < 0.01, `A ${result.availability}`)
  assert.ok(Math.abs(result.holdMs - 900 * S) < 20 * S)
  const keys = Object.fromEntries(result.losses.map((l) => [l.key, l.ms]))
  assert.ok(keys.idle > 850 * S && keys.hold > 850 * S && keys.stop > 850 * S)
})

test('alarm and e-stop win over the D0 label; manual mode is its own loss', () => {
  const rs = series((i) => (i < 120 ? 0 : 3))
  const alarm = computeOee(base({ runState: rs, alarm: series((i) => (i < 60 ? 1 : 0)) })).result
  assert.ok(alarm.losses.find((l) => l.key === 'alarm')!.ms > 550 * S)
  const estop = computeOee(base({ runState: rs, estop: series((i) => (i < 60 ? 2 : 0)) })).result
  assert.ok(estop.losses.find((l) => l.key === 'estop')!.ms > 550 * S)
  const jog = computeOee(base({ runState: rs, mode: series((i) => (i < 120 ? 5 : 1)) })).result
  assert.ok(jog.losses.find((l) => l.key === 'manual')!.ms > 1100 * S)
})

test('parts come from D40 steps; D39 manual reset does not matter', () => {
  const { result } = computeOee(base({ batchParts: series((i) => (i < 180 ? 10 + Math.floor(i / 60) : Math.floor((i - 180) / 60))) }))
  assert.equal(result.partsMade, 6)
})

test('a counter glitch (huge jump) is not counted as production', () => {
  const parts = series((i) => 1000 + Math.floor(i / 60) + (i > 200 ? 462_000 : 0))
  const { result } = computeOee(base({ parts }))
  assert.ok(result.partsMade <= 6, `parts ${result.partsMade}`)
})

test('cycle time from D20 final value; ideal = fastest observed until standards exist', () => {
  const { result } = computeOee(base())
  assert.equal(result.cycleMethod, 'd20')
  const p = result.programs[0]
  assert.equal(p.idealSource, 'observed')
  assert.ok(Math.abs(p.idealCtSec! - 580) < 1)
  assert.equal(result.performanceProvisional, true)
  // 6 parts x 580 s ideal / 3480 s run = 100%
  assert.ok(Math.abs(result.performance! - 1) < 0.02, `P ${result.performance}`)
})

test('standard cycle time replaces the observed one and exposes slow cycles', () => {
  const { result } = computeOee(base({ cfg: { ...cfg, idealCycleTimes: { '7896': { ctSec: 500 } } } }))
  assert.equal(result.programs[0].idealSource, 'standard')
  assert.equal(result.performanceProvisional, false)
  assert.ok(Math.abs(result.performance! - (6 * 500) / 3480) < 0.02)
  assert.ok(result.slowMs > 6 * 70 * S) // each cycle is ~80 s slower than the 500 s standard
})

test('short (partial) cycles are classed separately and use their own ideal time', () => {
  // cycles 1-5 are full (580 s); cycle 6 is interrupted and finished after a restart: only 200 s
  const cycle = series((i) => { const c = Math.floor(i / 60); return c < 5 ? (pos(i) < 58 ? pos(i) * 10_000 : 580_000) : pos(i) < 20 ? pos(i) * 10_000 : 200_000 })
  const runState = series((i) => (Math.floor(i / 60) < 5 ? (pos(i) < 58 ? 3 : 0) : pos(i) < 20 ? 3 : 0))
  const { result } = computeOee(base({ cycle, runState }))
  assert.equal(result.fullCycles, 5)
  assert.equal(result.shortCycles, 1)
})

test('when D20 is junk the time between parts is used instead', () => {
  const junk = series((i) => (i % 2 ? 1.2e14 : -9e13))
  const { result, partEvents } = computeOee(base({ cycle: junk }))
  assert.equal(result.cycleMethod, 'interval')
  assert.ok(partEvents.filter((e) => e.cycleMs).length >= 4)
  assert.ok(Math.abs(result.programs[0].idealCtSec! - 580) < 15)
})

test('performance is null without any cycle information or standard', () => {
  const { result } = computeOee(base({ cycle: [], sampleSec: 600 }))
  assert.equal(result.performance, null)
  assert.equal(result.oee, null)
  assert.ok(result.availability! > 0.9)
})

test('planned breaks are removed from planned time', () => {
  const { result } = computeOee(base({ breaks: [[0, 600 * S]] }))
  assert.ok(Math.abs(result.plannedMs - 3000 * S) < 20 * S)
})

test('offline gap is no-data downtime; Status = 0 also marks the CNC offline', () => {
  const rs = series((i) => (pos(i) < 58 ? 3 : 0)).filter((p) => p.t < 1200 * S || p.t >= 2400 * S)
  const gap = computeOee(base({ runState: rs })).result
  assert.ok(Math.abs(gap.noDataMs - 1200 * S) < 30 * S, `noData ${gap.noDataMs}`)
  const stale = computeOee(base({ status: series((i) => (i >= 120 && i < 240 ? 0 : 1)) })).result
  assert.ok(Math.abs(stale.noDataMs - 1200 * S) < 30 * S, `status0 ${stale.noDataMs}`)
  const ex = computeOee(base({ runState: rs, cfg: { ...cfg, excludeOutageFromPlanned: true } })).result
  assert.ok(ex.noDataMs > 0 && ex.plannedMs < 2500 * S)
})

test('power-off restart: ~90 s offline, then e-stop + MDI mode + D20 reset', () => {
  const gapFrom = 1200 * S, gapTo = 1290 * S
  const keep = (a: Sample[]) => a.filter((p) => p.t < gapFrom || p.t >= gapTo)
  const b = base()
  const { result, timeline } = computeOee({
    ...b,
    runState: keep(b.runState), mode: keep(series((i) => (i * 10 * S >= gapTo && i * 10 * S < 1400 * S ? 0 : 1))),
    estop: keep(series((i) => (i * 10 * S >= gapTo && i * 10 * S < 1320 * S ? 1 : 0))),
    cycle: keep(series((i) => (i * 10 * S >= gapTo ? 0 : pos(i) * 10_000))), program: keep(b.program), alarm: keep(b.alarm), parts: keep(b.parts), status: keep(b.status!),
  })
  assert.equal(result.restarts, 1)
  assert.ok(result.restartMs > 80 * S && result.restartMs < 100 * S)
  assert.equal(result.noDataMs, 0)
  assert.ok(timeline.some((t) => t.kind === 'restart'))
})

test('an offline gap without the restart signature stays "no data"', () => {
  const b = base()
  const keep = (a: Sample[]) => a.filter((p) => p.t < 1200 * S || p.t >= 1290 * S)
  const { result } = computeOee({ ...b, runState: keep(b.runState), estop: keep(b.estop), mode: keep(b.mode!), cycle: keep(b.cycle!), program: keep(b.program), alarm: keep(b.alarm), parts: keep(b.parts), status: keep(b.status!) })
  assert.equal(result.restarts, 0)
  assert.ok(result.noDataMs > 80 * S)
})

test('rejects reduce quality', () => {
  const { result } = computeOee(base({ rejects: 1 }))
  assert.equal(result.qualityAssumed, false)
  assert.ok(Math.abs(result.quality! - 5 / 6) < 1e-9)
})

test('batches are split at every manual reset of D39 and scored separately', () => {
  // D39 reset at 30 min
  const batchParts = series((i) => (i < 180 ? 10 + Math.floor(i / 60) : Math.floor((i - 180) / 60)))
  const batches = computeBatches(base({ batchParts }))
  assert.equal(batches.length, 2)
  assert.equal(batches[0].end, batches[1].start)
  assert.equal(batches[0].program, '7896')
  assert.ok(batches.every((b) => b.oee.availability! > 0.9))
  assert.equal(computeBatches(base()).length, 0)
})

test('aggregate is count/time weighted (not an average of percentages)', () => {
  // machine A: 1 h run, ideal 6 x 580 s.  machine B: 10 min of run time but only 1 part
  const a = computeOee(base()).result
  const b = computeOee(base({ runState: series((i) => (i < 60 ? 3 : 0)), parts: series((i) => 1000 + (i >= 58 ? 1 : 0)) })).result
  const agg = aggregate([a, b], 0, 3600 * S)
  assert.equal(agg.machines, 2)
  assert.ok(Math.abs(agg.idealMs - (a.idealMs + b.idealMs)) < 1)
  assert.ok(Math.abs(agg.performanceRaw! - (a.idealMs + b.idealMs) / (a.knownRunMs + b.knownRunMs)) < 1e-9)
})
