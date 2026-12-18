// Work zero by hand: a click on the model turned into the zero's place as the program sees it from one side.
import type { CamFrame, CamZeroChoice, Point3 } from '@/lib/api'

const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const round = (n: number) => Math.round(n * 1000) / 1000

/** A point of the model as seen from side A or B: across from the part axis, and the height from that side's outermost face (0, negative into the part) */
export function seenFrom(frame: CamFrame, p: Point3, side: 'A' | 'B') {
  const w: Point3 = [p[0] - frame.o[0], p[1] - frame.o[1], p[2] - frame.o[2]]
  const z = dot(w, frame.d)
  return { x: round(dot(w, frame.u)), y: round(side === 'A' ? dot(w, frame.v) : -dot(w, frame.v)), h: round(side === 'A' ? z - frame.zMax : frame.zMin - z) }
}

/** Is a face flat and square to the machining direction (so its height can be Z0)? */
export const isLevelFace = (kind: string, d: Point3, frame: CamFrame) => kind === 'PLANE' && Math.abs(dot(d, frame.d)) > 0.9999

/** Zero picked on the model at point `p` of a face: X and Y there, and Z0 at the face when it is level */
export function zeroFromClick(frame: CamFrame, p: Point3, side: 'A' | 'B', level: boolean): CamZeroChoice {
  const s = seenFrom(frame, p, side)
  return { xy: { from: 'POINT', x: s.x, y: s.y }, ...(level ? { z: Math.min(0, s.h) } : {}) }
}

/** One line for the screen: where the zero is */
export function zeroText(c: CamZeroChoice | undefined): string {
  const xy = !c?.xy || c.xy.from === 'AXIS' ? 'the part axis'
    : c.xy.from === 'CORNER' ? `the ${c.xy.corner.startsWith('XMIN') ? 'low X' : 'high X'}, ${c.xy.corner.endsWith('YMIN') ? 'low Y' : 'high Y'} corner of the block`
      : c.xy.from === 'HOLE' ? `the centre of hole ${c.xy.hole}` : `X${c.xy.x} Y${c.xy.y} from the part axis`
  return `X0 Y0 at ${xy}; Z0 at ${c?.z ? `${-c.z} mm below the outer face` : 'the outer face'}`
}
