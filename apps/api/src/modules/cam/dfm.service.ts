// The manufacturability report of one model: reads the model and the drawing's dimensions, changes nothing.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions } from '@/db/schema'
import { findPrimaryRevision } from '../engineering/drawingLinks'
import { readModel } from './cam.service'
import { dfmReport, parseRa, type DfmDimension } from './dfm'
import { findFeatures } from './features'

const num = (s: string | null | undefined) => { const v = Number.parseFloat((s ?? '').replace(',', '.')); return Number.isFinite(v) ? v : null }

export async function modelDfm(revId: string) {
  const { model, solid, explain } = await readModel(revId)
  const part = explain(() => findFeatures(solid))
  const rev = model.itemId ? await findPrimaryRevision(db, model.itemId) : null
  const dims: DfmDimension[] = !rev ? [] : (await db.select({
    balloonNo: drawingDimensions.balloonNo, name: drawingDimensions.dimensionName, type: drawingDimensions.dimensionType,
    nominal: drawingDimensions.nominalValue, upper: drawingDimensions.upperLimit, lower: drawingDimensions.lowerLimit,
    fitClass: drawingDimensions.fitClass, ra: drawingDimensions.surfaceFinishRa,
  }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, rev.id)))
    .map(d => ({ ...d, nominal: num(d.nominal), upper: num(d.upper), lower: num(d.lower), ra: parseRa(d.ra) }))
  return { ...dfmReport(part, dims), drawing: rev ? `${rev.drawingNo} rev ${rev.revision}` : null, turned: part.turned }
}
