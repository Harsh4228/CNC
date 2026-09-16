import { Request, Response, NextFunction } from 'express'
import { storesService } from '../services/stores.service'
import { success, paginated } from '../utils/response'

export const storesController = {
  async getCurrentStock(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.getCurrentStock({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        search: req.query.search as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getMaterialLots(req: Request, res: Response, next: NextFunction) {
    try {
      const lots = await storesService.getMaterialLots(req.params.materialId)
      success(res, lots)
    } catch (err) { next(err) }
  },

  async listMaterialLots(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.listMaterialLots({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        search: req.query.search as string | undefined,
        materialId: req.query.materialId as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getLot(req: Request, res: Response, next: NextFunction) {
    try {
      const lot = await storesService.getLot(req.params.id)
      success(res, lot)
    } catch (err) { next(err) }
  },

  async updateLotStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const lot = await storesService.updateLotStatus(req.params.id, req.body.status)
      success(res, lot, 'Lot status updated')
    } catch (err) { next(err) }
  },

  async adjustStock(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.adjustStock(
        req.params.id,
        req.body.qty,
        req.body.notes,
        req.user!.userId,
      )
      success(res, result, 'Stock adjusted')
    } catch (err) { next(err) }
  },

  async getStockLedger(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.getStockLedger({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 30,
        materialId: req.query.materialId as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async listMaterialIssues(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.listMaterialIssues({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        jobCardId: req.query.jobCardId as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async issueMaterial(req: Request, res: Response, next: NextFunction) {
    try {
      const issue = await storesService.issueMaterial({ ...req.body, issuedBy: req.user!.userId })
      success(res, issue, 'Material issued', 201)
    } catch (err) { next(err) }
  },

  async returnMaterial(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.returnMaterial({ ...req.body, returnedBy: req.user!.userId })
      success(res, result, 'Material returned to stock')
    } catch (err) { next(err) }
  },

  async getIssuesByJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const issues = await storesService.getIssuesByJobCard(req.params.jobCardId)
      success(res, issues)
    } catch (err) { next(err) }
  },

  async getLowStockMaterials(req: Request, res: Response, next: NextFunction) {
    try {
      const lowStock = await storesService.getLowStockMaterials()
      success(res, lowStock)
    } catch (err) { next(err) }
  },

  async generateLotPieces(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.generateLotPieces(req.params.id)
      success(res, result, 'Piece IDs generated')
    } catch (err) { next(err) }
  },

  async getLotPieces(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.getLotPieces(req.params.id, {
        status: req.query.status as string | undefined,
        jobCardId: req.query.jobCardId as string | undefined,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 100,
      })
      success(res, result)
    } catch (err) { next(err) }
  },

  async getJobCardPieces(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await storesService.getJobCardPieces(req.params.jobCardId)
      success(res, result)
    } catch (err) { next(err) }
  },
}
