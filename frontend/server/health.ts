// Machine health: trends against each machine's own baseline, repeat alarms, gateway quality and hour-meter maintenance.
import type { AppConfig, HealthFlag, HealthLevel, HealthResponse, HealthSeries, LiveMachine, MachineHealth, MaintStatus } from '../shared/types.ts'
import { floorH, H } from './hours.ts'
import type { Service } from './service.ts'

const KEYS = ['tSp', 'tS1', 'tS2', 'tP1', 'tP2', 'lSp', 'lX', 'lZ'] as const
const TEMP = new Set(['tSp', 'tS1', 'tS2', 'tP1', 'tP2'])
const NAME: Record<string, string> = { tSp: 'Spindle motor temperature', tS1: 'Servo motor temperature (X)', tS2: 'Servo motor temperature (Z)', tP1: 'Pulse coder temperature (X)', tP2: 'Pulse coder temperature (Z)', lSp: 'Spindle load', lX: 'X servo load', lZ: 'Z servo load' }
const RANK: Record<HealthLevel, number> = { ok: 0, watch: 1, alert: 2 }
const SAFE = 120_000

function counterOf(l: LiveMachine, c: 'cutting' | 'operating' | 'power'): number | null {
  return c === 'cutting' ? l.counterCutting : c === 'operating' ? l.counterOperating : l.counterPower
}

export async function buildHealth(svc: Service, cfg: AppConfig): Promise<HealthResponse> {
  const now = Date.now()
  const live = (await svc.live()).filter((l) => l.lastSeen !== null && now - l.lastSeen < 24 * H)
  const ids = live.map((l) => l.id)
  const to = floorH(now - SAFE)
  const from = to - 7 * 24 * H
  await svc.hours.ensureRange(ids, from, to)
  const ver = svc.hours.ver()
  const mtype = new Map((await svc.machines()).map((m) => [m.id, m.type]))
  const machines: MachineHealth[] = []
  let oldest = to

  for (const l of live) {
    const rows = svc.store.get(l.id, from, to, ver)
    if (rows.length) oldest = Math.min(oldest, rows[0].hour)
    const flags: HealthFlag[] = []
    const add = (code: string, level: HealthLevel, text: string) => flags.push({ code, level, text })

    // trends: last ~3 h against the machine's own earlier hours (needs a baseline of at least 12 hours)
    const trend: MachineHealth['trend'] = {}
    for (const k of KEYS) {
      const s = rows.map((r) => ({ h: r.hour, st: r.agg.x.analog[k] })).filter((x) => x.st && x.st.n > 0).map((x) => ({ h: x.h, v: x.st!.sum / x.st!.n, max: x.st!.max }))
      if (!s.length || s.every((x) => x.max === 0)) { trend[k] = null; continue } // channel not fitted (reads 0)
      const recent = s.filter((x) => x.h >= now - 4 * H)
      const base = s.filter((x) => x.h < now - 6 * H)
      if (recent.length < 1 || base.length < 12) { trend[k] = null; continue }
      const mean = (a: { v: number }[]) => a.reduce((m, x) => m + x.v, 0) / a.length
      const mb = mean(base)
      const sd = Math.sqrt(base.reduce((m, x) => m + (x.v - mb) ** 2, 0) / base.length)
      const nowV = mean(recent)
      const delta = nowV - mb
      const z = delta / Math.max(sd, TEMP.has(k) ? 0.7 : 2.5)
      trend[k] = { now: nowV, base: mb, delta, z }
      if (z > 3 && delta >= (TEMP.has(k) ? 4 : 12)) add(`rise-${k}`, delta >= (TEMP.has(k) ? 8 : 25) ? 'alert' : 'watch', `${NAME[k]} is ${delta.toFixed(1)}${TEMP.has(k) ? ' °C' : ' pts'} above its usual level`)
    }

    // absolute limits (optional, set in Settings)
    const temps = [l.tempSpindle, l.tempServo1, l.tempServo2, l.tempPulse1, l.tempPulse2].filter((x): x is number => x !== null && x > 0)
    const hot = temps.length ? Math.max(...temps) : null
    if (hot !== null && cfg.health.tempCritC !== null && hot >= cfg.health.tempCritC) add('temp-crit', 'alert', `A motor is at ${hot} °C (critical limit ${cfg.health.tempCritC} °C)`)
    else if (hot !== null && cfg.health.tempWarnC !== null && hot >= cfg.health.tempWarnC) add('temp-warn', 'watch', `A motor is at ${hot} °C (warning limit ${cfg.health.tempWarnC} °C)`)
    if (cfg.health.loadWarnPct !== null && trend.lSp && trend.lSp.now >= cfg.health.loadWarnPct) add('load-warn', 'watch', `Spindle load averages ${trend.lSp.now.toFixed(0)}% (limit ${cfg.health.loadWarnPct}%)`)

    // repeat alarms in the last 24 h
    const last24 = rows.filter((r) => r.hour >= now - 24 * H)
    const al = new Map<string, number>()
    for (const r of last24) for (const [t, v] of Object.entries(r.agg.x.alarms)) al.set(t, (al.get(t) ?? 0) + v.n)
    const alarmsN = [...al.values()].reduce((s, x) => s + x, 0)
    const topAlarm = [...al.entries()].sort((a, b) => b[1] - a[1])[0]
    const rep = cfg.health.repeatAlarmN
    if (topAlarm && topAlarm[1] >= rep) add('repeat-alarm', topAlarm[1] >= rep * 4 ? 'alert' : 'watch', `Alarm repeated ${topAlarm[1]}× in 24 h: ${topAlarm[0]}`)

    // gateway quality
    const planned = last24.reduce((s, r) => s + r.agg.planned, 0)
    const nodata = last24.reduce((s, r) => s + r.agg.nodata, 0)
    const restarts = last24.reduce((s, r) => s + r.agg.restarts, 0)
    const online = planned > 0 ? 1 - nodata / planned : null
    // a machine that was simply switched off (almost no data at all) is not a connection problem
    if (online !== null && online >= 0.2 && online < 0.7) add('gateway', 'alert', `Data connection was up only ${(online * 100).toFixed(0)}% of the last 24 h`)
    else if ((online !== null && online >= 0.2 && online < 0.9) || restarts >= 3) add('gateway', 'watch', `${online !== null && online < 0.9 ? `Data connection up ${(online * 100).toFixed(0)}% of 24 h` : ''}${restarts >= 3 ? `${online !== null && online < 0.9 ? ', ' : ''}${restarts} CNC power-off restarts` : ''}`)

    // maintenance from the machine's own hour meters
    const maint: MaintStatus[] = []
    for (const t of cfg.maintenance) {
      if (t.scope !== 'all' && mtype.get(l.id) !== t.scope) continue
      const c = counterOf(l, t.counter)
      const b = t.baselines[l.id]
      const since = c !== null && b !== undefined ? (c - b) / H : null
      const pct = since !== null ? since / t.everyHours : null
      maint.push({ taskId: t.id, name: t.name, hoursSince: since, everyHours: t.everyHours, pct, due: pct !== null && pct >= 1 })
      if (pct !== null && pct >= 1) add(`maint-${t.id}`, 'alert', `${t.name} is due (${since!.toFixed(0)} h since service, every ${t.everyHours} h)`)
      else if (pct !== null && pct >= 0.9) add(`maint-${t.id}`, 'watch', `${t.name} due soon (${(pct * 100).toFixed(0)}% of the interval)`)
    }

    const level = flags.reduce<HealthLevel>((m, f) => (RANK[f.level] > RANK[m] ? f.level : m), 'ok')
    machines.push({
      id: l.id, level, flags,
      latest: { tempSpindle: l.tempSpindle, tempServo1: l.tempServo1, tempServo2: l.tempServo2, spindleLoad: l.spindleLoad, loadX: l.loadX, loadZ: l.loadZ, rssi: l.rssi },
      trend, alarms24: { n: alarmsN, top: topAlarm?.[0] ?? null }, gateway24: { onlinePct: online, restarts }, maint,
    })
  }
  machines.sort((a, b) => RANK[b.level] - RANK[a.level] || b.flags.length - a.flags.length || a.id.localeCompare(b.id, undefined, { numeric: true }))
  const has = (m: MachineHealth, p: string) => m.flags.some((f) => f.code.startsWith(p))
  return {
    generatedAt: now,
    summary: {
      alert: machines.filter((m) => m.level === 'alert').length, watch: machines.filter((m) => m.level === 'watch').length, ok: machines.filter((m) => m.level === 'ok').length,
      rising: machines.filter((m) => has(m, 'rise-') || has(m, 'temp-') || has(m, 'load-')).length, repeatAlarms: machines.filter((m) => has(m, 'repeat-alarm')).length,
      gateway: machines.filter((m) => has(m, 'gateway')).length, maintDue: machines.filter((m) => m.maint.some((x) => x.due)).length,
    },
    machines, historyHours: Math.max(0, Math.round((to - oldest) / H)),
  }
}

export async function buildHealthSeries(svc: Service, id: string, hours: number): Promise<HealthSeries> {
  const now = Date.now()
  const to = floorH(now - SAFE)
  const from = to - Math.min(Math.max(hours, 6), 168) * H
  await svc.hours.ensureRange([id], from, to)
  const rows = svc.store.get(id, from, to, svc.hours.ver())
  const series: HealthSeries['series'] = {}
  for (const k of KEYS) series[k] = rows.map((r) => { const s = r.agg.x.analog[k]; return s && s.n > 0 ? s.sum / s.n : null })
  const alarms: HealthSeries['alarms'] = []
  for (const r of rows) for (const [text, v] of Object.entries(r.agg.x.alarms)) if (v.n > 0) alarms.push({ hour: r.hour, text, n: v.n })
  return { id, hours: rows.map((r) => r.hour), series, runPct: rows.map((r) => (r.agg.planned > 0 ? r.agg.run / r.agg.planned : null)), alarms }
}
