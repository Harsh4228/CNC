// Piece traceability: inspection report template / upload per lot, typed measurements, piece history.
// Mounted under /quality (staff only).
import { Router, type RequestHandler } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { upload } from '@/middleware/upload'
import { idParams } from '@/utils/validation'
import {
  pieceSearchQuery, measurementUploadBody, pieceMeasurementsBody, pieceIdParams, pieceSerialParams,
} from './quality.validation'
import { pieceInspectionController as piece } from './controllers/pieceInspection.controller'

const router = Router()
const uploadFile = upload.single('file') as unknown as RequestHandler

const QA = requirePermission('quality.edit')
/** Piece records are looked up by quality, production and the shop floor */
const view = requirePermission('quality.view', 'production.view', 'shopfloor.view')

router.get('/lots', view, validate({ query: pieceSearchQuery }), piece.lots)
router.get('/lots/:id/measurement-template', view, validate({ params: idParams }), piece.measurementTemplate)
// multer before validate() so the multipart fields are parsed
router.post('/piece-measurements/upload', QA, uploadFile, validate({ body: measurementUploadBody }), piece.upload)
router.post('/pieces/:id/measurements', QA, validate({ params: pieceIdParams, body: pieceMeasurementsBody }), piece.addMeasurements)
router.get('/pieces', view, validate({ query: pieceSearchQuery }), piece.searchPieces)
router.get('/pieces/:serial', view, validate({ params: pieceSerialParams }), piece.pieceHistory)

export default router
