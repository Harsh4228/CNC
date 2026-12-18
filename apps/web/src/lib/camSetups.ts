// Tombstone / pallet setups: the form for one position turned into what the server takes, or a plain message.
// The server checks everything again (offsets, six at most, machine axes).
import type { CamSetupKind, CamSetupPositionBody } from './api'

export const WORK_OFFSETS = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'] as const
export const KIND_TITLES: Record<CamSetupKind, string> = { TOMBSTONE: 'Tombstone', PALLET: 'Pallet', FIXTURE: 'Fixture plate' }

export interface PositionForm {
  setupName: string; kind: CamSetupKind; machineId: string; positionNo: string; label: string; workOffset: string
  zeroX: string; zeroY: string; zeroZ: string; rotaryAxis: '' | 'A' | 'B'; rotaryAngle: string
}
export const EMPTY_POSITION: PositionForm = { setupName: '', kind: 'TOMBSTONE', machineId: '', positionNo: '1', label: '', workOffset: 'G54', zeroX: '', zeroY: '', zeroZ: '', rotaryAxis: '', rotaryAngle: '' }

const filled = (v: string) => v.trim() !== ''

export function buildPosition(f: PositionForm): { body: CamSetupPositionBody } | { error: string } {
  if (!f.setupName.trim()) return { error: 'Give the setup a name, for example "Tombstone 1"' }
  if (!f.label.trim()) return { error: 'Give the position a label, for example "Face 1, part A"' }
  const no = Number(f.positionNo)
  if (!Number.isInteger(no) || no < 1 || no > 50) return { error: 'The position number must be a whole number from 1' }
  if (!(WORK_OFFSETS as readonly string[]).includes(f.workOffset)) return { error: 'Choose a work offset from G54 to G59. G54.1 Pxx is not written.' }
  const zs = [f.zeroX, f.zeroY, f.zeroZ]
  if (zs.some(filled) && !zs.every(filled)) return { error: 'Type all three of X, Y and Z of the work zero machine position, or leave all three empty' }
  if (zs.some(z => filled(z) && !Number.isFinite(Number(z)))) return { error: 'The work zero position must be numbers' }
  if (f.rotaryAxis && !filled(f.rotaryAngle)) return { error: 'Give the angle the table turns to for this position' }
  if (!f.rotaryAxis && filled(f.rotaryAngle)) return { error: 'Choose the rotary axis (A or B) for that angle, or clear the angle' }
  const angle = filled(f.rotaryAngle) ? Number(f.rotaryAngle) : null
  if (angle !== null && (!Number.isFinite(angle) || Math.abs(angle) > 360)) return { error: 'The angle must be a number from -360 to 360' }
  return {
    body: {
      setupName: f.setupName.trim(), kind: f.kind, machineId: f.machineId || null, positionNo: no, label: f.label.trim(), workOffset: f.workOffset,
      zeroX: filled(f.zeroX) ? Number(f.zeroX) : null, zeroY: filled(f.zeroY) ? Number(f.zeroY) : null, zeroZ: filled(f.zeroZ) ? Number(f.zeroZ) : null,
      rotaryAxis: f.rotaryAxis || null, rotaryAngle: angle,
    },
  }
}

/** The next free number and the first offset not used yet, for the Add form */
export function nextFree(rows: { positionNo: number; workOffset: string }[]): { positionNo: string; workOffset: string } {
  const no = Math.max(0, ...rows.map(r => r.positionNo)) + 1
  const offset = WORK_OFFSETS.find(o => !rows.some(r => r.workOffset === o)) ?? 'G54'
  return { positionNo: String(no), workOffset: offset }
}

/** One line for the position list */
export function positionWords(p: { workOffset: string; rotaryAxis: string | null; rotaryAngle: string | null; zeroX: string | null; zeroY: string | null; zeroZ: string | null }): string {
  const zero = p.zeroX !== null && p.zeroY !== null && p.zeroZ !== null ? `zero X${Number(p.zeroX)} Y${Number(p.zeroY)} Z${Number(p.zeroZ)}` : 'zero position not typed in'
  return `${p.workOffset}${p.rotaryAxis ? `, ${p.rotaryAxis} ${Number(p.rotaryAngle)}°` : ''}, ${zero}`
}
