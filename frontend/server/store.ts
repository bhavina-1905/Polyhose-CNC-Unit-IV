// Persistent store of closed-hour aggregates (SQLite, built into Node). Lives in server/data/ (git-ignored).
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { emptyAgg, type HourAgg } from '../shared/agg.ts'

export interface CoreRow { machine: string; hour: number; planned: number; run: number; parts: number; nodata: number }

type Row = Record<string, number | string | null>

export class HourStore {
  private db: DatabaseSync
  constructor(dir: string = join(process.cwd(), 'server', 'data')) {
    mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(join(dir, 'agg.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS hour_agg (
        machine TEXT NOT NULL, hour INTEGER NOT NULL, ver TEXT NOT NULL,
        planned INTEGER NOT NULL, run INTEGER NOT NULL, hold INTEGER NOT NULL, stopped INTEGER NOT NULL, restart INTEGER NOT NULL,
        nodata INTEGER NOT NULL, parts INTEGER NOT NULL, stops INTEGER NOT NULL, stop_ms INTEGER NOT NULL, restarts INTEGER NOT NULL,
        first_run INTEGER, last_run INTEGER, data TEXT NOT NULL,
        PRIMARY KEY (machine, hour)
      ) WITHOUT ROWID;
    `)
  }

  private toAgg(r: Row): HourAgg {
    const d = JSON.parse(String(r.data)) as Pick<HourAgg, 'losses' | 'programs' | 'x' | 'cm'>
    const a = emptyAgg()
    a.planned = Number(r.planned); a.run = Number(r.run); a.hold = Number(r.hold); a.stopped = Number(r.stopped); a.restart = Number(r.restart)
    a.nodata = Number(r.nodata); a.parts = Number(r.parts); a.stops = Number(r.stops); a.stopMs = Number(r.stop_ms); a.restarts = Number(r.restarts)
    a.firstRun = r.first_run === null ? null : Number(r.first_run); a.lastRun = r.last_run === null ? null : Number(r.last_run)
    a.losses = d.losses; a.programs = d.programs; a.x = d.x; a.cm = d.cm
    return a
  }

  /** Hours (epoch ms) of this machine already stored in [from, to) with the current config version. */
  covered(machine: string, from: number, to: number, ver: string): Set<number> {
    const rows = this.db.prepare('SELECT hour FROM hour_agg WHERE machine = ? AND hour >= ? AND hour < ? AND ver = ?').all(machine, from, to, ver) as Row[]
    return new Set(rows.map((r) => Number(r.hour)))
  }

  get(machine: string, from: number, to: number, ver: string): { hour: number; agg: HourAgg }[] {
    const rows = this.db.prepare('SELECT * FROM hour_agg WHERE machine = ? AND hour >= ? AND hour < ? AND ver = ? ORDER BY hour').all(machine, from, to, ver) as Row[]
    return rows.map((r) => ({ hour: Number(r.hour), agg: this.toAgg(r) }))
  }

  /** Light rows (no JSON) for heatmaps and throughput charts. */
  core(machines: string[], from: number, to: number, ver: string): CoreRow[] {
    if (!machines.length) return []
    const q = this.db.prepare(`SELECT machine, hour, planned, run, parts, nodata FROM hour_agg WHERE hour >= ? AND hour < ? AND ver = ? AND machine IN (${machines.map(() => '?').join(',')})`)
    return (q.all(from, to, ver, ...machines) as Row[]).map((r) => ({ machine: String(r.machine), hour: Number(r.hour), planned: Number(r.planned), run: Number(r.run), parts: Number(r.parts), nodata: Number(r.nodata) }))
  }

  put(rows: { machine: string; hour: number; ver: string; agg: HourAgg }[]): void {
    if (!rows.length) return
    const ins = this.db.prepare(`INSERT OR REPLACE INTO hour_agg (machine, hour, ver, planned, run, hold, stopped, restart, nodata, parts, stops, stop_ms, restarts, first_run, last_run, data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    this.db.exec('BEGIN')
    try {
      for (const { machine, hour, ver, agg: a } of rows) {
        ins.run(machine, hour, ver, Math.round(a.planned), Math.round(a.run), Math.round(a.hold), Math.round(a.stopped), Math.round(a.restart), Math.round(a.nodata),
          a.parts, a.stops, a.stopMs, a.restarts, a.firstRun, a.lastRun, JSON.stringify({ losses: a.losses, programs: a.programs, x: a.x, cm: a.cm }))
      }
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  stats(): { rows: number; machines: number; from: number | null; to: number | null } {
    const r = this.db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT machine) AS m, MIN(hour) AS a, MAX(hour) AS b FROM hour_agg').get() as Row
    return { rows: Number(r.n), machines: Number(r.m), from: r.a === null ? null : Number(r.a), to: r.b === null ? null : Number(r.b) }
  }

  close(): void { this.db.close() }
}
