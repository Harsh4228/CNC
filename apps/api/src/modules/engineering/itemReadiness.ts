// "Make this part ready": the steps an item goes through before it can be quoted and made, in order, each done
// when its data exists — the same rules as the release check (master/itemRelease) and the NC workflow. Shown as a
// stepper at the top of the item page; nothing is stored.
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, itemRoutings, routingOperations, operations, drawingDimensions, ncPrograms, ncProgramVersions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { findPrimaryRevision } from './drawingLinks'
import { instructionStatesForSteps } from './workInstructions'
import { openQueryCount } from './drawingQueries'
import { controlDocRequired } from './controlDocuments'

export type ReadinessTab = 'drawings' | 'details' | 'dimensions' | 'routing'
export interface ReadinessStep {
  key: string
  label: string
  done: boolean
  /** Not needed for release (NC programs: only CNC steps need one) */
  optional?: boolean
  /** One line: what is there / what is missing */
  detail: string
  /** What to do next, when not done */
  todo: string | null
  tab: ReadinessTab
}
export interface StepNc {
  sequence: number; name: string; state: 'NONE' | 'DRAFT' | 'PROVEN' | 'RELEASED'
  /** The step's work instruction (steps run without an NC program) */
  instruction: 'NONE' | 'DRAFT' | 'REVIEWED' | 'RELEASED'
}

export async function itemReadiness(itemId: string): Promise<{ steps: ReadinessStep[]; nc: StepNc[]; released: boolean }> {
  const [item] = await db.select({
    status: items.status, startFrom: items.startFrom, rawMaterialId: items.rawMaterialId, stockWeightKg: items.stockWeightKg,
    boughtPricePerPiece: items.boughtPricePerPiece, weightKg: items.weightKg, hsnCode: items.hsnCode,
  }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)

  const primary = await findPrimaryRevision(db, itemId)
  const [dimTotal, dimOpen] = primary
    ? await Promise.all([
      db.select({ n: count() }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, primary.id)),
      db.select({ n: count() }).from(drawingDimensions).where(and(eq(drawingDimensions.revisionId, primary.id), isNull(drawingDimensions.verifiedAt))),
    ])
    : [[{ n: 0 }], [{ n: 0 }]]
  const dims = Number(dimTotal[0]?.n ?? 0), unverified = Number(dimOpen[0]?.n ?? 0)

  const [routing] = await db.select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
    .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).orderBy(desc(itemRoutings.createdAt)).limit(1)
  const steps = routing
    ? await db.select({ id: routingOperations.id, sequence: routingOperations.sequence, workType: routingOperations.workType, isExternal: routingOperations.isExternal, name: operations.name })
      .from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.routingId, routing.id)).orderBy(asc(routingOperations.sequence))
    : []
  const machining = steps.filter(s => !s.isExternal && (s.workType ?? 'MACHINE') === 'MACHINE')

  // NC state of each machining step: its best version (released > proven > draft)
  const versions = machining.length
    ? await db.select({ opId: ncPrograms.routingOperationId, status: ncProgramVersions.status })
      .from(ncPrograms).innerJoin(ncProgramVersions, eq(ncProgramVersions.ncProgramId, ncPrograms.id))
      .where(inArray(ncPrograms.routingOperationId, machining.map(m => m.id)))
    : []
  const instructions = await instructionStatesForSteps(db, machining.map(m => m.id))
  const rank = { NONE: 0, DRAFT: 1, PROVEN: 2, RELEASED: 3 } as const
  const nc: StepNc[] = machining.map(m => {
    let state: StepNc['state'] = 'NONE'
    for (const v of versions) if (v.opId === m.id && v.status in rank && rank[v.status as keyof typeof rank] > rank[state]) state = v.status as StepNc['state']
    return { sequence: m.sequence, name: m.name ?? 'Operation', state, instruction: instructions.get(m.id) ?? 'NONE' }
  })
  const controlled = (s: StepNc) => s.state === 'RELEASED' || s.instruction === 'RELEASED'
  const [queries, docRequired] = await Promise.all([primary ? openQueryCount(db, primary.id) : 0, controlDocRequired()])

  // BOUGHT = casting / blank bought per piece (its price), CUSTOMER = job work on the customer's material (no price),
  // BAR (or not set) = cut from bar in-house (the raw material)
  const casting = item.startFrom === 'BOUGHT'
  const materialOk = item.startFrom === 'BOUGHT' ? !!item.boughtPricePerPiece : item.startFrom === 'CUSTOMER' ? true : !!item.rawMaterialId
  const detailsOk = materialOk && !!item.stockWeightKg && !!item.weightKg

  const list: ReadinessStep[] = [
    {
      key: 'drawing', label: 'Drawing & files', tab: 'drawings', done: !!primary?.filePath,
      detail: primary ? `${primary.drawingNo} Rev ${primary.revision}${primary.modelFilePath ? ' · 3D model' : ''}` : 'No drawing yet',
      todo: primary?.filePath ? null : 'Upload the customer drawing (and the 3D model if you have it)',
    },
    {
      key: 'details', label: 'Item details', tab: 'details', done: detailsOk,
      detail: detailsOk ? `Input ${item.stockWeightKg} kg · finish ${item.weightKg} kg` : 'Material and weights missing',
      todo: detailsOk ? null : casting
        ? 'Enter the casting price per piece, its weight and the finish weight — quotes charge material from them'
        : 'Pick the raw material and enter the input (cut) weight and finish weight — quotes charge material from them',
    },
    {
      key: 'dimensions', label: 'Dimensions', tab: 'dimensions', done: dims > 0 && unverified === 0,
      detail: dims ? `${dims - unverified} of ${dims} verified` : 'No dimensions yet',
      todo: !dims ? 'Read them from the drawing with AI, import from Excel or add them by hand'
        : unverified ? `Check ${unverified} dimension${unverified === 1 ? '' : 's'} against the drawing and press Verify` : null,
    },
    {
      key: 'approve-drawing', label: 'Approve drawing', tab: 'drawings', done: !!primary?.approvedAt,
      detail: primary?.approvedAt ? `Rev ${primary.revision} approved` : 'Not approved',
      todo: primary?.approvedAt ? null : 'Approve the drawing revision (needs every dimension verified)',
    },
    {
      key: 'routing', label: 'Routing', tab: 'routing', done: steps.length > 0 && !routing?.needsReview,
      detail: steps.length ? `${steps.length} step${steps.length === 1 ? '' : 's'}${routing?.needsReview ? ' · drawing changed' : ''}` : 'No steps yet',
      todo: !steps.length ? 'Add the operations — by hand, copied from a similar part, or planned by AI'
        : routing?.needsReview ? 'The drawing changed: review the steps and press Mark reviewed' : null,
    },
    {
      key: 'approve-routing', label: 'Approve routing', tab: 'routing', done: !!routing?.approvedAt && !routing.needsReview,
      detail: routing?.approvedAt ? 'Approved' : 'Not approved',
      todo: routing?.approvedAt && !routing.needsReview ? null
        : queries ? `Answer the ${queries} open customer ${queries === 1 ? 'query' : 'queries'} on the Drawings tab, then approve the routing`
          : 'Approve the routing',
    },
    {
      key: 'nc', label: 'Programs & work instructions', tab: 'routing', optional: !docRequired,
      done: nc.length > 0 && nc.every(controlled),
      detail: nc.length
        ? nc.map(s => `Op ${s.sequence} ${s.instruction === 'RELEASED' && s.state !== 'RELEASED' ? 'work instruction released'
          : s.state === 'NONE' ? (s.instruction === 'NONE' ? 'no program' : `work instruction ${s.instruction.toLowerCase()}`) : `program ${s.state.toLowerCase()}`}`).join(' · ')
        : 'No machining steps',
      todo: nc.some(s => !controlled(s))
        ? 'Open each machining step → Setup & NC program (CNC) or Work instruction (conventional machine), and release it' : null,
    },
    {
      key: 'released', label: 'Released', tab: 'details', done: item.status === 'RELEASED',
      detail: item.status === 'RELEASED' ? 'Can be quoted and made' : 'Draft',
      todo: item.status === 'RELEASED' ? null : 'Release the item on its Details tab (after drawing and routing are approved)',
    },
  ]
  return { steps: list, nc, released: item.status === 'RELEASED' }
}
