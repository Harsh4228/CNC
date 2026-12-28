// Ballooning: any drawing, with or without an item — upload it, balloon it, number and edit the list.
// The rows are the drawing's ordinary dimensions, so a ballooned drawing is ready for Engineering and inspection.
// This module never changes an approved drawing: that stays with Engineering.
import { and, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import { db, inTransaction } from '@/config/database'
import { drawingDimensions, drawingExtractions, drawingRevisions, drawings, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { createDimension, updateDimension } from '../engineering/engineeringFlow'
import { dimensionColumns, balloonOrder } from '../engineering/flow/shared'
import type { tableQueryFor } from '@/utils/tableQuery'
import type { SaveBallooning } from './ballooning.validation'

type TableQuery = ReturnType<typeof tableQueryFor>

export const listColumns = {
  drawingNo: drawings.drawingNo, title: drawings.title, revision: drawingRevisions.revision, createdAt: drawingRevisions.createdAt,
  'item.code': items.code,
}

export async function listDrawings({ search, page = 1, pageSize = 20 }: { search?: string; page?: number; pageSize?: number }, tq: TableQuery) {
  const term = search ? `%${search}%` : null
  const where = tq.whereWith(and(
    ne(drawings.drawingType, 'MODEL_3D'),
    // Only drawings uploaded on the Ballooning page (no item): an item's drawings are ballooned from the item's Dimensions tab
    isNull(drawings.itemId),
    term ? or(ilike(drawings.drawingNo, term), ilike(drawings.title, term)) : undefined,
  ))
  const current = and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true), isNotNull(drawingRevisions.filePath))
  const rows = await db.select({
    id: drawings.id, drawingId: drawings.id, drawingNo: drawings.drawingNo, title: drawings.title, itemCode: items.code, itemName: items.name,
    revId: drawingRevisions.id, revision: drawingRevisions.revision, approvedAt: drawingRevisions.approvedAt, createdAt: drawingRevisions.createdAt,
    balloons: sql<number>`(select count(*)::int from drawing_dimensions d where d.revision_id = ${drawingRevisions.id} and d.balloon_page is not null)`,
    dimensions: sql<number>`(select count(*)::int from drawing_dimensions d where d.revision_id = ${drawingRevisions.id})`,
  }).from(drawings)
    .innerJoin(drawingRevisions, current)
    .leftJoin(items, eq(drawings.itemId, items.id))
    .where(where).orderBy(...tq.orderBy(desc(drawingRevisions.createdAt))).limit(pageSize).offset((page - 1) * pageSize)
  const [{ total }] = await db.select({ total: count() }).from(drawings)
    .innerJoin(drawingRevisions, current).leftJoin(items, eq(drawings.itemId, items.id)).where(where)
  return { items: rows, total: Number(total), page, pageSize }
}

const findRevision = async (revId: string) => {
  const [rev] = await db.select({
    revId: drawingRevisions.id, revision: drawingRevisions.revision, approvedAt: drawingRevisions.approvedAt,
    drawingId: drawings.id, drawingNo: drawings.drawingNo, title: drawings.title, itemCode: items.code, itemId: drawings.itemId,
  }).from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .leftJoin(items, eq(drawings.itemId, items.id)).where(eq(drawingRevisions.id, revId)).limit(1)
  if (!rev) throw new AppError('Drawing not found', 404)
  return rev
}

export async function assertOpen(revId: string) {
  if ((await findRevision(revId)).approvedAt) {
    throw new AppError('This drawing is approved. Change it from Engineering, or upload it again as a new drawing.', 409)
  }
}

export async function openDrawing(revId: string) {
  const drawing = await findRevision(revId)
  const dimensions = await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revId))
  // What the reading found on the title block: lets an item made from this drawing start with its name, material…
  const [x] = await db.select({
    title: drawingExtractions.drawingTitle, drawingNo: drawingExtractions.drawingNo, material: drawingExtractions.material,
    company: drawingExtractions.company, partType: drawingExtractions.partType, description: drawingExtractions.partDescription,
    issueNo: drawingExtractions.issueNo,
  }).from(drawingExtractions).where(eq(drawingExtractions.revisionId, revId)).limit(1)
  return { drawing, dimensions: dimensions.sort(balloonOrder), reading: x ?? null }
}

const VALUES = ['dimensionName', 'dimensionType', 'nominalValue', 'tolerancePlus', 'toleranceMinus'] as const
const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim()

export async function saveDrawing(revId: string, batch: SaveBallooning, userId: string) {
  // All or nothing: a half-saved list would be saved twice on the next try
  await inTransaction(() => writeDrawing(revId, batch, userId))
  return openDrawing(revId)
}

async function writeDrawing(revId: string, batch: SaveBallooning, userId: string) {
  await assertOpen(revId)
  const stored = await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revId))
  const byId = new Map(stored.map(d => [d.id, d]))
  const touched = [...batch.deletes, ...batch.rows.flatMap(r => r.id ? [r.id] : [])]
  if (touched.some(id => !byId.has(id))) throw new AppError('This drawing was changed by someone else — reload and try again', 409)

  if (batch.deletes.length) {
    await db.delete(drawingDimensions).where(and(eq(drawingDimensions.revisionId, revId), inArray(drawingDimensions.id, batch.deletes)))
  }

  const ids: (string | null)[] = []
  for (const row of batch.rows) {
    const name = row.dimensionName || `Balloon ${row.balloonNo ?? ''}`.trim()
    const before = row.id ? byId.get(row.id)! : null
    if (!before) {
      const made = await createDimension(revId, { dimensionName: name, dimensionType: row.dimensionType, nominalValue: row.nominalValue }, userId)
      if (row.tolerancePlus || row.toleranceMinus) {
        await updateDimension(made.id, { tolerancePlus: row.tolerancePlus, toleranceMinus: row.toleranceMinus }, userId)
      }
      ids.push(made.id)
      continue
    }
    const next = { ...row, dimensionName: name }
    const changed = Object.fromEntries(VALUES.filter(k => !same(next[k], before[k])).map(k => [k, next[k] || null]))
    if (Object.keys(changed).length) await updateDimension(before.id, changed, userId)
    ids.push(before.id)
  }

  // Numbers and places exactly as on the screen (moving a balloon is not a check of its value)
  for (const [i, row] of batch.rows.entries()) {
    const at = row.page && row.x != null && row.y != null
      ? { balloonPage: row.page, balloonX: row.x.toFixed(5), balloonY: row.y.toFixed(5) }
      : {}
    await db.update(drawingDimensions).set({
      balloonNo: row.balloonNo || null, ...at,
      ...(row.balloonColor !== undefined ? { balloonColor: row.balloonColor } : {}),
      ...(row.balloonSize !== undefined ? { balloonSize: row.balloonSize } : {}),
      ...(row.markW !== undefined ? { markW: row.markW?.toFixed(5) ?? null } : {}),
      ...(row.markH !== undefined ? { markH: row.markH?.toFixed(5) ?? null } : {}),
      ...(row.anchorX != null && row.anchorY != null
        ? { anchorX: row.anchorX.toFixed(5), anchorY: row.anchorY.toFixed(5) }
        : 'balloonX' in at ? { anchorX: sql`coalesce(${drawingDimensions.anchorX}, ${at.balloonX})`, anchorY: sql`coalesce(${drawingDimensions.anchorY}, ${at.balloonY})` } : {}),
    }).where(eq(drawingDimensions.id, ids[i]!))
  }
}
