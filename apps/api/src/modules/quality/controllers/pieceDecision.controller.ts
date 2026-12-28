// Quality's decision about pieces (OK / rework / reject) and the rework queue. The rules: ../pieceDecisionRules.ts.
import { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import { success } from '@/utils/response'
import type { DecideInput } from '../quality.validation'
import { decisionSheet, pieceReadings, decidePieces, reworkQueue } from '../pieceDecision'

export const pieceDecisionController = {
  /** Every piece of a lot with the operator's and quality's readings and the decision so far */
  sheet: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await decisionSheet(req.params.id)) } catch (err) { next(err) }
  },

  /** One piece: each dimension with the operator's reading and quality's reading */
  readings: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await pieceReadings(req.params.id)) } catch (err) { next(err) }
  },

  decide: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as DecideInput
      const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, req.user!.userId)).limit(1)
      const r = await decidePieces(body, { userId: req.user!.userId, employeeId: u?.employeeId ?? null })
      const what = body.decision === 'ACCEPT' ? 'accepted' : body.decision === 'REWORK' ? 'sent back for rework' : 'rejected'
      success(res, r, `${r.pieces} piece${r.pieces === 1 ? '' : 's'} ${what}${r.ncrNos.length ? ` · NCR ${r.ncrNos.join(', ')}` : ''}`)
    } catch (err) { next(err) }
  },

  rework: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, await reworkQueue()) } catch (err) { next(err) }
  },
}
