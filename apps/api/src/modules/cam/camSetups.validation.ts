import { z } from 'zod'
import { bool, optText, reqText, uuidParams } from '@/utils/validation'
import { SETUP_KINDS, WORK_OFFSETS } from './setups'

export const idParams = uuidParams('id')
export const setupListQuery = z.object({ setupName: z.string().trim().max(150).optional(), includeInactive: bool.optional() })

const num = (min: number, max: number) => z.coerce.number().min(min).max(max)
const optNum = (min: number, max: number) => z.preprocess(v => (v === '' || v === undefined ? null : v), num(min, max).nullable())
const base = {
  setupName: reqText(150),
  kind: z.enum(SETUP_KINDS),
  machineId: z.preprocess(v => (v === '' || v === undefined ? null : v), z.string().uuid().nullable()),
  positionNo: z.coerce.number().int().min(1).max(50),
  label: reqText(150),
  workOffset: z.enum(WORK_OFFSETS),
  zeroX: optNum(-100000, 100000), zeroY: optNum(-100000, 100000), zeroZ: optNum(-100000, 100000),
  rotaryAxis: z.preprocess(v => (v === '' || v === undefined ? null : v), z.enum(['A', 'B']).nullable()),
  rotaryAngle: optNum(-360, 360),
  notes: optText(2000),
}
const refine = <T extends { zeroX?: number | null; zeroY?: number | null; zeroZ?: number | null; rotaryAxis?: string | null; rotaryAngle?: number | null }>(o: T) => {
  const z = [o.zeroX, o.zeroY, o.zeroZ].map(v => v === null || v === undefined)
  return z.every(Boolean) || z.every(v => !v)
}
const ZERO_MSG = 'Type all three of the work zero machine position (X, Y and Z), or leave all three empty'
export const createPositionSchema = z.object(base).refine(refine, ZERO_MSG)
export const updatePositionSchema = z.object({ ...base, isActive: z.boolean().optional() }).partial()

/** Make the one program: the generated program of each position (by position id) and the dialect it is written in */
export const planSetupSchema = z.object({
  setupName: reqText(150),
  dialect: z.enum(['FANUC', 'SIEMENS', 'HAAS', 'MITSUBISHI', 'HEIDENHAIN_ISO']),
  programNo: z.coerce.number().int().min(1).max(9999).default(1000),
  safeZ: num(0, 1000).default(50),
  programs: z.array(z.object({ positionId: z.string().uuid(), code: z.string().max(2_000_000) })).max(6),
})
