// Read-only IOsense client. Credentials live only in this process (from .env) and are never logged
// or returned to the browser. Only GET-style data reads are exposed; no write endpoint is called.
import { login } from '../node_modules/iosense-sdk/dist/connectors/login_manager.js'
import { DeviceAccess } from '../node_modules/iosense-sdk/dist/connectors/DeviceAccess.js'
import type { TextSample } from '../shared/agg.ts'
import type { Sample } from '../shared/oee.ts'

export interface IoSenseEnv {
  username: string
  password: string
  dataUrl: string
  origin: string
}

const RELOGIN_MS = 20 * 60_000

export interface RawDevice {
  devID: string
  devName: string
}

export type LastDP = Record<string, { value: string; time: string }>

export class IoSense {
  private da: DeviceAccess | null = null
  private loggedAt = 0
  private pending: Promise<DeviceAccess> | null = null

  private readonly env: IoSenseEnv

  constructor(env: IoSenseEnv) {
    this.env = env // credentials are checked when the first request needs them, so a missing .env never crashes startup
  }

  private async connect(force = false): Promise<DeviceAccess> {
    if (!this.env.username || !this.env.password) throw new Error('IOsense credentials are not configured on the server (IOSENSE_USERNAME / IOSENSE_PASSWORD)')
    if (!force && this.da && Date.now() - this.loggedAt < RELOGIN_MS) return this.da
    if (this.pending) return this.pending
    this.pending = (async () => {
      try {
        const res = await login({
          username: this.env.username,
          password: this.env.password,
          dataUrl: this.env.dataUrl,
          organisation: this.env.origin,
          origin: this.env.origin,
        })
        if (!res?.success) throw new Error('IOsense login failed')
        this.da = new DeviceAccess(this.env.dataUrl, res.authorization, false)
        this.loggedAt = Date.now()
        return this.da
      } finally {
        this.pending = null
      }
    })()
    return this.pending
  }

  /** Run a read; SDK returns null on failure, so re-login once and retry. */
  private async read<T>(fn: (da: DeviceAccess) => Promise<T | null>): Promise<T> {
    let da = await this.connect()
    let out: T | null = null
    try { out = await fn(da) } catch { out = null }
    if (out === null) {
      da = await this.connect(true)
      out = await fn(da)
    }
    if (out === null) throw new Error('IOsense request failed')
    return out
  }

  async listDevices(prefixes: string[]): Promise<RawDevice[]> {
    const res = await this.read((da) => da.getAllDevicesPaginated({ skip: 1, limit: 500, search: { devID: prefixes } }))
    const rows = (res as unknown as { data?: { data?: RawDevice[] } }).data?.data ?? []
    return rows.map((d) => ({ devID: d.devID, devName: d.devName }))
  }

  async lastDP(devID: string, sensors: string[]): Promise<LastDP> {
    const res = await this.read((da) => da.getLastDP({ devID, sensors }))
    const body = res as unknown as { data?: { data?: LastDP } & LastDP }
    return (body.data?.data ?? {}) as LastDP
  }

  /** Text series (alarm messages), ascending. */
  async seriesText(devID: string, sensor: string, start: number, end: number): Promise<TextSample[]> {
    const res = await this.read((da) => da.getDataByTimeRange(devID, sensor, start, end))
    const pts = ((res as unknown as { data?: { time: string; value: unknown }[][] }).data?.[0] ?? [])
    const out: TextSample[] = []
    for (const p of pts) { const t = Date.parse(p.time); if (Number.isFinite(t)) out.push({ t, s: String(p.value ?? '') }) }
    return out.sort((a, b) => a.t - b.t)
  }

  /** Time series for one sensor, ascending. downSample (s) thins the data server-side. */
  async series(devID: string, sensor: string, start: number, end: number, downSample?: number): Promise<Sample[]> {
    const res = await this.read((da) => da.getDataByTimeRange(devID, sensor, start, end, downSample))
    const pts = ((res as unknown as { data?: { time: string; value: string }[][] }).data?.[0] ?? [])
    const out: Sample[] = []
    for (const p of pts) {
      const v = Number(p.value)
      const t = Date.parse(p.time)
      if (Number.isFinite(v) && Number.isFinite(t)) out.push({ t, v })
    }
    return out.sort((a, b) => a.t - b.t)
  }
}
