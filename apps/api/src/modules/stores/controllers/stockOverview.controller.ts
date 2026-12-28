// Stores → Stock overview, reorder levels, physical stock counts.
import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { stockOverview } from '../stockOverview'
import { createCount, listCounts, getCount, saveCounts, postCount, cancelCount, setReorder } from '../stockCount'
import type { CreateCountBody, SaveCountBody, ReorderBody } from '../stockCount.validation'

export const stockOverviewController = {
  overview: (_req: Request, res: Response, next: NextFunction) => { stockOverview().then((r) => success(res, r)).catch(next) },

  setReorder: (req: Request, res: Response, next: NextFunction) => {
    const b = req.body as ReorderBody
    setReorder(b.kind, b.id, b.reorderLevel, b.reorderQty, req.user!.userId).then((r) => success(res, r, 'Reorder level saved')).catch(next)
  },

  listCounts: (_req: Request, res: Response, next: NextFunction) => { listCounts().then((r) => success(res, r)).catch(next) },
  getCount: (req: Request, res: Response, next: NextFunction) => { getCount(req.params.id).then((r) => success(res, r)).catch(next) },
  createCount: (req: Request, res: Response, next: NextFunction) => {
    const b = req.body as CreateCountBody
    createCount(b.scope, b.notes ?? null, req.user!.userId).then((r) => success(res, r, `${r.countNo} made: ${r.lines} lines to count`, 201)).catch(next)
  },
  saveCounts: (req: Request, res: Response, next: NextFunction) => {
    const b = req.body as SaveCountBody
    saveCounts(req.params.id, b.lines, req.user!.userId).then((r) => success(res, r, 'Counts saved')).catch(next)
  },
  postCount: (req: Request, res: Response, next: NextFunction) => {
    postCount(req.params.id, req.user!.userId).then((r) => success(res, r, `${r.countNo} posted: ${r.adjusted} line${r.adjusted === 1 ? '' : 's'} corrected`)).catch(next)
  },
  cancelCount: (req: Request, res: Response, next: NextFunction) => {
    cancelCount(req.params.id, req.user!.userId).then((r) => success(res, r, `${r.countNo} cancelled`)).catch(next)
  },
}
