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
