import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import type { ItemCostEstimate } from '../sales.types'
import { pricingDefaults, costedLine } from '../quotationPricing'

// Mounted by master.routes.ts on GET /items/:id/cost (costing.view — no redaction needed).
export const pieceCostController = {
  /**
   * Cost of one piece of an item from its routing, priced exactly like a new quote line with the shop defaults
   * (scrap, overhead, margin, packing, freight) — Item → Piece cost.
   */
  pieceCost: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qty, lotSize } = req.query as unknown as { qty: number; lotSize?: number }
      const itemId = req.params.id
      const defaults = await pricingDefaults()
      const { line, snapshot } = await costedLine(itemId, { qty }, lotSize, defaults)
      success(res, { breakdown: snapshot.costBreakdown as ItemCostEstimate['breakdown'], isEstimate: snapshot.isEstimate,
        drawingNo: snapshot.drawingNo, drawingRevision: snapshot.drawingRevision, price: line })
    } catch (err) { next(err) }
  },
}
