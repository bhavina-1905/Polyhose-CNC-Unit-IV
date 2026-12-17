// Types shared by the local API (server/) and the UI (src/).

export type MachineType = 'CT' | 'SH'

export interface Machine {
  id: string // IOsense devID, e.g. PIPLF_CT_003
  name: string // CT-003
  type: MachineType
  number: number
}

/** Live status shown by the digital twin bar and the fleet grid. */
export type LiveState = 'running' | 'hold' | 'alarm' | 'stopped' | 'offline'

export interface LiveMachine {
  id: string
  state: LiveState
  runState: number | null // D0: 0 reset/idle, 1 stop, 2 feed hold, 3 cycle start
  mode: number | null // D1 (1 = MEM / automatic)
  alarm: boolean // D4
  estop: boolean // D3
  alarmText: string | null // D36
  program: string | null // D7 (O-number) = product id
  parts: number | null // D39 parts count (current batch)
  partsTotal: number | null // D40 total (never resets)
  spindleSpeed: number | null // D6 rpm
  feedRate: number | null // D5
  posX: number | null // D10 (#1 = X axis)
  posZ: number | null // D11 (#2 = Z axis)
  loadX: number | null // D13 servo load %
  loadZ: number | null // D14
  spindleLoad: number | null // D15 %
  cycleTime: number | null // D20
  tempSpindle: number | null // D66
  lastSeen: number | null // epoch ms of newest datapoint
  ageSec: number | null
}

export interface ShiftDef {
  id: string
  name: string
  start: string // HH:MM plant-local
  end: string
}

export interface BreakDef {
  id: string
  name: string
  start: string // HH:MM plant-local, applied inside every shift it overlaps
  end: string
}

export interface LossCode {
  code: number
  name: string
  category: 'availability' | 'performance' | 'quality'
}

export interface LineDef {
  id: string
  name: string
  machines: string[] // devIDs
}

export interface IdealCycle {
  ctSec: number // standard (full) cycle time per part, seconds
  shortSec?: number // standard time for a short / partial cycle, optional
  name?: string // product name
}

export interface AppConfig {
  utcOffsetMinutes: number // plant timezone (IST = 330)
  shifts: ShiftDef[]
  breaks: BreakDef[]
  idealCycleTimes: Record<string, IdealCycle> // key: Running Program Number (O-number)
  lossCodes: LossCode[]
  lossCodeSensor: string | null // IOsense sensor carrying the active loss code (client to confirm)
  lines: LineDef[]
  gapSeconds: number // no-data gap longer than this = power outage / comms loss
  excludeOutageFromPlanned: boolean
}

export type TimelineKind = 'run' | 'hold' | 'stop' | 'idle' | 'alarm' | 'estop' | 'restart' | 'nodata'

export interface TimelineSeg {
  s: number
  e: number
  kind: TimelineKind
  program?: string | null
}

export interface LossSlice {
  key: string
  label: string
  ms: number
  category: 'availability' | 'performance'
}

export interface ProgramStat {
  program: string
  name: string | null
  parts: number
  runMs: number // time with D0 = 3 while this program was loaded
  idealCtSec: number | null // ideal cycle time of a full cycle
  idealSource: 'standard' | 'observed' | null // observed = fastest full cycle seen (provisional)
  idealShortSec: number | null
  fullCycles: number
  shortCycles: number
  bestCtSec: number | null // fastest full cycle seen in the period
  medianCtSec: number | null
  cycleSumSec: number // sum of full-cycle times (for weighted averages)
  cycleN: number
  actualCtSec: number | null // mean full-cycle time; falls back to run time / parts
}

export interface OeeResult {
  windowStart: number
  windowEnd: number
  plannedMs: number
  runMs: number // D0 = 3 (cycle start) only
  holdMs: number // D0 = 2 feed hold
  stoppedMs: number // D0 = 0 (reset / idle) or 1 (stop), including alarm and e-stop time
  restartMs: number // CNC power-off restarts
  noDataMs: number // gateway offline / power outage
  availability: number | null
  partsMade: number // from D40
  knownParts: number // parts whose product has an ideal cycle time
  idealMs: number
  knownRunMs: number
  performance: number | null
  performanceRaw: number | null
  performanceProvisional: boolean // some ideal times are "fastest observed", not standards
  slowMs: number // time spent beyond the ideal in slow cycles
  fullCycles: number
  shortCycles: number
  cycleMethod: 'd20' | 'interval' | 'none'
  rejects: number
  goodParts: number
  quality: number | null
  qualityAssumed: boolean
  oee: number | null
  stops: number
  restarts: number
  mtbfMs: number | null
  mttrMs: number | null
  losses: LossSlice[]
  programs: ProgramStat[]
  machines: number
}

export interface BatchResult {
  start: number
  end: number
  program: string | null
  parts: number
  oee: OeeResult
}

export interface MachineOee extends OeeResult {
  id: string
}

export interface MachineDetail {
  machine: Machine
  oee: OeeResult
  timeline: TimelineSeg[] // empty for ranges longer than 36 h
  partBuckets: { t: number; parts: number }[]
  bucketMs: number
  batches: BatchResult[] // split at every manual reset of D39
}

export interface WindowSpec {
  kind: 'shift' | 'day'
  shiftId?: string
  date: string // plant-local production date YYYY-MM-DD
}

export interface Win {
  start: number
  end: number // clipped to now
  fullEnd: number
}

export interface WindowInfo extends Win {
  live: boolean // window end follows "now"
  range: string // preset id or "custom"
  sampleSec: number // data sampling used (10 = near-raw; larger for long ranges)
  shiftRef: { date: string; shiftId: string } | null // set when the window is exactly one shift
}

export interface MetaResponse {
  machines: Machine[]
  config: AppConfig
  current: { date: string; shiftId: string }
  serverTime: number
}

export interface ReportRow {
  machine: string
  type: MachineType
  date: string
  shift: string
  oee: OeeResult
}
