import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { listQuery } from '@/utils/validation'
import {
  idParams, createScrapTypeSchema, updateScrapTypeSchema, createScrapSaleSchema, adjustScrapSchema,
  scrapLedgerQuery, scrapSalesQuery, scrapOrdersQuery,
} from './scrap.validation'
import { scrapController as scrap } from './scrap.controller'

const router = Router()

const viewers = requirePermission('scrap.view')
const sellers = requirePermission('scrap.sell')
const managers = requirePermission('scrap.manage')

// Scrap types (names and reference prices)
router.get('/types', viewers, validate({ query: listQuery }), scrap.listTypes)
router.post('/types', managers, validate({ body: createScrapTypeSchema }), scrap.createType)
router.put('/types/:id', managers, validate({ params: idParams, body: updateScrapTypeSchema }), scrap.updateType)

// The inventory: on hand / produced / sold per type, and the ledger behind it
router.get('/stock', viewers, scrap.stock)
router.get('/ledger', viewers, validate({ query: scrapLedgerQuery }), scrap.ledger)
router.post('/adjustments', managers, validate({ body: adjustScrapSchema }), scrap.adjust)

// Per sales order: expected against produced
router.get('/orders', viewers, validate({ query: scrapOrdersQuery }), scrap.orders)
router.get('/orders/:id', viewers, validate({ params: idParams }), scrap.orderDetail)

// Sales of scrap (to a customer or to anyone)
router.get('/sales', viewers, validate({ query: scrapSalesQuery }), scrap.listSales)
router.post('/sales', sellers, validate({ body: createScrapSaleSchema }), scrap.createSale)

export default router
