import { z } from 'zod'
import { listQueryWith, optText, reqText, uuid, uuidParams } from '@/utils/validation'

export const revisionParams = uuidParams('revId')
export const listQuery = listQueryWith({})

/** A new drawing to balloon (multipart, with the file). */
export const uploadSchema = z.object({
  drawingNo: reqText(100),
  title: optText(300),
  revision: z.string().trim().max(20).optional().transform(v => v || 'A'),
})

const fraction = z.number().min(0).max(1).nullable()
// Fractions of the page width. Left out = stays as it is
const mark = z.number().min(0.005).max(0.5).nullable().optional()
const value = z.string().trim().max(50).nullable().default(null)

/** The editor's Save: every row as it is on the screen, and the rows removed. */
export const saveSchema = z.object({
  rows: z.array(z.object({
    id: uuid.optional(),
    balloonNo: z.string().trim().max(10).nullable(),
    page: z.number().int().min(1).max(50).nullable(),
    x: fraction,
    y: fraction,
    // The place on the drawing the balloon points at (a new balloon: where the person clicked)
    anchorX: fraction.optional(),
    anchorY: fraction.optional(),
    // Colour and size of the circle. Left out (a browser still on the previous version) = stays as it is
    balloonColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    balloonSize: z.number().int().min(20).max(300).nullable().optional(),
    markW: mark,
    markH: mark,
    dimensionName: z.string().trim().max(100),
    dimensionType: z.enum(['DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER']),
    nominalValue: value,
    tolerancePlus: value,
    toleranceMinus: value,
  }).strict()).max(600),
  deletes: z.array(uuid).max(600),
}).strict()

export type SaveBallooning = z.infer<typeof saveSchema>
