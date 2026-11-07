// Drawing dimensions for the quality reports:
//   - itemDrawingDimensions: every dimension of the item's finish drawing — the revision the active routing was
//     built for, else the primary drawing's current revision, else any current part drawing, else the latest
//     revision that has dimensions (casting / 3D model drawings are never used)
//   - stepDimensions: the dimensions linked to one routing step (as the item's Routing tab shows them); when the
//     step is linked on several revisions, the current revision's links win, else the newest revision's
import { and, desc, eq, inArray, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, drawingDimensions, gauges, itemRoutings } from '@/db/schema'

export const dimensionColumns = {
  id: drawingDimensions.id,
  revisionId: drawingDimensions.revisionId,
  balloonNo: drawingDimensions.balloonNo, dimensionName: drawingDimensions.dimensionName, featureDescription: drawingDimensions.featureDescription,
  nominalValue: drawingDimensions.nominalValue, toleranceText: drawingDimensions.toleranceText, upperLimit: drawingDimensions.upperLimit,
  lowerLimit: drawingDimensions.lowerLimit, measuringInstrument: drawingDimensions.measuringInstrument, gaugeCode: gauges.code,
  verifiedAt: drawingDimensions.verifiedAt, routingOperationId: drawingDimensions.routingOperationId,
}
const revisionDims = async (revisionId: string) =>
  (await db.select(dimensionColumns).from(drawingDimensions).leftJoin(gauges, eq(drawingDimensions.gaugeId, gauges.id))
    .where(eq(drawingDimensions.revisionId, revisionId))).sort(balloonOrder)
export type DimensionRow = Awaited<ReturnType<typeof revisionDims>>[number]

export const balloonOrder = (a: { balloonNo: string | null; dimensionName?: string | null }, b: typeof a) => {
  const c = String(a.balloonNo ?? '~').localeCompare(String(b.balloonNo ?? '~'), undefined, { numeric: true })
  return c || String(a.dimensionName ?? '').localeCompare(String(b.dimensionName ?? ''))
}

/** Every dimension of the item's finish drawing, with which drawing / revision they come from */
export async function itemDrawingDimensions(itemId: string) {
  const revs = await db.select({
    revisionId: drawingRevisions.id, revision: drawingRevisions.revision, isCurrent: drawingRevisions.isCurrent, createdAt: drawingRevisions.createdAt,
    drawingNo: drawings.drawingNo, isPrimary: drawings.isPrimary, type: drawings.drawingType,
  }).from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(drawings.itemId, itemId), notInArray(drawings.drawingType, ['CASTING', 'MODEL_3D'])))
    .orderBy(desc(drawingRevisions.createdAt))
  const casting = await db.select({ drawingNo: drawings.drawingNo }).from(drawings)
    .where(and(eq(drawings.itemId, itemId), eq(drawings.drawingType, 'CASTING'))).limit(1)
  const empty = { drawingNo: revs.find(r => r.isPrimary)?.drawingNo ?? null, revision: null as string | null, revisionId: null as string | null, dieNo: casting[0]?.drawingNo ?? null, dims: [] as DimensionRow[] }
  if (!revs.length) return empty

  const counts = await db.select({ revisionId: drawingDimensions.revisionId }).from(drawingDimensions)
    .where(inArray(drawingDimensions.revisionId, revs.map(r => r.revisionId)))
  const has = (id: string | null | undefined) => !!id && counts.some(c => c.revisionId === id)
  const [routing] = await db.select({ revisionId: itemRoutings.drawingRevisionId }).from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)

  const pick = revs.find(r => r.revisionId === routing?.revisionId && has(r.revisionId))
    ?? revs.find(r => r.isPrimary && r.isCurrent && has(r.revisionId))
    ?? revs.find(r => r.isCurrent && r.type === 'PART' && has(r.revisionId))
    ?? revs.find(r => has(r.revisionId))
    ?? revs.find(r => r.isPrimary && r.isCurrent)
    ?? null
  if (!pick) return empty
  const dims = has(pick.revisionId) ? await revisionDims(pick.revisionId) : []
  return { drawingNo: pick.drawingNo, revision: pick.revision, revisionId: pick.revisionId, dieNo: empty.dieNo, dims }
}

/** The dimensions linked to one routing step */
export async function stepDimensions(stepId: string) {
  const rows = await db.select({ ...dimensionColumns, isCurrent: drawingRevisions.isCurrent, revCreatedAt: drawingRevisions.createdAt })
    .from(drawingDimensions)
    .innerJoin(drawingRevisions, eq(drawingDimensions.revisionId, drawingRevisions.id))
    .leftJoin(gauges, eq(drawingDimensions.gaugeId, gauges.id))
    .where(eq(drawingDimensions.routingOperationId, stepId))
  if (!rows.length) return []
  const current = rows.filter(r => r.isCurrent)
  const newest = rows.reduce((a, b) => (b.revCreatedAt > a.revCreatedAt ? b : a)).revisionId
  return (current.length ? current : rows.filter(r => r.revisionId === newest)).sort(balloonOrder)
}

/** Does any step of the routing have a dimension linked? */
export async function routingHasLinks(stepIds: string[]) {
  if (!stepIds.length) return false
  const [r] = await db.select({ id: drawingDimensions.id }).from(drawingDimensions)
    .where(inArray(drawingDimensions.routingOperationId, stepIds)).limit(1)
  return !!r
}
