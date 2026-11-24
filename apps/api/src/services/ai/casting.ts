import { z } from 'zod'
import { S, callJson, drawingBlock, nullableNum, nullableStr } from './core'

// ═════════════════════════════════════════════════════════════════════════════
// 2b. CASTING / FORGING DRAWING — only what item setup needs
// ═════════════════════════════════════════════════════════════════════════════

export const CASTING_TESTS = ['RADIOGRAPHY', 'ULTRASONIC', 'MPI', 'DPT', 'HYDRO_TEST', 'PNEUMATIC_TEST', 'HARDNESS', 'CHEMICAL', 'MECHANICAL', 'OTHER'] as const

const castingReadingZ = z.object({
  kind: z.enum(['CASTING', 'FORGING', 'OTHER']),
  drawingNo: nullableStr,
  revision: nullableStr,
  title: nullableStr,
  patternNo: nullableStr,
  material: nullableStr,
  materialStandard: nullableStr,
  castingWeightKg: nullableNum,
  /** true = the weight is printed on the drawing; false = estimated from the geometry */
  weightPrinted: z.boolean(),
  overallLengthMm: nullableNum,
  overallWidthMm: nullableNum,
  overallHeightMm: nullableNum,
  machiningAllowanceMm: nullableNum,
  heatTreatment: nullableStr,
  tests: z.array(z.object({ test: z.enum(CASTING_TESTS), detail: z.string() })),
  notes: z.array(z.string()),
})
export type CastingReading = z.infer<typeof castingReadingZ>

const castingReadingJsonSchema = S.obj({
  kind: S.enum(['CASTING', 'FORGING', 'OTHER']),
  drawingNo: S.nstr,
  revision: S.nstr,
  title: S.nstr,
  patternNo: S.nstr,
  material: S.nstr,
  materialStandard: S.nstr,
  castingWeightKg: S.nnum,
  weightPrinted: S.bool,
  overallLengthMm: S.nnum,
  overallWidthMm: S.nnum,
  overallHeightMm: S.nnum,
  machiningAllowanceMm: S.nnum,
  heatTreatment: S.nstr,
  tests: S.arr(S.obj({ test: S.enum(CASTING_TESTS), detail: S.str })),
  notes: S.strArr,
})

const CASTING_SYSTEM = `You read casting / forging drawings for a CNC machine shop. The drawing shows the BLANK as it comes from the foundry or forge, before machining. Read only what the shop needs to set the part up; do not list dimensions.

- kind: CASTING, FORGING, or OTHER when it is not a casting / forging drawing.
- drawingNo, revision, title: from the title block exactly as printed (null when absent). patternNo: pattern / die / mould number if shown.
- material: the grade as printed (e.g. "ASTM A216 WCB", "FG 260", "SG 500/7", "CF8M", "LM6", "EN8"); materialStandard: the standard if given separately (IS 210, IS 1865, ASTM A216…).
- castingWeightKg: the casting / rough / blank weight in kg. weightPrinted true when it is printed on the drawing (title block or notes; convert g / lb to kg). When it is not printed, ESTIMATE it from the geometry and the material density (steel / WCB 7.85, grey or SG iron 7.1–7.2, stainless 7.9–8.0, aluminium 2.7, brass / bronze 8.5–8.8 g/cm³) and set weightPrinted false. Null only when neither is possible.
- overallLengthMm / overallWidthMm / overallHeightMm: overall envelope of the casting.
- machiningAllowanceMm: the general machining allowance if stated (e.g. "MA 3", "3 mm allowance on machined faces").
- heatTreatment: heat treatment of the casting (normalised, annealed, quenched & tempered, solution annealed…) or null.
- tests: every test / NDT the drawing requires: radiography (RT), ultrasonic (UT), MPI, DPT / LPT, hydro test, pneumatic test, hardness, chemical analysis, mechanical (tensile, impact). detail = the requirement as printed (level, pressure, standard).
- notes: other requirements that matter to the machine shop (casting tolerance grade, marking / heat number, surface, painting), short, one per line.`

/** Casting / forging drawing → weight, material, number / revision, size, heat treatment and tests. */
export async function readCastingDrawing(filePath: string): Promise<CastingReading> {
  return callJson({
    task: 'casting drawing reading',
    system: CASTING_SYSTEM,
    content: [await drawingBlock(filePath), { type: 'text', text: 'Read this casting / forging drawing.' }],
    jsonSchema: castingReadingJsonSchema,
    zod: castingReadingZ,
    maxTokens: 8000,
    effort: 'medium',
  })
}

