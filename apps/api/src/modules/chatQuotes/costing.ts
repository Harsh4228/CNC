// Step 4 — the money of a chat quote routing, as pure functions (no database): tool and insert cost per piece, the
// material on the FULL input weight (shop rule: scrap is never subtracted), the cheapest capable machine, step totals,
// the quote part's steps made from the plan, and what keeps a quotation from going out by itself (step 5).
// planning.ts loads the data and calls these; tests/chatQuotesPlanning.test.ts checks them with real numbers.
import { toolLineCost } from '@/modules/sales/toolLineCost'
import type { QuickQuoteInput, QuickStepInput } from '@/modules/sales/quickQuotes'
import { marketTool } from './marketPrices'
import type { ChatQuotePlan, PlanStep, PlanTool, PriceSource } from './types'

export const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
export const r4 = (v: number) => Math.round((v + Number.EPSILON) * 10_000) / 10_000
const positive = (v: number | null | undefined): number | null => (v !== null && v !== undefined && Number.isFinite(v) && v > 0 ? v : null)

// ── Tools and inserts ────────────────────────────────────────────────────────────────────────────────────────────

/** A solid tool: price ÷ the parts one tool makes × tools used. Null when the price or the life is missing. */
export const toolCostPerPiece = (price: number | null, lifePieces: number | null, quantity = 1): number | null => {
  const p = positive(price), life = positive(lifePieces)
  return p === null || life === null ? null : r4(p * Math.max(quantity, 1) / life)
}

/** An insert: price ÷ cutting edges ÷ parts one edge makes × inserts used. Null when a number is missing. */
export const insertCostPerPiece = (price: number | null, edges: number | null, piecesPerEdge: number | null, quantity = 1): number | null => {
  const p = positive(price), e = positive(edges), ppe = positive(piecesPerEdge)
  return p === null || e === null || ppe === null ? null : r4(p * Math.max(quantity, 1) / e / ppe)
}

/**
 * Cost per piece of one plan tool line — the same rule as the item routing (sales/toolLineCost.ts): the insert by its
 * edges, a wearing tool by its life; a line with both pays both; a holder (no tool price) is never charged.
 * `missing` says what keeps it from being costed in full.
 */
export const planToolCost = (t: Pick<PlanTool, 'quantity' | 'toolPrice' | 'lifePieces' | 'insertPrice' | 'insertEdges' | 'piecesPerEdge'>) => {
  const insert = t.insertPrice !== null && t.insertPrice !== undefined
  const line = toolLineCost({
    quantity: t.quantity,
    stepLife: insert ? t.piecesPerEdge : t.lifePieces,
    typedCostPerPiece: null,
    toolPrice: t.toolPrice,
    toolLife: t.lifePieces,
    toolWears: t.toolPrice !== null && t.toolPrice !== undefined,
    insert: insert ? { price: t.insertPrice, edges: t.insertEdges ?? 1, piecesPerEdge: t.piecesPerEdge, perTool: 1 } : null,
  })
  return { costPerPiece: line.costPerPiece, missing: line.missing }
}

/** The shop's tool master entry the AI named (only what pricing needs) */
export interface MasterTool {
  code: string
  /** Price of one tool (tools.costPerUnit); null or 0 = no price */
  price: number | null
  /** Parts one tool makes (only a life kept in pieces counts) */
  lifePieces: number | null
  /** false = holder / boring bar / chuck: not charged per piece */
  wears: boolean
  /** Inserts the tool holds at once (face mill = 6); null = 1 */
  insertPockets: number | null
}
/** The shop's insert master entry the AI named */
export interface MasterInsert {
  code: string
  grade: string | null
  /** cutting_inserts.pricePerInsert; 0 = no price */
  price: number | null
  edges: number
  piecesPerEdge: number | null
}

/** One tool line as the AI planned it (services/ai/process.ts PlannedTool) */
export interface PlannedToolLine {
  name: string
  toolType: string
  specification: string | null
  insertGrade: string | null
  quantity: number
  /** With an insert: parts one edge makes; without: parts one tool makes */
  expectedLifePieces: number | null
}

/**
 * A planned tool line priced: from the shop's tool / insert master when it has a price, else from the built-in market
 * list (MARKET). Never blocks: an unknown tool gets its type's market price.
 */
export function pricePlanTool(p: PlannedToolLine, tool: MasterTool | null, insert: MasterInsert | null): PlanTool {
  const market = marketTool({ toolType: p.toolType, name: p.name, specification: p.specification })
  const aiLife = positive(p.expectedLifePieces)
  const qty = Math.max(1, Math.floor(p.quantity || 1))
  const base = {
    name: p.name, toolType: p.toolType, specification: p.specification,
    toolCode: tool?.code ?? null, insertCode: insert?.code ?? null, insertGrade: p.insertGrade ?? insert?.grade ?? null,
  }
  let line: Omit<PlanTool, keyof typeof base | 'costPerPiece'>

  if (insert || market.isInsert) {
    // The insert is what wears; the holder is not charged (a wearing master tool with a price that carries an insert pays both)
    const masterInsertPrice = insert ? positive(insert.price) : null
    // An insert from the master without a price: priced by its ISO family (written in its code / the tool's name), else like a CNMG
    const im = market.isInsert ? market : marketTool({ toolType: 'TURNING_INSERT', name: `${insert?.code ?? ''} ${p.name}`, specification: p.specification })
    const toolPrice = tool?.wears ? positive(tool.price) : null
    const pockets = positive(tool?.insertPockets) ?? (market.isInsert ? market.insertsPerTool : 1)
    line = {
      quantity: qty * Math.max(1, Math.round(pockets)),
      toolPrice, lifePieces: toolPrice !== null ? positive(tool?.lifePieces) : null,
      insertPrice: masterInsertPrice ?? im.insertPrice,
      insertEdges: positive(insert?.edges) ?? im.insertEdges ?? 1,
      piecesPerEdge: aiLife ?? positive(insert?.piecesPerEdge) ?? im.piecesPerEdge,
      priceSource: masterInsertPrice !== null ? 'MASTER' : 'MARKET',
    }
  } else if (tool && !tool.wears) {
    // A holder / chuck from the master with nothing that wears: not charged
    line = { quantity: qty, toolPrice: null, lifePieces: null, insertPrice: null, insertEdges: null, piecesPerEdge: null, priceSource: 'MASTER' }
  } else {
    const masterPrice = tool ? positive(tool.price) : null
    line = {
      quantity: qty,
      toolPrice: masterPrice ?? market.toolPrice,
      lifePieces: aiLife ?? positive(tool?.lifePieces) ?? market.lifePieces,
      insertPrice: null, insertEdges: null, piecesPerEdge: null,
      priceSource: masterPrice !== null ? 'MASTER' : 'MARKET',
    }
  }
  const t = { ...base, ...line }
  return { ...t, costPerPiece: planToolCost(t).costPerPiece }
}

/** Sum of a step's tool lines, ₹ per piece */
export const stepToolCost = (tools: Pick<PlanTool, 'costPerPiece'>[]) => r4(tools.reduce((s, t) => s + (Number(t.costPerPiece) || 0), 0))

// ── Material ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Material of one piece: the FULL input (stock) weight × ₹/kg (shop rule — scrap is shop income, never subtracted) */
export const materialCostPerPiece = (inputWeightKg: number | null, ratePerKg: number | null): number | null => {
  const w = positive(inputWeightKg), r = positive(ratePerKg)
  return w === null || r === null ? null : r2(w * r)
}

// ── Machines ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MachineOption {
  id: string
  code: string
  /** ₹ per productive hour (getMachineTypeRates); 0 = no rate yet */
  rate: number
  /** Largest turning Ø, when the machine has one */
  maxTurningDiaMm: number | null
}

/**
 * The cheapest machine of a type that can take the stock: a machine with a turning Ø smaller than round stock cannot.
 * Among those with an hour rate the cheapest (then by code); none rated: the first by code (its type rate prices it);
 * none capable: null (the step stays on the type and is priced at the type rate).
 */
export function cheapestMachine(options: MachineOption[], stockDiaMm: number | null): MachineOption | null {
  const capable = options.filter(m => !(stockDiaMm && m.maxTurningDiaMm && m.maxTurningDiaMm < stockDiaMm))
  const byCode = [...capable].sort((a, b) => a.code.localeCompare(b.code))
  const rated = byCode.filter(m => m.rate > 0).sort((a, b) => a.rate - b.rate)
  return rated[0] ?? byCode[0] ?? null
}

// ── The plan ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The plan with every tool, step and the material re-costed from its numbers (after the engineer's edits) */
export function recost(plan: ChatQuotePlan): ChatQuotePlan {
  const steps = plan.steps.map((s): PlanStep => {
    const tools = s.tools.map(t => ({ ...t, costPerPiece: planToolCost(t).costPerPiece }))
    return { ...s, tools, toolCostPerPiece: stepToolCost(tools) }
  })
  return { ...plan, steps, material: { ...plan.material, costPerPiece: planMaterialCost(plan.material) } }
}

/** The material ₹ per piece of a plan: nothing for job work (the customer supplies it), else full weight × ₹/kg */
export const planMaterialCost = (m: Pick<ChatQuotePlan['material'], 'inputWeightKg' | 'ratePerKg' | 'suppliedByCustomer'>): number | null =>
  m.suppliedByCustomer ? 0 : materialCostPerPiece(m.inputWeightKg, m.ratePerKg)

/** "Tools: CNMG 120408 (market), Ø8 drill" — the step's other-cost note on the quote part (255 characters at most) */
export function toolsNote(tools: Pick<PlanTool, 'name' | 'priceSource'>[]): string | null {
  if (!tools.length) return null
  const text = `Tools: ${tools.map(t => `${t.name.trim()}${t.priceSource === 'MARKET' ? ' (market)' : ''}`).join(', ')}`
  return text.length > 255 ? `${text.slice(0, 254)}…` : text
}

/** A step done by hand (no machine): its time goes at the labour rate */
export const isHandStep = (s: Pick<PlanStep, 'operationType' | 'machineType'>) =>
  ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY'].includes(s.operationType) || ['INSPECTION', 'OTHER'].includes(s.machineType)

export const pieceMinutes = (s: Pick<PlanStep, 'cycleMin' | 'loadMin' | 'unloadMin'>) => (s.cycleMin || 0) + (s.loadMin || 0) + (s.unloadMin || 0)

/**
 * The quote part's steps from the plan (sales/quickQuotes.ts prices them exactly as a hand-made Quick Quote):
 *   on a machine — its time × the machine's rate (priceQuote);
 *   on a type with no machine — the time × the type rate, written as the step's machine price (a quote step keeps
 *     no type), so the quote part shows the same price as the routing;
 *   outside work — no shop time, the vendor's price in other cost;
 *   tools — their ₹ per piece added to the step's other cost, named in its note.
 */
export function quoteStepsFromPlan(plan: ChatQuotePlan, typeRates: { machineType: string; rate: number | null }[]): QuickStepInput[] {
  return plan.steps.map(s => {
    const typeRate = positive(typeRates.find(t => t.machineType === s.machineType)?.rate)
    const onType = !s.isExternal && !s.machineId && typeRate !== null && !isHandStep(s)
    return {
      name: s.name.trim().slice(0, 255) || `Step ${s.sequence}`,
      machineId: s.isExternal ? null : s.machineId,
      setupMin: s.isExternal ? 0 : s.setupMin,
      cycleMin: s.isExternal ? 0 : s.cycleMin,
      loadMin: s.isExternal ? 0 : s.loadMin,
      unloadMin: s.isExternal ? 0 : s.unloadMin,
      otherCost: r2(s.toolCostPerPiece + (s.otherCost || 0)),
      otherCostNote: s.isExternal ? (s.note?.slice(0, 255) ?? 'Outside work') : toolsNote(s.tools),
      machinePrice: s.isExternal ? 0 : onType ? r2(pieceMinutes(s) * typeRate! / 60) : null,
    }
  })
}

/** The quote part as it is now (sales/quickQuotes.ts getQuickQuote) — what Approve routing keeps */
export interface QuoteHead {
  leadName: string; customerId: string | null; contactName: string | null; contactPhone: string | null; contactEmail: string | null
  leadAddress: string | null; itemName: string; partNo: string | null; drawingNo: string | null; material: string | null; qty: number
  materialCostPerPiece: unknown; otherCostPerPiece: unknown; otherCostNote: string | null
  perPieceCharges: { name: string; amount: number }[]; oneTimeCharges: { name: string; amount: number }[]
  marginPct: unknown; gstPct: unknown; validityDays: number | null; notes: string | null; status: string
}

/**
 * The quote part after Approve routing: its material per piece and its steps come from the plan; everything else the
 * engineer set on it (customer, margin, charges, GST, validity, notes, status) stays as it is. A plan without a
 * material price keeps the quote part's own material cost (typed there by hand).
 */
export function quoteInputFromPlan(q: QuoteHead, plan: ChatQuotePlan, typeRates: { machineType: string; rate: number | null }[], drawingNo: string | null): QuickQuoteInput {
  const num = (v: unknown) => Number(v ?? 0) || 0
  return {
    leadName: q.leadName, customerId: q.customerId, contactName: q.contactName, contactPhone: q.contactPhone, contactEmail: q.contactEmail,
    leadAddress: q.leadAddress, itemName: q.itemName, partNo: q.partNo, drawingNo: q.drawingNo || drawingNo?.slice(0, 100) || null,
    material: q.material || plan.material.name?.slice(0, 255) || null, qty: q.qty,
    materialCostPerPiece: plan.material.costPerPiece ?? num(q.materialCostPerPiece),
    otherCostPerPiece: num(q.otherCostPerPiece), otherCostNote: q.otherCostNote,
    perPieceCharges: q.perPieceCharges, oneTimeCharges: q.oneTimeCharges,
    marginPct: num(q.marginPct), gstPct: num(q.gstPct), validityDays: q.validityDays, notes: q.notes,
    status: (['DRAFT', 'SENT', 'WON', 'LOST'] as const).find(s => s === q.status),
    steps: quoteStepsFromPlan(plan, typeRates),
  }
}

const stepLabel = (s: Pick<PlanStep, 'sequence' | 'name'>) => `Step ${s.sequence} ${s.name}`.trim()

/**
 * What in the plan is not priced (these keep the quotation from going out by itself; the engineer can still send):
 * material without ₹/kg or weight, a tool line missing a number, outside work without a price, machine time on a type
 * with no machine and no hour rate.
 */
export function planGaps(plan: ChatQuotePlan, typeRates: { machineType: string; rate: number | null }[], materialOnQuote = 0): string[] {
  const gaps: string[] = []
  const m = plan.material
  // No material price in the plan, but typed on the quote part by hand: that one is used. Job work: no material to price.
  if (!m.suppliedByCustomer && m.costPerPiece === null && !(materialOnQuote > 0)) {
    if (!positive(m.ratePerKg)) gaps.push(`Material${m.name ? ` ${m.name}` : ''} has no ₹/kg — type it`)
    if (!positive(m.inputWeightKg)) gaps.push('The input weight of one piece is not known — type it (kg)')
  }
  for (const s of plan.steps) {
    if (s.isExternal) {
      if (!((s.otherCost || 0) > 0)) gaps.push(`${stepLabel(s)}: outside work has no price — type the vendor's ₹ per piece`)
      continue
    }
    for (const t of s.tools) {
      const { missing } = planToolCost(t)
      if (missing.length) gaps.push(`${stepLabel(s)}: ${t.name} has ${missing.join(', ')}`)
    }
    if (!s.machineId && pieceMinutes(s) > 0 && !isHandStep(s) && !positive(typeRates.find(t => t.machineType === s.machineType)?.rate)) {
      gaps.push(`${stepLabel(s)}: no ${s.machineType} machine and no ${s.machineType} hour rate — its time is not priced`)
    }
  }
  return gaps
}

/** Why an approved routing would NOT send the quotation by itself (empty = it sends) */
export function sendBlockers(x: {
  requestOpen: boolean; connected: boolean; drawingApproved: boolean
  /** NEED_INFO: the shop asked a question in chat — nothing goes out by itself until the requester answers */
  waitingForAnswer?: boolean
  price: number; quoteWarnings: string[]; gaps: string[]
}): string[] {
  const out: string[] = []
  if (!x.requestOpen) out.push('The request is closed')
  if (x.waitingForAnswer) out.push("Waiting for the requester's answer to your question in chat")
  if (!x.drawingApproved) out.push('The drawing is not approved yet')
  if (!x.connected) out.push('CellMate is not connected (Admin → CellMate)')
  if (!(x.price > 0)) out.push('The quote has no price yet')
  out.push(...x.quoteWarnings, ...x.gaps)
  return out
}

/** The price source after an edit: a changed price is the engineer's own */
export const editedSource = (before: PriceSource, priceChanged: boolean): PriceSource => (priceChanged ? 'TYPED' : before)
