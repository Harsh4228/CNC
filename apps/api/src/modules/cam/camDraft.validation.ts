// Request shapes for the item's CAM workspace draft (camDraft.service.ts). The by-hand operations inside the draft
// are checked in full by the CAM routes when code is made from them (cam.validation manualSchema); here they only need
// to be a bounded list of objects, so a draft can hold half-finished work.
import { z } from 'zod'
import { emptyQuery } from '../engineering/engineering.validation'
import { optText, optUuid, uuid } from '@/utils/validation'

/** The most a draft may hold (JSON characters): a long hand-made list is far below it */
export const MAX_DRAFT_JSON = 400_000

const draftState = z.object({
  operations: z.array(z.record(z.string().max(60), z.unknown())).max(500).default([]),
  zero: z.record(z.string().max(10), z.unknown()).optional(),
  offset: z.number().min(0).max(999).optional(),
  conventional: z.boolean().optional(),
}).refine(s => JSON.stringify(s).length <= MAX_DRAFT_JSON, 'This draft is too large to keep. Send the finished operations to the routing first.')

export const workspaceDraftSchema = z.object({
  mode: z.enum(['OPEN', 'BLANK']).default('OPEN'),
  revisionId: optUuid,
  step: z.string().trim().max(20).nullish(),
  state: draftState,
  notes: optText(2000),
})
export type WorkspaceDraftInput = z.infer<typeof workspaceDraftSchema>

export const draftParams = z.object({ itemId: uuid })
export { emptyQuery as draftQuery }
