import { Request, Response, NextFunction } from 'express'
import { eq, asc, and } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, employees, users } from '@/db/schema'
import { comparePassword, hashPassword } from '@/utils/password'

// Default PIN used when no custom PIN has been set yet
const DEFAULT_PIN = '1234'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { permissionsOf } from '@/modules/access/rolePermissions'
import { setSessionCookie, setFilesCookie } from '../sessionCookie'
import { createSession, sessionInfo } from '../session'
import { accessFor } from '../accounts'

export const tabletAuthController = {
  listMachines: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const list = await db
        .select({ id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType, currentStatus: machines.currentStatus })
        .from(machines)
        .where(eq(machines.isActive, true))
        .orderBy(asc(machines.code))
      return success(res, list)
    } catch (err) { next(err) }
  },

  listOperators: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const list = await db
        .select({ id: employees.id, code: employees.code, name: employees.name, designation: employees.designation })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(and(eq(employees.isActive, true), eq(users.role, 'OPERATOR')))
        .orderBy(asc(employees.name))
      return success(res, list)
    } catch (err) { next(err) }
  },

  tabletLogin: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId, machinePin, employeeId, operatorPin } = req.body
      if (!machineId || !machinePin || !employeeId || !operatorPin) {
        throw new AppError('machineId, machinePin, employeeId, operatorPin are required', 400)
      }

      // Load machine
      const [machine] = await db
        .select({ id: machines.id, code: machines.code, tabletPin: machines.tabletPin, isActive: machines.isActive })
        .from(machines).where(eq(machines.id, machineId)).limit(1)
      if (!machine || !machine.isActive) throw new AppError('Machine not found', 404)

      // Load employee + userId
      const [employee] = await db
        .select({ id: employees.id, name: employees.name, tabletPin: employees.tabletPin, isActive: employees.isActive, userId: employees.userId })
        .from(employees).where(eq(employees.id, employeeId)).limit(1)
      if (!employee || !employee.isActive) throw new AppError('Operator not found', 404)

      // If no custom PIN set, default PIN is 1234. Verify both PINs.
      const machineOk = machine.tabletPin
        ? await comparePassword(machinePin, machine.tabletPin)
        : machinePin === DEFAULT_PIN
      const operatorOk = employee.tabletPin
        ? await comparePassword(operatorPin, employee.tabletPin)
        : operatorPin === DEFAULT_PIN
      if (!machineOk || !operatorOk) throw new AppError('Invalid PIN', 401)

      if (!employee.userId) throw new AppError('This operator has no login account', 400)

      // Load user
      const [user] = await db
        .select({ id: users.id, username: users.username, email: users.email, role: users.role, employeeId: users.employeeId, isActive: users.isActive, mustChangePassword: users.mustChangePassword })
        .from(users).where(eq(users.id, employee.userId)).limit(1)
      if (!user || !user.isActive) throw new AppError('Account is inactive', 403)

      // Create session (always sharedDevice on a tablet)
      const { session, refreshToken } = await createSession(user.id, {
        userAgent: req.get('user-agent') ?? null,
        ip: req.ip ?? null,
        sharedDevice: true,
      })

      const access = accessFor(user, session.id)
      setFilesCookie(res, access.accessToken, new Date(access.accessExpiresAt))
      setSessionCookie(res, refreshToken, new Date(session.expiresAt))

      return success(res, {
        ...access,
        session: sessionInfo(session),
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          employeeId: user.employeeId,
          mustChangePassword: user.mustChangePassword,
          name: employee.name,
          permissions: permissionsOf(user.role),
        },
      }, 'Login successful')
    } catch (err) { next(err) }
  },
}
