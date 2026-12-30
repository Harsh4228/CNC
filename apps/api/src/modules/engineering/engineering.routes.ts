import { Router, RequestHandler } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { uploadFile } from '@/middleware/upload'
import { requireModule } from '@/platform/tenantMiddleware'
import { validate } from '@/middleware/validate'
import { revertReasonSchema } from '@/utils/validation'
import {
  emptyQuery, emptyBody,
  listDrawingsQuery, drawingIdParams, balloonAutoSchema, balloonSpotSchema, pageImageQuery, revisionIdParams, uploadDrawingSchema, updateDrawingSchema, revisionCastingSchema,
  listNcProgramsQuery, ncProgramIdParams, ncVersionParams, uploadNcProgramSchema,
  listPpapQuery, ppapIdParams, createPpapSchema, updatePpapSchema,
  dimIdParams, createDimensionSchema, updateDimensionSchema,
  opIdParams, jobIdParams, itemIdParams, confirmPlanSchema, generateNcSchema, saveNcSchema, createItemFromDrawingSchema, createItemFromBalloonedSchema, adoptBalloonedSchema, setVariantSchema, defaultToleranceSchema,
  verifyDimensionsSchema, assignDimensionsSchema, unverifyDimensionsSchema, importDimensionsSchema, applyDrawingFieldsSchema, dimensionTemplateQuery,
  dimensionBatchSchema, copyDimensionsSchema,
  generateSetupPlanSchema, approveSetupPlanSchema, fillPlaceholderSchema, recordSimulationSchema, dncProgramNoSchema,
  saveVersionCodeSchema, fixtureOptionsQuery, analyzeDrawingSchema, startNcWorkflowSchema,
  queryIdParams, createDrawingQuerySchema, extractRequestSchema, planProcessRequestSchema, answerDrawingQuerySchema, wiIdParams, wiVersionParams, updateWorkInstructionSchema,
} from './engineering.validation'
import { ncProveOutController as proveOut } from './controllers/ncProveOut.controller'
import { addProveOutSchema, compareProgramsSchema, revIdParams as proofRevParams } from './ncProveOut.validation'
import { drawingQueryController as drawingQuery } from './drawingQueries'
import { workInstructionController as workInstruction } from './workInstructions'
import { drawingController as drawing } from './controllers/drawing.controller'
import { flowController as flow } from './controllers/flow.controller'
import { extractionController as extraction } from './controllers/extraction.controller'
import { dimensionController as dimension } from './controllers/dimension.controller'
import { drawingConflictController as drawingConflict } from './controllers/drawingConflict.controller'
import { processPlanController as processPlan } from './controllers/processPlan.controller'
import { ncProgramController as ncProgram } from './controllers/ncProgram.controller'
import { ppapController as ppap } from './controllers/ppap.controller'
import { nxImportController as nxImport } from './nxImport/nxImport.controller'
import { nxImportConfirmSchema, nxPreviewQuerySchema } from './nxImport/nxImport.validation'

const router = Router()

// Reads: any staff member (CUSTOMER logins may not see drawings / NC code). Changes need the engineering
// permissions (Admin → Roles & Permissions).
const edit = requirePermission('engineering.edit')
// AI steps: engineering.edit AND the company's AI module (checked before any upload or AI call)
const ai: RequestHandler[] = [edit, requireModule('ai')]
const approve = requirePermission('engineering.approve')
const revert = requirePermission('engineering.revert')
// Uploads: validate() runs after multer so it sees the multipart body fields.

// ─── DRAWINGS ────────────────────────────────────────────────────────────────

router.get('/drawings', requireInternal, validate({ query: listDrawingsQuery }), drawing.list)
router.get('/drawings/:id', requireInternal, validate({ params: drawingIdParams, query: emptyQuery }), drawing.get)
// One upload for both a new drawing and a new revision (multipart; file required)
router.post('/drawings', edit, ...uploadFile, validate({ body: uploadDrawingSchema }), drawing.upload)
router.put('/drawings/:id', edit, validate({ params: drawingIdParams, body: updateDrawingSchema }), drawing.update)
router.put('/drawings/revisions/:revId/set-current', edit, validate({ params: revisionIdParams, body: emptyBody }), drawing.setCurrentRevision)
router.delete('/drawings/revisions/:revId', edit, validate({ params: revisionIdParams, body: emptyBody }), drawing.removeRevision)
router.get('/drawings/revisions/:revId/routings', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), drawing.getRevisionRoutings)
router.put('/drawings/revisions/:revId/approve', approve, validate({ params: revisionIdParams, body: emptyBody }), drawing.approveRevision)
// Reverting an approval / release is Admin-only and needs a reason (kept in the audit log)
router.post('/drawings/revisions/:revId/revert-approval', revert, validate({ params: revisionIdParams, body: revertReasonSchema }), drawing.revertApproval)

// ─── ENGINEERING FLOW: drawing → dimensions → routing → NC ────────────────────
// AI steps (extract / analyze / plan / nc) answer 202 { jobId }; poll GET /ai-jobs/:jobId for the result.

router.get('/ai-status', requireInternal, flow.getAiStatus)
router.get('/ai-jobs/:jobId', requireInternal, validate({ params: jobIdParams, query: emptyQuery }), flow.getAiJob)
router.get('/items/:itemId/flow-status', requireInternal, validate({ params: itemIdParams, query: emptyQuery }), flow.getItemFlowStatus)
// Make this part ready: the item's steps from drawing to release, each done when its data exists
router.get('/items/:itemId/readiness', requireInternal, validate({ params: itemIdParams, query: emptyQuery }), flow.getItemReadiness)

// New item from drawing: 1) analyze the file (prefills the item form)  2) create item + drawing + extraction
router.post('/drawings/analyze', ...ai, ...uploadFile, validate({ body: analyzeDrawingSchema }), extraction.analyze)
// A 3D model (STEP / STL) → overall size, volume, round faces. No AI; the file is not kept
router.post('/drawings/read-model', edit, ...uploadFile, validate({ body: emptyBody }), extraction.readModel)
router.post('/drawings/read-casting', ...ai, ...uploadFile, validate({ body: emptyBody }), extraction.readCasting)
router.post('/drawings/revisions/:revId/read-casting', ...ai, validate({ params: revisionIdParams, body: emptyBody }), extraction.readCastingRevision)
router.post('/drawings/revisions/:revId/model', edit, ...uploadFile, validate({ params: revisionIdParams, body: emptyBody }), drawing.uploadModel)
router.put('/drawings/revisions/:revId/casting', edit, validate({ params: revisionIdParams, body: revisionCastingSchema }), drawing.setRevisionCasting)
router.post('/items-from-ballooned', edit, requirePermission('ballooning.view'), validate({ body: createItemFromBalloonedSchema }), extraction.createItemFromBallooned)
router.post('/drawings/adopt-ballooned', edit, requirePermission('ballooning.view'), validate({ body: adoptBalloonedSchema }), extraction.adoptBallooned)
router.post('/items-from-drawing', edit, validate({ body: createItemFromDrawingSchema }), extraction.createItemFromDrawing)

// Extraction for an existing revision (re-runs; manually added dimensions are kept)
router.post('/drawings/revisions/:revId/extract', ...ai, validate({ params: revisionIdParams, body: extractRequestSchema }), extraction.extract)
router.get('/drawings/revisions/:revId/read-requests', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), extraction.readRequests)
// Table drawings: choose the size → values / limits re-resolved from the stored transcription (no AI call)
router.put('/drawings/revisions/:revId/variant', edit, validate({ params: revisionIdParams, body: setVariantSchema }), extraction.setVariant)
// Tolerance for dimensions the drawing gives none for → limits recomputed (no AI call)
router.put('/drawings/revisions/:revId/default-tolerance', edit, validate({ params: revisionIdParams, body: defaultToleranceSchema }), extraction.setDefaultTolerance)
router.get('/drawings/revisions/:revId/extraction', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), extraction.get)
router.post('/drawings/revisions/:revId/dimensions', edit, validate({ params: revisionIdParams, body: createDimensionSchema }), dimension.create)
router.put('/drawings/dimensions/:dimId', edit, validate({ params: dimIdParams, body: updateDimensionSchema }), dimension.update)
router.delete('/drawings/dimensions/:dimId', edit, validate({ params: dimIdParams, body: emptyBody }), dimension.remove)
// Verify (AI / text / Excel rows are suggestions until a person ticks them off) and the Excel template
// Balloons on the drawing: place / number them, drag one, and the page picture they sit on
router.post('/drawings/revisions/:revId/balloons', edit, validate({ params: revisionIdParams, body: balloonAutoSchema }), dimension.autoBalloon)
router.put('/drawings/dimensions/:dimId/balloon', edit, validate({ params: dimIdParams, body: balloonSpotSchema }), dimension.moveBalloon)
router.get('/drawings/revisions/:revId/page.png', requireInternal, validate({ params: revisionIdParams, query: pageImageQuery }), dimension.pageImage)
router.post('/drawings/revisions/:revId/dimensions/batch', edit, validate({ params: revisionIdParams, body: dimensionBatchSchema }), dimension.saveBatch)
router.get('/drawings/revisions/:revId/dimensions/copy-sources', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), dimension.copySources)
router.post('/drawings/revisions/:revId/dimensions/copy', edit, validate({ params: revisionIdParams, body: copyDimensionsSchema }), dimension.copy)
router.get('/drawings/revisions/:revId/dimensions/steps', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), dimension.steps)
router.post('/drawings/revisions/:revId/dimensions/assign', edit, validate({ params: revisionIdParams, body: assignDimensionsSchema }), dimension.assign)
router.post('/drawings/revisions/:revId/dimensions/verify', approve, validate({ params: revisionIdParams, body: verifyDimensionsSchema }), dimension.verify)
router.post('/drawings/revisions/:revId/dimensions/unverify', approve, validate({ params: revisionIdParams, body: unverifyDimensionsSchema }), dimension.unverify)
router.get('/drawings/revisions/:revId/dimensions/template.xlsx', requireInternal, validate({ params: revisionIdParams, query: dimensionTemplateQuery }), dimension.template)
router.post('/drawings/revisions/:revId/dimensions/import', edit, ...uploadFile, validate({ params: revisionIdParams, body: importDimensionsSchema }), dimension.import)
// Drawing vs Item: the primary drawing's reading compared with the item; the user picks what to take over
router.get('/items/:itemId/drawing-conflicts', requireInternal, validate({ params: itemIdParams, query: emptyQuery }), drawingConflict.get)
router.post('/items/:itemId/drawing-conflicts/apply', edit, validate({ params: itemIdParams, body: applyDrawingFieldsSchema }), drawingConflict.apply)

// Process plan: AI proposal → engineer edits → confirm creates the routing and links dimensions
router.post('/drawings/revisions/:revId/plan-process', ...ai, validate({ params: revisionIdParams, body: planProcessRequestSchema }), processPlan.plan)
router.post('/drawings/revisions/:revId/confirm-plan', edit, validate({ params: revisionIdParams, body: confirmPlanSchema }), processPlan.confirm)

// Import from NX: the journal to run in NX, then the export (.json) or the part (.prt) → proposed steps → reviewed steps saved
router.get('/nx-import/journal', edit, validate({ query: emptyQuery }), nxImport.journal)
router.post('/items/:itemId/nx-import/preview', edit, ...uploadFile, validate({ params: itemIdParams, query: nxPreviewQuerySchema }), nxImport.preview)
router.post('/items/:itemId/nx-import/confirm', edit, validate({ params: itemIdParams, body: nxImportConfirmSchema }), nxImport.confirm)

// NC program per routing operation: AI draft → review → save as a versioned program
router.post('/routing-operations/:opId/generate-nc-code', ...ai, validate({ params: opIdParams, body: generateNcSchema }), ncProgram.generateNcCode)
router.post('/routing-operations/:opId/nc-program', edit, validate({ params: opIdParams, body: saveNcSchema }), ncProgram.saveNcProgram)
// The full NC workflow of a step: its open draft, else a new empty draft (setup plan first)
router.post('/routing-operations/:opId/nc-workflow', edit, validate({ params: opIdParams, body: startNcWorkflowSchema }), ncProgram.startWorkflow)
// Setup plan (AI-assisted, programmer-approved)
router.post('/routing-operations/:opId/generate-setup-plan', ...ai, validate({ params: opIdParams, body: generateSetupPlanSchema }), ncProgram.generateSetupPlan)
// The shop's fixtures, for picking one in a setup plan (a harmless lookup: code, name, type, status)
router.get('/fixture-options', requireInternal, validate({ query: fixtureOptionsQuery }), ncProgram.fixtureOptions)
// DNC program number on routing operation
router.put('/routing-operations/:opId/dnc-program-no', edit, validate({ params: opIdParams, body: dncProgramNoSchema }), ncProgram.updateDncProgramNo)

// ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

router.get('/nc-programs', requireInternal, validate({ query: listNcProgramsQuery }), ncProgram.list)
router.get('/nc-programs/:id/model-shape', requireInternal, validate({ params: ncProgramIdParams, query: emptyQuery }), ncProgram.modelShape)
router.get('/nc-programs/:id', requireInternal, validate({ params: ncProgramIdParams, query: emptyQuery }), ncProgram.get)
// create program + version (multipart)
router.post('/nc-programs/upload', edit, ...uploadFile, validate({ body: uploadNcProgramSchema }), ncProgram.upload)
// Prove-out: DRAFT → PROVEN (first piece OK) → RELEASED (operators get it). set-current = release (older clients)
router.put('/nc-programs/:id/versions/:vId/prove', approve, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.prove)
router.put('/nc-programs/:id/versions/:vId/release', edit, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.release)
router.post('/nc-programs/:id/versions/:vId/revert-release', revert, validate({ params: ncVersionParams, body: revertReasonSchema }), ncProgram.revertRelease)
router.put('/nc-programs/:id/versions/:vId/set-current', edit, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.release)
// Approve setup plan on a version
router.post('/nc-programs/:id/versions/:vId/approve-setup-plan', edit, validate({ params: ncVersionParams, body: approveSetupPlanSchema }), ncProgram.approveSetupPlan)
// Put the code into a draft version (kept with its setup plan): from the editor / AI, or the CAM system's file
router.put('/nc-programs/:id/versions/:vId/code', edit, validate({ params: ncVersionParams, body: saveVersionCodeSchema }), ncProgram.saveVersionCode)
router.post('/nc-programs/:id/versions/:vId/file', edit, ...uploadFile, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.uploadVersionFile)
// Fill a NEEDS_CAM placeholder block
router.post('/nc-programs/:id/versions/:vId/fill-placeholder', edit, validate({ params: ncVersionParams, body: fillPlaceholderSchema }), ncProgram.fillPlaceholder)
// Simulation sign-off (file optional)
router.post('/nc-programs/:id/versions/:vId/simulation', approve, ...uploadFile, validate({ params: ncVersionParams, body: recordSimulationSchema }), ncProgram.recordSimulation)
// Prove-out: the next batch runs the verified draft; the first-off approval of that run proves it
router.post('/nc-programs/:id/versions/:vId/send-for-prove-out', edit, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.sendForProveOut)
router.post('/nc-programs/:id/versions/:vId/withdraw-prove-out', edit, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.withdrawProveOut)
// Edit as new version: a proven / released version's code + setup plan → a new DRAFT (or the open draft)
router.post('/nc-programs/:id/versions/:vId/new-draft', edit, validate({ params: ncVersionParams, body: emptyBody }), ncProgram.newDraftFrom)
// Setup sheet + tool offset sheet (read-only)
router.get('/nc-programs/:id/versions/:vId/prove-out', requireInternal, validate({ params: ncVersionParams, query: emptyQuery }), proveOut.get)
router.post('/nc-programs/:id/versions/:vId/prove-out', edit, validate({ params: ncVersionParams, body: addProveOutSchema }), proveOut.add)
router.post('/nc-programs/:id/versions/:vId/compare', edit, validate({ params: ncVersionParams, body: compareProgramsSchema }), proveOut.compare)
router.get('/nc-programs/proof-by-revision/:revId', requireInternal, validate({ params: proofRevParams, query: emptyQuery }), proveOut.byRevision)
router.get('/nc-programs/:id/versions/:vId/setup-sheet', requireInternal, validate({ params: ncVersionParams, query: emptyQuery }), ncProgram.getSetupSheet)
router.get('/nc-programs/:id/versions/:vId/tool-offset-sheet', requireInternal, validate({ params: ncVersionParams, query: emptyQuery }), ncProgram.getToolOffsetSheet)
// Download for NX: part model, program, setup plan + tools, and an NX Open journal that builds the CAM setup
router.get('/nc-programs/:id/versions/:vId/nx-package', requireInternal, validate({ params: ncVersionParams, query: emptyQuery }), ncProgram.nxPackage)

// ─── PPAP ────────────────────────────────────────────────────────────────────

router.get('/ppap-documents', requireInternal, validate({ query: listPpapQuery }), ppap.list)
// multipart, file optional
router.post('/ppap-documents', approve, ...uploadFile, validate({ body: createPpapSchema }), ppap.create)
// multipart (file re-upload) or JSON (status change)
router.put('/ppap-documents/:id', approve, ...uploadFile, validate({ params: ppapIdParams, body: updatePpapSchema }), ppap.update)

// ─── CUSTOMER QUERIES (drawing revision) ─────────────────────────────────────
// An open query blocks approving the routing built for that revision
router.get('/drawings/revisions/:revId/queries', requireInternal, validate({ params: revisionIdParams, query: emptyQuery }), drawingQuery.list)
router.post('/drawings/revisions/:revId/queries', edit, validate({ params: revisionIdParams, body: createDrawingQuerySchema }), drawingQuery.create)
router.post('/drawing-queries/:id/answer', edit, validate({ params: queryIdParams, body: answerDrawingQuerySchema }), drawingQuery.answer)
router.post('/drawing-queries/:id/reopen', edit, validate({ params: queryIdParams, body: emptyBody }), drawingQuery.reopen)

// ─── WORK INSTRUCTIONS (steps without an NC program) ─────────────────────────
// Draft → Reviewed (engineering.approve) → Released (engineering.approve); a released version is never edited
router.get('/routing-operations/:opId/work-instruction', requireInternal, validate({ params: opIdParams, query: emptyQuery }), workInstruction.get)
router.post('/routing-operations/:opId/work-instruction', edit, validate({ params: opIdParams, body: emptyBody }), workInstruction.create)
router.put('/work-instructions/:id/versions/:vId', edit, validate({ params: wiVersionParams, body: updateWorkInstructionSchema }), workInstruction.update)
router.post('/work-instructions/:id/versions/:vId/review', approve, validate({ params: wiVersionParams, body: emptyBody }), workInstruction.review)
router.post('/work-instructions/:id/versions/:vId/back-to-draft', edit, validate({ params: wiVersionParams, body: emptyBody }), workInstruction.backToDraft)
router.post('/work-instructions/:id/versions/:vId/release', approve, validate({ params: wiVersionParams, body: emptyBody }), workInstruction.release)
router.post('/work-instructions/:id/new-version', edit, validate({ params: wiIdParams, body: emptyBody }), workInstruction.newVersion)

export default router
