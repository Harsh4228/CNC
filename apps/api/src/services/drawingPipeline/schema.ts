/**
 * Output schema of the v2 drawing pipeline (prompts/drawing_extraction.v1.md, "OUTPUT JSON SCHEMA").
 *
 * Two forms of the same thing:
 *   - the JSON schema sent to the providers (strict: every key required, no free-key maps — OpenAI strict mode
 *     and Gemini cannot express maps, so variant / column maps are arrays of {key, value})
 *   - zod, which re-validates every answer (a little lenient on number formats so a "0.5" string is not a retry)
 * toPromptShape() turns the arrays back into the maps of the original prompt design for storage / reports.
 */
import { z } from 'zod'
import { PART_TYPES } from '@/services/ai.service'

export const CHAR_TYPES = ['linear', 'diameter', 'radius', 'angle', 'chamfer', 'hole_pattern', 'thread', 'depth', 'wall_thickness',
  'surface_finish', 'gdt', 'note_requirement', 'marking', 'material', 'other'] as const
export const TOL_TYPES = ['bilateral', 'bilateral_unequal', 'unilateral_plus', 'unilateral_minus', 'limit', 'fit', 'min_only',
  'max_only', 'reference', 'basic', 'gdt', 'none', 'unclear'] as const
export const TOL_SOURCES = ['drawing', 'gdt_frame', 'general_tol', 'standard_ref', 'missing'] as const
export const SURFACE_STATES = ['machined', 'as_cast', 'as_forged', 'as_received', 'unknown'] as const
export const UNITS = ['mm', 'inch', 'deg', 'um'] as const
export const REVIEW_ACTIONS = ['confirmed', 'corrected', 'added', 'removed', 'flagged'] as const

// ── JSON schema (sent to the providers) ───────────────────────────────────────

const J = {
  str: { type: 'string' },
  nstr: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  num: { type: 'number' },
  nnum: { anyOf: [{ type: 'number' }, { type: 'null' }] },
  int: { type: 'integer' },
  nint: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  bool: { type: 'boolean' },
  strArr: { type: 'array', items: { type: 'string' } },
  intArr: { type: 'array', items: { type: 'integer' } },
  enum: (v: readonly string[]) => ({ type: 'string', enum: [...v] }),
  nenum: (v: readonly string[]) => ({ anyOf: [{ type: 'string', enum: [...v] }, { type: 'null' }] }),
  obj: (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false }),
  arr: (items: unknown) => ({ type: 'array', items }),
}

const characteristicJson = J.obj({
  balloon: J.int,
  balloon_assigned_by: J.enum(['drawing', 'model']),
  sheet: J.nint,
  location: J.nstr,
  applies_to_variants: J.strArr,
  char_type: J.enum(CHAR_TYPES),
  feature_name: J.str,
  symbol_or_letter: J.nstr,
  raw_text: J.str,
  tol_text: J.nstr,
  unit: J.nenum(UNITS),
  nominal: J.nnum,
  nominal_by_variant: J.arr(J.obj({ variant_id: J.str, value: J.nnum })),
  tol_type: J.enum(TOL_TYPES),
  upper_tol: J.nnum,
  lower_tol: J.nnum,
  limit_max: J.nnum,
  limit_min: J.nnum,
  fit_class: J.nstr,
  tol_source: J.enum(TOL_SOURCES),
  tol_standard: J.nstr,
  gdt: J.obj({ symbol: J.nstr, name: J.nstr, tolerance: J.nnum, diameter_zone: J.bool, modifiers: J.strArr, datums: J.strArr }),
  sub_values: J.arr(J.obj({ name: J.str, raw_text: J.str, value: J.str })),
  datum_refs: J.strArr,
  surface_state: J.enum(SURFACE_STATES),
  is_critical: J.bool,
  suggested_instrument: J.str,
  least_count: J.str,
  confidence: J.num,
  issues: J.strArr,
})

const extractionProps = {
  drawing: J.obj({
    drawing_number: J.nstr, part_name: J.nstr, customer: J.nstr, revision: J.nstr, issue_date: J.nstr, sheets: J.nint,
    scale: J.nstr, units: J.nenum(['mm', 'inch']), material: J.nstr, material_standard: J.nstr, general_tolerance: J.nstr,
    referenced_standards: J.strArr, document_number: J.nstr, drawn_by: J.nstr, checked_by: J.nstr, approved_by: J.nstr,
  }),
  part: J.obj({ part_type: J.enum(PART_TYPES), description: J.nstr, heat_treatment: J.nstr, surface_treatment: J.nstr, general_surface_finish: J.nstr }),
  notes: J.arr(J.obj({ id: J.str, sheet: J.nint, text: J.str })),
  variants: J.arr(J.obj({
    variant_id: J.str,
    codes: J.arr(J.obj({ name: J.str, value: J.str })),
    marks: J.strArr,
    values: J.arr(J.obj({ column: J.str, value: J.str })),
  })),
  datums: J.arr(J.obj({ letter: J.str, attached_to: J.str, location: J.str })),
  characteristics: J.arr(characteristicJson),
  unballooned_requirements: J.arr(J.obj({ sheet: J.nint, location: J.str, raw_text: J.str, why_it_matters: J.str })),
  balloon_sequence_gaps: J.intArr,
  balloon_count_seen: J.int,
  open_questions: J.arr(J.obj({ related_balloons: J.intArr, question: J.str })),
}

export const extractionJsonSchema = J.obj(extractionProps)
export const verificationJsonSchema = J.obj({
  ...extractionProps,
  review_log: J.arr(J.obj({ balloon: J.nint, action: J.enum(REVIEW_ACTIONS), detail: J.str })),
})

// ── zod (validates every answer) ──────────────────────────────────────────────

const numeric = (v: unknown) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v)
const nstr = z.string().nullable().optional().transform(v => v ?? null)
const nnum = z.preprocess(numeric, z.number().nullable().optional()).transform(v => v ?? null)
const int = z.preprocess(numeric, z.number().int())
const nint = z.preprocess(numeric, z.number().int().nullable().optional()).transform(v => v ?? null)
const strArr = z.array(z.string()).default([])
const intArr = z.array(int).default([])
const bool = z.boolean().default(false)
// "95" (percent) is read as 0.95
const confidence = z.preprocess(v => { const n = numeric(v); return typeof n === 'number' && n > 1 && n <= 100 ? n / 100 : n }, z.number().min(0).max(1))

export const characteristicZ = z.object({
  balloon: int,
  balloon_assigned_by: z.enum(['drawing', 'model']).catch('drawing'),
  sheet: nint,
  location: nstr,
  applies_to_variants: strArr,
  // An unknown type / tolerance type is not a retry: 'other' / 'unclear' are flagged for review anyway
  char_type: z.enum(CHAR_TYPES).catch('other'),
  feature_name: z.string().default(''),
  symbol_or_letter: nstr,
  raw_text: z.string().default(''),
  tol_text: nstr,
  unit: z.enum(UNITS).nullable().optional().catch(null).transform(v => v ?? null),
  nominal: nnum,
  nominal_by_variant: z.array(z.object({ variant_id: z.string(), value: nnum })).default([]),
  tol_type: z.enum(TOL_TYPES).catch('unclear'),
  upper_tol: nnum,
  lower_tol: nnum,
  limit_max: nnum,
  limit_min: nnum,
  fit_class: nstr,
  tol_source: z.enum(TOL_SOURCES).catch('missing'),
  tol_standard: nstr,
  gdt: z.object({
    symbol: nstr, name: nstr, tolerance: nnum, diameter_zone: bool, modifiers: strArr, datums: strArr,
  }).default({ symbol: null, name: null, tolerance: null, diameter_zone: false, modifiers: [], datums: [] }),
  sub_values: z.array(z.object({ name: z.string(), raw_text: z.string().default(''), value: z.preprocess(v => (v == null ? '' : String(v)), z.string()) })).default([]),
  datum_refs: strArr,
  surface_state: z.enum(SURFACE_STATES).catch('unknown'),
  is_critical: bool,
  suggested_instrument: z.string().default(''),
  least_count: z.string().default(''),
  confidence,
  issues: strArr,
})

export const extractionZ = z.object({
  drawing: z.object({
    drawing_number: nstr, part_name: nstr, customer: nstr, revision: nstr, issue_date: nstr, sheets: nint, scale: nstr,
    units: z.enum(['mm', 'inch']).nullable().optional().catch(null).transform(v => v ?? null),
    material: nstr, material_standard: nstr, general_tolerance: nstr, referenced_standards: strArr, document_number: nstr,
    drawn_by: nstr, checked_by: nstr, approved_by: nstr,
  }),
  part: z.object({
    part_type: z.enum(PART_TYPES).catch('OTHER'), description: nstr, heat_treatment: nstr, surface_treatment: nstr, general_surface_finish: nstr,
  }).default({ part_type: 'OTHER', description: null, heat_treatment: null, surface_treatment: null, general_surface_finish: null }),
  notes: z.array(z.object({ id: z.string(), sheet: nint, text: z.string() })).default([]),
  variants: z.array(z.object({
    variant_id: z.string(),
    codes: z.array(z.object({ name: z.string(), value: z.preprocess(v => (v == null ? '' : String(v)), z.string()) })).default([]),
    marks: strArr,
    values: z.array(z.object({ column: z.string(), value: z.preprocess(v => (v == null ? '' : String(v)), z.string()) })).default([]),
  })).default([]),
  datums: z.array(z.object({ letter: z.string(), attached_to: z.string().default(''), location: z.string().default('') })).default([]),
  characteristics: z.array(characteristicZ),
  unballooned_requirements: z.array(z.object({ sheet: nint, location: z.string().default(''), raw_text: z.string(), why_it_matters: z.string().default('') })).default([]),
  balloon_sequence_gaps: intArr,
  balloon_count_seen: int,
  open_questions: z.array(z.object({ related_balloons: intArr, question: z.string() })).default([]),
})

export const verificationZ = extractionZ.extend({
  review_log: z.array(z.object({ balloon: nint, action: z.enum(REVIEW_ACTIONS).catch('flagged'), detail: z.string().default('') })).default([]),
})

export type Extraction = z.infer<typeof extractionZ>
export type Characteristic = z.infer<typeof characteristicZ>
export type Verification = z.infer<typeof verificationZ>

// ── Back to the prompt's original map shape ───────────────────────────────────

const asValue = (s: string) => (s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : s)

export function toPromptShape(x: Extraction) {
  return {
    ...x,
    variants: x.variants.map(v => ({
      variant_id: v.variant_id,
      codes: Object.fromEntries(v.codes.map(c => [c.name, c.value])),
      marks: v.marks,
      values: Object.fromEntries(v.values.map(c => [c.column, asValue(c.value)])),
    })),
    characteristics: x.characteristics.map(c => ({
      ...c,
      nominal_by_variant: Object.fromEntries(c.nominal_by_variant.map(n => [n.variant_id, n.value])),
      sub_values: c.sub_values.map(s => ({ ...s, value: asValue(s.value) })),
    })),
  }
}
