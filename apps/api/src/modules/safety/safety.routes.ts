import { Router, RequestHandler } from 'express'
import { safetyController } from './safety.controller'
import { requireAny, requireInternal } from '@/middleware/rbac'
import { upload } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, incidentIdParams, documentIdParams,
  listIncidentsQuery, createIncidentSchema, updateIncidentSchema, closeIncidentSchema,
  listDocumentsQuery, expiringDocumentsQuery, createDocumentSchema, updateDocumentSchema,
} from './safety.validators'

const router = Router()
// multer passes JSON requests straight through, so document routes accept JSON or multipart
const uploadFile = upload.single('file') as unknown as RequestHandler
const SAFETY_EDITORS = ['ADMIN', 'MANAGER', 'SAFETY'] as const

// Any staff member may view and report incidents; only safety editors may change / close them.
router.get('/incidents', requireInternal, validate({ query: listIncidentsQuery }), safetyController.listIncidents)
router.post('/incidents', requireInternal, validate({ body: createIncidentSchema }), safetyController.createIncident)
router.get('/incidents/:id', requireInternal, validate({ params: incidentIdParams, query: emptyQuery }), safetyController.getIncident)
router.put('/incidents/:id', requireAny(...SAFETY_EDITORS), validate({ params: incidentIdParams, body: updateIncidentSchema }), safetyController.updateIncident)
router.post('/incidents/:id/close', requireAny(...SAFETY_EDITORS), validate({ params: incidentIdParams, body: closeIncidentSchema }), safetyController.closeIncident)

router.get('/documents/expiring', requireInternal, validate({ query: expiringDocumentsQuery }), safetyController.getExpiringDocuments)
router.get('/documents', requireInternal, validate({ query: listDocumentsQuery }), safetyController.listDocuments)
router.post('/documents/upload', requireAny(...SAFETY_EDITORS), uploadFile, validate({ body: createDocumentSchema }), safetyController.createDocument)
router.post('/documents', requireAny(...SAFETY_EDITORS), uploadFile, validate({ body: createDocumentSchema }), safetyController.createDocument)
router.get('/documents/:id', requireInternal, validate({ params: documentIdParams, query: emptyQuery }), safetyController.getDocument)
router.put('/documents/:id', requireAny(...SAFETY_EDITORS), uploadFile, validate({ params: documentIdParams, body: updateDocumentSchema }), safetyController.updateDocument)
router.delete('/documents/:id', requireAny(...SAFETY_EDITORS), validate({ params: documentIdParams }), safetyController.deleteDocument)

export default router
