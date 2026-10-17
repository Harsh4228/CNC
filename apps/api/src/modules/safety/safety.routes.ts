import { Router, RequestHandler } from 'express'
import { incidentController as incident } from './controllers/incident.controller'
import { documentController as document } from './controllers/document.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { upload } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, incidentIdParams, documentIdParams,
  listIncidentsQuery, createIncidentSchema, updateIncidentSchema, closeIncidentSchema,
  listDocumentsQuery, expiringDocumentsQuery, createDocumentSchema, updateDocumentSchema,
} from './safety.validation'

const router = Router()
// multer passes JSON requests straight through, so document routes accept JSON or multipart
const uploadFile = upload.single('file') as unknown as RequestHandler
const safetyEdit = requirePermission('safety.edit')
// Reading incidents / documents: the safety screens' permission (reporting an incident stays open to all staff)
const safetyRead = requirePermission('safety.view', 'safety.edit')

// Any staff member may view and report incidents; only safety editors may change / close them.
router.get('/incidents', safetyRead, validate({ query: listIncidentsQuery }), incident.list)
router.post('/incidents', requireInternal, validate({ body: createIncidentSchema }), incident.create)
router.get('/incidents/:id', safetyRead, validate({ params: incidentIdParams, query: emptyQuery }), incident.get)
router.put('/incidents/:id', safetyEdit, validate({ params: incidentIdParams, body: updateIncidentSchema }), incident.update)
router.post('/incidents/:id/close', safetyEdit, validate({ params: incidentIdParams, body: closeIncidentSchema }), incident.close)

router.get('/documents/expiring', safetyRead, validate({ query: expiringDocumentsQuery }), document.getExpiring)
router.get('/documents', safetyRead, validate({ query: listDocumentsQuery }), document.list)
router.post('/documents/upload', safetyEdit, uploadFile, validate({ body: createDocumentSchema }), document.create)
router.post('/documents', safetyEdit, uploadFile, validate({ body: createDocumentSchema }), document.create)
router.get('/documents/:id', safetyRead, validate({ params: documentIdParams, query: emptyQuery }), document.get)
router.put('/documents/:id', safetyEdit, uploadFile, validate({ params: documentIdParams, body: updateDocumentSchema }), document.update)
router.delete('/documents/:id', safetyEdit, validate({ params: documentIdParams }), document.remove)

export default router
