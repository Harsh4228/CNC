import { z } from 'zod'
import { uuid, optUuid } from '@/utils/validation'

const optText = (max: number) => z.preprocess(v => (v === '' || v === undefined ? null : v), z.string().trim().max(max).nullable().optional())

export const planBarCutQuery = z.object({
  woId: optUuid, itemId: optUuid, materialId: optUuid,
}).refine(q => q.woId || q.itemId, { message: 'Choose the batch or the item' })

export const createBarCutSchema = z.object({
  lotId: uuid,
  woId: optUuid,
  itemId: optUuid,
  groups: z.array(z.object({
    bars: z.coerce.number().int('Whole bars only').min(1).max(10000),
    piecesPerBar: z.coerce.number().int('Whole pieces only').min(0).max(100000),
    decision: z.enum(['REUSE', 'SCRAP']),
  })).min(1, 'Say how many bars were cut').max(50),
  differenceReason: optText(300),
  place: optText(100),
  machineId: optUuid,
  notes: optText(1000),
}).refine(b => b.woId || b.itemId, { path: ['woId'], message: 'Choose the batch or the item' })

export const barCutListQuery = z.object({
  woId: optUuid, materialId: optUuid,
  from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
})
