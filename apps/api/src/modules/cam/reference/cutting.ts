// Starting values for speed and feed by ISO material group. Ranges, not promises: they depend on the grade, the
// geometry, the coolant and the rigidity. Only one row (marked) was read from a maker page; the rest are typical
// conservative ranges that the tool makers' catalogues also fall in (see sources.ts, 'toolmaker-ranges').
import type { Sourced } from './types'

export type IsoGroup = 'P' | 'M' | 'K' | 'N' | 'S' | 'H'
export const ISO_GROUPS: IsoGroup[] = ['P', 'M', 'K', 'N', 'S', 'H']
export type CuttingTool = 'DRILL_CARBIDE' | 'DRILL_HSS' | 'END_MILL_CARBIDE' | 'TAP' | 'TURN_INSERT'

export interface CuttingRange extends Sourced {
  tool: CuttingTool
  group: IsoGroup
  vcMin: number
  vcMax: number
  /** Milling: mm per tooth for a 10 mm cutter. Turning: mm per revolution. Drilling: fraction of the diameter per revolution. Tapping: none (pitch). */
  feedMin: number | null
  feedMax: number | null
  feedUnit: 'mm/tooth' | 'mm/rev' | 'xD/rev' | null
}

const r = (tool: CuttingTool, group: IsoGroup, vcMin: number, vcMax: number, feedMin: number | null, feedMax: number | null, feedUnit: CuttingRange['feedUnit'], confidence: CuttingRange['confidence'] = 'low', source = 'toolmaker-ranges', note?: string): CuttingRange =>
  ({ tool, group, vcMin, vcMax, feedMin, feedMax, feedUnit, confidence, source, note })

export const CUTTING_RANGES: CuttingRange[] = [
  // Solid carbide drills, coated, through-tool coolant. P is the one row read from a maker page.
  r('DRILL_CARBIDE', 'P', 210, 300, 0.005, 0.01, 'xD/rev', 'medium', 'iscar-drill-data', 'Read for non-alloy steel below 0.25 % C. Harder steel: take the lower half or less.'),
  r('DRILL_CARBIDE', 'M', 60, 110, 0.004, 0.008, 'xD/rev'), r('DRILL_CARBIDE', 'K', 120, 200, 0.006, 0.012, 'xD/rev'),
  r('DRILL_CARBIDE', 'N', 150, 300, 0.008, 0.015, 'xD/rev'), r('DRILL_CARBIDE', 'S', 20, 45, 0.003, 0.006, 'xD/rev'), r('DRILL_CARBIDE', 'H', 40, 80, 0.003, 0.006, 'xD/rev'),
  // HSS-Co twist drills, flood coolant: the drill a job shop most often has in the VMC magazine. No row for H: hardened
  // steel is not drilled with HSS (the carbide row is used).
  r('DRILL_HSS', 'P', 20, 30, 0.01, 0.02, 'xD/rev', 'low', 'toolmaker-ranges', 'Typical HSS-Co values; free-cutting steel runs faster, alloy steel slower.'),
  r('DRILL_HSS', 'M', 8, 15, 0.008, 0.015, 'xD/rev'), r('DRILL_HSS', 'K', 15, 25, 0.012, 0.025, 'xD/rev'),
  r('DRILL_HSS', 'N', 50, 90, 0.015, 0.03, 'xD/rev'), r('DRILL_HSS', 'S', 5, 10, 0.006, 0.012, 'xD/rev'),
  // Solid carbide end mills (10 mm, coated), side milling
  r('END_MILL_CARBIDE', 'P', 120, 220, 0.04, 0.08, 'mm/tooth'), r('END_MILL_CARBIDE', 'M', 80, 140, 0.03, 0.06, 'mm/tooth'),
  r('END_MILL_CARBIDE', 'K', 120, 200, 0.05, 0.09, 'mm/tooth'), r('END_MILL_CARBIDE', 'N', 300, 800, 0.06, 0.12, 'mm/tooth'),
  r('END_MILL_CARBIDE', 'S', 30, 60, 0.02, 0.04, 'mm/tooth'), r('END_MILL_CARBIDE', 'H', 80, 140, 0.02, 0.04, 'mm/tooth'),
  // Taps (HSS-E, coated), cutting taps
  r('TAP', 'P', 10, 25, null, null, null), r('TAP', 'M', 5, 12, null, null, null), r('TAP', 'K', 12, 25, null, null, null),
  r('TAP', 'N', 20, 40, null, null, null), r('TAP', 'S', 3, 8, null, null, null), r('TAP', 'H', 3, 6, null, null, null),
  // Coated carbide turning inserts, finishing to medium
  r('TURN_INSERT', 'P', 180, 300, 0.15, 0.4, 'mm/rev'), r('TURN_INSERT', 'M', 120, 220, 0.15, 0.35, 'mm/rev'),
  r('TURN_INSERT', 'K', 150, 300, 0.15, 0.4, 'mm/rev'), r('TURN_INSERT', 'N', 400, 1000, 0.1, 0.4, 'mm/rev'),
  r('TURN_INSERT', 'S', 30, 90, 0.1, 0.25, 'mm/rev'), r('TURN_INSERT', 'H', 80, 150, 0.08, 0.2, 'mm/rev'),
]

export const rangesFor = (tool: CuttingTool, group: IsoGroup): CuttingRange | undefined => CUTTING_RANGES.find(c => c.tool === tool && c.group === group)
