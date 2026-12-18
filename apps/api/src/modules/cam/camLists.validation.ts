import { z } from 'zod'
import { bool, optText, reqText, uuid, uuidParams } from '@/utils/validation'
import { latheHandSchema, manualSchema } from './cam.validation'

export const idParams = uuidParams('id')

const meta = {
  name: reqText(150),
  notes: optText(2000),
  isTemplate: bool.optional(),
  family: z.string().trim().max(100).optional().transform(v => v || null),
  itemCategory: z.string().trim().max(100).optional().transform(v => v || null),
}
// On an update a field left out stays as it is; an empty one clears it
const keep = z.string().trim().max(100).optional().transform(v => (v === undefined ? undefined : v || null))

/** The payload is the same body the code maker takes, so a saved list can always be sent back to it */
export const createListSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('VMC'), revId: uuid, payload: manualSchema, ...meta }),
  z.object({ kind: z.literal('LATHE'), revId: uuid, payload: latheHandSchema, ...meta }),
]).superRefine((v, ctx) => {
  if (v.isTemplate && !v.family) ctx.addIssue({ code: 'custom', path: ['family'], message: 'Give the part family a template belongs to' })
})

export const updateListSchema = z.object({
  name: meta.name.optional(),
  notes: optText(2000),
  isTemplate: bool.optional(),
  family: keep,
  itemCategory: keep,
  /** Checked against the list's own kind in the service */
  payload: z.unknown().optional(),
})

export const listsQuery = z.object({ revId: uuid })
export const templatesQuery = z.object({
  family: z.string().trim().max(100).optional(),
  itemCategory: z.string().trim().max(100).optional(),
  kind: z.enum(['VMC', 'LATHE']).optional(),
})

export const copySchema = z.object({
  targetRevId: uuid,
  /** Without a name the copy is only shown (preview); with one it is saved on the target model */
  name: reqText(150).optional(),
  position: z.number().min(0).max(5).optional(),
  size: z.number().min(0).max(5).optional(),
})
