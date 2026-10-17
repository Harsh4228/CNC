// Shared helpers for the safety controllers: document expiry status, reporter lookup.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import type { ExpiryStatus } from './safety.types'

export const DAY_MS = 24 * 60 * 60 * 1000

/** Validity status shown in the document register — computed here so the page only displays it. */
export const withExpiry = <T extends { validUntil: Date | null }>(doc: T, now = new Date()) => {
  if (!doc.validUntil) return { ...doc, daysToExpiry: null, expiryStatus: 'PERMANENT' as ExpiryStatus }
  const daysToExpiry = Math.floor((doc.validUntil.getTime() - now.getTime()) / DAY_MS)
  const expiryStatus: ExpiryStatus =
    daysToExpiry < 0 ? 'EXPIRED' : daysToExpiry <= 30 ? 'EXPIRING_30' : daysToExpiry <= 90 ? 'EXPIRING_90' : 'VALID'
  return { ...doc, daysToExpiry, expiryStatus }
}

/** users.id → employees.id (reportedBy references employees, not users). */
export const employeeIdForUser = async (userId?: string) => {
  if (!userId) return null
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}
