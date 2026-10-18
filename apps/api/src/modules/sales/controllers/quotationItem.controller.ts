import { Request, Response, NextFunction } from 'express'
import { eq, and } from 'drizzle-orm'
import { db } from '@/config/database'
import { quotationItems, quotations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact } from '@/utils/visibility'
import { getCostingSettings } from '@/services/costingSettings'
import { getMachineTypeRates } from '@/modules/master/machineRates'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { assertItemsForCustomer } from '@/modules/master/itemRules'
import { costItem } from '../quoteCosting'
import type { QuotationCostInput, CreateQuotationItem, UpdateQuotationItem } from '../sales.validation'
import { num, defined, quotationLineRules, estimateRules } from '../sales.helpers'
import { computeQuotationLine } from '../quotationLine'
import {
  pricingDefaults, manualSnapshot, quotationLineValues, recalcQuotationTotal, assertDraftQuotation, costedLine,
  type LineSnapshot,
} from '../quotationPricing'

export const quotationItemController = {
  /** Live pricing preview for the line-item form — nothing is saved. */
  calculate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as QuotationCostInput
      success(res, redact(req.user?.role, computeQuotationLine(data, await pricingDefaults()), quotationLineRules))
    } catch (err) { next(err) }
  },

  /** GET /quotations/estimate?itemId=&qty=&lotSize= — routing cost build-up of an item (preview only). */
  estimate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { itemId, qty, lotSize } = req.query as unknown as { itemId: string; qty: number; lotSize?: number }
      const estimate = await costItem(itemId, { qty, lotSize })
      success(res, redact(req.user?.role, estimate, estimateRules))
    } catch (err) { next(err) }
  },

  add: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quotationId = req.params.id
      const data = req.body as CreateQuotationItem
      await assertDraftQuotation(quotationId)
      await assertItemsReleased([data.itemId], 'quote them')
      const [quot] = await db.select({ customerId: quotations.customerId }).from(quotations).where(eq(quotations.id, quotationId)).limit(1)
      if (quot) await assertItemsForCustomer([data.itemId], quot.customerId)
      const { itemId, lotSize, autoCost, ...input } = data
      const defaults = await pricingDefaults()
      const { line, snapshot, warnings } = autoCost === false
        ? { line: computeQuotationLine(input, defaults), snapshot: await manualSnapshot(itemId, lotSize ?? null), warnings: [] as string[] }
        : await costedLine(itemId, input, lotSize, defaults)
      const [inserted] = await db.insert(quotationItems).values(quotationLineValues(quotationId, itemId, line, snapshot))
        .returning({ id: quotationItems.id })
      await recalcQuotationTotal(quotationId)
      const item = { id: inserted.id, itemId, ...line, isEstimate: snapshot.isEstimate, warnings }
      success(res, redact(req.user?.role, item, quotationLineRules), 'Quotation item added', 201)
    } catch (err) { next(err) }
  },

  /**
   * Patch a line. A line costed from the routing is re-costed when the item, qty or lot size changes
   * (setup share depends on them) or when recost is sent; costs sent in the patch still win.
   */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quotationId = req.params.id
      const quotItemId = req.params.itemId
      const data = req.body as UpdateQuotationItem
      await assertDraftQuotation(quotationId)
      const [existing] = await db.select().from(quotationItems)
        .where(and(eq(quotationItems.id, quotItemId), eq(quotationItems.quotationId, quotationId)))
        .limit(1)
      if (!existing) throw new AppError('Quotation item not found', 404)

      const { recost, lotSize, itemId: newItemId, ...patch } = data
      const itemId = newItemId ?? existing.itemId
      const qty = patch.qty ?? num(existing.qty)
      const lot = lotSize ?? existing.lotSize
      const costedFromRouting = existing.costedAt !== null
      const itemChanged = itemId !== existing.itemId
      if (itemChanged) await assertItemsReleased([itemId], 'quote them')
      const needsRecost = !!recost || (costedFromRouting && (itemChanged || patch.qty !== undefined || lotSize !== undefined))

      const stored: QuotationCostInput = {
        qty,
        materialCost: num(existing.materialCost),
        machineCost: num(existing.machineCost),
        toolingCost: num(existing.toolingCost),
        outsourcingCost: num(existing.outsourcingCost),
        handlingCost: num(existing.handlingCost),
        otherCost: num(existing.otherCost),
        scrapPct: num(existing.scrapPct),
        nreCost: num(existing.nreCost),
        overheadPct: num(existing.overheadPct),
        overheadCost: existing.overheadCost === null ? null : num(existing.overheadCost),
        marginPct: num(existing.marginPct),
        packingPct: num(existing.packingPct),
        freightCost: num(existing.freightCost),
      }
      const defaults = await pricingDefaults()
      let result: { line: ReturnType<typeof computeQuotationLine>; snapshot?: LineSnapshot; warnings: string[] }
      if (needsRecost) {
        // Fresh routing costs; the line's own other / NRE / overhead / margin stay unless patched
        const { materialCost: _m, machineCost: _c, toolingCost: _t, outsourcingCost: _o, handlingCost: _h, scrapPct: _s, overheadCost: _oh, ...kept } = stored
        result = await costedLine(itemId, { ...kept, ...defined(patch), qty }, lot, defaults)
      } else {
        const snapshot = itemChanged ? await manualSnapshot(itemId, lot ?? null) : lotSize !== undefined ? { lotSize } : undefined
        result = { line: computeQuotationLine({ ...stored, ...defined(patch), qty }, defaults), snapshot, warnings: [] }
      }
      await db.update(quotationItems).set(quotationLineValues(quotationId, itemId, result.line, result.snapshot))
        .where(eq(quotationItems.id, quotItemId))
      await recalcQuotationTotal(quotationId)
      const item = { id: quotItemId, itemId, ...result.line, warnings: result.warnings }
      success(res, redact(req.user?.role, item, quotationLineRules), 'Quotation item updated')
    } catch (err) { next(err) }
  },

  /** Re-costs every routing-costed line of a draft from today's rates, routing and tool data. */
  recost: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quotationId = req.params.id
      await assertDraftQuotation(quotationId)
      const lines = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, quotationId))
      const [defaults, typeRates, settings] = await Promise.all([pricingDefaults(), getMachineTypeRates(), getCostingSettings()])
      const updates = await Promise.all(lines.filter(x => x.costedAt !== null).map(async l => {
        const input: QuotationCostInput = {
          qty: num(l.qty), otherCost: num(l.otherCost), nreCost: num(l.nreCost),
          overheadPct: num(l.overheadPct), marginPct: num(l.marginPct),
          packingPct: num(l.packingPct), freightCost: num(l.freightCost),
        }
        return { id: l.id, itemId: l.itemId, ...await costedLine(l.itemId, input, l.lotSize, defaults, { typeRates, settings }) }
      }))
      await db.transaction(async (tx) => {
        for (const u of updates) {
          await tx.update(quotationItems).set(quotationLineValues(quotationId, u.itemId, u.line, u.snapshot)).where(eq(quotationItems.id, u.id))
        }
        await recalcQuotationTotal(quotationId, tx)
      })
      const warnings = updates.flatMap(u => u.warnings)
      const result = { recosted: updates.length, manual: lines.length - updates.length, warnings }
      success(res, result, `${result.recosted} line(s) recalculated`)
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quotationId = req.params.id
      const quotItemId = req.params.itemId
      await assertDraftQuotation(quotationId)
      const [deleted] = await db.delete(quotationItems)
        .where(and(eq(quotationItems.id, quotItemId), eq(quotationItems.quotationId, quotationId)))
        .returning({ id: quotationItems.id })
      if (!deleted) throw new AppError('Quotation item not found', 404)
      await recalcQuotationTotal(quotationId)
      success(res, null, 'Quotation item removed')
    } catch (err) { next(err) }
  },
}
