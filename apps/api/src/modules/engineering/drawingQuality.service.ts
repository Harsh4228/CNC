// Keeping drawing data trustworthy:
//  - dimensions read by AI / text / Excel are suggestions until a person verifies them; approving a drawing
//    revision and planning the routing need every row verified
//  - the item master is never changed silently by a drawing: only the PRIMARY drawing's reading is compared with
//    the item, and the user picks per field what to take over ("Drawing vs Item" review)
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, drawingDimensions, drawingExtractions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { findPrimaryRevision, type Db } from './drawingLinks'
import { checkDimensions } from './dimensionChecks'

/** Item fields a drawing can propose (key → label). */
export const DRAWING_ITEM_FIELDS = {
  materialSpec: 'Material',
  weightKg: 'Weight (kg)',
  description: 'Description',
  name: 'Name (drawing title)',
  customerPartNo: 'Customer part no.',
} as const
export type DrawingItemField = keyof typeof DRAWING_ITEM_FIELDS

export interface DrawingConflict {
  field: DrawingItemField
  label: string
  itemValue: string | null
  drawingValue: string
  /** MISSING = item has no value yet; DIFFERENT = both set and they disagree */
  kind: 'MISSING' | 'DIFFERENT'
}

const norm = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim().replace(/\s+/g, ' ').toLowerCase()
const asText = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim())

/** Values the primary drawing's reading proposes for the item. */
const proposedValues = async (itemId: string) => {
  const primary = await findPrimaryRevision(db, itemId)
  if (!primary) return { primary: null, values: null }
  const [ext] = await db.select({
    material: drawingExtractions.material, partDescription: drawingExtractions.partDescription,
    drawingTitle: drawingExtractions.drawingTitle, itemCode: drawingExtractions.itemCode, rawResult: drawingExtractions.rawResult,
  }).from(drawingExtractions).where(eq(drawingExtractions.revisionId, primary.id)).limit(1)
  if (!ext) return { primary, values: null }
  const raw = (ext.rawResult ?? {}) as { part?: { estimatedWeightKg?: number | null }; titleBlock?: { partNumber?: string | null } }
  const weight = raw.part?.estimatedWeightKg
  const values: Record<DrawingItemField, string | null> = {
    materialSpec: asText(ext.material),
    weightKg: weight && Number.isFinite(weight) && weight > 0 ? weight.toFixed(3) : null,
    description: asText(ext.partDescription),
    name: asText(ext.drawingTitle),
    customerPartNo: asText(ext.itemCode ?? raw.titleBlock?.partNumber),
  }
  return { primary, values }
}

export const drawingQualityService = {
  /** Where the primary drawing's reading disagrees with (or would fill) the item. Secondary drawings never count. */
  getDrawingConflicts: async (itemId: string) => {
    const [item] = await db.select({
      materialSpec: items.materialSpec, weightKg: items.weightKg, description: items.description,
      name: items.name, customerPartNo: items.customerPartNo,
    }).from(items).where(eq(items.id, itemId)).limit(1)
    if (!item) throw new AppError('Item not found', 404)
    const { primary, values } = await proposedValues(itemId)
    const conflicts: DrawingConflict[] = []
    if (values) {
      for (const field of Object.keys(DRAWING_ITEM_FIELDS) as DrawingItemField[]) {
        const drawingValue = values[field]
        if (!drawingValue) continue
        const itemValue = asText(item[field])
        const same = field === 'weightKg'
          ? itemValue !== null && Math.abs(Number(itemValue) - Number(drawingValue)) < 0.0005
          : norm(itemValue) === norm(drawingValue)
        if (same) continue
        conflicts.push({ field, label: DRAWING_ITEM_FIELDS[field], itemValue, drawingValue, kind: itemValue ? 'DIFFERENT' : 'MISSING' })
      }
    }
    const result = {
      drawing: primary ? { revisionId: primary.id, drawingNo: primary.drawingNo, revision: primary.revision } : null,
      hasReading: !!values,
      conflicts,
    }
    return result
  },

  /** Takes the chosen fields from the primary drawing's reading onto the item. */
  applyDrawingFields: async (itemId: string, fields: DrawingItemField[]) => {
    const { values } = await proposedValues(itemId)
    if (!values) throw new AppError('The primary drawing has not been read yet', 422)
    const update: Partial<typeof items.$inferInsert> = {}
    for (const field of fields) {
      const v = values[field]
      if (!v) continue
      if (field === 'name') update.name = v.slice(0, 255)
      else if (field === 'materialSpec') update.materialSpec = v.slice(0, 255)
      else if (field === 'customerPartNo') update.customerPartNo = v.slice(0, 100)
      else if (field === 'weightKg') update.weightKg = v
      else update.description = v
    }
    if (!Object.keys(update).length) throw new AppError('Nothing to apply', 400)
    await db.update(items).set(update).where(eq(items.id, itemId))
    return drawingQualityService.getDrawingConflicts(itemId)
  },

  /** Marks dimensions as checked by a person (all of the revision's when `ids` is omitted). */
  verifyDimensions: async (revisionId: string, userId: string, ids?: string[]) => {
    const where = and(
      eq(drawingDimensions.revisionId, revisionId),
      isNull(drawingDimensions.verifiedAt),
      ids?.length ? inArray(drawingDimensions.id, ids) : undefined,
    )
    const rows = await db.update(drawingDimensions)
      .set({ verifiedAt: new Date(), verifiedBy: userId, updatedAt: new Date() })
      .where(where)
      .returning({ id: drawingDimensions.id })
    return { verified: rows.length }
  },

  unverifyDimensions: async (revisionId: string, ids: string[]) => {
    const rows = await db.update(drawingDimensions)
      .set({ verifiedAt: null, verifiedBy: null, updatedAt: new Date() })
      .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, ids)))
      .returning({ id: drawingDimensions.id })
    return { unverified: rows.length }
  },
}

/** Size-table drawing: balloons the reading tied only to OTHER sizes than the item's (they are left out on purpose). */
const otherSizeBalloons = (rawResult: unknown, size: string | null) => {
  if (!size) return []
  let raw = rawResult as { dimensions?: { balloonNo?: string | number | null; appliesToSizes?: string[] }[] } | string | null
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { return [] } }
  // '2"', '2 ″' and '2”' are the same size
  const sizeKey = (s: string) => s.replace(/[\s"″”]/g, '').toLowerCase()
  const mine = sizeKey(size)
  const dims = (raw && typeof raw === 'object' ? raw.dimensions : null) ?? []
  const forThis = new Set(dims.filter(d => !d.appliesToSizes?.length || d.appliesToSizes.some(s => sizeKey(s) === mine)).map(d => String(d.balloonNo ?? '')))
  const others = new Set(dims.filter(d => d.balloonNo != null && d.appliesToSizes?.length && !d.appliesToSizes.some(s => sizeKey(s) === mine)).map(d => String(d.balloonNo)))
  // A balloon used for this size somewhere is not 'other size'
  return [...others].filter(b => !forThis.has(b))
}

/** Checks of a revision's dimension list (balloons, tolerances, verification). */
export const revisionChecks = async (tx: Db, revisionId: string) => {
  const [ext] = await tx.select({
    balloonCount: drawingExtractions.balloonCount, isParametric: drawingExtractions.isParametric,
    selectedVariant: drawingExtractions.selectedVariant, rawResult: drawingExtractions.rawResult,
  }).from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  const dims = await tx.select({
    id: drawingDimensions.id, balloonNo: drawingDimensions.balloonNo, nominalValue: drawingDimensions.nominalValue,
    toleranceText: drawingDimensions.toleranceText, fitClass: drawingDimensions.fitClass, limitType: drawingDimensions.limitType,
    upperLimit: drawingDimensions.upperLimit, lowerLimit: drawingDimensions.lowerLimit, gdtSymbol: drawingDimensions.gdtSymbol,
    isCritical: drawingDimensions.isCritical, measuringInstrument: drawingDimensions.measuringInstrument,
    gaugeId: drawingDimensions.gaugeId, verifiedAt: drawingDimensions.verifiedAt,
  }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))
  return checkDimensions(dims, ext?.balloonCount ?? null, ext?.isParametric ? otherSizeBalloons(ext.rawResult, ext.selectedVariant) : [])
}

/** Gate for approving a drawing revision / planning the routing from it: every dimension verified. */
export const assertDimensionsVerified = async (tx: Db, revisionId: string, action: string) => {
  const checks = await revisionChecks(tx, revisionId)
  if (checks.unverified > 0) {
    throw new AppError(`Verify all dimensions before you ${action} (${checks.unverified} of ${checks.total} not verified)`, 422)
  }
  return checks
}
