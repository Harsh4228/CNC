// /ballooning — its own module: a company can have it with or without Engineering.
import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { uploadFile } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import { requireModule } from '@/platform/tenantMiddleware'

import { drawingController as drawing } from '../engineering/controllers/drawing.controller'
import { extractionController as extraction } from '../engineering/controllers/extraction.controller'
import { dimensionController as dimension } from '../engineering/controllers/dimension.controller'
import { flowController as flow } from '../engineering/controllers/flow.controller'
import { z } from 'zod'
import { balloonAutoSchema, dimensionTemplateQuery, emptyQuery, extractRequestSchema, jobIdParams, pageImageQuery } from '../engineering/engineering.validation'
import { ballooningController as ballooning } from './ballooning.controller'
import { listQuery, revisionParams, saveSchema, uploadSchema } from './ballooning.validation'

const emptyBody = z.object({}).strict()
const router = Router()
const view = requirePermission('ballooning.view')
const edit = requirePermission('ballooning.edit')

router.get('/drawings', view, validate({ query: listQuery }), ballooning.list)
router.post('/drawings', edit, ...uploadFile, ballooning.onlyDrawingFiles, validate({ body: uploadSchema }), drawing.upload)

router.get('/revisions/:revId', view, validate({ params: revisionParams, query: emptyQuery }), ballooning.get)
router.put('/revisions/:revId', edit, validate({ params: revisionParams, body: saveSchema }), ballooning.save)
router.get('/revisions/:revId/page.png', view, validate({ params: revisionParams, query: pageImageQuery }), dimension.pageImage)
router.get('/revisions/:revId/dimensions.xlsx', view, validate({ params: revisionParams, query: dimensionTemplateQuery }), dimension.template)
// AI reads the drawing and balloons every dimension (answers 202 { jobId })
router.post('/revisions/:revId/read', edit, requireModule('ai'), validate({ params: revisionParams, body: extractRequestSchema }), ballooning.openOnly, extraction.extract)
router.post('/revisions/:revId/check', edit, requireModule('ai'), validate({ params: revisionParams, body: emptyBody }), ballooning.openOnly, ballooning.check)
// Progress of that reading. Ballooning's own address: the Engineering one is closed to companies without it
router.get('/jobs/:jobId', edit, validate({ params: jobIdParams, query: emptyQuery }), flow.getAiJob)
router.post('/revisions/:revId/auto', edit, validate({ params: revisionParams, body: balloonAutoSchema }), ballooning.openOnly, dimension.autoBalloon)

export default router
