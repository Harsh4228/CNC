// Admin → Roles & Permissions. Open to Admin and to every role given "Manage roles & permissions"
// (access.manage); the guard rails for non-admins are in rolePermissions.ts.
import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { codeParams, emptyQuery, createRoleSchema, updateRoleSchema, permissionsSchema } from './access.validation'
import { roleController } from './controllers/role.controller'

const router = Router()
const manage = requirePermission('access.manage')

router.get('/catalog', manage, validate({ query: emptyQuery }), roleController.catalog)
// Role list: also for whoever assigns roles to users
router.get('/roles', requirePermission('access.manage', 'admin.users'), validate({ query: emptyQuery }),
  roleController.list)
router.post('/roles', manage, validate({ body: createRoleSchema }),
  roleController.create)
router.put('/roles/:code', manage, validate({ params: codeParams, body: updateRoleSchema }),
  roleController.update)
router.delete('/roles/:code', manage, validate({ params: codeParams }),
  roleController.remove)
router.put('/roles/:code/permissions', manage, validate({ params: codeParams, body: permissionsSchema }),
  roleController.setPermissions)

export default router
