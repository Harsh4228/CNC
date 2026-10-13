import { Router, RequestHandler } from 'express'
import { safetyController } from './safety.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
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
const safetyEdit = requirePermission('safety.edit')
// Reading incidents / documents: the safety screens' permission (reporting an incident stays open to all staff)
const safetyRead = requirePermission('safety.view', 'safety.edit')

// Any staff member may view and report incidents; only safety editors may change / close them.
router.get('/incidents', safetyRead, validate({ query: listIncidentsQuery }), safetyController.listIncidents)
router.post('/incidents', requireInternal, validate({ body: createIncidentSchema }), safetyController.createIncident)
router.get('/incidents/:id', safetyRead, validate({ params: incidentIdParams, query: emptyQuery }), safetyController.getIncident)
router.put('/incidents/:id', safetyEdit, validate({ params: incidentIdParams, body: updateIncidentSchema }), safetyController.updateIncident)
router.post('/incidents/:id/close', safetyEdit, validate({ params: incidentIdParams, body: closeIncidentSchema }), safetyController.closeIncident)

router.get('/documents/expiring', safetyRead, validate({ query: expiringDocumentsQuery }), safetyController.getExpiringDocuments)
router.get('/documents', safetyRead, validate({ query: listDocumentsQuery }), safetyController.listDocuments)
router.post('/documents/upload', safetyEdit, uploadFile, validate({ body: createDocumentSchema }), safetyController.createDocument)
router.post('/documents', safetyEdit, uploadFile, validate({ body: createDocumentSchema }), safetyController.createDocument)
router.get('/documents/:id', safetyRead, validate({ params: documentIdParams, query: emptyQuery }), safetyController.getDocument)
router.put('/documents/:id', safetyEdit, uploadFile, validate({ params: documentIdParams, body: updateDocumentSchema }), safetyController.updateDocument)
router.delete('/documents/:id', safetyEdit, validate({ params: documentIdParams }), safetyController.deleteDocument)

export default router
