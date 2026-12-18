// The names and values of the undercut milling operations (T-slot, dovetail: undercut.ts) and of the 4th-axis wrapping
// operations (wrap.ts). No imports, so extra.ts and manual.ts can read them while the files import each other.
export const UNDERCUT_KINDS = ['T_SLOT', 'DOVETAIL'] as const
export type UndercutKind = (typeof UNDERCUT_KINDS)[number]
export const isUndercutKind = (k: string): k is UndercutKind => (UNDERCUT_KINDS as readonly string[]).includes(k)
export const UNDERCUT_NAMES: Record<UndercutKind, string> = { T_SLOT: 'T-slot milling', DOVETAIL: 'dovetail milling' }

export const WRAP_KINDS = ['WRAP_TEXT', 'WRAP_PATH'] as const
export type WrapKind = (typeof WRAP_KINDS)[number]
export const isWrapKind = (k: string): k is WrapKind => (WRAP_KINDS as readonly string[]).includes(k)
export const WRAP_NAMES: Record<WrapKind, string> = { WRAP_TEXT: 'wrapped engraving', WRAP_PATH: 'wrapped slot or contour' }

/** A T-slot or dovetail slot on the flat outer face of a side, typed (the model has no undercut faces to read) */
export interface UndercutParams {
  /** Direction of the slot on the face, the position of its centre line across, and where the cutter centre starts and stops along it */
  axis: 'X' | 'Y'
  across: number
  from: number
  to: number
  /** Open end: the cutter starts outside the part and slides in. Relief: it drops into a hole or pocket already made at the slot start. */
  entry: 'OPEN_END' | 'RELIEF'
  /** Width of the throat (the opening at the face), total depth, and for a T-slot the width of the head and the depth of the throat above it */
  throatWidth: number
  depth: number
  headWidth?: number
  throatDepth?: number
  /** Dovetail: the wall angle from straight down, in degrees */
  angle?: number
  /** The cutter: neck diameter, height of the cutting head, length of the neck above the head, dovetail flank angle (the head diameter is the operation's toolDia) */
  neckDia: number
  headThick: number
  neckLength: number
  flankAngle?: number
}

/** Wrapping round a cylinder: the diameter, how deep, and either text or a path given in the unrolled plane (mm round, mm along) */
export interface WrapParams {
  /** The rotary axis used: A turns about X (the part lies along X), B turns about Y */
  axis: 'A' | 'B'
  diameter: number
  depth: number
  /** Where the work starts: the angle on the rotary axis and the position along the part */
  startAngle: number
  startAlong: number
  /** Text: the string, its letter height, and its angle in the unrolled plane (0 = round the part, 90 = along it) */
  text?: string
  height?: number
  textAngle?: number
  /** Path: points as [round the part (mm on the surface), along the part (mm)], measured from the start; closed returns to the first point */
  path?: [number, number][]
  closed?: boolean
}
