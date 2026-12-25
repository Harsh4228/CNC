import type { RowData } from '@tanstack/react-table'

export type TableFilterType = 'text' | 'select' | 'number' | 'date'
export interface TableFilter {
  id: string
  type: TableFilterType
  value: string
  to?: string
}
export interface TableQueryState {
  page: number
  pageSize: number
  search: string
  sorting: { id: string; desc: boolean }[]
  filters: TableFilter[]
}
/** The kind of a server column, and the fixed values of an enum column (status, type…) */
export interface TableFieldCapability {
  type: 'text' | 'number' | 'date' | 'boolean'
  options?: string[]
}
export interface TableCapabilities {
  columns: string[]
  search: boolean
  /** Per column: what the Filters button may offer (sent by the API with the list) */
  fields?: Record<string, TableFieldCapability>
}
export interface TableRequestParams {
  page: number
  pageSize: number
  search: string
  tableQuery: string
}

declare module '@tanstack/react-table' {
  interface ColumnMeta<TData extends RowData, TValue> {
    label?: string
    filterType?: TableFilterType
    /** Values offered for a `select` filter (default: the API's enum values, or the values in a local list) */
    filterOptions?: { label: string; value: string }[]
    /** false: the column is not offered in the Filters button */
    filterable?: boolean
    csvValue?: (row: TData, value: TValue) => unknown
    /** `actions` column merged beside the edit pencil: px its buttons need (default: one ⋯ / icon button) */
    actionsWidth?: number
  }
}

export const initialTableQuery = (): TableQueryState => ({
  page: 1, pageSize: 20, search: '', sorting: [], filters: [],
})

export function tableRequestParams(state: TableQueryState): TableRequestParams {
  return {
    page: state.page,
    pageSize: state.pageSize,
    search: state.search,
    tableQuery: JSON.stringify({ search: state.search, sorting: state.sorting, filters: state.filters }),
  }
}

export function inferFilterType(id: string, values: unknown[]): TableFilterType {
  const sample = values.find((value) => value !== null && value !== undefined && value !== '')
  if (typeof sample === 'boolean' || /(?:status|priority|category|type)$/i.test(id) || /^is[A-Z]/.test(id)) return 'select'
  if (sample instanceof Date || /(?:Date|At|On)$/.test(id) && typeof sample === 'string' && !Number.isNaN(Date.parse(sample))) return 'date'
  if (typeof sample === 'number' || /(?:amount|qty|quantity|price|rate|cost|balance|percent|days|minutes|hours|stock|edges|total|count|sequence)/i.test(id) && typeof sample === 'string' && sample.trim() !== '' && Number.isFinite(Number(sample))) return 'number'
  return 'text'
}

export function matchesTableFilter(value: unknown, filter: TableFilter): boolean {
  const text = value === null || value === undefined ? '' : String(value)
  if (filter.type === 'text') return text.toLocaleLowerCase().includes(filter.value.toLocaleLowerCase())
  if (filter.type === 'select') return text.toLocaleLowerCase() === filter.value.toLocaleLowerCase()
  if (value === null || value === undefined || text === '') return false
  if (filter.type === 'number') {
    const number = Number(value)
    return Number.isFinite(number)
      && (!filter.value || number >= Number(filter.value))
      && (!filter.to || number <= Number(filter.to))
  }
  const date = value instanceof Date ? value : new Date(text)
  if (Number.isNaN(date.getTime())) return false
  const day = date.toISOString().slice(0, 10)
  return (!filter.value || day >= filter.value) && (!filter.to || day <= filter.to)
}

export function updateDateRange(from: string, to: string, changed: 'from' | 'to'): [string, string] {
  if (from && to && from > to) return changed === 'from' ? [from, ''] : ['', to]
  return [from, to]
}

export function compareTableValues(a: unknown, b: unknown, type: TableFilterType): number {
  const leftEmpty = a === null || a === undefined || a === ''
  const rightEmpty = b === null || b === undefined || b === ''
  if (leftEmpty || rightEmpty) return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1
  if (type === 'number') {
    const left = Number(a), right = Number(b)
    if (Number.isFinite(left) && Number.isFinite(right)) return left - right
  }
  if (type === 'date') {
    const left = new Date(String(a)).getTime(), right = new Date(String(b)).getTime()
    if (Number.isFinite(left) && Number.isFinite(right)) return left - right
  }
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' })
}

export function csvCell(value: unknown): string {
  let text = value instanceof Date ? value.toISOString() : value === null || value === undefined ? '' : String(value)
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function createTableCsv(headers: string[], rows: unknown[][]): string {
  return '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

export async function collectTableExport<T>(
  state: TableQueryState,
  fetchPage: (params: TableRequestParams) => Promise<{ items: T[]; total: number; totalPages?: number; pageSize?: number }>,
): Promise<T[]> {
  const first = await fetchPage(tableRequestParams({ ...state, page: 1, pageSize: 500 }))
  const pageSize = first.pageSize ?? 500
  if (!Number.isInteger(first.total) || first.total < 0 || !Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error('The server returned invalid pagination for this export.')
  }
  const rows = [...first.items]
  const pages = Math.ceil(first.total / pageSize)
  for (let page = 2; page <= pages; page++) {
    const next = await fetchPage(tableRequestParams({ ...state, page, pageSize }))
    if (next.total !== first.total || !next.items.length) {
      throw new Error('Records changed while exporting. Please retry to get a complete export.')
    }
    rows.push(...next.items)
  }
  if (rows.length !== first.total) throw new Error('The server did not return every matching record. Export cancelled.')
  const ids = rows.map((row) => row && typeof row === 'object' ? Reflect.get(row, 'id') : undefined)
  if (ids.every((id) => typeof id === 'string' || typeof id === 'number') && new Set(ids).size !== ids.length) {
    throw new Error('The server returned duplicate records while exporting. Please retry.')
  }
  return rows
}
