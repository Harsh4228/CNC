import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { returnFromLotBody } from '@/modules/production/tasks.validation'
import { itemBatchesController } from './controllers/itemBatches.controller'
import { rejectedStockController } from './rejectedStock'
import { stockOverviewController as overview } from './controllers/stockOverview.controller'
import { createCountBody, saveCountBody, reorderBody } from './stockCount.validation'
import { keepRejectAsScrapSchema, rejectScrapController } from './rejectScrap'
import { materialReturnController } from '@/modules/production/controllers/materialReturn.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, materialIdParams, jobCardIdParams, stockQuery, lotListQuery, lotStatusSchema, adjustStockSchema,
  lotPiecesQuery, ledgerQuery, issueListQuery, issueMaterialSchema, returnMaterialSchema, emptyBody,
  materialRequestListQuery, requestSummaryQuery, requestMaterialsQuery, createMaterialRequestSchema, issueMaterialRequestSchema, rejectMaterialRequestSchema,
} from './stores.validation'
import { stockController as stock } from './controllers/stock.controller'
import { lotController as lot } from './controllers/lot.controller'
import { pieceController as piece } from './controllers/piece.controller'
import { ledgerController as ledger } from './controllers/ledger.controller'
import { issueController as issue } from './controllers/issue.controller'
import { materialRequestController as mreq } from './controllers/materialRequest.controller'
import { itemStockController as itemStock } from './controllers/itemStock.controller'
import { itemLotCertificate, materialLotCertificate } from './lotCertificates'
import barCutRoutes from './barCut.routes'
import { uploadFile } from '@/middleware/upload'
import { receiveItemsSchema, issueItemSchema, returnItemSchema, adjustItemLotSchema, holdItemLotSchema, itemLotListQuery, itemReceiptListQuery, itemLedgerQuery } from './itemStock.validation'

const router = Router()

// Reads: any internal staff role (previously any authenticated user, incl. CUSTOMER portal accounts)
const staff = requireInternal
const storeKeepers = requirePermission('stores.edit')
// Rejected goods are settled in Dispatch → Rejects & Returns (and still from Stores): either permission is enough
const rejectActors = requirePermission('stores.edit', 'dispatch.edit')

// One page for everything we hold, with value at cost and the reorder flags; reorder levels are set from it
router.get('/stock-overview', staff, overview.overview)
router.put('/reorder-levels', storeKeepers, validate({ body: reorderBody }), overview.setReorder)
// Physical stock count: make a sheet, count, post the differences as adjustments
router.get('/stock-counts', staff, overview.listCounts)
router.post('/stock-counts', storeKeepers, validate({ body: createCountBody }), overview.createCount)
router.get('/stock-counts/:id', staff, validate({ params: idParams }), overview.getCount)
router.put('/stock-counts/:id/lines', storeKeepers, validate({ params: idParams, body: saveCountBody }), overview.saveCounts)
router.post('/stock-counts/:id/post', storeKeepers, validate({ params: idParams, body: emptyBody }), overview.postCount)
router.post('/stock-counts/:id/cancel', storeKeepers, validate({ params: idParams, body: emptyBody }), overview.cancelCount)

// Stock overview (paginated, with material join)
router.get('/stock', staff, validate({ query: stockQuery }), stock.list)
router.get('/stock/:materialId/lots', staff, validate({ params: materialIdParams }), stock.materialLots)

// Material lots
router.get('/lots', staff, validate({ query: lotListQuery }), lot.list)
router.get('/lots/:id', staff, validate({ params: idParams }), lot.get)
router.put('/lots/:id/status', storeKeepers, validate({ params: idParams, body: lotStatusSchema }), lot.updateStatus)
router.post('/lots/:id/adjust', storeKeepers, validate({ params: idParams, body: adjustStockSchema }), lot.adjust)

// Piece-level traceability
router.post('/lots/:id/generate-pieces', storeKeepers, validate({ params: idParams, body: emptyBody }), piece.generate)
router.get('/lots/:id/pieces', staff, validate({ params: idParams, query: lotPiecesQuery }), piece.listByLot)
router.get('/job-cards/:jobCardId/pieces', staff, validate({ params: jobCardIdParams }), piece.listByJobCard)

// Cutting bars into pieces (remnants, scrap, yield)
router.use('/bar-cuts', barCutRoutes)

// Stock ledger / transaction history
router.get('/ledger', staff, validate({ query: ledgerQuery }), ledger.list)

// Material issuance
router.get('/issuance', staff, validate({ query: issueListQuery }), issue.list)
router.post('/issuance', requirePermission('stores.issue'), validate({ body: issueMaterialSchema }), issue.create)
router.post('/returns', storeKeepers, validate({ body: returnMaterialSchema }), issue.returnMaterial)
router.get('/issuance/by-job/:jobCardId', staff, validate({ params: jobCardIdParams }), issue.listByJobCard)

// Material requests: operators ask (shopfloor.operate), stores / admin issue or reject (stores.requests)
const requesters = requirePermission('shopfloor.operate', 'stores.requests', 'production.edit')
const requestDeciders = requirePermission('stores.requests')
router.get('/material-requests', requesters, validate({ query: materialRequestListQuery }), mreq.list)
router.get('/material-requests/summary', requesters, validate({ query: requestSummaryQuery }), mreq.summary)
router.get('/material-requests/materials', requesters, validate({ query: requestMaterialsQuery }), mreq.materials)
router.post('/material-requests', requesters, validate({ body: createMaterialRequestSchema }), mreq.create)
router.post('/material-requests/:id/issue', requestDeciders, validate({ params: idParams, body: issueMaterialRequestSchema }), mreq.issue)
router.post('/material-requests/:id/reject', requestDeciders, validate({ params: idParams, body: rejectMaterialRequestSchema }), mreq.reject)
router.post('/material-requests/:id/cancel', requesters, validate({ params: idParams, body: emptyBody }), mreq.cancel)

// ─── ITEM INWARD (items that arrive to be machined: vendor challan = own stock, customer challan = job work) ───
router.post('/lots/:id/certificate', storeKeepers, ...uploadFile, validate({ params: idParams }), materialLotCertificate.upload)
router.delete('/lots/:id/certificate', storeKeepers, validate({ params: idParams }), materialLotCertificate.remove)
router.post('/item-lots/:id/certificate', storeKeepers, ...uploadFile, validate({ params: idParams }), itemLotCertificate.upload)
router.delete('/item-lots/:id/certificate', storeKeepers, validate({ params: idParams }), itemLotCertificate.remove)
router.get('/item-receipts', staff, validate({ query: itemReceiptListQuery }), itemStock.listReceipts)
router.get('/item-receipts/:id', staff, validate({ params: idParams }), itemStock.getReceipt)
router.post('/item-receipts', storeKeepers, validate({ body: receiveItemsSchema }), itemStock.receive)
router.get('/item-lots', staff, validate({ query: itemLotListQuery }), itemStock.listLots)
router.get('/item-lots/by-item', staff, validate({ query: itemLotListQuery }), itemStock.byItem)
// Every batch of one item with all its details (lots it came from, operations, dispatches, returns)
router.get('/item-lots/batches/:itemId', staff, validate({ params: z.object({ itemId: z.string().uuid() }) }), itemBatchesController.list)
// Customers' material lying with us long (180 / 365 days)
router.get('/item-lots/ageing', staff, validate({ query: z.object({}).passthrough() }), itemStock.ageing)
// Hold a lot (QC, waiting for the customer…) and release it
router.post('/item-lots/:id/hold', storeKeepers, validate({ params: idParams, body: holdItemLotSchema }), itemStock.holdLot)
router.post('/item-lots/:id/release', storeKeepers, validate({ params: idParams }), itemStock.releaseLot)
// Pieces rejected on arrival back to the customer (return challan)
router.post('/item-receipt-lines/:id/return-rejected', rejectActors, validate({ params: idParams, body: returnFromLotBody }), materialReturnController.fromInwardRejects)
router.post('/item-issues', storeKeepers, validate({ body: issueItemSchema }), itemStock.issue)
router.post('/item-lots/batches/:woId/delete', storeKeepers, validate({ params: z.object({ woId: z.string().uuid() }), body: z.object({ reason: z.string().trim().min(2).max(300) }) }), itemBatchesController.remove)
router.post('/item-issues/return', storeKeepers, validate({ body: returnItemSchema }), itemStock.returnToStore)
// The customer's stock, never issued, back to the customer (return challan)
// Rejected at goods receipt and still with us (not stock): returned to the customer / supplier from Stock → Rejected
router.get('/rejected-stock', staff, validate({ query: z.object({ all: z.enum(['0', '1']).optional() }) }), rejectedStockController.list)
// Case 1: bought goods rejected at receipt kept as our scrap (vendor debited, or the loss is ours)
router.post('/rejected-stock/keep-as-scrap', rejectActors, validate({ body: keepRejectAsScrapSchema }), rejectScrapController.keep)
// Purchase return: our bought raw material back to the supplier (accepted stock, or what the GRN rejected)
router.post('/material-lots/:id/return-to-supplier', storeKeepers, validate({ params: idParams, body: returnFromLotBody }), materialReturnController.materialLotToSupplier)
router.post('/gr-items/:id/return-rejected', rejectActors, validate({ params: idParams, body: returnFromLotBody }), materialReturnController.grnRejectsToSupplier)
router.post('/item-lots/:id/return-to-customer', storeKeepers, validate({ params: z.object({ id: z.string().uuid() }), body: returnFromLotBody }), materialReturnController.fromLot)
router.post('/item-lots/:id/adjust', storeKeepers, validate({ params: idParams, body: adjustItemLotSchema }), itemStock.adjustLot)
router.get('/item-stock-ledger', staff, validate({ query: itemLedgerQuery }), itemStock.ledger)
router.get('/item-stock/work-orders/:id', staff, validate({ params: idParams }), itemStock.workOrderReconciliation)
router.get('/item-ledger/customers/:id', staff, validate({ params: idParams }), itemStock.customerLedger)

export default router
