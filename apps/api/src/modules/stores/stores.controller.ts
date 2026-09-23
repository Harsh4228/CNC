import { Request, Response, NextFunction } from 'express'
import { storesService } from './stores.service'
import { success, paginated } from '@/utils/response'
import type { StockQuery, LotListQuery, LotPiecesQuery, LedgerQuery, IssueListQuery } from './stores.validators'

// Visibility: stores responses carry quantities only — no unit cost / stock valuation is selected,
// so there is nothing to redact per role.

export const storesController = {
  getCurrentStock: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await storesService.getCurrentStock(req.query as unknown as StockQuery)
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  getMaterialLots: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.getMaterialLots(req.params.materialId))
    } catch (err) { next(err) }
  },

  listMaterialLots: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await storesService.listMaterialLots(req.query as unknown as LotListQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getLot: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.getLot(req.params.id))
    } catch (err) { next(err) }
  },

  updateLotStatus: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.updateLotStatus(req.params.id, req.body.status), 'Lot status updated')
    } catch (err) { next(err) }
  },

  adjustStock: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await storesService.adjustStock(req.params.id, req.body.qty, req.body.notes, req.user!.userId)
      success(res, result, 'Stock adjusted')
    } catch (err) { next(err) }
  },

  getStockLedger: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await storesService.getStockLedger(req.query as unknown as LedgerQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  listMaterialIssues: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await storesService.listMaterialIssues(req.query as unknown as IssueListQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  issueMaterial: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const issue = await storesService.issueMaterial({ ...req.body, issuedBy: req.user!.userId })
      success(res, issue, 'Material issued', 201)
    } catch (err) { next(err) }
  },

  returnMaterial: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await storesService.returnMaterial({ ...req.body, returnedBy: req.user!.userId })
      success(res, result, 'Material returned to stock')
    } catch (err) { next(err) }
  },

  getIssuesByJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.getIssuesByJobCard(req.params.jobCardId))
    } catch (err) { next(err) }
  },

  getLowStockMaterials: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.getLowStockMaterials())
    } catch (err) { next(err) }
  },

  generateLotPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.generateLotPieces(req.params.id), 'Piece IDs generated')
    } catch (err) { next(err) }
  },

  getLotPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.getLotPieces(req.params.id, req.query as unknown as LotPiecesQuery))
    } catch (err) { next(err) }
  },

  getJobCardPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await storesService.getJobCardPieces(req.params.jobCardId))
    } catch (err) { next(err) }
  },
}
