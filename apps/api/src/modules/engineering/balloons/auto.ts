// "Auto balloon": put every dimension of a revision on the drawing. Dimensions that have no place yet are located
// first (text layer, else the AI on gridded zoom tiles — see locate.ts), outside the database transaction because
// that can take a while; the balloons are then drawn and numbered in one transaction.
import { asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, drawingRevisions } from '@/db/schema'
import { locateCallouts, type LocateResult } from './locate'
import { hintsFrom, placeBalloons } from './place'

export async function autoPlace(revisionId: string, renumber: boolean) {
  const [rev] = await db.select({ filePath: drawingRevisions.filePath }).from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
  const rows = await db.select({
    dimensionName: drawingDimensions.dimensionName, nominalValue: drawingDimensions.nominalValue, toleranceText: drawingDimensions.toleranceText,
    tableColumn: drawingDimensions.tableColumn, balloonPage: drawingDimensions.balloonPage, anchorX: drawingDimensions.anchorX,
  }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId)).orderBy(asc(drawingDimensions.createdAt))
  const open = rows.filter(r => !r.balloonPage || !r.anchorX).map(r => ({ ...r, calloutAt: null as string | null }))
  let hints: ReturnType<typeof hintsFrom> | undefined
  let located: LocateResult | null = null
  if (open.length && rev?.filePath) {
    located = await locateCallouts(rev.filePath, open)
    console.log(`[balloons] located ${open.length} dimensions:`, JSON.stringify(located))
    hints = hintsFrom(open)
  }
  const placed = await db.transaction(tx => placeBalloons(tx, revisionId, { renumber, snapPrinted: true, circles: true, hints }))
  return { ...placed, located }
}
