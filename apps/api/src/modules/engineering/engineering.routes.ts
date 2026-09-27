import { Router, RequestHandler } from 'express'
import { engineeringController } from './engineering.controller'
import { requireAny, requireInternal } from '@/middleware/rbac'
import { upload } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, emptyBody,
  listDrawingsQuery, drawingIdParams, revisionIdParams, uploadDrawingSchema, updateDrawingSchema,
  listNcProgramsQuery, ncProgramIdParams, ncVersionParams, uploadNcProgramSchema,
  listPpapQuery, ppapIdParams, createPpapSchema, updatePpapSchema,
  dimIdParams, routingOpIdParams, createDimensionSchema, updateDimensionSchema,
} from './engineering.validators'

const router = Router()
const uploadFile = upload.single('file') as unknown as RequestHandler

// Reads: any staff member (CUSTOMER logins may not see drawings / NC code).
// Uploads: validate() runs after multer so it sees the multipart body fields.

// ─── DRAWINGS ────────────────────────────────────────────────────────────────

router.get('/drawings', requireInternal, validate({ query: listDrawingsQuery }), engineeringController.listDrawings)
router.get('/drawings/:id', requireInternal, validate({ params: drawingIdParams, query: emptyQuery }), engineeringController.getDrawing)
// One upload for both a new drawing and a new revision (multipart; file required)
router.post('/drawings', requireAny('ADMIN', 'MANAGER'), uploadFile, validate({ body: uploadDrawingSchema }), engineeringController.uploadDrawing)
router.put('/drawings/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: drawingIdParams, body: updateDrawingSchema }), engineeringController.updateDrawing)
router.put('/drawings/revisions/:revId/approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.approveDrawingRevision)

// ─── DRAWING EXTRACTION ───────────────────────────────────────────────────────

// Trigger PDF extraction for a revision (re-runs and overwrites previous extraction)
router.post('/drawings/revisions/:revId/extract', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.extractRevisionDimensions)
// Get existing extraction + dimensions for a revision
router.get('/drawings/revisions/:revId/extraction', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), engineeringController.getRevisionExtraction)
// Manually add a dimension to a revision
router.post('/drawings/revisions/:revId/dimensions', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: createDimensionSchema }), engineeringController.createDimension)
// Edit a single dimension (fix extraction errors, map to operation, mark critical, etc.)
router.put('/drawings/dimensions/:dimId', requireAny('ADMIN', 'MANAGER'), validate({ params: dimIdParams, body: updateDimensionSchema }), engineeringController.updateDimension)
// Delete an incorrect dimension
router.delete('/drawings/dimensions/:dimId', requireAny('ADMIN', 'MANAGER'), validate({ params: dimIdParams, body: emptyBody }), engineeringController.deleteDimension)
// AI: suggest process plan from extracted dimensions
router.post('/drawings/revisions/:revId/plan-process', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.planProcess)
// AI: confirm the process plan → creates routing + assigns dimensions
router.post('/drawings/revisions/:revId/confirm-plan', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams }), engineeringController.confirmPlan)
// AI: generate NC code for a routing operation
router.post('/routing-operations/:opId/generate-nc-code', requireAny('ADMIN', 'MANAGER'), validate({ params: routingOpIdParams, body: emptyBody }), engineeringController.generateNcCode)
// AI availability check
router.get('/ai-status', requireInternal, engineeringController.getAiStatus)

// ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

router.get('/nc-programs', requireInternal, validate({ query: listNcProgramsQuery }), engineeringController.listNcPrograms)
router.get('/nc-programs/:id', requireInternal, validate({ params: ncProgramIdParams, query: emptyQuery }), engineeringController.getNcProgram)
// create program + version (multipart)
router.post('/nc-programs/upload', requireAny('ADMIN', 'MANAGER'), uploadFile, validate({ body: uploadNcProgramSchema }), engineeringController.uploadNcProgram)
router.put('/nc-programs/:id/versions/:vId/set-current', requireAny('ADMIN', 'MANAGER'), validate({ params: ncVersionParams, body: emptyBody }), engineeringController.setCurrentNcVersion)

// ─── PPAP ────────────────────────────────────────────────────────────────────

router.get('/ppap-documents', requireInternal, validate({ query: listPpapQuery }), engineeringController.listPpapDocuments)
// multipart, file optional
router.post('/ppap-documents', requireAny('ADMIN', 'MANAGER', 'QUALITY'), uploadFile, validate({ body: createPpapSchema }), engineeringController.createPpapDocument)
// multipart (file re-upload) or JSON (status change)
router.put('/ppap-documents/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), uploadFile, validate({ params: ppapIdParams, body: updatePpapSchema }), engineeringController.updatePpapDocument)

export default router
