// Portal access / identity — used by middleware/auth.ts (portalAccessLive) and every portal controller (resolveCustomerId).
import { eq, and, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { portalAccess, customers } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { JwtPayload } from '@/utils/jwt'
import { currentTenant } from '@/platform/context'

/** JWT issued by /portal/auth carries the customer id, signed by the server. */
export type PortalJwt = JwtPayload & { customerId?: string; portal?: boolean }

// ── Portal tokens have no session: they stay valid only while their portal_access row does ──────────
const ACCESS_CACHE_MS = 15_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const accessCache = new Map<string, { live: boolean; checkedAt: number }>()

/**
 * Is the portal access behind a CUSTOMER token (its userId = portal_access.id) still there and not expired?
 * Deleting / expiring the access row ends the tokens issued from it (checked again every ~15 s).
 */
export const portalAccessLive = async (accessId: string | undefined, customerId?: string): Promise<boolean> => {
  if (!accessId || !UUID.test(accessId)) return false
  const key = `${currentTenant().slug}|${accessId}|${customerId ?? ''}`
  const cached = accessCache.get(key)
  if (cached && Date.now() - cached.checkedAt < ACCESS_CACHE_MS) return cached.live
  const [row] = await db.select({ customerId: portalAccess.customerId, expiresAt: portalAccess.expiresAt })
    .from(portalAccess).where(eq(portalAccess.id, accessId)).limit(1)
  const live = !!row && row.expiresAt > new Date() && (!customerId || row.customerId === customerId)
  if (accessCache.size > 5_000) accessCache.clear()
  accessCache.set(key, { live, checkedAt: Date.now() })
  return live
}

const findActiveCustomer = async (customerId: string) => {
  const [c] = await db.select({ id: customers.id, isActive: customers.isActive })
    .from(customers).where(eq(customers.id, customerId)).limit(1)
  return c?.isActive ? c.id : null
}

/**
 * Which customer's data may this caller see?
 * CUSTOMER — the customerId claim of a portal token, else the customer whose email matches the login email.
 * ADMIN    — preview mode: must name the customer explicitly (?customerId=).
 */
export const resolveCustomerId = async (user: PortalJwt | undefined, previewCustomerId?: string) => {
  if (!user) throw new AppError('Authentication required', 401)
  if (user.role === 'ADMIN') {
    if (!previewCustomerId) throw new AppError('customerId is required to preview the portal as admin', 400)
    return previewCustomerId
  }
  if (user.role !== 'CUSTOMER') throw new AppError('Insufficient permissions', 403)

  if (user.customerId) {
    const id = await findActiveCustomer(user.customerId)
    if (!id) throw new AppError('Customer account is inactive', 403)
    return id
  }
  if (!user.email) throw new AppError('No customer account is linked to this login', 403)
  const matches = await db.select({ id: customers.id }).from(customers)
    .where(and(sql`lower(${customers.email}) = ${user.email.toLowerCase()}`, eq(customers.isActive, true)))
    .limit(2)
  if (matches.length !== 1) throw new AppError('No customer account is linked to this login', 403)
  return matches[0].id
}
