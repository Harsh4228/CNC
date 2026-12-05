import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, asc, count, desc, ilike, or, inArray, isNull, gte, lt, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { rfqs, rfqItems, quotations, quotationItems, salesOrders, soItems, items, vendors } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { redact } from '@/utils/visibility'
import { getCostingSettings, getQuoteTerms } from '@/services/costingSettings'
import { getMachineTypeRates } from '@/modules/master/machineRates'
import { findPrimaryRevision, type Db } from '@/modules/engineering/drawingLinks'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { assertItemsForCustomer } from '@/modules/master/itemRules'
import { getTenantSettings } from '@/modules/admin/tenantSettings'
import { env } from '@/config/env'
import { activeRouting } from '../quoteCosting'
import type { CreateQuotation, UpdateQuotation, RejectQuotation, ListParams } from '../sales.validation'
import {
  DEFAULT_TAX_PCT, round, num, pageOf, whereOf, nonEmpty, customerRef, itemRef, assertActiveCustomer,
  startOfToday, daysFromNow, quotationRules,
} from '../sales.helpers'
import { pricingDefaults, costedLine, quotationLineValues, recalcQuotationTotal } from '../quotationPricing'
import { currentTenant } from '@/platform/context'

type QuotationStatus = typeof quotations.$inferSelect['status']

/** Subtotal → discount → tax → grand total. */
const quotationSummary = (subtotal: number, discountPct: number, taxPct: number) => {
  const discountAmount = round(subtotal * (discountPct / 100))
  const taxableAmount = round(subtotal - discountAmount)
  const taxAmount = round(taxableAmount * (taxPct / 100))
  return {
    subtotal: round(subtotal),
    discountPct,
    discountAmount,
    taxableAmount,
    taxPct,
    taxAmount,
    grandTotal: round(taxableAmount + taxAmount),
  }
}

/** Letterhead for customer documents: Admin → Settings (company), else the name the company signed up with. */
/** Our address as printed: the address, then the city / district and PIN code from the settings (unless already in it) */
export const printedAddress = (address: string | null | undefined, city: string | null | undefined, pincode: string | null | undefined) => {
  const base = (address ?? '').trim()
  const has = (x: string) => base.toLowerCase().includes(x.toLowerCase())
  const tail = [city && !has(city) ? city.trim() : null, pincode && !has(pincode) ? pincode.trim() : null].filter(Boolean).join(' - ')
  return [base, tail].filter(Boolean).join(base && tail ? ', ' : '') || null
}

export const companyDetails = async () => {
  const t = await getTenantSettings()
  return {
    name: t.company_name || currentTenant().name,
    gstNumber: t.gst_number || null,
    address: printedAddress(t.address, t.city, t.pincode),
    phone: t.phone || null,
    email: t.email || null,
    /** The city of "Subject to <city> jurisdiction" on challans */
    city: t.city || null,
    logoUrl: t.logo_url || null,
    /** Printed on documents: the company's document logo, else its logo */
    printLogoUrl: t.print_logo_url || t.logo_url || null,
  }
}

// ── Quotation life cycle helpers ─────────────────────────────────────────────
/** A DRAFT / SENT quote past its valid-until day reads as EXPIRED (the stored status is left as is). */
const effectiveStatus = (status: QuotationStatus, validUntil: Date | null): QuotationStatus =>
  (status === 'DRAFT' || status === 'SENT') && validUntil && validUntil < startOfToday() ? 'EXPIRED' : status

/** List filter matching effectiveStatus. */
const quotationStatusWhere = (status?: string) => {
  if (!status) return undefined
  const today = startOfToday()
  if (status === 'EXPIRED') {
    return or(eq(quotations.status, 'EXPIRED'), and(inArray(quotations.status, ['DRAFT', 'SENT']), lt(quotations.validUntil, today)))
  }
  if (status === 'DRAFT' || status === 'SENT') {
    return and(eq(quotations.status, status), or(isNull(quotations.validUntil), gte(quotations.validUntil, today)))
  }
  return eq(quotations.status, status as QuotationStatus)
}

/** Current routing / drawing of each item, to compare with what the lines were priced from. */
const currentItemState = async (itemIds: string[]) => {
  const states = await Promise.all([...new Set(itemIds)].map(async itemId => {
    const [routing, drawing] = await Promise.all([activeRouting(itemId), findPrimaryRevision(db, itemId)])
    return [itemId, { routing, drawing }] as const
  }))
  return new Map(states)
}

interface LineForCheck {
  id: string; itemId: string; itemCode: string | null; routingId: string | null
  drawingRevisionId: string | null; isEstimate: boolean; costedAt: Date | null
}

/**
 * Readiness of each line against today's routing / drawing:
 *  - blockers stop Send / Accept (routing needs review, estimate on a routing that is still not approved
 *    or was changed after costing)
 *  - warnings only inform (drawing or routing changed since costing → recalculate)
 *  - estimateResolved: estimate lines whose routing got approved since, unchanged (the flag can be cleared)
 */
const checkLines = async (lines: LineForCheck[]) => {
  const state = await currentItemState(lines.map(l => l.itemId))
  const perLine = lines.map(l => {
    const { routing, drawing } = state.get(l.itemId)!
    const code = l.itemCode ?? 'Item'
    // The steps were edited after this line was costed (or the item's routing is a different one)
    const routingChanged = !!l.routingId && (
      !routing || routing.id !== l.routingId || (!!l.costedAt && routing.updatedAt > l.costedAt)
    )
    const estimateResolved = l.isEstimate && !routingChanged && !!routing?.approvedAt
    const flags = {
      id: l.id,
      needsReview: !!routing?.needsReview,
      isEstimate: l.isEstimate && !estimateResolved,
      estimateResolved,
      drawingChanged: !!drawing && !!l.drawingRevisionId && drawing.id !== l.drawingRevisionId,
      routingChanged,
      currentDrawingRevision: drawing?.revision ?? null,
      blockers: [] as string[],
      warnings: [] as string[],
    }
    if (flags.needsReview) flags.blockers.push(`${code}: routing needs review (drawing changed)`)
    if (flags.isEstimate) {
      flags.blockers.push(routingChanged
        ? `${code}: routing changed after costing — recalculate`
        : `${code}: priced from a routing that is not approved yet`)
    }
    if (flags.drawingChanged) flags.warnings.push(`${code}: drawing is now rev ${drawing!.revision} — recalculate`)
    if (routingChanged && !flags.isEstimate) flags.warnings.push(`${code}: routing changed since costing — recalculate`)
    return flags
  })
  return perLine
}

const lineCheckCols = {
  id: quotationItems.id, itemId: quotationItems.itemId, itemCode: items.code, routingId: quotationItems.routingId,
  drawingRevisionId: quotationItems.drawingRevisionId, isEstimate: quotationItems.isEstimate, costedAt: quotationItems.costedAt,
}

/** Why a quote can't go out (send / accept); clears estimate flags whose routing got approved meanwhile. */
const assertReadyToIssue = async (tx: Db, quot: { id: string; status: QuotationStatus; validUntil: Date | null }, action: string) => {
  if (quot.status === 'SUPERSEDED') throw new AppError(`Cannot ${action} a superseded quotation — use the latest revision`, 400)
  if (effectiveStatus(quot.status, quot.validUntil) === 'EXPIRED') {
    throw new AppError(`Quotation expired on ${quot.validUntil!.toISOString().slice(0, 10)} — extend its validity first`, 400)
  }
  const lines = await tx.select(lineCheckCols).from(quotationItems)
    .leftJoin(items, eq(quotationItems.itemId, items.id))
    .where(eq(quotationItems.quotationId, quot.id))
  if (!lines.length) throw new AppError(`Add at least one item before you ${action} the quotation`, 400)
  const checks = await checkLines(lines)
  const resolved = checks.filter(c => c.estimateResolved).map(c => c.id)
  if (resolved.length) await tx.update(quotationItems).set({ isEstimate: false }).where(inArray(quotationItems.id, resolved))
  const blockers = checks.flatMap(c => c.blockers)
  if (blockers.length) throw new AppError(`Cannot ${action}: ${blockers.join('; ')}`, 422)
}

export const quotationController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(quotations, ['id', 'quotNo', 'rfqId', 'customerId', 'validUntil', 'revisionNo', 'totalAmount', 'createdAt']),
        status: { kind: 'text', expression: sql`case when ${quotations.status} in ('DRAFT', 'SENT') and ${quotations.validUntil} < ${startOfToday()} then 'EXPIRED' else ${quotations.status}::text end` },
        'customer.name': vendors.name, 'customer.code': vendors.code,
      }, quotations.id)
      const params = req.query as unknown as ListParams
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        quotationStatusWhere(params.status),
        params.customerId ? eq(quotations.customerId, params.customerId) : undefined,
        params.search ? or(ilike(quotations.quotNo, `%${params.search}%`), ilike(vendors.name, `%${params.search}%`)) : undefined,
      ]))

      const rows = await db
        .select({
          id: quotations.id,
          quotNo: quotations.quotNo,
          rfqId: quotations.rfqId,
          customerId: quotations.customerId,
          validUntil: quotations.validUntil,
          status: quotations.status,
          revisionNo: quotations.revisionNo,
          totalAmount: quotations.totalAmount,
          createdAt: quotations.createdAt,
          customerName: vendors.name,
          customerCode: vendors.code,
        })
        .from(quotations)
        .leftJoin(vendors, eq(quotations.customerId, vendors.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(quotations.createdAt)))

      const [{ total }] = await db
        .select({ total: count() })
        .from(quotations)
        .leftJoin(vendors, eq(quotations.customerId, vendors.id))
        .where(where)

      const itemsOut = rows.map(({ customerName, customerCode, ...q }) => ({
        ...q,
        status: effectiveStatus(q.status, q.validUntil),
        customer: customerRef(q.customerId, customerName, customerCode),
      }))
      paginated(res, itemsOut, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [quot] = await db
        .select({
          id: quotations.id,
          quotNo: quotations.quotNo,
          rfqId: quotations.rfqId,
          customerId: quotations.customerId,
          validUntil: quotations.validUntil,
          status: quotations.status,
          revisionNo: quotations.revisionNo,
          rootQuotationId: quotations.rootQuotationId,
          totalAmount: quotations.totalAmount,
          discountPct: quotations.discountPct,
          taxPct: quotations.taxPct,
          notes: quotations.notes,
          paymentTerms: quotations.paymentTerms,
          deliveryTerms: quotations.deliveryTerms,
          freightTerms: quotations.freightTerms,
          otherTerms: quotations.otherTerms,
          lostReason: quotations.lostReason,
          lostNote: quotations.lostNote,
          competitorPrice: quotations.competitorPrice,
          createdAt: quotations.createdAt,
          customerName: vendors.name,
          customerCode: vendors.code,
        })
        .from(quotations)
        .leftJoin(vendors, eq(quotations.customerId, vendors.id))
        .where(eq(quotations.id, id))
        .limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)

      const itemRows = await db
        .select({
          id: quotationItems.id,
          itemId: quotationItems.itemId,
          qty: quotationItems.qty,
          lotSize: quotationItems.lotSize,
          materialCost: quotationItems.materialCost,
          machineCost: quotationItems.machineCost,
          toolingCost: quotationItems.toolingCost,
          outsourcingCost: quotationItems.outsourcingCost,
          handlingCost: quotationItems.handlingCost,
          otherCost: quotationItems.otherCost,
          scrapPct: quotationItems.scrapPct,
          nreCost: quotationItems.nreCost,
          overheadPct: quotationItems.overheadPct,
          overheadCost: quotationItems.overheadCost,
          marginPct: quotationItems.marginPct,
          packingPct: quotationItems.packingPct,
          freightCost: quotationItems.freightCost,
          unitPrice: quotationItems.unitPrice,
          totalPrice: quotationItems.totalPrice,
          routingId: quotationItems.routingId,
          drawingRevisionId: quotationItems.drawingRevisionId,
          drawingNo: quotationItems.drawingNo,
          drawingRevision: quotationItems.drawingRevision,
          isEstimate: quotationItems.isEstimate,
          costBreakdown: quotationItems.costBreakdown,
          costedAt: quotationItems.costedAt,
          itemName: items.name,
          itemCode: items.code,
        })
        .from(quotationItems)
        .leftJoin(items, eq(quotationItems.itemId, items.id))
        .where(eq(quotationItems.quotationId, id))

      const rootId = quot.rootQuotationId ?? quot.id
      const [checks, family] = await Promise.all([
        checkLines(itemRows),
        db.select({
          id: quotations.id, quotNo: quotations.quotNo, revisionNo: quotations.revisionNo, status: quotations.status,
          validUntil: quotations.validUntil, totalAmount: quotations.totalAmount, createdAt: quotations.createdAt,
        })
          .from(quotations)
          .where(or(eq(quotations.id, rootId), eq(quotations.rootQuotationId, rootId)))
          .orderBy(asc(quotations.revisionNo)),
      ])
      const checkById = new Map(checks.map(c => [c.id, c]))
      const status = effectiveStatus(quot.status, quot.validUntil)
      const open = status === 'DRAFT' || status === 'SENT'
      const blockers = [
        ...(status === 'EXPIRED' ? ['Quotation has expired — extend its validity'] : []),
        ...(open && !itemRows.length ? ['No items'] : []),
        ...(open ? checks.flatMap(c => c.blockers) : []),
      ]

      const subtotal = itemRows.reduce((s, r) => s + num(r.totalPrice), 0)
      const { customerName, customerCode, ...rest } = quot
      const lines = itemRows.map(({ itemName, itemCode, ...r }) => {
        const { id: _id, blockers: _b, estimateResolved: _e, ...check } = checkById.get(r.id)!
        return { ...r, item: itemRef(itemName, itemCode), check }
      })
      const revisions = family.map(f => ({ ...f, status: effectiveStatus(f.status, f.validUntil) }))
      const result = {
        ...rest,
        status,
        storedStatus: quot.status,
        customer: customerRef(quot.customerId, customerName, customerCode),
        items: lines,
        revisions,
        isLatestRevision: family[family.length - 1]?.id === quot.id,
        blockers,
        summary: quotationSummary(subtotal, num(quot.discountPct), quot.taxPct == null ? DEFAULT_TAX_PCT : num(quot.taxPct)),
      }
      success(res, redact(req.user?.role, result, quotationRules))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateQuotation
      const createdBy = req.user!.userId
      await assertActiveCustomer(data.customerId)
      const { discountPct, taxPct, validUntil, ...rest } = data
      const [{ quoteValidityDays }, terms] = await Promise.all([getCostingSettings(), getQuoteTerms()])
      const quotNo = await generateNumber('QUOTATION')
      const [quot] = await db.insert(quotations).values({
        ...rest,
        // Terms not given start from Quote settings (blank fields arrive as null)
        paymentTerms: rest.paymentTerms ?? terms.paymentTerms,
        deliveryTerms: rest.deliveryTerms ?? terms.deliveryTerms,
        freightTerms: rest.freightTerms ?? terms.freightTerms,
        otherTerms: rest.otherTerms ?? terms.otherTerms,
        quotNo,
        createdBy,
        validUntil: validUntil ?? daysFromNow(quoteValidityDays),
        ...(discountPct !== undefined && { discountPct: String(discountPct) }),
        ...(taxPct !== undefined && { taxPct: String(taxPct) }),
      }).returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
      success(res, quot, 'Quotation created', 201)
    } catch (err) { next(err) }
  },

  /** DRAFT: header fields. SENT: only validity (extend) and notes — prices change through a revision. */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdateQuotation
      const [existing] = await db.select({ status: quotations.status }).from(quotations).where(eq(quotations.id, id)).limit(1)
      if (!existing) throw new AppError('Quotation not found', 404)
      if (existing.status !== 'DRAFT' && existing.status !== 'SENT') throw new AppError(`Cannot edit a ${existing.status} quotation`, 400)
      const pricedFields = [data.discountPct, data.taxPct, data.paymentTerms, data.deliveryTerms, data.freightTerms, data.otherTerms]
      if (existing.status === 'SENT' && pricedFields.some(v => v !== undefined)) {
        throw new AppError('The quotation was sent — revise it to change discount, tax or terms', 400)
      }
      const { discountPct, taxPct, ...rest } = data
      const [quot] = await db.update(quotations).set(nonEmpty({
        ...rest,
        ...(discountPct !== undefined && { discountPct: String(discountPct) }),
        ...(taxPct !== undefined && { taxPct: String(taxPct) }),
      })).where(eq(quotations.id, id))
        .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
      success(res, quot, 'Quotation updated')
    } catch (err) { next(err) }
  },

  /** Quotes every RFQ line from its item's routing; nothing is saved if any item can't be costed. */
  createFromRfq: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rfqId = req.params.rfqId
      const createdBy = req.user!.userId
      const [rfq] = await db.select({ id: rfqs.id, customerId: rfqs.customerId, status: rfqs.status })
        .from(rfqs).where(eq(rfqs.id, rfqId)).limit(1)
      if (!rfq) throw new AppError('RFQ not found', 404)
      if (rfq.status !== 'OPEN') throw new AppError(`Cannot quote a ${rfq.status} RFQ`, 400)

      const rfqItemList = await db.select({ itemId: rfqItems.itemId, qty: rfqItems.qty, lotSize: rfqItems.lotSize })
        .from(rfqItems).where(eq(rfqItems.rfqId, rfqId))
      if (!rfqItemList.length) throw new AppError('RFQ has no items to quote', 400)
      await assertItemsReleased(rfqItemList.map(i => i.itemId), 'quote them')
      await assertItemsForCustomer(rfqItemList.map(i => i.itemId), rfq.customerId)

      const [defaults, typeRates, settings, terms] = await Promise.all([pricingDefaults(), getMachineTypeRates(), getCostingSettings(), getQuoteTerms()])
      const costed = await Promise.all(rfqItemList.map(async rfqItem => ({
        itemId: rfqItem.itemId,
        ...await costedLine(rfqItem.itemId, { qty: num(rfqItem.qty) }, rfqItem.lotSize, defaults, { typeRates, settings }),
      })))

      const quotNo = await generateNumber('QUOTATION')
      const quot = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(quotations)
          .values({ ...terms, quotNo, rfqId, customerId: rfq.customerId, createdBy, status: 'DRAFT', validUntil: daysFromNow(settings.quoteValidityDays) })
          .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
        await tx.insert(quotationItems).values(costed.map(c => quotationLineValues(created.id, c.itemId, c.line, c.snapshot)))
        await recalcQuotationTotal(created.id, tx)
        await tx.update(rfqs).set({ status: 'QUOTED' }).where(eq(rfqs.id, rfqId))
        return created
      })
      const warnings = costed.flatMap(c => c.warnings)
      success(res, { ...quot, warnings }, 'Quotation created from RFQ', 201)
    } catch (err) { next(err) }
  },

  send: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const sent = await db.transaction(async (tx) => {
        const [quot] = await tx.select({ id: quotations.id, status: quotations.status, validUntil: quotations.validUntil })
          .from(quotations).where(eq(quotations.id, id)).for('update').limit(1)
        if (!quot) throw new AppError('Quotation not found', 404)
        if (quot.status !== 'DRAFT') throw new AppError(`Cannot send a ${quot.status} quotation`, 400)
        await assertReadyToIssue(tx, quot, 'send')
        const [updated] = await tx.update(quotations).set({ status: 'SENT' }).where(eq(quotations.id, id))
          .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
        return updated
      })
      success(res, sent, 'Quotation sent')
    } catch (err) { next(err) }
  },

  /**
   * Customer accepted → sales order, in one transaction (row lock on the quote). Accepting again returns the
   * same order. Each SO line keeps the drawing revision and routing the price was built on.
   */
  accept: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const createdBy = req.user!.userId
      const so = await db.transaction(async (tx) => {
        const [quot] = await tx
          .select({ id: quotations.id, customerId: quotations.customerId, status: quotations.status, validUntil: quotations.validUntil })
          .from(quotations).where(eq(quotations.id, id)).for('update').limit(1)
        if (!quot) throw new AppError('Quotation not found', 404)
        if (quot.status === 'ACCEPTED') {
          const [existing] = await tx.select({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
            .from(salesOrders).where(eq(salesOrders.quotationId, id)).limit(1)
          if (existing) return existing
        }
        if (!['DRAFT', 'SENT', 'SUPERSEDED'].includes(quot.status)) throw new AppError(`Cannot accept a ${quot.status} quotation`, 400)
        await assertReadyToIssue(tx, quot, 'accept')

        await tx.update(quotations).set({ status: 'ACCEPTED' }).where(eq(quotations.id, id))
        const soNo = await generateNumber('SALES_ORDER', tx)
        const [so] = await tx
          .insert(salesOrders)
          .values({ soNo, customerId: quot.customerId, quotationId: id, soDate: new Date(), status: 'OPEN', createdBy })
          .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })

        const qItems = await tx
          .select({
            itemId: quotationItems.itemId, qty: quotationItems.qty, unitPrice: quotationItems.unitPrice,
            drawingRevision: quotationItems.drawingRevision, drawingRevisionId: quotationItems.drawingRevisionId,
            routingId: quotationItems.routingId,
          })
          .from(quotationItems).where(eq(quotationItems.quotationId, id))
        const soLines = qItems.map(qi => ({
          soId: so.id, itemId: qi.itemId, qty: qi.qty, unitPrice: qi.unitPrice ?? '0',
          drawingRev: qi.drawingRevision, drawingRevisionId: qi.drawingRevisionId, routingId: qi.routingId,
        }))
        if (soLines.length) await tx.insert(soItems).values(soLines)
        return so
      })
      success(res, so, 'Quotation accepted, Sales Order created', 201)
    } catch (err) { next(err) }
  },

  /** Lost quote: why (PRICE / DELIVERY / TECHNICAL / NO_RESPONSE / OTHER), a note and the competitor's price. */
  reject: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as RejectQuotation
      const [quot] = await db.select({ id: quotations.id, quotNo: quotations.quotNo, rfqId: quotations.rfqId, status: quotations.status })
        .from(quotations).where(eq(quotations.id, id)).limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)
      if (!['DRAFT', 'SENT', 'EXPIRED'].includes(quot.status)) throw new AppError(`Cannot reject a ${quot.status} quotation`, 400)
      await db.update(quotations).set({
        status: 'REJECTED',
        lostReason: data.reason,
        lostNote: data.note ?? null,
        competitorPrice: data.competitorPrice == null ? null : String(data.competitorPrice),
      }).where(eq(quotations.id, id))
      if (quot.rfqId) await db.update(rfqs).set({ status: 'OPEN' }).where(eq(rfqs.id, quot.rfqId))
      success(res, { id: quot.id, quotNo: quot.quotNo, status: 'REJECTED' as const }, 'Quotation marked lost')
    } catch (err) { next(err) }
  },

  /**
   * New revision (R1, R2 …) of a sent / lost / expired quote: copies the header and lines into a DRAFT with a
   * fresh validity; the old one becomes SUPERSEDED. Only the latest revision can be revised, sent or accepted.
   */
  revise: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const createdBy = req.user!.userId
      const { quoteValidityDays } = await getCostingSettings()
      const revision = await db.transaction(async (tx) => {
        const [quot] = await tx.select().from(quotations).where(eq(quotations.id, id)).for('update').limit(1)
        if (!quot) throw new AppError('Quotation not found', 404)
        if (quot.status === 'DRAFT') throw new AppError('This revision is still a draft — edit it directly', 400)
        if (quot.status === 'SUPERSEDED') throw new AppError('A newer revision exists — revise the latest one', 400)
        if (quot.status === 'ACCEPTED') throw new AppError('An accepted quotation cannot be revised', 400)

        const rootId = quot.rootQuotationId ?? quot.id
        const [root] = await tx.select({ quotNo: quotations.quotNo }).from(quotations).where(eq(quotations.id, rootId)).limit(1)
        const [{ maxRev }] = await tx.select({ maxRev: sql<number>`coalesce(max(${quotations.revisionNo}), 0)` })
          .from(quotations).where(or(eq(quotations.id, rootId), eq(quotations.rootQuotationId, rootId)))
        const revisionNo = Number(maxRev) + 1

        const [created] = await tx.insert(quotations).values({
          quotNo: `${root?.quotNo ?? quot.quotNo}-R${revisionNo}`,
          rfqId: quot.rfqId,
          customerId: quot.customerId,
          validUntil: daysFromNow(quoteValidityDays),
          status: 'DRAFT',
          totalAmount: quot.totalAmount,
          discountPct: quot.discountPct,
          taxPct: quot.taxPct,
          notes: quot.notes,
          paymentTerms: quot.paymentTerms,
          deliveryTerms: quot.deliveryTerms,
          freightTerms: quot.freightTerms,
          otherTerms: quot.otherTerms,
          revisionNo,
          rootQuotationId: rootId,
          createdBy,
        }).returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status, revisionNo: quotations.revisionNo })

        const lines = await tx.select().from(quotationItems).where(eq(quotationItems.quotationId, id))
        const copies = lines.map(({ id: _id, quotationId: _q, ...line }) => ({ ...line, quotationId: created.id }))
        if (copies.length) await tx.insert(quotationItems).values(copies)
        await tx.update(quotations).set({ status: 'SUPERSEDED' }).where(eq(quotations.id, id))
        return created
      })
      success(res, revision, `Revision ${revision.quotNo} created`, 201)
    } catch (err) { next(err) }
  },

  /**
   * The customer's quotation (prices and terms only).
   * What the customer receives: header, company and customer details, items with drawing revision, prices,
   * totals and terms. Built from an explicit list of fields — internal costs, margins and breakdowns never
   * leave the server here.
   */
  document: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [q] = await db
        .select({
          id: quotations.id, quotNo: quotations.quotNo, status: quotations.status, revisionNo: quotations.revisionNo,
          createdAt: quotations.createdAt, validUntil: quotations.validUntil,
          discountPct: quotations.discountPct, taxPct: quotations.taxPct, notes: quotations.notes,
          paymentTerms: quotations.paymentTerms, deliveryTerms: quotations.deliveryTerms,
          freightTerms: quotations.freightTerms, otherTerms: quotations.otherTerms,
          rfqNo: rfqs.rfqNo,
          customerName: vendors.name, customerCode: vendors.code, customerAddress: vendors.address,
          customerState: vendors.state, customerGst: vendors.gstNumber,
          customerContact: vendors.contactPerson, customerPhone: vendors.phone, customerEmail: vendors.email,
        })
        .from(quotations)
        .innerJoin(vendors, eq(quotations.customerId, vendors.id))
        .leftJoin(rfqs, eq(quotations.rfqId, rfqs.id))
        .where(eq(quotations.id, id))
        .limit(1)
      if (!q) throw new AppError('Quotation not found', 404)

      const lines = await db
        .select({
          itemCode: items.code, itemName: items.name, customerPartNo: items.customerPartNo,
          drawingNo: quotationItems.drawingNo, drawingRevision: quotationItems.drawingRevision,
          qty: quotationItems.qty, unitPrice: quotationItems.unitPrice, totalPrice: quotationItems.totalPrice,
        })
        .from(quotationItems)
        .innerJoin(items, eq(quotationItems.itemId, items.id))
        .where(eq(quotationItems.quotationId, id))
        .orderBy(asc(items.code))

      const company = await companyDetails()
      const subtotal = lines.reduce((s, l) => s + num(l.totalPrice), 0)
      success(res, {
        quotation: {
          quotNo: q.quotNo, status: effectiveStatus(q.status, q.validUntil), revisionNo: q.revisionNo,
          date: q.createdAt, validUntil: q.validUntil, rfqNo: q.rfqNo, notes: q.notes,
        },
        company,
        customer: {
          name: q.customerName, code: q.customerCode, address: q.customerAddress, state: q.customerState,
          gstNumber: q.customerGst, contactPerson: q.customerContact, phone: q.customerPhone, email: q.customerEmail,
        },
        lines: lines.map((l, i) => ({
          sr: i + 1, itemCode: l.itemCode, description: l.itemName, customerPartNo: l.customerPartNo,
          drawingNo: l.drawingNo, drawingRevision: l.drawingRevision,
          qty: num(l.qty), unitPrice: round(num(l.unitPrice), 2), totalPrice: round(num(l.totalPrice), 2),
        })),
        summary: quotationSummary(subtotal, num(q.discountPct), num(q.taxPct ?? DEFAULT_TAX_PCT)),
        terms: { payment: q.paymentTerms, delivery: q.deliveryTerms, freight: q.freightTerms, other: q.otherTerms },
      })
    } catch (err) { next(err) }
  },
}
