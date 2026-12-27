// Roles offered when HR adds an employee, with the prefix of the employee ID / login username. They come from
// the roles table (built-in + custom ones from Admin → Roles & Permissions); the customer portal role is not
// an employee role.
// ID format: prefix (3 letters, e.g. OPI) + 6 random digits, e.g. OPI323232 — unique, not guessable in order.
import crypto from 'crypto'
import { eq } from 'drizzle-orm'
import { employees, users, roles } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { isPrivilegedRole, staffRoles, CUSTOMER_ROLE } from '@/modules/access/rolePermissions'
import type { Db } from '@/modules/engineering/drawingLinks'

export interface RoleOption { role: string; label: string; prefix: string; privileged: boolean }

/** Staff roles for the HR dropdowns. */
export const employeeRoles = (): Promise<RoleOption[]> => staffRoles()

/** The role exists and is a staff role (not the customer portal). */
export const assertEmployeeRole = async (tx: Db, role: string) => {
  const [r] = await tx.select({ code: roles.code }).from(roles).where(eq(roles.code, role)).limit(1)
  if (!r || r.code === CUSTOMER_ROLE) throw new AppError(`Unknown role ${role}`, 422)
}

/**
 * Accounts only an Admin may create, re-role or reset: roles that can manage users, employees or permissions
 * (else e.g. HR could take over an Admin login, or make itself Admin).
 */
export const isPrivileged = (role: string | null | undefined) => isPrivilegedRole(role)

/** Free as both employee code and username? */
const isIdFree = async (tx: Db, id: string, exceptEmployeeId?: string) => {
  const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.code, id)).limit(1)
  if (taken && taken.id !== exceptEmployeeId) return false
  const [takenLogin] = await tx.select({ id: users.id, employeeId: users.employeeId }).from(users).where(eq(users.username, id)).limit(1)
  return !takenLogin || (!!exceptEmployeeId && takenLogin.employeeId === exceptEmployeeId)
}

/**
 * The ID on the form (made for you, or typed by hand) is used when it is valid and still free; someone may have taken
 * it meanwhile, then saving is refused with a clear message.
 */
export const claimEmployeeId = async (tx: Db, role: string, wanted?: string | null) => {
  if (!wanted) return generateEmployeeId(tx, role)
  const id = wanted.trim().toUpperCase()
  const [option] = await tx.select({ prefix: roles.idPrefix }).from(roles).where(eq(roles.code, role)).limit(1)
  if (!option || role === CUSTOMER_ROLE) throw new AppError(`Unknown role ${role}`, 422)
  const problem = await employeeIdProblem(tx, id)
  if (problem) throw new AppError(problem, problem.includes('already used') ? 409 : 422)
  return id
}

/** The ID can be typed by hand: letters, digits, - and _ (3–20, starts with a letter or digit), used by no employee and no login */
export const EMPLOYEE_ID_RULE = /^[A-Z0-9][A-Z0-9_-]{2,19}$/
export const employeeIdProblem = async (tx: Db, id: string, exceptEmployeeId?: string): Promise<string | null> => {
  if (!EMPLOYEE_ID_RULE.test(id)) return 'Use 3 to 20 letters, digits, - or _ (no spaces)'
  if (!(await isIdFree(tx, id, exceptEmployeeId))) return `${id} is already used by another employee or login`
  return null
}

/** New employee ID for the role, free as both employee code and username. */
export const generateEmployeeId = async (tx: Db, role: string) => {
  const [option] = await tx.select({ prefix: roles.idPrefix }).from(roles).where(eq(roles.code, role)).limit(1)
  if (!option || role === CUSTOMER_ROLE) throw new AppError(`Unknown role ${role}`, 422)
  for (let attempt = 0; attempt < 25; attempt++) {
    const id = `${option.prefix}${String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')}`
    const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.code, id)).limit(1)
    const [takenLogin] = taken ? [] : await tx.select({ id: users.id }).from(users)
      .where(eq(users.username, id)).limit(1)
    if (!taken && !takenLogin) return id
  }
  throw new AppError('Could not generate a free employee ID — try again', 500)
}
