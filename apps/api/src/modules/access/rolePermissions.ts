// Roles & permissions (Admin → Roles & Permissions).
//
// Which role holds which permission lives in role_permissions and is kept in memory here, so every check
// (requirePermission, field visibility) is a map lookup. Every change reloads the cache, so it applies to the
// next request of everyone with that role; their open browsers are told to refresh their permission list.
//
// Guard rails: ADMIN always has every permission and cannot be edited. Someone who manages roles without
// being Admin cannot change their own role, cannot give a permission they don't hold themselves, and cannot
// touch privileged roles (roles that can manage users / roles / employees) — only an Admin can.
import { asc, count, eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { roles, rolePermissions, users, systemConfigs } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { PERMISSION_GROUPS, ALL_PERMISSIONS, PERMISSION_KEYS, PRIVILEGED_PERMISSIONS } from './permissions'
import { currentTenant } from '@/platform/context'
import { moduleOfPermission } from '@/platform/modules'
import { onTenantBoot } from '@/platform/registry'

export const ADMIN_ROLE = 'ADMIN'
/** Customer-portal logins: not staff, never in the permission matrix */
export const CUSTOMER_ROLE = 'CUSTOMER'

/** company → role code → permissions it holds (ADMIN is not stored: it holds everything) */
const grantsByTenant = new Map<string, Map<string, Set<string>>>()
const grants = () => grantsByTenant.get(currentTenant().slug) ?? new Map<string, Set<string>>()

/**
 * Is the permission part of a module the company has (Super admin → Company → Modules)? Grants of other modules
 * stay stored — they come back when the module is switched on again — but nobody holds them meanwhile.
 */
export const inCompanyModules = (permission: string) => {
  const module = moduleOfPermission(permission)
  return !module || currentTenant().modules.has(module)
}

export const hasPermission = (role: string | null | undefined, permission: string): boolean => {
  if (!role || !inCompanyModules(permission)) return false
  if (role === ADMIN_ROLE) return true
  return grants().get(role)?.has(permission) ?? false
}

export const hasAnyPermission = (role: string | null | undefined, permissions: readonly string[]) =>
  permissions.some(p => hasPermission(role, p))

/** Every permission of the role (what the web app uses to show menus and buttons). */
export const permissionsOf = (role: string | null | undefined): string[] => {
  if (!role) return []
  if (role === ADMIN_ROLE) return ALL_PERMISSIONS.map(p => p.key).filter(inCompanyModules)
  return [...(grants().get(role) ?? [])].filter(inCompanyModules).sort()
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
  grantsByTenant.set(currentTenant().slug, next)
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

// Every company loads its roles & permissions before its first request in this process
onTenantBoot(syncCatalog)

// ── Reading ──────────────────────────────────────────────────────────────────

/** The permission groups of the company's modules (Roles & Permissions shows only these). */
export const getCatalog = () => PERMISSION_GROUPS.filter(g => currentTenant().modules.has(g.module)).map(g => ({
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

export const assertMayEdit = (actor: Actor, roleCode: string) => {
  if (roleCode === ADMIN_ROLE) throw new AppError('The Admin role always has every permission and cannot be changed', 400)
  if (roleCode === CUSTOMER_ROLE) throw new AppError('The customer portal role has no staff permissions', 400)
  if (actor.role === ADMIN_ROLE) return
  if (roleCode === actor.role) throw new AppError('You cannot change your own role — ask an Admin', 403)
  if (isPrivilegedRole(roleCode)) {
    throw new AppError('Only an Admin can change a role that manages users, employees or permissions', 403)
  }
}

/** A non-admin can hand out only permissions they hold themselves. */
export const mayGrant = (actor: Actor, permission: string) => actor.role === ADMIN_ROLE || hasPermission(actor.role, permission)
