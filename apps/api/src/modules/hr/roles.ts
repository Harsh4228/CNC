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
const isIdFree = async (tx: Db, id: string) => {
  const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.code, id)).limit(1)
  if (taken) return false
  const [takenLogin] = await tx.select({ id: users.id }).from(users).where(eq(users.username, id)).limit(1)
  return !takenLogin
}

/**
 * The ID shown on the new-user form is kept when it is still free (and made from this role's prefix); someone else
 * may have taken it meanwhile, then saving is refused with a clear message and the form asks for a fresh one.
 */
export const claimEmployeeId = async (tx: Db, role: string, wanted?: string | null) => {
  if (!wanted) return generateEmployeeId(tx, role)
  const id = wanted.trim().toUpperCase()
  const [option] = await tx.select({ prefix: roles.idPrefix }).from(roles).where(eq(roles.code, role)).limit(1)
  if (!option || role === CUSTOMER_ROLE) throw new AppError(`Unknown role ${role}`, 422)
  if (!new RegExp(`^${option.prefix}\\d{6}$`).test(id)) throw new AppError(`The ID must be ${option.prefix} followed by 6 digits`, 422)
  if (!(await isIdFree(tx, id))) throw new AppError(`${id} is already used — press "New ID" to get a free one`, 409)
  return id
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
