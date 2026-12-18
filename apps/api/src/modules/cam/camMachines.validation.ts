import { z } from 'zod'
import { bool, optText, reqText, uuidParams } from '@/utils/validation'
import { PROBE_KINDS } from './probing'
import { ROUTINE_CONTROLS, ROUTINE_KINDS } from './probeRoutine'
import { kinematicsBodySchema } from './kinematics'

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
  kinematics: kinematicsBodySchema,
}
export const createMachineSchema = z.object({ ...base, kinematics: base.kinematics.optional() })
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

const num = (min = -100000, max = 100000) => z.coerce.number().min(min).max(max)
const sign = z.union([z.literal(1), z.literal(-1)])
const varText = z.string().trim().max(10).optional()
const typed = z.array(z.string().max(200)).max(6).optional()

/** A generated probing routine (Fanuc and Haas only). Per-kind needs are checked by the generator, with plain messages */
export const probeRoutineSchema = z.object({
  control: z.enum(ROUTINE_CONTROLS), kind: z.enum(ROUTINE_KINDS), mode: z.enum(['SET', 'CHECK']).optional(),
  safeZ: num(-1000, 5000), approach: num(0, 1000), positioningFeed: num(0, 100000), probeFeed: num(0, 100000), overTravel: num(0, 1000), ballRadius: num(0, 100), tolerance: num(0, 100),
  x: num().optional(), y: num().optional(), z: num().optional(), depth: num().optional(),
  dir: sign.optional(), dirX: sign.optional(), dirY: sign.optional(), lateral: num(0, 1000).optional(),
  d: num(0, 100000).optional(), width: num(0, 100000).optional(), length: num(0, 100000).optional(), axis: z.enum(['X', 'Y']).optional(),
  offsetX: varText, offsetY: varText, offsetZ: varText,
  probeToolNo: z.coerce.number().int().min(1).max(999).optional(), probeOn: typed, probeOff: typed,
  lengthMin: num(0, 10000).optional(), lengthMax: num(0, 10000).optional(), diaMin: num(0, 10000).optional(), diaMax: num(0, 10000).optional(),
  lengthOffsetNo: z.coerce.number().int().min(1).max(999).optional(), touchZ: num().optional(), store: z.enum(['DIAMETER', 'RADIUS']).optional(),
  scratchStart: z.coerce.number().int().min(0).max(999).optional(),
  /** The program text to put the routine in (left out: only the lines are returned) */
  code: z.string().max(2_000_000).optional(),
})

/** The points of a multi-axis path with their rotary angles, to be written as a machine program if the gate allows it */
export const releaseSchema = z.object({
  label: z.string().trim().min(1).max(80),
  feed: z.coerce.number().min(1).max(100000),
  points: z.array(z.object({
    x: z.number().min(-100000).max(100000), y: z.number().min(-100000).max(100000), z: z.number().min(-100000).max(100000),
    a: z.number().min(-100000).max(100000), c: z.number().min(-100000).max(100000), rapid: z.boolean().optional(),
  })).min(2).max(100000),
})
