// Quote items (Sales → Quote Items): a rough quotation for a lead in minutes. A temporary part with its steps — the
// machine each runs on and its times — priced like the item costing: time per piece (cycle + load + unload) × the
// machine's hour rate (its own, else its type's; hand work at the labour rate), plus the step's other cost; setup is
// not in the piece price (the shop's rule) and is shown for reference. + material and other cost per piece, + margin.
import { desc, eq, ilike, inArray, or, sql } from 'drizzle-orm'
import { writeAudit } from '@/services/auditLog'
import { db } from '@/config/database'
import { machines, operations, quickQuoteSteps, quickQuotes, routingOperations, vendors } from '@/db/schema'
import { insertVendor } from '@/modules/master/vendorCode'
import { insertItem } from '@/modules/master/masterWrites'
import { ensureItemRouting } from '@/modules/master/itemRouting'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { getMachineTypeRates } from '@/modules/master/machineRates'
import { getCostingSettings } from '@/services/costingSettings'
import { rulesOf } from '@/services/companySettings'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const n = (v: unknown) => Number(v ?? 0) || 0

export interface Charge { name: string; amount: number }
const charges = (v: unknown): Charge[] => (Array.isArray(v) ? v : []).map((c: { name?: unknown; amount?: unknown }) => ({ name: String(c?.name ?? '').trim(), amount: n(c?.amount) })).filter(c => c.name || c.amount)

export interface QuickStepInput {
  name: string; machineId?: string | null; setupMin?: number | null; cycleMin?: number | null; loadMin?: number | null; unloadMin?: number | null
  otherCost?: number | null; otherCostNote?: string | null
  /** Machine ₹ per piece typed directly (instead of time × rate) */
  machinePrice?: number | null
}
export interface QuickQuoteInput {
  leadName: string; customerId?: string | null; contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null; leadAddress?: string | null
  itemName: string; partNo?: string | null; drawingNo?: string | null; material?: string | null; qty: number
  materialCostPerPiece?: number | null; otherCostPerPiece?: number | null; otherCostNote?: string | null; marginPct?: number | null
  perPieceCharges?: Charge[]; oneTimeCharges?: Charge[]; gstPct?: number | null
  validityDays?: number | null; notes?: string | null; status?: 'DRAFT' | 'SENT' | 'WON' | 'LOST'; steps: QuickStepInput[]
}

/** The price: per step its rate and cost, per piece cost, margin, price, total */
export const priceQuote = async (q: { qty: number; materialCostPerPiece: unknown; otherCostPerPiece: unknown; marginPct: unknown; perPieceCharges?: unknown; oneTimeCharges?: unknown; gstPct?: unknown }, steps: (QuickStepInput & { machineCode?: string | null; machineType?: string | null })[]) => {
  const [rates, settings] = await Promise.all([getMachineTypeRates(), getCostingSettings()])
  const lines = steps.map((s, i) => {
    const machine = s.machineId ? rates.flatMap(t => t.machines.map(m => ({ ...m, type: t }))).find(m => m.id === s.machineId) : undefined
    const typeRate = machine?.type ?? (s.machineType ? rates.find(t => t.machineType === s.machineType) : undefined)
    const rate = (machine && machine.rate > 0 ? machine.rate : null) ?? typeRate?.rate ?? (s.machineId ? null : settings.labourRatePerHour || null)
    const setupRate = machine?.setupRate ?? typeRate?.setupRate ?? rate
    const pieceMin = n(s.cycleMin) + n(s.loadMin) + n(s.unloadMin)
    // A machine price typed for the step wins over time × rate
    const typed = s.machinePrice === null || s.machinePrice === undefined || (s.machinePrice as unknown) === '' ? null : n(s.machinePrice)
    const timeCost = typed !== null ? r2(typed) : r2(pieceMin * (rate ?? 0) / 60)
    return {
      sequence: i + 1, name: s.name, machineId: s.machineId ?? null, machineCode: machine?.code ?? s.machineCode ?? null,
      rate, rateSource: machine && machine.rate > 0 ? 'MACHINE' : typeRate?.rate ? 'TYPE' : rate ? 'LABOUR' : null,
      setupMin: n(s.setupMin), cycleMin: n(s.cycleMin), loadMin: n(s.loadMin), unloadMin: n(s.unloadMin), pieceMin: r2(pieceMin),
      timeCost, otherCost: r2(n(s.otherCost)), otherCostNote: s.otherCostNote ?? null,
      costPerPiece: r2(timeCost + n(s.otherCost)),
      /** The setup's cost once — for reference, not in the price */
      setupInfo: r2(n(s.setupMin) * (setupRate ?? 0) / 60),
      priceTyped: typed !== null,
      missingRate: typed === null && pieceMin > 0 && !rate,
    }
  })
  const machining = r2(lines.reduce((t, l) => t + l.costPerPiece, 0))
  const perPiece = charges(q.perPieceCharges)
  const oneTime = charges(q.oneTimeCharges)
  const other = r2(n(q.otherCostPerPiece) + perPiece.reduce((t, c) => t + c.amount, 0))
  const oneTimeTotal = r2(oneTime.reduce((t, c) => t + c.amount, 0))
  const cost = r2(n(q.materialCostPerPiece) + machining + other)
  const marginPct = n(q.marginPct)
  const price = r2(cost * (1 + marginPct / 100))
  const qty = Math.max(1, Math.floor(n(q.qty)))
  return {
    lines, material: r2(n(q.materialCostPerPiece)), machining, other, perPieceCharges: perPiece, oneTimeCharges: oneTime, oneTimeTotal, cost, marginPct,
    // total = the pieces + the one-time charges
    margin: r2(price - cost), price, qty, piecesTotal: r2(price * qty), total: r2(price * qty + oneTimeTotal),
    // GST on the total, and the total with GST
    gstPct: n(q.gstPct ?? 18), gstAmount: r2((price * qty + oneTimeTotal) * n(q.gstPct ?? 18) / 100), grandTotal: r2((price * qty + oneTimeTotal) * (1 + n(q.gstPct ?? 18) / 100)),
    setupInfo: r2(lines.reduce((t, l) => t + l.setupInfo, 0)),
    warnings: lines.filter(l => l.missingRate).map(l => `${l.name}: the machine has no hour rate yet — its time is not priced`),
  }
}

const head = {
  id: quickQuotes.id, quoteNo: quickQuotes.quoteNo, leadName: quickQuotes.leadName, customerId: quickQuotes.customerId, customerName: vendors.name,
  contactName: quickQuotes.contactName, contactPhone: quickQuotes.contactPhone, contactEmail: quickQuotes.contactEmail, leadAddress: quickQuotes.leadAddress,
  itemName: quickQuotes.itemName, partNo: quickQuotes.partNo, drawingNo: quickQuotes.drawingNo, material: quickQuotes.material, qty: quickQuotes.qty,
  materialCostPerPiece: quickQuotes.materialCostPerPiece, otherCostPerPiece: quickQuotes.otherCostPerPiece, otherCostNote: quickQuotes.otherCostNote,
  perPieceCharges: quickQuotes.perPieceCharges, oneTimeCharges: quickQuotes.oneTimeCharges,
  marginPct: quickQuotes.marginPct, gstPct: quickQuotes.gstPct, validityDays: quickQuotes.validityDays, notes: quickQuotes.notes, status: quickQuotes.status,
  convertedItemId: quickQuotes.convertedItemId,
  createdAt: quickQuotes.createdAt, updatedAt: quickQuotes.updatedAt,
}

export const getQuickQuote = async (id: string) => {
  const [q] = await db.select(head).from(quickQuotes).leftJoin(vendors, eq(quickQuotes.customerId, vendors.id)).where(eq(quickQuotes.id, id)).limit(1)
  if (!q) throw new AppError('Quote item not found', 404)
  const steps = await db.select({
    id: quickQuoteSteps.id, sequence: quickQuoteSteps.sequence, name: quickQuoteSteps.name, machineId: quickQuoteSteps.machineId,
    machineCode: machines.code, machineName: machines.name, machineType: machines.machineType,
    setupMin: quickQuoteSteps.setupMin, cycleMin: quickQuoteSteps.cycleMin, loadMin: quickQuoteSteps.loadMin, unloadMin: quickQuoteSteps.unloadMin,
    otherCost: quickQuoteSteps.otherCost, otherCostNote: quickQuoteSteps.otherCostNote, machinePrice: quickQuoteSteps.machinePrice,
  }).from(quickQuoteSteps).leftJoin(machines, eq(quickQuoteSteps.machineId, machines.id))
    .where(eq(quickQuoteSteps.quoteId, id)).orderBy(quickQuoteSteps.sequence)
  const priced = await priceQuote(q, steps.map(s => ({ ...s, setupMin: n(s.setupMin), cycleMin: n(s.cycleMin), loadMin: n(s.loadMin), unloadMin: n(s.unloadMin), otherCost: n(s.otherCost), machinePrice: s.machinePrice == null ? null : n(s.machinePrice) })))
  return { ...q, steps, priced }
}

/** One page of quote items (newest first) with the price of each. Steps of the whole page are read in one query. */
export const listQuickQuotes = async (search?: string, page = 1, pageSize = 25) => {
  const where = search ? or(ilike(quickQuotes.quoteNo, `%${search}%`), ilike(quickQuotes.leadName, `%${search}%`), ilike(quickQuotes.itemName, `%${search}%`), ilike(quickQuotes.partNo, `%${search}%`)) : undefined
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(quickQuotes).where(where)
  const rows = await db.select(head).from(quickQuotes).leftJoin(vendors, eq(quickQuotes.customerId, vendors.id))
    .where(where).orderBy(desc(quickQuotes.createdAt)).limit(pageSize).offset((page - 1) * pageSize)
  const allSteps = rows.length ? await db.select().from(quickQuoteSteps).where(inArray(quickQuoteSteps.quoteId, rows.map(r => r.id))).orderBy(quickQuoteSteps.sequence) : []
  const out = []
  for (const q of rows) {
    const steps = allSteps.filter(s => s.quoteId === q.id)
    const p = await priceQuote(q, steps.map(s => ({ ...s, setupMin: n(s.setupMin), cycleMin: n(s.cycleMin), loadMin: n(s.loadMin), unloadMin: n(s.unloadMin), otherCost: n(s.otherCost), machinePrice: s.machinePrice == null ? null : n(s.machinePrice) })))
    out.push({ ...q, price: p.price, total: p.total, steps: steps.length })
  }
  return { rows: out, total, page, pageSize }
}

const values = (d: QuickQuoteInput) => ({
  leadName: d.leadName.trim(), customerId: d.customerId ?? null, contactName: d.contactName ?? null, contactPhone: d.contactPhone ?? null,
  contactEmail: d.contactEmail ?? null, leadAddress: d.leadAddress ?? null, itemName: d.itemName.trim(), partNo: d.partNo ?? null,
  drawingNo: d.drawingNo ?? null, material: d.material ?? null, qty: Math.max(1, Math.floor(d.qty)),
  materialCostPerPiece: String(n(d.materialCostPerPiece)), otherCostPerPiece: String(n(d.otherCostPerPiece)), otherCostNote: d.otherCostNote ?? null,
  perPieceCharges: charges(d.perPieceCharges), oneTimeCharges: charges(d.oneTimeCharges),
  marginPct: String(d.marginPct ?? 20), gstPct: String(d.gstPct ?? 18), validityDays: d.validityDays ?? 15, notes: d.notes ?? null, ...(d.status ? { status: d.status } : {}),
})

export const saveQuickQuote = async (id: string | null, d: QuickQuoteInput, userId: string | null) => {
  const qid = await db.transaction(async (tx) => {
    let quoteId = id
    if (quoteId) {
      const [ok] = await tx.update(quickQuotes).set({ ...values(d), updatedAt: new Date() }).where(eq(quickQuotes.id, quoteId)).returning({ id: quickQuotes.id })
      if (!ok) throw new AppError('Quote item not found', 404)
      await tx.delete(quickQuoteSteps).where(eq(quickQuoteSteps.quoteId, quoteId))
    } else {
      const [q] = await tx.insert(quickQuotes).values({ ...values(d), quoteNo: await generateNumber('QUICK_QUOTE', tx), createdBy: userId }).returning({ id: quickQuotes.id })
      quoteId = q.id
    }
    const steps = d.steps.filter(s => s.name?.trim())
    if (steps.length) {
      await tx.insert(quickQuoteSteps).values(steps.map((s, i) => ({
        quoteId: quoteId!, sequence: i + 1, name: s.name.trim(), machineId: s.machineId ?? null,
        setupMin: s.setupMin == null ? null : String(s.setupMin), cycleMin: s.cycleMin == null ? null : String(s.cycleMin),
        loadMin: s.loadMin == null ? null : String(s.loadMin), unloadMin: s.unloadMin == null ? null : String(s.unloadMin),
        otherCost: s.otherCost == null ? null : String(s.otherCost), otherCostNote: s.otherCostNote ?? null,
        machinePrice: s.machinePrice == null ? null : String(s.machinePrice),
      })))
    }
    return quoteId!
  })
  return getQuickQuote(qid)
}

export const deleteQuickQuote = async (id: string, userId: string | null) => {
  await db.transaction(async (tx) => {
    const [q] = await tx.select({ quoteNo: quickQuotes.quoteNo, leadName: quickQuotes.leadName, itemName: quickQuotes.itemName, status: quickQuotes.status }).from(quickQuotes).where(eq(quickQuotes.id, id))
    if (!q) throw new AppError('Quote item not found', 404)
    await tx.delete(quickQuotes).where(eq(quickQuotes.id, id))
    await writeAudit(tx, { userId, action: 'DELETE', entityType: 'quick_quote', entityId: id, oldValues: q })
  })
}

/**
 * The price per piece in parts for the customer: material, machining, each every-piece charge — each with the margin
 * spread in (× (1 + margin %)), the last part taking the rounding, so the parts add up to the price exactly. Neither
 * the cost nor the margin shows.
 */
const buildUpOf = (p: Awaited<ReturnType<typeof priceQuote>>) => {
  const k = 1 + p.marginPct / 100
  const parts = [
    { name: 'Material', amount: p.material },
    { name: 'Machining', amount: p.machining },
    ...p.perPieceCharges.map(c => ({ name: c.name, amount: c.amount })),
    { name: 'Other', amount: r2(p.other - p.perPieceCharges.reduce((t, c) => t + c.amount, 0)) },
  ].filter(x => x.amount > 0.004).map(x => ({ name: x.name, amount: r2(x.amount * k) }))
  const diff = r2(p.price - parts.reduce((t, x) => t + x.amount, 0))
  if (parts.length && Math.abs(diff) > 0) parts[parts.length - 1].amount = r2(parts[parts.length - 1].amount + diff)
  return parts
}

/** The printed rough quotation: the lead, the part, qty, price per piece and total — no internal costs */
export const quickQuotePrint = async (id: string) => {
  const q = await getQuickQuote(id)
  const company = await companyDetails()
  return {
    quoteNo: q.quoteNo, date: q.updatedAt, validityDays: q.validityDays, status: q.status,
    lead: { name: q.customerName ?? q.leadName, contact: q.contactName, phone: q.contactPhone, email: q.contactEmail, address: q.leadAddress },
    item: { name: q.itemName, partNo: q.partNo, drawingNo: q.drawingNo, material: q.material },
    operations: q.steps.map(s => s.name),
    qty: q.priced.qty, price: q.priced.price, piecesTotal: q.priced.piecesTotal, oneTimeCharges: q.priced.oneTimeCharges, total: q.priced.total, notes: q.notes, company,
    gstPct: q.priced.gstPct, gstAmount: q.priced.gstAmount, grandTotal: q.priced.grandTotal,
    buildUp: buildUpOf(q.priced),
  }
}

/** The machines a step can run on, with their hour rate (for the picker) */
export const quoteMachines = async () => {
  const rates = await getMachineTypeRates()
  const rows = await db.select({ id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType })
    .from(machines).where(eq(machines.isActive, true)).orderBy(machines.code)
  return rows.map(m => {
    const t = rates.find(r => r.machineType === m.machineType)
    const own = t?.machines.find(x => x.id === m.id)
    return { ...m, typeName: t?.name ?? m.machineType, rate: own && own.rate > 0 ? own.rate : t?.rate ?? null, setupRate: own?.setupRate ?? t?.setupRate ?? null }
  })
}

export const quickQuoteDefaults = async () => ({
  marginPct: (await getCostingSettings()).defaultMarginPercent, labourRate: (await getCostingSettings()).labourRatePerHour,
  gstPct: (await rulesOf('invoicing')).defaultGstRate,
})

/** Roles that may not see costs get the price only (no hour rates, no cost build-up) */
export const priceOnly = <T extends { priced?: Awaited<ReturnType<typeof priceQuote>> }>(q: T) => q.priced ? {
  ...q, priced: { ...q.priced, lines: q.priced.lines.map(l => ({ sequence: l.sequence, name: l.name, machineId: l.machineId, machineCode: l.machineCode, pieceMin: l.pieceMin })), material: null, machining: null, other: null, cost: null, margin: null, setupInfo: null },
} : q

/** The operation type of a step done by hand, from its name; hand work that is not deburring, inspection or assembly is filed as assembly (the generic hand type), never as deburring. */
export const handOperationType = (name: string): 'DEBURRING' | 'INSPECTION' | 'ASSEMBLY' =>
  /deburr|burr|edge break/i.test(name) ? 'DEBURRING' : /inspect|check|measure/i.test(name) ? 'INSPECTION' : 'ASSEMBLY'

export interface ConvertInput {
  itemType: 'JOB_WORK' | 'IN_HOUSE'
  /** The customer the item is for: the quote's, picked now, or a new one made from the lead */
  customerId?: string | null
  newCustomer?: boolean
}

/**
 * The lead is won: the temporary part becomes a real item — the customer (made from the lead when new), the item with
 * the next item code, and a DRAFT routing from the steps (operation by name, made when missing; machine, setup /
 * cycle / load / unload, other cost). Engineering then adds the drawing and approves the routing as for any item.
 */
export const convertQuickQuote = async (id: string, input: ConvertInput, userId: string | null) => {
  const q = await getQuickQuote(id)
  if (q.convertedItemId) throw new AppError('This quote item is already an item', 409)
  const result = await db.transaction(async (tx) => {
    // Two people pressing Convert at once: the second waits here and then sees the quote already converted
    const [lock] = await tx.select({ converted: quickQuotes.convertedItemId }).from(quickQuotes).where(eq(quickQuotes.id, id)).for('update')
    if (!lock) throw new AppError('Quote item not found', 404)
    if (lock.converted) throw new AppError('This quote item is already an item', 409)
    let customerId = input.customerId ?? q.customerId ?? null
    if (!customerId && input.newCustomer) {
      const made = await insertVendor(tx, {
        name: q.leadName, contactPerson: q.contactName, phone: q.contactPhone?.slice(0, 20) ?? null, email: q.contactEmail, address: q.leadAddress,
      })
      customerId = made.id
    }
    if (input.itemType === 'JOB_WORK' && !customerId) throw new AppError('A job-work item belongs to a customer — pick the customer or make one from the lead', 422)
    const item = await insertItem(tx, {
      itemType: input.itemType, name: q.itemName, customerPartNo: q.partNo, drawingNo: q.drawingNo, materialSpec: q.material,
      customerId: customerId ?? null,
    } as never)
    const routingId = await ensureItemRouting(tx, item.id, userId)
    for (const st of q.steps) {
      // The operation by its name, made when the shop has none yet
      const byHand = !st.machineId
      const [found] = await tx.select({ id: operations.id }).from(operations).where(sql`lower(${operations.name}) = lower(${st.name.trim()})`).limit(1)
      let operationId = found?.id
      if (!operationId) {
        const base = st.name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'OP'
        let code = base
        for (let i = 2; (await tx.select({ id: operations.id }).from(operations).where(eq(operations.code, code)).limit(1)).length; i++) code = `${base}-${i}`
        const [op] = await tx.insert(operations).values({ code, name: st.name, operationType: byHand ? handOperationType(st.name) : 'MACHINING' }).returning({ id: operations.id })
        operationId = op.id
      }
      await tx.insert(routingOperations).values({
        routingId, sequence: st.sequence * 10, operationId, workType: byHand ? 'MANUAL' : 'MACHINE',
        machineId: st.machineId, machineType: st.machineType ?? null,
        setupTimeMin: st.setupMin, cycleTimeMin: st.cycleMin, loadUnloadTimeMin: st.loadMin, unloadTimeMin: st.unloadMin,
        otherCostPerPiece: st.otherCost, otherCostNote: st.otherCostNote,
      } as never)
    }
    await tx.update(quickQuotes).set({ convertedItemId: item.id, status: 'WON', customerId: customerId ?? q.customerId, updatedAt: new Date() }).where(eq(quickQuotes.id, id))
    return { itemId: item.id, itemCode: item.code, customerId }
  })
  return result
}

/** Charge names used before (most used first) plus the common ones — the pick list on the form */
export const chargeNames = async () => {
  const used = async (col: 'per_piece_charges' | 'one_time_charges') => (await db.execute(sql`
    select c->>'name' as name, count(*)::int as n from quick_quotes q, jsonb_array_elements(q.${sql.raw(col)}) c
    where coalesce(c->>'name', '') <> '' group by 1 order by 2 desc, 1 limit 100`) as unknown as { name: string }[]).map(r => r.name)
  const merge = (a: string[], b: string[]) => [...new Map([...a, ...b].map(x => [x.trim().toLowerCase(), x.trim()])).values()]
  return {
    perPiece: merge(await used('per_piece_charges'), ['Material', 'Packing', 'Freight', 'Coating', 'Plating', 'Heat treatment', 'Grinding', 'Inspection']),
    oneTime: merge(await used('one_time_charges'), ['Fixture', 'Programming', 'Pattern', 'Tooling', 'CMM report', 'First article inspection', 'Gauge']),
  }
}
