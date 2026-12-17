import { gzipSync } from 'node:zlib'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MachineDetail, MetaResponse, OeeResult, ReportRow, WindowInfo } from '../shared/types.ts'
import { MAX_RANGE_MS, RANGE_IDS, resolveRange, type RangeId } from '../shared/range.ts'
import { getConfig, markServiced, saveConfig, setRejects } from './config.ts'
import { IoSense, type IoSenseEnv } from './iosense.ts'
import { aggregate } from '../shared/oee.ts'
import { buildHealth, buildHealthSeries } from './health.ts'
import { buildKpis } from './kpi.ts'
import { dsFor, Service } from './service.ts'
import { addDays, currentShift, epochToLocalDate, resolveWindow, shiftBounds } from '../shared/time.ts'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const MACHINE = /^PIPLF_(CT|SH)_\d+$/
const MAX_CELLS = 1000
const MAX_BODY = 200_000

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

function send(res: ServerResponse, status: number, body: unknown, req?: IncomingMessage): void {
  const json = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (json.length > 1500 && /\bgzip\b/.test(String(req?.headers['accept-encoding'] ?? ''))) {
    const z = gzipSync(json)
    res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); res.setHeader('Content-Length', z.length)
    res.end(z)
    return
  }
  res.end(json)
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY) throw new HttpError(413, 'body too large')
    chunks.push(c as Buffer)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new HttpError(400, 'invalid JSON') }
}

export function createApi(env: IoSenseEnv) {
  const svc = new Service(new IoSense(env))

  /** ?r=<preset>[&from=ms&to=ms]  (or legacy ?shift=&date=). Live windows end at "now", quantised to 15 s for caching. */
  async function windowFrom(q: URLSearchParams): Promise<WindowInfo> {
    const cfg = getConfig()
    const now = Math.floor(Date.now() / 15_000) * 15_000
    const off = cfg.utcOffsetMinutes
    let r: ReturnType<typeof resolveRange>
    if (q.get('r') || q.get('from')) {
      const id = (RANGE_IDS.has(q.get('r') ?? '') ? q.get('r') : q.get('from') ? 'custom' : 'current-shift') as RangeId
      const from = Number(q.get('from')), to = Number(q.get('to'))
      if (id === 'custom' && !(Number.isFinite(from) && Number.isFinite(to) && to > from)) throw new HttpError(400, 'bad custom range')
      r = resolveRange(id, cfg, now, id === 'custom' ? { from, to } : undefined)
    } else {
      const cur = currentShift(cfg, now)
      let shift = q.get('shift') ?? 'current'
      let date = q.get('date') ?? ''
      if (shift === 'current') { shift = cur.shiftId; date = cur.date }
      if (!DATE.test(date)) date = cur.date
      if (shift !== 'day' && !cfg.shifts.some((s) => s.id === shift)) throw new HttpError(400, 'unknown shift')
      const w = resolveWindow(cfg, date, shift, now)
      r = { id: 'custom', start: w.start, end: w.end, fullEnd: w.fullEnd, live: false }
    }
    if (r.start >= now) throw new HttpError(400, 'range starts in the future')
    if (r.end <= r.start) throw new HttpError(400, 'empty range')
    if (r.end - r.start > MAX_RANGE_MS) throw new HttpError(400, 'range longer than 366 days')
    // is the window exactly one shift? (needed to attach rejected-part entries)
    let shiftRef: WindowInfo['shiftRef'] = null
    const d0 = epochToLocalDate(r.start, off)
    for (const date of [addDays(d0, -1), d0, addDays(d0, 1)])
      for (const s of cfg.shifts) {
        const b = shiftBounds(s, date, off)
        if (b.start === r.start && r.end <= b.fullEnd) shiftRef = { date, shiftId: s.id }
      }
    const win: WindowInfo = { start: r.start, end: r.end, fullEnd: r.fullEnd, live: r.live, range: r.id, sampleSec: 0, shiftRef }
    win.sampleSec = dsFor(win, false)
    return win
  }

  async function scopeIds(scope: string): Promise<string[]> {
    const ms = await svc.machines()
    const cfg = getConfig()
    if (scope === 'all') return ms.map((m) => m.id)
    if (scope === 'CT' || scope === 'SH') return ms.filter((m) => m.type === scope).map((m) => m.id)
    if (scope.startsWith('line:')) {
      const line = cfg.lines.find((l) => l.id === scope.slice(5))
      if (!line) throw new HttpError(400, 'unknown line')
      return line.machines.filter((id) => ms.some((m) => m.id === id))
    }
    if (scope.startsWith('machine:')) {
      const id = scope.slice(8)
      if (!MACHINE.test(id) || !ms.some((m) => m.id === id)) throw new HttpError(400, 'unknown machine')
      return [id]
    }
    throw new HttpError(400, 'bad scope')
  }

  async function route(method: string, path: string, q: URLSearchParams, req: IncomingMessage): Promise<unknown> {
    if (method === 'GET' && path === '/meta') {
      const cfg = getConfig()
      const body: MetaResponse = { machines: await svc.machines(), config: cfg, current: currentShift(cfg, Date.now()), serverTime: Date.now() }
      return body
    }
    if (method === 'GET' && path === '/live') return svc.live()
    if (method === 'GET' && path.startsWith('/live/')) {
      const id = decodeURIComponent(path.slice(6))
      if (!MACHINE.test(id)) throw new HttpError(400, 'bad machine id')
      return svc.liveOne(id)
    }

    if (method === 'GET' && path === '/oee') {
      const win = await windowFrom(q)
      const ids = await scopeIds(q.get('scope') ?? 'all')
      const per = await svc.scopeOee(ids, win)
      const ms = await svc.machines()
      const cfg = getConfig()
      // A machine with (almost) no data for the whole window is not producing: exclude it from
      // aggregates so unpowered / uncommissioned machines do not drag the plant OEE to zero.
      const span = win.end - win.start
      const inactive = new Set(per.filter((p) => p.result.machines === 0 || (span > 0 && p.result.noDataMs >= 0.98 * span)).map((p) => p.id))
      const active = per.filter((p) => !inactive.has(p.id))
      const by = new Map(active.map((p) => [p.id, p.result]))
      const groups: { id: string; name: string; oee: OeeResult }[] = []
      for (const type of ['CT', 'SH'] as const) {
        const list = ms.filter((m) => m.type === type && by.has(m.id)).map((m) => by.get(m.id)!)
        if (list.length) groups.push({ id: type, name: type === 'CT' ? 'CT machines' : 'SH machines', oee: aggregate(list, win.start, win.end) })
      }
      for (const l of cfg.lines) {
        const list = l.machines.filter((id) => by.has(id)).map((id) => by.get(id)!)
        if (list.length) groups.push({ id: `line:${l.id}`, name: l.name, oee: aggregate(list, win.start, win.end) })
      }
      return {
        window: win,
        total: aggregate(active.map((p) => p.result), win.start, win.end),
        machines: per.map((p) => ({ id: p.id, oee: { ...p.result, programs: [], losses: [] }, inactive: inactive.has(p.id) })), // slim rows keep the payload small
        groups,
        inactiveCount: inactive.size,
      }
    }

    if (method === 'GET' && path.startsWith('/machine/')) {
      const id = decodeURIComponent(path.slice(9))
      if (!MACHINE.test(id)) throw new HttpError(400, 'bad machine id')
      const machine = (await svc.machines()).find((m) => m.id === id)
      if (!machine) throw new HttpError(404, 'machine not found')
      const win = await windowFrom(q)
      const H = 3_600_000, D = 24 * H
      const span = win.end - win.start
      // OEE always comes from the hour engine (same numbers as every other view); minute-level detail only for short ranges
      const detail = span <= 36 * H
      const [result, raw, long] = await Promise.all([
        svc.oeeResult(id, win),
        detail ? svc.machineOee(id, win, { detail: true }) : Promise.resolve(null),
        detail ? Promise.resolve(null) : svc.hours.rangeParts(id, win),
      ])
      // bucket parts so the chart has at most ~48 bars whatever the range
      const bucketMs = [H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D].find((b) => span / b <= 48) ?? 30 * D
      const origin = bucketMs >= D ? Math.floor((win.start + getConfig().utcOffsetMinutes * 60_000) / D) * D - getConfig().utcOffsetMinutes * 60_000 : win.start
      const n = Math.max(1, Math.ceil((win.end - origin) / bucketMs))
      const partBuckets = Array.from({ length: n }, (_, i) => ({ t: origin + i * bucketMs, parts: 0 }))
      const put = (t: number, qty: number) => { partBuckets[Math.min(n - 1, Math.max(0, Math.floor((t - origin) / bucketMs)))].parts += qty }
      for (const e of raw?.partEvents ?? []) put(e.t, e.qty)
      if (long) { if (long.lead) put(win.start, long.lead.parts); for (const r of long.rows) put(r.hour, r.agg.parts); if (long.trail) put(win.end - 1, long.trail.parts) }
      const body: MachineDetail = { machine, oee: result, timeline: raw?.timeline ?? [], partBuckets, bucketMs, batches: raw?.batches ?? [] }
      return { ...body, window: { ...win, sampleSec: dsFor(win, true) } }
    }

    if (method === 'GET' && path === '/kpis') {
      const win = await windowFrom(q)
      const ids = await scopeIds(q.get('scope') ?? 'all')
      return buildKpis(svc, ids, win, getConfig())
    }
    if (method === 'GET' && path === '/store') return { ...svc.store.stats(), warmHours: svc.hours.warmHours }
    if (method === 'GET' && path === '/health') return buildHealth(svc, getConfig())
    if (method === 'GET' && path === '/health/series') {
      const id = q.get('id') ?? ''
      if (!MACHINE.test(id)) throw new HttpError(400, 'bad machine id')
      return buildHealthSeries(svc, id, Number(q.get('hours') ?? 72))
    }
    if (method === 'POST' && path === '/maintenance/service') {
      const b = (await readBody(req)) as { taskId?: string }
      const cfg = getConfig()
      const task = cfg.maintenance.find((t) => t.id === b.taskId)
      if (!task) throw new HttpError(400, 'unknown task')
      const types = new Map((await svc.machines()).map((m) => [m.id, m.type]))
      const base: Record<string, number> = {}
      for (const l of await svc.live()) {
        if (task.scope !== 'all' && types.get(l.id) !== task.scope) continue
        const c = task.counter === 'cutting' ? l.counterCutting : task.counter === 'operating' ? l.counterOperating : l.counterPower
        if (c !== null && l.state !== 'offline') base[l.id] = c
      }
      if (!Object.keys(base).length) throw new HttpError(503, 'No machine hour-meters could be read right now')
      markServiced(task.id, base)
      return { ok: true, machines: Object.keys(base).length }
    }
    if (method === 'GET' && path === '/config') return getConfig()
    if (method === 'PUT' && path === '/config') return saveConfig(await readBody(req))
    if (method === 'POST' && path === '/rejects') {
      const b = (await readBody(req)) as { machineId?: string; date?: string; shiftId?: string; qty?: number }
      setRejects(String(b.machineId), String(b.date), String(b.shiftId), Number(b.qty))
      return { ok: true }
    }

    if (method === 'GET' && path === '/report') {
      const cfg = getConfig()
      const from = q.get('from') ?? '', to = q.get('to') ?? ''
      if (!DATE.test(from) || !DATE.test(to) || from > to) throw new HttpError(400, 'bad date range')
      const shifts = (q.get('shifts') ?? cfg.shifts.map((s) => s.id).join(',')).split(',').filter((s) => cfg.shifts.some((c) => c.id === s))
      if (!shifts.length) throw new HttpError(400, 'no shifts selected')
      const ids = await scopeIds(q.get('scope') ?? 'all')
      const dates: string[] = []
      for (let d = from; d <= to && dates.length < 62; d = addDays(d, 1)) dates.push(d)
      if (ids.length * dates.length * shifts.length > MAX_CELLS)
        throw new HttpError(400, `Too many combinations (${ids.length * dates.length * shifts.length} > ${MAX_CELLS}). Narrow machines, dates or shifts.`)
      const now = Date.now()
      const ms = await svc.machines()
      const rows: ReportRow[] = []
      const jobs: Promise<void>[] = []
      for (const date of dates) for (const sh of shifts) {
        const win = resolveWindow(cfg, date, sh, now)
        if (win.end <= win.start) continue
        for (const id of ids) {
          const m = ms.find((x) => x.id === id)!
          jobs.push(svc.oeeResult(id, win).then((r) => { rows.push({ machine: m.name, type: m.type, date, shift: sh, oee: r }) }, () => {}))
        }
      }
      await Promise.all(jobs)
      rows.sort((a, b) => (a.date + a.shift + a.machine).localeCompare(b.date + b.shift + b.machine))
      return { rows, cells: jobs.length }
    }
    throw new HttpError(404, 'not found')
  }

  /** Connect-style middleware mounted at /api. Same-origin only; writes need a custom header. */
  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const method = req.method ?? 'GET'
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (method !== 'GET') {
        const origin = req.headers.origin
        if ((origin && new URL(origin).host !== req.headers.host) || req.headers['x-polyhose'] !== '1')
          throw new HttpError(403, 'forbidden')
      }
      send(res, 200, await route(method, url.pathname.replace(/\/+$/, '') || '/', url.searchParams, req), req)
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof Error && /^(invalid|bad|shifts|breaks|program|lossCodes|lossCodeSensor|lines|gapSeconds)/.test(e.message) ? 400 : 502
      // Only the message is logged/returned: never the error object (axios errors carry request headers).
      const msg = e instanceof Error ? e.message : 'error'
      if (status >= 500) console.error('[api]', msg)
      // a missing-credentials message is safe to show (it names variables, never values) and tells the admin what to fix
      const notConfigured = /^IOsense credentials are not configured/.test(msg)
      send(res, notConfigured ? 503 : status, { error: notConfigured ? msg : status >= 500 ? 'Upstream data source unavailable' : msg })
    }
  }
}
