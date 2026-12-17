import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { computeExtras, emptyAgg, type HourAgg } from '../shared/agg.ts'
import type { Sample } from '../shared/oee.ts'
import type { TimelineSeg } from '../shared/types.ts'
import { HourStore } from './store.ts'

const H = 3_600_000
function withStore(fn: (s: HourStore) => void): void {
  mkdirSync('test-results', { recursive: true })
  const dir = mkdtempSync(join('test-results', 'store-'))
  const s = new HourStore(dir)
  try { fn(s) } finally { s.close(); rmSync(dir, { recursive: true, force: true }) }
}
const row = (run: number, parts: number): HourAgg => {
  const a = emptyAgg()
  a.planned = H; a.run = run; a.parts = parts; a.firstRun = 1000; a.lastRun = 2000
  a.losses = { idle: { label: 'Idle', ms: H - run, cat: 'availability' } }
  a.programs = { '7896': { runMs: run, parts, cycles: [580.2, 579.9] } }
  a.x.alarms = { 'A1 TEST': { n: 2, ms: 5000 } }
  a.x.analog = { tSp: { n: 60, sum: 3600, max: 61, min: 59 } }
  return a
}

test('store round-trips an hour exactly, keeps hours apart, and ignores other config versions', () => {
  withStore((s) => {
    s.put([{ machine: 'M1', hour: 0, ver: 'v', agg: row(1800_000, 3) }, { machine: 'M1', hour: H, ver: 'v', agg: row(600_000, 1) }, { machine: 'M2', hour: 0, ver: 'v', agg: row(0, 0) }])
    const got = s.get('M1', 0, 2 * H, 'v')
    assert.equal(got.length, 2)
    assert.equal(got[0].agg.run, 1800_000)
    assert.deepEqual(got[0].agg.programs['7896'].cycles, [580.2, 579.9])
    assert.equal(got[0].agg.x.alarms['A1 TEST'].n, 2)
    assert.equal(got[0].agg.x.analog.tSp.max, 61)
    assert.equal(got[0].agg.losses.idle.ms, H - 1800_000)
    assert.equal(got[0].agg.firstRun, 1000)
    assert.deepEqual([...s.covered('M1', 0, 3 * H, 'v')].sort(), [0, H])
    assert.equal(s.covered('M1', 0, 3 * H, 'other-version').size, 0, 'a changed breaks/gap config makes stored hours stale')
    assert.equal(s.get('M2', 0, H, 'v')[0].agg.run, 0)
  })
})

test('putting the same hour again replaces it (recompute after a config change)', () => {
  withStore((s) => {
    s.put([{ machine: 'M1', hour: 0, ver: 'v1', agg: row(100, 1) }])
    s.put([{ machine: 'M1', hour: 0, ver: 'v2', agg: row(900, 5) }])
    assert.equal(s.get('M1', 0, H, 'v1').length, 0)
    assert.equal(s.get('M1', 0, H, 'v2')[0].agg.parts, 5)
    assert.deepEqual(s.stats(), { rows: 1, machines: 1, from: 0, to: 0 })
  })
})

test('core rows (for heatmaps) come back without parsing JSON, filtered by machine and time', () => {
  withStore((s) => {
    s.put([{ machine: 'A', hour: 0, ver: 'v', agg: row(H / 2, 4) }, { machine: 'B', hour: 0, ver: 'v', agg: row(H, 9) }, { machine: 'A', hour: 5 * H, ver: 'v', agg: row(1, 1) }])
    const c = s.core(['A'], 0, 2 * H, 'v')
    assert.equal(c.length, 1)
    assert.deepEqual({ run: c[0].run, parts: c[0].parts, planned: c[0].planned }, { run: H / 2, parts: 4, planned: H })
    assert.equal(s.core([], 0, H, 'v').length, 0)
  })
})

// ---------------------------------------------------------------- extras
const seg = (kind: TimelineSeg['kind'], s: number, e: number): TimelineSeg => ({ kind, s: s * 1000, e: e * 1000, program: '1' })
const smp = (pairs: [number, number][]): Sample[] => pairs.map(([t, v]) => ({ t: t * 1000, v }))

test('extras: micro-stops, load/unload vs long idle, alarm text, changeover ignores sub-program flips', () => {
  const timeline: TimelineSeg[] = [seg('run', 0, 600), seg('hold', 600, 630), seg('run', 630, 1200), seg('idle', 1200, 1260), seg('run', 1260, 1800), seg('hold', 1800, 1980), seg('run', 1980, 2400), seg('idle', 2400, 3000), seg('run', 3000, 3600)]
  const program = smp([[0, 100], [900, 9021], [910, 100], [1500, 100], [2000, 200], [3590, 200]]) // 9021 is a 10 s sub-program call
  const x = computeExtras({
    start: 0, end: 3600 * 1000, timeline, runState: smp([[0, 3]]), alarm: smp([[100, 0], [200, 1], [205, 1], [260, 0]]),
    alarmText: [{ t: 199 * 1000, s: '' }, { t: 202 * 1000, s: '1086  A8.6:TOOL 7 WORNOUT,   CHANGE INSERT' }], program, analog: {},
  }).x
  assert.equal(x.hold.n, 2)
  assert.equal(x.hold.microN, 1, 'only the 30 s hold is a micro-stop')
  assert.equal(x.idle.shortN, 1)
  assert.equal(x.idle.longMs, 600 * 1000)
  assert.deepEqual(Object.keys(x.alarms), ['1086 A8.6:TOOL 7 WORNOUT, CHANGE INSERT'])
  assert.equal(x.alarms['1086 A8.6:TOOL 7 WORNOUT, CHANGE INSERT'].n, 1)
  assert.equal(x.change.n, 1, 'the 10 s flip to O9021 is not a changeover; O100 -> O200 is')
})

test('extras: cutting efficiency only counts samples taken while in cycle start', () => {
  const x = computeExtras({
    start: 0, end: 600 * 1000, timeline: [], runState: smp([[0, 3], [300, 0]]), alarm: [], alarmText: [], program: [],
    analog: { lSp: smp([[60, 40], [120, 2], [180, 60], [400, 90]]), lX: smp([[60, 10], [400, 99]]), lZ: smp([[60, 20]]) },
  }).x
  assert.equal(x.cut.n, 3)
  assert.equal(x.cut.sp, 102)
  assert.equal(x.cut.air, 1)
  assert.equal(x.cut.x, 10)
  assert.equal(x.analog.lSp.max, 90, 'analog trend stats cover every sample, including while idle')
})
