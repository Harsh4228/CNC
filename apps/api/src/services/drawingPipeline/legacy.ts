/**
 * v2 extraction → the transcription shape the rest of the app stores (AiExtractResult), so saveExtraction and
 * drawingNormalize work unchanged: the CODE computes every limit from the printed tolerance text (tol_text) and
 * looks size-table values up by column — the model's own numbers are only cross-checked (review.ts).
 */
import { colKey, sizeKey } from '@/services/drawingNormalize'
import type { AiExtractResult, AiExtractedDimension } from '@/services/ai.service'
import type { Characteristic, Extraction } from './schema'

type DimensionType = AiExtractedDimension['dimensionType']
type LimitType = AiExtractedDimension['limitType']

const DIMENSION_TYPE: Record<Characteristic['char_type'], DimensionType> = {
  linear: 'LENGTH', diameter: 'DIAMETER', radius: 'RADIUS', angle: 'ANGLE', chamfer: 'CHAMFER', hole_pattern: 'DIAMETER',
  thread: 'THREAD', depth: 'DEPTH', wall_thickness: 'LENGTH', surface_finish: 'OTHER', gdt: 'GDT',
  note_requirement: 'OTHER', marking: 'OTHER', material: 'OTHER', other: 'OTHER',
}

const LIMIT_TYPE: Record<Characteristic['tol_type'], LimitType> = {
  bilateral: 'BILATERAL', bilateral_unequal: 'BILATERAL', unilateral_plus: 'BILATERAL', unilateral_minus: 'BILATERAL',
  limit: 'BILATERAL', fit: 'BILATERAL', gdt: 'BILATERAL', min_only: 'MIN', max_only: 'MAX', reference: 'REF', basic: 'REF',
  none: 'NONE', unclear: 'NONE',
}

/** GD&T name / symbol → the word the app uses */
const GDT_WORDS: [RegExp, string][] = [
  [/total\s*run.?out|⌰/i, 'TOTAL_RUNOUT'], [/run.?out|↗/i, 'RUNOUT'], [/position|⌖/i, 'POSITION'], [/flatness|⏥/i, 'FLATNESS'],
  [/parallel|\/\//i, 'PARALLELISM'], [/perpendicular|⊥/i, 'PERPENDICULARITY'], [/concentric|coaxial|◎/i, 'CONCENTRICITY'],
  [/circularity|roundness|○/i, 'CIRCULARITY'], [/cylindricity|⌭/i, 'CYLINDRICITY'], [/profile|⌒|⌓/i, 'PROFILE'],
  [/symmetry|⌯/i, 'SYMMETRY'], [/straightness|⏤/i, 'STRAIGHTNESS'], [/angularity|∠/i, 'ANGULARITY'],
]

const DIMENSIONAL = new Set<Characteristic['char_type']>(['linear', 'diameter', 'radius', 'angle', 'chamfer', 'hole_pattern', 'depth', 'wall_thickness'])
export const isDimensional = (c: Characteristic) => DIMENSIONAL.has(c.char_type)

const NUM = /(\d+(?:[.,]\d+)?)/
const COUNT_PREFIX = /^\s*(\d+)\s*[xX×]\s*/
export const num = (s: string | null | undefined): number | null => {
  const m = (s ?? '').match(NUM)
  return m ? Number(m[1].replace(',', '.')) : null
}
/** Table cell → number ("4 x 19.0" → 19.0) */
export const cellNumber = (cell: string | undefined) => {
  if (!cell) return null
  const holes = cell.match(/^\s*\d+\s*[x×X*]\s*(\d+(?:[.,]\d+)?)\s*$/)
  return holes ? Number(holes[1].replace(',', '.')) : num(cell)
}

/** What the code did with one characteristic — used by the review checks */
export interface MappedCharacteristic {
  balloonNo: string
  c: Characteristic
  dim: AiExtractedDimension
  /** Size-table column the value is looked up in (null: single value) */
  tableColumn: string | null
  /** The model's per-size values matched no table column → added as a column of their own */
  injectedColumn: boolean
  /** No printed tolerance text came back; the text was rebuilt from the model's numbers */
  tolFromModel: boolean
  /** Number printed in the callout (single-value records) */
  printedNominal: string | null
}

function callout(c: Characteristic) {
  const raw = c.raw_text.trim()
  const tol = c.tol_text?.trim()
  let s = tol && raw.includes(tol) ? raw.replace(tol, ' ') : raw
  s = s.replace(/\s+/g, ' ').trim()
  return s || c.symbol_or_letter || c.feature_name || `Balloon ${c.balloon}`
}

/** Tolerance text from the model's numbers — only when it did not copy the printed text */
function toleranceFromNumbers(c: Characteristic): string | null {
  const n = (v: number) => String(Math.abs(v))
  const s = (v: number) => `${v < 0 ? '-' : '+'}${n(v)}`
  switch (c.tol_type) {
    case 'bilateral': return c.upper_tol != null ? `±${n(c.upper_tol)}` : null
    case 'bilateral_unequal':
    case 'unilateral_plus':
    case 'unilateral_minus':
      return c.upper_tol != null && c.lower_tol != null ? `${s(c.upper_tol)}/${s(c.lower_tol)}` : null
    case 'limit': return c.limit_max != null && c.limit_min != null ? `${c.limit_max}/${c.limit_min}` : null
    case 'fit': return c.fit_class
    case 'min_only': return 'min'
    case 'max_only': return 'max'
    case 'reference': return 'Ref'
    case 'basic': return 'Basic (Ref)'
    case 'gdt': return c.gdt.tolerance != null ? String(c.gdt.tolerance) : c.upper_tol != null ? String(c.upper_tol) : null
    default: return null
  }
}

function featureKind(c: Characteristic): 'EXTERNAL' | 'INTERNAL' | 'NA' {
  const text = `${c.feature_name} ${c.raw_text}`
  if (/\bbore\b|hole|inner|internal|inside|\bID\b|slot|groove|counter.?bore|spot.?face|drill|\btap|pocket|recess|socket/i.test(text)) return 'INTERNAL'
  if (isDimensional(c) && /outer|outside|\bOD\b|shaft|boss|spigot|journal|external|collar|hub|neck/i.test(text)) return 'EXTERNAL'
  return 'NA'
}

export function toLegacy(x: Extraction, opts: { renderedPages: number }): { result: AiExtractResult; mapped: MappedCharacteristic[] } {
  const d = x.drawing
  // ── Size table ──────────────────────────────────────────────────────────────
  const valueColumns: string[] = []
  const codeColumns: string[] = []
  for (const v of x.variants) {
    for (const c of v.values) if (!valueColumns.includes(c.column)) valueColumns.push(c.column)
    for (const c of v.codes) if (!codeColumns.includes(c.name)) codeColumns.push(c.name)
  }
  const rows = x.variants.map(v => ({
    size: v.variant_id,
    itemCode: (v.codes.find(c => /SAP|CODE|PART|ITEM/i.test(c.name)) ?? v.codes[0])?.value || null,
    values: v.values.map(c => ({ column: c.column, value: c.value })),
  }))
  const allSizes = new Set(rows.map(r => sizeKey(r.size)))
  const cell = (size: string, column: string) =>
    rows.find(r => sizeKey(r.size) === sizeKey(size))?.values.find(v => colKey(v.column) === colKey(column))?.value

  // ── Characteristics ─────────────────────────────────────────────────────────
  const mapped: MappedCharacteristic[] = [...x.characteristics].sort((a, b) => a.balloon - b.balloon).map(c => {
    const name = callout(c)
    const countMatch = name.match(COUNT_PREFIX) ?? c.raw_text.match(COUNT_PREFIX)
    const quantity = countMatch ? Math.max(1, Number(countMatch[1])) : 1
    const printed = name.replace(COUNT_PREFIX, '').match(NUM)?.[1]?.replace(',', '.') ?? null

    // Table column: by header (symbol_or_letter), else the column whose cells equal the model's per-size copies
    let tableColumn: string | null = null
    let injectedColumn = false
    const perSize = c.nominal_by_variant.filter(n => n.value != null)
    if (rows.length && (perSize.length || (c.nominal == null && c.symbol_or_letter))) {
      const want = c.symbol_or_letter ? colKey(c.symbol_or_letter) : ''
      tableColumn = (want && (valueColumns.find(col => colKey(col) === want)
        ?? valueColumns.find(col => colKey(col).startsWith(want) || want.startsWith(colKey(col))))) || null
      if (!tableColumn && perSize.length) {
        tableColumn = valueColumns.find(col => perSize.every(n => {
          const v = cellNumber(cell(n.variant_id, col))
          return v != null && Math.abs(v - n.value!) < 1e-9
        })) ?? null
      }
      if (!tableColumn && perSize.length) {
        // Keep the model's copies (flagged) rather than lose the values. Named after the symbol (no column has
        // that header, and the callout contains it — drawingNormalize checks that)
        tableColumn = (c.symbol_or_letter?.trim() || `B${c.balloon}`).slice(0, 40)
        injectedColumn = true
        valueColumns.push(tableColumn)
        for (const n of perSize) rows.find(r => sizeKey(r.size) === sizeKey(n.variant_id))?.values.push({ column: tableColumn, value: String(n.value) })
      }
    }

    const dimensionType = DIMENSION_TYPE[c.char_type]
    const fromDrawing = c.tol_source === 'drawing' || c.tol_source === 'gdt_frame'
    const printedTol = c.tol_text?.trim() || null
    const rebuilt = !printedTol && fromDrawing ? toleranceFromNumbers(c) : null
    const toleranceText = printedTol ? (c.tol_type === 'basic' && !/ref/i.test(printedTol) ? `${printedTol} (Ref)` : printedTol) : rebuilt

    // Nominal: the printed digits (keeps the decimals the limits are rounded to); the model's number otherwise
    let nominalValue: string | null = null
    if (!tableColumn && c.tol_type !== 'limit' && dimensionType !== 'GDT' && dimensionType !== 'THREAD') {
      nominalValue = c.nominal != null
        ? (printed != null && Math.abs(Number(printed) - c.nominal) < 1e-9 ? printed : String(c.nominal))
        : printed
    }

    const notes = [
      c.tol_source === 'standard_ref' ? `Tolerance as per ${c.tol_standard ?? 'the referenced standard'}` : null,
      c.tol_source === 'missing' && isDimensional(c) ? 'No tolerance printed and no standard referenced' : null,
      c.surface_state !== 'machined' && c.surface_state !== 'unknown' ? `Surface: ${c.surface_state.replace('_', ' ')}` : null,
      c.sub_values.length ? `Parts: ${c.sub_values.map(s => `${s.name} ${s.raw_text || s.value}`.trim()).join('; ')}` : null,
      c.location ? `Location: ${c.location}` : null,
    ].filter(Boolean)

    const applies = c.applies_to_variants.filter(Boolean)
    const coversAll = !applies.length || (allSizes.size > 0 && [...allSizes].every(s => applies.some(a => sizeKey(a) === s)))
    const gdtWord = dimensionType === 'GDT'
      ? GDT_WORDS.find(([re]) => re.test(`${c.gdt.name ?? ''} ${c.gdt.symbol ?? ''}`))?.[1] ?? (c.gdt.name ? c.gdt.name.toUpperCase().replace(/\s+/g, '_') : null)
      : null
    const datums = c.gdt.datums.length ? c.gdt.datums : c.datum_refs

    const dim: AiExtractedDimension = {
      balloonNo: String(c.balloon),
      featureDescription: c.feature_name || null,
      dimensionName: name,
      dimensionType,
      tableColumn,
      nominalValue,
      toleranceText,
      limitType: LIMIT_TYPE[c.tol_type],
      appliesToSizes: coversAll ? [] : applies,
      quantity,
      featureKind: featureKind(c),
      unit: c.unit === 'um' ? 'µm' : c.unit ?? d.units ?? 'mm',
      gdtSymbol: gdtWord,
      datumReference: datums.length ? datums.join('-') : null,
      surfaceFinishRa: c.char_type === 'surface_finish' ? (printed ?? (c.nominal != null ? String(c.nominal) : null)) : null,
      markedSpecial: c.is_critical,
      measuringInstrument: [c.suggested_instrument, c.least_count ? `LC ${c.least_count}` : ''].filter(Boolean).join(', ') || null,
      notes: notes.length ? notes.join('\n') : null,
    }
    return { balloonNo: String(c.balloon), c, dim, tableColumn, injectedColumn, tolFromModel: !!rebuilt, printedNominal: tableColumn ? null : printed }
  })

  const result: AiExtractResult = {
    titleBlock: {
      drawingNo: d.drawing_number, documentNo: d.document_number, partNumber: null, title: d.part_name, revision: d.revision,
      customer: d.customer, company: null, drawnBy: d.drawn_by, checkedBy: d.checked_by, approvedBy: d.approved_by,
      issueDate: d.issue_date, issueNo: d.revision, scale: d.scale,
    },
    part: {
      partType: x.part.part_type,
      description: x.part.description ?? '',
      material: [d.material, d.material_standard && !(d.material ?? '').includes(d.material_standard) ? d.material_standard : null].filter(Boolean).join(' — ') || null,
      heatTreatment: x.part.heat_treatment,
      surfaceTreatment: x.part.surface_treatment,
      generalTolerance: d.general_tolerance,
      generalSurfaceFinish: x.part.general_surface_finish,
      maxDiameterMm: null, overallLengthMm: null, overallWidthMm: null, overallHeightMm: null,
      stockSuggestion: null, estimatedWeightKg: null,
    },
    sizeTable: rows.length
      ? { isParametric: true, columns: ['SIZE', ...codeColumns, ...valueColumns], rows }
      : { isParametric: false, columns: [], rows: [] },
    unit: d.units ?? 'mm',
    dimensions: mapped.map(m => m.dim),
    notes: [
      ...x.notes.map(n => (n.id ? `${n.id}: ${n.text}` : n.text)),
      ...x.unballooned_requirements.map(u => `Unballooned requirement${u.sheet ? ` (sheet ${u.sheet}${u.location ? `, ${u.location}` : ''})` : ''}: ${u.raw_text}${u.why_it_matters ? ` — ${u.why_it_matters}` : ''}`),
      ...x.datums.map(dt => `Datum ${dt.letter}: ${dt.attached_to}${dt.location ? ` (${dt.location})` : ''}`),
      ...(d.referenced_standards.length ? [`Referenced standards: ${d.referenced_standards.join(', ')}`] : []),
    ],
    warnings: x.open_questions.map(q => `Confirm with the customer${q.related_balloons.length ? ` (balloon ${q.related_balloons.join(', ')})` : ''}: ${q.question}`),
    pageCount: d.sheets ?? opts.renderedPages,
  }
  return { result, mapped }
}
