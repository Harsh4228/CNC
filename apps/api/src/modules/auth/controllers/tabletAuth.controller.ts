import { Request, Response, NextFunction } from 'express'
import { eq, asc, and, isNotNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, employees, users } from '@/db/schema'
import { comparePassword } from '@/utils/password'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { permissionsOf } from '@/modules/access/rolePermissions'
import { setSessionCookie, setFilesCookie } from '../sessionCookie'
import { createSession, sessionInfo } from '../session'
import { accessFor } from '../accounts'
import { companyInfo } from '@/platform/context'
import { answerTakeover, consumeTakeover, liveSessionCount, requestTakeover, takeoverStatus, TAKEOVER_TIMEOUT_MS } from '../loginTakeover'

/** Same answer for every wrong detail: a caller cannot find out which PIN was wrong or which PIN was never set. */
// One answer for any mismatch, so a guess never tells which of the two PINs was right
const refused = () => new AppError('Machine PIN or your PIN is wrong. Go back and enter both again.', 401)

export const tabletAuthController = {
  /** GET /auth/tablet/takeover/:id — the new tablet waits: PENDING · ALLOWED · DENIED · TIMED_OUT · EXPIRED */
  takeoverStatus: (req: Request, res: Response) => { success(res, { status: takeoverStatus(req.params.id) }) },
  /** POST /auth/takeover/:id — the signed-in screen answers (allow ends its own session) */
  answerTakeover: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, { status: await answerTakeover(req.params.id, req.user!.userId, !!req.body.allow) }) } catch (err) { next(err) }
  },

  /** Machines that can be signed in to: only those with a PIN (Master Data → Machines). */
  listMachines: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const list = await db
        .select({ id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType, currentStatus: machines.currentStatus })
        .from(machines)
        .where(and(eq(machines.isActive, true), isNotNull(machines.tabletPin)))
        .orderBy(asc(machines.code))
      return success(res, list)
    } catch (err) { next(err) }
  },

  /** Operators who can sign in: an active operator login and a PIN set by HR. */
  listOperators: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const list = await db
        .select({ id: employees.id, code: employees.code, name: employees.name, designation: employees.designation, photoUrl: users.photoUrl })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(and(eq(employees.isActive, true), eq(users.role, 'OPERATOR'), eq(users.isActive, true), isNotNull(employees.tabletPin)))
        .orderBy(asc(employees.name))
      return success(res, list)
    } catch (err) { next(err) }
  },

  /** Both PINs must be set and right, and the login must be an operator's: a PIN never signs in anyone else. */
  tabletLogin: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId, machinePin, employeeId, operatorPin, takeoverId } = req.body as {
        machineId: string; machinePin: string; employeeId: string; operatorPin: string; takeoverId?: string | null
      }

      const [machine] = await db
        .select({ id: machines.id, tabletPin: machines.tabletPin, isActive: machines.isActive, name: machines.name, code: machines.code })
        .from(machines).where(eq(machines.id, machineId)).limit(1)
      const [employee] = await db
        .select({ name: employees.name, tabletPin: employees.tabletPin, isActive: employees.isActive, userId: employees.userId })
        .from(employees).where(eq(employees.id, employeeId)).limit(1)

      if (!machine?.isActive || !machine.tabletPin || !employee?.isActive || !employee.tabletPin || !employee.userId) throw refused()
      const [machineOk, operatorOk] = await Promise.all([
        comparePassword(machinePin, machine.tabletPin),
        comparePassword(operatorPin, employee.tabletPin),
      ])
      if (!machineOk || !operatorOk) throw refused()

      const [user] = await db
        .select({ id: users.id, username: users.username, email: users.email, role: users.role, employeeId: users.employeeId, isActive: users.isActive, mustChangePassword: users.mustChangePassword })
        .from(users).where(eq(users.id, employee.userId)).limit(1)
      if (!user?.isActive || user.role !== 'OPERATOR') throw refused()

      // Already signed in on another screen: that screen is asked first (Allow / Deny); the new one waits
      if (takeoverId) await consumeTakeover(takeoverId, user.id)
      else if (await liveSessionCount(user.id) > 0) {
        const requestId = requestTakeover(user.id, machine.id, `${machine.code} ${machine.name ?? ''}`.trim())
        return success(res, { takeover: { requestId, timeoutSec: TAKEOVER_TIMEOUT_MS / 1000 } }, `${employee.name} is signed in on another screen — asking it to allow this sign-in`)
      }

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
          // Operators use a PIN, never a password: nothing to change
          mustChangePassword: false,
          name: employee.name,
          permissions: permissionsOf(user.role),
          company: companyInfo(),
        },
      }, 'Login successful')
    } catch (err) { next(err) }
  },
}
