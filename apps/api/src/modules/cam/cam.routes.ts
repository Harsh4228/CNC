// /cam — machining code from STEP models. Its own module; it changes nothing outside it except a route step the
// person adds or re-times (which also needs the routing permission).
import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { uploadFile } from '@/middleware/upload'
import { validate } from '@/middleware/validate'
import { drawingController as drawing } from '../engineering/controllers/drawing.controller'
import { emptyQuery } from '../engineering/engineering.validation'
import { camController as cam } from './cam.controller'
import { surfaceController as surface } from './surface.controller'
import { dfmController as dfm } from './dfm.controller'
import { camDraftController as draft } from './camDraft.service'
import { cadModelController as cad } from './cadModel.service'
import { cadListQuery, cadModelSchema, cadParams, cadQuery, cadStepSchema } from './cadModel.validation'
import { draftParams, draftQuery, workspaceDraftSchema } from './camDraft.validation'
import { assemblyChoiceSchema, assemblyQuery, saveEditsSchema } from './camModelEdits.validation'
import { finishingSchema, restSchema, roughingSchema, stlFinishSchema, stlRestSchema, stlSchema, tiltedSchema } from './surface.validation'
import { generateSchema, latheHandSchema, listQuery, manualSchema, modelParams, proposeSchema, routeSchema, uploadSchema } from './cam.validation'

const router = Router()
const view = requirePermission('cam.view')
const use = requirePermission('cam.use')

// The CAD modeller's saved parts (feature trees). The STEP file they make is uploaded through POST /models
router.get('/cad', view, validate({ query: cadListQuery }), cad.list)
router.post('/cad', use, validate({ body: cadModelSchema }), cad.create)
router.get('/cad/:id', view, validate({ params: cadParams, query: cadQuery }), cad.get)
router.put('/cad/:id', use, validate({ params: cadParams, body: cadModelSchema }), cad.save)
router.put('/cad/:id/step', use, validate({ params: cadParams, body: cadStepSchema }), cad.stepMade)
router.delete('/cad/:id', use, validate({ params: cadParams, query: cadQuery }), cad.remove)

router.get('/models', view, validate({ query: listQuery }), cam.list)
router.post('/models', use, ...uploadFile, cam.onlyStepFiles, validate({ body: uploadSchema }), drawing.upload)
router.get('/models/:revId', view, validate({ params: modelParams, query: emptyQuery }), cam.get)
// ?occurrence=…&fixtures=a,b looks at another choice of part and fixtures without saving it
router.get('/models/:revId/shape', view, validate({ params: modelParams, query: assemblyQuery }), cam.shape)
// Assembly files: the bodies, and the part / fixtures chosen for this revision
router.get('/models/:revId/assembly', view, validate({ params: modelParams, query: assemblyQuery }), cam.getAssembly)
router.put('/models/:revId/assembly', use, validate({ params: modelParams, body: assemblyChoiceSchema }), cam.saveAssembly)
// The model editor's overlay (stock, added features, fixtures): read with cam.view, saved with cam.use
router.get('/models/:revId/edits', view, validate({ params: modelParams, query: emptyQuery }), cam.getEdits)
router.put('/models/:revId/edits', use, validate({ params: modelParams, body: saveEditsSchema }), cam.saveEdits)
router.delete('/models/:revId/edits', use, validate({ params: modelParams, query: emptyQuery }), cam.clearEdits)
router.get('/models/:revId/dfm', view, validate({ params: modelParams, query: emptyQuery }), dfm.get)
router.post('/models/:revId/generate', view, validate({ params: modelParams, body: generateSchema }), cam.generate)
router.post('/models/:revId/lathe', view, validate({ params: modelParams, body: latheHandSchema }), cam.lathe)
router.post('/models/:revId/manual', view, validate({ params: modelParams, body: manualSchema }), cam.manual)
router.post('/models/:revId/propose', view, validate({ params: modelParams, body: proposeSchema }), cam.propose)
router.post('/models/:revId/tilted', view, validate({ params: modelParams, body: tiltedSchema }), surface.tilted)
router.post('/models/:revId/roughing', view, validate({ params: modelParams, body: roughingSchema }), surface.roughing)
router.post('/models/:revId/finishing', view, validate({ params: modelParams, body: finishingSchema }), surface.finishing)
router.post('/models/:revId/rest-roughing', view, validate({ params: modelParams, body: restSchema }), surface.rest)
router.post('/finishing-stl', use, ...uploadFile, surface.onlyStl, validate({ body: stlFinishSchema }), surface.finishingStl)
router.post('/rest-roughing-stl', use, ...uploadFile, surface.onlyStl, validate({ body: stlRestSchema }), surface.restStl)
router.post('/roughing-stl', use, ...uploadFile, surface.onlyStl, validate({ body: stlSchema }), surface.roughingStl)
router.post('/models/:revId/route', use, requirePermission('routings.edit'), validate({ params: modelParams, body: routeSchema }), cam.addToRoute)

// The programmer's draft of an item (one per item, kept on the server): read, save, throw away
router.get('/items/:itemId/draft', view, validate({ params: draftParams, query: draftQuery }), draft.get)
router.put('/items/:itemId/draft', use, validate({ params: draftParams, body: workspaceDraftSchema }), draft.save)
router.delete('/items/:itemId/draft', use, validate({ params: draftParams, query: draftQuery }), draft.clear)

export default router
