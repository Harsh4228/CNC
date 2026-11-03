import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { safetyIncidents, machines, employees } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { incidentColumns, type ListIncidentsParams, type IncidentInput } from '../safety.types'
import { employeeIdForUser } from '../safety.helpers'

// req.query / req.body / req.params are already parsed and typed by validate() — see safety.validation.ts
export const incidentController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(safetyIncidents, ['id', 'incidentNo', 'incidentType', 'severity', 'description', 'occurredAt', 'machineId', 'employeeId', 'reportedBy', 'correctiveAction', 'status', 'closedAt', 'createdAt']), safetyIncidents.id)
      const params = req.query as unknown as ListIncidentsParams
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20

      const conditions: SQL[] = []
      if (params.status) conditions.push(eq(safetyIncidents.status, params.status))
      if (params.type) conditions.push(eq(safetyIncidents.incidentType, params.type))
      if (params.severity) conditions.push(eq(safetyIncidents.severity, params.severity))
      if (params.search) {
        const term = `%${params.search}%`
        const cond = or(ilike(safetyIncidents.incidentNo, term), ilike(safetyIncidents.description, term))
        if (cond) conditions.push(cond)
      }
      const where = tq.whereWith(conditions.length ? and(...conditions) : undefined)

      const [items, [{ total }], [summary]] = await Promise.all([
        db
          .select({ ...incidentColumns, machineCode: machines.code, employeeName: employees.name })
          .from(safetyIncidents)
          .leftJoin(machines, eq(safetyIncidents.machineId, machines.id))
          .leftJoin(employees, eq(safetyIncidents.employeeId, employees.id))
          .where(where)
          .orderBy(...tq.orderBy(desc(safetyIncidents.createdAt)))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.select({ total: count() }).from(safetyIncidents).where(where),
        // KPI cards: register-wide counts, independent of the page/filter
        db
          .select({
            total: count(),
            open: sql<number>`count(*) filter (where ${safetyIncidents.status} in ('OPEN', 'INVESTIGATING'))`,
            nearMisses: sql<number>`count(*) filter (where ${safetyIncidents.incidentType} = 'NEAR_MISS')`,
            critical: sql<number>`count(*) filter (where ${safetyIncidents.severity} = 'CRITICAL')`,
            last30Days: sql<number>`count(*) filter (where ${safetyIncidents.occurredAt} >= now() - interval '30 days')`,
          })
          .from(safetyIncidents),
      ])

      const result = {
        items,
        total: Number(total),
        page,
        pageSize,
        summary: {
          total: Number(summary?.total ?? 0),
          open: Number(summary?.open ?? 0),
          nearMisses: Number(summary?.nearMisses ?? 0),
          critical: Number(summary?.critical ?? 0),
          last30Days: Number(summary?.last30Days ?? 0),
        },
      }
      // Paginated shape + register-wide KPI summary
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [incident] = await db.select(incidentColumns).from(safetyIncidents).where(eq(safetyIncidents.id, req.params.id)).limit(1)
      if (!incident) throw new AppError('Safety incident not found', 404)
      success(res, incident)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as IncidentInput
      const [incidentNo, reportedBy] = await Promise.all([
        generateNumber('SAFETY_INCIDENT'),
        employeeIdForUser(req.user?.userId),
      ])
      const [incident] = await db.insert(safetyIncidents).values({
        incidentType: data.incidentType,
        severity: data.severity,
        description: data.description,
        occurredAt: data.occurredAt,
        machineId: data.machineId ?? null,
        employeeId: data.employeeId ?? null,
        correctiveAction: data.correctiveAction ?? null,
        incidentNo,
        reportedBy,
      }).returning(incidentColumns)
      success(res, incident, 'Safety incident reported', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<IncidentInput>
      const [incident] = await db.update(safetyIncidents).set({
        ...data,
        ...(data.status === 'CLOSED' && { closedAt: new Date() }),
        ...(data.status && data.status !== 'CLOSED' && { closedAt: null }),
      }).where(eq(safetyIncidents.id, req.params.id)).returning(incidentColumns)
      if (!incident) throw new AppError('Safety incident not found', 404)
      success(res, incident, 'Safety incident updated')
    } catch (err) { next(err) }
  },

  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const correctiveAction = req.body.correctiveAction as string | null | undefined
      const [incident] = await db
        .update(safetyIncidents)
        .set({ status: 'CLOSED', closedAt: new Date(), ...(correctiveAction && { correctiveAction }) })
        .where(eq(safetyIncidents.id, req.params.id))
        .returning(incidentColumns)
      if (!incident) throw new AppError('Safety incident not found', 404)
      success(res, incident, 'Safety incident closed')
    } catch (err) { next(err) }
  },
}
