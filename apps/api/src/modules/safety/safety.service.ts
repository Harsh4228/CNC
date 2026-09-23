import { eq, and, count, desc, lte, gte, ilike, or, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { safetyIncidents, safetyDocuments, users, machines, employees } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'

type IncidentType = typeof safetyIncidents.$inferSelect['incidentType']
type Severity = typeof safetyIncidents.$inferSelect['severity']
type IncidentStatus = typeof safetyIncidents.$inferSelect['status']

export interface ListIncidentsParams {
  page?: number
  pageSize?: number
  search?: string
  status?: IncidentStatus
  type?: IncidentType
  severity?: Severity
}

export interface IncidentInput {
  incidentType: IncidentType
  severity: Severity
  description: string
  occurredAt: Date
  machineId?: string | null
  employeeId?: string | null
  correctiveAction?: string | null
  status?: IncidentStatus
}

export interface ListDocumentsParams {
  page?: number
  pageSize?: number
  search?: string
  type?: string
}

export interface DocumentInput {
  docType: string
  docNo?: string | null
  title: string
  issuedBy?: string | null
  validFrom?: Date | null
  validUntil?: Date | null
  notes?: string | null
  filePath?: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

const incidentColumns = {
  id: safetyIncidents.id,
  incidentNo: safetyIncidents.incidentNo,
  incidentType: safetyIncidents.incidentType,
  severity: safetyIncidents.severity,
  description: safetyIncidents.description,
  occurredAt: safetyIncidents.occurredAt,
  machineId: safetyIncidents.machineId,
  employeeId: safetyIncidents.employeeId,
  reportedBy: safetyIncidents.reportedBy,
  correctiveAction: safetyIncidents.correctiveAction,
  status: safetyIncidents.status,
  closedAt: safetyIncidents.closedAt,
  createdAt: safetyIncidents.createdAt,
}

const documentColumns = {
  id: safetyDocuments.id,
  docType: safetyDocuments.docType,
  docNo: safetyDocuments.docNo,
  title: safetyDocuments.title,
  filePath: safetyDocuments.filePath,
  validFrom: safetyDocuments.validFrom,
  validUntil: safetyDocuments.validUntil,
  issuedBy: safetyDocuments.issuedBy,
  notes: safetyDocuments.notes,
  isActive: safetyDocuments.isActive,
  createdAt: safetyDocuments.createdAt,
}

export type ExpiryStatus = 'PERMANENT' | 'EXPIRED' | 'EXPIRING_30' | 'EXPIRING_90' | 'VALID'

/** Validity status shown in the document register — computed here so the page only displays it. */
const withExpiry = <T extends { validUntil: Date | null }>(doc: T, now = new Date()) => {
  if (!doc.validUntil) return { ...doc, daysToExpiry: null, expiryStatus: 'PERMANENT' as ExpiryStatus }
  const daysToExpiry = Math.floor((doc.validUntil.getTime() - now.getTime()) / DAY_MS)
  const expiryStatus: ExpiryStatus =
    daysToExpiry < 0 ? 'EXPIRED' : daysToExpiry <= 30 ? 'EXPIRING_30' : daysToExpiry <= 90 ? 'EXPIRING_90' : 'VALID'
  return { ...doc, daysToExpiry, expiryStatus }
}

/** users.id → employees.id (reportedBy references employees, not users). */
const employeeIdForUser = async (userId?: string) => {
  if (!userId) return null
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}

export const safetyService = {
  listIncidents: async (params: ListIncidentsParams) => {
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
    const where = conditions.length ? and(...conditions) : undefined

    const [items, [{ total }], [summary]] = await Promise.all([
      db
        .select({ ...incidentColumns, machineCode: machines.code, employeeName: employees.name })
        .from(safetyIncidents)
        .leftJoin(machines, eq(safetyIncidents.machineId, machines.id))
        .leftJoin(employees, eq(safetyIncidents.employeeId, employees.id))
        .where(where)
        .orderBy(desc(safetyIncidents.createdAt))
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

    return {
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
  },

  getIncident: async (id: string) => {
    const [incident] = await db.select(incidentColumns).from(safetyIncidents).where(eq(safetyIncidents.id, id)).limit(1)
    if (!incident) throw new AppError('Safety incident not found', 404)
    return incident
  },

  createIncident: async (data: IncidentInput, reporterUserId?: string) => {
    const [incidentNo, reportedBy] = await Promise.all([
      generateNumber('SAFETY_INCIDENT'),
      employeeIdForUser(reporterUserId),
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
    return incident
  },

  updateIncident: async (id: string, data: Partial<IncidentInput>) => {
    const [incident] = await db.update(safetyIncidents).set({
      ...data,
      ...(data.status === 'CLOSED' && { closedAt: new Date() }),
      ...(data.status && data.status !== 'CLOSED' && { closedAt: null }),
    }).where(eq(safetyIncidents.id, id)).returning(incidentColumns)
    if (!incident) throw new AppError('Safety incident not found', 404)
    return incident
  },

  closeIncident: async (id: string, correctiveAction?: string | null) => {
    const [incident] = await db
      .update(safetyIncidents)
      .set({ status: 'CLOSED', closedAt: new Date(), ...(correctiveAction && { correctiveAction }) })
      .where(eq(safetyIncidents.id, id))
      .returning(incidentColumns)
    if (!incident) throw new AppError('Safety incident not found', 404)
    return incident
  },

  listDocuments: async (params: ListDocumentsParams) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20

    const conditions: SQL[] = [eq(safetyDocuments.isActive, true)]
    if (params.type) conditions.push(eq(safetyDocuments.docType, params.type))
    if (params.search) {
      const term = `%${params.search}%`
      const cond = or(
        ilike(safetyDocuments.title, term),
        ilike(safetyDocuments.docNo, term),
        ilike(safetyDocuments.issuedBy, term),
      )
      if (cond) conditions.push(cond)
    }
    const where = and(...conditions)

    const [docs, [{ total }]] = await Promise.all([
      db
        .select(documentColumns)
        .from(safetyDocuments)
        .where(where)
        .orderBy(desc(safetyDocuments.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      // Count the same (active + filtered) set the page lists
      db.select({ total: count() }).from(safetyDocuments).where(where),
    ])

    const now = new Date()
    return { items: docs.map(d => withExpiry(d, now)), total: Number(total), page, pageSize }
  },

  getDocument: async (id: string) => {
    const [doc] = await db.select(documentColumns).from(safetyDocuments).where(eq(safetyDocuments.id, id)).limit(1)
    if (!doc) throw new AppError('Safety document not found', 404)
    return withExpiry(doc)
  },

  deleteDocument: async (id: string) => {
    const [doc] = await db
      .update(safetyDocuments)
      .set({ isActive: false })
      .where(eq(safetyDocuments.id, id))
      .returning({ id: safetyDocuments.id })
    if (!doc) throw new AppError('Safety document not found', 404)
  },

  createDocument: async (data: DocumentInput) => {
    const [doc] = await db.insert(safetyDocuments).values(data).returning(documentColumns)
    return withExpiry(doc)
  },

  updateDocument: async (id: string, data: Partial<DocumentInput>) => {
    const [doc] = await db.update(safetyDocuments).set(data).where(eq(safetyDocuments.id, id)).returning(documentColumns)
    if (!doc) throw new AppError('Safety document not found', 404)
    return withExpiry(doc)
  },

  /** Active documents expiring within `days` (default 90, matching the register's warning banner). */
  getExpiringDocuments: async (days = 90) => {
    const now = new Date()
    const docs = await db
      .select(documentColumns)
      .from(safetyDocuments)
      .where(and(
        eq(safetyDocuments.isActive, true),
        lte(safetyDocuments.validUntil, new Date(now.getTime() + days * DAY_MS)),
        gte(safetyDocuments.validUntil, now),
      ))
      .orderBy(safetyDocuments.validUntil)
    return docs.map(d => withExpiry(d, now))
  },
}
