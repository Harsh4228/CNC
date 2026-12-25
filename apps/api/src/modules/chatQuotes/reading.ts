// Step 3 — the drawing and the 3D model of a chat quote request (docs/chat-quotes.md).
//
//   Reading  — when a 2D drawing arrives the AI reads it by itself (same reader as item drawings:
//              engineering/flow/shared.ts readDrawing, the 3D model as supporting data); "Read drawing" starts it
//              again by hand. The same drawing file (sha256) read for an earlier request is copied instead: no AI
//              cost. Limits come from drawingNormalize (the AI only transcribes). Every AI call is billed to the
//              request (aiContext ref = quoteRef). RUNNING → DONE / FAILED; a RUNNING older than 15 minutes is dead
//              (server restart) and may be started again.
//   Geometry — from the 3D model (STEP / STL): the finished size → the stock (round bar or block, machining
//              allowances, rounded up to a standard size) → input weight = stock volume × density (materials.ts).
//              The material is quoted on this full input weight (shop rule). Without a model: the overall sizes the
//              AI read on the drawing, else its stock suggestion ("Ø50 x 120"). Every assumption goes in the notes.
//   Engineer — corrects the reading (fields, dimension rows, stock size, density), then Approve drawing, which
//              starts the routing (planning.ts). Re-open undoes the approval while the routing is not approved.
// The request's material stays as the requester typed it; the drawing's material is only shown next to it.
import { and, desc, eq, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatQuoteEvents, chatQuoteFiles, chatQuoteRequests } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { isAiConfigured, isAiReadableDrawing, type AiExtractResult } from '@/services/ai.service'
import { pipelineEnabled } from '@/services/drawingPipeline/pipeline'
import { pipelineConfigured } from '@/services/llm/config'
import { hasExactFaces, isReadableModel, measureModel, modelSummaryText, readModelGeometry, type ModelGeometry } from '@/services/model3d'
import { aiContext, assertAiBudget } from '@/services/aiMetering'
import { startAiJob, userFacingAiError } from '@/services/aiJobs'
import { normalizeTable, pickVariant, resolveDimension, resolveDrawing, type ResolvedDimension } from '@/services/drawingNormalize'
import { readDrawing } from '@/modules/engineering/flow/shared'
import { BAR_SIZES } from '@/modules/cam/dfm'
import { quoteRef } from './billing'
import { startPlanning } from './planning'
import { densityOf } from './materials'
import { kickOutbox, statusEvent, type FileKind } from './chatQuotes.service'
import type { ChatQuoteGeometry, ChatQuoteReading, ReadingDimension, StepStatus } from './types'

/** The kind of the AI job (aiJobs) and of its usage records */
export const READING_JOB = 'chat-quote-reading'
const STALE_MS = 15 * 60_000
const OPEN_STATUSES = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']
const MAX_DIMENSIONS = 300
const TURNED = ['TURNED', 'TURN_MILL']

const round1 = (v: number) => Math.round(v * 10) / 10
const round3 = (v: number) => Math.round(v * 1000) / 1000
const mm = (v: number) => String(round1(v))
const cut = (v: string | null | undefined, max: number) => {
  const s = v?.trim()
  return s ? s.slice(0, max) : null
}

// ── Stock and weight (pure) ──────────────────────────────────────────────────────────────────────────────────────

export type Stock = NonNullable<ChatQuoteGeometry['stock']>
/** The finished part's envelope, before allowances (same shape as a stock) */
export type FinishedSize = Stock

/** Machining allowances added to the finished size (shop practice; written in the notes with every stock) */
export const ALLOWANCE = {
  /** Turned part: on the diameter — 1 mm a side to clean up the bar */
  diaMm: 2,
  /** Turned part: facing both ends (2 mm) + the parting-off width (3 mm) */
  lengthMm: 5,
  /** Block: on width and height — 1.5 mm a side to mill the faces */
  sideMm: 3,
  /** Block: saw cut and facing on its length */
  blockLengthMm: 5,
}

/** The next standard bar / flat size at or above `v` mm (cam/dfm.ts BAR_SIZES); above the list, the next 10 mm */
export const standardSize = (v: number) => BAR_SIZES.find((s) => s >= v - 1e-6) ?? Math.ceil(v / 10 - 1e-6) * 10
const ceilMm = (v: number) => Math.ceil(v - 1e-6)

/** Finished size → the stock it is made from */
export function stockFor(f: FinishedSize): Stock {
  if (f.shape === 'ROUND') return { shape: 'ROUND', diaMm: standardSize(f.diaMm + ALLOWANCE.diaMm), lengthMm: ceilMm(f.lengthMm + ALLOWANCE.lengthMm) }
  const [l, w, h] = [f.lengthMm, f.widthMm, f.heightMm].sort((a, b) => b - a)
  return { shape: 'BLOCK', lengthMm: ceilMm(l + ALLOWANCE.blockLengthMm), widthMm: standardSize(w + ALLOWANCE.sideMm), heightMm: standardSize(h + ALLOWANCE.sideMm) }
}

export const stockText = (s: Stock) => (s.shape === 'ROUND' ? `Ø${mm(s.diaMm)} × ${mm(s.lengthMm)} mm` : `${mm(s.lengthMm)} × ${mm(s.widthMm)} × ${mm(s.heightMm)} mm`)

export const stockVolumeCm3 = (s: Stock) => (s.shape === 'ROUND' ? (Math.PI * (s.diaMm / 2) ** 2 * s.lengthMm) / 1000 : (s.lengthMm * s.widthMm * s.heightMm) / 1000)

/** kg from cm³ and g/cm³, to the gram */
export const weightKg = (volumeCm3: number, densityGcc: number) => round3((volumeCm3 * densityGcc) / 1000)

const allowanceText = (s: Stock) => (s.shape === 'ROUND'
  ? `+${ALLOWANCE.diaMm} mm on the diameter up to the next standard bar, +${ALLOWANCE.lengthMm} mm on the length for facing and parting off`
  : `+${ALLOWANCE.sideMm} mm on width and height up to the next standard size, +${ALLOWANCE.blockLengthMm} mm on the length for the saw cut and facing`)

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, 0.02 * Math.max(a, b))

/**
 * The finished envelope in a 3D model: round (a turned part — two of its three sizes are equal) or a block, and why.
 * A solid of revolution fills at most π/4 of its box, so a fuller part is a block whatever its sizes say.
 */
export function finishedFromModel(model: ModelGeometry, partType: string | null): { size: FinishedSize; why: string } | null {
  const [a, b, c] = [model.sizeMm.x, model.sizeMm.y, model.sizeMm.z].sort((p, q) => p - q)
  if (!(a > 0)) return null
  const block = (why: string) => ({ size: { shape: 'BLOCK' as const, lengthMm: c, widthMm: b, heightMm: a }, why })
  const pair = near(b, c) ? { dia: c, len: a } : near(a, b) ? { dia: b, len: c } : null
  if (partType === 'PRISMATIC' || partType === 'SHEET_METAL') return block('the drawing says a milled part')
  if (!pair) return block('no two of its sizes are equal')
  const round = (why: string) => ({ size: { shape: 'ROUND' as const, diaMm: pair.dia, lengthMm: pair.len }, why })
  const fill = model.volumeCm3 ? model.volumeCm3 / ((a * b * c) / 1000) : null
  if (fill != null && fill > 0.8) return block('it fills more of its box than a round part can')
  if (partType && TURNED.includes(partType)) return round('the drawing says a turned part')
  if (model.diameters.some((d) => near(d.mm, pair.dia))) return round(`the model has a round face of Ø${mm(pair.dia)}`)
  if (hasExactFaces(model)) return block(`two sizes are equal but the model has no round face of Ø${mm(pair.dia)}`)
  return round(`two sizes are equal (taken as a turned part: an ${model.format} mesh has no faces to check)`)
}

/** The overall sizes the AI read on the drawing (no model) */
export function finishedFromDrawing(p: Pick<AiExtractResult['part'], 'partType' | 'maxDiameterMm' | 'overallLengthMm' | 'overallWidthMm' | 'overallHeightMm'>): FinishedSize | null {
  const pos = (v: number | null | undefined) => (v != null && v > 0 && v < 6000 ? v : null)
  const d = pos(p.maxDiameterMm), l = pos(p.overallLengthMm), w = pos(p.overallWidthMm), h = pos(p.overallHeightMm)
  if (d && l && (TURNED.includes(p.partType) || !(w && h))) return { shape: 'ROUND', diaMm: d, lengthMm: l }
  if (l && w && h) return { shape: 'BLOCK', lengthMm: l, widthMm: w, heightMm: h }
  return null
}

/** Words that may stand between the numbers of a stock size ("Ø55 bar x 125 long") */
const FILLER = new Set(['bar', 'rod', 'round', 'bright', 'long', 'lg', 'length', 'l', 'od', 'thk', 'thick', 'w', 'h', 'wide', 'high', 'stock', 'block', 'plate', 'flat', 'piece', 'pc', 'cut', 'to', 'of', 'dia'])

/**
 * The drawing reading's stock suggestion as a stock ("Ø50 x 120", "EN8 bar Ø55 x 125 long", "Block 100 x 80 x 30",
 * '2" dia x 6" long'). It already holds the allowance. Null for castings, forgings, hex bar or anything unclear.
 */
export function stockFromText(text: string | null | undefined, partType: string | null): Stock | null {
  if (!text?.trim() || /cast|forg|hex/i.test(text)) return null
  const k = /\d\s*("|''|”|″|inch|in\b)/i.test(text) ? 25.4 : 1
  const t = text.toLowerCase()
    .replace(/[×*]/g, ' x ')
    .replace(/[ø⌀∅φ]/g, ' dia ')
    .replace(/diameter|dia\./g, ' dia ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*x(?=\s*\d)/g, '$1 x ')
    .replace(/(\d)(lg|l)\b/g, '$1 $2')
    .replace(/(\d)\s*(mm|"|''|”|″|inch(es)?|in\b)/g, '$1 ')
  const tokens = t.split(/[\s/,;()]+/).filter(Boolean)
  const nums = tokens.flatMap((s, i) => (/^\d+(\.\d+)?$/.test(s) ? [{ v: Number(s), i }] : []))
  // Numbers joined by "x" with only filler words between: the size ("Al 6061 Ø50 x 120" → 50, 120 — not 6061)
  const joined = (a: number, b: number) => {
    const between = tokens.slice(a + 1, b)
    return between.includes('x') && between.every((w) => w === 'x' || FILLER.has(w))
  }
  let chain: typeof nums = []
  for (const n of nums) {
    if (chain.length && joined(chain[chain.length - 1].i, n.i)) chain.push(n)
    else if (chain.length >= 2) break
    else chain = [n]
  }
  const ok = (v: number) => v > 0 && v * k <= 6000
  if (chain.length >= 3 && chain.slice(0, 3).every((n) => ok(n.v))) {
    const [l, w, h] = chain.slice(0, 3).map((n) => round1(n.v * k)).sort((a, b) => b - a)
    return { shape: 'BLOCK', lengthMm: l, widthMm: w, heightMm: h }
  }
  const diaAt = tokens.indexOf('dia')
  const dia = diaAt >= 0 ? nums.find((n) => n.i === diaAt + 1) ?? nums.find((n) => n.i === diaAt - 1) : undefined
  const roundish = !!dia || tokens.includes('round') || tokens.includes('rod') || (!!partType && TURNED.includes(partType))
  if (chain.length === 2 && roundish) {
    const d = dia && chain.some((c) => c.i === dia.i) ? dia : chain[0]
    const l = chain.find((c) => c.i !== d.i)!
    return ok(d.v) && ok(l.v) ? { shape: 'ROUND', diaMm: round1(d.v * k), lengthMm: round1(l.v * k) } : null
  }
  if (dia) {
    const len = nums.find((n) => n.i !== dia.i && (['long', 'lg'].includes(tokens[n.i + 1]) || ['l', 'length'].includes(tokens[n.i - 1])))
    if (len && ok(dia.v) && ok(len.v)) return { shape: 'ROUND', diaMm: round1(dia.v * k), lengthMm: round1(len.v * k) }
  }
  return null
}

// Notes that say a value was typed by the engineer: automatic recalculation keeps those values
export const TYPED_STOCK = 'Stock: typed by the engineer'
export const TYPED_DENSITY = 'Density: typed by the engineer'
/** Stock notes whose source is not available again later (kept until a model or the engineer replaces them) */
const KEPT_STOCK_NOTES = ['Stock: from the sizes on the drawing', 'Stock: as worked out for']

export interface GeometryInput {
  model: ModelGeometry | null
  /** Why there is no model ("3D model: x.sldprt cannot be measured here…") */
  modelNote?: string | null
  prev: ChatQuoteGeometry | null
  partType: string | null
  /** The request's material (as the requester typed it), else the drawing's */
  material: { text: string; from: 'request' | 'drawing' } | null
  /** Overall sizes the AI read on the drawing (only known right after a reading) */
  drawingSize?: FinishedSize | null
  /** The reading's stock suggestion */
  stockText?: string | null
  /** The stock of the request whose reading was reused (same drawing) */
  inherited?: { stock: Stock; from: string } | null
  /** The engineer's values: undefined = keep as before, null = back to automatic */
  typed?: { stock?: Stock | null; densityGcc?: number | null }
}

/** Stock, density and weights with how each was found (pure) */
export function buildGeometry(i: GeometryInput): ChatQuoteGeometry {
  const notes: string[] = []
  const prevStockNotes = i.prev?.notes.filter((n) => n.startsWith('Stock: ')) ?? []
  const typedStock = i.typed?.stock !== undefined ? i.typed.stock : prevStockNotes.includes(TYPED_STOCK) ? i.prev?.stock ?? null : null
  const keptStock = i.typed?.stock === undefined && i.prev?.stock && prevStockNotes.some((n) => KEPT_STOCK_NOTES.some((k) => n.startsWith(k))) ? i.prev.stock : null

  let stock: Stock | null = null
  const fromModel = i.model ? finishedFromModel(i.model, i.partType) : null
  if (typedStock) {
    stock = typedStock
    notes.push(TYPED_STOCK)
  } else if (fromModel) {
    stock = stockFor(fromModel.size)
    notes.push(`Stock: from the 3D model — finished ${stockText(fromModel.size)}, ${fromModel.size.shape === 'ROUND' ? 'round' : 'a block'} because ${fromModel.why}; ${allowanceText(stock)}`)
  } else if (i.drawingSize) {
    stock = stockFor(i.drawingSize)
    notes.push(`Stock: from the sizes on the drawing — finished ${stockText(i.drawingSize)}; ${allowanceText(stock)}`)
  } else if (i.inherited) {
    stock = i.inherited.stock
    notes.push(`Stock: as worked out for ${i.inherited.from} (the same drawing)`)
  } else if (keptStock) {
    stock = keptStock
    notes.push(...prevStockNotes.filter((n) => KEPT_STOCK_NOTES.some((k) => n.startsWith(k))))
  } else {
    const parsed = stockFromText(i.stockText, i.partType)
    if (parsed) {
      stock = parsed
      notes.push(`Stock: as the drawing reading suggests ("${i.stockText?.trim()}"), allowance included`)
    } else {
      notes.push(`Stock: no 3D model${i.stockText?.trim() ? ` and the suggestion "${i.stockText.trim()}" is not a size` : ' and no stock size on the drawing'} — type the stock size`)
    }
  }
  if (!i.model && i.modelNote) notes.push(i.modelNote)

  const prevTypedDensity = i.prev?.notes.includes(TYPED_DENSITY) ? i.prev.densityGcc : null
  const typedDensity = i.typed?.densityGcc !== undefined ? i.typed.densityGcc : prevTypedDensity
  let density: number | null = null
  if (typedDensity) {
    density = typedDensity
    notes.push(TYPED_DENSITY)
  } else if (i.material) {
    const m = densityOf(i.material.text)
    if (m) {
      density = m.densityGcc
      notes.push(`Density: ${m.densityGcc} g/cm³ (${m.name}) for the ${i.material.from === 'request' ? "requester's" : "drawing's"} material "${i.material.text}"`)
    } else {
      notes.push(`Density: the material "${i.material.text}" is not in the list — type its density`)
    }
  } else {
    notes.push('Density: no material given — type the density, or add the material')
  }

  const inputWeightKg = stock && density ? weightKg(stockVolumeCm3(stock), density) : null
  const partWeightKg = i.model?.volumeCm3 && density ? weightKg(i.model.volumeCm3, density) : null
  if (stock && inputWeightKg != null) notes.push(`Weight: input ${inputWeightKg} kg = stock ${stockText(stock)} at ${density} g/cm³ — the material is quoted on this full input weight`)
  if (partWeightKg != null) notes.push(`Weight: finished part ${partWeightKg} kg from the model's volume (${i.model!.volumeCm3} cm³)`)
  return { model: i.model, stock, densityGcc: density, inputWeightKg, partWeightKg, notes }
}

// ── Reading (pure) ───────────────────────────────────────────────────────────────────────────────────────────────

const toReadingDimension = (d: ResolvedDimension, ref: string): ReadingDimension => ({
  ref,
  balloonNo: cut(d.balloonNo, 10),
  dimensionName: cut(d.dimensionName, 100) ?? 'Unnamed',
  featureDescription: cut(d.featureDescription, 300),
  dimensionType: d.dimensionType,
  nominalValue: cut(d.nominalValue, 100),
  toleranceText: cut(d.toleranceText, 60),
  limitType: d.limitType,
  upperLimit: cut(d.upperLimit, 40),
  lowerLimit: cut(d.lowerLimit, 40),
  unit: cut(d.unit, 20) ?? 'mm',
  quantity: d.quantity > 0 ? d.quantity : 1,
  isCritical: d.isCritical,
  gdtSymbol: cut(d.gdtSymbol, 20),
  datumReference: cut(d.datumReference, 20),
  surfaceFinishRa: cut(d.surfaceFinishRa, 20),
  measuringInstrument: cut(d.measuringInstrument, 200),
})

const lines = (list: string[], max = 50) => list.map((s) => s.trim()).filter(Boolean).slice(0, max).map((s) => s.slice(0, 1000))

/** What the AI transcribed → the request's reading: limits worked out in code, rows D1, D2… */
export function readingFromExtraction(x: AiExtractResult, part: { partNo: string | null; partName: string }, now = new Date()): ChatQuoteReading {
  const table = normalizeTable(x.sizeTable)
  // A size-table drawing: the size whose code or name matches the request's part, else none (the engineer types it)
  const row = pickVariant(table, { itemCode: part.partNo, itemName: part.partName })
  const resolved = resolveDrawing({ sizeTable: table, dimensions: x.dimensions, generalTolerance: x.part.generalTolerance }, { variant: row, gauges: [] })
  const tb = x.titleBlock
  return {
    source: 'AI',
    reusedFrom: null,
    partType: x.part.partType ?? null,
    partDescription: cut(x.part.description, 500),
    drawingNo: cut(tb.drawingNo ?? tb.partNumber, 100),
    drawingRevision: cut(tb.revision ?? tb.issueNo, 20),
    material: cut(x.part.material, 255),
    stockSuggestion: cut(x.part.stockSuggestion, 300),
    generalTolerance: cut(x.part.generalTolerance, 200),
    notes: lines(x.notes),
    dimensions: resolved.dimensions.slice(0, MAX_DIMENSIONS).map((d, n) => toReadingDimension(d, `D${n + 1}`)),
    warnings: lines([...(row ? [`Size-table drawing: the values of size ${row.size} are used`] : []), ...x.warnings, ...resolved.warnings]),
    readAt: now.toISOString(),
  }
}

/** One dimension row as the engineer sends it (reading.routes.ts) */
export interface DimensionInput {
  ref?: string | null
  balloonNo?: string | null
  dimensionName: string
  featureDescription?: string | null
  dimensionType: string
  nominalValue?: string | null
  toleranceText?: string | null
  limitType?: string | null
  upperLimit?: string | null
  lowerLimit?: string | null
  unit: string
  quantity: number
  isCritical: boolean
  gdtSymbol?: string | null
  datumReference?: string | null
  surfaceFinishRa?: string | null
  measuringInstrument?: string | null
}

/** A change to these works the limits out again; a row the engineer only re-numbered or starred keeps them */
const VALUE_FIELDS = ['dimensionName', 'dimensionType', 'nominalValue', 'toleranceText', 'unit', 'limitType'] as const
const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim()
const refNo = (ref: string | null | undefined) => Number(/^D(\d{1,5})$/.exec(ref ?? '')?.[1] ?? 0)

/**
 * The engineer's rows → the reading's dimensions. Rows keep their ref (D3 stays D3), new rows get the next number.
 * A changed value is worked out again (limits from the tolerance, general tolerance, fits); limits the engineer typed
 * stay when the tolerance gives none.
 */
export function mergeDimensions(before: ReadingDimension[], rows: DimensionInput[], generalTolerance: string | null): { dimensions: ReadingDimension[]; warnings: string[] } {
  const old = new Map(before.map((d) => [d.ref, d]))
  const used = new Set<string>()
  let next = Math.max(0, ...before.map((d) => refNo(d.ref)), ...rows.map((r) => refNo(r.ref)))
  const warnings: string[] = []
  const dimensions = rows.slice(0, MAX_DIMENSIONS).map((r): ReadingDimension => {
    const own = r.ref && refNo(r.ref) && !used.has(r.ref) ? r.ref : null
    const prev = own ? old.get(own) : undefined
    const ref = own ?? `D${++next}`
    used.add(ref)
    const typed = { upper: cut(r.upperLimit, 40), lower: cut(r.lowerLimit, 40) }
    const kept = {
      balloonNo: cut(r.balloonNo, 10), featureDescription: cut(r.featureDescription, 300), quantity: Math.max(1, Math.round(r.quantity)),
      gdtSymbol: cut(r.gdtSymbol, 20), datumReference: cut(r.datumReference, 20), surfaceFinishRa: cut(r.surfaceFinishRa, 20),
    }
    if (prev && VALUE_FIELDS.every((k) => same(prev[k], r[k]))) {
      return {
        ...prev, ...kept, ref, isCritical: r.isCritical,
        upperLimit: r.upperLimit === undefined ? prev.upperLimit : typed.upper,
        lowerLimit: r.lowerLimit === undefined ? prev.lowerLimit : typed.lower,
        measuringInstrument: r.measuringInstrument === undefined ? prev.measuringInstrument : cut(r.measuringInstrument, 200),
      }
    }
    const rowWarnings: string[] = []
    const res = resolveDimension({
      ...kept, dimensionName: r.dimensionName.trim(), dimensionType: r.dimensionType, tableColumn: null,
      nominalValue: cut(r.nominalValue, 100), toleranceText: cut(r.toleranceText, 60), limitType: r.limitType ?? null,
      appliesToSizes: [], featureKind: null, unit: cut(r.unit, 20) ?? 'mm', markedSpecial: r.isCritical, measuringInstrument: null, notes: null,
    }, { row: null, table: null, generalTolerance, gauges: [], warnings: rowWarnings })
    warnings.push(...rowWarnings)
    const computed = res.upperLimit != null || res.lowerLimit != null
    // The instrument the engineer typed stays; one that only came with the old value is suggested again
    const instrument = prev && same(prev.measuringInstrument, r.measuringInstrument) ? null : cut(r.measuringInstrument, 200)
    return {
      ...toReadingDimension(res, ref),
      isCritical: res.isCritical || r.isCritical,
      upperLimit: computed ? cut(res.upperLimit, 40) : typed.upper,
      lowerLimit: computed ? cut(res.lowerLimit, 40) : typed.lower,
      measuringInstrument: instrument ?? cut(res.measuringInstrument, 200),
    }
  })
  return { dimensions, warnings }
}

// ── Database ─────────────────────────────────────────────────────────────────────────────────────────────────────

type RequestRow = typeof chatQuoteRequests.$inferSelect
type FileRow = typeof chatQuoteFiles.$inferSelect
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** AI can read drawings for this company (the AI module and a configured provider — the same test as readDrawing) */
export const aiReady = () => (pipelineEnabled() ? pipelineConfigured() : isAiConfigured())

const isStale = (r: Pick<RequestRow, 'readingStatus' | 'updatedAt'>) => r.readingStatus === 'RUNNING' && Date.now() - new Date(r.updatedAt).getTime() > STALE_MS

const requestRow = async (id: string) => {
  const [r] = await db.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  return r
}

const assertOpen = (r: RequestRow) => {
  if (!OPEN_STATUSES.includes(r.status)) throw new AppError(`This request is ${r.status.toLowerCase()} — its drawing can no longer be changed`, 409)
}

/** Newest first */
const filesOf = (requestId: string) =>
  db.select().from(chatQuoteFiles).where(eq(chatQuoteFiles.requestId, requestId)).orderBy(desc(chatQuoteFiles.createdAt))

/** The drawing to read: the newest one the AI can read, else the newest */
const drawingToRead = (files: FileRow[]) => {
  const d = files.filter((f) => f.kind === 'DRAWING')
  return d.find((f) => isAiReadableDrawing(f.filePath)) ?? d[0] ?? null
}
const modelToMeasure = (files: FileRow[]) => {
  const m = files.filter((f) => f.kind === 'MODEL')
  return m.find((f) => isReadableModel(f.filePath)) ?? m[0] ?? null
}

const materialFor = (r: Pick<RequestRow, 'material'>, reading: ChatQuoteReading | null): GeometryInput['material'] =>
  r.material?.trim() ? { text: r.material.trim(), from: 'request' }
    : reading?.material?.trim() ? { text: reading.material.trim(), from: 'drawing' } : null

const geometryOf = (r: RequestRow, extra: Partial<GeometryInput> = {}) => buildGeometry({
  model: r.geometry?.model ?? null,
  modelNote: r.geometry?.notes.find((n) => n.startsWith('3D model:')) ?? null,
  prev: r.geometry ?? null,
  partType: r.reading?.partType ?? null,
  material: materialFor(r, r.reading ?? null),
  stockText: r.reading?.stockSuggestion ?? null,
  ...extra,
})

/** Works the geometry out again and stores it — never once the drawing is approved (the routing is priced on it) */
const refreshGeometry = async (requestId: string, opts: { readModel?: boolean; drawingSize?: FinishedSize | null; inherited?: GeometryInput['inherited'] } = {}) => {
  let measured: { model: ModelGeometry | null; modelNote: string | null } | null = null
  if (opts.readModel) {
    const file = modelToMeasure(await filesOf(requestId))
    const got = file ? await measureModel(file.filePath, file.fileName) : null
    const model = got?.geometry ?? null
    measured = { model, modelNote: file && !model ? `3D model: ${got?.why ?? `${file.fileName} cannot be measured here`}` : null }
  }
  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r || r.readingStatus === 'APPROVED') return
    const geometry = geometryOf(r, { ...(measured ?? {}), drawingSize: opts.drawingSize ?? null, inherited: opts.inherited ?? null })
    await tx.update(chatQuoteRequests).set({ geometry }).where(eq(chatQuoteRequests.id, requestId))
  })
}

/** Marks the reading RUNNING when it may start (from one of `from`, or a dead RUNNING); false when it may not */
const claim = async (requestId: string, from: StepStatus[]) => {
  const [r] = await db.update(chatQuoteRequests).set({ readingStatus: 'RUNNING', readingError: null, updatedAt: new Date() })
    .where(and(
      eq(chatQuoteRequests.id, requestId), inArray(chatQuoteRequests.status, OPEN_STATUSES),
      or(inArray(chatQuoteRequests.readingStatus, from), and(eq(chatQuoteRequests.readingStatus, 'RUNNING'), lt(chatQuoteRequests.updatedAt, new Date(Date.now() - STALE_MS)))),
    ))
    .returning({ id: chatQuoteRequests.id })
  return !!r
}

const finishReading = (requestId: string, reading: ChatQuoteReading) =>
  db.update(chatQuoteRequests).set({ readingStatus: 'DONE', reading, readingError: null, updatedAt: new Date() })
    .where(and(eq(chatQuoteRequests.id, requestId), eq(chatQuoteRequests.readingStatus, 'RUNNING')))

const failReading = (requestId: string, message: string) =>
  db.update(chatQuoteRequests).set({ readingStatus: 'FAILED', readingError: message.slice(0, 1000), updatedAt: new Date() })
    .where(and(eq(chatQuoteRequests.id, requestId), eq(chatQuoteRequests.readingStatus, 'RUNNING')))

/** An earlier request (this company) with the same drawing file and a reading — the engineer-approved one first */
const reuseSource = async (requestId: string, files: FileRow[]) => {
  const shas = [...new Set(files.filter((f) => f.kind === 'DRAWING').map((f) => f.sha256))]
  if (!shas.length) return null
  const [s] = await db.select({ requestNo: chatQuoteRequests.requestNo, reading: chatQuoteRequests.reading, geometry: chatQuoteRequests.geometry })
    .from(chatQuoteFiles).innerJoin(chatQuoteRequests, eq(chatQuoteFiles.requestId, chatQuoteRequests.id))
    .where(and(
      inArray(chatQuoteFiles.sha256, shas), eq(chatQuoteFiles.kind, 'DRAWING'), ne(chatQuoteFiles.requestId, requestId),
      inArray(chatQuoteRequests.readingStatus, ['DONE', 'APPROVED']), isNotNull(chatQuoteRequests.reading),
    ))
    .orderBy(sql`case when ${chatQuoteRequests.readingStatus} = 'APPROVED' then 0 else 1 end`, desc(chatQuoteRequests.updatedAt))
    .limit(1)
  return s?.reading ? { requestNo: s.requestNo, reading: s.reading, stock: s.geometry?.stock ?? null } : null
}

/** Copies an earlier reading of the same drawing (no AI); false when the reading may not start now */
const reuseInto = async (requestId: string, src: NonNullable<Awaited<ReturnType<typeof reuseSource>>>, from: StepStatus[]) => {
  if (!(await claim(requestId, from))) return false
  await finishReading(requestId, { ...src.reading, source: 'REUSED', reusedFrom: src.requestNo, readAt: new Date().toISOString() })
  await refreshGeometry(requestId, { readModel: true, inherited: src.stock ? { stock: src.stock, from: src.requestNo } : null })
    .catch((err: unknown) => console.error(`[chat-quotes] geometry of ${requestId} failed:`, err))
  return true
}

/** The 3D model's measurements as supporting data for the AI (the drawing stays authoritative) */
const modelSupport = async (r: RequestRow) => {
  let model = r.geometry?.model ?? null
  if (!model) {
    const file = modelToMeasure(await filesOf(r.id))
    model = file ? await readModelGeometry(file.filePath) : null
  }
  return model ? modelSummaryText(model) : null
}

/** Reads the claimed drawing with AI and stores the reading (FAILED with a plain message when it fails, then throws) */
const readWithAi = async (requestId: string, file: FileRow, checkBudget: boolean) => {
  let reading: ChatQuoteReading
  let drawingSize: FinishedSize | null
  try {
    if (checkBudget) await assertAiBudget()
    const r = await requestRow(requestId)
    const { result } = await readDrawing(file.filePath, await modelSupport(r))
    reading = readingFromExtraction(result, { partNo: r.partNo, partName: r.partName })
    drawingSize = finishedFromDrawing(result.part)
    await finishReading(requestId, reading)
  } catch (err) {
    await failReading(requestId, userFacingAiError(err).message).catch((e: unknown) => console.error(`[chat-quotes] could not mark ${requestId} failed:`, e))
    throw err
  }
  await refreshGeometry(requestId, { readModel: true, drawingSize })
    .catch((err: unknown) => console.error(`[chat-quotes] geometry of ${requestId} failed:`, err))
  return { dimensions: reading.dimensions.length }
}

export const readingView = (r: RequestRow) => ({
  id: r.id, readingStatus: r.readingStatus as StepStatus, reading: r.reading, readingError: r.readingError,
  drawingApprovedAt: r.drawingApprovedAt, drawingApprovedBy: r.drawingApprovedBy, geometry: r.geometry, planStatus: r.planStatus as StepStatus,
})

// ── Screens ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the reading card needs besides the request: can AI read, which files, is a reading stuck, reusable? */
export const readingInfo = async (requestId: string) => {
  const r = await requestRow(requestId)
  const files = await filesOf(requestId)
  const drawing = drawingToRead(files)
  const model = modelToMeasure(files)
  const src = drawing && (r.readingStatus === 'NONE' || r.readingStatus === 'FAILED') ? await reuseSource(requestId, files) : null
  return {
    aiReady: aiReady(),
    drawing: drawing ? { id: drawing.id, fileName: drawing.fileName, readable: isAiReadableDrawing(drawing.filePath) } : null,
    model: model ? { id: model.id, fileName: model.fileName, readable: isReadableModel(model.filePath) } : null,
    stale: isStale(r),
    reusableFrom: src?.requestNo ?? null,
  }
}

/**
 * Read drawing (by hand): an earlier reading of the same file is copied (no AI) unless `fresh`; else an AI job —
 * the answer is the job to poll. The AI module is checked here (aiReady → aiModuleOn), not on the route, so that a
 * company without AI can still reuse a reading.
 */
export const startReading = async (requestId: string, userId: string, fresh: boolean) => {
  const r = await requestRow(requestId)
  assertOpen(r)
  if (r.readingStatus === 'APPROVED') throw new AppError('The drawing is approved. Re-open it first to read it again.', 409)
  if (r.readingStatus === 'RUNNING' && !isStale(r)) throw new AppError('The drawing is being read — wait for it to finish.', 409)
  const files = await filesOf(requestId)
  const file = drawingToRead(files)
  if (!file) throw new AppError('No drawing has arrived for this request. Ask for it in chat, or enter the dimensions by hand (Edit).', 409)
  if (!fresh && r.readingStatus !== 'DONE') {
    const src = await reuseSource(requestId, files)
    if (src && (await reuseInto(requestId, src, ['NONE', 'FAILED']))) return { jobId: null, kind: READING_JOB, status: 'done', reusedFrom: src.requestNo }
  }
  if (!aiReady()) throw new AppError('AI drawing reading is not set up for your company. Enter the dimensions by hand (Edit).', 409)
  if (!isAiReadableDrawing(file.filePath)) {
    throw new AppError(`The AI reads PDF and image drawings (PNG, JPG). ${file.fileName} is not one: ask the requester for a PDF, or enter the dimensions by hand.`, 400)
  }
  // A used-up AI budget is said now, before the reading is marked as running
  await assertAiBudget()
  if (!(await claim(requestId, ['NONE', 'FAILED', 'DONE']))) throw new AppError('The drawing is being read — wait for it to finish.', 409)
  try {
    return { ...startAiJob(READING_JOB, userId, () => readWithAi(requestId, file, false), { ref: quoteRef(requestId) }), reusedFrom: null }
  } catch (err) {
    // Refused by the AI limits: the reading goes back to what it was
    await db.update(chatQuoteRequests).set({ readingStatus: r.readingStatus === 'RUNNING' ? 'FAILED' : r.readingStatus, readingError: r.readingError, updatedAt: new Date() })
      .where(and(eq(chatQuoteRequests.id, requestId), eq(chatQuoteRequests.readingStatus, 'RUNNING')))
    throw err
  }
}

export interface ReadingInput {
  partType: string | null
  partDescription: string | null
  drawingNo: string | null
  drawingRevision: string | null
  material: string | null
  stockSuggestion: string | null
  generalTolerance: string | null
  notes?: string[]
  warnings?: string[]
  dimensions: DimensionInput[]
  /** undefined = unchanged, null = worked out automatically again */
  stock?: Stock | null
  densityGcc?: number | null
}

/** The engineer's corrections (a request without a reading gets one typed by hand: source MANUAL) */
export const saveCorrections = async (requestId: string, userId: string, input: ReadingInput, ip?: string | null) => {
  return db.transaction(async (tx: Tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    assertOpen(r)
    if (r.readingStatus === 'APPROVED') throw new AppError('The drawing is approved. Re-open it to make changes.', 409)
    if (r.readingStatus === 'RUNNING' && !isStale(r)) throw new AppError('The drawing is being read — wait for it to finish, then correct it.', 409)
    const before = r.reading ?? null
    const { dimensions, warnings } = mergeDimensions(before?.dimensions ?? [], input.dimensions, input.generalTolerance)
    const reading: ChatQuoteReading = {
      source: before?.source ?? 'MANUAL',
      reusedFrom: before?.reusedFrom ?? null,
      partType: input.partType,
      partDescription: input.partDescription,
      drawingNo: input.drawingNo,
      drawingRevision: input.drawingRevision,
      material: input.material,
      stockSuggestion: input.stockSuggestion,
      generalTolerance: input.generalTolerance,
      notes: input.notes ? lines(input.notes) : before?.notes ?? [],
      dimensions,
      warnings: input.warnings ? lines(input.warnings) : before?.warnings ?? [],
      readAt: before?.readAt ?? new Date().toISOString(),
    }
    const geometry = geometryOf({ ...r, reading }, { typed: { stock: input.stock, densityGcc: input.densityGcc } })
    const [saved] = await tx.update(chatQuoteRequests).set({ reading, geometry, readingStatus: 'DONE', readingError: null, updatedAt: new Date() })
      .where(eq(chatQuoteRequests.id, requestId)).returning()
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_READING_EDITED', entityType: 'chat_quote_request', entityId: requestId, ipAddress: ip,
      oldValues: { dimensions: before?.dimensions.length ?? 0, stock: r.geometry?.stock ?? null, inputWeightKg: r.geometry?.inputWeightKg ?? null },
      newValues: { dimensions: dimensions.length, stock: geometry.stock, inputWeightKg: geometry.inputWeightKg },
    })
    return { ...readingView(saved), warnings }
  })
}

/**
 * Approve drawing: the reading and the stock are what the routing is planned and priced on. `userId` null = approved
 * by itself (the automatic chain, approveByItself); the routing is then drafted, approved and sent by itself too.
 */
export const approveDrawing = async (requestId: string, userId: string | null, ip?: string | null) => {
  const out = await db.transaction(async (tx: Tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    assertOpen(r)
    if (r.readingStatus === 'APPROVED') return { row: r, approved: false }
    if (r.readingStatus !== 'DONE' || !r.reading) throw new AppError('Read the drawing, or enter its dimensions by hand (Edit), before approving it.', 409)
    if (!r.reading.dimensions.length && !r.geometry?.model) throw new AppError('Add the dimensions first (Edit → Add dimension), then approve the drawing.', 409)
    // A new request is now being worked on (as Make quote does): the requester sees "Being priced"
    const status = r.status === 'RECEIVED' ? 'IN_PROGRESS' : r.status
    const [row] = await tx.update(chatQuoteRequests).set({ readingStatus: 'APPROVED', drawingApprovedAt: new Date(), drawingApprovedBy: userId, status, updatedAt: new Date() })
      .where(eq(chatQuoteRequests.id, requestId)).returning()
    if (status !== r.status) await tx.insert(chatQuoteEvents).values(statusEvent(requestId, status, userId))
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_DRAWING_APPROVED', entityType: 'chat_quote_request', entityId: requestId, ipAddress: ip,
      newValues: { source: r.reading.source, dimensions: r.reading.dimensions.length, stock: r.geometry?.stock ?? null, inputWeightKg: r.geometry?.inputWeightKg ?? null, automatic: !userId },
    })
    return { row, approved: true }
  })
  // The routing is drafted in the background (planning.ts); its own failures are its own to show
  if (out.approved) {
    kickOutbox()
    void Promise.resolve().then(() => startPlanning(requestId, userId))
      .catch((err: unknown) => console.error(`[chat-quotes] starting the routing of ${requestId} failed:`, err))
  }
  return { ...readingView(out.row), approved: out.approved }
}

/** Re-open drawing: undo the approval while the routing is not approved */
export const reopenDrawing = async (requestId: string, userId: string, ip?: string | null) => {
  return db.transaction(async (tx: Tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    assertOpen(r)
    if (r.readingStatus !== 'APPROVED') throw new AppError('The drawing is not approved.', 409)
    if (r.planStatus === 'APPROVED') throw new AppError('The routing is approved. Re-open the routing first, then the drawing.', 409)
    // A routing still being drafted from the old drawing is dropped (its result is stored only while RUNNING);
    // approving the drawing again drafts a new one
    const planStatus = r.planStatus === 'RUNNING' ? 'NONE' : r.planStatus
    const [row] = await tx.update(chatQuoteRequests).set({ readingStatus: 'DONE', drawingApprovedAt: null, drawingApprovedBy: null, planStatus, updatedAt: new Date() })
      .where(eq(chatQuoteRequests.id, requestId)).returning()
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_DRAWING_REOPENED', entityType: 'chat_quote_request', entityId: requestId, ipAddress: ip,
      oldValues: { drawingApprovedAt: r.drawingApprovedAt, drawingApprovedBy: r.drawingApprovedBy },
    })
    return readingView(row)
  })
}

// ── By itself, when a file arrives ───────────────────────────────────────────────────────────────────────────────

/**
 * Only people the company admin gave the Quotations right send requests, so the whole chain runs by itself: a drawing
 * read (or reused) by itself is approved by itself when it can be planned — it has dimensions or a 3D model — and the
 * routing is then drafted, approved and the quotation sent by itself (planning.ts). What cannot be approved by itself
 * (no dimensions read, a closed request, someone re-opened it meanwhile) waits on the request page for the engineer.
 * A reading the engineer starts by hand (Read again) is not approved by itself: the engineer checks it.
 */
export const canApproveByItself = (r: { reading: ChatQuoteReading | null; geometry: ChatQuoteGeometry | null }) =>
  !!r.reading && (r.reading.dimensions.length > 0 || !!r.geometry?.model)

export const approveByItself = async (requestId: string) => {
  const r = await requestRow(requestId)
  if (r.readingStatus !== 'DONE' || !canApproveByItself(r)) {
    console.log(`[chat-quotes] ${r.requestNo}: the drawing waits for the engineer (${r.readingStatus === 'DONE' ? 'no dimensions read' : r.readingStatus})`)
    return
  }
  try {
    await approveDrawing(requestId, null)
  } catch (err) {
    console.log(`[chat-quotes] ${r.requestNo}: the drawing waits for the engineer — ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** A drawing arrived: reuse an earlier reading of it, else read it with AI (billed to the request), then go on by itself. Never throws. */
const readByItself = async (requestId: string) => {
  try {
    const r = await requestRow(requestId)
    if (!OPEN_STATUSES.includes(r.status) || !(r.readingStatus === 'NONE' || r.readingStatus === 'FAILED' || isStale(r))) return
    const files = await filesOf(requestId)
    const file = drawingToRead(files)
    if (!file) return
    const src = await reuseSource(requestId, files)
    if (src) {
      if (await reuseInto(requestId, src, ['NONE', 'FAILED'])) await approveByItself(requestId)
      return
    }
    if (!aiReady() || !isAiReadableDrawing(file.filePath)) return
    if (!(await claim(requestId, ['NONE', 'FAILED']))) return
    await aiContext.run({ userId: null, kind: READING_JOB, ref: quoteRef(requestId) }, () => readWithAi(requestId, file, true))
    await approveByItself(requestId)
  } catch (err) {
    console.error(`[chat-quotes] reading the drawing of ${requestId} failed:`, err)
  }
}

/** A 3D model arrived: stock and weights from it. Never throws. */
const measureByItself = async (requestId: string) => {
  try {
    await refreshGeometry(requestId, { readModel: true })
  } catch (err) {
    console.error(`[chat-quotes] measuring the 3D model of ${requestId} failed:`, err)
  }
}

/** A file of the request has arrived (receiveUpload, inside its company). Starts what can start by itself. Never throws. */
export const onFileArrived = (requestId: string, kind: FileKind): void => {
  if (kind === 'DRAWING') void readByItself(requestId)
  else if (kind === 'MODEL') void measureByItself(requestId)
}
