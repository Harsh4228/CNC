import { eq, and, count, desc, lte, gte } from 'drizzle-orm'
import { db } from '../config/database'
import { safetyIncidents, safetyDocuments } from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import { toDate } from '../utils/dateUtils'

export const safetyService = {
  async listIncidents(params: { page?: number; pageSize?: number; status?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = params.status ? [eq(safetyIncidents.status, params.status as typeof safetyIncidents.$inferSelect['status'])] : []

    const incidents = await db
      .select()
      .from(safetyIncidents)
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(safetyIncidents.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(safetyIncidents)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: incidents, total: Number(total), page, pageSize }
  },

  async getIncident(id: string) {
    const [incident] = await db.select().from(safetyIncidents).where(eq(safetyIncidents.id, id)).limit(1)
    if (!incident) throw new AppError('Safety incident not found', 404)
    return incident
  },

  async createIncident(data: typeof safetyIncidents.$inferInsert) {
    const incidentNo = await generateNumber('SAFETY_INCIDENT')
    const [incident] = await db.insert(safetyIncidents).values({
      ...data,
      incidentNo,
      occurredAt: toDate(data.occurredAt) ?? new Date(),
      closedAt: toDate(data.closedAt) ?? null,
    }).returning()
    return incident
  },

  async updateIncident(id: string, data: Partial<typeof safetyIncidents.$inferInsert>) {
    const [incident] = await db.update(safetyIncidents).set({
      ...data,
      ...(data.occurredAt !== undefined && { occurredAt: toDate(data.occurredAt) ?? new Date() }),
      ...(data.closedAt !== undefined && { closedAt: toDate(data.closedAt) ?? null }),
    }).where(eq(safetyIncidents.id, id)).returning()
    if (!incident) throw new AppError('Safety incident not found', 404)
    return incident
  },

  async closeIncident(id: string) {
    const [incident] = await db
      .update(safetyIncidents)
      .set({ status: 'CLOSED', closedAt: new Date() })
      .where(eq(safetyIncidents.id, id))
      .returning()
    return incident
  },

  async listDocuments(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const docs = await db
      .select()
      .from(safetyDocuments)
      .where(eq(safetyDocuments.isActive, true))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(safetyDocuments.createdAt))

    const [{ total }] = await db.select({ total: count() }).from(safetyDocuments)
    return { items: docs, total: Number(total), page, pageSize }
  },

  async getDocument(id: string) {
    const [doc] = await db.select().from(safetyDocuments).where(eq(safetyDocuments.id, id)).limit(1)
    if (!doc) throw new AppError('Safety document not found', 404)
    return doc
  },

  async deleteDocument(id: string) {
    const [doc] = await db
      .update(safetyDocuments)
      .set({ isActive: false })
      .where(eq(safetyDocuments.id, id))
      .returning()
    if (!doc) throw new AppError('Safety document not found', 404)
  },

  async createDocument(data: typeof safetyDocuments.$inferInsert) {
    const [doc] = await db.insert(safetyDocuments).values(data).returning()
    return doc
  },

  async updateDocument(id: string, data: Partial<typeof safetyDocuments.$inferInsert>) {
    const [doc] = await db.update(safetyDocuments).set(data).where(eq(safetyDocuments.id, id)).returning()
    if (!doc) throw new AppError('Safety document not found', 404)
    return doc
  },

  async getExpiringDocuments() {
    const in30Days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    const now = new Date()
    return db
      .select()
      .from(safetyDocuments)
      .where(and(
        eq(safetyDocuments.isActive, true),
        lte(safetyDocuments.validUntil, in30Days),
        gte(safetyDocuments.validUntil, now)
      ))
  },
}
