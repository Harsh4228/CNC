// Input of the model editor: the stock, the added features and the fixtures of one model revision. All sizes are mm,
// positions are in the part's machining frame as seen from end A (X across, Y across, Z along the main axis from the
// frame's origin), the same numbers the By-hand screen shows for holes.
import { z } from 'zod'
import { uuidParams } from '@/utils/validation'

export const editParams = uuidParams('revId')

const num = (min: number, max: number) => z.number().min(min).max(max)
const pos = num(-5000, 5000)
const size = num(0.1, 5000)
const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'An id of letters, digits, - and _')
const side = z.enum(['A', 'B'])
const note = z.string().trim().max(200).optional()
const point = z.tuple([pos, pos])

export const STOCK_SHAPES = ['BOX', 'CYLINDER', 'TUBE', 'FROM_MODEL', 'OUTLINE'] as const

export const stockSchema = z.object({
  shape: z.enum(STOCK_SHAPES),
  /** Box: size across X and Y. Cylinder / tube: outside diameter and (tube) bore. */
  sizeX: size.optional(), sizeY: size.optional(), dia: size.optional(), bore: num(0, 5000).optional(),
  /** The blank's length along the axis; left out it is the part's length plus the extra on top */
  height: size.nullable().optional(),
  centerX: pos.default(0), centerY: pos.default(0),
  /** How far the blank stands above the part's highest face */
  topExtra: num(0, 500).default(0),
  /** From model: the part's box plus this much on every side */
  margin: num(0, 200).default(2),
  /** Outline: corners of the blank seen from end A, in order, closed */
  outline: z.array(point).min(3).max(60).optional(),
}).superRefine((s, ctx) => {
  const need = (ok: boolean, path: string, message: string) => { if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message }) }
  if (s.shape === 'BOX') { need(!!s.sizeX, 'sizeX', 'Give the stock width (X)'); need(!!s.sizeY, 'sizeY', 'Give the stock depth (Y)') }
  if (s.shape === 'CYLINDER' || s.shape === 'TUBE') need(!!s.dia, 'dia', 'Give the stock diameter')
  if (s.shape === 'TUBE') {
    need(s.bore !== undefined && s.bore > 0, 'bore', 'Give the bore of the tube')
    need(!s.dia || s.bore === undefined || s.bore < s.dia, 'bore', 'The bore must be smaller than the diameter')
  }
  if (s.shape === 'OUTLINE') need(!!s.outline && s.outline.length >= 3, 'outline', 'Give at least 3 corners')
})

const holeSchema = z.object({ id, type: z.literal('HOLE'), side, x: pos, y: pos, dia: num(0.1, 500), depth: num(0.1, 2000).nullable(), note })
const dims = { shape: z.enum(['RECT', 'ROUND']), x: pos, y: pos, width: size.optional(), length: size.optional(), dia: size.optional(), cornerR: num(0, 500).default(0) }
const pocketSchema = z.object({ id, type: z.literal('POCKET'), side, ...dims, depth: num(0.1, 2000), note })
const bossSchema = z.object({ id, type: z.literal('BOSS'), side, ...dims, height: num(0.1, 2000), note })
const chamferSchema = z.object({ id, type: z.literal('CHAMFER'), side, where: z.string().trim().min(1).max(120), size: num(0.05, 50), note })
const filletSchema = z.object({ id, type: z.literal('FILLET'), side, where: z.string().trim().min(1).max(120), radius: num(0.05, 200), note })

/** Round pockets and bosses need a diameter, rectangular ones a width and a length (and a corner radius that fits) */
const featureSchema = z.discriminatedUnion('type', [holeSchema, pocketSchema, bossSchema, chamferSchema, filletSchema]).superRefine((f, ctx) => {
  if (f.type !== 'POCKET' && f.type !== 'BOSS') return
  const bad = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message })
  if (f.shape === 'ROUND') { if (!f.dia) bad('dia', 'Give the diameter') }
  else {
    if (!f.width) bad('width', 'Give the width (X)')
    if (!f.length) bad('length', 'Give the length (Y)')
    if (f.width && f.length && f.cornerR > Math.min(f.width, f.length) / 2) bad('cornerR', 'The corner radius cannot be more than half the width')
  }
})

export const FIXTURE_KINDS = ['VICE', 'CHUCK', 'JAWS', 'CLAMP', 'BLOCK', 'PLATE'] as const
export const fixtureSchema = z.object({
  id,
  name: z.string().trim().min(1).max(80),
  kind: z.enum(FIXTURE_KINDS),
  shape: z.enum(['BOX', 'CYLINDER']),
  /** Centre across the part (as seen from end A) and the height of its top along the axis; it reaches `height` below that */
  x: pos, y: pos, zTop: pos,
  sizeX: size.optional(), sizeY: size.optional(), dia: size.optional(), height: size,
  note,
}).superRefine((f, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message })
  if (f.shape === 'BOX') { if (!f.sizeX) bad('sizeX', 'Give the width (X)'); if (!f.sizeY) bad('sizeY', 'Give the depth (Y)') }
  else if (!f.dia) bad('dia', 'Give the diameter')
})

/** Which body of an assembly file is the part, and which are fixtures (vice, clamps): ids as the file reader gives them, like "p12/n40@77" */
const occurrenceId = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_@/.:-]+$/, 'An occurrence id as the model gives it')
export const assemblyChoiceSchema = z.object({
  occurrence: occurrenceId.nullable(),
  fixtures: z.array(occurrenceId).max(60),
}).superRefine((a, ctx) => {
  if (a.occurrence && a.fixtures.includes(a.occurrence)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fixtures'], message: 'The part cannot also be a fixture' })
  if (new Set(a.fixtures).size !== a.fixtures.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fixtures'], message: 'A fixture is listed twice' })
})
/** The same choice as a query (?occurrence=…&fixtures=a,b), to look at a choice before saving it */
export const assemblyQuery = z.object({
  occurrence: occurrenceId.optional(),
  fixtures: z.string().max(4000).optional().transform(v => (v ? v.split(',').map(x => x.trim()).filter(Boolean) : undefined)).pipe(z.array(occurrenceId).max(60).optional()),
})
export type AssemblyChoice = z.infer<typeof assemblyChoiceSchema>

export const saveEditsSchema = z.object({
  stock: stockSchema.nullable(),
  features: z.array(featureSchema).max(200),
  fixtures: z.array(fixtureSchema).max(40),
  /** Kept as saved when left out: the model editor does not own it (the assembly screen does) */
  assembly: assemblyChoiceSchema.nullable().optional(),
}).superRefine((d, ctx) => {
  for (const key of ['features', 'fixtures'] as const) {
    const seen = new Set<string>()
    d[key].forEach((x, i) => {
      if (seen.has(x.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key, i, 'id'], message: 'Two entries have the same id' })
      seen.add(x.id)
    })
  }
})

export type StockEdit = z.infer<typeof stockSchema>
export type FeatureEdit = z.infer<typeof featureSchema>
export type FixtureEdit = z.infer<typeof fixtureSchema>
export type ModelEditsInput = z.infer<typeof saveEditsSchema>
