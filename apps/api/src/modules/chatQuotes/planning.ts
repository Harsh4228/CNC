// Step 4 + 5 — the routing of a chat quote request with tools, inserts and market prices, the best quote, and the
// automatic send once the drawing and the routing are approved and nothing is unpriced (docs/chat-quotes.md).
//
//   Approve drawing (reading.ts) → startPlanning: the AI drafts the routing from the approved reading, the drawing
//   file and the 3D model's stock (planProcess, as Engineering does) in the background — planStatus RUNNING → DONE /
//   FAILED (a RUNNING older than 15 minutes counts as failed). Every AI call is billed to the request (quoteRef).
//   Pricing (costing.ts): each step on the cheapest capable machine of its type, tools by life / inserts by edges from
//   the shop's masters, else the market list (marketPrices.ts); material on the FULL input weight × ₹/kg (the shop's
//   own material, else market). The engineer edits any number (TYPED).
//   Approve routing → the quote part (Quick Quote) gets the plan's material and steps — priced by quickQuotes.ts
//   exactly as a hand-made Quick Quote — and, when nothing is missing, the quotation is sent to the chat by itself.
//   Re-open routing undoes the approval; approving again after a send sends the next revision.
import fs from 'fs'
import { and, asc, desc, eq, inArray, isNull, lt, ne, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatQuoteFiles, chatQuoteRequests, cuttingInserts, machines, materials, operations, tools, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { isAiConfigured, isAiReadableDrawing, planProcess, type ProcessPlanResult } from '@/services/ai.service'
import { aiContext, assertAiBudget } from '@/services/aiMetering'
import { startAiJob, userFacingAiError } from '@/services/aiJobs'
import { modelSummaryText } from '@/services/model3d'
import { listMachineTypes } from '@/modules/master/machineTypes'
import { getMachineTypeRates, type MachineTypeRate } from '@/modules/master/machineRates'
import { isKg } from '@/modules/master/itemScrap'
import { getQuickQuote, priceQuote, quickQuoteDefaults, saveQuickQuote } from '@/modules/sales/quickQuotes'
import { machineForAi, machineInfoColumns } from '@/modules/engineering/flow/shared'
import { previousPlanText } from '@/modules/engineering/flow/planning'
import { activePeer } from './chatLink.service'
import { getRequest, makeQuote, sendQuote } from './chatQuotes.service'
import { quoteRef } from './billing'
import {
  cheapestMachine, editedSource, isHandStep, pieceMinutes, planGaps, planMaterialCost, pricePlanTool, quoteInputFromPlan,
  quoteStepsFromPlan, r2, r4, recost, sendBlockers, stepToolCost, type MasterInsert, type MasterTool,
} from './costing'
import { marketMaterial } from './marketPrices'
import { densityOf } from './materials'
import { estimateInputWeight, marketHourRate, marketOutside, materialCandidates, stockLabel, FALLBACK_MATERIAL } from './estimates'
import { isJobWork, type ChatQuoteGeometry, type ChatQuotePlan, type PlanStep, type PriceSource, type StepStatus } from './types'

const OPEN = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']
/** A draft still RUNNING after this long has died (server restart, lost AI call): it counts as failed */
export const PLAN_STALE_MS = 15 * 60_000
const AI_KIND = 'chat-quote-routing'
const STOPPED = 'The routing draft stopped (no answer in 15 minutes). Press Re-plan.'

type RequestRow = typeof chatQuoteRequests.$inferSelect

const requestRow = async (id: string) => {
  const [r] = await db.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, id)).limit(1)
  if (!r) throw new AppError('Quote request not found', 404)
  return r
}

/** The status as the screen should see it: a RUNNING that has gone quiet for 15 minutes is FAILED */
export const effectivePlanStatus = (r: Pick<RequestRow, 'planStatus' | 'updatedAt'>, now = Date.now()): StepStatus =>
  r.planStatus === 'RUNNING' && now - new Date(r.updatedAt).getTime() > PLAN_STALE_MS ? 'FAILED' : r.planStatus as StepStatus

/**
 * The shop's machine type rates for pricing a chat quotation. A type with no machine and no rate — or a type the shop
 * does not list — takes a typical market rate (estimates.ts), so no step goes unpriced and the quotation goes out by
 * itself; the routing names it as an estimate.
 */
const quoteRates = async (plan: ChatQuotePlan | null): Promise<MachineTypeRate[]> => {
  const rates = (await getMachineTypeRates()).map(t => (t.rate && t.rate > 0 ? t : { ...t, rate: marketHourRate(t.machineType) }))
  for (const s of plan?.steps ?? []) {
    if (!rates.some(t => t.machineType === s.machineType)) {
      rates.push({ machineType: s.machineType, name: s.machineType, rate: marketHourRate(s.machineType), source: 'NONE', averageRate: null, fixedRate: null, setupRate: null, machineCount: 0, unratedCount: 0, machines: [] } as unknown as MachineTypeRate)
    }
  }
  return rates
}

const markFailed = (id: string, message: string) =>
  db.update(chatQuoteRequests).set({ planStatus: 'FAILED', planError: message.slice(0, 1000), updatedAt: new Date() })
    .where(and(eq(chatQuoteRequests.id, id), ne(chatQuoteRequests.planStatus, 'APPROVED')))

// ── Drafting (AI) ────────────────────────────────────────────────────────────────────────────────────────────────

const stockText = (g: ChatQuoteGeometry | null) => {
  const s = g?.stock
  if (!s) return null
  return s.shape === 'ROUND' ? `Ø${s.diaMm} × ${s.lengthMm} mm round bar` : `${s.lengthMm} × ${s.widthMm} × ${s.heightMm} mm block`
}

/** The shop's ₹/kg for the material (a raw material of the same grade priced per kg), else the market list's */
const materialRate = async (name: string | null, stockDiaMm: number | null): Promise<{ ratePerKg: number; source: PriceSource; label: string } | null> => {
  const text = name?.trim()
  if (!text) return null
  const rule = marketMaterial(text)
  const rows = await db.select({ code: materials.code, name: materials.name, unit: materials.unit, unitCost: materials.unitCost, sizeMm: materials.sizeMm })
    .from(materials).where(and(eq(materials.isActive, true), eq(materials.materialType, 'RAW_MATERIAL'))).orderBy(asc(materials.code)).limit(2000)
  const plain = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const same = rows.filter(m => isKg(m.unit) && Number(m.unitCost) > 0 && (rule ? rule.re.test(`${m.code} ${m.name}`) : plain(`${m.code} ${m.name}`).includes(plain(text))))
  if (same.length) {
    // The bar that fits the stock best: the smallest size that is not thinner than the stock
    const fits = stockDiaMm ? same.filter(m => Number(m.sizeMm) >= stockDiaMm).sort((a, b) => Number(a.sizeMm) - Number(b.sizeMm)) : []
    const m = fits[0] ?? same[0]
    return { ratePerKg: Number(m.unitCost), source: 'MASTER', label: `${m.code} ${m.name}` }
  }
  return rule ? { ratePerKg: rule.ratePerKg, source: 'MARKET', label: rule.label } : null
}

interface Masters {
  rates: MachineTypeRate[]
  turningDia: Map<string, number | null>
  tools: Map<string, MasterTool>
  inserts: Map<string, MasterInsert>
  vendors: { code: string; name: string }[]
}

/**
 * The material and its ₹/kg, and the input weight of one piece. Material: the drawing's name, else the requester's —
 * the first the shop or the market list prices; nobody's → mild steel, named (estimates.ts). Weight: from the 3D model;
 * without one, estimated from the drawing's largest sizes. A missing price never stops the quotation; the engineer
 * corrects it in a revision. Job work (the requester chose it in CellMate): the customer supplies the material — no
 * ₹/kg is looked up and nothing is charged; the weight and the input piece are still worked out (outside work priced
 * per kg, and the quotation tells the customer what to send).
 */
const materialAndWeight = async (r: RequestRow) => {
  const geometry = r.geometry
  const jobWork = isJobWork(r.supply)
  const estimated: string[] = []
  const names = materialCandidates(r.reading?.material, r.material)
  // Input weight: from the 3D model; without one, estimated from the drawing's largest sizes
  const density = geometry?.densityGcc ?? densityOf(names[0])?.densityGcc ?? FALLBACK_MATERIAL.densityGcc
  const weightEstimate = geometry?.inputWeightKg ? null : estimateInputWeight(r.reading?.dimensions ?? [], r.reading?.partType ?? null, density)
  const inputWeightKg = geometry?.inputWeightKg ?? weightEstimate?.weightKg ?? null
  const stock = geometry?.stock ?? weightEstimate?.stock ?? null
  const stockDia = stock?.shape === 'ROUND' ? stock.diaMm : null
  const stockName = stockLabel(stock, r.reading?.partType ?? null)

  let materialName: string | null = names[0] ?? null
  let rate: { ratePerKg: number; source: PriceSource; label: string } | null = null
  let materialNote: string
  if (jobWork) {
    materialNote = `Job work: the customer supplies the material${materialName ? ` (${materialName})` : ''}${stockName ? ` — ${stockName} per piece` : ''} free of cost; it is not charged.`
  } else {
    for (const n of names) {
      rate = await materialRate(n, stockDia)
      if (rate) { materialName = n; break }
    }
    materialNote = rate
      ? `Material ${materialName}: ₹${rate.ratePerKg}/kg — ${rate.source === 'MASTER' ? `the shop's material ${rate.label}` : 'typical market price (2026, before GST) — check with your supplier'}.`
      : `${materialName ? `Material "${materialName}" is not in the shop's materials or the market price list` : 'The material is not known'} — priced as ${FALLBACK_MATERIAL.name.toLowerCase()} at ₹${FALLBACK_MATERIAL.ratePerKg}/kg (estimate): correct it if it is another material.`
    if (!rate) {
      rate = { ratePerKg: FALLBACK_MATERIAL.ratePerKg, source: 'MARKET', label: FALLBACK_MATERIAL.name }
      estimated.push('material price')
    }
    if (weightEstimate) estimated.push('input weight')
  }
  const weightNote = jobWork
    ? (weightEstimate ? `${weightEstimate.note} (Job work: used only for outside work priced per kg.)` : `Input piece${inputWeightKg ? ` ${inputWeightKg} kg` : ''}${stockName ? `: ${stockName}` : ''} — supplied by the customer.`)
    : weightEstimate
      ? `${weightEstimate.note} Material is charged on the full input weight; scrap is not subtracted.`
      : inputWeightKg
        ? `Material is charged on the full input weight of ${inputWeightKg} kg per piece${stockText(geometry) ? ` (${stockText(geometry)})` : ''}; scrap is not subtracted.`
        : 'The input (stock) weight is not known from a 3D model or the drawing — type the weight of one stock piece.'
  return { materialName, rate, materialNote, inputWeightKg, weightNote, stockDia, stockName, jobWork, estimated }
}

const ESTIMATED = (what: string[]) => `Estimated so the quotation could go out by itself: ${what.join(', ')} — check them and send a revision if they differ.`

/** The AI's plan priced: machines, tools, inserts, material (costing.ts) */
const pricePlan = async (r: RequestRow, result: ProcessPlanResult, m: Masters): Promise<ChatQuotePlan> => {
  const { materialName, rate, materialNote, inputWeightKg, weightNote, stockDia, stockName, jobWork, estimated } = await materialAndWeight(r)

  const ops = [...result.operations].sort((a, b) => a.sequence - b.sequence)
  const steps = ops.map((op, i): PlanStep => {
    const type = m.rates.find(t => t.machineType === op.machineType)
    const typeName = type?.name ?? op.machineType
    const options = (type?.machines ?? []).map(x => ({ id: x.id, code: x.code, rate: x.rate, maxTurningDiaMm: m.turningDia.get(x.id) ?? null }))
    const choice = op.isExternal ? null : cheapestMachine(options, stockDia)
    const vendor = op.isExternal && op.vendorCode ? m.vendors.find(v => v.code.toUpperCase() === op.vendorCode!.trim().toUpperCase()) : undefined
    // Outside work: a typical vendor price per piece until the engineer types the vendor's own
    const outside = op.isExternal ? marketOutside(op.operationName, inputWeightKg) : null
    if (outside) estimated.push(`${op.operationName.trim()} (outside)`)
    // A type with no machine and no rate: a typical market hour rate (quoteRates), named here
    const marketRate = !op.isExternal && !choice && !(type?.rate && type.rate > 0) && !isHandStep(op) ? marketHourRate(op.machineType) : null
    if (marketRate) estimated.push(`${typeName} hour rate`)
    const note = op.isExternal
      ? `Outside work${vendor ? ` — ${vendor.code} ${vendor.name}` : ''} — typical ${outside!.label} price ₹${outside!.perPiece} per piece (estimate, before GST): type the vendor's price`
      : choice
        ? (options.length > 1 ? `Cheapest of ${options.length} ${typeName} machines` : null)
        : marketRate ? `No ${typeName} machine or rate in the shop — priced at a typical ₹${marketRate}/hour (estimate)`
          : options.length && stockDia ? `No ${typeName} machine takes Ø${stockDia} stock — priced at the ${typeName} rate`
            : type?.rate ? `No ${typeName} machine — priced at the ${typeName} rate` : null
    const stepTools = op.isExternal ? [] : op.tools.map(t => pricePlanTool(
      { name: t.name, toolType: t.toolType, specification: t.specification, insertGrade: t.insertGrade, quantity: t.quantity, expectedLifePieces: t.expectedLifePieces },
      t.existingToolCode ? m.tools.get(t.existingToolCode.trim().toUpperCase()) ?? null : null,
      t.existingInsertCode ? m.inserts.get(t.existingInsertCode.trim().toUpperCase()) ?? null : null,
    ))
    return {
      sequence: (i + 1) * 10, name: op.operationName.trim().slice(0, 255), operationType: op.operationType, machineType: op.machineType,
      machineId: choice?.id ?? null, machineCode: choice?.code ?? null, isExternal: op.isExternal,
      setupMin: op.isExternal ? 0 : r2(Math.max(0, op.setupTimeMin)), cycleMin: op.isExternal ? 0 : r4(Math.max(0, op.cycleTimeMin)),
      loadMin: 0, unloadMin: 0, tools: stepTools, toolCostPerPiece: stepToolCost(stepTools), otherCost: outside?.perPiece ?? 0, note,
    }
  })

  const assumptions = [
    ...result.assumptions,
    materialNote,
    weightNote,
    ...(steps.some(s => s.tools.some(t => t.priceSource === 'MARKET')) ? ["Tools marked \"market\" have no price in the shop's tool / insert master: priced from typical Indian dealer prices."] : []),
    ...(estimated.length ? [ESTIMATED(estimated)] : []),
  ]
  return {
    summary: result.summary, rawMaterial: result.rawMaterial, assumptions, steps,
    material: {
      name: materialName, ratePerKg: rate?.ratePerKg ?? null, rateSource: rate?.source ?? null, inputWeightKg, stock: stockName,
      suppliedByCustomer: jobWork, costPerPiece: planMaterialCost({ inputWeightKg, ratePerKg: rate?.ratePerKg ?? null, suppliedByCustomer: jobWork }),
    },
    generatedAt: new Date().toISOString(),
  }
}

/** The routing drafted by the AI from the approved reading, the drawing and the 3D model, then priced */
const draftPlan = async (requestId: string, instructions: string | null): Promise<ChatQuotePlan> => {
  const r = await requestRow(requestId)
  const reading = r.reading
  const drawings = await db.select({ filePath: chatQuoteFiles.filePath }).from(chatQuoteFiles)
    .where(and(eq(chatQuoteFiles.requestId, requestId), eq(chatQuoteFiles.kind, 'DRAWING'))).orderBy(desc(chatQuoteFiles.createdAt))
  const filePath = drawings.map(d => d.filePath).find(p => isAiReadableDrawing(p) && fs.existsSync(p)) ?? null
  if (!reading?.dimensions?.length && !filePath) {
    throw new AppError('The drawing has no dimensions and no file the AI can read — add the dimensions on the drawing above, then Re-plan.', 422)
  }

  const [opMaster, shopMachines, toolRows, insertRows, vendorList, types, rates, dias] = await Promise.all([
    db.select({ code: operations.code, name: operations.name, operationType: operations.operationType })
      .from(operations).where(eq(operations.isActive, true)).orderBy(asc(operations.code)),
    db.select(machineInfoColumns).from(machines).where(eq(machines.isActive, true)).orderBy(asc(machines.code)),
    db.select({
      code: tools.code, name: tools.name, toolType: tools.toolType, specification: tools.specification, costPerUnit: tools.costPerUnit,
      totalLife: tools.totalLife, lifeUnit: tools.lifeUnit, isConsumable: tools.isConsumable, insertPockets: tools.insertPockets,
    }).from(tools).where(eq(tools.isActive, true)).orderBy(asc(tools.code)),
    db.select({ code: cuttingInserts.code, name: cuttingInserts.name, grade: cuttingInserts.grade, cuttingEdges: cuttingInserts.cuttingEdges, price: cuttingInserts.pricePerInsert, piecesPerEdge: cuttingInserts.piecesPerEdge })
      .from(cuttingInserts).where(eq(cuttingInserts.isActive, true)).orderBy(asc(cuttingInserts.code)),
    db.select({ code: vendors.code, name: vendors.name, vendorType: vendors.vendorType }).from(vendors).where(eq(vendors.isActive, true)).orderBy(asc(vendors.code)),
    listMachineTypes(),
    getMachineTypeRates(),
    db.select({ id: machines.id, maxTurningDiaMm: machines.maxTurningDiaMm }).from(machines).where(eq(machines.isActive, true)),
  ])

  const geometry = r.geometry
  const stock = stockText(geometry)
  const quantities = r.quantities.length ? `Quantities to quote: ${r.quantities.join(', ')} pcs.` : null
  const previous = instructions && r.plan?.steps.length
    ? previousPlanText(r.plan.steps.map(s => ({ sequence: s.sequence, operationName: s.name, machineType: s.machineType, isExternal: s.isExternal, setupTimeMin: s.setupMin, cycleTimeMin: s.cycleMin, tools: s.tools.map(t => t.name) })))
    : null

  const result = await planProcess({
    machineTypes: types,
    filePath,
    itemName: `${r.partName}${r.partNo ? ` (${r.partNo})` : ''}`,
    material: reading?.material ?? r.material,
    partType: reading?.partType ?? null,
    partDescription: [reading?.partDescription, quantities].filter(Boolean).join(' ') || null,
    stockSuggestion: stock ?? reading?.stockSuggestion ?? null,
    generalTolerance: reading?.generalTolerance ?? null,
    sizeVariant: null,
    notes: reading?.notes ?? [],
    dimensions: reading?.dimensions ?? [],
    operationMaster: opMaster,
    toolMaster: toolRows.map(t => ({ code: t.code, name: t.name, toolType: t.toolType, specification: t.specification })),
    insertMaster: insertRows.map(t => ({ code: t.code, name: t.name, grade: t.grade, cuttingEdges: t.cuttingEdges })),
    vendors: vendorList.map(v => ({ ...v, vendorType: String(v.vendorType) })),
    instructions,
    previousPlan: previous,
    machines: shopMachines.map(machineForAi),
    modelSummary: [
      geometry?.model ? modelSummaryText(geometry.model) : null,
      stock ? `Stock (input) piece: ${stock}${geometry?.inputWeightKg ? `, ${geometry.inputWeightKg} kg` : ''}` : null,
    ].filter(Boolean).join('\n') || null,
  })

  const num = (v: string | null) => (v === null ? null : Number(v))
  return pricePlan(r, result, {
    rates,
    turningDia: new Map(dias.map(d => [d.id, num(d.maxTurningDiaMm)])),
    tools: new Map(toolRows.map(t => [t.code.toUpperCase(), {
      code: t.code, price: num(t.costPerUnit), lifePieces: t.lifeUnit === 'PIECES' ? num(t.totalLife) : null,
      wears: t.isConsumable !== false, insertPockets: t.insertPockets,
    }])),
    inserts: new Map(insertRows.map(t => [t.code.toUpperCase(), { code: t.code, grade: t.grade, price: num(t.price), edges: t.cuttingEdges, piecesPerEdge: t.piecesPerEdge }])),
    vendors: vendorList,
  })
}

/**
 * Runs the draft and stores what came out. `approveAfter` (the draft that follows an approved drawing — the automatic
 * chain): the routing is approved by itself and the quotation sent when nothing is missing (approveRouting). A Re-plan
 * the engineer starts is left for the engineer to check and approve. Never throws.
 */
const draftAndSave = async (requestId: string, instructions: string | null, approveAfter: boolean, userId: string | null) => {
  let saved = false
  try {
    const plan = await draftPlan(requestId, instructions)
    // Stored only while still RUNNING: a drawing re-opened meanwhile drops this draft
    saved = (await db.update(chatQuoteRequests)
      .set({ plan, planStatus: 'DONE', planError: null, routingApprovedAt: null, routingApprovedBy: null, updatedAt: new Date() })
      .where(and(eq(chatQuoteRequests.id, requestId), eq(chatQuoteRequests.planStatus, 'RUNNING')))
      .returning({ id: chatQuoteRequests.id })).length > 0
  } catch (err) {
    console.error(`[chat-quotes] routing draft of ${requestId} failed:`, err)
    await markFailed(requestId, userFacingAiError(err).message)
      .catch(e => console.error(`[chat-quotes] could not record the failed routing of ${requestId}:`, e))
    return
  }
  if (!saved || !approveAfter) return
  try {
    // In the name of whoever approved the drawing (null = it went by itself)
    const out = await approveRouting(requestId, userId)
    console.log(out.sentRevision !== null
      ? `[chat-quotes] ${out.request.requestNo}: quotation Rev ${out.sentRevision} sent by itself`
      : `[chat-quotes] ${out.request.requestNo}: routing approved by itself, not sent — ${out.notSendingBecause.join('; ')}`)
  } catch (err) {
    console.log(`[chat-quotes] ${requestId}: the routing waits for the engineer — ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Starts the AI draft in the background. `manual` (Re-plan): problems are thrown to the person; automatic (after
 * Approve drawing): nothing to do is silent, a problem is stored as FAILED with its message.
 */
const beginPlanning = async (requestId: string, userId: string | null, instructions: string | null, manual: boolean) => {
  const refuse = (message: string, status = 409) => { if (manual) throw new AppError(message, status) }
  const r = await requestRow(requestId)
  if (!OPEN.includes(r.status)) return refuse(`This request is ${r.status.toLowerCase()}`)
  if (r.readingStatus !== 'APPROVED') return refuse('Approve the drawing first — the routing is drafted from it')
  const status = effectivePlanStatus(r)
  if (status === 'RUNNING') return refuse('The routing is being drafted already')
  if (status === 'APPROVED') return refuse('The routing is approved — Re-open it first')

  const fail = async (message: string, statusCode: number) => {
    await markFailed(requestId, message)
    refuse(message, statusCode)
  }
  // Without AI an earlier draft stays as it is (the drawing was approved again); only a first one is marked failed
  if (!isAiConfigured() && !manual && r.plan) return
  if (!isAiConfigured()) return fail('AI is not available for your company — price the quote part by hand (Make quote), or ask SpindleIQ support to switch AI on.', 503)
  try { await assertAiBudget() } catch (err) { const e = userFacingAiError(err); return fail(e.message, e.statusCode) }

  // One draft at a time: only a request that is not RUNNING (or whose run went quiet) is claimed
  const [claimed] = await db.update(chatQuoteRequests).set({ planStatus: 'RUNNING', planError: null, updatedAt: new Date() })
    .where(and(
      eq(chatQuoteRequests.id, requestId), ne(chatQuoteRequests.planStatus, 'APPROVED'),
      or(ne(chatQuoteRequests.planStatus, 'RUNNING'), lt(chatQuoteRequests.updatedAt, new Date(Date.now() - PLAN_STALE_MS))),
    )).returning({ id: chatQuoteRequests.id })
  if (!claimed) return refuse('The routing is being drafted already')

  const ref = quoteRef(requestId)
  const run = () => draftAndSave(requestId, instructions, !manual, userId)
  if (userId) {
    // The person's hourly and the company's daily AI caps apply (startAiJob)
    try { startAiJob(AI_KIND, userId, run, { ref }) } catch (err) { const e = userFacingAiError(err); return fail(e.message, e.statusCode) }
  } else {
    void aiContext.run({ userId: null, kind: AI_KIND, ref }, run)
  }
}

/** The drawing was approved: draft the routing (AI) in the background. Never throws. */
export const startPlanning = async (requestId: string, userId: string | null): Promise<void> => {
  try {
    await beginPlanning(requestId, userId, null, false)
  } catch (err) {
    console.error(`[chat-quotes] routing of ${requestId} could not start:`, err)
  }
}

/** Re-plan (or the first draft when none ran): the person may tell the AI what to change */
export const replanRouting = async (requestId: string, userId: string, instructions: string | null) => {
  await beginPlanning(requestId, userId, instructions?.trim() || null, true)
}

// ── The screen (Routing card) ────────────────────────────────────────────────────────────────────────────────────

/** The plan without money, for people who may not see costs (costing.view) */
const withoutCosts = (plan: ChatQuotePlan) => ({
  ...plan,
  steps: plan.steps.map(s => ({
    ...s, toolCostPerPiece: null, otherCost: null,
    tools: s.tools.map(t => ({ ...t, toolPrice: null, insertPrice: null, costPerPiece: null })),
  })),
  material: { ...plan.material, ratePerKg: null, costPerPiece: null },
})

/**
 * A request as a staff member may see it: the plan's money (tool, insert and material prices, step costs) only with
 * costing.view. Every route that returns the whole request goes through this.
 */
export const requestForViewer = <T extends { plan: ChatQuotePlan | null }>(r: T, seeCosts: boolean) =>
  seeCosts || !r.plan ? r : { ...r, plan: withoutCosts(r.plan) }

/** The quote part's head as it is, or the defaults of a new one */
const quoteHeadFor = async (r: RequestRow) => {
  if (r.quickQuoteId) {
    const q = await getQuickQuote(r.quickQuoteId).catch(() => null)
    if (q) return q
  }
  const d = await quickQuoteDefaults()
  return { qty: Math.max(1, r.quantities[0] ?? 1), materialCostPerPiece: 0, otherCostPerPiece: 0, marginPct: d.marginPct ?? 20, perPieceCharges: [], oneTimeCharges: [], gstPct: d.gstPct ?? 18 }
}

export const routingView = async (requestId: string, seeCosts: boolean) => {
  const r = await requestRow(requestId)
  const status = effectivePlanStatus(r)
  const rates = await quoteRates(r.plan ?? null)
  const requestOpen = OPEN.includes(r.status)
  const plan = r.plan ?? null

  let totals = null
  let gaps: string[] = []
  let notSendingBecause: string[] = []
  // While a draft runs the screen only shows its progress (and polls): nothing to price
  if (plan && status !== 'RUNNING') {
    const head = await quoteHeadFor(r)
    const quoteMaterial = Number(head.materialCostPerPiece) || 0
    const steps = quoteStepsFromPlan(plan, rates)
    const priced = await priceQuote({ ...head, materialCostPerPiece: plan.material.costPerPiece ?? quoteMaterial }, steps)
    gaps = planGaps(plan, rates, quoteMaterial)
    notSendingBecause = sendBlockers({
      requestOpen, waitingForAnswer: r.status === 'NEED_INFO', connected: !!(await activePeer()), drawingApproved: r.readingStatus === 'APPROVED',
      price: priced.price, quoteWarnings: priced.warnings, gaps,
    })
    const toolsTotal = r2(plan.steps.reduce((s, x) => s + x.toolCostPerPiece, 0))
    const outside = r2(plan.steps.reduce((s, x) => s + (x.otherCost || 0), 0))
    totals = seeCosts ? {
      material: priced.material, machineTime: r2(priced.lines.reduce((s, l) => s + l.timeCost, 0)), tools: toolsTotal, stepOther: outside,
      other: priced.other, cost: priced.cost, marginPct: priced.marginPct, price: priced.price, qty: priced.qty, setupInfo: priced.setupInfo,
      lines: priced.lines.map((l, i) => ({ sequence: plan.steps[i]?.sequence ?? l.sequence, rate: l.rate, rateSource: l.rateSource, timeCost: l.timeCost, costPerPiece: l.costPerPiece, setupInfo: l.setupInfo, pieceMin: l.pieceMin })),
    } : { price: priced.price, qty: priced.qty }
  }

  return {
    status,
    error: status === 'FAILED' ? (r.planStatus === 'RUNNING' ? STOPPED : r.planError) : null,
    startedAt: status === 'RUNNING' ? r.updatedAt : null,
    drawingApproved: r.readingStatus === 'APPROVED',
    requestOpen,
    aiAvailable: isAiConfigured(),
    seeCosts,
    approvedAt: r.routingApprovedAt,
    quoteRevision: r.quoteRevision,
    plan: plan ? (seeCosts ? plan : withoutCosts(plan)) : null,
    machines: rates.flatMap(t => t.machines.map(m => ({
      id: m.id, code: m.code, name: m.name, machineType: t.machineType, typeName: t.name,
      rate: seeCosts ? (m.rate > 0 ? m.rate : t.rate) : null,
    }))),
    typeRates: rates.map(t => ({ machineType: t.machineType, name: t.name, rate: seeCosts ? t.rate : null, machineCount: t.machineCount })),
    totals,
    gaps,
    willSend: !!totals && notSendingBecause.length === 0,
    notSendingBecause,
  }
}

// ── Edits, approval ──────────────────────────────────────────────────────────────────────────────────────────────

export interface RoutingEdit {
  steps: {
    machineId: string | null
    setupMin: number; cycleMin: number; loadMin: number; unloadMin: number
    otherCost?: number
    tools: { quantity?: number; toolPrice?: number | null; lifePieces?: number | null; insertPrice?: number | null; insertEdges?: number | null; piecesPerEdge?: number | null }[]
  }[]
  material?: { ratePerKg?: number | null; inputWeightKg?: number | null }
}

/** `next` was sent and differs from `before` (a number and nothing differ; nothing and nothing do not) */
const changed = (before: number | null, next: number | null | undefined) => {
  if (next === undefined) return false
  if (before === null || next === null) return before !== next
  return Math.abs(before - next) > 1e-9
}

/** The prices someone without costing.view sent (they may change times and machines, not money) */
const sentPrices = (e: RoutingEdit) =>
  e.material?.ratePerKg !== undefined || e.steps.some(s => s.otherCost !== undefined || s.tools.some(t => t.toolPrice !== undefined || t.insertPrice !== undefined))

/** The engineer's changes to the draft (machines, times, tool numbers, material): re-costed, kept, audited */
export const saveRouting = async (requestId: string, e: RoutingEdit, userId: string, seeCosts: boolean, ip?: string | null) => {
  if (!seeCosts && sentPrices(e)) throw new AppError('You cannot see or change prices — ask for the "See costs" right (costing.view)', 403)
  const ids = [...new Set(e.steps.map(s => s.machineId).filter((x): x is string => !!x))]
  const found = ids.length ? await db.select({ id: machines.id, code: machines.code, machineType: machines.machineType }).from(machines)
    .where(and(inArray(machines.id, ids), eq(machines.isActive, true))) : []
  if (found.length !== ids.length) throw new AppError('A machine you picked is not in the machine list any more — pick another', 404)

  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    if (!OPEN.includes(r.status)) throw new AppError(`This request is ${r.status.toLowerCase()}`, 409)
    if (r.planStatus === 'APPROVED') throw new AppError('The routing is approved — Re-open it to change it', 409)
    if (r.planStatus !== 'DONE' || !r.plan) throw new AppError('There is no routing draft to change', 409)
    const plan = r.plan
    if (e.steps.length !== plan.steps.length || e.steps.some((s, i) => s.tools.length !== plan.steps[i].tools.length)) {
      throw new AppError('The routing has changed since you opened it — reload, then make your changes again', 409)
    }
    const steps = plan.steps.map((s, i): PlanStep => {
      const x = e.steps[i]
      const m = x.machineId ? found.find(f => f.id === x.machineId) : undefined
      return {
        ...s,
        machineId: s.isExternal ? null : m?.id ?? null, machineCode: s.isExternal ? null : m?.code ?? null,
        machineType: m?.machineType ?? s.machineType,
        setupMin: x.setupMin, cycleMin: x.cycleMin, loadMin: x.loadMin, unloadMin: x.unloadMin,
        otherCost: x.otherCost ?? s.otherCost,
        tools: s.tools.map((t, j) => {
          const y = x.tools[j]
          const priceChanged = changed(t.toolPrice, y.toolPrice) || changed(t.insertPrice, y.insertPrice)
          return {
            ...t,
            quantity: y.quantity ?? t.quantity,
            toolPrice: y.toolPrice !== undefined ? y.toolPrice : t.toolPrice,
            lifePieces: y.lifePieces !== undefined ? y.lifePieces : t.lifePieces,
            insertPrice: y.insertPrice !== undefined ? y.insertPrice : t.insertPrice,
            insertEdges: y.insertEdges !== undefined ? y.insertEdges : t.insertEdges,
            piecesPerEdge: y.piecesPerEdge !== undefined ? y.piecesPerEdge : t.piecesPerEdge,
            priceSource: editedSource(t.priceSource, priceChanged),
          }
        }),
      }
    })
    const mat = e.material ?? {}
    const material = {
      ...plan.material,
      ratePerKg: mat.ratePerKg !== undefined ? mat.ratePerKg : plan.material.ratePerKg,
      rateSource: changed(plan.material.ratePerKg, mat.ratePerKg) ? 'TYPED' as const : plan.material.rateSource,
      inputWeightKg: mat.inputWeightKg !== undefined ? mat.inputWeightKg : plan.material.inputWeightKg,
    }
    const next = recost({ ...plan, steps, material })
    const sum = (p: ChatQuotePlan) => ({ materialPerPiece: p.material.costPerPiece, toolsPerPiece: r2(p.steps.reduce((s, x) => s + x.toolCostPerPiece, 0)), minutesPerPiece: r2(p.steps.reduce((s, x) => s + pieceMinutes(x), 0)) })
    await tx.update(chatQuoteRequests).set({ plan: next, updatedAt: new Date() }).where(eq(chatQuoteRequests.id, requestId))
    await writeAudit(tx, { userId, action: 'CHAT_QUOTE_ROUTING_EDITED', entityType: 'chat_quote_request', entityId: requestId, oldValues: sum(plan), newValues: sum(next), ipAddress: ip })
  })
  return routingView(requestId, seeCosts)
}

/**
 * Approve routing: the quote part gets the plan's material and steps (made first when missing), the routing is
 * approved, and — when nothing is missing — the quotation goes to the chat by itself (step 5).
 * The quote part is written before the approval (saveQuickQuote has its own transaction): if the approval then fails,
 * the quote part simply shows the routing as drafted, and approving again writes the same thing.
 */
export const approveRouting = async (requestId: string, userId: string | null, ip?: string | null) => {
  const r = await requestRow(requestId)
  if (!OPEN.includes(r.status)) throw new AppError(`This request is ${r.status.toLowerCase()}`, 409)
  if (r.readingStatus !== 'APPROVED') throw new AppError('Approve the drawing first — the routing is priced from it', 409)
  const status = effectivePlanStatus(r)
  if (status === 'APPROVED') throw new AppError('The routing is approved already', 409)
  if (status === 'RUNNING') throw new AppError('The routing is still being drafted — wait for it', 409)
  if (status !== 'DONE' || !r.plan) throw new AppError('There is no routing draft to approve — press Re-plan', 409)
  const plan = recost(r.plan)

  const { quickQuoteId } = await makeQuote(requestId, userId)
  const [q, rates] = await Promise.all([getQuickQuote(quickQuoteId), quoteRates(plan)])
  const saved = await saveQuickQuote(quickQuoteId, quoteInputFromPlan(q, plan, rates, r.reading?.drawingNo ?? null), userId)

  const approved = await db.transaction(async (tx) => {
    const [cur] = await tx.select({ planStatus: chatQuoteRequests.planStatus }).from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (cur?.planStatus !== 'DONE') return false
    await tx.update(chatQuoteRequests).set({ planStatus: 'APPROVED', plan, routingApprovedAt: new Date(), routingApprovedBy: userId, updatedAt: new Date() })
      .where(eq(chatQuoteRequests.id, requestId))
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_ROUTING_APPROVED', entityType: 'chat_quote_request', entityId: requestId, ipAddress: ip,
      newValues: { quickQuoteId, quoteNo: saved.quoteNo, steps: plan.steps.length, materialCostPerPiece: saved.priced.material, price: saved.priced.price },
    })
    return true
  })
  if (!approved) throw new AppError('Someone else changed the routing meanwhile — reload', 409)

  // Step 5: sends by itself when the price is there and nothing is unpriced — never while a question waits (NEED_INFO)
  const [now] = await db.select({ status: chatQuoteRequests.status }).from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId))
  const notSendingBecause = sendBlockers({
    requestOpen: !!now && OPEN.includes(now.status), waitingForAnswer: now?.status === 'NEED_INFO', connected: !!(await activePeer()), drawingApproved: true,
    price: saved.priced.price, quoteWarnings: saved.priced.warnings, gaps: planGaps(plan, rates, saved.priced.material),
  })
  let sentRevision: number | null = null
  if (!notSendingBecause.length) {
    try {
      sentRevision = (await sendQuote(requestId, userId, ip)).quoteRevision
    } catch (err) {
      console.error(`[chat-quotes] automatic send of ${requestId} failed:`, err)
      notSendingBecause.push(err instanceof AppError ? err.message : 'Sending failed — press Send to chat')
    }
  }
  return { request: await getRequest(requestId), sentRevision, notSendingBecause }
}

/** Re-open routing: the approval is undone so the routing can be changed (approving again after a send = next revision) */
/** A priced routing with its missing numbers filled by estimates (estimates.ts) — no AI; what it had stays */
const withEstimates = async (r: RequestRow, plan: ChatQuotePlan): Promise<ChatQuotePlan> => {
  const pos = (v: number | null | undefined) => !!v && v > 0
  const m = plan.material
  const notes: string[] = []
  const estimated: string[] = []
  let material = m
  // Job work: no ₹/kg is needed (the customer supplies the material)
  const needRate = !m.suppliedByCustomer && !pos(m.ratePerKg)
  if (needRate || !pos(m.inputWeightKg)) {
    const mw = await materialAndWeight(r)
    material = {
      ...m,
      ...(needRate && mw.rate ? { name: mw.materialName, ratePerKg: mw.rate.ratePerKg, rateSource: mw.rate.source } : {}),
      ...(pos(m.inputWeightKg) ? {} : { inputWeightKg: mw.inputWeightKg, stock: m.stock ?? mw.stockName }),
    }
    if (needRate) notes.push(mw.materialNote)
    if (!pos(m.inputWeightKg)) notes.push(mw.weightNote)
    estimated.push(...mw.estimated.filter(e => (e === 'material price' ? needRate : !pos(m.inputWeightKg))))
  }
  const steps = plan.steps.map((s): PlanStep => {
    if (!s.isExternal || (s.otherCost || 0) > 0) return s
    const o = marketOutside(s.name, material.inputWeightKg)
    estimated.push(`${s.name} (outside)`)
    return { ...s, otherCost: o.perPiece, note: `${s.note ?? 'Outside work'} — typical ${o.label} price ₹${o.perPiece} per piece (estimate, before GST): type the vendor's price` }
  })
  return recost({ ...plan, material, steps, assumptions: [...plan.assumptions, ...notes, ...(estimated.length ? [ESTIMATED(estimated)] : [])] })
}

/**
 * A routing approved by itself that did not go out because something was missing (before estimates.ts filled such
 * gaps): the gaps are filled with estimates (no AI) and it is approved and sent by itself. Only while nobody has
 * touched it — an engineer's approval or re-open leaves it alone (resume.ts).
 */
export const resumeRouting = async (requestId: string) => {
  const r = await requestRow(requestId)
  if (r.planStatus !== 'APPROVED' || r.routingApprovedBy || !r.plan || r.quoteRevision >= 0 || !['RECEIVED', 'IN_PROGRESS'].includes(r.status)) return
  const plan = await withEstimates(r, r.plan)
  const reopened = await db.update(chatQuoteRequests).set({ plan, planStatus: 'DONE', routingApprovedAt: null, updatedAt: new Date() })
    .where(and(eq(chatQuoteRequests.id, requestId), eq(chatQuoteRequests.planStatus, 'APPROVED'), isNull(chatQuoteRequests.routingApprovedBy)))
    .returning({ id: chatQuoteRequests.id })
  if (!reopened.length) return
  const out = await approveRouting(requestId, null)
  console.log(out.sentRevision !== null
    ? `[chat-quotes] ${out.request.requestNo}: quotation Rev ${out.sentRevision} sent by itself (picked up again)`
    : `[chat-quotes] ${out.request.requestNo}: picked up again, not sent — ${out.notSendingBecause.join('; ')}`)
}

export const reopenRouting = async (requestId: string, userId: string, ip?: string | null) => {
  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r) throw new AppError('Quote request not found', 404)
    if (!OPEN.includes(r.status)) throw new AppError(`This request is ${r.status.toLowerCase()}`, 409)
    if (r.planStatus !== 'APPROVED') throw new AppError('The routing is not approved', 409)
    await tx.update(chatQuoteRequests).set({ planStatus: 'DONE', routingApprovedAt: null, routingApprovedBy: null, updatedAt: new Date() })
      .where(eq(chatQuoteRequests.id, requestId))
    await writeAudit(tx, {
      userId, action: 'CHAT_QUOTE_ROUTING_REOPENED', entityType: 'chat_quote_request', entityId: requestId, ipAddress: ip,
      oldValues: { approvedAt: r.routingApprovedAt, approvedBy: r.routingApprovedBy, sentRevision: r.quoteRevision },
    })
  })
}
