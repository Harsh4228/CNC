import { z } from 'zod'
import { bool, optText, reqText, uuidParams } from '@/utils/validation'
import { PROBE_KINDS } from './probing'

export const idParams = uuidParams('id')
export const machineListQuery = z.object({ includeInactive: bool.optional() })

const CONTROLS = ['FANUC', 'SIEMENS', 'HAAS', 'MITSUBISHI', 'HEIDENHAIN_ISO'] as const
const pos = (min: number, max: number) => z.coerce.number().min(min).max(max)
const base = {
  name: reqText(150),
  control: z.enum(CONTROLS),
  travelX: pos(1, 20000), travelY: pos(1, 20000), travelZ: pos(1, 20000),
  coordSign: z.enum(['NEGATIVE', 'POSITIVE']),
  maxRpm: z.coerce.number().int().min(10).max(200000),
  maxFeed: z.coerce.number().int().min(10).max(100000),
  rapidRate: z.coerce.number().int().min(100).max(200000),
  toolChangeSec: pos(0, 600),
  toolPockets: z.coerce.number().int().min(1).max(500),
  rotary: z.enum(['NONE', 'A', 'B', 'AB']),
  machineType: z.preprocess(v => (v === '' || v === undefined ? null : v), z.string().trim().max(30).nullable()),
  notes: optText(2000),
}
export const createMachineSchema = z.object(base)
export const updateMachineSchema = z.object({ ...base, isActive: z.boolean().optional() }).partial()

const point = z.object({ x: z.coerce.number().min(-100000).max(100000), y: z.coerce.number().min(-100000).max(100000), z: z.coerce.number().min(-100000).max(100000) })

/** The program texts to review against a machine, and the machine position of the work offset (left out: the travel is not checked) */
export const reviewSchema = z.object({
  programs: z.array(z.object({ label: z.string().trim().max(80), code: z.string().max(2_000_000), safeZ: z.coerce.number().min(0).max(1000).optional() })).min(1).max(20),
  zero: point.optional(),
})

export const probingSchema = z.object({
  code: z.string().min(1).max(2_000_000),
  control: z.enum(CONTROLS),
  templates: z.array(z.object({
    kind: z.enum(PROBE_KINDS),
    lines: z.array(z.string().max(300)).max(40),
    x: z.coerce.number().min(-100000).max(100000).optional(), y: z.coerce.number().min(-100000).max(100000).optional(),
    z: z.coerce.number().min(-100000).max(100000).optional(), d: z.coerce.number().min(0).max(100000).optional(),
  })).min(1).max(6),
})
