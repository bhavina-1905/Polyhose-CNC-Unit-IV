# IOsense API tracking (read-only)

**Rule: this app only reads from IOsense. No write/update/delete endpoint is called. All local state
(ideal cycle times, shifts, rejected parts) is stored in `frontend/server/data/*.json`, inside this repo only.**

Host `connector.iosense.io` · SDK `iosense-sdk` (deep imports from `dist/connectors/*.js`; the package root import fails in Node ESM).
Credentials: `frontend/.env` (git-ignored, no `VITE_` prefix, so never bundled into browser JS). The browser talks only to the
local `/api/*` (Vite middleware in `server/`), which holds the login. Tokens are never returned or logged.

| Purpose | SDK call | Endpoint | Used by |
|---|---|---|---|
| Login | `login()` | `POST /api/account/login` | server start, re-login every 20 min / on failure |
| Discover machines | `DeviceAccess.getAllDevicesPaginated({search:{devID:['PIPLF_CT_','PIPLF_SH_']}})` | paginated devices | `/api/meta` (cached 10 min) |
| Live values | `DeviceAccess.getLastDP({devID, sensors})` | `PUT .../deviceData/lastDP` (read query) | `/api/live`, `/api/live/:id` (cached 4 s) |
| History | `DeviceAccess.getDataByTimeRange(devID, sensor, start, end, downSample)` | `GET .../deviceData/getData/{devID}/{sensor}/{s}/{e}/{ds}` | `/api/oee`, `/api/machine/:id`, `/api/report` |

## Devices (account org "Faclon Labs", FANUC-style CNC controller data, type `CUSTOM_SECTIONS_03`)
- `PIPLF_CT_###` : 97 machines (CT, several machines per product line)
- `PIPLF_SH_##`  : 39 machines (SH, bar in, finished part out)
- About 1 sample per second. Newest-first array wrapped as `data[0]`. 8 h of one sensor in ~0.2 s; `downSample=10` in ~80 ms.

## Sensor map used (verified on live data, 1 sample / s)
| Sensor | Meaning | Use |
|---|---|---|
| D0 | Run status: **0 reset / idle** (load-unload, waiting), **1 stop**, **2 feed hold**, **3 cycle start** (FANUC standard) | **Run time = D0 = 3 only** |
| D1 | Mode: 1 = MEM (automatic). 0 MDI, 4 HANDLE, 5 JOG, 9 REF | manual / setup loss, restart detection |
| D3 | Emergency stop (non-zero) | e-stop loss, red lamp, restart detection |
| D4 | Alarm active | alarm loss, red lamp |
| D7 | Running Program Number (O-number) = product id (until the real part number is traced) | per-product ideal cycle time |
| D20 | CNC cycle timer (ms). Resets at cycle start, **holds its final value** at cycle end. Unreliable on some machines (SH-01 sends junk), detected automatically | cycle time per part |
| D39 | Parts counter, **reset by hand** by the operator | batch boundaries only |
| D40 | Total parts counter, **never resets**, steps +1 per part | parts produced |
| Status | 0 = the gateway lost its connection to the CNC | offline detection |
| D5, D6, D10 (X), D11 (Z), D13/D14, D15, D36, D66 | feed, spindle rpm, axis positions, servo / spindle load, alarm text, spindle temp | display |
| (unknown) | 16-loss fault code | `lossCodeSensor` in Settings, client to confirm |

## OEE definitions (`shared/oee.ts`, unit-tested in `server/oee.test.ts`)
- **Planned production time** = the full analysis window minus planned breaks (none configured yet). Offline time stays in (configurable).
- **Run time** = seconds with D0 = 3. Feed hold, idle, stop, e-stop, restart and offline are all downtime.
- **Availability** = run time / planned production time.
- **Parts** = every +1 step of D40 (a jump larger than a sample interval allows is a counter glitch and ignored). Attributed to the O-number loaded at that moment.
- **Cycle time per part** = D20 held value at the D40 step. If D20 is junk for a machine, the cycle-run time between consecutive parts is used. Only for sampling <= 15 s (windows up to ~36 h).
- **Full vs short cycles**: a cycle under 70% of the program's usual length is short (partial run, e.g. finishing an interrupted part after a restart).
- **Ideal cycle time** per program and cycle type: the standard from Settings, else the **fastest observed** (provisional, shown as "best"; persisted in `server/data/observed.json`).
- **Performance** = Σ(ideal x parts) / run time of the products that have an ideal. Times are added, never percentages. Capped at 100% (raw value kept).
- **Quality** = good / parts produced. 100% (flagged "assumed") until rejects are entered per machine and shift.
- **Power-off restart**: offline 60-240 s, then e-stop + mode other than MEM + D20 reset. Counted as its own downtime reason.
- **Batches**: the window is split wherever D39 drops, and A, P, Q, OEE are computed per segment (machine page).
- **Stops / MTBF / MTTR**: episodes of stop, alarm, e-stop, restart or no-data lasting >= 60 s.
- Machines with no data for ~the whole window are inactive and excluded from aggregates. A machine's window starts at its first-ever data point.
- Plant / CT / SH / line aggregates are time- and count-weighted sums, never averages of machine percentages.
- Plant timezone IST (UTC+5:30). Shifts A 06-14, B 14-22, C 22-06. Long ranges are sampled coarser (estimates; no cycle times above ~36 h).
