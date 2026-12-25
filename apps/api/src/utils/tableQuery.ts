import type { Request, Response } from 'express'
import { and, asc, desc, or, sql, type SQL } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { AppError } from '@/middleware/errorHandler'

const fieldId = z.string().min(1).max(100)
export const tableQuerySchema = z.object({
  sorting: z.array(z.object({ id: fieldId, desc: z.boolean() }).strict()).max(12),
  filters: z.array(z.object({
    id: fieldId,
    type: z.enum(['text', 'select', 'number', 'date']),
    value: z.string().max(500),
    to: z.string().max(500).optional(),
  }).strict()).max(30),
  search: z.string().trim().max(200),
}).strict()

export const tableQueryParam = z.string().max(32_000).transform((value, ctx) => {
  try { return JSON.parse(value) as unknown } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'tableQuery must be valid JSON' })
    return z.NEVER
  }
}).pipe(tableQuerySchema).optional()

export type TableQuery = z.infer<typeof tableQuerySchema>
/** What the Filters button can offer per column: its kind, and the fixed values of an enum column (status…) */
export type TableFieldCapability = { type: 'text' | 'number' | 'date' | 'boolean'; options?: string[] }
export type TableCapabilities = { columns: string[]; search: boolean; fields?: Record<string, TableFieldCapability> }
type Kind = 'text' | 'number' | 'date' | 'boolean'
export type TableColumn = PgColumn | { expression: SQL; kind: Kind }
export type TableColumns = Record<string, TableColumn>

const invalid = (message: string): never => { throw new AppError(`Invalid tableQuery: ${message}`, 422) }
const own = (map: TableColumns, id: string) =>
  Object.prototype.hasOwnProperty.call(map, id) ? map[id] : invalid(`unsupported column "${id}"`)
const expression = (column: TableColumn) => 'expression' in column ? column.expression : column
const kind = (column: TableColumn): Kind => {
  if ('expression' in column) return column.kind
  if (/Numeric|Real|Double|Integer|Serial|BigInt/i.test(column.columnType) || column.dataType === 'number') return 'number'
  if (/Date|Timestamp/i.test(column.columnType) || column.dataType === 'date') return 'date'
  return column.dataType === 'boolean' ? 'boolean' : 'text'
}
const enumOptions = (column: TableColumn): string[] | undefined => {
  if ('expression' in column) return undefined
  const values: unknown = Reflect.get(column, 'enumValues')
  return Array.isArray(values) && values.length && values.every((v) => typeof v === 'string') ? values : undefined
}
const fieldCapabilities = (columns: TableColumns): Record<string, TableFieldCapability> =>
  Object.fromEntries(Object.entries(columns).map(([id, column]) => {
    const options = enumOptions(column)
    return [id, { type: kind(column), ...(options ? { options } : {}) }]
  }))
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&')
const numeric = (value: string) => {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) {
    invalid('numeric bounds must be finite numbers')
  }
  return value
}
const date = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) invalid('date bounds must be ISO dates or timestamps')
  const parsed = new Date(value)
  const calendar = new Date(`${value.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== value.slice(0, 10)) invalid('invalid date bound')
  return parsed
}

/** Builds only parameterized SQL from a server-owned projection. Call before any list query. */
export function compileTableQuery(query: TableQuery | undefined, columns: TableColumns, tieBreaker: PgColumn) {
  const conditions: SQL[] = []
  for (const filter of query?.filters ?? []) {
    const column = own(columns, filter.id)
    const col = expression(column)
    const columnKind = kind(column)
    const { value, to, type } = filter
    if (type !== 'number' && type !== 'date' && to !== undefined) invalid('to is only supported for number/date ranges')
    if (type === 'text') {
      if (columnKind !== 'text') invalid(`"${filter.id}" is not a text column`)
      conditions.push(sql`${col}::text ilike ${`%${escapeLike(value)}%`}`)
    } else if (type === 'select') {
      if (columnKind === 'number') numeric(value)
      if (columnKind === 'date') date(value)
      if (columnKind === 'boolean' && value !== 'true' && value !== 'false') invalid('boolean selection must be true or false')
      conditions.push(sql`${col}::text = ${value}`)
    } else {
      if (columnKind !== type) invalid(`"${filter.id}" is not a ${type} column`)
      if (!value && !to) invalid('a range needs at least one bound')
      const lower = value ? type === 'number' ? numeric(value) : date(value).toISOString() : undefined
      const upper = to ? type === 'number' ? numeric(to) : date(to).toISOString() : undefined
      const exclusiveUpper = type === 'date' && to?.length === 10
        ? new Date(date(to).getTime() + 86_400_000).toISOString() : undefined
      if (lower && upper && (type === 'number' ? Number(lower) > Number(upper) : exclusiveUpper ? lower >= exclusiveUpper : lower > upper)) invalid('range lower bound exceeds upper bound')
      if (lower) conditions.push(sql`${col} >= ${lower}`)
      if (upper) {
        // A date picker selects a calendar day, including every timestamp on that day (UTC).
        if (exclusiveUpper) {
          conditions.push(sql`${col} < ${exclusiveUpper}`)
        } else conditions.push(sql`${col} <= ${upper}`)
      }
    }
  }
  const searchable = Object.values(columns).filter(c => kind(c) === 'text')
  if (query?.search) {
    if (!searchable.length) invalid('search is not supported')
    conditions.push(or(...searchable.map(c => sql`${expression(c)}::text ilike ${`%${escapeLike(query.search)}%`}`))!)
  }
  const seen = new Set<string>()
  const sorting = (query?.sorting ?? []).map(sort => {
    if (seen.has(sort.id)) invalid(`duplicate sorting column "${sort.id}"`)
    seen.add(sort.id)
    const col = expression(own(columns, sort.id))
    return sort.desc ? desc(col) : asc(col)
  })
  return {
    where: and(...conditions),
    whereWith: (existing: SQL | undefined) => and(existing, ...conditions),
    orderBy: (...fallback: (SQL | PgColumn)[]) =>
      query ? [...(sorting.length ? sorting : fallback), asc(tieBreaker)] : fallback,
    capabilities: { columns: Object.keys(columns), search: searchable.length > 0, fields: fieldCapabilities(columns) } satisfies TableCapabilities,
  }
}

export function tableQueryFor(req: Request, res: Response, columns: TableColumns, tieBreaker: PgColumn) {
  const raw = req.query.tableQuery
  const parsed = raw === undefined ? undefined
    : typeof raw === 'string' ? tableQueryParam.safeParse(raw) : tableQuerySchema.safeParse(raw)
  if (parsed && !parsed.success) invalid(parsed.error.issues.map(i => i.message).join('; '))
  const result = compileTableQuery(parsed?.success ? parsed.data : undefined, columns, tieBreaker)
  res.locals.tableCapabilities = result.capabilities
  return result
}

/** Keys are explicit, reviewed allowlists, never client-supplied property names. */
export function tableColumns<T extends object, K extends keyof T>(table: T, keys: readonly K[]): TableColumns {
  return Object.fromEntries(keys.map(key => [key, table[key]])) as TableColumns
}
