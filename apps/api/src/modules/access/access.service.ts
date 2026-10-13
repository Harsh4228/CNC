// Roles & permissions (Admin → Roles & Permissions).
//
// Which role holds which permission lives in role_permissions and is kept in memory here, so every check
// (requirePermission, field visibility) is a map lookup. Every change reloads the cache, so it applies to the
// next request of everyone with that role; their open browsers are told to refresh their permission list.
//
// Guard rails: ADMIN always has every permission and cannot be edited. Someone who manages roles without
// being Admin cannot change their own role, cannot give a permission they don't hold themselves, and cannot
// touch privileged roles (roles that can manage users / roles / employees) — only an Admin can.
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { roles, rolePermissions, users, systemConfigs } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { emitToRole } from '@/sockets'
import { PERMISSION_GROUPS, ALL_PERMISSIONS, PERMISSION_KEYS, PRIVILEGED_PERMISSIONS } from './permissions'

export const ADMIN_ROLE = 'ADMIN'
/** Customer-portal logins: not staff, never in the permission matrix */
export const CUSTOMER_ROLE = 'CUSTOMER'

/** role code → permissions it holds (ADMIN is not stored: it holds everything) */
let grants = new Map<string, Set<string>>()

export const hasPermission = (role: string | null | undefined, permission: string): boolean => {
  if (!role) return false
  if (role === ADMIN_ROLE) return true
  return grants.get(role)?.has(permission) ?? false
}

export const hasAnyPermission = (role: string | null | undefined, permissions: readonly string[]) =>
  permissions.some(p => hasPermission(role, p))

/** Every permission of the role (what the web app uses to show menus and buttons). */
export const permissionsOf = (role: string | null | undefined): string[] => {
  if (!role) return []
  if (role === ADMIN_ROLE) return ALL_PERMISSIONS.map(p => p.key)
  return [...(grants.get(role) ?? [])].sort()
}

/** Can the role create users or change roles / permissions? Such roles are assigned only by an Admin. */
export const isPrivilegedRole = (role: string | null | undefined) =>
  role === ADMIN_ROLE || hasAnyPermission(role, PRIVILEGED_PERMISSIONS)

export const loadPermissions = async () => {
  const rows = await db.select().from(rolePermissions)
  const next = new Map<string, Set<string>>()
  for (const r of rows) {
    // Grants of permissions this build does not know stay in the table (another branch on the same DB may use
    // them) but are not loaded, so they never reach a role's permission list.
    if (!PERMISSION_KEYS.has(r.permission)) continue
    if (!next.has(r.roleCode)) next.set(r.roleCode, new Set())
    next.get(r.roleCode)!.add(r.permission)
  }
  grants = next
}

const KNOWN_PERMISSIONS_KEY = 'access.knownPermissions'

/**
 * At start-up: permissions that are new in the catalog get their default roles (once — after that, what the
 * admin set is kept), then the cache is loaded.
 *
 * The database is shared by several branches, each with its own catalog. So the known list only ever grows
 * (stored ∪ this catalog — a key seen once is never "new" again, even after another branch booted without it)
 * and grants are never deleted here: removing a permission from the catalog just stops it being loaded.
 * One transaction, with the known-list row locked, so two servers booting at once don't both add defaults.
 */
export const syncCatalog = async () => {
  await db.transaction(async (tx) => {
    const [stored] = await tx.select({ value: systemConfigs.configValue }).from(systemConfigs)
      .where(eq(systemConfigs.configKey, KNOWN_PERMISSIONS_KEY)).for('update').limit(1)
    let known: string[] = []
    try { known = stored?.value ? JSON.parse(stored.value) : [] } catch { known = [] }
    if (!Array.isArray(known)) known = []

    const fresh = ALL_PERMISSIONS.filter(p => !known.includes(p.key))
    if (fresh.length) {
      const existing = new Set((await tx.select({ code: roles.code }).from(roles)).map(r => r.code))
      const rows = fresh.flatMap(p => p.defaults.filter(r => existing.has(r)).map(r => ({ roleCode: r, permission: p.key })))
      if (rows.length) await tx.insert(rolePermissions).values(rows).onConflictDoNothing()
    }
    const keys = [...new Set([...known.filter(k => typeof k === 'string'), ...PERMISSION_KEYS])].sort()
    await tx.insert(systemConfigs)
      .values({ configKey: KNOWN_PERMISSIONS_KEY, configValue: JSON.stringify(keys), category: 'SYSTEM' })
      .onConflictDoUpdate({ target: systemConfigs.configKey, set: { configValue: JSON.stringify(keys), updatedAt: new Date() } })
  })
  await loadPermissions()
}

// ── Reading ──────────────────────────────────────────────────────────────────

export const getCatalog = () => PERMISSION_GROUPS.map(g => ({
  module: g.module,
  label: g.label,
  permissions: g.permissions.map(({ key, label }) => ({ key, label })),
}))

/** Every role with its permissions and how many users have it. */
export const listRoles = async () => {
  const [rows, counts] = await Promise.all([
    db.select().from(roles).orderBy(asc(roles.isSystem), asc(roles.name)),
    db.select({ role: users.role, n: count() }).from(users).groupBy(users.role),
  ])
  const userCount = new Map(counts.map(c => [c.role, Number(c.n)]))
  return rows
    .sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name))
    .map(r => ({
      ...r,
      external: r.code === CUSTOMER_ROLE,
      allPermissions: r.code === ADMIN_ROLE,
      privileged: isPrivilegedRole(r.code),
      permissions: permissionsOf(r.code),
      userCount: userCount.get(r.code) ?? 0,
    }))
}

/** Staff roles HR can give (everything but the customer portal), with their employee-ID prefix. */
export const staffRoles = async () => {
  const rows = await db.select({ code: roles.code, name: roles.name, idPrefix: roles.idPrefix }).from(roles)
    .where(sql`${roles.code} <> ${CUSTOMER_ROLE}`)
  return rows
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(r => ({ role: r.code, label: r.name, prefix: r.idPrefix, privileged: isPrivilegedRole(r.code) }))
}

export const roleExists = async (code: string) => {
  const [r] = await db.select({ code: roles.code }).from(roles).where(eq(roles.code, code)).limit(1)
  return !!r
}

// ── Changing ─────────────────────────────────────────────────────────────────

export interface Actor { userId: string; role: string; ip?: string | null }

const assertMayEdit = (actor: Actor, roleCode: string) => {
  if (roleCode === ADMIN_ROLE) throw new AppError('The Admin role always has every permission and cannot be changed', 400)
  if (roleCode === CUSTOMER_ROLE) throw new AppError('The customer portal role has no staff permissions', 400)
  if (actor.role === ADMIN_ROLE) return
  if (roleCode === actor.role) throw new AppError('You cannot change your own role — ask an Admin', 403)
  if (isPrivilegedRole(roleCode)) {
    throw new AppError('Only an Admin can change a role that manages users, employees or permissions', 403)
  }
}

/** Tells the browsers of everyone with the role to reload their permissions (menus / buttons). */
const announce = (roleCode: string) => emitToRole(roleCode, 'permissions-changed', { role: roleCode })

export interface RoleInput { code: string; name: string; idPrefix: string; description?: string | null; copyFrom?: string | null }

export const createRole = async (input: RoleInput, actor: Actor) => {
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
  return (await listRoles()).find(r => r.code === code)!
}

export const updateRole = async (code: string, input: { name?: string; description?: string | null }, actor: Actor) => {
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
  return (await listRoles()).find(r => r.code === code)!
}

export const deleteRole = async (code: string, actor: Actor) => {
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
}

/** A non-admin can hand out only permissions they hold themselves. */
const mayGrant = (actor: Actor, permission: string) => actor.role === ADMIN_ROLE || hasPermission(actor.role, permission)

/** Replaces the role's permissions. Permissions the actor may not grant keep their current state. */
export const setRolePermissions = async (code: string, requested: string[], actor: Actor) => {
  if (!(await roleExists(code))) throw new AppError('Role not found', 404)
  assertMayEdit(actor, code)
  const unknown = requested.filter(p => !PERMISSION_KEYS.has(p))
  if (unknown.length) throw new AppError(`Unknown permission(s): ${unknown.join(', ')}`, 422)

  const before = new Set(permissionsOf(code))
  const wanted = new Set(requested)
  const added = [...wanted].filter(p => !before.has(p))
  const removed = [...before].filter(p => !wanted.has(p))
  const notAllowed = [...added, ...removed].filter(p => !mayGrant(actor, p))
  if (notAllowed.length) {
    throw new AppError(`You can only give or take permissions you have yourself: ${notAllowed.join(', ')}`, 403)
  }
  // The new set must not turn this role privileged unless an Admin does it
  if (actor.role !== ADMIN_ROLE && added.some(p => (PRIVILEGED_PERMISSIONS as readonly string[]).includes(p))) {
    throw new AppError('Only an Admin can give permissions to manage users, employees or roles', 403)
  }
  if (!added.length && !removed.length) return (await listRoles()).find(r => r.code === code)!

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
  return (await listRoles()).find(r => r.code === code)!
}
