/**
 * Review flags for a v2 run and limits per size — all computed in code.
 *
 * Every value is read twice independently: the model's numbers (upper_tol, nominal, nominal_by_variant) are
 * compared with what the code gets from the printed text (tol_text parsed by drawingNormalize.parseTolerance,
 * the number printed in raw_text, the size-table cell looked up by column). A disagreement is flagged; the
 * code's reading is what gets stored. Plus the model's own doubt: confidence < 0.7, "unclear", "missing".
 */
import { parseTolerance, resolveDrawing, normalizeTable, sizeKey, colKey, type SizeTable } from '@/services/drawingNormalize'
import type { AiExtractResult } from '@/services/ai.service'
import { cellNumber, isDimensional, num, type MappedCharacteristic } from './legacy'
import type { Characteristic, Extraction, Verification } from './schema'

export type FlagCode =
  | 'LOW_CONFIDENCE' | 'UNCLEAR_TOLERANCE' | 'MISSING_TOLERANCE' | 'MODEL_ISSUE'
  | 'TOLERANCE_MISMATCH' | 'TOLERANCE_UNREADABLE' | 'TOLERANCE_FROM_MODEL' | 'NOMINAL_MISMATCH'
  | 'TABLE_MISMATCH' | 'TABLE_COLUMN_NOT_FOUND'
  | 'CHANGED_BY_VERIFIER' | 'ADDED_BY_VERIFIER' | 'VERIFIER_FLAG'
  // run level
  | 'BALLOON_COUNT_MISMATCH' | 'BALLOON_GAPS' | 'DUPLICATE_BALLOONS' | 'NO_BALLOONS' | 'REMOVED_BY_VERIFIER'
  | 'VERIFY_SKIPPED' | 'VERIFY_FAILED' | 'VERIFY_DISCARDED' | 'OPEN_QUESTIONS'

export interface ReviewFlag { code: FlagCode; message: string }

const EPS = 1e-9
const same = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) < EPS
const fmt = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}`)

/** The model's tolerance numbers vs the code's reading of the printed tolerance text. */
function toleranceCheck(m: MappedCharacteristic): ReviewFlag | null {
  const { c, dim } = m
  const text = dim.toleranceText
  if (!text || m.tolFromModel || c.tol_type === 'unclear' || c.tol_type === 'none') return null
  if (c.tol_type === 'gdt' || dim.dimensionType === 'GDT') {
    const zone = num(text)
    const model = c.gdt.tolerance ?? c.upper_tol
    return zone != null && model != null && !same(zone, model)
      ? { code: 'TOLERANCE_MISMATCH', message: `GD&T zone: printed "${text}" = ${zone}, model says ${model}` } : null
  }
  if (dim.dimensionType === 'THREAD') return null
  const p = parseTolerance(text, dim.dimensionName)
  if (!p) return { code: 'TOLERANCE_UNREADABLE', message: `The code could not read the tolerance "${text}" — enter the limits by hand` }
  const say = (codeSays: string, modelSays: string): ReviewFlag =>
    ({ code: 'TOLERANCE_MISMATCH', message: `Tolerance "${text}": the code reads ${codeSays}, the model said ${modelSays} — check the drawing` })
  switch (c.tol_type) {
    case 'min_only': return p.limitType === 'MIN' ? null : say(p.limitType, 'min only')
    case 'max_only': return p.limitType === 'MAX' ? null : say(p.limitType, 'max only')
    case 'reference':
    case 'basic': return p.limitType === 'REF' ? null : say(p.limitType, c.tol_type)
    case 'fit': return p.fit && c.fit_class && p.fit.trim() !== c.fit_class.trim() ? say(`fit ${p.fit}`, `fit ${c.fit_class}`) : null
    case 'limit':
      return p.upperAbs != null && p.lowerAbs != null && (c.limit_max != null || c.limit_min != null)
        && !(same(p.upperAbs, c.limit_max) && same(p.lowerAbs, c.limit_min))
        ? say(`${p.lowerAbs} – ${p.upperAbs}`, `${c.limit_min ?? '—'} – ${c.limit_max ?? '—'}`) : null
    default:
      if (p.plus == null || p.minus == null || (c.upper_tol == null && c.lower_tol == null)) return null
      return same(p.plus, c.upper_tol) && same(p.minus, c.lower_tol) ? null : say(`${fmt(p.plus)} / ${fmt(p.minus)}`, `${fmt(c.upper_tol)} / ${fmt(c.lower_tol)}`)
  }
}

/** Per-size copies of the model vs the table cells (looked up by column, as the code does). */
function tableCheck(m: MappedCharacteristic, table: SizeTable): ReviewFlag[] {
  if (!m.tableColumn || !table.isParametric) return []
  if (m.injectedColumn) {
    return [{ code: 'TABLE_COLUMN_NOT_FOUND', message: `"${m.c.symbol_or_letter ?? m.tableColumn}" is not a column of the size table — the values the model copied per size are used; check them against the table` }]
  }
  const wrong = m.c.nominal_by_variant.flatMap(n => {
    if (n.value == null) return []
    const row = table.rows.find(r => sizeKey(r.size) === sizeKey(n.variant_id))
    const cell = row?.values.find(v => colKey(v.column) === colKey(m.tableColumn!))?.value
    const v = cellNumber(cell)
    return v != null && !same(v, n.value) ? [`${n.variant_id}: table ${cell}, copied ${n.value}`] : []
  })
  return wrong.length ? [{ code: 'TABLE_MISMATCH', message: `Column ${m.tableColumn} — ${wrong.join('; ')}. The table value is used.` }] : []
}

/** Flags of one characteristic that do not need the verifier (also fed to the verifier as automatic checks). */
export function characteristicFlags(m: MappedCharacteristic, table: SizeTable): ReviewFlag[] {
  const { c } = m
  const flags: ReviewFlag[] = []
  if (c.confidence < 0.7) flags.push({ code: 'LOW_CONFIDENCE', message: `Model confidence ${c.confidence.toFixed(2)}` })
  if (c.tol_type === 'unclear') flags.push({ code: 'UNCLEAR_TOLERANCE', message: `Tolerance unclear: "${c.tol_text ?? c.raw_text}"` })
  if (c.tol_source === 'missing' && isDimensional(c)) flags.push({ code: 'MISSING_TOLERANCE', message: 'No tolerance printed and no general tolerance / standard applies' })
  if (c.issues.length) flags.push({ code: 'MODEL_ISSUE', message: c.issues.join(' · ') })
  const tol = toleranceCheck(m)
  if (tol) flags.push(tol)
  if (m.tolFromModel) flags.push({ code: 'TOLERANCE_FROM_MODEL', message: 'The printed tolerance text was not returned — limits use the model\'s numbers' })
  if (m.printedNominal != null && c.nominal != null && !same(Number(m.printedNominal), c.nominal)) {
    flags.push({ code: 'NOMINAL_MISMATCH', message: `Printed ${m.printedNominal}, model nominal ${c.nominal} — the printed value is used` })
  }
  flags.push(...tableCheck(m, table))
  return flags
}

/** Checks over the whole list: balloon count, gaps, duplicates. */
export function balloonChecks(x: Extraction): ReviewFlag[] {
  const flags: ReviewFlag[] = []
  const fromDrawing = x.characteristics.filter(c => c.balloon_assigned_by === 'drawing').map(c => c.balloon)
  if (x.characteristics.length && !fromDrawing.length) {
    flags.push({ code: 'NO_BALLOONS', message: 'The drawing has no balloons — the numbering was assigned by the model' })
  }
  const distinct = new Set(fromDrawing)
  if (fromDrawing.length && x.balloon_count_seen !== distinct.size) {
    flags.push({ code: 'BALLOON_COUNT_MISMATCH', message: `The model counted ${x.balloon_count_seen} balloons on the drawing but returned ${distinct.size}` })
  }
  const dup = [...distinct].filter(b => fromDrawing.filter(x => x === b).length > 1)
  if (dup.length) flags.push({ code: 'DUPLICATE_BALLOONS', message: `Balloon ${dup.join(', ')} returned more than once` })
  if (distinct.size) {
    const max = Math.max(...distinct)
    const gaps = new Set([...Array.from({ length: max }, (_, i) => i + 1).filter(n => !distinct.has(n)), ...x.balloon_sequence_gaps])
    if (gaps.size) flags.push({ code: 'BALLOON_GAPS', message: `Balloon number(s) ${[...gaps].sort((a, b) => a - b).join(', ')} missing from the sequence` })
  }
  if (x.open_questions.length) flags.push({ code: 'OPEN_QUESTIONS', message: `${x.open_questions.length} open question(s) to confirm with the customer` })
  return flags
}

/** Text list for the verifier's {{AUTO_CHECKS}} */
export function autoChecks(x: Extraction, mapped: MappedCharacteristic[], table: SizeTable): string[] {
  const lines = balloonChecks(x).filter(f => f.code !== 'OPEN_QUESTIONS').map(f => f.message)
  for (const m of mapped) {
    for (const f of characteristicFlags(m, table)) {
      if (f.code !== 'MODEL_ISSUE') lines.push(`Balloon ${m.balloonNo}: ${f.message}`)
    }
  }
  return lines
}

const COMPARED: (keyof Characteristic)[] = ['raw_text', 'tol_text', 'symbol_or_letter', 'nominal', 'tol_type', 'upper_tol', 'lower_tol', 'limit_max', 'limit_min', 'fit_class', 'tol_source']

/** What the verification call changed, per balloon. */
export function verifierFlags(draft: Extraction, verified: Verification): { byBalloon: Map<string, ReviewFlag[]>; run: ReviewFlag[] } {
  const byBalloon = new Map<string, ReviewFlag[]>()
  const add = (b: number | string, f: ReviewFlag) => byBalloon.set(String(b), [...(byBalloon.get(String(b)) ?? []), f])
  const before = new Map(draft.characteristics.map(c => [c.balloon, c]))
  for (const c of verified.characteristics) {
    const d = before.get(c.balloon)
    if (!d) { add(c.balloon, { code: 'ADDED_BY_VERIFIER', message: 'Missing in the first reading, added by the verification' }); continue }
    const changed = COMPARED.filter(k => JSON.stringify(d[k]) !== JSON.stringify(c[k])).map(k => `${k} ${JSON.stringify(d[k])} → ${JSON.stringify(c[k])}`)
    const sizes = (x: Characteristic) => JSON.stringify([...x.nominal_by_variant].sort((a, b) => a.variant_id.localeCompare(b.variant_id)))
    if (sizes(d) !== sizes(c)) changed.push('per-size values')
    if (changed.length) add(c.balloon, { code: 'CHANGED_BY_VERIFIER', message: `Changed by the verification: ${changed.join('; ')}` })
  }
  for (const log of verified.review_log) {
    if (log.action === 'flagged' && log.balloon != null) add(log.balloon, { code: 'VERIFIER_FLAG', message: log.detail })
  }
  const kept = new Set(verified.characteristics.map(c => c.balloon))
  const removed = draft.characteristics.filter(c => !kept.has(c.balloon)).map(c => c.balloon)
  return {
    byBalloon,
    run: removed.length ? [{ code: 'REMOVED_BY_VERIFIER', message: `The verification removed balloon ${removed.join(', ')} (not found on the drawing)` }] : [],
  }
}

// ── Limits per size (computed, never from the model) ──────────────────────────

export interface VariantLimit {
  balloon: string | null
  name: string
  nominal: string | null
  lsl: string | null
  usl: string | null
  limitType: string
  source: string
}

/** USL / LSL of every characteristic for every size of the table ("single" for drawings without one). */
export function limitsPerVariant(x: AiExtractResult): Record<string, VariantLimit[]> {
  const table = normalizeTable(x.sizeTable)
  const sizes = table.isParametric && table.rows.length ? table.rows : [null]
  const out: Record<string, VariantLimit[]> = {}
  for (const row of sizes) {
    const r = resolveDrawing({ sizeTable: table, dimensions: x.dimensions, generalTolerance: x.part.generalTolerance }, { variant: row, gauges: [] })
    out[row?.size ?? 'single'] = r.dimensions.map(d => ({
      balloon: d.balloonNo, name: d.dimensionName, nominal: d.nominalValue, lsl: d.lowerLimit, usl: d.upperLimit,
      limitType: d.limitType, source: d.toleranceSource,
    }))
  }
  return out
}
