import { Router, RequestHandler } from 'express'
import { engineeringController } from './engineering.controller'
import { requireAny, requireInternal } from '@/middleware/rbac'
import { upload } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, emptyBody,
  listDrawingsQuery, drawingIdParams, revisionIdParams, uploadDrawingRevisionSchema, updateDrawingSchema,
  listNcProgramsQuery, ncProgramIdParams, ncVersionParams, uploadNcProgramSchema,
  listPpapQuery, ppapIdParams, createPpapSchema, updatePpapSchema,
  dimIdParams, createDimensionSchema, updateDimensionSchema,
  opIdParams, jobIdParams, itemIdParams, confirmPlanSchema, generateNcSchema, saveNcSchema, createItemFromDrawingSchema, setVariantSchema, defaultToleranceSchema,
} from './engineering.validators'

const router = Router()
const uploadFile = upload.single('file') as unknown as RequestHandler

// Reads: any staff member (CUSTOMER logins may not see drawings / NC code).
// Uploads: validate() runs after multer so it sees the multipart body fields.

// ─── DRAWINGS ────────────────────────────────────────────────────────────────

router.get('/drawings', requireInternal, validate({ query: listDrawingsQuery }), engineeringController.listDrawings)
router.get('/drawings/:id', requireInternal, validate({ params: drawingIdParams, query: emptyQuery }), engineeringController.getDrawing)
// find-or-create drawing + add revision (multipart)
router.post('/drawings/upload', requireAny('ADMIN', 'MANAGER'), uploadFile, validate({ body: uploadDrawingRevisionSchema }), engineeringController.uploadDrawingRevision)
router.put('/drawings/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: drawingIdParams, body: updateDrawingSchema }), engineeringController.updateDrawing)
router.put('/drawings/revisions/:revId/set-current', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.setCurrentRevision)
router.get('/drawings/revisions/:revId/routings', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), engineeringController.getRevisionRoutings)
router.put('/drawings/revisions/:revId/approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.approveDrawingRevision)

// ─── ENGINEERING FLOW: drawing → dimensions → routing → NC ────────────────────
// AI steps (extract / analyze / plan / nc) answer 202 { jobId }; poll GET /ai-jobs/:jobId for the result.

router.get('/ai-status', requireInternal, engineeringController.getAiStatus)
router.get('/ai-jobs/:jobId', requireInternal, validate({ params: jobIdParams, query: emptyQuery }), engineeringController.getAiJob)
router.get('/items/:itemId/flow-status', requireInternal, validate({ params: itemIdParams, query: emptyQuery }), engineeringController.getItemFlowStatus)

// New item from drawing: 1) analyze the file (prefills the item form)  2) create item + drawing + extraction
router.post('/drawings/analyze', requireAny('ADMIN', 'MANAGER'), uploadFile, validate({ body: emptyBody }), engineeringController.analyzeDrawing)
router.post('/items-from-drawing', requireAny('ADMIN', 'MANAGER'), validate({ body: createItemFromDrawingSchema }), engineeringController.createItemFromDrawing)

// Extraction for an existing revision (re-runs; manually added dimensions are kept)
router.post('/drawings/revisions/:revId/extract', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.extractRevisionDimensions)
// Table drawings: choose the size → values / limits re-resolved from the stored transcription (no AI call)
router.put('/drawings/revisions/:revId/variant', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: setVariantSchema }), engineeringController.setDrawingVariant)
// Tolerance for dimensions the drawing gives none for → limits recomputed (no AI call)
router.put('/drawings/revisions/:revId/default-tolerance', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: defaultToleranceSchema }), engineeringController.setDefaultTolerance)
router.get('/drawings/revisions/:revId/extraction', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), engineeringController.getRevisionExtraction)
router.post('/drawings/revisions/:revId/dimensions', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: createDimensionSchema }), engineeringController.createDimension)
router.put('/drawings/dimensions/:dimId', requireAny('ADMIN', 'MANAGER'), validate({ params: dimIdParams, body: updateDimensionSchema }), engineeringController.updateDimension)
router.delete('/drawings/dimensions/:dimId', requireAny('ADMIN', 'MANAGER'), validate({ params: dimIdParams, body: emptyBody }), engineeringController.deleteDimension)

// Process plan: AI proposal → engineer edits → confirm creates the routing and links dimensions
router.post('/drawings/revisions/:revId/plan-process', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.planProcess)
router.post('/drawings/revisions/:revId/confirm-plan', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: confirmPlanSchema }), engineeringController.confirmPlan)

// NC program per routing operation: AI draft → review → save as a versioned program
router.post('/routing-operations/:opId/generate-nc-code', requireAny('ADMIN', 'MANAGER'), validate({ params: opIdParams, body: generateNcSchema }), engineeringController.generateNcCode)
router.post('/routing-operations/:opId/nc-program', requireAny('ADMIN', 'MANAGER'), validate({ params: opIdParams, body: saveNcSchema }), engineeringController.saveNcProgram)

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
