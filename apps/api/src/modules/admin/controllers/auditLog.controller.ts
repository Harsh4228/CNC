import { tableQueryFor } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, gte, ilike, lte, or, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { auditLogs, users } from '@/db/schema'
import { paginated } from '@/utils/response'
import type { AuditLogParams } from '../admin.types'

export const auditLogController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, { id: auditLogs.id, userId: auditLogs.userId, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId, ipAddress: auditLogs.ipAddress, createdAt: auditLogs.createdAt }, auditLogs.id)
      const params = req.query as unknown as AuditLogParams
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 50

      const conditions: SQL[] = []
      if (params.entityType) conditions.push(eq(auditLogs.entityType, params.entityType))
      if (params.action) conditions.push(eq(auditLogs.action, params.action))
      if (params.userId) conditions.push(eq(auditLogs.userId, params.userId))
      if (params.from) conditions.push(gte(auditLogs.createdAt, params.from))
      if (params.to) conditions.push(lte(auditLogs.createdAt, params.to))
      if (params.search) {
        const term = `%${params.search}%`
        const cond = or(ilike(auditLogs.entityType, term), ilike(auditLogs.action, term), ilike(users.email, term))
        if (cond) conditions.push(cond)
      }
      const where = tq.whereWith(conditions.length ? and(...conditions) : undefined)

      const [items, [{ total }]] = await Promise.all([
        db
          .select({
            id: auditLogs.id,
            userId: auditLogs.userId,
            userEmail: users.email,
            action: auditLogs.action,
            entityType: auditLogs.entityType,
            entityId: auditLogs.entityId,
            oldValuesJson: auditLogs.oldValuesJson,
            newValuesJson: auditLogs.newValuesJson,
            ipAddress: auditLogs.ipAddress,
            createdAt: auditLogs.createdAt,
          })
          .from(auditLogs)
          .leftJoin(users, eq(auditLogs.userId, users.id))
          .where(where)
          .orderBy(...tq.orderBy(desc(auditLogs.createdAt)))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db
          .select({ total: count() })
          .from(auditLogs)
          .leftJoin(users, eq(auditLogs.userId, users.id))
          .where(where),
      ])

      const result = { items, total: Number(total), page, pageSize }
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },
}
