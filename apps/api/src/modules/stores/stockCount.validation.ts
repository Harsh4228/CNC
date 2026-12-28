// Stores → Stock overview, reorder levels and physical stock count: request validation.
import { z } from 'zod'
import { uuid, optText } from '@/utils/validation'
import { COUNT_SCOPES } from './stockCount'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
/** A quantity that may be left empty (null) */
const optQty = z.preprocess((v) => (isBlank(v) ? null : v), z.coerce.number().min(0).max(1_000_000_000).nullable())

export const createCountBody = z.object({ scope: z.enum(COUNT_SCOPES), notes: optText(500) })
export const saveCountBody = z.object({
  lines: z.array(z.object({ id: uuid, countedQty: optQty, note: optText(200) })).min(1).max(500),
})
export const reorderBody = z.object({
  kind: z.enum(['ITEM', 'MATERIAL']),
  id: uuid,
  reorderLevel: optQty,
  reorderQty: optQty,
})
export type CreateCountBody = z.infer<typeof createCountBody>
export type SaveCountBody = z.infer<typeof saveCountBody>
export type ReorderBody = z.infer<typeof reorderBody>
