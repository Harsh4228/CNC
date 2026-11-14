// Admin → Roles & Permissions: the permission catalog and role CRUD. The guard rails for non-admins
// (assertMayEdit, mayGrant) and the permission cache are in ../rolePermissions.ts.
import type { Request, Response, NextFunction } from 'express'
import { and, count, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { roles, rolePermissions, users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { emitToRole } from '@/sockets'
import { success } from '@/utils/response'
import { PERMISSION_KEYS, PRIVILEGED_PERMISSIONS } from '../permissions'
import {
  ADMIN_ROLE, isPrivilegedRole, permissionsOf, loadPermissions, inCompanyModules, getCatalog, listRoles, roleExists,
  assertMayEdit, mayGrant, type Actor,
} from '../rolePermissions'

const actorOf = (req: Request): Actor => ({ userId: req.user!.userId, role: req.user!.role, ip: req.ip ?? null })

/** Tells the browsers of everyone with the role to reload their permissions (menus / buttons). */
const announce = (roleCode: string) => emitToRole(roleCode, 'permissions-changed', { role: roleCode })

export interface RoleInput { code: string; name: string; idPrefix: string; description?: string | null; copyFrom?: string | null }

export const roleController = {
  catalog: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, getCatalog()) } catch (err) { next(err) }
  },

  list: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listRoles()) } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input: RoleInput = req.body
      const actor = actorOf(req)
      const code = input.code.trim().toUpperCase()
      const idPrefix = input.idPrefix.trim().toUpperCase()
      const [byCode] = await db.select({ code: roles.code }).from(roles).where(eq(roles.code, code)).limit(1)
      if (byCode) throw new AppError(`A role with the code ${code} already exists`, 409)
      const [byPrefix] = await db.select({ name: roles.name }).from(roles).where(eq(roles.idPrefix, idPrefix)).limit(1)
      if (byPrefix) throw new AppError(`The ID prefix ${idPrefix} is already used by ${byPrefix.name}`, 409)

      // Start from another role's permissions — only those the actor may hand out
      const copied = input.copyFrom ? permissionsOf(input.copyFrom).filter(p => mayGrant(actor, p)) : []
      await db.transaction(async (tx) => {
        await tx.insert(roles).values({ code, name: input.name.trim(), idPrefix, description: input.description?.trim() || null })
        if (copied.length) await tx.insert(rolePermissions).values(copied.map(permission => ({ roleCode: code, permission })))
        await writeAudit(tx, {
          userId: actor.userId, action: 'ROLE_CREATED', entityType: 'role', entityId: null, ipAddress: actor.ip,
          newValues: { code, name: input.name, idPrefix, permissions: copied },
        })
      })
      await loadPermissions()
      success(res, (await listRoles()).find(r => r.code === code)!, 'Role created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = req.params.code
      const input: { name?: string; description?: string | null } = req.body
      const actor = actorOf(req)
      const [existing] = await db.select().from(roles).where(eq(roles.code, code)).limit(1)
      if (!existing) throw new AppError('Role not found', 404)
      if (actor.role !== ADMIN_ROLE && (code === actor.role || isPrivilegedRole(code))) {
        throw new AppError('Only an Admin can edit this role', 403)
      }
      await db.transaction(async (tx) => {
        await tx.update(roles).set({
          ...(input.name !== undefined && { name: input.name.trim() }),
          ...(input.description !== undefined && { description: input.description?.trim() || null }),
          updatedAt: new Date(),
        }).where(eq(roles.code, code))
        await writeAudit(tx, {
          userId: actor.userId, action: 'ROLE_UPDATED', entityType: 'role', entityId: null, ipAddress: actor.ip,
          oldValues: { code, name: existing.name, description: existing.description }, newValues: { code, ...input },
        })
      })
      success(res, (await listRoles()).find(r => r.code === code)!, 'Role updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = req.params.code
      const actor = actorOf(req)
      const [existing] = await db.select().from(roles).where(eq(roles.code, code)).limit(1)
      if (!existing) throw new AppError('Role not found', 404)
      if (existing.isSystem) throw new AppError('Built-in roles cannot be deleted', 400)
      assertMayEdit(actor, code)
      const [{ n }] = await db.select({ n: count() }).from(users).where(eq(users.role, code))
      if (Number(n) > 0) throw new AppError(`${Number(n)} user(s) still have this role — give them another role first`, 409)
      await db.transaction(async (tx) => {
        await tx.delete(roles).where(eq(roles.code, code))
        await writeAudit(tx, {
          userId: actor.userId, action: 'ROLE_DELETED', entityType: 'role', entityId: null, ipAddress: actor.ip,
          oldValues: { code, name: existing.name, permissions: permissionsOf(code) },
        })
      })
      await loadPermissions()
      success(res, null, 'Role deleted')
    } catch (err) { next(err) }
  },

  /** Replaces the role's permissions. Permissions the actor may not grant keep their current state. */
  setPermissions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = req.params.code
      const requested: string[] = req.body.permissions
      const actor = actorOf(req)
      if (!(await roleExists(code))) throw new AppError('Role not found', 404)
      assertMayEdit(actor, code)
      const unknown = requested.filter(p => !PERMISSION_KEYS.has(p))
      if (unknown.length) throw new AppError(`Unknown permission(s): ${unknown.join(', ')}`, 422)

      const before = new Set(permissionsOf(code))
      const wanted = new Set(requested)
      const added = [...wanted].filter(p => !before.has(p))
      const removed = [...before].filter(p => !wanted.has(p))
      const outsidePlan = added.filter(p => !inCompanyModules(p))
      if (outsidePlan.length) {
        throw new AppError(`These permissions belong to modules your company does not have: ${outsidePlan.join(', ')}`, 403)
      }
      const notAllowed = [...added, ...removed].filter(p => !mayGrant(actor, p))
      if (notAllowed.length) {
        throw new AppError(`You can only give or take permissions you have yourself: ${notAllowed.join(', ')}`, 403)
      }
      // The new set must not turn this role privileged unless an Admin does it
      if (actor.role !== ADMIN_ROLE && added.some(p => (PRIVILEGED_PERMISSIONS as readonly string[]).includes(p))) {
        throw new AppError('Only an Admin can give permissions to manage users, employees or roles', 403)
      }
      if (!added.length && !removed.length) {
        success(res, (await listRoles()).find(r => r.code === code)!, 'Permissions saved')
        return
      }

      await db.transaction(async (tx) => {
        if (removed.length) {
          await tx.delete(rolePermissions).where(and(eq(rolePermissions.roleCode, code), inArray(rolePermissions.permission, removed)))
        }
        if (added.length) await tx.insert(rolePermissions).values(added.map(permission => ({ roleCode: code, permission }))).onConflictDoNothing()
        await tx.update(roles).set({ updatedAt: new Date() }).where(eq(roles.code, code))
        await writeAudit(tx, {
          userId: actor.userId, action: 'ROLE_PERMISSIONS_CHANGED', entityType: 'role', entityId: null, ipAddress: actor.ip,
          oldValues: { code, removed }, newValues: { code, added },
        })
      })
      await loadPermissions()
      announce(code)
      success(res, (await listRoles()).find(r => r.code === code)!, 'Permissions saved')
    } catch (err) { next(err) }
  },
}
