// The drawn shape of a milling tool: cutter, shank and holder as stacked cylinders and a cone, from the same sizes
// (ToolDims) the clearance check in ncSimStock.ts uses. The drawing is never larger than the checked envelope, so a
// drawn tool that touches the part is always also reported by the check; the check itself is not repeated here.
import type { CamHolder, CamLibraryTool } from '@/lib/api/camTools'
import type { ToolDims } from '@/lib/ncSimStock'
import { taperParts, taperSpec } from '@/lib/holderTaper'

export interface ToolPart {
  part: 'cut' | 'shank' | 'holder'
  /** Height above the tool tip, tip at 0, up towards the spindle */
  h0: number; h1: number
  /** Radius at the bottom and at the top (equal = cylinder, different = cone) */
  r0: number; r1: number
}

/**
 * The parts from the tip up. Mirrors ncSimStock.bodyPoints: cutter, then shank, then holder. The holder is a cone for
 * its lower third (from the shank size out to the holder size), as real collets and shrink-fit holders are, then a
 * cylinder. The cone stays inside the checked holder cylinder.
 */
export function toolProfile(t: ToolDims): ToolPart[] {
  if (t.nose) return []
  const out: ToolPart[] = []
  const cutR = t.cutDia / 2
  if (t.cutLen > 0 && cutR > 0) out.push({ part: 'cut', h0: 0, h1: t.cutLen, r0: cutR, r1: cutR })
  const shankR = t.shankDia / 2
  if (t.shankLen > 0 && shankR > 0) out.push({ part: 'shank', h0: t.cutLen, h1: t.cutLen + t.shankLen, r0: shankR, r1: shankR })
  const holderR = t.holderDia / 2
  if (t.holderLen > 0 && holderR > 0) {
    const base = t.cutLen + t.shankLen
    const coneLen = t.holderLen / 3
    const startR = Math.min(holderR, Math.max(shankR, cutR) + 0.001)
    if (startR < holderR - 0.01) {
      out.push({ part: 'holder', h0: base, h1: base + coneLen, r0: startR, r1: holderR })
      out.push({ part: 'holder', h0: base + coneLen, h1: base + t.holderLen, r0: holderR, r1: holderR })
    } else out.push({ part: 'holder', h0: base, h1: base + t.holderLen, r0: holderR, r1: holderR })
    // The spindle end of a BT / CAT / ISO / HSK holder: flange and taper above the gauge length. Drawn only, never checked.
    const spec = taperSpec(t.holderTaper)
    if (spec) for (const p of taperParts(spec)) out.push({ part: 'holder', h0: base + t.holderLen + p.h0, h1: base + t.holderLen + p.h1, r0: p.r0, r1: p.r1 })
  }
  return out
}

/** The total length from the tip to the top of the holder */
export const toolReach = (t: ToolDims) => (t.nose ? t.cutDia : t.cutLen + t.shankLen + t.holderLen)

/** A key that changes when the drawn shape would: used to rebuild the geometry only then */
export const toolKey = (t: ToolDims) => [t.nose ? 1 : 0, t.cutDia, t.cutLen, t.shankDia, t.shankLen, t.holderDia, t.holderLen].map(n => Math.round(n * 1000)).join('/') + `/${taperSpec(t.holderTaper) ? t.holderTaper : ''}`

export interface ToolSizes { cutDia: number; cutLen: number; shankDia: number; shankLen: number; holderDia: number; holderLen: number }

/**
 * Sizes for the check and the drawing from a library tool and its holder. The library keeps the diameter, the stick-out
 * (how far the tool projects from the holder) and the holder's size and gauge length, but not the flute length: the
 * cutting part is taken as 2.5 diameters (at most the stick-out) and the rest of the stick-out is shank. A guess, to be set
 * to the real tool in the fields below it.
 */
export function sizesFromLibrary(tool: CamLibraryTool, holder: CamHolder | null | undefined, fallback: ToolSizes): ToolSizes {
  const n = (s: string | null | undefined) => { const v = s === null || s === undefined ? NaN : Number(s); return Number.isFinite(v) && v > 0 ? v : null }
  const dia = n(tool.diameterMm) ?? fallback.cutDia
  const stick = n(tool.stickOutMm)
  const cutLen = stick ? Math.min(stick, dia * 2.5) : fallback.cutLen
  return {
    cutDia: dia, cutLen,
    shankDia: dia,
    shankLen: stick ? Math.max(stick - cutLen, 0) : fallback.shankLen,
    holderDia: n(holder?.diameterMm) ?? fallback.holderDia,
    holderLen: n(holder?.gaugeLengthMm) ?? fallback.holderLen,
  }
}
