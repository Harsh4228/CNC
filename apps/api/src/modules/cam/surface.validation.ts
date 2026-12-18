import { z } from 'zod'
import { generateSchema } from './cam.validation'

const between = (min: number, max: number) => z.number().min(min).max(max)
const sign = z.union([z.literal(1), z.literal(-1)])
// Lines of the control's own tilted-plane function go into the program word for word: only the characters one needs
const controlLines = z.string().max(300).regex(/^[A-Za-z0-9 .+\-{}#=[\]/*\n]*$/, 'Letters, digits, space and . + - { } # = [ ] / * only').optional()

export const kinematicsSchema = z.object({
  type: z.enum(['TABLE_TABLE', 'HEAD_TABLE']),
  tiltAxis: z.enum(['A', 'B']),
  tiltSign: sign,
  tiltOffset: between(-360, 360),
  turnSign: sign,
  turnOffset: between(-360, 360),
  tiltMin: between(-360, 360),
  tiltMax: between(-360, 360),
  planeOn: controlLines,
  planeOff: controlLines,
}).refine(k => k.tiltMin <= k.tiltMax, 'The tilt travel must run from the smaller angle to the larger')

/** 3+2 positioning: the machine's rotary layout, the milling settings, the tool holder */
export const tiltedSchema = z.object({
  kinematics: kinematicsSchema,
  // Tilted planes are written for Fanuc / Siemens text only (not for the Haas, Mitsubishi or Heidenhain forms)
  mill: generateSchema.shape.mill.extend({ dialect: z.enum(['FANUC', 'SIEMENS']) }),
  holderDia: between(5, 400),
  stickOut: between(10, 600),
  firstWorkOffset: z.number().int().min(55).max(59),
})
export type TiltedInput = z.infer<typeof tiltedSchema>

/** 3D roughing by Z-level */
export const roughingSchema = z.object({
  dialect: z.enum(['FANUC', 'SIEMENS']),
  workOffset: z.number().int().min(54).max(59).optional(),
  programNo: z.number().int().min(1).max(9990),
  tool: z.object({
    toolNo: z.number().int().min(1).max(99),
    dia: between(1, 100),
    cornerRadius: between(0, 50),
    stickOut: between(5, 400),
    holderDia: between(5, 400).optional(),
  }),
  stepDown: between(0.1, 20),
  stepOver: between(0.1, 0.8),
  radialAllowance: between(0, 5),
  axialAllowance: between(0, 5),
  stockMargin: between(0, 100),
  safeZ: between(5, 500),
  cuttingSpeed: between(10, 500),
  feedPerTooth: between(0.005, 0.5),
  flutes: z.number().int().min(2).max(8),
  rpm: z.number().int().min(10).max(20_000).optional(),
  feed: between(1, 20_000).optional(),
  rampAngle: between(1, 10),
  side: z.enum(['A', 'B']),
}).refine(r => r.tool.cornerRadius <= r.tool.dia / 2, { message: 'The corner radius cannot be more than half the cutter diameter', path: ['tool', 'cornerRadius'] })
export type RoughingInput = z.infer<typeof roughingSchema>

/** An STL upload (multipart): the settings travel as one JSON text field */
export const stlSchema = z.object({
  settings: z.string().max(5000).transform((text, ctx) => {
    try { return JSON.parse(text) as unknown } catch { ctx.addIssue({ code: 'custom', message: 'The settings are not readable' }); return z.NEVER }
  }).pipe(roughingSchema),
  name: z.string().trim().max(60).optional(),
})
