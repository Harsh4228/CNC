// Shop data for the routing planner's CAM run (cam.plan.ts): which routing steps CAM programs, the work material's ISO
// group and its cutting data, the stock from the item, the threads and tapped holes from the drawing, the control and
// limits of the machines a step runs on, and the setup time. Pure functions: routeShop.service.ts loads the rows, these
// decide. Every value that is assumed rather than read from the shop's own data is said in plain words in `notes`, so
// the engineer sees it in the plan's assumptions.
import { rangesFor, type IsoGroup } from './reference/cutting'
import type { MillDialect, LatheController } from './dialects'
import type { CuttingRow, ToolKind } from './toolLibrary'
import type { Tap } from './mill'
import type { Hole } from './features'

export type CamKind = 'LATHE' | 'VMC'
const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100
const round3 = (n: number) => Math.round(n * 1000) / 1000 || 0

/* ── Which routing steps CAM programs ─────────────────────────────────────────────────────────────── */

// The machine types every company starts with (master.schema DEFAULT_MACHINE_TYPES). A turn-mill runs the lathe setups
// (its live tools are part of the lathe program); a horizontal boring mill works like a machining centre.
const LATHE_CODES = new Set(['LATHE', 'TURNING_CENTER', 'VTL', 'TURN_MILL'])
const MILL_CODES = new Set(['VMC', 'HMC', 'MILLING', 'BORING'])
const NOT_CAM_CODES = new Set(['DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER'])

/**
 * The kind of CAM program a machine type runs, or null when CAM does not program it (saw, grinder, radial drill, EDM,
 * inspection …). A company's own type is read from its code and name. Order matters: "drill-tap centre" is a machining
 * centre, "radial drilling" is not; "turning" wins over the words after it.
 */
export function camKindOfType(code: string | null | undefined, name?: string | null): CamKind | null {
  if (!code) return null
  const c = code.trim().toUpperCase()
  if (LATHE_CODES.has(c)) return 'LATHE'
  if (MILL_CODES.has(c)) return 'VMC'
  if (NOT_CAM_CODES.has(c)) return null
  const text = ` ${c} ${name ?? ''} `.toLowerCase().replace(/[_-]+/g, ' ')
  if (/turn ?mill|mill ?turn|multi ?task/.test(text)) return 'LATHE'
  if (/machining cent|\bvmc\b|\bhmc\b|drill ?tap(ping)? cent|tapping cent|\b[345] ?axis\b/.test(text)) return 'VMC'
  if (/lathe|turning|\bvtl\b/.test(text)) return 'LATHE'
  if (/grind|\bsaw|cut ?off|\bedm\b|wire|drill|\btap|hob|broach|\bhon(e|ing)\b|lapp|slott|shap|weld|press|bend|laser|plasma|inspect|\bcmm\b|deburr|wash|paint|plat|heat|assembl|pack/.test(text)) return null
  if (/\bmill/.test(text)) return 'VMC'
  return null
}

export interface ShopMachine {
  machineType: string
  controlType: string
  controllerMake: string | null
  maxRpm: number | null
  maxTurningDiaMm: number | null
  axes: number | null
}
export interface MachineTypeRow { code: string; name: string }

/**
 * The CAM kind of a routing step's machine type for this shop. A type whose machines are all conventional (manual
 * lathe, manual mill) is not programmed: CAM code would never run on it. A type with no machine yet is planned as CNC.
 */
export function camKindFor(code: string | null | undefined, types: MachineTypeRow[], machines: ShopMachine[]): CamKind | null {
  if (!code) return null
  const kind = camKindOfType(code, types.find(t => t.code === code)?.name)
  if (!kind) return null
  const mine = machines.filter(m => m.machineType === code)
  return mine.length && !mine.some(m => m.controlType === 'CNC') ? null : kind
}

/**
 * The machine type CAM's setups of one kind are planned on: the type the person (or the plan) chose when it is of that
 * kind, else the shop's type of that kind with CNC machines big enough for the part, the usual lathe or VMC first.
 */
export function typeForKind(kind: CamKind, types: MachineTypeRow[], machines: ShopMachine[], part: { maxDia: number }, wanted?: string | null): string | null {
  if (wanted && camKindFor(wanted, types, machines) === kind) return wanted
  const ofKind = types.filter(t => camKindFor(t.code, types, machines) === kind)
  if (!ofKind.length) return null
  const cnc = (code: string) => machines.filter(m => m.machineType === code && m.controlType === 'CNC')
  // A lathe type fits when one of its machines turns the part's diameter (unknown capacity counts as fitting)
  const fits = (code: string) => kind !== 'LATHE' || !part.maxDia || cnc(code).some(m => m.maxTurningDiaMm === null || m.maxTurningDiaMm >= part.maxDia)
  const usual = kind === 'LATHE' ? ['TURNING_CENTER', 'LATHE', 'TURN_MILL', 'VTL'] : ['VMC', 'MILLING', 'HMC', 'BORING']
  const rank = (code: string) => { const i = usual.indexOf(code); return i < 0 ? usual.length : i }
  const sorted = [...ofKind].sort((a, b) => Number(cnc(b.code).length > 0) - Number(cnc(a.code).length > 0)
    || Number(fits(b.code)) - Number(fits(a.code)) || rank(a.code) - rank(b.code))
  return sorted[0].code
}

/* ── Work material → ISO group ───────────────────────────────────────────────────────────────────── */

/**
 * The ISO 513 machining group of a material written the way Indian and international drawings write it: EN8, C45,
 * SS304, SS410, HE30, FG260, Inconel 718 … Hardness of 45 HRC or more is turned as H whatever the grade. Ferritic and
 * martensitic stainless (400 series, 1.40xx / 1.41xx) are machined as steel (P), austenitic, duplex and PH grades as M.
 * SS400 is the Japanese structural steel, not a stainless. Unknown text: null (the caller says so).
 */
export function materialGroupOf(text: string | null | undefined): IsoGroup | null {
  const raw = (text ?? '').toUpperCase()
  if (!raw.trim()) return null
  const t = ` ${raw.replace(/[_]+/g, ' ')} `
  const hrc = /(\d{2})\s*(?:[-–]\s*\d{2}\s*)?HRC|HRC\s*(\d{2})/.exec(t)
  if (hrc && Number(hrc[1] ?? hrc[2]) >= 45) return 'H'
  if (/INCONEL|HASTELLOY|MONEL|NIMONIC|WASPALOY|INCOLOY|TITANIUM|\bTI ?6 ?AL|\bTI\b|\bIN ?(718|625|600)\b|NICKEL (BASE|ALLOY)/.test(t)) return 'S'
  if (/CAST IRON|\bC\.? ?I\.?\b|GR[AE]Y IRON|DUCTILE|\bS\.? ?G\.? ?(IRON|\d{3})|\bSG\b|\bFG ?\d{3}|\bGG ?\d{2}\b|\bGGG|EN[- ]?GJ[LSM]|\bGJ[LSM]\b|MALLEABLE|NODULAR|MEEHANITE/.test(t)) return 'K'
  if (/\bSS ?400\b|\bSS ?41\b/.test(t)) return 'P'
  const stainless = /STAINLESS|\bS\.? ?S\.?\b|\bSS ?\d{3}|\bSUS ?\d{3}|\bAISI ?[34]\d{2}\b|\b(30[1-9]|31[0-9]|321|347|904)L?\b|\b1\.4\d{3}\b|X\d+ ?CR ?NI|DUPLEX|\b2205\b|\b1[57] ?[-–]? ?[45] ?PH\b/.test(t)
  if (stainless) {
    const series400 = /(?:\bSS|\bSUS|\bAISI|STAINLESS(?: STEEL)?|\bGRADE|\bGR\.?)\s?[-–]?\s?4[0-4]\d\b/.test(t)
    return /\b1\.4[01]\d{2}\b/.test(t) || series400 ? 'P' : 'M'
  }
  if (/ALUMIN|\bALU?\b|\b(1100|2011|2014|2024|5052|5083|6061|6063|6082|7075)\b|\bHE ?\d{1,2}\b|\bLM ?\d{1,2}\b|ADC ?12|BRASS|BRONZE|GUN ?METAL|COPPER|\bCU\b|\bCU ?ZN|\bCZ ?\d{3}|\bPB ?[12]\b|\bLTB ?\d?\b|PHOSPHOR|\bETP\b|NYLON|PTFE|TEFLON|ACETAL|\bPOM\b|DELRIN|UHMW|PEEK|BAKELITE|\bPVC\b|ACRYLIC|PLASTIC|\bHDPE\b|POLYPROP/.test(t)) return 'N'
  if (/STEEL|\bM\.? ?S\.?\b|\bEN ?\d{1,3}[A-Z]?\b|\bC ?\d{2}\b|\bSAE\b|\bAISI\b|\b(10|11|12|15|41|43|51|52|86|93)\d{2}\b|CR ?MO|NI ?CR|MN ?CR|\bIS ?(2062|1570|2002)|\bS ?[23][57]5\b|\bST ?(37|42|52)\b|\bE ?[23]50\b|\bOHNS\b|\bD[23]\b|\bH1[13]\b|\bP20\b|FREE CUTTING|\b1\.[01678]\d{3}\b|\d{2} ?CR ?MO ?\d|\d{2} ?MN ?CR ?\d|\d{2} ?NI ?CR ?MO|\d{2}S ?MN/.test(t)) return 'P'
  return null
}

/* ── Cutting data ──────────────────────────────────────────────────────────────────────────────── */

export interface Cutting {
  /** Lathe: cutting speed (m/min), rough and finish feed (mm/rev), radial depth of cut (mm), threading speed (m/min) */
  turnVc: number; roughFeed: number; finishFeed: number; depthOfCut: number; threadVc: number
  /** VMC: drill, tap and end mill speed (m/min), end mill feed per tooth (mm) */
  drillVc: number; tapVc: number; millVc: number; feedPerTooth: number
  notes: string[]
}

export interface LibraryCutting { kind: ToolKind; cuttingData: CuttingRow[] }

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null }

/**
 * Cutting data for one ISO group: the shop's own tool library first (median of its tools of that kind that have a row
 * for the group), else the low end of the published typical range (reference/cutting.ts): a starting value for the
 * first piece. Drills fall back to HSS-Co (what a job shop most often has); end mills and inserts to coated carbide.
 */
export function cuttingFor(group: IsoGroup, library: LibraryCutting[] = []): Cutting {
  const notes: string[] = []
  const shop = (kind: ToolKind, pick: (r: CuttingRow) => number | undefined) =>
    median(library.filter(t => t.kind === kind).flatMap(t => t.cuttingData.filter(r => r.group === group).map(pick)).filter((v): v is number => typeof v === 'number' && v > 0))
  const fromBook: string[] = []
  /** The shop's value, else the low end of the published range (and say which ones came from the book) */
  const pickVc = (own: number | null, tool: Parameters<typeof rangesFor>[0], what: string) => {
    if (own !== null) return own
    fromBook.push(what)
    return rangesFor(tool, group)!.vcMin
  }

  const insert = rangesFor('TURN_INSERT', group)!
  const turnVc = Math.round(pickVc(shop('TURN_INSERT', r => r.vcMPerMin), 'TURN_INSERT', 'turning'))
  const roughFeed = round2(Math.min(0.3, shop('TURN_INSERT', r => r.feedPerRevMm) ?? (insert.feedMin! + insert.feedMax!) / 2))
  const finishFeed = round2(Math.min(0.12, roughFeed * 0.5, insert.feedMin!))
  // No HSS row for hardened steel: the carbide drill's
  const drillTool = rangesFor('DRILL_HSS', group) ? 'DRILL_HSS' : 'DRILL_CARBIDE'
  const drillVc = Math.max(5, Math.round(pickVc(shop('DRILL', r => r.vcMPerMin), drillTool, drillTool === 'DRILL_HSS' ? 'drilling (HSS-Co drill)' : 'drilling (carbide drill)')))
  const tapVc = Math.max(1, Math.round(pickVc(shop('TAP', r => r.vcMPerMin), 'TAP', 'tapping')))
  const millVc = Math.max(10, Math.min(500, Math.round(pickVc(shop('END_MILL', r => r.vcMPerMin), 'END_MILL_CARBIDE', 'milling (carbide end mill)'))))
  const feedPerTooth = round3(Math.max(0.005, shop('END_MILL', r => r.feedPerToothMm) ?? rangesFor('END_MILL_CARBIDE', group)!.feedMin!))

  if (fromBook.length) notes.push(`Cutting data for ${fromBook.join(', ')}: the tool library has no ${group}-group values, so the low end of the published typical range is used (a first-piece starting value). Add your tools' data in CAM → Tool library for exact times.`)
  return {
    turnVc, roughFeed, finishFeed, depthOfCut: group === 'S' || group === 'H' ? 0.5 : 0.75,
    threadVc: Math.max(10, Math.min(80, Math.round(turnVc / 2))),
    drillVc, tapVc, millVc, feedPerTooth, notes,
  }
}

/* ── Cutting data a routing step gives ────────────────────────────────────────────────────────── */

/** Cutting data that replaces the shop's: given by the engineer's instructions, or saved on the routing step */
export interface CuttingOverride { turnVc?: number; roughFeed?: number; drillVc?: number; tapVc?: number; millVc?: number }

const OVERRIDE: Record<keyof CuttingOverride, { label: string; unit: string; range: [number, number] }> = {
  // The ranges the program settings take (cam.validation.ts)
  turnVc: { label: 'turning speed', unit: 'm/min', range: [10, 1000] },
  roughFeed: { label: 'rough turning feed', unit: 'mm/rev', range: [0.01, 2] },
  drillVc: { label: 'drilling speed', unit: 'm/min', range: [5, 300] },
  tapVc: { label: 'tapping speed', unit: 'm/min', range: [1, 50] },
  millVc: { label: 'milling speed', unit: 'm/min', range: [10, 500] },
}

/**
 * One routing step's cutting data as program settings. A lathe step: its cutting speed and feed. A VMC step: the speed
 * of its drills, taps and end / face mills (a VMC step's own cutting speed is not used: it does not say which tool).
 */
export function cuttingOverrideFor(kind: CamKind, step: {
  cuttingSpeedMmin?: number | null; feedMmRev?: number | null; tools?: readonly { toolType: string; cuttingSpeedMmin?: number | null }[]
}): CuttingOverride {
  const ok = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
  const out: CuttingOverride = {}
  const set = (k: keyof CuttingOverride, v: number | undefined) => { if (v !== undefined) out[k] = v }
  if (kind === 'LATHE') {
    set('turnVc', ok(step.cuttingSpeedMmin))
    set('roughFeed', ok(step.feedMmRev))
    return out
  }
  const first = (types: string[]) => ok(step.tools?.find(t => types.includes(t.toolType) && ok(t.cuttingSpeedMmin))?.cuttingSpeedMmin)
  set('drillVc', first(['DRILL']))
  set('tapVc', first(['TAP']))
  set('millVc', first(['END_MILL', 'FACE_MILL']))
  return out
}

/** The shop's cutting data with a step's own values in place; a value a program cannot take is said and not used */
export function applyCuttingOverride(c: Cutting, o: CuttingOverride, source: string): { cutting: Cutting; notes: string[] } {
  const cutting = { ...c }
  const used: string[] = []
  const notes: string[] = []
  for (const k of Object.keys(OVERRIDE) as (keyof CuttingOverride)[]) {
    const v = o[k]
    if (v === undefined) continue
    const { label, unit, range: [lo, hi] } = OVERRIDE[k]
    if (v < lo || v > hi) {
      notes.push(`The ${label} ${v} ${unit} ${source} is outside what a program takes (${lo}–${hi} ${unit}): the shop's ${c[k]} ${unit} is used.`)
      continue
    }
    cutting[k] = k === 'roughFeed' ? round3(v) : Math.round(v * 10) / 10
    if (cutting[k] !== c[k]) used.push(`${label} ${cutting[k]} ${unit}`)
  }
  // Finishing never feeds faster than roughing
  cutting.finishFeed = Math.min(c.finishFeed, cutting.roughFeed)
  if (used.length) notes.unshift(`${used.join(', ').replace(/^./, s => s.toUpperCase())} ${source}, instead of the shop's data.`)
  return { cutting, notes }
}

/* ── Stock from the item ──────────────────────────────────────────────────────────────────────── */

export interface ItemStock { shape: string | null; sizeMm: number | null; widthMm: number | null; lengthMm: number | null }
export interface StockChoice { stockDia: number | null; faceStock: number | null; notes: string[] }

/**
 * The lathe stock from the item's raw stock (Item → Raw material): a round bar or tube is turned from its own diameter,
 * a hex or square bar from the circle over its corners; the cut length gives the facing stock of each end. A stock
 * smaller than the model is refused in words and the model's size is used. Block parts: a plate thicker than the part
 * along its main axis is face milled.
 */
export function stockFor(stock: ItemStock, part: { turned: boolean; maxDia: number; length: number }): StockChoice {
  const out: StockChoice = { stockDia: null, faceStock: null, notes: [] }
  const shape = (stock.shape ?? '').toUpperCase()
  const size = stock.sizeMm && stock.sizeMm > 0 ? stock.sizeMm : null
  if (!shape && !size) {
    out.notes.push('The item has no raw stock size (Item → Raw material): the stock is taken as the model plus 3 mm a side. Enter the bar size and cut length for exact roughing times.')
    return out
  }
  if (part.turned) {
    const across = !size ? null
      : shape === 'HEX_BAR' ? size * 2 / Math.sqrt(3)
        : shape === 'SQUARE_BAR' ? size * Math.SQRT2
          : ['ROUND_BAR', 'TUBE', 'CASTING', 'FORGING', 'OTHER', ''].includes(shape) ? size : null
    if (across !== null) {
      if (across < part.maxDia - 0.01) out.notes.push(`The item's stock (${shape ? `${shape.replace(/_/g, ' ').toLowerCase()} ` : ''}${size} mm) is smaller than the model's Ø${round3(part.maxDia)}: the model plus 3 mm a side is used. Correct the item's raw stock.`)
      else {
        out.stockDia = round3(across)
        if (shape === 'HEX_BAR' || shape === 'SQUARE_BAR') out.notes.push(`${shape === 'HEX_BAR' ? 'Hex' : 'Square'} bar ${size} mm across flats: roughing starts from the corners (Ø${round3(across)}). Keep the flats where the drawing keeps them — check the outside path.`)
        if (shape === 'TUBE') out.notes.push('Tube stock: the bore is roughed from the size the program calls the pre-hole; enter the tube\'s inside diameter in CAM if it is bigger.')
        if (shape === 'CASTING' || shape === 'FORGING') out.notes.push(`The item is made from a ${shape.toLowerCase()}: the lathe code roughs it as a round blank of Ø${round3(across)}, so the roughing time is on the high side.`)
      }
    } else if (shape) out.notes.push(`A ${shape.replace(/_/g, ' ').toLowerCase()} is not turned stock: the model plus 3 mm a side is used for the lathe.`)
    if (stock.lengthMm && stock.lengthMm > 0) {
      if (stock.lengthMm < part.length - 0.01) out.notes.push(`The item's cut length ${stock.lengthMm} mm is shorter than the model (${round3(part.length)} mm): 3 mm facing stock per end is used. Correct the cut length.`)
      else out.faceStock = round3(Math.min(50, Math.max(0.2, (stock.lengthMm - part.length) / 2)))
    }
    return out
  }
  // A block: the plate or flat is taken as thick along the main axis
  if ((shape === 'PLATE' || shape === 'FLAT_BAR') && size) {
    if (size >= part.length - 0.01 && size <= part.length + 40) {
      const each = round3((size - part.length) / 2)
      if (each > 0.05) { out.faceStock = Math.min(20, each); out.notes.push(`${shape === 'PLATE' ? 'Plate' : 'Flat'} ${size} mm thick for a part ${round3(part.length)} mm thick: ${out.faceStock} mm is face milled from each side.`) }
    } else out.notes.push(`The item's ${shape === 'PLATE' ? 'plate' : 'flat'} thickness ${size} mm does not match the part (${round3(part.length)} mm along its main axis): no face milling is planned from it.`)
  }
  return out
}

/* ── Threads and tapped holes from the drawing ────────────────────────────────────────────────── */

// ISO 261 coarse series: [major, pitch, tap drill]. Tap drills are the usual chart values (about 75 % thread).
const COARSE: [number, number, number][] = [
  [1.6, 0.35, 1.25], [2, 0.4, 1.6], [2.5, 0.45, 2.05], [3, 0.5, 2.5], [3.5, 0.6, 2.9], [4, 0.7, 3.3], [5, 0.8, 4.2], [6, 1, 5],
  [7, 1, 6], [8, 1.25, 6.8], [10, 1.5, 8.5], [12, 1.75, 10.2], [14, 2, 12], [16, 2, 14], [18, 2.5, 15.5], [20, 2.5, 17.5],
  [22, 2.5, 19.5], [24, 3, 21], [27, 3, 24], [30, 3.5, 26.5], [33, 3.5, 29.5], [36, 4, 32], [39, 4, 35], [42, 4.5, 37.5],
  [45, 4.5, 40.5], [48, 5, 43], [52, 5, 47], [56, 5.5, 50.5], [60, 5.5, 54.5], [64, 6, 58], [68, 6, 62],
]

export interface ThreadSpec { name: string; major: number; pitch: number; tapDrill: number; internal: boolean | null }

/**
 * A thread callout read from a drawing dimension: "M20x1.5-6g", "M8", "4X M6 THRU", "1/2-13 UNC". Metric (ISO 60°)
 * and unified (UN, 60°) only: a pipe thread (G, BSP, NPT) has another profile or a taper and is not cut by this module.
 * internal: from the tolerance class (6H inside, 6g outside) or the words, else null.
 */
export function readThread(text: string): ThreadSpec | null {
  const t = text.replace(/×/g, 'x')
  const m = /\bM\s?(\d+(?:\.\d+)?)(?:\s*x\s*(\d+(?:\.\d+)?))?(?:\s*[-–]?\s*(\d[a-hA-H](?:\d[a-hA-H])?))?/.exec(t)
  const cls = (c: string | undefined) => (c ? /[A-H]$/.test(c) : null)
  const words = /\b(tap(ped)?|int(ernal)?|nut)\b/i.test(t) ? true : /\b(ext(ernal)?|bolt|stud|spindle)\b/i.test(t) ? false : null
  if (m) {
    const major = Number(m[1])
    const coarse = COARSE.find(c => Math.abs(c[0] - major) < 1e-9)
    const pitch = m[2] ? Number(m[2]) : coarse?.[1]
    if (!pitch || major < 1 || major > 500) return null
    const tapDrill = coarse && Math.abs(coarse[1] - pitch) < 1e-9 ? coarse[2] : round1(major - pitch)
    const name = `M${major}x${pitch}`
    // The tolerance class right after the size, or anywhere in the callout ("4X M6 THRU 6H")
    const anyClass = /(?:^|[\s,(-])(\d[a-hA-H])(?:\d[a-hA-H])?(?=$|[\s,)])/.exec(t.slice(m.index + m[0].length))?.[1]
    return { name, major, pitch, tapDrill, internal: cls(m[3]?.slice(-2)) ?? cls(anyClass) ?? words }
  }
  const un = /\b(\d+\/\d+|\d+(?:\.\d+)?)\s*[-–]\s*(\d{1,2})\s*(UNC|UNF|UNEF|UN)\b(?:\s*[-–]?\s*(\d[AB]))?/i.exec(t)
  if (un) {
    const [a, b] = un[1].includes('/') ? un[1].split('/').map(Number) : [Number(un[1]), 1]
    const major = round3((a / b) * 25.4), tpi = Number(un[2]), pitch = round3(25.4 / tpi)
    if (!major || !tpi) return null
    const internal = un[4] ? /B$/i.test(un[4]) : words
    return { name: `${un[1]}-${tpi} ${un[3].toUpperCase()}`, major, pitch, tapDrill: round1(major - pitch), internal }
  }
  return null
}

export interface ThreadDim { balloonNo: string | null; name: string; nominal: string | null; tolerance: string | null; featureKind: string | null; quantity: number }
export interface LatheThread { dia: number; major: number; pitch: number; internal: boolean }
/** A tapped hole size with the thread's major diameter (for matching drawing dimensions) */
export type TapChoice = Tap & { major: number }
export interface ThreadChoice { lathe: LatheThread[]; taps: TapChoice[]; notes: string[] }

/**
 * Threads of the drawing matched to the model: an outside thread to the turned diameter it is cut on, an inside one to
 * a bore on the turning axis (lathe), else to the holes that are drilled and tapped (VMC). A tapped hole may be
 * modelled at its tap-drill size or at the thread's major diameter; both are found. What does not fit is said.
 */
export function threadsFor(dims: ThreadDim[], part: { turned: boolean; holes: Hole[] }, diameters: { dia: number; internal: boolean }[]): ThreadChoice {
  const out: ThreadChoice = { lathe: [], taps: [], notes: [] }
  const seen = new Set<string>()
  for (const d of dims) {
    const label = d.balloonNo ? `balloon ${d.balloonNo}` : d.name
    const spec = readThread([d.name, d.nominal, d.tolerance].filter(Boolean).join(' '))
    if (!spec) { out.notes.push(`Thread "${[d.name, d.nominal].filter(Boolean).join(' ')}" (${label}) is not a metric or UN thread this module cuts (pipe threads have another profile): plan it by hand.`); continue }
    const kindWord = d.featureKind === 'INTERNAL' ? true : d.featureKind === 'EXTERNAL' ? false : spec.internal
    const key = `${spec.name}|${kindWord}`
    if (seen.has(key)) continue
    seen.add(key)

    const outside = part.turned && kindWord !== true ? diameters.filter(x => !x.internal && Math.abs(spec.major - x.dia) <= 0.25 * spec.pitch) : []
    const inside = part.turned && kindWord !== false ? diameters.filter(x => x.internal && spec.major > x.dia - 0.01 && spec.major < x.dia + 1.4 * spec.pitch) : []
    const turned = [...new Map([...outside, ...inside].map(x => [`${x.dia}|${x.internal}`, x])).values()]
    if (turned.length === 1) {
      out.lathe.push({ dia: turned[0].dia, major: spec.major, pitch: spec.pitch, internal: turned[0].internal })
      continue
    }
    if (turned.length > 1) { out.notes.push(`Thread ${spec.name} (${label}) fits more than one diameter of the model (${turned.map(x => `Ø${x.dia}`).join(', ')}): it is not cut. Choose it in CAM → Make code → Lathe threads.`); continue }
    if (kindWord === false) { out.notes.push(`Outside thread ${spec.name} (${label}): no turned diameter of the model fits it, so it is not cut. Check the model's thread diameter.`); continue }
    // A tapped hole is modelled at the tap drill, at the thread's major diameter, or near its minor diameter — in that
    // order of likelihood; the closest kind found is the one tapped (a Ø8 clearance hole is not an M8 when Ø6.8 holes exist)
    const open = part.holes.filter(h => !h.note)
    const tiers = [
      open.filter(h => Math.abs(h.dia - spec.tapDrill) <= 0.15),
      open.filter(h => Math.abs(h.dia - spec.major) <= 0.05),
      open.filter(h => h.dia >= spec.major - 1.25 * spec.pitch && h.dia < spec.major),
    ]
    const holes = tiers.find(t => t.length) ?? []
    const sizes = [...new Set(holes.map(h => h.dia))]
    if (!sizes.length) { out.notes.push(`Tapped hole ${spec.name} (${label}): no hole of the model is the tap drill Ø${spec.tapDrill} or the thread size, so it is not tapped. Check the model.`); continue }
    for (const holeDia of sizes) {
      if (out.taps.some(x => Math.abs(x.holeDia - holeDia) < 0.01)) continue
      out.taps.push({ holeDia, name: spec.name, pitch: spec.pitch, drillDia: spec.tapDrill, major: spec.major })
    }
    const count = holes.length
    if (d.quantity > 1 && count !== d.quantity) out.notes.push(`Tapped hole ${spec.name} (${label}): the drawing says ${d.quantity}, the model has ${count} hole(s) of that size — every one of them is tapped. Check which are threaded.`)
  }
  return out
}

/* ── The control and limits of the machines a step runs on ────────────────────────────────────── */

export interface CamMachineRow { machineType: string | null; control: string; maxRpm: number; maxFeed: number; rapidRate: number; toolChangeSec: number; rotary: string }
export interface ControlChoice {
  lathe: LatheController
  mill: MillDialect
  /** The controller the NC program record names (engineering CONTROLLERS) */
  controller: 'FANUC' | 'SIEMENS' | 'HAAS' | 'MITSUBISHI' | 'HEIDENHAIN'
  maxRpm: number
  limits: { maxFeed: number; rapidRate: number; toolChangeSec: number } | null
  /** The shop's machines of this type have a 4th (rotary) axis */
  rotary: boolean | null
  notes: string[]
}

/** One control name as the CAM dialects can write it, with what the person must know when it is only close */
function dialectOf(make: string): { mill: MillDialect; lathe: LatheController; millNote: string | null; latheNote: string | null } {
  const m = make.toUpperCase()
  const both = (mill: MillDialect, lathe: LatheController, note: string | null) => ({ mill, lathe, millNote: note, latheNote: note })
  if (/SIEMENS|SINUMERIK/.test(m)) return { mill: 'SIEMENS', lathe: 'FANUC', millNote: null, latheNote: 'Siemens lathe: the lathe code is written in Fanuc ISO form (Sinumerik runs it in its ISO dialect mode) — check it in the control\'s simulation.' }
  if (/HAAS/.test(m)) return both('HAAS', 'HAAS', null)
  if (/MITSUBISHI|MELDAS/.test(m)) return both('MITSUBISHI', 'MITSUBISHI', null)
  if (/HEIDENHAIN|\bTNC/.test(m)) return { mill: 'HEIDENHAIN_ISO', lathe: 'FANUC', millNote: 'Heidenhain: the code is ISO (not conversational); ISO programming must be switched on in the control.', latheNote: 'Heidenhain lathe: the lathe code is written in Fanuc ISO form — check it in the control\'s simulation.' }
  if (/MAZAK|MAZATROL/.test(m)) return both('FANUC', 'FANUC', 'Mazak: the code is Fanuc-style EIA/ISO; run it in the control\'s EIA/ISO mode, not Mazatrol.')
  if (/OKUMA|\bOSP/.test(m)) return both('FANUC', 'FANUC', 'Okuma OSP: the code is Fanuc-style ISO; OSP differs in places — check it in the control\'s simulation.')
  if (/FANUC/.test(m)) return both('FANUC', 'FANUC', null)
  if (/FAGOR|GSK|SYNTEC|KND|SIEG/.test(m)) return both('FANUC', 'FANUC', `${make}: the code is Fanuc-style ISO — check it against this control.`)
  return both('FANUC', 'FANUC', `The control "${make}" is not one CAM writes for: Fanuc-style code is made.`)
}

const CONTROLLER_OF: Record<MillDialect, ControlChoice['controller']> = { FANUC: 'FANUC', SIEMENS: 'SIEMENS', HAAS: 'HAAS', MITSUBISHI: 'MITSUBISHI', HEIDENHAIN_ISO: 'HEIDENHAIN' }

/** Spindle limit when no machine of the type says it: a typical small CNC lathe / VMC, said in the notes */
export const ASSUMED_MAX_RPM: Record<CamKind, number> = { LATHE: 2500, VMC: 6000 }

/**
 * The control, spindle limit and motion limits of the machines of one type: CAM's machine library first (it holds the
 * rapid rate and tool change time), else the machine master. Several machines: the most common control, the lowest
 * speeds (a program made for the type must run on each of them). Nothing known: the CAM screen's starting control.
 */
export function controlFor(kind: CamKind, typeCode: string | null, camMachines: CamMachineRow[], machines: ShopMachine[]): ControlChoice {
  const notes: string[] = []
  const lib = camMachines.filter(m => typeCode && m.machineType === typeCode)
  const master = machines.filter(m => typeCode && m.machineType === typeCode && m.controlType === 'CNC')
  const makes = [...lib.map(m => m.control), ...master.map(m => m.controllerMake).filter((x): x is string => !!x && !!x.trim())]
  const counts = new Map<string, number>()
  for (const mk of makes) { const d = dialectOf(mk); const k = kind === 'LATHE' ? d.lathe : d.mill; counts.set(k, (counts.get(k) ?? 0) + 1) }
  const what = typeCode ?? (kind === 'LATHE' ? 'lathe' : 'VMC')
  let lathe: LatheController = 'FANUC', mill: MillDialect = 'SIEMENS'
  if (makes.length) {
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const sample = makes.find(mk => (kind === 'LATHE' ? dialectOf(mk).lathe : dialectOf(mk).mill) === best)!
    const d = dialectOf(sample)
    lathe = d.lathe; mill = d.mill
    const note = kind === 'LATHE' ? d.latheNote : d.millNote
    if (note) notes.push(note)
    if (counts.size > 1) notes.push(`The ${what} machines have different controls (${[...new Set(makes)].join(', ')}): the code is made for ${best}; make it again for the others.`)
  } else {
    notes.push(`No ${what} machine has its control set (Master → Machines, or CAM → Machines): ${kind === 'LATHE' ? 'Fanuc' : 'Siemens'} code is made, as on the CAM screen. Set the control for code that fits your machine.`)
  }
  const rpms = [...lib.map(m => m.maxRpm), ...master.map(m => m.maxRpm)].filter((x): x is number => !!x && x > 0)
  const maxRpm = rpms.length ? Math.min(...rpms) : ASSUMED_MAX_RPM[kind]
  if (!rpms.length) notes.push(`No ${what} machine has its spindle limit set: ${ASSUMED_MAX_RPM[kind]} rpm is assumed. Set it in Master → Machines for exact times.`)
  const limits = lib.length
    ? { maxFeed: Math.min(...lib.map(m => m.maxFeed)), rapidRate: Math.min(...lib.map(m => m.rapidRate)), toolChangeSec: Math.max(...lib.map(m => m.toolChangeSec)) }
    : null
  if (!limits) notes.push(`The ${what} machine is not in CAM → Machines: rapid moves and tool changes are timed with the program's own estimate.`)
  // A 4th axis: CAM's machine library says it; else the machine master's axis count (unknown when none is entered)
  const axes = master.map(m => m.axes).filter((x): x is number => x !== null)
  const rotary = lib.length ? lib.some(m => m.rotary !== 'NONE') : axes.length ? axes.some(x => x >= 4) : null
  return { lathe, mill, controller: kind === 'LATHE' ? (lathe === 'HAAS' ? 'HAAS' : lathe === 'MITSUBISHI' ? 'MITSUBISHI' : 'FANUC') : CONTROLLER_OF[mill], maxRpm, limits, rotary, notes }
}

/* ── Setup and handling time ──────────────────────────────────────────────────────────────────── */

export type SetupKind = 'LATHE' | 'VMC' | 'ROTARY'

// Standard allowances used only when the shop has no recorded setups of the type: clamping and work zero, setting
// each tool's offset, and the first-off check. The engineer adjusts them on the plan.
const SETUP_BASE: Record<SetupKind, number> = { LATHE: 15, VMC: 20, ROTARY: 30 }
const PER_TOOL_MIN = 3
const FIRST_OFF_MIN = 10
/** Loading and unloading one piece: chuck, vice, rotary (minutes) */
export const HANDLING_MIN: Record<SetupKind, number> = { LATHE: 0.5, VMC: 1, ROTARY: 1 }

/**
 * Setup minutes of one setup: the median of the shop's recorded setups on machines of this type (5 or more job cards),
 * else the standard allowance built from the number of tools.
 */
export function setupMinutes(kind: SetupKind, tools: number, recorded: number[]): { minutes: number; source: 'RECORDED' | 'ALLOWANCE' } {
  const real = recorded.filter(x => x > 0 && x < 24 * 60)
  if (real.length >= 5) return { minutes: Math.round(median(real)!), source: 'RECORDED' }
  return { minutes: SETUP_BASE[kind] + PER_TOOL_MIN * Math.max(1, tools) + FIRST_OFF_MIN, source: 'ALLOWANCE' }
}
