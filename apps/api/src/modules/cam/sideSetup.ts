// Per-side setup for by-hand VMC programs: a safe height and a milling direction for each side (A / B), and the limits
// of the hole operations that are not in mill.ts (gun drill). Which face is up on each side is fixed by the model
// (side B is the part turned over about X), so the person chooses heights and direction, not the face.
import type { MillSettings } from './mill'
import type { Side } from './zero'

export type Direction = 'CLIMB' | 'CONVENTIONAL'

/** The settings by-hand programming reads beyond mill.ts; they ride on the same object, as `deepDrill` does */
export interface HandSettings {
  /** Safe height above Z0 per side; a side left out uses the general safe height */
  safeBy?: Partial<Record<Side, number>>
  /** Milling direction of pockets and contours per side; left out: the general setting (climb unless "conventional") */
  directionBy?: Partial<Record<Side, Direction>>
  /** Gun drill limits (shop settings, not published limits): smallest and biggest diameter, deepest hole in diameters */
  gunDrill?: { minDia: number; maxDia: number; maxRatio: number }
  /** The chosen machine's rotary axes (machine library), for 4th-axis wrapping */
  machineRotary?: 'NONE' | 'A' | 'B' | 'AB'
}
export type SideMill = MillSettings & HandSettings

export const GUN_DRILL_DEFAULT = { minDia: 2, maxDia: 30, maxRatio: 100 }

/** The settings of one side: its own safe height and direction */
export function forSide(s: MillSettings, side: Side): MillSettings {
  const h = s as SideMill
  const safeZ = h.safeBy?.[side] ?? s.safeZ
  const dir = h.directionBy?.[side]
  return { ...s, safeZ, ...(dir ? { conventional: dir === 'CONVENTIONAL' } : {}) }
}

/**
 * Refuses a setup that cannot be safe, and says what to change. `used` is the sides that have operations.
 * Returns notes for what is accepted but worth knowing.
 */
export function checkSides(s: MillSettings, used: Set<Side>): string[] {
  const h = s as SideMill
  const notes: string[] = []
  for (const side of ['A', 'B'] as const) {
    const z = h.safeBy?.[side]
    if (z !== undefined) {
      if (!Number.isFinite(z) || z < 5) throw new Error(`Side ${side}: the safe height is Z${z}. It must be at least 5 mm above Z0 so the tool clears the face.`)
      if (z > 500) throw new Error(`Side ${side}: the safe height Z${z} is more than 500 mm. Check the number.`)
      if (!used.has(side)) notes.push(`A safe height is set for side ${side}, but no operation works on side ${side}.`)
    }
    if (h.directionBy?.[side] && !used.has(side)) notes.push(`A milling direction is set for side ${side}, but no operation works on side ${side}.`)
  }
  if (Object.keys(h.directionBy ?? {}).length) notes.push('The milling direction is for pockets and contours. Thread milling has its own climb / conventional choice, and drilling has no direction.')
  return notes
}
