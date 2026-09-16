import { Router, RequestHandler } from 'express'
import { engineeringController } from '../controllers/engineering.controller'
import { requireAny } from '../middleware/rbac'
import { upload } from '../middleware/upload'

const router = Router()
const uploadFile = upload.single('file') as unknown as RequestHandler

// ─── DRAWINGS ────────────────────────────────────────────────────────────────

// GET /engineering/drawings?page=&pageSize=&itemId=&search=
router.get('/drawings', engineeringController.listDrawings)

// GET /engineering/drawings/:id  (with all revisions)
router.get('/drawings/:id', engineeringController.getDrawing)

// POST /engineering/drawings/upload  — find-or-create drawing + add revision (multipart)
router.post('/drawings/upload', requireAny('ADMIN', 'MANAGER'), uploadFile, engineeringController.uploadDrawingRevision)

// PUT /engineering/drawings/revisions/:revId/approve
router.put('/drawings/revisions/:revId/approve', requireAny('ADMIN', 'MANAGER', 'QUALITY'), engineeringController.approveDrawingRevision)

// ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

// GET /engineering/nc-programs?page=&pageSize=&itemId=&machineId=&search=
router.get('/nc-programs', engineeringController.listNcPrograms)

// GET /engineering/nc-programs/:id  (with all versions)
router.get('/nc-programs/:id', engineeringController.getNcProgram)

// POST /engineering/nc-programs/upload  — create program + version (multipart)
router.post('/nc-programs/upload', requireAny('ADMIN', 'MANAGER'), uploadFile, engineeringController.uploadNcProgram)

// PUT /engineering/nc-programs/:id/versions/:vId/set-current
router.put('/nc-programs/:id/versions/:vId/set-current', requireAny('ADMIN', 'MANAGER'), engineeringController.setCurrentNcVersion)

// ─── PPAP ────────────────────────────────────────────────────────────────────

// GET /engineering/ppap-documents?page=&pageSize=&itemId=&customerId=&status=
router.get('/ppap-documents', engineeringController.listPpapDocuments)

// POST /engineering/ppap-documents  (multipart, file optional)
router.post('/ppap-documents', requireAny('ADMIN', 'MANAGER', 'QUALITY'), uploadFile, engineeringController.createPpapDocument)

// PUT /engineering/ppap-documents/:id  (multipart, file optional for re-upload)
router.put('/ppap-documents/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), uploadFile, engineeringController.updatePpapDocument)

export default router
