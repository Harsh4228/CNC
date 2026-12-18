// The probe routine form turned into what the server takes (or a plain message). The server checks everything again.
import type { CamRoutineBody, CamRoutineKind } from './api'

export const ROUTINE_TITLES: Record<CamRoutineKind, string> = {
  SURFACE_X: 'Surface in X', SURFACE_Y: 'Surface in Y', SURFACE_Z: 'Surface in Z (top face)', BORE: 'Bore centre', BOSS: 'Boss centre', WEB: 'Web (rib) centre',
  POCKET: 'Pocket centre', CORNER: 'Corner', TOOL_LENGTH: 'Tool length on a setter', TOOL_DIAMETER: 'Tool diameter on a setter',
}
export type RoutineField = 'x' | 'y' | 'z' | 'depth' | 'dir' | 'dirX' | 'dirY' | 'lateral' | 'd' | 'width' | 'length' | 'axis' | 'offsetX' | 'offsetY' | 'offsetZ'
  | 'lengthMin' | 'lengthMax' | 'diaMin' | 'diaMax' | 'lengthOffsetNo' | 'touchZ' | 'store'
export type RoutineForm = { control: 'FANUC' | 'HAAS'; kind: CamRoutineKind; mode: 'SET' | 'CHECK'; probeToolNo: string; probeOn: string; probeOff: string
  safeZ: string; approach: string; positioningFeed: string; probeFeed: string; overTravel: string; ballRadius: string; tolerance: string } & Record<RoutineField, string>

/** Which fields each kind needs, with the label shown for it */
export const KIND_FIELDS: Record<CamRoutineKind, Partial<Record<RoutineField, string>>> = {
  SURFACE_X: { x: 'Surface X', y: 'Probe line Y', depth: 'Probe Z', dir: 'Ball moves (+1 / -1)', offsetX: 'X offset variable' },
  SURFACE_Y: { y: 'Surface Y', x: 'Probe line X', depth: 'Probe Z', dir: 'Ball moves (+1 / -1)', offsetY: 'Y offset variable' },
  SURFACE_Z: { z: 'Surface Z', x: 'Probe X', y: 'Probe Y', offsetZ: 'Z offset variable' },
  BORE: { x: 'Centre X', y: 'Centre Y', d: 'Diameter', depth: 'Probe Z', offsetX: 'X offset variable', offsetY: 'Y offset variable' },
  BOSS: { x: 'Centre X', y: 'Centre Y', d: 'Diameter', depth: 'Probe Z', offsetX: 'X offset variable', offsetY: 'Y offset variable' },
  WEB: { x: 'Centre X', y: 'Centre Y', width: 'Web width', axis: 'Measured along (X / Y)', depth: 'Probe Z', offsetX: 'X offset variable', offsetY: 'Y offset variable' },
  POCKET: { x: 'Centre X', y: 'Centre Y', width: 'Width (X)', length: 'Length (Y)', depth: 'Probe Z', offsetX: 'X offset variable', offsetY: 'Y offset variable' },
  CORNER: { x: 'Corner X', y: 'Corner Y', dirX: 'Ball moves in X (+1 / -1)', dirY: 'Ball moves in Y (+1 / -1)', lateral: 'Distance along the edges', depth: 'Probe Z', offsetX: 'X offset variable', offsetY: 'Y offset variable' },
  TOOL_LENGTH: { x: 'Setter X', y: 'Setter Y', z: 'Setter top Z', lengthMin: 'Shortest tool (mm)', lengthMax: 'Longest tool (mm)', offsetZ: 'Length offset variable' },
  TOOL_DIAMETER: { x: 'Setter face X', y: 'Probe line Y', dir: 'Tool moves (+1 / -1)', diaMin: 'Smallest diameter', diaMax: 'Largest diameter', touchZ: 'Touch Z', lengthOffsetNo: 'Length offset number (H)', offsetX: 'Diameter offset variable', store: 'Store (DIAMETER / RADIUS)' },
}
const OFFSET_FIELDS: RoutineField[] = ['offsetX', 'offsetY', 'offsetZ']
const TEXT_FIELDS: RoutineField[] = ['axis', 'store']

export const EMPTY_ROUTINE: RoutineForm = {
  control: 'HAAS', kind: 'BORE', mode: 'SET', probeToolNo: '', probeOn: '', probeOff: '',
  safeZ: '50', approach: '3', positioningFeed: '1000', probeFeed: '100', overTravel: '4', ballRadius: '2', tolerance: '0.5',
  x: '', y: '', z: '', depth: '', dir: '', dirX: '', dirY: '', lateral: '10', d: '', width: '', length: '', axis: '', offsetX: '', offsetY: '', offsetZ: '',
  lengthMin: '', lengthMax: '', diaMin: '', diaMax: '', lengthOffsetNo: '', touchZ: '', store: 'DIAMETER',
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v))
const lines = (v: string) => v.split('\n').map(l => l.trim()).filter(Boolean)

export function buildRoutine(f: RoutineForm, code?: string): { body: CamRoutineBody } | { error: string } {
  const common = [['safe Z', f.safeZ], ['approach distance', f.approach], ['positioning feed', f.positioningFeed], ['probe feed', f.probeFeed], ['over-travel', f.overTravel], ['stylus ball radius', f.ballRadius], ['tolerance', f.tolerance]] as const
  for (const [label, v] of common) if (!Number.isFinite(num(v))) return { error: `Type the ${label}` }
  const body: CamRoutineBody = {
    control: f.control, kind: f.kind, mode: f.mode, safeZ: num(f.safeZ), approach: num(f.approach), positioningFeed: num(f.positioningFeed), probeFeed: num(f.probeFeed),
    overTravel: num(f.overTravel), ballRadius: num(f.ballRadius), tolerance: num(f.tolerance),
  }
  for (const k of Object.keys(KIND_FIELDS[f.kind]) as RoutineField[]) {
    const v = f[k].trim()
    if (OFFSET_FIELDS.includes(k)) { if (f.mode === 'SET' || f.kind.startsWith('TOOL')) { if (!v) return { error: `Type the ${KIND_FIELDS[f.kind][k]}` }; body[k] = v } continue }
    if (TEXT_FIELDS.includes(k)) { if (v) body[k] = v.toUpperCase(); else if (k === 'axis') return { error: 'Choose X or Y for the web' }; continue }
    if (!Number.isFinite(num(v))) return { error: `Type: ${KIND_FIELDS[f.kind][k]}` }
    body[k] = num(v)
  }
  if (f.kind === 'CORNER') body.lateral = num(f.lateral)
  if (f.probeToolNo.trim()) { if (!Number.isInteger(num(f.probeToolNo))) return { error: 'The probe tool number must be a whole number' }; body.probeToolNo = num(f.probeToolNo) }
  if (lines(f.probeOn).length) body.probeOn = lines(f.probeOn)
  if (lines(f.probeOff).length) body.probeOff = lines(f.probeOff)
  if (code) body.code = code
  return { body }
}

/** Box of the picture in mm: every path point and ball, with a margin */
export function pictureBox(p: { ball: number; cx: number; cy: number; shape: { type: string; w: number; h: number }; segments: { x1: number; y1: number; x2: number; y2: number }[]; touches: { x: number; y: number }[] }) {
  const xs = [p.cx - p.shape.w / 2, p.cx + p.shape.w / 2], ys = [p.cy - p.shape.h / 2, p.cy + p.shape.h / 2]
  for (const s of p.segments) { xs.push(s.x1, s.x2); ys.push(s.y1, s.y2) }
  for (const t of p.touches) { xs.push(t.x - p.ball, t.x + p.ball); ys.push(t.y - p.ball, t.y + p.ball) }
  const m = Math.max(...xs) - Math.min(...xs) > 0 ? 0.1 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 10) : 5
  const x0 = Math.min(...xs) - m, y0 = Math.min(...ys) - m
  return { x: x0, y: y0, w: Math.max(...xs) + m - x0, h: Math.max(...ys) + m - y0 }
}
