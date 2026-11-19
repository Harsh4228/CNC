// Excel import of master data, step 2 (pure, no database): one sheet row → the create schema's input → a NEW /
// UPDATE / ERROR result. References (customer, material, scrap type) are matched by code, then by name, against
// records masterImport.ts loaded; existing codes decide NEW vs UPDATE. Tested in tests/masterImport.test.ts.
import type { ZodIssue } from 'zod'
import { REF_LABEL, type ImportColumn, type MasterSpec, type RefKind } from './masterImportSpecs'

export type ImportMode = 'create' | 'upsert'
export type RowStatus = 'NEW' | 'UPDATE' | 'ERROR'

/** One data row of the sheet: its Excel row number and the text of each known column (blank cells left out) */
export interface SheetRow { row: number; values: Record<string, string> }

export interface RefRecord { id: string; code: string; name: string }
export type RefLists = Partial<Record<RefKind, RefRecord[]>>

/** A record already in the company's master, by lower-case code */
export interface ExistingRecord { id: string; code: string; isActive: boolean; itemType?: string }

export interface RowResult {
  row: number
  status: RowStatus
  errors: string[]
  /** The code (or, for a new item / material without one, its name) — what the person recognises the row by */
  key: string
  name: string
  /** Validated create-schema output; for UPDATE only the columns present in the file */
  data?: Record<string, unknown>
  existingId?: string
  /** Becomes / stays an active record (plan limit on machines) */
  active?: boolean
  wasActive?: boolean
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const YES = /^(y|yes|true|1|active)$/i
const NO = /^(n|no|false|0|inactive)$/i

/** "In house" / "in-house" → IN_HOUSE; "Round bar" → ROUND_BAR */
export const enumValue = (raw: string, options?: readonly string[]) => {
  const v = raw.trim().toUpperCase().replace(/[\s-]+/g, '_')
  return options?.find(o => o === v) ?? v
}

/** dd-mm-yyyy / dd/mm/yyyy / dd.mm.yyyy (the way Indian shops write dates) → yyyy-mm-dd; ISO stays as it is */
export const dateValue = (raw: string) => {
  const m = raw.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : raw.trim()
}

/** "1,20,000" / "₹ 4500" → "120000" / "4500" */
export const numberValue = (raw: string) => raw.replace(/[,\s₹]/g, '').replace(/^rs\.?/i, '')

/** The value handed to the schema for one cell; undefined = empty, so the schema's default / null applies. */
export const cellInput = (col: ImportColumn, raw: string | undefined): unknown => {
  if (raw === undefined || raw.trim() === '') return undefined
  switch (col.type) {
    case 'enum': return enumValue(raw, col.options)
    case 'bool': return YES.test(raw.trim()) ? true : NO.test(raw.trim()) ? false : raw
    case 'number': return numberValue(raw)
    case 'date': return dateValue(raw)
    default: return raw
  }
}

/** Finds a referenced record: exact code first, then exact name (a name used twice must be given by code). */
export const matchRef = (kind: RefKind, records: RefRecord[], text: string): { id: string } | { error: string } => {
  const t = norm(text)
  const byCode = records.find(r => norm(r.code) === t)
  if (byCode) return { id: byCode.id }
  const byName = records.filter(r => norm(r.name) === t)
  if (byName.length === 1) return { id: byName[0].id }
  if (byName.length > 1) return { error: `${byName.length} ${REF_LABEL[kind]}s are named "${text}" — use the code (${byName.map(r => r.code).join(', ')})` }
  return { error: `No ${REF_LABEL[kind]} with code or name "${text}"` }
}

/** A zod issue in the words of the sheet: "Credit days: Enter a number" */
const issueText = (spec: MasterSpec, issue: ZodIssue) => {
  const field = String(issue.path[0] ?? '')
  const col = spec.columns.find(c => (c.target ?? c.key) === field)
  const header = col?.header ?? field
  let msg = issue.message
  if (issue.code === 'invalid_enum_value') msg = `"${String(issue.received)}" is not one of ${issue.options.join(', ')}`
  else if (col?.type === 'bool' && issue.code === 'invalid_type') msg = 'Use Y or N'
  else if (col?.type === 'date' && (issue.code === 'invalid_date' || issue.code === 'invalid_type')) msg = 'Use a date like 31-03-2025'
  else if (col?.type === 'number' && /nan/i.test(msg)) msg = 'Enter a number'
  else if (/^required$/i.test(msg) || (issue.code === 'invalid_type' && issue.received === 'undefined')) msg = 'Required'
  return header ? `${header}: ${msg}` : msg
}

/** Row text → schema input, with references turned into ids. */
export const rowInput = (spec: MasterSpec, values: Record<string, string>, refs: RefLists) => {
  const input: Record<string, unknown> = {}
  const errors: string[] = []
  for (const col of spec.columns) {
    if (col.matchOnly) continue
    const raw = values[col.key]
    if (col.type === 'ref' && col.ref && col.target) {
      if (!raw?.trim()) continue
      const hit = matchRef(col.ref, refs[col.ref] ?? [], raw)
      if ('id' in hit) input[col.target] = hit.id
      else errors.push(`${col.header}: ${hit.error}`)
      continue
    }
    const v = cellInput(col, raw)
    if (v !== undefined) input[col.key] = v
  }
  return { input, errors }
}

/** Schema field names the uploaded file carries (only these are changed on an UPDATE). */
export const presentFields = (spec: MasterSpec, headerKeys: string[]) =>
  spec.columns.filter(c => !c.matchOnly && headerKeys.includes(c.key)).map(c => c.target ?? c.key)

/**
 * Checks every row: schema, references, codes (twice in the file / already in the company), the mode.
 * Create-only mode refuses existing codes; upsert updates them with the columns the file has.
 */
export const checkRows = (opts: {
  spec: MasterSpec
  rows: SheetRow[]
  headerKeys: string[]
  refs: RefLists
  existing: Map<string, ExistingRecord>
  mode: ImportMode
}): RowResult[] => {
  const { spec, rows, refs, existing, mode } = opts
  const present = presentFields(spec, opts.headerKeys)
  const seen = new Map<string, number>()
  return rows.map(({ row, values }) => {
    const code = values.code?.trim() ?? ''
    const name = values.name?.trim() ?? ''
    const result: RowResult = { row, status: 'NEW', errors: [], key: code || name, name }
    const { input, errors } = rowInput(spec, values, refs)
    result.errors.push(...errors)

    const parsed = spec.schema.safeParse(input)
    if (parsed.success) {
      result.data = parsed.data as Record<string, unknown>
      result.errors.push(...(spec.extraErrors?.(result.data) ?? []))
    } else {
      // A reference that did not resolve already has its message; skip the schema's "invalid id" for it
      const failedRefs = new Set(spec.columns.filter(c => c.target && errors.some(e => e.startsWith(`${c.header}:`))).map(c => c.target))
      for (const issue of parsed.error.issues) {
        if (!failedRefs.has(String(issue.path[0]))) result.errors.push(issueText(spec, issue))
      }
    }

    if (code) {
      const k = code.toLowerCase()
      const first = seen.get(k)
      if (first) result.errors.push(`Code ${code} is also on row ${first}`)
      else seen.set(k, row)
      const found = existing.get(k)
      if (found) {
        if (mode === 'upsert') {
          result.status = 'UPDATE'
          result.existingId = found.id
          result.wasActive = found.isActive
          if (found.itemType && result.data?.itemType && result.data.itemType !== found.itemType) {
            result.errors.push(`Item type: ${found.code} is ${found.itemType} — the type cannot be changed`)
          }
        } else {
          result.errors.push(`${found.code} already exists — choose "update existing" to change it, or use another code`)
        }
      } else if (spec.codeGenerated) {
        result.errors.push(`No ${spec.singular} with code ${code} — leave the code empty to add a new ${spec.singular}`)
      }
    }

    if (result.data && result.status === 'UPDATE') {
      result.data = Object.fromEntries(present.filter(f => f in result.data! && f !== 'itemType').map(f => [f, result.data![f]]))
      result.active = result.data.isActive === undefined ? result.wasActive : result.data.isActive === true
    } else if (result.data) {
      result.active = result.data.isActive !== false
    }
    if (result.errors.length) { result.status = 'ERROR'; delete result.data }
    return result
  })
}

/**
 * Plan limit on active machines: rows that would add (or switch back on) a machine beyond the free places get an
 * error. `freeSlots` null = no limit.
 */
export const applyMachineLimit = (rows: RowResult[], freeSlots: number | null, max: number | null) => {
  if (freeSlots === null) return rows
  let left = freeSlots
  for (const r of rows) {
    if (r.status === 'ERROR' || !r.active) continue
    const takesSlot = r.status === 'NEW' || (r.status === 'UPDATE' && r.wasActive === false)
    if (!takesSlot) continue
    if (left > 0) { left--; continue }
    r.errors.push(`Your plan allows ${max} active machines and all are in use — import it as inactive (Active = N) or contact us to add more`)
    r.status = 'ERROR'
    delete r.data
  }
  return rows
}

export const countRows = (rows: RowResult[]) => ({
  total: rows.length,
  new: rows.filter(r => r.status === 'NEW').length,
  update: rows.filter(r => r.status === 'UPDATE').length,
  errors: rows.filter(r => r.status === 'ERROR').length,
})
