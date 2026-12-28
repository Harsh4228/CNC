// Quality Desk: Stock Check and Production Check. The rules are in qcDeskStock.ts / qcDeskProduction.ts / qcDeskRules.ts.
import { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import { success } from '@/utils/response'
import { stockItems, stockLots, rejectFromLot, holdLot, releaseLot } from '../qcDeskStock'
import { listBatches, batchGrid, setupReadings, columnReadings, writeReadings, changePieces } from '../qcDeskProduction'
import type { LotRejectInput, ReadingsInput, ChangeBodyInput } from '../qcDesk.validation'

const who = async (req: Request) => {
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, req.user!.userId)).limit(1)
  return { userId: req.user!.userId, employeeId: u?.employeeId ?? null }
}

const ACTION_TEXT = { OK: 'set OK', REWORK: 'sent back for rework', REJECT: 'rejected', MOVE: 'moved' } as const

export const qcDeskController = {
  items: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await stockItems((req.query as { search?: string }).search)) } catch (err) { next(err) }
  },

  lots: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await stockLots(req.params.itemId)) } catch (err) { next(err) }
  },

  rejectFromLot: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body as LotRejectInput
      const r = await rejectFromLot(req.params.id, b.qty, b.reason, req.user!.userId)
      success(res, r, `${r.qty} piece${r.qty === 1 ? '' : 's'} of ${r.lotNo} rejected: ${r.left} left in the lot`)
    } catch (err) { next(err) }
  },

  hold: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = await holdLot(req.params.id, (req.body as { reason: string }).reason, req.user!.userId)
      success(res, r, `${r.lotNo} is on hold`)
    } catch (err) { next(err) }
  },

  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = await releaseLot(req.params.id, req.user!.userId)
      success(res, r, `${r.lotNo} released`)
    } catch (err) { next(err) }
  },

  batches: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listBatches(req.query as never)) } catch (err) { next(err) }
  },

  grid: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await batchGrid(req.params.id)) } catch (err) { next(err) }
  },

  setup: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await setupReadings(req.params.id, req.params.jobCardId)) } catch (err) { next(err) }
  },

  column: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as { jobCardId: string; dimensionId: string }
      success(res, await columnReadings(req.params.id, q.jobCardId, q.dimensionId))
    } catch (err) { next(err) }
  },

  readings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body as ReadingsInput
      const r = await writeReadings(b.readings, b.reason ?? null, await who(req))
      success(res, r, r.changed || r.added ? `${r.changed} reading${r.changed === 1 ? '' : 's'} corrected, ${r.added} added` : 'Nothing changed')
    } catch (err) { next(err) }
  },

  change: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body as ChangeBodyInput
      const r = await changePieces({ ...b, notes: b.notes ?? null }, await who(req))
      success(res, r, `${r.pieces} piece${r.pieces === 1 ? '' : 's'} ${ACTION_TEXT[b.action]}${r.ncrNos.length ? ` · NCR ${r.ncrNos.join(', ')}` : ''}`)
    } catch (err) { next(err) }
  },
}
