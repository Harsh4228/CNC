import { Router } from 'express'
import { hrController } from './hr.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, employeeIdParams, productivityQuery, incentiveListQuery, calculateIncentivesSchema, emptyBody,
  trainingListQuery, createTrainingSchema, updateTrainingSchema,
  employeeListQuery, createEmployeeSchema, updateEmployeeSchema, createEmployeeLoginSchema, setEmployeePasswordSchema,
  createCertificationSchema, certParams,
} from './hr.validators'
import { employeeController as employee } from './employee.controller'

const router = Router()

// Permissions (Admin → Roles & Permissions)
const hrStaff = requirePermission('hr.view')
const hrWrite = requirePermission('hr.edit')
const approvers = requirePermission('hr.approve')
// Adding employees and handling their logins / passwords (privileged: see access/permissions.ts)
const hrAdmin = requirePermission('hr.employees')

// Employees + their logins (username = employee ID, initial password → changed at first login)
router.get('/roles', requirePermission('hr.view', 'hr.employees'), validate({ query: emptyBody }), employee.roles)
router.get('/employees', hrStaff, validate({ query: employeeListQuery }), employee.list)
router.post('/employees', hrAdmin, validate({ body: createEmployeeSchema }), employee.create)
router.get('/employees/:id', hrStaff, validate({ params: idParams }), employee.get)
router.put('/employees/:id', hrAdmin, validate({ params: idParams, body: updateEmployeeSchema }), employee.update)
router.post('/employees/:id/deactivate', hrAdmin, validate({ params: idParams, body: emptyBody }), employee.deactivate)
router.post('/employees/:id/login', hrAdmin, validate({ params: idParams, body: createEmployeeLoginSchema }), employee.createLogin)
router.post('/employees/:id/set-password', hrAdmin, validate({ params: idParams, body: setEmployeePasswordSchema }), employee.setPassword)
router.get('/employees/:id/certifications', hrStaff, validate({ params: idParams }), employee.getCertifications)
router.post('/employees/:id/certifications', hrWrite, validate({ params: idParams, body: createCertificationSchema }), employee.createCertification)
router.delete('/employees/:id/certifications/:certId', hrWrite, validate({ params: certParams }), employee.removeCertification)
router.get('/employees/:id/productivity', hrStaff, validate({ params: idParams }), employee.getProductivity)

router.get('/productivity', hrStaff, validate({ query: productivityQuery }), hrController.getProductivity)
router.get('/productivity/:employeeId', hrStaff, validate({ params: employeeIdParams }), hrController.getEmployeeProductivityTrend)

router.get('/incentives', hrStaff, validate({ query: incentiveListQuery }), hrController.listIncentives)
router.post('/incentives/calculate', hrWrite, validate({ body: calculateIncentivesSchema }), hrController.calculateIncentives)
router.post('/incentives/:id/approve', approvers, validate({ params: idParams, body: emptyBody }), hrController.approveIncentive)
router.post('/incentives/:id/pay', approvers, validate({ params: idParams, body: emptyBody }), hrController.payIncentive)

router.get('/training-records', hrStaff, validate({ query: trainingListQuery }), hrController.listTrainingRecords)
router.post('/training-records', hrWrite, validate({ body: createTrainingSchema }), hrController.createTrainingRecord)
router.get('/training-records/:id', hrStaff, validate({ params: idParams }), hrController.getTrainingRecord)
router.put('/training-records/:id', hrWrite, validate({ params: idParams, body: updateTrainingSchema }), hrController.updateTrainingRecord)
router.delete('/training-records/:id', hrWrite, validate({ params: idParams }), hrController.deleteTrainingRecord)
// Aliases used by frontend
router.get('/training/expiring', hrStaff, validate({ query: emptyBody }), hrController.getExpiringTraining)
router.get('/training', hrStaff, validate({ query: trainingListQuery }), hrController.listTrainingRecords)
router.post('/training', hrWrite, validate({ body: createTrainingSchema }), hrController.createTrainingRecord)
router.get('/training/:id', hrStaff, validate({ params: idParams }), hrController.getTrainingRecord)
router.put('/training/:id', hrWrite, validate({ params: idParams, body: updateTrainingSchema }), hrController.updateTrainingRecord)
router.delete('/training/:id', hrWrite, validate({ params: idParams }), hrController.deleteTrainingRecord)

router.get('/certifications-expiring', hrStaff, validate({ query: emptyBody }), hrController.getExpiringCertifications)

export default router
