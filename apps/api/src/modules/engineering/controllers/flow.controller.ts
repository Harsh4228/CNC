// Engineering flow (drawing → dimensions → routing → NC): AI availability, AI job polling, an item's progress.
import { Request, Response, NextFunction } from 'express'
import { itemReadiness } from '../itemReadiness'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, drawingExtractions, drawingDimensions, ncPrograms, itemRoutings, routingOperations } from '@/db/schema'
import { success } from '@/utils/response'
import { isAiConfigured } from '@/services/ai.service'
import { pipelineEnabled } from '@/services/drawingPipeline/pipeline'
import { pipelineConfigured } from '@/services/llm/config'
import { getAiJob } from '@/services/aiJobs'

export const flowController = {
  getAiStatus: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      // Only whether AI can be used: provider / model names stay on the server
      success(res, { configured: pipelineEnabled() ? pipelineConfigured() || isAiConfigured() : isAiConfigured() })
    } catch (err) { next(err) }
  },

  /** Result of an AI step (extract / analyze / plan / nc) started with 202 { jobId }. */
  getAiJob: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, getAiJob(req.params.jobId, req.user!.userId))
    } catch (err) { next(err) }
  },

  /** Make this part ready: the steps from drawing to release (engineering/itemReadiness). */
  getItemReadiness: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await itemReadiness(req.params.itemId)) } catch (err) { next(err) }
  },

  /** Item progress through the flow. */
  getItemFlowStatus: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const itemId = req.params.itemId
      const [active] = await db.select({ revId: itemRoutings.drawingRevisionId }).from(itemRoutings)
        .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).orderBy(desc(itemRoutings.createdAt)).limit(1)
      const [rev] = await db
        .select({ id: drawingRevisions.id, revision: drawingRevisions.revision, filePath: drawingRevisions.filePath, approvedAt: drawingRevisions.approvedAt, drawingNo: drawings.drawingNo })
        .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
        .where(active?.revId ? eq(drawingRevisions.id, active.revId) : and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true)))
        .orderBy(drawings.createdAt).limit(1)

      const [extraction] = rev
        ? await db.select({ method: drawingExtractions.method, extractedAt: drawingExtractions.extractedAt })
          .from(drawingExtractions).where(eq(drawingExtractions.revisionId, rev.id)).limit(1)
        : []
      const dims = rev
        ? await db.select({ isCritical: drawingDimensions.isCritical, routingOperationId: drawingDimensions.routingOperationId })
          .from(drawingDimensions).where(eq(drawingDimensions.revisionId, rev.id))
        : []

      const [routing] = await db.select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
        .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
        .orderBy(desc(itemRoutings.createdAt)).limit(1)
      const ops = routing
        ? await db.select({ id: routingOperations.id, isExternal: routingOperations.isExternal })
          .from(routingOperations).where(eq(routingOperations.routingId, routing.id))
        : []
      const opIds = ops.map(o => o.id)
      const programs = opIds.length
        ? await db.select({ routingOperationId: ncPrograms.routingOperationId }).from(ncPrograms)
          .where(and(inArray(ncPrograms.routingOperationId, opIds), eq(ncPrograms.isActive, true)))
        : []
      const opIdSet = new Set(opIds)

      success(res, {
        drawing: rev ? { revisionId: rev.id, revision: rev.revision, drawingNo: rev.drawingNo, hasFile: !!rev.filePath, approved: !!rev.approvedAt } : null,
        extraction: extraction ? {
          method: extraction.method,
          extractedAt: extraction.extractedAt,
          dimensionCount: dims.length,
          criticalCount: dims.filter(d => d.isCritical).length,
          assignedCount: dims.filter(d => d.routingOperationId && opIdSet.has(d.routingOperationId)).length,
        } : null,
        routing: routing ? { id: routing.id, approved: !!routing.approvedAt, needsReview: routing.needsReview, operationCount: ops.length } : null,
        nc: {
          machiningOps: ops.filter(o => !o.isExternal).length,
          withProgram: new Set(programs.map(p => p.routingOperationId)).size,
        },
        aiConfigured: isAiConfigured(),
      })
    } catch (err) { next(err) }
  },
}
