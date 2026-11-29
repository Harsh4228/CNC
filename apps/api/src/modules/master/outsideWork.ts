// Master → Outside work. The item's routing is the ideal way to make it (every setup in the shop). When a lot comes,
// the planner decides per setup where THIS lot is done: in the shop or at a vendor — because the machines are full,
// the vendor is faster, or the vendor's price leaves more profit. This module gives the numbers for that decision and
// switches a setup of a work order to a vendor (or back) while it has not started.
//   • vendor rates: per setup of an item, several vendors with ₹ per piece and days for a lot
//   • lot plan: per setup of a work order — shop hours and cost for the lot, how busy that machine type is, each
//     vendor's cost and days for the lot, and the cheaper / faster choice
import { Request, Response, NextFunction } from 'express'
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import {
  items, jobCards, lotTasks, machines, operations, routingOperations, stepVendorRates, vendors, workOrders,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { uuid } from '@/utils/validation'
import { costItem } from '@/modules/sales/quoteCosting'
import { workTypeOf } from './stepWork'

/** A working day of one machine for the queue estimate (one shift) */
const HOURS_PER_DAY = 8
const OPEN_WO = ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
const n = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0)
const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp

// ── Vendor rates ─────────────────────────────────────────────────────────────

export const rateParams = z.object({ id: uuid })
export const stepParams = z.object({ stepId: uuid })
export const rateBody = z.object({
  vendorId: uuid,
  ratePerPiece: z.coerce.number().min(0).max(10_000_000),
  leadDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
}).strict()

/** Every vendor rate of an item's setups (its current routing) */
const ratesOfSteps = async (stepIds: string[]) => stepIds.length
  ? db.select({
    id: stepVendorRates.id, routingOperationId: stepVendorRates.routingOperationId, vendorId: stepVendorRates.vendorId,
    vendorName: vendors.name, vendorCode: vendors.code, ratePerPiece: stepVendorRates.ratePerPiece, leadDays: stepVendorRates.leadDays,
    notes: stepVendorRates.notes, updatedAt: stepVendorRates.updatedAt,
  }).from(stepVendorRates).innerJoin(vendors, eq(vendors.id, stepVendorRates.vendorId))
    .where(inArray(stepVendorRates.routingOperationId, stepIds)).orderBy(asc(stepVendorRates.ratePerPiece))
  : Promise.resolve([])

export const outsideWorkController = {
  /** GET /master/outside/steps/:stepId/rates */
  rates: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await ratesOfSteps([req.params.stepId])) } catch (err) { next(err) }
  },

  /** POST /master/outside/steps/:stepId/rates — add or update this vendor's rate for the setup */
  saveRate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof rateBody>
      const [step] = await db.select({ id: routingOperations.id }).from(routingOperations).where(eq(routingOperations.id, req.params.stepId)).limit(1)
      if (!step) throw new AppError('That setup no longer exists — reload', 404)
      const [v] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, body.vendorId)).limit(1)
      if (!v) throw new AppError('Vendor not found', 404)
      const values = { ratePerPiece: String(body.ratePerPiece), leadDays: body.leadDays ?? null, notes: body.notes ?? null, updatedAt: new Date() }
      const [row] = await db.insert(stepVendorRates).values({ routingOperationId: step.id, vendorId: body.vendorId, ...values })
        .onConflictDoUpdate({ target: [stepVendorRates.routingOperationId, stepVendorRates.vendorId], set: values })
        .returning({ id: stepVendorRates.id })
      success(res, row)
    } catch (err) { next(err) }
  },

  /** DELETE /master/outside/rates/:id */
  removeRate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [row] = await db.delete(stepVendorRates).where(eq(stepVendorRates.id, req.params.id)).returning({ id: stepVendorRates.id })
      if (!row) throw new AppError('Rate not found', 404)
      success(res, row)
    } catch (err) { next(err) }
  },

  /** GET /master/outside/work-orders — open work orders to plan */
  workOrders: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: workOrders.id, woNo: workOrders.woNo, lotNo: workOrders.lotNo, status: workOrders.status, qty: workOrders.qty,
        itemId: items.id, itemCode: items.code, itemName: items.name,
      }).from(workOrders).innerJoin(items, eq(items.id, workOrders.itemId))
        .where(inArray(workOrders.status, [...OPEN_WO])).orderBy(desc(workOrders.createdAt)).limit(300)
      success(res, rows.map(r => ({ ...r, qty: n(r.qty) })))
    } catch (err) { next(err) }
  },

  /** GET /master/outside/work-orders/:id/plan — per setup: shop vs vendors for this lot */
  plan: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await lotPlan(req.params.id)) } catch (err) { next(err) }
  },

  /** POST /master/outside/work-orders/:id/steps/:jobCardId — this lot's setup to a vendor, or back to the shop */
  decide: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id: woId, jobCardId } = req.params
      const body = req.body as z.infer<typeof decideBody>
      success(res, await decideStep(woId, jobCardId, body.outside, body.vendorId ?? null))
    } catch (err) { next(err) }
  },
}

export const woParams = z.object({ id: uuid })
export const decideParams = z.object({ id: uuid, jobCardId: uuid })
export const decideBody = z.object({ outside: z.boolean(), vendorId: uuid.nullable().optional() }).strict()

// ── Machine load ─────────────────────────────────────────────────────────────

/**
 * Hours of work waiting per machine type (tasks queued, running or paused on its machines, and machine tasks not
 * yet on a machine), and how many active machines it has: the days until a new job would start there.
 */
const machineLoad = async () => {
  const [machineRows, taskRows] = await Promise.all([
    db.select({ type: machines.machineType, count: sql<number>`count(*)::int` }).from(machines).where(eq(machines.isActive, true)).groupBy(machines.machineType),
    db.select({
      status: lotTasks.status, plannedQty: lotTasks.plannedQty, qtyOk: lotTasks.qtyOk, qtyRejected: lotTasks.qtyRejected,
      machineType: sql<string | null>`coalesce(${machines.machineType}, ${routingOperations.machineType})`,
      setupMin: routingOperations.setupTimeMin, cycleMin: routingOperations.cycleTimeMin,
      loadMin: routingOperations.loadUnloadTimeMin, measureMin: routingOperations.measureTimeMin,
    }).from(lotTasks)
      .innerJoin(jobCards, eq(jobCards.id, lotTasks.jobCardId))
      .innerJoin(workOrders, eq(workOrders.id, lotTasks.woId))
      .leftJoin(routingOperations, eq(routingOperations.id, jobCards.routingOperationId))
      .leftJoin(machines, eq(machines.id, lotTasks.machineId))
      .where(and(
        inArray(lotTasks.status, ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED']),
        eq(lotTasks.isExternal, false), eq(jobCards.workType, 'MACHINE'), isNull(jobCards.skippedAt),
        inArray(workOrders.status, ['RELEASED', 'IN_PROGRESS']),
      )),
  ])
  const hours = new Map<string, number>()
  for (const t of taskRows) {
    if (!t.machineType) continue
    const left = Math.max(0, n(t.plannedQty) - n(t.qtyOk) - n(t.qtyRejected))
    const min = left * (n(t.cycleMin) + n(t.loadMin) + n(t.measureMin)) + (t.status === 'IN_PROGRESS' || t.status === 'PAUSED' ? 0 : n(t.setupMin))
    hours.set(t.machineType, (hours.get(t.machineType) ?? 0) + min / 60)
  }
  const count = new Map(machineRows.map(m => [m.type, m.count]))
  return (type: string | null) => {
    if (!type) return null
    const machinesOfType = count.get(type) ?? 0
    const h = hours.get(type) ?? 0
    return { machineType: type, machines: machinesOfType, queuedHours: round(h, 1), daysUntilFree: machinesOfType ? round(h / machinesOfType / HOURS_PER_DAY, 1) : null }
  }
}

// ── Lot plan ─────────────────────────────────────────────────────────────────

const lotPlan = async (woId: string) => {
  const [wo] = await db.select({
    id: workOrders.id, woNo: workOrders.woNo, lotNo: workOrders.lotNo, status: workOrders.status, qty: workOrders.qty,
    itemId: workOrders.itemId, itemCode: items.code, itemName: items.name,
  }).from(workOrders).innerJoin(items, eq(items.id, workOrders.itemId)).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Work order not found', 404)
  const qty = Math.max(1, Math.round(n(wo.qty)))

  const cards = await db.select({
    id: jobCards.id, sequence: jobCards.sequence, status: jobCards.status, workType: jobCards.workType, isExternal: jobCards.isExternal,
    vendorId: jobCards.vendorId, skippedAt: jobCards.skippedAt, plannedQty: jobCards.plannedQty, routingOperationId: jobCards.routingOperationId,
    operationName: operations.name, operationType: operations.operationType,
    stepKind: routingOperations.workType, machineType: routingOperations.machineType,
    setupMin: routingOperations.setupTimeMin, cycleMin: routingOperations.cycleTimeMin,
    loadMin: routingOperations.loadUnloadTimeMin, measureMin: routingOperations.measureTimeMin,
    stepVendorId: routingOperations.vendorId, stepVendorRate: routingOperations.externalRate,
  }).from(jobCards)
    .innerJoin(operations, eq(operations.id, jobCards.operationId))
    .leftJoin(routingOperations, eq(routingOperations.id, jobCards.routingOperationId))
    .where(and(eq(jobCards.woId, woId), isNull(jobCards.skippedAt))).orderBy(asc(jobCards.sequence))

  const tasks = cards.length
    ? await db.select({ jobCardId: lotTasks.jobCardId, status: lotTasks.status, qtyOk: lotTasks.qtyOk, qtyRejected: lotTasks.qtyRejected, sentAt: lotTasks.sentAt })
      .from(lotTasks).where(inArray(lotTasks.jobCardId, cards.map(c => c.id)))
    : []
  const stepIds = cards.map(c => c.routingOperationId).filter((x): x is string => !!x)
  const [rates, loadOf, estimate, vendorNames] = await Promise.all([
    ratesOfSteps(stepIds),
    machineLoad(),
    costItem(wo.itemId, { qty, lotSize: qty }).catch(() => null),
    db.select({ id: vendors.id, name: vendors.name }).from(vendors)
      .where(inArray(vendors.id, [...new Set([...cards.map(c => c.vendorId), ...cards.map(c => c.stepVendorId)].filter((x): x is string => !!x))].concat(['00000000-0000-0000-0000-000000000000']))),
  ])
  const vendorName = new Map(vendorNames.map(v => [v.id, v.name]))
  const costLine = (stepId: string | null) => estimate?.breakdown.operations.find(l => l.routingOperationId === stepId)

  const steps = cards.map(c => {
    const own = tasks.filter(t => t.jobCardId === c.id)
    const started = c.status === 'COMPLETED' || c.status === 'IN_PROGRESS'
      || own.some(t => !['OPEN', 'ASSIGNED', 'CANCELLED'].includes(t.status) || n(t.qtyOk) + n(t.qtyRejected) > 0 || t.sentAt)
    const kind = c.stepKind ? workTypeOf({ workType: c.stepKind }, c.operationType) : workTypeOf({ workType: c.workType === 'OUTSIDE' ? null : c.workType }, c.operationType)
    const outsideOnly = kind === 'OUTSIDE'
    const perPiece = n(c.cycleMin) + n(c.loadMin) + n(c.measureMin)
    const shopHours = round((n(c.setupMin) + perPiece * qty) / 60, 1)
    const line = costLine(c.routingOperationId)
    const shopCost = line && !line.isExternal ? round((line.setupCost + line.cycleCost + line.toolingCost + (line.otherCost ?? 0)) * qty) : null
    const load = kind === 'MACHINE' ? loadOf(c.machineType) : null
    // Days in the shop: wait for the machine type, then this lot's own hours
    const shopDays = kind === 'MACHINE' && load?.machines
      ? round((load.daysUntilFree ?? 0) + shopHours / HOURS_PER_DAY, 1)
      : round(shopHours / HOURS_PER_DAY, 1)

    // Vendors: the rate card, plus the routing's vendor when it is not on it
    const options = rates.filter(r => r.routingOperationId === c.routingOperationId).map(r => ({
      rateId: r.id, vendorId: r.vendorId, vendorName: r.vendorName, ratePerPiece: n(r.ratePerPiece), leadDays: r.leadDays, notes: r.notes,
      lotCost: round(n(r.ratePerPiece) * qty),
    }))
    if (c.stepVendorId && c.stepVendorRate != null && !options.some(o => o.vendorId === c.stepVendorId)) {
      options.push({ rateId: null as unknown as string, vendorId: c.stepVendorId, vendorName: vendorName.get(c.stepVendorId) ?? 'Vendor', ratePerPiece: n(c.stepVendorRate), leadDays: null, notes: 'From the routing', lotCost: round(n(c.stepVendorRate) * qty) })
    }
    options.sort((a, b) => a.lotCost - b.lotCost)
    const cheapest = options[0]
    const fastest = [...options].filter(o => o.leadDays != null).sort((a, b) => (a.leadDays ?? 0) - (b.leadDays ?? 0))[0]
    // What the numbers say (the planner decides)
    const hints: string[] = []
    if (cheapest && shopCost !== null) {
      const d = shopCost - cheapest.lotCost
      hints.push(d > 0 ? `${cheapest.vendorName} is ₹${round(d)} cheaper for this lot` : `Shop is ₹${round(-d)} cheaper than the best vendor`)
    }
    if (fastest?.leadDays != null && kind === 'MACHINE' && load?.machines) {
      if (fastest.leadDays < shopDays) hints.push(`${fastest.vendorName} is faster (${fastest.leadDays} d vs ~${shopDays} d in the shop)`)
      else if ((load.daysUntilFree ?? 0) > 0) hints.push(`${load.machineType} machines are busy ~${load.daysUntilFree} d`)
    }
    if (kind === 'MACHINE' && load && !load.machines) hints.push(`No active ${load.machineType} machine — a vendor has to do it`)

    return {
      jobCardId: c.id, sequence: c.sequence, operationName: c.operationName, kind, outsideOnly,
      machineType: c.machineType, started, status: c.status,
      decision: c.isExternal ? 'VENDOR' as const : 'SHOP' as const,
      vendorId: c.vendorId, vendorName: c.vendorId ? vendorName.get(c.vendorId) ?? null : null,
      shop: { hours: shopHours, cost: shopCost, days: shopDays, load },
      options, hints,
    }
  })
  const shopTotal = steps.reduce((s, x) => s + (x.shop.cost ?? 0), 0)
  const planTotal = steps.reduce((s, x) => {
    if (x.decision === 'VENDOR') return s + (x.options.find(o => o.vendorId === x.vendorId)?.lotCost ?? 0)
    return s + (x.shop.cost ?? 0)
  }, 0)
  return {
    workOrder: { ...wo, qty },
    steps,
    totals: { shopCost: round(shopTotal), planCost: round(planTotal), perPieceShop: round(shopTotal / qty), perPiecePlan: round(planTotal / qty) },
    hoursPerDay: HOURS_PER_DAY,
    costed: !!estimate,
  }
}

// ── Decision ─────────────────────────────────────────────────────────────────

/** One setup of a work order to a vendor (or back to the shop) — only while it has not started */
const decideStep = async (woId: string, jobCardId: string, outside: boolean, vendorId: string | null) => db.transaction(async tx => {
  const [c] = await tx.select({
    id: jobCards.id, woId: jobCards.woId, status: jobCards.status, sequence: jobCards.sequence, skippedAt: jobCards.skippedAt,
    woStatus: workOrders.status, stepKind: routingOperations.workType, operationType: operations.operationType,
  }).from(jobCards)
    .innerJoin(workOrders, eq(workOrders.id, jobCards.woId))
    .innerJoin(operations, eq(operations.id, jobCards.operationId))
    .leftJoin(routingOperations, eq(routingOperations.id, jobCards.routingOperationId))
    .where(and(eq(jobCards.id, jobCardId), eq(jobCards.woId, woId))).for('update', { of: jobCards }).limit(1)
  if (!c) throw new AppError('That setup is not on this work order — reload', 404)
  if (!(OPEN_WO as readonly string[]).includes(c.woStatus)) throw new AppError(`The work order is ${c.woStatus.toLowerCase()}`, 409)
  if (c.skippedAt) throw new AppError(`Op ${c.sequence} is skipped on this work order`, 409)
  if (c.status === 'COMPLETED' || c.status === 'IN_PROGRESS') throw new AppError(`Op ${c.sequence} has started — it stays where it is`, 409)
  const tasks = await tx.select({ id: lotTasks.id, status: lotTasks.status, qtyOk: lotTasks.qtyOk, qtyRejected: lotTasks.qtyRejected, sentAt: lotTasks.sentAt })
    .from(lotTasks).where(and(eq(lotTasks.jobCardId, jobCardId), ne(lotTasks.status, 'CANCELLED')))
  if (tasks.some(t => !['OPEN', 'ASSIGNED'].includes(t.status) || n(t.qtyOk) + n(t.qtyRejected) > 0 || t.sentAt)) {
    throw new AppError(`Op ${c.sequence} has started on this lot — it stays where it is`, 409)
  }
  const kind = c.stepKind ? workTypeOf({ workType: c.stepKind }, c.operationType) : workTypeOf({}, c.operationType)
  if (!outside && kind === 'OUTSIDE') throw new AppError(`Op ${c.sequence} is an outside-only operation`, 409)
  if (outside && vendorId) {
    const [v] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, vendorId)).limit(1)
    if (!v) throw new AppError('Vendor not found', 404)
  }
  // The work order's own copy of the step; its tasks (one per lot) follow
  await tx.update(jobCards).set(outside
    ? { isExternal: true, workType: 'OUTSIDE', vendorId, machineId: null }
    : { isExternal: false, workType: kind === 'MANUAL' ? 'MANUAL' : 'MACHINE', vendorId: null })
    .where(eq(jobCards.id, jobCardId))
  if (tasks.length) {
    await tx.update(lotTasks).set(outside
      ? { isExternal: true, vendorId, machineId: null, operatorId: null, status: 'OPEN', queueRank: 0, assignedAt: null }
      : { isExternal: false, vendorId: null, updatedAt: new Date() })
      .where(and(eq(lotTasks.jobCardId, jobCardId), notInArray(lotTasks.status, ['DONE', 'CANCELLED'])))
  }
  return { jobCardId, outside, vendorId: outside ? vendorId : null, tasks: tasks.length }
})
