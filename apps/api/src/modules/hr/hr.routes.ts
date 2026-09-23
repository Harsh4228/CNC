import { Router } from 'express'
import { hrController } from './hr.controller'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, employeeIdParams, productivityQuery, incentiveListQuery, calculateIncentivesSchema, emptyBody,
  trainingListQuery, createTrainingSchema, updateTrainingSchema,
} from './hr.validators'

const router = Router()

const hrStaff = requireAny('ADMIN', 'MANAGER', 'HR')
const approvers = requireAny('ADMIN', 'MANAGER')

router.get('/productivity', hrStaff, validate({ query: productivityQuery }), hrController.getProductivity)
router.get('/productivity/:employeeId', hrStaff, validate({ params: employeeIdParams }), hrController.getEmployeeProductivityTrend)

router.get('/incentives', hrStaff, validate({ query: incentiveListQuery }), hrController.listIncentives)
router.post('/incentives/calculate', hrStaff, validate({ body: calculateIncentivesSchema }), hrController.calculateIncentives)
router.post('/incentives/:id/approve', approvers, validate({ params: idParams, body: emptyBody }), hrController.approveIncentive)
router.post('/incentives/:id/pay', approvers, validate({ params: idParams, body: emptyBody }), hrController.payIncentive)

router.get('/training-records', hrStaff, validate({ query: trainingListQuery }), hrController.listTrainingRecords)
router.post('/training-records', hrStaff, validate({ body: createTrainingSchema }), hrController.createTrainingRecord)
router.get('/training-records/:id', hrStaff, validate({ params: idParams }), hrController.getTrainingRecord)
router.put('/training-records/:id', hrStaff, validate({ params: idParams, body: updateTrainingSchema }), hrController.updateTrainingRecord)
router.delete('/training-records/:id', hrStaff, validate({ params: idParams }), hrController.deleteTrainingRecord)
// Aliases used by frontend
router.get('/training/expiring', hrStaff, validate({ query: emptyBody }), hrController.getExpiringTraining)
router.get('/training', hrStaff, validate({ query: trainingListQuery }), hrController.listTrainingRecords)
router.post('/training', hrStaff, validate({ body: createTrainingSchema }), hrController.createTrainingRecord)
router.get('/training/:id', hrStaff, validate({ params: idParams }), hrController.getTrainingRecord)
router.put('/training/:id', hrStaff, validate({ params: idParams, body: updateTrainingSchema }), hrController.updateTrainingRecord)
router.delete('/training/:id', hrStaff, validate({ params: idParams }), hrController.deleteTrainingRecord)

router.get('/certifications-expiring', hrStaff, validate({ query: emptyBody }), hrController.getExpiringCertifications)

export default router
