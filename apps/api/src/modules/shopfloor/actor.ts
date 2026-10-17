// Who a shopfloor / task action is recorded against (used by the shopfloor and production task controllers).
import { Request } from 'express'
import { AppError } from '@/middleware/errorHandler'
import { hasPermission } from '@/modules/access/rolePermissions'
import { resolveEmployeeId, type Actor } from './shopfloorOps'

// Supervisors (roles that plan production) may act on behalf of an operator; everyone else acts as themselves.
const isSupervisor = (req: Request) => hasPermission(req.user?.role, 'production.edit')

const ownEmployeeId = async (req: Request) =>
  req.user?.userId ? resolveEmployeeId(req.user.userId) : null

/**
 * The employee an action is recorded against. Operators are always themselves (a client-sent
 * operatorId is ignored) and may only touch their own job cards; supervisors may pass one.
 */
export const resolveActor = async (req: Request, requested?: string | null): Promise<Actor> => {
  const supervisor = isSupervisor(req)
  const operatorId = (supervisor ? requested : null) ?? (await ownEmployeeId(req))
  if (!operatorId) throw new AppError('Your user account is not linked to an employee record', 400)
  return { operatorId, enforceOwner: !supervisor }
}

/** my-jobs / my-history target: operators always see their own list. */
export const resolveListOperator = async (req: Request) =>
  (isSupervisor(req) ? (req.query.operatorId as string | undefined) : undefined) ?? (await ownEmployeeId(req))
