// Built-in Indian market prices for chat quotes (docs/chat-quotes.md, step 4): when the shop's own masters have no
// price for a tool, an insert or a material, the routing is priced from this list (marked MARKET on the screen) so a
// quote is never blocked. The engineer can type any price over it (TYPED).
//
// Prices are typical dealer prices in India for 2026, in ₹ before GST, for good mid-range branded tooling
// (Taegutec / Korloy / Kyocera class carbide, Addison / Totem class HSS) and bright-bar trader prices for material.
// Lives are typical pieces for medium-size job-shop parts in steel; the AI's own life for the cut wins when it gives one.
// Change a figure here only with a source (a recent dealer quote); every figure is a starting point, not a promise.

/** What the price list says about one tool line */
export interface MarketTool {
  /** What was matched, e.g. "CNMG insert", "Solid carbide drill Ø8" */
  label: string
  /** True: an insert tool — the insert is charged, the holder is not */
  isInsert: boolean
  /** Solid tool: price of one tool and the parts it makes */
  toolPrice: number | null
  lifePieces: number | null
  /** Insert tool: price of one insert, its cutting edges, the parts one edge makes, inserts the tool holds at once */
  insertPrice: number | null
  insertEdges: number | null
  piecesPerEdge: number | null
  insertsPerTool: number
}

interface InsertFamily { re: RegExp; label: string; price: number; edges: number; piecesPerEdge: number }

/**
 * Carbide inserts by ISO family (coated, general grade). Explicit ISO codes come first; the words (grooving,
 * threading…) only when no code is written.
 */
const INSERT_FAMILIES: InsertFamily[] = [
  { re: /\bCNM[GMAP]/i, label: 'CNMG turning insert', price: 420, edges: 4, piecesPerEdge: 60 },
  { re: /\bDNM[GMAP]/i, label: 'DNMG turning insert', price: 450, edges: 4, piecesPerEdge: 50 },
  { re: /\bWNM[GMAP]/i, label: 'WNMG turning insert', price: 430, edges: 6, piecesPerEdge: 60 },
  { re: /\bVNM[GMAP]/i, label: 'VNMG turning insert', price: 480, edges: 4, piecesPerEdge: 40 },
  { re: /\bTNM[GMAP]/i, label: 'TNMG turning insert', price: 400, edges: 6, piecesPerEdge: 60 },
  { re: /\bSNM[GMAP]/i, label: 'SNMG turning insert', price: 440, edges: 8, piecesPerEdge: 60 },
  { re: /\bCCM[TW]|\bCCGT/i, label: 'CCMT insert', price: 320, edges: 2, piecesPerEdge: 50 },
  { re: /\bDCM[TW]|\bDCGT/i, label: 'DCMT insert', price: 340, edges: 2, piecesPerEdge: 50 },
  { re: /\bVCM[TW]|\bVBM[TW]|\bVCGT|\bVBGT/i, label: 'VCMT / VBMT insert', price: 380, edges: 2, piecesPerEdge: 40 },
  { re: /\bTCM[TW]|\bTPMR|\bTCGT/i, label: 'TCMT insert', price: 300, edges: 3, piecesPerEdge: 50 },
  { re: /\bSCM[TW]|\bSCGT/i, label: 'SCMT insert', price: 320, edges: 4, piecesPerEdge: 50 },
  { re: /\bAP[MK]T/i, label: 'APMT milling insert', price: 260, edges: 2, piecesPerEdge: 80 },
  { re: /\bSE[KMH]T|\bSE[KM]N/i, label: 'SEKT face-mill insert', price: 380, edges: 4, piecesPerEdge: 80 },
  { re: /\bRP[MHK]T|\bRCM[TX]|\bRDMT/i, label: 'RPMT round insert', price: 350, edges: 4, piecesPerEdge: 100 },
  { re: /\bWCM[XT]|\bSPMG|\bSOMT/i, label: 'U-drill insert', price: 380, edges: 4, piecesPerEdge: 60 },
  { re: /\bLNMU|\bLNMX|\bXOMX/i, label: 'LNMU shoulder-mill insert', price: 450, edges: 4, piecesPerEdge: 80 },
  { re: /\bMGMN|\bGIP\b|\bGRIP|\bTDC\b|\bGROOV|\bPARTING|\bPART-OFF|\bCUT-?OFF|\bUNDERCUT/i, label: 'Grooving / parting insert', price: 520, edges: 2, piecesPerEdge: 60 },
  { re: /\b(11|16|22)\s?[EI]R\b|\b(11|16|22)\s?[EI]R\s?[A-Z0-9]|\bTHREAD/i, label: 'Threading insert', price: 550, edges: 3, piecesPerEdge: 80 },
]

/** Insert a tool type carries when no ISO code is written */
const TYPE_INSERT: Record<string, InsertFamily | undefined> = {
  TURNING_INSERT: INSERT_FAMILIES[0],
  GROOVING: INSERT_FAMILIES.find(f => f.label.startsWith('Grooving')),
  THREADING: INSERT_FAMILIES.find(f => f.label.startsWith('Threading')),
  BORING_BAR: INSERT_FAMILIES.find(f => f.label.startsWith('CCMT')),
  FACE_MILL: INSERT_FAMILIES.find(f => f.label.startsWith('SEKT')),
}

/** [largest Ø in this band (mm), price ₹] — the first band the size fits in */
type Bands = Array<[number, number]>

const DRILL_CARBIDE: Bands = [[3, 1100], [4, 1200], [5, 1400], [6, 1600], [8, 2200], [10, 2900], [12, 3600], [14, 4500], [16, 5500], [20, 8000], [25, 12500], [32, 19000]]
const DRILL_HSS: Bands = [[3, 45], [4, 55], [5, 70], [6, 85], [8, 130], [10, 190], [12, 260], [14, 350], [16, 450], [20, 750], [25, 1300], [32, 2200], [40, 3600], [50, 5800]]
const END_MILL_CARBIDE: Bands = [[3, 850], [4, 900], [6, 1200], [8, 1600], [10, 2200], [12, 2800], [16, 4500], [20, 6500], [25, 9500], [32, 14000]]
const END_MILL_HSS: Bands = [[4, 300], [6, 350], [8, 420], [10, 500], [12, 600], [16, 900], [20, 1300], [25, 1800], [32, 2800]]
const REAMER_CARBIDE: Bands = [[4, 2800], [6, 3200], [8, 3800], [10, 4500], [12, 5200], [16, 6800], [20, 8500], [25, 11000]]
const REAMER_HSS: Bands = [[4, 650], [6, 750], [8, 900], [10, 1100], [12, 1300], [16, 1800], [20, 2500], [25, 3400], [32, 4800]]
/** HSS-E machine taps by metric size (M3 … M30) */
const TAP_HSSE: Bands = [[3, 350], [4, 380], [5, 420], [6, 450], [8, 550], [10, 700], [12, 900], [14, 1100], [16, 1400], [20, 2200], [24, 3200], [30, 5200]]
const SLOT_MILL_CARBIDE: Bands = [[6, 1400], [10, 2200], [16, 3800], [25, 6000], [40, 9500]]
/** Face-mill body Ø → inserts it holds */
const FACE_MILL_POCKETS: Bands = [[40, 3], [50, 4], [63, 5], [80, 6], [100, 7], [125, 8], [160, 10], [250, 14]]

const LIFE = {
  drillCarbide: 1500, drillHss: 300, endMillCarbide: 400, endMillHss: 150, ballNose: 300,
  reamerCarbide: 3000, reamerHss: 1000, tap: 600, centerDrill: 1500, chamfer: 1500, slotMill: 400,
  boringSolid: 1500, deburr: 2000, saw: 1200, wheel: 5000, other: 500,
} as const

/** Fallback per tool type when nothing else is known (solid tools): price ₹, life pieces */
const TYPE_SOLID: Record<string, { label: string; price: number; life: number }> = {
  DRILL: { label: 'Solid carbide drill', price: 2200, life: LIFE.drillCarbide },
  CENTER_DRILL: { label: 'HSS centre drill', price: 130, life: LIFE.centerDrill },
  REAMER: { label: 'Carbide reamer', price: 4500, life: LIFE.reamerCarbide },
  TAP: { label: 'HSS-E machine tap', price: 550, life: LIFE.tap },
  END_MILL: { label: 'Carbide end mill', price: 2200, life: LIFE.endMillCarbide },
  BALL_NOSE: { label: 'Carbide ball-nose end mill', price: 2800, life: LIFE.ballNose },
  CHAMFER_MILL: { label: 'Carbide chamfer mill', price: 1800, life: LIFE.chamfer },
  SLOT_MILL: { label: 'Carbide slot mill', price: 2200, life: LIFE.slotMill },
  DEBURR: { label: 'Deburring blade', price: 150, life: LIFE.deburr },
  SAW_BLADE: { label: 'Bi-metal band-saw blade', price: 3500, life: LIFE.saw },
  GRINDING_WHEEL: { label: 'Grinding wheel', price: 4500, life: LIFE.wheel },
  OTHER: { label: 'Cutting tool', price: 1000, life: LIFE.other },
}

const band = (bands: Bands, size: number | null, fallback: number) => {
  if (size === null || !(size > 0)) return fallback
  return (bands.find(([max]) => size <= max + 1e-9) ?? bands[bands.length - 1])[1]
}

/** The tool's Ø in mm from its name / specification: "Ø8", "dia 10", "D12", "12 mm" */
export const sizeFromText = (text: string): number | null => {
  const m = text.match(/[Øø⌀]\s*(\d+(?:[.,]\d+)?)/)
    ?? text.match(/\b(?:dia\.?|diameter)\s*(\d+(?:[.,]\d+)?)/i)
    ?? text.match(/\bD\s?(\d+(?:[.,]\d+)?)\b/)
    ?? text.match(/\b(\d+(?:[.,]\d+)?)\s*mm\b/i)
  const v = m ? Number(m[1].replace(',', '.')) : NaN
  return Number.isFinite(v) && v > 0 ? v : null
}

/** A metric thread size: "M8", "M10x1.25" → 8, 10 */
export const threadFromText = (text: string): number | null => {
  const m = text.match(/\bM\s?(\d+(?:\.\d+)?)/i)
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) && v > 0 ? v : null
}

const isCarbide = (text: string) => /carbide|\bSC\b|\bVHM\b|\bTC\b/i.test(text)
const isHss = (text: string) => /\bHSS|\bHSCO|\bHS-?CO|\bcobalt\b|\bM35\b|\bM42\b/i.test(text)

const insertResult = (f: InsertFamily, insertsPerTool = 1): MarketTool => ({
  label: f.label, isInsert: true, toolPrice: null, lifePieces: null,
  insertPrice: f.price, insertEdges: f.edges, piecesPerEdge: f.piecesPerEdge, insertsPerTool,
})
const solidResult = (label: string, price: number, life: number): MarketTool => ({
  label, isInsert: false, toolPrice: price, lifePieces: life, insertPrice: null, insertEdges: null, piecesPerEdge: null, insertsPerTool: 1,
})

/**
 * The market price of one planned tool line, from its type, name and specification. Always answers: an unknown tool
 * gets its type's fallback (OTHER at worst).
 */
export function marketTool(t: { toolType: string; name: string; specification?: string | null }): MarketTool {
  const text = `${t.name} ${t.specification ?? ''}`
  const type = (t.toolType || 'OTHER').toUpperCase()
  const size = sizeFromText(text)

  if (type === 'FACE_MILL') {
    const family = INSERT_FAMILIES.find(f => f.re.test(text)) ?? TYPE_INSERT.FACE_MILL!
    return insertResult(family, band(FACE_MILL_POCKETS, size, 5))
  }
  // A small solid-carbide boring bar wears like a drill; a boring bar with an insert pays for the insert only
  if (type === 'BORING_BAR' && /solid|mini|micro/i.test(text) && isCarbide(text)) {
    return solidResult('Solid carbide boring bar', 2800, LIFE.boringSolid)
  }
  const family = INSERT_FAMILIES.find(f => f.re.test(text))
  if (family && !['DRILL', 'REAMER', 'TAP', 'CENTER_DRILL', 'END_MILL', 'BALL_NOSE', 'SAW_BLADE', 'GRINDING_WHEEL'].includes(type)) {
    return insertResult(family)
  }
  const typeInsert = TYPE_INSERT[type]
  if (typeInsert) return insertResult(typeInsert)

  const sizeLabel = size ? ` Ø${size}` : ''
  switch (type) {
    case 'DRILL':
      // U-drill (indexable) from Ø16 up when written so: its two inserts are what wears
      if (/u-?drill|indexable|insert drill/i.test(text)) return insertResult(INSERT_FAMILIES.find(f => f.label === 'U-drill insert')!, 2)
      return isHss(text) && !isCarbide(text)
        ? solidResult(`HSS drill${sizeLabel}`, band(DRILL_HSS, size, 130), LIFE.drillHss)
        : solidResult(`Solid carbide drill${sizeLabel}`, band(DRILL_CARBIDE, size, 2200), LIFE.drillCarbide)
    case 'END_MILL':
      return isHss(text) && !isCarbide(text)
        ? solidResult(`HSS end mill${sizeLabel}`, band(END_MILL_HSS, size, 500), LIFE.endMillHss)
        : solidResult(`Carbide end mill${sizeLabel}`, band(END_MILL_CARBIDE, size, 2200), LIFE.endMillCarbide)
    case 'BALL_NOSE':
      return solidResult(`Carbide ball-nose end mill${sizeLabel}`, Math.round(band(END_MILL_CARBIDE, size, 2200) * 1.25), LIFE.ballNose)
    case 'REAMER':
      return isHss(text) && !isCarbide(text)
        ? solidResult(`HSS reamer${sizeLabel}`, band(REAMER_HSS, size, 1100), LIFE.reamerHss)
        : solidResult(`Carbide reamer${sizeLabel}`, band(REAMER_CARBIDE, size, 4500), LIFE.reamerCarbide)
    case 'TAP': {
      const m = threadFromText(text) ?? size
      return solidResult(`HSS-E machine tap${m ? ` M${m}` : ''}`, band(TAP_HSSE, m, 550), LIFE.tap)
    }
    case 'CENTER_DRILL':
      return solidResult('HSS centre drill', size && size > 4 ? 180 : 130, LIFE.centerDrill)
    case 'SLOT_MILL':
      return solidResult(`Carbide slot mill${sizeLabel}`, band(SLOT_MILL_CARBIDE, size, 2200), LIFE.slotMill)
    default: {
      const f = TYPE_SOLID[type] ?? TYPE_SOLID.OTHER
      return solidResult(f.label, f.price, f.life)
    }
  }
}

// ── Material ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MarketMaterial {
  key: string
  label: string
  /** ₹ per kg of bright bar / plate as bought, before GST */
  ratePerKg: number
  /** Matches the grade in a material name (also used to find the shop's own material of the same grade) */
  re: RegExp
}

/** Most specific first: EN8D before EN8, the stainless grades before "stainless", the alloys before "aluminium" */
export const MARKET_MATERIALS: MarketMaterial[] = [
  { key: 'EN1A', label: 'EN1A free-cutting steel', ratePerKg: 78, re: /\bEN\s*-?\s*1\s*A\b|\b230M07\b|\b11SMnPb30\b|\bfree[- ]?cutting steel/i },
  { key: 'EN8D', label: 'EN8D', ratePerKg: 80, re: /\bEN\s*-?\s*8\s*D\b/i },
  { key: 'EN8', label: 'EN8 (080M40)', ratePerKg: 78, re: /\bEN\s*-?\s*8\b|\b080M40\b|\bC\s*-?\s*40\b/i },
  { key: 'EN9', label: 'EN9 (070M55)', ratePerKg: 85, re: /\bEN\s*-?\s*9\b|\b070M55\b|\bC\s*-?\s*55\b/i },
  { key: 'EN19', label: 'EN19 (42CrMo4)', ratePerKg: 115, re: /\bEN\s*-?\s*19\b|\b42\s*Cr\s*Mo\s*4\b|\b709M40\b|\b4140\b/i },
  { key: 'EN24', label: 'EN24 (817M40)', ratePerKg: 150, re: /\bEN\s*-?\s*24\b|\b817M40\b|\b4340\b|\b34\s*CrNiMo\s*6\b/i },
  { key: 'EN31', label: 'EN31 (100Cr6)', ratePerKg: 135, re: /\bEN\s*-?\s*31\b|\b52100\b|\b100\s*Cr\s*6\b/i },
  { key: 'EN353', label: 'EN353', ratePerKg: 130, re: /\bEN\s*-?\s*353\b/i },
  { key: '20MnCr5', label: '20MnCr5', ratePerKg: 110, re: /\b20\s*MnCr\s*5\b/i },
  { key: '16MnCr5', label: '16MnCr5', ratePerKg: 108, re: /\b16\s*MnCr\s*5\b/i },
  { key: 'C45', label: 'C45', ratePerKg: 80, re: /\bC\s*-?\s*45\b|\bCK\s*45\b|\b1045\b/i },
  { key: 'SS304', label: 'SS304', ratePerKg: 260, re: /\b(?:SS|AISI|SUS|stainless(?:\s+steel)?)\s*-?\s*304L?\b|\b304L?\s*(?:SS|stainless)/i },
  { key: 'SS316', label: 'SS316', ratePerKg: 380, re: /\b(?:SS|AISI|SUS|stainless(?:\s+steel)?)\s*-?\s*316L?\b|\b316L?\s*(?:SS|stainless)/i },
  { key: 'SS303', label: 'SS303', ratePerKg: 290, re: /\b(?:SS|AISI|SUS|stainless(?:\s+steel)?)\s*-?\s*303\b|\b303\s*(?:SS|stainless)/i },
  { key: 'SS410', label: 'SS410', ratePerKg: 210, re: /\b(?:SS|AISI|SUS|stainless(?:\s+steel)?)\s*-?\s*410\b|\b410\s*(?:SS|stainless)/i },
  { key: 'SS420', label: 'SS420', ratePerKg: 230, re: /\b(?:SS|AISI|SUS|stainless(?:\s+steel)?)\s*-?\s*420\b|\b420\s*(?:SS|stainless)/i },
  { key: '17-4PH', label: '17-4PH stainless', ratePerKg: 650, re: /\b17\s*-?\s*4\s*-?\s*PH\b|\bSS\s*-?\s*630\b/i },
  { key: 'SS', label: 'Stainless steel (grade not given — priced as SS304)', ratePerKg: 260, re: /\bSS\b|\bstainless\b/i },
  { key: 'AL7075', label: 'Aluminium 7075', ratePerKg: 650, re: /\b7075\b/i },
  { key: 'AL6061', label: 'Aluminium 6061', ratePerKg: 340, re: /\b6061\b|\bHE\s*-?\s*20\b/i },
  { key: 'AL6082', label: 'Aluminium 6082', ratePerKg: 320, re: /\b6082\b|\bHE\s*-?\s*30\b/i },
  { key: 'AL6063', label: 'Aluminium 6063', ratePerKg: 290, re: /\b6063\b|\bHE\s*-?\s*9\b/i },
  { key: 'AL2024', label: 'Aluminium 2024', ratePerKg: 600, re: /\b(?:AL(?:UMINI?UM)?|AA)\s*-?\s*2024\b/i },
  { key: 'AL', label: 'Aluminium (alloy not given)', ratePerKg: 320, re: /\balumini?um\b|\bALU\b|\bAL\b/i },
  { key: 'PHOSPHOR_BRONZE', label: 'Phosphor bronze', ratePerKg: 1050, re: /\bphos(?:phor)?\.?\s*bronze\b|\bPB\s*-?\s*[12]\b|\bCuSn/i },
  { key: 'AL_BRONZE', label: 'Aluminium bronze', ratePerKg: 900, re: /\balumini?um\s*bronze\b|\bCuAl/i },
  { key: 'GUNMETAL', label: 'Gunmetal', ratePerKg: 850, re: /\bgun\s*-?\s*metal\b|\bLG\s*-?\s*2\b/i },
  { key: 'BRONZE', label: 'Bronze', ratePerKg: 950, re: /\bbronze\b/i },
  { key: 'BRASS', label: 'Brass (free-cutting)', ratePerKg: 620, re: /\bbrass\b|\bCuZn/i },
  { key: 'COPPER', label: 'Copper (ETP)', ratePerKg: 980, re: /\bcopper\b|\bETP\b/i },
  { key: 'SG_IRON', label: 'SG iron (ductile)', ratePerKg: 110, re: /\bSG\s*(?:iron|\d{3})\b|\bductile\b|\bGGG\s*-?\s*\d+|\bEN-?GJS/i },
  { key: 'CAST_IRON', label: 'Grey cast iron', ratePerKg: 95, re: /\bcast\s*iron\b|\bC\.\s?I\.|\bFG\s*-?\s*\d{3}\b|\bGG\s*-?\s*\d{2}\b|\bgr[ae]y\s*iron\b|\bEN-?GJL/i },
  { key: 'D2', label: 'D2 tool steel', ratePerKg: 380, re: /\bD\s*-?\s*2\b(?!\d)|\bHCHCr\b|\b1\.2379\b/i },
  { key: 'H13', label: 'H13 tool steel', ratePerKg: 450, re: /\bH\s*-?\s*13\b|\b1\.2344\b/i },
  { key: 'OHNS', label: 'OHNS (O1)', ratePerKg: 260, re: /\bOHNS\b|\b1\.2510\b/i },
  { key: 'TI_GR5', label: 'Titanium Grade 5', ratePerKg: 4500, re: /\btitanium\b|\bTi\s*-?\s*6\s*Al\s*-?\s*4\s*V\b|\bTI\s*GR(?:ADE)?\s*-?\s*[25]\b/i },
  { key: 'PEEK', label: 'PEEK', ratePerKg: 11000, re: /\bPEEK\b/i },
  { key: 'PTFE', label: 'PTFE (Teflon)', ratePerKg: 1200, re: /\bPTFE\b|\bteflon\b/i },
  { key: 'POM', label: 'Acetal (POM / Delrin)', ratePerKg: 520, re: /\bPOM\b|\bdelrin\b|\bacetal\b/i },
  { key: 'NYLON', label: 'Nylon (PA6)', ratePerKg: 420, re: /\bnylon\b|\bPA\s*-?\s*66?\b/i },
  { key: 'UHMW', label: 'UHMW-PE', ratePerKg: 480, re: /\bUHMW/i },
  { key: 'HDPE', label: 'HDPE', ratePerKg: 260, re: /\bHDPE\b/i },
  { key: 'PC', label: 'Polycarbonate', ratePerKg: 500, re: /\bpolycarbonate\b/i },
  { key: 'ACRYLIC', label: 'Acrylic (PMMA)', ratePerKg: 350, re: /\bacrylic\b|\bPMMA\b/i },
  { key: 'MS', label: 'Mild steel (bright bar)', ratePerKg: 72, re: /\bM\.?\s?S\.?(?![a-z0-9])|\bmild\s*steel\b|\bIS\s*-?\s*2062\b|\bE\s*-?\s*250\b|\bST\s*-?\s*37\b|\bS235|\bEN\s*-?\s*3B?\b|\b1018\b|\bC\s*-?\s*15\b/i },
]

/** The market price of a material named on a drawing / request ("EN8", "SS 304", "Al 6061-T6"); null = not in the list */
export function marketMaterial(name: string | null | undefined): MarketMaterial | null {
  const text = (name ?? '').trim()
  if (!text) return null
  return MARKET_MATERIALS.find(m => m.re.test(text)) ?? null
}
