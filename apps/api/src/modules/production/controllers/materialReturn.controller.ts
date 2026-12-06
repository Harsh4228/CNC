// Return challans: the customer's material sent back as it is (from a batch part-way, or a store lot never issued).
import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { hasAnyPermission } from '@/modules/access/rolePermissions'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { getReturn, listReturns, returnFromLot, returnFromWorkOrder, returnInwardRejects, returnMaterialToSupplier, workOrderReturnStages } from '../materialReturns'

type Handler = (req: Request, res: Response) => Promise<unknown>
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next) }

export const materialReturnController = {
  /** GET /work-orders/:id/return-stages — what can go back, stage by stage */
  stages: wrap(async (req, res) => success(res, await workOrderReturnStages(req.params.id))),
  /** POST /work-orders/:id/return-to-customer */
  fromWorkOrder: wrap(async (req, res) => {
    const r = await returnFromWorkOrder(req.params.id, req.body, req.user?.userId ?? null, { canInvoice: hasAnyPermission(req.user?.role ?? '', ['finance.edit']) })
    success(res, r, r.invoice ? `${r.qty} pcs of ${r.woNo} go on ${r.returnNo} with invoice ${r.invoice.invNo}` : `${r.qty} pcs of ${r.woNo} go back on ${r.returnNo}`, 201)
  }),
  /** POST /item-lots/:id/return-to-customer (stores) */
  fromLot: wrap(async (req, res) => {
    const r = await returnFromLot(req.params.id, req.body, req.user!.userId)
    success(res, r, `${r.qty} from ${r.lotNo} go back on ${r.returnNo}`, 201)
  }),
  /** POST /item-receipt-lines/:id/return-rejected (stores) — pieces rejected on arrival */
  fromInwardRejects: wrap(async (req, res) => {
    const r = await returnInwardRejects(req.params.id, req.body, req.user!.userId)
    success(res, r, `${r.qty} rejected pieces go back on ${r.returnNo}`, 201)
  }),
  /** POST /material-lots/:id/return-to-supplier (stores) — raw material back to the vendor (purchase return) */
  materialLotToSupplier: wrap(async (req, res) => {
    const r = await returnMaterialToSupplier({ materialLotId: req.params.id }, req.body, req.user!.userId)
    success(res, r, `${r.qty} go back to the supplier on ${r.returnNo}`, 201)
  }),
  /** POST /gr-items/:id/return-rejected (stores) — raw material rejected on a GRN back to the vendor */
  grnRejectsToSupplier: wrap(async (req, res) => {
    const r = await returnMaterialToSupplier({ grItemId: req.params.id }, req.body, req.user!.userId)
    success(res, r, `${r.qty} rejected go back to the supplier on ${r.returnNo}`, 201)
  }),
  list: wrap(async (req, res) => success(res, await listReturns(req.query as never))),
  get: wrap(async (req, res) => success(res, { ...(await getReturn(req.params.id)), company: await companyDetails() })),
}
