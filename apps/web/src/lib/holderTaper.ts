// The outline of a tool holder's tapered end (flange and taper) for the simulator's 3D drawing: BT (MAS 403), CAT (ANSI B5.50),
// ISO / SK (DIN 69871) and HSK-A (DIN 69893). The numbers are the published ones in the API's reference collection
// (apps/api/src/modules/cam/reference/fixtures.ts, sources in its README). The flange thickness is NOT published in the pages we
// could read, so it is drawn as a fixed share of the flange diameter: it is a drawing aid, never used by the collision check.
export type TaperFamily = 'BT' | 'CAT' | 'ISO' | 'HSK'
export interface TaperSpec { family: TaperFamily; size: number; flangeDia: number; gaugeDia: number; taperLen: number }

/** Steep taper (7:24): the diameter grows 7 mm per 24 mm of length */
const STEEP_RADIUS_PER_MM = 7 / 48
/** HSK hollow taper 1:10: the diameter grows 1 mm per 10 mm of length */
const HSK_RADIUS_PER_MM = 1 / 20

// size -> [flange diameter, gauge diameter, taper length]
const BT: Record<number, [number, number, number]> = { 30: [46, 31.75, 48.4], 40: [63, 44.45, 65.4], 50: [100, 69.85, 101.8] }
const CAT: Record<number, [number, number, number]> = { 40: [63.5, 44.45, 68.4], 50: [98.4, 69.85, 101.75] } // CAT taper length drawn like DIN 69871 (not read)
const ISO: Record<number, [number, number, number]> = { 30: [50, 31.75, 47.8], 40: [63.55, 44.45, 68.4], 50: [97.5, 69.85, 101.75] }
// HSK-A: flange diameter = size, shank length = size / 2 (Haimer table); the taper's large diameter is drawn as 0.755 x flange
const HSK_SIZES = [25, 32, 40, 50, 63, 80, 100, 125]

/** Reads a taper name as saved in the fixture library ("MAS 403 BT40", "CAT40", "ISO 7388-1 / DIN 69871 SK40", "HSK-A63", "BT40") */
export function taperSpec(name: string | null | undefined): TaperSpec | null {
  if (!name) return null
  const t = name.toUpperCase()
  const num = (re: RegExp) => { const m = re.exec(t); return m ? Number(m[1]) : NaN }
  const hsk = num(/HSK[\s-]*[A-F]?[\s-]*(\d{2,3})/)
  if (Number.isFinite(hsk) && HSK_SIZES.includes(hsk)) return { family: 'HSK', size: hsk, flangeDia: hsk, gaugeDia: Math.round(hsk * 0.755 * 100) / 100, taperLen: hsk / 2 }
  const pick = (family: TaperFamily, table: Record<number, [number, number, number]>, size: number): TaperSpec | null => {
    const r = table[size]
    return r ? { family, size, flangeDia: r[0], gaugeDia: r[1], taperLen: r[2] } : null
  }
  const bt = num(/\bBT[\s-]*(\d{2})\b/); if (Number.isFinite(bt)) return pick('BT', BT, bt)
  const cat = num(/\bCAT[\s-]*(\d{2})\b/); if (Number.isFinite(cat)) return pick('CAT', CAT, cat)
  const iso = num(/\b(?:SK|ISO|DV)[\s-]*(\d{2})\b/); if (Number.isFinite(iso)) return pick('ISO', ISO, iso)
  return null
}

export interface TaperPart { h0: number; h1: number; r0: number; r1: number }

/** Flange then taper, from the flange face (h = 0) up towards the spindle. The flange is drawn as a share of its diameter. */
export function taperParts(s: TaperSpec): TaperPart[] {
  const flangeT = Math.round(s.flangeDia * (s.family === 'HSK' ? 0.12 : 0.25) * 10) / 10
  const per = s.family === 'HSK' ? HSK_RADIUS_PER_MM : STEEP_RADIUS_PER_MM
  const r0 = s.gaugeDia / 2
  return [
    { h0: 0, h1: flangeT, r0: s.flangeDia / 2, r1: s.flangeDia / 2 },
    { h0: flangeT, h1: flangeT + s.taperLen, r0, r1: Math.max(r0 - s.taperLen * per, r0 * 0.3) },
  ]
}
