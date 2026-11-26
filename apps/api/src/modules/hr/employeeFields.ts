// The person's details on an employee record — shared by HR → Employees and Admin → User Management (kept in their
// own file: auth and hr validation both use them, and hr.validation already imports auth.validation).
import { z } from 'zod'
import { optUuid, reqText, optText, optDate } from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const optEmail = z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().toLowerCase().email('Invalid email').max(255).nullable())
/** Indian mobile: 10 digits starting 6-9, optional +91 / 0 prefix (spaces and dashes ignored). */
const mobile = z.string().trim()
  .transform(v => v.replace(/[\s-]/g, ''))
  .refine(v => /^(\+91|0)?[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit mobile number')

export const employeeFields = {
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

/** What Admin → User Management may set on the person: everything but HR's private fields (Aadhaar, bank, IFSC) */
const { aadharNo: _a, bankAccount: _b, ifsc: _i, ...workFields } = employeeFields
export const employeeWorkFields = workFields
