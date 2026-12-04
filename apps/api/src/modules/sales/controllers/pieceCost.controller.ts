import { Request, Response, NextFunction } from 'express'
import { and, asc, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingRevisions, drawings, itemRoutings } from '@/db/schema'
import { success } from '@/utils/response'
import type { ItemCostEstimate } from '../sales.types'
import { pricingDefaults, costedLine } from '../quotationPricing'

// Mounted by master.routes.ts on GET /items/:id/cost (costing.view — no redaction needed).
export const pieceCostController = {
  /**
   * Cost of one piece of an item from its routing, priced exactly like a new quote line with the shop defaults
   * (scrap, overhead, margin, packing, freight) — Item → Piece cost. With revisionId: the routing kept for that drawing
   * revision (its own steps, times, tools, outside work); material and weights stay the item's.
   */
  pieceCost: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qty, lotSize, revisionId } = req.query as unknown as { qty: number; lotSize?: number; revisionId?: string }
      const itemId = req.params.id
      const defaults = await pricingDefaults()
      const [{ line, snapshot }, revisions] = await Promise.all([
        costedLine(itemId, { qty }, lotSize, defaults, { revisionId: revisionId ?? null }),
        // Every drawing revision with a routing kept for it — the ones the cost can be shown for
        db.select({ id: drawingRevisions.id, revision: drawingRevisions.revision, drawingNo: drawings.drawingNo, isCurrent: itemRoutings.isActive, approved: isNotNull(itemRoutings.approvedAt), createdAt: drawingRevisions.createdAt })
          .from(itemRoutings)
          .innerJoin(drawingRevisions, eq(drawingRevisions.id, itemRoutings.drawingRevisionId))
          .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
          .where(and(eq(itemRoutings.itemId, itemId), isNotNull(itemRoutings.drawingRevisionId)))
          .orderBy(asc(drawingRevisions.createdAt)),
      ])
      success(res, { breakdown: snapshot.costBreakdown as ItemCostEstimate['breakdown'], isEstimate: snapshot.isEstimate,
        drawingNo: snapshot.drawingNo, drawingRevision: snapshot.drawingRevision, drawingRevisionId: snapshot.drawingRevisionId ?? null, price: line,
        revisions: revisions.map(({ createdAt: _c, ...r }) => r) })
    } catch (err) { next(err) }
  },
}
