// The names and values of the planar milling operations (planar.ts). No imports, so extra.ts can read them while the
// two files import each other.
export const PLANAR_KINDS = ['PLAN_CONTOUR', 'PLAN_FACE', 'FLOOR_CLEAN'] as const
export type PlanarKind = (typeof PLANAR_KINDS)[number]
export const isPlanarKind = (k: string): k is PlanarKind => (PLANAR_KINDS as readonly string[]).includes(k)
export const PLANAR_NAMES: Record<PlanarKind, string> = { PLAN_CONTOUR: 'planar contour', PLAN_FACE: 'boundary face milling', FLOOR_CLEAN: 'flat-floor cleanup' }

/** What the person sets for the three operations (one object so the other operations are not touched) */
export interface PlanarParams {
  /** Contour: which side of the edge the cutter runs on. Checked against the model: only one side is open space. */
  edgeSide?: 'INSIDE' | 'OUTSIDE'
  /** Left on the wall, and left on the floor (mm). Separate on purpose. */
  wallStock?: number
  floorStock?: number
  /** Contour: after the passes that leave the wall stock, one more pass on size */
  finishPass?: boolean
  /** Contour of the part outline: how deep from the outer face, and how much bigger the blank is than the part on every edge */
  cutDepth?: number
  margin?: number
  /** Round the sharp internal corners of the cutter path with this radius (mm) */
  cornerRound?: number
  /** Lead-in and lead-out of a contour pass */
  lead?: 'NONE' | 'ARC' | 'LINE'
  leadSize?: number
  /** Boundary face milling */
  pattern?: 'ZIG' | 'ZIGZAG' | 'OFFSET'
  boundary?: [number, number][]
  overrun?: number
  /** Non-cutting moves: feed starts this far above the surface; the retract plane is this far above the outer face; the clearance plane is a height above Z0 */
  engage?: number
  retract?: number
  clearance?: number
}

