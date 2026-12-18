import { z } from 'zod'
import { bool, optText, reqText, uuidParams } from '@/utils/validation'
import { FIXTURE_KINDS } from './reference'

const blank = (v: unknown) => v === '' || v === null || v === undefined
const num = (max: number) => z.preprocess(v => (blank(v) ? null : Number(v)), z.number().min(0).max(max).nullable())

export const idParams = uuidParams('id')

export const fixtureListQuery = z.object({
  search: z.string().trim().max(100).optional(),
  kind: z.enum(FIXTURE_KINDS as [string, ...string[]]).optional(),
  includeInactive: bool.optional(),
})

const sizeFields = {
  outerDiaMm: num(3000), lengthMm: num(3000), boreMm: num(1000), jawHeightMm: num(1000), jawWidthMm: num(1000),
  openingMm: num(2000), bodyHeightMm: num(1000), gaugeLengthMm: num(1000), flangeDiaMm: num(1000),
  maxRpm: z.preprocess(v => (blank(v) ? null : Number(v)), z.number().int().min(10).max(200000).nullable()),
  taper: optText(60), notes: optText(2000),
}

const base = { measured: z.boolean().optional(), name: reqText(150), kind: z.enum(FIXTURE_KINDS as [string, ...string[]]), maker: optText(80), ...sizeFields }

/** Typed in, or copied from a reference preset (then only the name may be given; the preset's numbers are used) */
export const createFixtureSchema = z.union([
  z.object({ fromReference: z.string().trim().min(1).max(60), name: reqText(150).optional() }),
  z.object(base),
])
export const updateFixtureSchema = z.object({ ...base, isActive: z.boolean().optional() }).partial()
