import { z } from 'zod'
import { optText, reqText, uuidParams } from '@/utils/validation'
import { PROVE_RESULTS, PROVE_STEP_KEYS } from './ncProveOut.logic'

export const revIdParams = uuidParams('revId')

const measurement = z.object({
  feature: reqText(120), nominal: reqText(30), measured: reqText(30),
  unit: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(10).nullable().optional()),
})

export const addProveOutSchema = z.object({
  step: z.enum(PROVE_STEP_KEYS),
  result: z.enum(PROVE_RESULTS),
  note: optText(2000),
  doneByName: optText(100),
  doneAt: z.preprocess(v => (v === '' || v == null ? undefined : v), z.coerce.date().optional()),
  measurements: z.array(measurement).max(60).optional(),
}).superRefine((v, ctx) => {
  if (v.result !== 'PASS' && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Write what happened' })
  if (v.measurements?.length && v.step !== 'FIRST_PART') ctx.addIssue({ code: 'custom', path: ['measurements'], message: 'Measured values belong to the first-part step' })
})

export const compareProgramsSchema = z.object({
  theirs: z.string().min(1, 'Paste or upload the shop program').max(600_000),
  theirsName: optText(150),
})
