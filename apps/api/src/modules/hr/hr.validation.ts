// hr request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { incentiveStatusEnum } from '@/db/schema/hr.schema'
import {
  uuid, optUuid, reqText, optText, reqDate, optDate, idParams, uuidParams, listQuery, listQueryWith, emptyObject,
} from '@/utils/validation'
import { newPasswordRule } from '@/modules/auth/auth.validation'
import { companyMonthBounds } from '@/services/companyClock'

/** Query-string date: blank → undefined, otherwise coerced to Date. */
const queryDate = z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.date().optional())
const month = z.coerce.number().int().min(1).max(12)
const year = z.coerce.number().int().min(2000).max(2100)

/** First and last instant of a calendar month on the company's clock */
export const monthRange = (m: number, y: number) => companyMonthBounds(m, y)

// ── Params ───────────────────────────────────────────────────────────────────
export { idParams }
export const employeeIdParams = uuidParams('employeeId')

// ── Productivity ─────────────────────────────────────────────────────────────
export const productivityQuery = listQueryWith({
  fromDate: queryDate,
  toDate: queryDate,
  employeeId: uuid.optional(),
})

// ── Incentives ───────────────────────────────────────────────────────────────
export const incentiveListQuery = listQueryWith({
  month: month.optional(),
  year: year.optional(),
  status: z.enum(incentiveStatusEnum.enumValues).optional(),
  employeeId: uuid.optional(),
})

/** Accepts { month, year } (what the web page sends) or an explicit { from, to } period. */
export const calculateIncentivesSchema = z
  .object({
    month: month.optional(),
    year: year.optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .superRefine((v, ctx) => {
    const hasMonth = v.month !== undefined && v.year !== undefined
    const hasRange = v.from !== undefined && v.to !== undefined
    if (!hasMonth && !hasRange) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['month'], message: 'Provide month + year, or from + to' })
    }
    if (hasRange && v.from! > v.to!) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: '"to" must be after "from"' })
    }
  })
  .transform(v => (v.month !== undefined && v.year !== undefined
    ? monthRange(v.month, v.year)
    : { from: v.from!, to: v.to! }))

export const emptyBody = emptyObject

// ── Training records ─────────────────────────────────────────────────────────
export const trainingListQuery = listQueryWith({
  employeeId: uuid.optional(),
  expiryFilter: z.enum(['ALL', 'EXPIRING', 'EXPIRED']).optional(),
})

const trainingFields = {
  employeeId: uuid,
  trainingType: optText(100),
  topic: reqText(255),
  conductedBy: optText(255),
  conductedAt: reqDate,
  validUntil: optDate,
  certificatePath: optText(500),
}

export const createTrainingSchema = z.object(trainingFields)
export const updateTrainingSchema = z.object(trainingFields).partial()

export type ProductivityQuery = z.infer<typeof productivityQuery>
export type IncentiveListQuery = z.infer<typeof incentiveListQuery>
export type TrainingListQuery = z.infer<typeof trainingListQuery>
export type CreateTrainingInput = z.infer<typeof createTrainingSchema>
export type UpdateTrainingInput = z.infer<typeof updateTrainingSchema>

// ── Employees (HR → Employees) ───────────────────────────────────────────────
const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const optEmail = z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().toLowerCase().email('Invalid email').max(255).nullable())
/** Indian mobile: 10 digits starting 6-9, optional +91 / 0 prefix (spaces and dashes ignored). */
const mobile = z.string().trim()
  .transform(v => v.replace(/[\s-]/g, ''))
  .refine(v => /^(\+91|0)?[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit mobile number')
// Built-in or custom role code — checked against the roles table in the controller
const loginRole = z.string({ required_error: 'Pick a role' }).trim().min(1, 'Pick a role').max(30)

const employeeFields = {
  name: reqText(255),
  phone: mobile,
  department: optText(100),
  designation: optText(100),
  shiftId: optUuid,
  dateOfJoining: optDate,
  email: optEmail,
  aadharNo: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().regex(/^\d{4} ?\d{4} ?\d{4}$/, 'Aadhaar must be 12 digits').nullable()),
  bankAccount: optText(50),
  ifsc: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC').nullable()),
  /** Number on the attendance machine (blank = the employee code is used) */
  biometricId: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().max(30).nullable()).optional(),
}

export const employeeListQuery = listQuery
export const certParams = uuidParams('id', 'certId')

/**
 * How the new login signs in: operators on the tablet with a PIN (they never use a password), everyone else with
 * an initial password HR hands over.
 */
const loginSecret = {
  password: newPasswordRule.optional(),
  tabletPin: z.string().regex(/^\d{4,6}$/, 'Use 4 to 6 digits').optional(),
}
const secretFitsRole = (v: { role: string; password?: string; tabletPin?: string }, ctx: z.RefinementCtx) => {
  if (v.role === 'OPERATOR') {
    if (!v.tabletPin) ctx.addIssue({ code: 'custom', path: ['tabletPin'], message: 'Operators sign in with a tablet PIN: enter 4 to 6 digits' })
  } else if (!v.password) {
    ctx.addIssue({ code: 'custom', path: ['password'], message: 'Enter the first password' })
  }
}

/** The employee ID / username is generated from the role. */
export const createEmployeeSchema = z.object({ ...employeeFields, role: loginRole, ...loginSecret }).superRefine(secretFitsRole)
export const updateEmployeeSchema = z.object(employeeFields).partial()
  .extend({ role: loginRole.optional(), isActive: z.boolean().optional() })
export const createEmployeeLoginSchema = z.object({ role: loginRole, ...loginSecret }).superRefine(secretFitsRole)
export const setEmployeePasswordSchema = z.object({ password: newPasswordRule })

export const createCertificationSchema = z.object({
  machineId: optUuid,
  operationId: optUuid,
  certifiedAt: reqDate,
  expiryDate: optDate,
  notes: optText(2000),
})

export type CreateEmployee = z.infer<typeof createEmployeeSchema>
export type UpdateEmployee = z.infer<typeof updateEmployeeSchema>
export type CreateEmployeeLogin = z.infer<typeof createEmployeeLoginSchema>

// ── Attendance ───────────────────────────────────────────────────────────────
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-23')
  .refine(v => !Number.isNaN(Date.parse(v)), 'Not a real date')
const clockTime = z.preprocess(
  v => (v === '' || v === undefined ? null : v),
  z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 08:30').nullable(),
)

export const attendanceDayQuery = z.object({ date: isoDay })
export const attendanceMonthQuery = z.object({ month, year })

/** One row of the day register. status null = remove the mark. */
const attendanceEntry = z.object({
  employeeId: uuid,
  status: z.enum(['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WEEK_OFF', 'HOLIDAY']).nullable(),
  inTime: clockTime.optional(),
  outTime: clockTime.optional(),
  overtimeMin: z.coerce.number().int().min(0, 'Overtime cannot be negative').max(1440, 'Overtime is at most 24 hours').default(0),
  notes: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(255).nullable()).optional(),
  /** TABLET when the row was filled from the operator's tablet activity and saved unchanged */
  source: z.enum(['MANUAL', 'TABLET']).default('MANUAL'),
})

export const saveAttendanceSchema = z.object({
  date: isoDay,
  entries: z.array(attendanceEntry).min(1, 'Nothing to save').max(2000)
    .refine(list => new Set(list.map(e => e.employeeId)).size === list.length, 'An employee appears twice'),
})

export type AttendanceEntry = z.infer<typeof attendanceEntry>
export type SaveAttendanceInput = z.infer<typeof saveAttendanceSchema>

/** ?commit=true saves; ?overwrite=true also replaces days marked by hand */
const flag = z.preprocess(v => v === 'true' || v === true, z.boolean())
export const attendanceImportQuery = z.object({ commit: flag.default(false), overwrite: flag.default(false) })

// ── Salary ───────────────────────────────────────────────────────────────────
const rupeesIn = z.coerce.number().min(0, 'Cannot be negative').max(1e8)
export const savePaySchema = z.object({
  wageType: z.enum(['MONTHLY', 'DAILY']),
  wageAmount: z.coerce.number().positive('Enter the wage').max(1e8),
  otRatePerHour: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e6).nullable()),
  pfApplicable: z.boolean(),
  esiApplicable: z.boolean(),
})
export const salaryRunBody = z.object({ month, year })
export const salaryLineBody = z.object({
  advance: rupeesIn.default(0),
  otherDeduction: rupeesIn.default(0),
  otherAddition: rupeesIn.default(0),
  notes: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(255).nullable()).optional(),
})
export const salaryLineParams = uuidParams('id', 'lineId')
export const payEmployeeParams = uuidParams('employeeId')
export type SavePay = z.infer<typeof savePaySchema>
export type SalaryRunBody = z.infer<typeof salaryRunBody>
export type SalaryLineBody = z.infer<typeof salaryLineBody>
