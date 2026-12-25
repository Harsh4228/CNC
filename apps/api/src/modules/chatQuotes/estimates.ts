// A missing price or size never stops a chat quotation (the owner's rule): when the drawing / model / shop masters do
// not give it, a realistic estimate is used and named in the plan's assumptions — internal screens only, never on the
// customer's PDF. The engineer can correct any of them and send a revision.
//   · input weight: from the largest sizes the AI read on the drawing (Ø and length), as the bar / block they need;
//     a casting or forging is near its finished shape, so it is taken as half of that envelope
//   · machine hour rate: typical Indian job-shop rates for a machine type the shop has no machine or rate for
//   · outside work: typical vendor prices per piece (or per kg) for the common processes
//   · material: the drawing's name, else the requester's; one nobody prices is priced as mild steel and named
import type { ReadingDimension } from './types'
import { stockFor, stockText, stockVolumeCm3, weightKg, type FinishedSize, type Stock } from './reading'
import { marketMaterial } from './marketPrices'

/**
 * A material note that only points elsewhere on the drawing ("SEE MATERIAL TABLE FOR SPECS", "as per BOM") is no
 * material name; "SS304 as per ASTM A276" still is (it names a grade the price list knows).
 */
const POINTS_ELSEWHERE = /\b(see|refer|as\s+per|per\s+(table|spec|note|bom|drawing)|material\s+table|tbd)\b/i
export const namesAMaterial = (s: string) => !POINTS_ELSEWHERE.test(s) || !!marketMaterial(s)

/** Material names to try for a price, best first: the drawing's (when it names one), then the requester's */
export function materialCandidates(drawing: string | null | undefined, requester: string | null | undefined): string[] {
  const out: string[] = []
  for (const v of [drawing, requester]) {
    const s = v?.trim()
    if (s && namesAMaterial(s) && !out.some((o) => o.toUpperCase() === s.toUpperCase())) out.push(s)
  }
  return out
}

/** What a material nobody prices is priced as (named in the routing; the engineer corrects it in a revision) */
export const FALLBACK_MATERIAL = { name: 'Mild steel', ratePerKg: marketMaterial('mild steel')?.ratePerKg ?? 72, densityGcc: 7.85 }

const INCH_MM = 25.4
const round2 = (v: number) => Math.round(v * 100) / 100
const round3 = (v: number) => Math.round(v * 1000) / 1000

/** A dimension's nominal size in mm (inch drawings converted); null when it has no usable number */
export const nominalMm = (d: Pick<ReadingDimension, 'nominalValue' | 'unit'>): number | null => {
  const m = String(d.nominalValue ?? '').match(/\d*\.?\d+/)
  if (!m) return null
  const v = Number(m[0]) * (/^(in|inch|inches|")$/i.test(String(d.unit ?? '').trim()) ? INCH_MM : 1)
  return v > 0 && v < 6000 ? v : null
}

/** The finished envelope from the drawing's dimensions: largest Ø × longest length, else the three longest lengths */
export function finishedFromDimensions(dims: Pick<ReadingDimension, 'dimensionType' | 'nominalValue' | 'unit'>[]): FinishedSize | null {
  const of = (type: string) => dims.filter((d) => d.dimensionType === type).map(nominalMm).filter((v): v is number => v !== null).sort((a, b) => b - a)
  const dia = of('DIAMETER')[0]
  const lengths = of('LENGTH')
  if (dia && lengths[0]) return { shape: 'ROUND', diaMm: dia, lengthMm: lengths[0] }
  if (lengths.length >= 3) return { shape: 'BLOCK', lengthMm: lengths[0], widthMm: lengths[1], heightMm: lengths[2] }
  return null
}

const NEAR_NET = ['CASTING', 'FORGING']
/** Share of its envelope a casting / forging weighs (it comes near its finished shape) */
export const NEAR_NET_FILL = 0.5

/** The input weight of one piece estimated from the drawing, with how it was found; null when the sizes are not there */
export function estimateInputWeight(
  dims: Pick<ReadingDimension, 'dimensionType' | 'nominalValue' | 'unit'>[], partType: string | null, densityGcc: number,
): { stock: Stock; weightKg: number; note: string } | null {
  const finished = finishedFromDimensions(dims)
  if (!finished || !(densityGcc > 0)) return null
  const stock = stockFor(finished)
  const full = weightKg(stockVolumeCm3(stock), densityGcc)
  const nearNet = !!partType && NEAR_NET.includes(partType)
  const kg = nearNet ? round3(full * NEAR_NET_FILL) : full
  const note = nearNet
    ? `Input weight estimated at ${kg} kg: the drawing's largest sizes need ${stockText(stock)} (${full} kg at ${densityGcc} g/cm³); a ${partType!.toLowerCase()} is near its finished shape, so half of that — type the real ${partType!.toLowerCase()} weight when known.`
    : `Input weight estimated at ${kg} kg from the drawing's largest sizes: ${stockText(stock)} at ${densityGcc} g/cm³ — no 3D model could be measured.`
  return { stock, weightKg: kg, note }
}

/** The input piece in words — what a job-work customer sends: "Ø65 × 90 mm round bar", or the casting's envelope */
export function stockLabel(stock: Stock | null, partType: string | null): string | null {
  if (!stock) return null
  if (partType && NEAR_NET.includes(partType)) return `${partType.toLowerCase()} (machining envelope about ${stockText(stock)})`
  return `${stockText(stock)} ${stock.shape === 'ROUND' ? 'round bar' : 'block'}`
}

/** Typical Indian job-shop machine hour rates, ₹ per hour (2026, before GST) */
const HOUR_RATES: [RegExp, number][] = [
  [/HMC|HORIZONTAL/i, 1500],
  [/5.?AXIS/i, 2200],
  [/VMC|MACHINING_CENTER|MILL.*CNC|CNC.*MILL/i, 900],
  [/TURN.?MILL|MILL.?TURN/i, 1100],
  [/TURNING|CNC.?LATHE|LATHE.?CNC/i, 600],
  [/WIRE|EDM/i, 700],
  [/GRIND/i, 550],
  [/LATHE|CONVENTIONAL/i, 300],
  [/MILL/i, 400],
  [/DRILL|TAP/i, 250],
  [/SAW|CUT/i, 200],
]
export const DEFAULT_HOUR_RATE = 400
export const marketHourRate = (machineType: string): number => HOUR_RATES.find(([re]) => re.test(machineType))?.[1] ?? DEFAULT_HOUR_RATE

/** Typical vendor prices for outside work (2026, before GST): per piece, or per kg with a minimum per piece */
const OUTSIDE: { re: RegExp; label: string; perPiece?: number; perKg?: number; min?: number }[] = [
  { re: /engrav|laser\s*mark|marking|etch|stamp|punch\s*mark/i, label: 'marking / engraving', perPiece: 15 },
  { re: /nitrid/i, label: 'nitriding', perKg: 90, min: 60 },
  { re: /heat\s*treat|harden|temper|induction|carburi|case\s*hard|normali|anneal|stress\s*reliev/i, label: 'heat treatment', perKg: 70, min: 40 },
  { re: /anodi/i, label: 'anodising', perPiece: 35 },
  { re: /black\s*(oxide|odi)|blacken/i, label: 'blackening', perKg: 20, min: 15 },
  { re: /passivat/i, label: 'passivation', perKg: 30, min: 20 },
  { re: /zinc|plat|nickel|chrom|galvan/i, label: 'plating', perKg: 40, min: 25 },
  { re: /powder|paint|coat/i, label: 'painting / coating', perPiece: 50 },
  { re: /grind|hon(e|ing)|lapp/i, label: 'grinding', perPiece: 120 },
]
export const DEFAULT_OUTSIDE = 50

/** A typical price for an outside process, ₹ per piece, with what it was taken as */
export function marketOutside(name: string, weightKgPerPiece: number | null): { perPiece: number; label: string } {
  const rule = OUTSIDE.find((o) => o.re.test(name))
  if (!rule) return { perPiece: DEFAULT_OUTSIDE, label: 'outside work (typical)' }
  if (rule.perPiece) return { perPiece: rule.perPiece, label: rule.label }
  const byWeight = weightKgPerPiece && weightKgPerPiece > 0 ? weightKgPerPiece * rule.perKg! : 0
  return { perPiece: round2(Math.max(rule.min ?? 0, byWeight)), label: rule.label }
}
