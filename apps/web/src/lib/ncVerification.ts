// Mirror of the API's simulation checks (apps/api/src/modules/engineering/ncVerification.ts SIM_CHECKS) — the
// server decides; this list only shows them. Keep keys and wording in step with the server.
export const SIM_CHECKS = [
  { key: 'postedCode', label: 'The posted G-code was simulated (not only the CAM toolpath)' },
  { key: 'machineModel', label: 'The model of this machine was used (axes, travels, spindle head)' },
  { key: 'fixtureModelled', label: 'Fixture, clamps and stock were modelled as set up on the machine' },
  { key: 'holdersModelled', label: 'Tool holders and stick-out were modelled as in the tool list' },
  { key: 'noCollision', label: 'No collision of tool, holder or spindle with part, fixture or clamps' },
  { key: 'noGouge', label: 'No gouges and no rapid moves into material' },
  { key: 'withinTravel', label: 'All moves within the machine travel limits' },
  { key: 'stockCompared', label: 'Machined result compared with the 3D model — no material left or over-cut' },
] as const

export type SimCheckKey = (typeof SIM_CHECKS)[number]['key']

export const ZERO_METHODS = [
  { value: 'PROBE', label: 'Spindle probe' },
  { value: 'EDGE_FINDER', label: 'Edge finder' },
  { value: 'TOUCH_OFF', label: 'Tool touch-off' },
  { value: 'DIAL_INDICATOR', label: 'Dial indicator' },
  { value: 'OTHER', label: 'Other' },
] as const
