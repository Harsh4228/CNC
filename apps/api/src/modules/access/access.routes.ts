// Admin → Roles & Permissions. Open to Admin and to every role given "Manage roles & permissions"
// (access.manage); the guard rails for non-admins are in access.service.ts.
import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import {
  getCatalog, listRoles, createRole, updateRole, deleteRole, setRolePermissions, type Actor,
} from './access.service'

const roleCode = z.string().trim().min(2).max(30)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Letters, digits and _ only, starting with a letter')
const codeParams = z.object({ code: roleCode })
const emptyQuery = z.object({})

const createRoleSchema = z.object({
  code: roleCode,
  name: z.string().trim().min(2, 'Name is required').max(60),
  idPrefix: z.string().trim().regex(/^[A-Za-z]{3}$/, 'Exactly 3 letters, e.g. PLI'),
  description: z.string().trim().max(500).nullish(),
  /** Start with the permissions of this role */
  copyFrom: z.string().trim().max(30).nullish(),
})
const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(500).nullish(),
})
const permissionsSchema = z.object({ permissions: z.array(z.string().max(60)).max(500) })

const actorOf = (req: Request): Actor => ({ userId: req.user!.userId, role: req.user!.role, ip: req.ip ?? null })

const handle = (fn: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

const router = Router()
const manage = requirePermission('access.manage')

router.get('/catalog', manage, validate({ query: emptyQuery }), handle(async (_req, res) => { success(res, getCatalog()) }))
// Role list: also for whoever assigns roles to users
router.get('/roles', requirePermission('access.manage', 'admin.users'), validate({ query: emptyQuery }),
  handle(async (_req, res) => { success(res, await listRoles()) }))
router.post('/roles', manage, validate({ body: createRoleSchema }),
  handle(async (req, res) => { success(res, await createRole(req.body, actorOf(req)), 'Role created', 201) }))
router.put('/roles/:code', manage, validate({ params: codeParams, body: updateRoleSchema }),
  handle(async (req, res) => { success(res, await updateRole(req.params.code, req.body, actorOf(req)), 'Role updated') }))
router.delete('/roles/:code', manage, validate({ params: codeParams }),
  handle(async (req, res) => { await deleteRole(req.params.code, actorOf(req)); success(res, null, 'Role deleted') }))
router.put('/roles/:code/permissions', manage, validate({ params: codeParams, body: permissionsSchema }),
  handle(async (req, res) => { success(res, await setRolePermissions(req.params.code, req.body.permissions, actorOf(req)), 'Permissions saved') }))

export default router
