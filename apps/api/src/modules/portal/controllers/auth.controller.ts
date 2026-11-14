import { Request, Response, NextFunction } from 'express'
import { eq, and, sql } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import { portalAccess, customers } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generatePortalToken } from '@/utils/jwt'
import { success } from '@/utils/response'
import type { PortalJwt } from '../portalAccess'
import { companyInfo } from '@/platform/context'

const INVALID_LOGIN = 'Invalid customer code or access token'

export const authController = {
  /** customerCode + access token (from portal_access) → a CUSTOMER JWT bound to that customer. */
  authenticate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerCode: string = req.body.customerCode
      const accessToken: string = req.body.accessToken
      const [customer] = await db
        .select({ id: customers.id, code: customers.code, name: customers.name, email: customers.email, isActive: customers.isActive })
        .from(customers)
        .where(sql`upper(${customers.code}) = ${customerCode.toUpperCase()}`)
        .limit(1)
      if (!customer || !customer.isActive) throw new AppError(INVALID_LOGIN, 401)

      const tokenHash = crypto.createHash('sha256').update(accessToken).digest('hex')
      const [access] = await db
        .select({ id: portalAccess.id, expiresAt: portalAccess.expiresAt, createdAt: portalAccess.createdAt })
        .from(portalAccess)
        .where(and(eq(portalAccess.customerId, customer.id), eq(portalAccess.tokenHash, tokenHash)))
        .limit(1)
      if (!access || access.expiresAt < new Date()) throw new AppError(INVALID_LOGIN, 401)

      const email = customer.email ?? `${customer.code.toLowerCase()}@portal`
      const claims: PortalJwt = { userId: access.id, email, role: 'CUSTOMER', customerId: customer.id, portal: true }
      const token = generatePortalToken(claims)
      const result = {
        token,
        accessToken: token,
        customer: { id: customer.id, code: customer.code, name: customer.name },
        user: { id: access.id, email, role: 'CUSTOMER' as const, name: customer.name, isActive: true, createdAt: access.createdAt, company: companyInfo() },
      }
      success(res, result, 'Portal authentication successful')
    } catch (err) { next(err) }
  },
}
