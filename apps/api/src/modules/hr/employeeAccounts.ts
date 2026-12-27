// A person and their login, created together from either side — HR → Employees → Add Employee, or Admin → Users →
// New user: employee + login at once (createEmployeeWithLogin). An older login that has no person yet gets one when
// Admin → Users → Edit is saved (createEmployeeForLogin). Both keep users.employee_id and employees.user_id in step
// through accounts.linkEmployee.
import { and, eq, ne } from 'drizzle-orm'
import { employees, users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { linkEmployee } from '@/modules/auth/accounts'
import { hashPassword } from '@/utils/password'
import { assertUserSeat } from '@/platform/limits'
import type { Db } from '@/modules/engineering/drawingLinks'
import { claimEmployeeId, generateEmployeeId, employeeIdProblem } from './roles'

/** The person's details an employee record holds (HR → Employees form) */
export interface EmployeeDetails {
  name: string
  phone: string
  department?: string | null
  designation?: string | null
  shiftId?: string | null
  dateOfJoining?: Date | string | null
  email?: string | null
  aadharNo?: string | null
  bankAccount?: string | null
  ifsc?: string | null
  biometricId?: string | null
}

interface Actor { userId?: string | null; ip?: string | null }
interface Secrets { passwordHash: string; mustChangePassword: boolean; tabletPin?: string }

/** New employee and their login: the employee ID (from the role's prefix) is also the username */
export const createEmployeeWithLogin = async (tx: Db, details: EmployeeDetails, role: string, secrets: Secrets, actor: Actor, wantedCode?: string | null) => {
  await assertUserSeat(tx)
  const code = await claimEmployeeId(tx, role, wantedCode)
  const [emp] = await tx.insert(employees)
    .values({ ...details, dateOfJoining: details.dateOfJoining ? new Date(details.dateOfJoining) : null, code, tabletPin: secrets.tabletPin ?? null })
    .returning({ id: employees.id })
  const [user] = await tx.insert(users)
    .values({ username: code, passwordHash: secrets.passwordHash, mustChangePassword: secrets.mustChangePassword, role, employeeId: emp.id })
    .returning({ id: users.id })
  await linkEmployee(tx, user.id, emp.id)
  await auditInTx(tx, {
    userId: actor.userId ?? null, action: 'EMPLOYEE_CREATED', entityType: 'employee', entityId: emp.id, ipAddress: actor.ip ?? null,
    newValues: { code, role, loginUserId: user.id },
  })
  return { employeeId: emp.id, userId: user.id, code }
}

/**
 * An employee record for a login that has none (made in Admin → User Management). The login keeps working as it
 * is; its username becomes the employee ID (a login that signed in with its e-mail gets one now, the e-mail still
 * works). An operator needs a tablet PIN to sign in on the tablet.
 */
export const createEmployeeForLogin = async (tx: Db, userId: string, details: EmployeeDetails, tabletPin: string | undefined, actor: Actor) => {
  const [login] = await tx.select({ id: users.id, role: users.role, username: users.username, employeeId: users.employeeId, isActive: users.isActive })
    .from(users).where(eq(users.id, userId)).for('update').limit(1)
  if (!login) throw new AppError('Login not found', 404)
  if (login.employeeId) throw new AppError('This login already belongs to an employee — open that employee instead', 409)
  if (login.role === 'OPERATOR' && !tabletPin) throw new AppError('Operators sign in on the tablet with a PIN: enter 4 to 6 digits', 422)

  // Keep the login's own ID when it has one and no employee uses it; otherwise issue one from the role
  let code = login.username
  if (code) {
    const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.code, code)).limit(1)
    if (taken) code = null
  }
  if (!code) code = await generateEmployeeId(tx, login.role)

  const [emp] = await tx.insert(employees)
    .values({
      ...details, dateOfJoining: details.dateOfJoining ? new Date(details.dateOfJoining) : null, code,
      tabletPin: tabletPin ? await hashPassword(tabletPin) : null,
    })
    .returning({ id: employees.id })
  await tx.update(users).set({ employeeId: emp.id, updatedAt: new Date(), ...(login.username ? {} : { username: code }) })
    .where(eq(users.id, login.id))
  await linkEmployee(tx, login.id, emp.id)
  await auditInTx(tx, {
    userId: actor.userId ?? null, action: 'EMPLOYEE_CREATED_FOR_LOGIN', entityType: 'employee', entityId: emp.id, ipAddress: actor.ip ?? null,
    newValues: { code, role: login.role, loginUserId: login.id },
  })
  return { employeeId: emp.id, code }
}

/** Changes the employee ID: the employee code and the login username move together; it must be free everywhere */
export const changeEmployeeCode = async (tx: Db, employeeId: string, wanted: string, actor: Actor) => {
  const code = wanted.trim().toUpperCase()
  const [emp] = await tx.select({ code: employees.code }).from(employees).where(eq(employees.id, employeeId)).for('update').limit(1)
  if (!emp) throw new AppError('Employee not found', 404)
  if (emp.code === code) return
  const problem = await employeeIdProblem(tx, code, employeeId)
  if (problem) throw new AppError(problem, problem.includes('already used') ? 409 : 422)
  await tx.update(employees).set({ code }).where(eq(employees.id, employeeId))
  await tx.update(users).set({ username: code, updatedAt: new Date() }).where(eq(users.employeeId, employeeId))
  await auditInTx(tx, {
    userId: actor.userId ?? null, action: 'EMPLOYEE_CODE_CHANGED', entityType: 'employee', entityId: employeeId, ipAddress: actor.ip ?? null,
    oldValues: { code: emp.code }, newValues: { code },
  })
}

/** The person has one e-mail: the login's e-mail (password reset, e-mail sign-in) follows the one on the employee record */
export const syncLoginEmail = async (tx: Db, userId: string, email: string | null | undefined) => {
  if (email === undefined) return
  if (email) {
    const [other] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, userId))).limit(1)
    if (other) throw new AppError('This e-mail is already used by another login', 409)
  }
  await tx.update(users).set({ email: email || null, updatedAt: new Date() }).where(eq(users.id, userId))
}
