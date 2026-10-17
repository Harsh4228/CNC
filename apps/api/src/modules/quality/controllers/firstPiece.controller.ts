import { Request, Response, NextFunction } from 'express'
import { eq, and, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { firstPieceApprovals, jobCards } from '@/db/schema'
import { success } from '@/utils/response'
import { fpaColumns, type FpaStatus } from '../quality.types'
import { q, employeeIdOf } from '../quality.helpers'

/** Decides the job card's pending first-piece approval, or records a new decided one. */
const decideFirstPiece = async (jobCardId: string, userId: string, status: 'APPROVED' | 'REJECTED', rejectionReason?: string) => {
  const approvedBy = await employeeIdOf(userId)
  const values = { status, approvedBy, approvedAt: new Date(), rejectionReason: rejectionReason ?? null }
  const [existing] = await db
    .select({ id: firstPieceApprovals.id })
    .from(firstPieceApprovals)
    .where(and(eq(firstPieceApprovals.jobCardId, jobCardId), eq(firstPieceApprovals.status, 'PENDING')))
    .limit(1)

  const [fpa] = existing
    ? await db.update(firstPieceApprovals).set(values).where(eq(firstPieceApprovals.id, existing.id)).returning(fpaColumns)
    : await db.insert(firstPieceApprovals).values({ jobCardId, ...values }).returning(fpaColumns)
  return fpa
}

export const firstPieceController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = q<{ status?: FpaStatus }>(req).status
      const list = await db
        .select({ ...fpaColumns, jcNo: jobCards.jcNo })
        .from(firstPieceApprovals)
        .leftJoin(jobCards, eq(firstPieceApprovals.jobCardId, jobCards.id))
        .where(status ? eq(firstPieceApprovals.status, status) : undefined)
        .orderBy(desc(firstPieceApprovals.createdAt))
      success(res, list)
    } catch (err) { next(err) }
  },

  approve: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await decideFirstPiece(req.params.jobCardId, req.user!.userId, 'APPROVED'), 'First piece approved')
    } catch (err) { next(err) }
  },

  reject: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await decideFirstPiece(req.params.jobCardId, req.user!.userId, 'REJECTED', req.body.rejectionReason)
      success(res, result, 'First piece rejected')
    } catch (err) { next(err) }
  },
}
