// Roles offered when HR adds an employee, with the prefix of the employee ID / login username.
// Static for now (the `role` enum drives permissions); a roles table managed by Admin can replace this list later.
// ID format: prefix (2-letter role code + "I") + 6 random digits, e.g. OPI323232 — unique, not guessable in order.
import crypto from 'crypto'
import { eq } from 'drizzle-orm'
import { employees, users, type Role } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'

export type EmployeeRole = Exclude<Role, 'CUSTOMER'>

export interface RoleOption { role: EmployeeRole; label: string; prefix: string }

export const EMPLOYEE_ROLES: RoleOption[] = [
  { role: 'ADMIN', label: 'Admin', prefix: 'ADI' },
  { role: 'MANAGER', label: 'Manager', prefix: 'MNI' },
  { role: 'OPERATOR', label: 'Operator', prefix: 'OPI' },
  { role: 'QUALITY', label: 'Quality', prefix: 'QAI' },
  { role: 'STORE_KEEPER', label: 'Store Keeper', prefix: 'SKI' },
  { role: 'FINANCE', label: 'Finance', prefix: 'FNI' },
  { role: 'HR', label: 'HR', prefix: 'HRI' },
  { role: 'SAFETY', label: 'Safety', prefix: 'SFI' },
]

export const EMPLOYEE_ROLE_VALUES = EMPLOYEE_ROLES.map(r => r.role) as [EmployeeRole, ...EmployeeRole[]]

/** Accounts only an Admin may create, re-role or reset (else HR could take over an Admin / HR login). */
export const PRIVILEGED_ROLES: Role[] = ['ADMIN', 'HR']

/** New employee ID for the role, free as both employee code and username. */
export const generateEmployeeId = async (tx: Db, role: EmployeeRole) => {
  const option = EMPLOYEE_ROLES.find(r => r.role === role)
  if (!option) throw new AppError(`Unknown role ${role}`, 422)
  for (let attempt = 0; attempt < 25; attempt++) {
    const id = `${option.prefix}${String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')}`
    const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.code, id)).limit(1)
    const [takenLogin] = taken ? [] : await tx.select({ id: users.id }).from(users)
      .where(eq(users.username, id)).limit(1)
    if (!taken && !takenLogin) return id
  }
  throw new AppError('Could not generate a free employee ID — try again', 500)
}
