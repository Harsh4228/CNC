import { z } from 'zod'
import { bool, optText, reqText, uuid, uuidParams } from '@/utils/validation'
import { cuttingRowSchema, MATERIAL_GROUPS, TOOL_KINDS } from './toolLibrary'

const blank = (v: unknown) => v === '' || v === null || v === undefined
/** Optional number: blank = not set */
const num = (min: number, max: number) =>
  z.preprocess(v => (blank(v) ? null : Number(v)), z.number().min(min).max(max).nullable())
const whole = (min: number, max: number) =>
  z.preprocess(v => (blank(v) ? null : Number(v)), z.number().int().min(min).max(max).nullable())

export const idParams = uuidParams('id')

export const toolListQuery = z.object({
  search: z.string().trim().max(100).optional(),
  kind: z.enum(TOOL_KINDS).optional(),
  /** Several kinds, comma separated, for the By-hand picker */
  kinds: z.string().max(200).optional().transform(v => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(TOOL_KINDS)).max(11).optional()),
  includeInactive: bool.optional(),
})

export const masterToolQuery = z.object({ search: z.string().trim().max(100).optional() })

const specFields = {
  kind: z.enum(TOOL_KINDS),
  diameterMm: num(0.01, 2000),
  flutes: whole(1, 100),
  cornerRadiusMm: num(0, 100),
  tipDiameterMm: num(0, 2000),
  stickOutMm: num(0.1, 2000),
  /** T-slot and dovetail cutters (undercut.ts): neck diameter, cutting head height, neck length above the head, dovetail flank angle */
  neckDiameterMm: num(0.1, 500),
  headThicknessMm: num(0.1, 200),
  neckLengthMm: num(0.1, 500),
  flankAngleDeg: num(1, 80),
  holderId: z.preprocess(v => (blank(v) ? null : v), uuid.nullable()),
  lifeMinutes: whole(1, 100000),
  toolNumber: whole(1, 9999),
  offsetNumber: whole(1, 9999),
  cuttingData: z.array(cuttingRowSchema).max(MATERIAL_GROUPS.length).default([])
    .refine(rows => new Set(rows.map(r => r.group)).size === rows.length, 'One line per material group'),
  notes: optText(2000),
}

export const createToolSchema = z.object({ toolId: uuid, ...specFields })
export const updateToolSchema = z.object({ ...specFields, isActive: z.boolean().optional() }).partial()

const holderFields = {
  name: reqText(150),
  holderType: optText(60),
  gaugeLengthMm: num(0, 1000),
  diameterMm: num(0, 500),
  maxRpm: whole(100, 200000),
  notes: optText(2000),
}
export const createHolderSchema = z.object(holderFields)
export const updateHolderSchema = z.object({ ...holderFields, isActive: z.boolean().optional() }).partial()

export const suggestSchema = z.object({
  materialGroup: z.enum(MATERIAL_GROUPS),
  deepestCutMm: num(0, 5000).optional(),
  featureMm: num(0, 5000).optional(),
  featureKind: z.enum(['HOLE', 'POCKET']).optional(),
  partDiameterMm: num(0, 5000).optional(),
  machineMaxRpm: whole(100, 200000).optional(),
})
export type SuggestInput = z.infer<typeof suggestSchema>
