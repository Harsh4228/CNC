import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  idParams, employeeIdParams, productivityQuery, incentiveListQuery, calculateIncentivesSchema, emptyBody,
  trainingListQuery, createTrainingSchema, updateTrainingSchema,
  employeeListQuery, createEmployeeSchema, createEmployeeFromLoginSchema, updateEmployeeSchema, createEmployeeLoginSchema, setEmployeePasswordSchema,
  createCertificationSchema, certParams, attendanceDayQuery, attendanceMonthQuery, attendanceEmployeeMonthQuery, saveAttendanceSchema, attendanceImportQuery,
  savePaySchema, salaryRunBody, salaryLineBody, salaryLineParams, payEmployeeParams,
  selfAttendanceSchema,
} from './hr.validation'
import { employeeController as employee } from './controllers/employee.controller'
import { tabletPinSchema } from '@/utils/validation'
import { productivityController as productivity } from './controllers/productivity.controller'
import { incentiveController as incentive } from './controllers/incentive.controller'
import { trainingController as training } from './controllers/training.controller'
import { certificationController as certification } from './controllers/certification.controller'
import { attendanceController as attendanceCtl } from './controllers/attendance.controller'
import { attendanceImportController as attendanceImport } from './controllers/attendanceImport.controller'
import { salaryController as salary } from './controllers/salary.controller'
import { uploadFile } from '@/middleware/upload'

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
// A login made in Admin → User Management without an employee: HR adds the person's details to it
router.get('/logins-without-employee', hrAdmin, validate({ query: emptyBody }), employee.loginsWithoutEmployee)
router.post('/employees/from-login', hrAdmin, validate({ body: createEmployeeFromLoginSchema }), employee.createFromLogin)
router.get('/employees/:id', hrStaff, validate({ params: idParams }), employee.get)
router.put('/employees/:id', hrAdmin, validate({ params: idParams, body: updateEmployeeSchema }), employee.update)
router.post('/employees/:id/deactivate', hrAdmin, validate({ params: idParams, body: emptyBody }), employee.deactivate)
// Soft delete (history kept) and restore
router.post('/employees/:id/delete', hrAdmin, validate({ params: idParams, body: emptyBody }), employee.softDelete)
router.post('/employees/:id/restore', hrAdmin, validate({ params: idParams, body: emptyBody }), employee.restore)
router.post('/employees/:id/login', hrAdmin, validate({ params: idParams, body: createEmployeeLoginSchema }), employee.createLogin)
router.post('/employees/:id/set-password', hrAdmin, validate({ params: idParams, body: setEmployeePasswordSchema }), employee.setPassword)
router.post('/employees/:id/tablet-pin', hrAdmin, validate({ params: idParams, body: tabletPinSchema }), employee.setTabletPin)
router.get('/employees/:id/certifications', hrStaff, validate({ params: idParams }), employee.getCertifications)
router.post('/employees/:id/certifications', hrWrite, validate({ params: idParams, body: createCertificationSchema }), employee.createCertification)
router.delete('/employees/:id/certifications/:certId', hrWrite, validate({ params: certParams }), employee.removeCertification)
router.get('/employees/:id/productivity', hrStaff, validate({ params: idParams }), employee.getProductivity)

router.get('/productivity', hrStaff, validate({ query: productivityQuery }), productivity.list)
router.get('/productivity/:employeeId', hrStaff, validate({ params: employeeIdParams }), productivity.employeeTrend)

router.get('/incentives', hrStaff, validate({ query: incentiveListQuery }), incentive.list)
router.post('/incentives/calculate', hrWrite, validate({ body: calculateIncentivesSchema }), incentive.calculate)
router.post('/incentives/:id/approve', approvers, validate({ params: idParams, body: emptyBody }), incentive.approve)
router.post('/incentives/:id/pay', approvers, validate({ params: idParams, body: emptyBody }), incentive.pay)

router.get('/training-records', hrStaff, validate({ query: trainingListQuery }), training.list)
router.post('/training-records', hrWrite, validate({ body: createTrainingSchema }), training.create)
router.get('/training-records/:id', hrStaff, validate({ params: idParams }), training.get)
router.put('/training-records/:id', hrWrite, validate({ params: idParams, body: updateTrainingSchema }), training.update)
router.delete('/training-records/:id', hrWrite, validate({ params: idParams }), training.remove)
// Aliases used by frontend
router.get('/training/expiring', hrStaff, validate({ query: emptyBody }), training.expiring)
router.get('/training', hrStaff, validate({ query: trainingListQuery }), training.list)
router.post('/training', hrWrite, validate({ body: createTrainingSchema }), training.create)
router.get('/training/:id', hrStaff, validate({ params: idParams }), training.get)
router.put('/training/:id', hrWrite, validate({ params: idParams, body: updateTrainingSchema }), training.update)
router.delete('/training/:id', hrWrite, validate({ params: idParams }), training.remove)

// Daily attendance register + month summary (HR → Attendance)
router.get('/attendance', hrStaff, validate({ query: attendanceDayQuery }), attendanceCtl.day)
router.put('/attendance', hrWrite, validate({ body: saveAttendanceSchema }), attendanceCtl.save)
router.get('/attendance/summary', hrStaff, validate({ query: attendanceMonthQuery }), attendanceCtl.summary)
router.get('/attendance/employee', hrStaff, validate({ query: attendanceEmployeeMonthQuery }), attendanceCtl.employeeMonth)
// Each person's own check-in / check-out (top bar), with the device location
const selfAttendance = requirePermission('hr.self_attendance')
router.get('/attendance/me', selfAttendance, validate({ query: emptyBody }), attendanceCtl.myToday)
router.post('/attendance/me', selfAttendance, validate({ body: selfAttendanceSchema }), attendanceCtl.checkInOut)
// Export of the attendance (biometric) machine: preview, then ?commit=true
router.post('/attendance/import', hrWrite, ...uploadFile, validate({ query: attendanceImportQuery, body: emptyBody }), attendanceImport.import)

// Salary: pay data, so every route needs the personal-data right (hr.pii) on top of its own
const payData = requirePermission('hr.pii')
router.get('/salary/pay', payData, hrStaff, validate({ query: emptyBody }), salary.paySettings)
router.put('/salary/pay/:employeeId', payData, hrAdmin, validate({ params: payEmployeeParams, body: savePaySchema }), salary.savePay)
router.get('/salary/runs', payData, hrStaff, validate({ query: emptyBody }), salary.runs)
router.post('/salary/runs', payData, hrWrite, validate({ body: salaryRunBody }), salary.calculate)
router.get('/salary/runs/:id', payData, hrStaff, validate({ params: idParams }), salary.get)
router.put('/salary/runs/:id/lines/:lineId', payData, hrWrite, validate({ params: salaryLineParams, body: salaryLineBody }), salary.updateLine)
router.post('/salary/runs/:id/finalize', payData, approvers, validate({ params: idParams, body: emptyBody }), salary.finalize)

router.get('/certifications-expiring', hrStaff, validate({ query: emptyBody }), certification.expiring)

export default router
