import { Router, RequestHandler } from 'express'
import { engineeringController } from './engineering.controller'
import { requireAny, requireInternal } from '@/middleware/rbac'
import { upload } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import { requireRole } from '@/middleware/rbac'
import { revertReasonSchema } from '@/utils/validation'
import {
  emptyQuery, emptyBody,
  listDrawingsQuery, drawingIdParams, revisionIdParams, uploadDrawingSchema, updateDrawingSchema,
  listNcProgramsQuery, ncProgramIdParams, ncVersionParams, uploadNcProgramSchema,
  listPpapQuery, ppapIdParams, createPpapSchema, updatePpapSchema,
  dimIdParams, createDimensionSchema, updateDimensionSchema,
  opIdParams, jobIdParams, itemIdParams, confirmPlanSchema, generateNcSchema, saveNcSchema, createItemFromDrawingSchema, setVariantSchema, defaultToleranceSchema,
  verifyDimensionsSchema, unverifyDimensionsSchema, importDimensionsSchema, applyDrawingFieldsSchema, dimensionTemplateQuery,
  dimensionBatchSchema,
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
router.put('/drawings/revisions/:revId/set-current', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.setCurrentRevision)
router.get('/drawings/revisions/:revId/routings', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), engineeringController.getRevisionRoutings)
router.put('/drawings/revisions/:revId/approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: revisionIdParams, body: emptyBody }), engineeringController.approveDrawingRevision)
// Reverting an approval / release is Admin-only and needs a reason (kept in the audit log)
router.post('/drawings/revisions/:revId/revert-approval', requireRole('ADMIN'), validate({ params: revisionIdParams, body: revertReasonSchema }), engineeringController.revertDrawingApproval)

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
// Verify (AI / text / Excel rows are suggestions until a person ticks them off) and the Excel template
router.post('/drawings/revisions/:revId/dimensions/batch', requireAny('ADMIN', 'MANAGER'), validate({ params: revisionIdParams, body: dimensionBatchSchema }), engineeringController.saveDimensionBatch)
router.post('/drawings/revisions/:revId/dimensions/verify', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: revisionIdParams, body: verifyDimensionsSchema }), engineeringController.verifyDimensions)
router.post('/drawings/revisions/:revId/dimensions/unverify', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: revisionIdParams, body: unverifyDimensionsSchema }), engineeringController.unverifyDimensions)
router.get('/drawings/revisions/:revId/dimensions/template.xlsx', requireInternal, validate({ params: revisionIdParams, query: dimensionTemplateQuery }), engineeringController.dimensionTemplate)
router.post('/drawings/revisions/:revId/dimensions/import', requireAny('ADMIN', 'MANAGER'), uploadFile, validate({ params: revisionIdParams, body: importDimensionsSchema }), engineeringController.importDimensions)
// Drawing vs Item: the primary drawing's reading compared with the item; the user picks what to take over
router.get('/items/:itemId/drawing-conflicts', requireInternal, validate({ params: itemIdParams, query: emptyQuery }), engineeringController.getDrawingConflicts)
router.post('/items/:itemId/drawing-conflicts/apply', requireAny('ADMIN', 'MANAGER'), validate({ params: itemIdParams, body: applyDrawingFieldsSchema }), engineeringController.applyDrawingFields)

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
// Prove-out: DRAFT → PROVEN (first piece OK) → RELEASED (operators get it). set-current = release (older clients)
router.put('/nc-programs/:id/versions/:vId/prove', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: ncVersionParams, body: emptyBody }), engineeringController.proveNcVersion)
router.put('/nc-programs/:id/versions/:vId/release', requireAny('ADMIN', 'MANAGER'), validate({ params: ncVersionParams, body: emptyBody }), engineeringController.releaseNcVersion)
router.post('/nc-programs/:id/versions/:vId/revert-release', requireRole('ADMIN'), validate({ params: ncVersionParams, body: revertReasonSchema }), engineeringController.revertNcRelease)
router.put('/nc-programs/:id/versions/:vId/set-current', requireAny('ADMIN', 'MANAGER'), validate({ params: ncVersionParams, body: emptyBody }), engineeringController.releaseNcVersion)

// ─── PPAP ────────────────────────────────────────────────────────────────────

router.get('/ppap-documents', requireInternal, validate({ query: listPpapQuery }), engineeringController.listPpapDocuments)
// multipart, file optional
router.post('/ppap-documents', requireAny('ADMIN', 'MANAGER', 'QUALITY'), uploadFile, validate({ body: createPpapSchema }), engineeringController.createPpapDocument)
// multipart (file re-upload) or JSON (status change)
router.put('/ppap-documents/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), uploadFile, validate({ params: ppapIdParams, body: updatePpapSchema }), engineeringController.updatePpapDocument)

export default router
