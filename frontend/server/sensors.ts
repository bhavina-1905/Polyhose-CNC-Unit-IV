/** IOsense sensor map for these CNC controllers (verified against PIPLF_CT_003 / PIPLF_SH_01 / PIPLF_SH_05). */
export const S = {
  runState: 'D0', mode: 'D1', estop: 'D3', alarm: 'D4', feed: 'D5', spindle: 'D6', program: 'D7',
  posX: 'D10', posZ: 'D11', loadX: 'D13', loadZ: 'D14', spindleLoad: 'D15', counterPower: 'D17', counterOperating: 'D18', counterCutting: 'D19',
  cycle: 'D20', alarmText: 'D36', batch: 'D39', total: 'D40', partsRequired: 'D41',
  tempServo1: 'D62', tempServo2: 'D63', tempPulse1: 'D64', tempPulse2: 'D65', tempSpindle: 'D66', rssi: 'RSSI', status: 'Status',
} as const

/** analog trend keys stored per hour -> sensor id */
export const ANALOG_SENSORS: Record<string, string> = {
  tSp: S.tempSpindle, tS1: S.tempServo1, tS2: S.tempServo2, tP1: S.tempPulse1, tP2: S.tempPulse2,
  lSp: S.spindleLoad, lX: S.loadX, lZ: S.loadZ, rssi: S.rssi,
}
