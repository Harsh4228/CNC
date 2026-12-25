import React from 'react'
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type Column, type ColumnDef, type ColumnOrderState, type ColumnSizingState, type RowSelectionState, type VisibilityState,
} from '@tanstack/react-table'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { MachineLoader } from './MachineLoader'
import { ActiveFilterChips, FiltersButton, humanizeValue, TableSelect, type FilterField } from './DataTableFilters'
import {
  compareTableValues, createTableCsv, inferFilterType, initialTableQuery, matchesTableFilter,
  type TableCapabilities, type TableFilter, type TableQueryState,
} from './tableQuery'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Download, Inbox, Search, Settings2, SquarePen, X } from 'lucide-react'
import { todayISO } from '@/lib/dates'

export interface DataTableProps<TData, TValue = unknown> {
  tableId?: string
  columns?: ColumnDef<TData, TValue>[]
  data: TData[]
  isLoading?: boolean
  error?: string
  onRetry?: () => void
  pagination?: { page: number; limit: number; total: number; totalPages: number }
  onPageChange?: (page: number) => void
  searchable?: boolean
  onSearch?: (value: string) => void
  searchPlaceholder?: string
  emptyMessage?: string
  toolbar?: React.ReactNode
  /** The page's own filters (pickers the columns cannot give, e.g. vendor), shown inside the Filters panel */
  filters?: React.ReactNode
  /** How many of the page's own filters are on (counted on the Filters button) */
  filtersCount?: number
  /** Clears the page's own filters (the panel's Clear filters / the toolbar's Clear all) */
  onClearFilters?: () => void
  onRowClick?: (row: TData) => void
  /** A pencil button at the start of each row (the list's one Edit action) */
  onEdit?: (row: TData) => void
  /** Rows that may be edited (default: all) — the others show no pencil */
  canEditRow?: (row: TData) => boolean
  serverQuery?: TableQueryState
  onQueryChange?: (query: TableQueryState) => void
  capabilities?: TableCapabilities
  onExport?: () => Promise<NoInfer<TData>[]>
  enableRowSelection?: boolean
  onSelectionChange?: (rows: TData[]) => void
  getRowId?: (row: TData, index: number) => string
  stickyHeader?: boolean
  className?: string
}

interface TablePreferences {
  visibility: VisibilityState
  order: ColumnOrderState
  sizing: ColumnSizingState
  pageSize: number
}

const pageSizes = [10, 20, 50, 100]

function isVisibility(value: unknown): value is VisibilityState {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.values(value).every((item) => typeof item === 'boolean')
}

function isSizing(value: unknown): value is ColumnSizingState {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.values(value).every((item) => typeof item === 'number' && Number.isFinite(item) && item > 0)
}

function readPreferences(raw: string): TablePreferences {
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid table preferences.')
  const p = parsed as Record<string, unknown>
  if (!isVisibility(p.visibility)
    || !Array.isArray(p.order) || !p.order.every((v) => typeof v === 'string')
    || !isSizing(p.sizing)
    || typeof p.pageSize !== 'number' || !pageSizes.includes(p.pageSize)) {
    throw new Error('Invalid table preferences.')
  }
  return { visibility: p.visibility, order: p.order, sizing: p.sizing, pageSize: p.pageSize }
}

function automaticColumns<T, TValue>(data: T[]): ColumnDef<T, TValue>[] {
  const first = data[0]
  if (!first || typeof first !== 'object') return []
  return Object.entries(first).filter(([, value]) => value === null || typeof value !== 'object' || value instanceof Date)
    .map(([key]) => ({
      id: key,
      accessorFn: (row) => Reflect.get(Object(row), key),
      header: key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '),
      cell: ({ getValue }) => {
        const value = getValue()
        return value instanceof Date ? value.toLocaleDateString() : value === null || value === undefined ? '—' : String(value)
      },
    }))
}

function columnLabel<T>(column: Column<T, unknown>): string {
  return column.columnDef.meta?.label
    ?? (typeof column.columnDef.header === 'string' && column.columnDef.header ? column.columnDef.header
      // No header text (e.g. an "actions" column): a readable name from its id
      : column.id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()))
}

const DEFAULT_COLUMN_SIZE = 180
/** Measured cell content never widens a column past this, and only this many passes run per data change */
const MAX_MEASURED_WIDTH = 480
const MAX_MEASURE_PASSES = 3

/** Width of a header word as the browser draws it (13 px Inter semibold); a letter-count guess where there is no canvas */
let measureCtx: CanvasRenderingContext2D | null | undefined
const headerWordCache = new Map<string, number>()
function headerTextWidth(word: string): number {
  const hit = headerWordCache.get(word)
  if (hit !== undefined) return hit
  if (measureCtx === undefined) {
    try { measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null } catch { measureCtx = null }
    if (measureCtx) measureCtx.font = "600 13px Inter, system-ui, sans-serif"
  }
  const w = measureCtx ? Math.ceil(measureCtx.measureText(word).width * 1.04) : word.length * 8.5
  headerWordCache.set(word, w)
  return w
}

/** Narrowest a column may get before the table scrolls sideways: its header stays on whole words. */
function headerMinWidth(header: unknown): number {
  const label = typeof header === 'string' ? header : ''
  const longestWord = label.split(/\s+/).reduce((n, w) => Math.max(n, headerTextWidth(w)), 0)
  // Room for the header's longest word on one line (measured in the header font) plus the cell padding and the ↑↓
  // pair (~58 px: 24 padding, 4 gap, ~22 arrows, 8 spare); longer headers wrap onto more lines, never mid-word
  const fromHeader = label ? Math.min(200, longestWord + 58) : 56
  return label ? Math.max(72, Math.round(fromHeader)) : 64
}

/** Rough width of text at 14 px: capitals and digits are wider than small letters (ALL-CAPS names need more room) */
const textWidth = (text: string) => {
  let px = 0
  for (const ch of text) px += /[A-Z0-9@#%&MW]/.test(ch) ? 8.8 : /[\s.,:;'|il-]/.test(ch) ? 4 : 7.2
  return px
}

/**
 * How wide a column's data needs to be, read from its values (first 100 rows): `min` keeps the longest word on one
 * line (a name never breaks "Administrato / r"), `preferred` gives typical text one line. Empty columns need
 * nothing, so they stay at their header's width. Cell padding is 24 px.
 */
export function contentWidths(values: unknown[]): { min: number; preferred: number } {
  let longestWord = 0, total = 0, filled = 0
  for (const value of values.slice(0, 100)) {
    if (value === null || value === undefined || typeof value === 'object') continue
    const text = String(value).trim()
    // Ids and ISO timestamps are shown as names / short dates by their cells: they say nothing about the width
    if (!text || text === '-' || text === '—' || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text) || /^\d{4}-\d{2}-\d{2}T/.test(text)) continue
    filled++
    total += Math.min(textWidth(text), 420)
    for (const word of text.split(/\s+/)) longestWord = Math.max(longestWord, Math.min(textWidth(word), 200))
  }
  if (!filled) return { min: 0, preferred: 0 }
  return {
    min: Math.min(224, Math.ceil(longestWord) + 24),
    preferred: Math.min(360, Math.ceil(total / filled) + 24),
  }
}

function columnMinWidth<T>(column: Column<T, unknown>): number {
  // Columns without header text (photo, icon actions) stay narrow: a 40px thumbnail + padding
  return Math.max(headerMinWidth(column.columnDef.header), column.columnDef.minSize ?? (column.columnDef.header === '' ? 64 : 80))
}

export function DataTable<TData, TValue = unknown>({
  tableId, columns, data: incomingData, isLoading, error, onRetry, pagination: incomingPagination, onPageChange,
  searchable = true, onSearch, searchPlaceholder = 'Search all columns…', emptyMessage = 'No records found.',
  toolbar, filters: pageFilters, filtersCount = 0, onClearFilters, onRowClick, onEdit, canEditRow, serverQuery, onQueryChange, capabilities: incomingCapabilities, onExport,
  enableRowSelection = false, onSelectionChange, getRowId, stickyHeader = true, className,
}: DataTableProps<TData, TValue>) {
  const [localQuery, setLocalQuery] = React.useState(initialTableQuery)
  // Smooth reloads: while a new sort / page / search loads, the rows already on screen stay (dimmed, with a
  // progress line) instead of the whole table turning into a loader. Only the very first load shows the loader.
  const [kept, setKept] = React.useState({ data: incomingData, pagination: incomingPagination })
  if (!isLoading && !error && (kept.data !== incomingData || kept.pagination !== incomingPagination)) {
    setKept({ data: incomingData, pagination: incomingPagination })
  }
  const refreshing = !!isLoading && !error && kept.data.length > 0
  const data = refreshing ? kept.data : incomingData
  const pagination = refreshing && kept.pagination
    ? { ...kept.pagination, page: serverQuery?.page ?? kept.pagination.page }
    : incomingPagination
  const loadingFirst = !!isLoading && !refreshing
  // The list's sort / search abilities come with its data: while a new page loads they are briefly missing, which
  // must not flash "sorting unavailable" or drop the sort arrows — the last known ones stay until the data is back
  const [keptCapabilities, setKeptCapabilities] = React.useState(incomingCapabilities)
  if (incomingCapabilities && incomingCapabilities !== keptCapabilities) setKeptCapabilities(incomingCapabilities)
  const capabilities = incomingCapabilities ?? (isLoading ? keptCapabilities : undefined)
  const query = serverQuery ?? localQuery
  const server = !!serverQuery || !!onPageChange
  const [searchValue, setSearchValue] = React.useState(query.search)
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({})
  const [columnOrder, setColumnOrder] = React.useState<ColumnOrderState>([])
  const [columnSizing, setColumnSizing] = React.useState<ColumnSizingState>({})
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({})
  const [exporting, setExporting] = React.useState(false)
  const [preferencesFor, setPreferencesFor] = React.useState<string>()
  const [storageFailed, setStorageFailed] = React.useState(false)
  const generatedId = React.useId()
  const searchId = `${generatedId}-search`
  const selectionCallback = React.useRef(onSelectionChange)
  const previousSelection = React.useRef<string[]>([])
  selectionCallback.current = onSelectionChange
  const changeQuery = React.useCallback((patch: Partial<TableQueryState>, resetPage = true) => {
    const next = { ...query, ...patch, ...(resetPage ? { page: 1 } : {}) }
    if (serverQuery) onQueryChange?.(next)
    else setLocalQuery(next)
    if (resetPage && !serverQuery && onPageChange) onPageChange(1)
  }, [query, serverQuery, onQueryChange, onPageChange])

  React.useEffect(() => { setSearchValue(query.search) }, [query.search])
  React.useEffect(() => {
    if (server && capabilities?.search === false) setSearchValue(query.search)
  }, [server, capabilities?.search, query.search])
  // Opened from the top bar search (…?q=GRN-0012): the list starts searched for it
  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q')
    if (searchable && q && !(server && capabilities?.search === false)) setSearchValue(server ? q.slice(0, 200) : q)
    // The URL supplies only the initial search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  React.useEffect(() => {
    if (server && (isLoading || capabilities?.search === false)) return
    if (searchValue === query.search) return
    const timer = setTimeout(() => {
      changeQuery({ search: searchValue })
      onSearch?.(searchValue)
    }, server || onSearch ? 300 : 0)
    return () => clearTimeout(timer)
  }, [searchValue, query.search, changeQuery, server, onSearch, capabilities?.search, isLoading])

  React.useEffect(() => {
    setStorageFailed(false)
    setColumnVisibility({})
    setColumnOrder([])
    setColumnSizing({})
    if (!tableId) { setPreferencesFor(undefined); return }
    try {
      const saved = localStorage.getItem(`cnc-table-v1:${tableId}`)
      if (saved) {
        const p = readPreferences(saved)
        setColumnVisibility(p.visibility)
        setColumnOrder(p.order)
        setColumnSizing(p.sizing)
        if (serverQuery) onQueryChange?.({ ...serverQuery, page: 1, pageSize: p.pageSize })
        else setLocalQuery((current) => ({ ...current, page: 1, pageSize: p.pageSize }))
      }
    } catch (e) {
      setStorageFailed(true)
      toast({ title: 'Table preferences could not be restored', description: e instanceof Error ? e.message : 'Browser storage is unavailable.', variant: 'destructive' })
    }
    setPreferencesFor(tableId)
    // Preferences are restored once per table, not whenever its query changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId])

  React.useEffect(() => {
    if (!tableId || preferencesFor !== tableId || storageFailed) return
    try {
      localStorage.setItem(`cnc-table-v1:${tableId}`, JSON.stringify({
        visibility: columnVisibility, order: columnOrder, sizing: columnSizing, pageSize: query.pageSize,
      }))
    } catch (e) {
      setStorageFailed(true)
      toast({ title: 'Table preferences could not be saved', description: e instanceof Error ? e.message : 'Browser storage is unavailable.', variant: 'destructive' })
    }
  }, [tableId, preferencesFor, storageFailed, columnVisibility, columnOrder, columnSizing, query.pageSize])

  const sourceColumns = React.useMemo(() => columns ?? automaticColumns<TData, TValue>(data), [columns, data])
  const preparedColumns = React.useMemo(() => sourceColumns.map((column): ColumnDef<TData, TValue> => {
    const id = column.id ?? ('accessorKey' in column ? String(column.accessorKey) : undefined)
    if (!id) return column
    const values = data.map((row, index) => {
      if ('accessorFn' in column && column.accessorFn) return column.accessorFn(row, index)
      const key = 'accessorKey' in column ? String(column.accessorKey) : id
      return key.split('.').reduce<unknown>((current, part) => current && typeof current === 'object' ? Reflect.get(current, part) : undefined, row)
    })
    const type = column.meta?.filterType ?? inferFilterType(id, values)
    const allowed = !server || !!capabilities?.columns.includes(id)
    // Width from the header AND the data: the header's longest word, the cells' longest word (no mid-word breaks),
    // and room for typical text — unless the page set a size itself. Spare width then goes to the text columns,
    // and when space is short they shrink back to these minimums before a scrollbar appears.
    const content = contentWidths(values)
    const minSize = Math.max(headerMinWidth(column.header), column.minSize ?? (column.header === '' ? 64 : 80), column.header === '' ? 0 : content.min)
    // A size set by the page is a ceiling, not a promise: an empty column shrinks to its header, a sparse one to its
    // data (+ room for an icon) — so wide-but-empty columns stop squeezing the busy ones into two lines
    const fromData = Math.max(minSize, content.preferred)
    const preferred = column.size === undefined ? fromData
      : content.preferred === 0 && column.header !== '' ? minSize
      : Math.min(column.size, fromData + 24)
    return {
      ...column,
      id,
      minSize,
      size: Math.max(preferred, minSize),
      meta: { ...column.meta, filterType: type },
      enableSorting: column.enableSorting !== false && allowed,
      enableColumnFilter: column.enableColumnFilter !== false && allowed,
      sortDescFirst: false,
      sortingFn: column.sortingFn ?? ((a, b, columnId) => compareTableValues(a.getValue(columnId), b.getValue(columnId), type)),
      filterFn: (row, columnId, filter: TableFilter) => matchesTableFilter(row.getValue(columnId), filter),
    }
  }), [sourceColumns, data, server, capabilities])

  const rowId = React.useCallback((row: TData, index: number) => {
    if (getRowId) return getRowId(row, index)
    const id: unknown = row && typeof row === 'object' ? Reflect.get(row, 'id') : undefined
    return typeof id === 'string' || typeof id === 'number' ? String(id) : String(index)
  }, [getRowId])

  const table = useReactTable({
    data,
    columns: preparedColumns,
    defaultColumn: { size: DEFAULT_COLUMN_SIZE, minSize: 80, maxSize: 800 },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getColumnCanGlobalFilter: (column) => !!column.accessorFn,
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    manualPagination: server,
    manualSorting: server,
    manualFiltering: server || !!onSearch,
    pageCount: pagination?.totalPages,
    autoResetPageIndex: false,
    enableMultiSort: true,
    enableRowSelection: enableRowSelection && !!onSelectionChange,
    columnResizeMode: 'onChange',
    getRowId: rowId,
    state: {
      pagination: { pageIndex: (pagination?.page ?? query.page) - 1, pageSize: pagination?.limit ?? query.pageSize },
      sorting: query.sorting,
      globalFilter: query.search,
      columnFilters: query.filters.map((filter) => ({ id: filter.id, value: filter })),
      columnVisibility, columnOrder, columnSizing, rowSelection,
    },
    globalFilterFn: (row, columnId, value: string) => String(row.getValue(columnId) ?? '').toLocaleLowerCase().includes(value.toLocaleLowerCase()),
    onColumnVisibilityChange: setColumnVisibility,
    onColumnOrderChange: setColumnOrder,
    onColumnSizingChange: setColumnSizing,
    onRowSelectionChange: setRowSelection,
    onSortingChange: (updater) => changeQuery({ sorting: typeof updater === 'function' ? updater(query.sorting) : updater }),
  })

  const filteredCount = table.getFilteredRowModel().rows.length
  const total = server ? pagination?.total ?? data.length : filteredCount
  const pageSize = pagination?.limit ?? query.pageSize
  const page = pagination?.page ?? query.page
  const totalPages = Math.max(1, server ? pagination?.totalPages ?? 1 : Math.ceil(total / pageSize))
  const leafColumns = table.getAllLeafColumns()
  const visibleColumns = table.getVisibleLeafColumns()
  // Column widths in px: the header's whole words fit; a column someone resized (or the page sized) keeps that size.
  // The table is at least as wide as the screen area and scrolls sideways when the columns need more.
  // A column is at least as wide as cell content that cannot wrap (buttons, chips, dates): measured from the drawn
  // cells (below), so three buttons never spill out of their column and push the table sideways
  const [measuredWidths, setMeasuredWidths] = React.useState<Record<string, number>>({})
  const columnWidth = (column: Column<TData, unknown>) =>
    Math.max(columnMinWidth(column), column.getSize(), measuredWidths[column.id] ?? 0)
  const selectionEnabled = enableRowSelection && !!onSelectionChange
  // With a pencil, the page's own row menu (the `actions` column) moves into the same Action column, right after
  // the pencil: one action column per table, not "Action" at the start and "Actions" at the end
  const mergedActions = onEdit ? visibleColumns.find((c) => c.id === 'actions') : undefined
  const shownColumns = mergedActions ? visibleColumns.filter((c) => c !== mergedActions) : visibleColumns
  // Pencil alone: 68 px. With the page's row buttons merged in: cell padding + pencil + gap (60 px) plus their width —
  // `meta.actionsWidth` of the `actions` column when its buttons are wider (e.g. "Approve" beside the ⋯), else one icon (44 px)
  const EDIT_COL = mergedActions ? 60 + (mergedActions.columnDef.meta?.actionsWidth ?? 44) : 68
  const tableWidth = shownColumns.reduce((sum, c) => sum + columnWidth(c), 0) + (selectionEnabled ? 48 : 0) + (onEdit ? EDIT_COL : 0)
  // Spare width (table narrower than its box) goes to the text columns only. Icon / action columns (no header text
  // or not resizable), the checkbox and pencil columns, and columns someone resized keep their width; otherwise
  // the browser spreads the spare over every column and a photo column next to the checkbox becomes a wide gap.
  const boxRef = React.useRef<HTMLDivElement>(null)
  const [boxWidth, setBoxWidth] = React.useState(0)
  // Measure the header-less columns once their cells are drawn (and again when the rows change)
  // Measuring passes since the rows last changed: widening can never run away (a few passes settle any table)
  const measurePasses = React.useRef({ data: null as unknown, passes: 0 })
  React.useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    if (measurePasses.current.data !== data) measurePasses.current = { data, passes: 0 }
    if (measurePasses.current.passes >= MAX_MEASURE_PASSES) return
    const found: Record<string, number> = {}
    box.querySelectorAll<HTMLElement>('td[data-measure]').forEach((td) => {
      // Only content that cannot wrap and really sticks out (buttons, chips, dates) widens a column; text just wraps.
      // A full-width block (e.g. a right-aligned amount) is as wide as its cell by definition: that is not overflow
      // — counting it would widen the column on every pass, for ever.
      const child = td.firstElementChild instanceof HTMLElement ? td.firstElementChild : null
      const inner = child && child.scrollWidth > child.clientWidth + 1 ? child.scrollWidth + 24 : 0
      const needed = Math.min(MAX_MEASURED_WIDTH, Math.ceil(Math.max(inner, td.scrollWidth)))
      if (needed <= td.clientWidth + 1) return
      const id = td.dataset.measure as string
      found[id] = Math.max(found[id] ?? 0, needed)
    })
    setMeasuredWidths((current) => {
      const changed = Object.entries(found).some(([id, w]) => Math.abs((current[id] ?? 0) - w) > 2 && w > (current[id] ?? 0))
      if (!changed) return current
      measurePasses.current.passes += 1
      return { ...current, ...Object.fromEntries(Object.entries(found).filter(([id, w]) => w > (current[id] ?? 0))) }
    })
  })
  React.useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const measure = () => setBoxWidth(box.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const keepsWidth = (column: Column<TData, unknown>) => column.columnDef.header === '' || column.columnDef.enableResizing === false
    || columnSizing[column.id] !== undefined
  const fixedWidth = shownColumns.filter(keepsWidth).reduce((sum, c) => sum + columnWidth(c), 0) + (selectionEnabled ? 48 : 0) + (onEdit ? EDIT_COL : 0)
  const flexWidth = tableWidth - fixedWidth
  const innerWidth = Math.max(0, boxWidth - 2) // the table's 1px border on each side
  const spread = innerWidth > tableWidth && flexWidth > 0 ? (innerWidth - fixedWidth) / flexWidth : 1
  // Too wide for the box: the text columns first give up their extra width (down to their minimum — the header's
  // longest word; cells wrap) before a sideways scrollbar appears. Only below the minimums does the table scroll.
  // A column's floor: its header / data minimum, or what its unwrappable content measured, whichever is wider
  const floorOf = (c: Column<TData, unknown>) => Math.max(columnMinWidth(c), measuredWidths[c.id] ?? 0)
  const flexMin = shownColumns.filter((c) => !keepsWidth(c)).reduce((sum, c) => sum + floorOf(c), 0)
  const shrink = innerWidth > 0 && innerWidth < tableWidth && flexWidth > flexMin
    ? Math.max(0, (innerWidth - fixedWidth - flexMin) / (flexWidth - flexMin)) : 1
  const shownWidth = (column: Column<TData, unknown>) => {
    const width = columnWidth(column)
    if (keepsWidth(column)) return width
    if (spread > 1) return Math.floor(width * spread)
    if (shrink < 1) { const min = floorOf(column); return Math.floor(min + (width - min) * shrink) }
    return width
  }
  const shownTableWidth = spread > 1 ? innerWidth : shrink < 1 ? Math.max(innerWidth, fixedWidth + flexMin) : tableWidth

  React.useEffect(() => {
    if (!server && query.page > totalPages) setLocalQuery((current) => ({ ...current, page: totalPages }))
    else if (serverQuery && pagination?.page === serverQuery.page && !isLoading && !error && serverQuery.page > totalPages) {
      onQueryChange?.({ ...serverQuery, page: totalPages })
    }
  }, [server, query.page, totalPages, serverQuery, pagination?.page, isLoading, error, onQueryChange])

  React.useEffect(() => { setRowSelection({}) }, [query.page, query.pageSize, query.search, query.sorting, query.filters, pagination?.page, pagination?.limit])
  React.useEffect(() => {
    const selected = data.map((row, index) => ({ row, id: rowId(row, index) })).filter(({ id }) => rowSelection[id])
    const ids = selected.map(({ id }) => id)
    if (ids.length === previousSelection.current.length
      && ids.every((id, index) => id === previousSelection.current[index])) return
    previousSelection.current = ids
    selectionCallback.current?.(selected.map(({ row }) => row))
  }, [rowSelection, data, rowId])

  // With a pencil, the row-action buttons live in the Action column beside it: in the Columns menu they are listed
  // last, can be shown / hidden, but not moved (their place is fixed); the other columns move among themselves
  const rowActionsColumn = onEdit ? leafColumns.find((column) => column.id === 'actions') : undefined
  const movableColumns = rowActionsColumn ? leafColumns.filter((column) => column !== rowActionsColumn) : leafColumns
  const moveColumn = (id: string, direction: -1 | 1) => {
    const order = movableColumns.map((column) => column.id)
    const from = order.indexOf(id), to = from + direction
    if (from < 0 || to < 0 || to >= order.length) return
    ;[order[from], order[to]] = [order[to], order[from]]
    setColumnOrder(rowActionsColumn ? [...order, rowActionsColumn.id] : order)
  }
  const clearFilters = () => {
    setSearchValue('')
    changeQuery({ search: '', sorting: [], filters: [] })
    onSearch?.('')
    onClearFilters?.()
  }
  // What the Filters button offers: every column with a value to compare (not photos / actions / computed text
  // joins), that the list can filter on (server lists: only what the API advertises, with the API's kind / values)
  const filterFields = React.useMemo((): FilterField[] => leafColumns.flatMap((column): FilterField[] => {
    const meta = column.columnDef.meta
    if (meta?.filterable === false || column.columnDef.enableColumnFilter === false || !column.accessorFn || column.id === 'actions') return []
    const label = columnLabel(column)
    const api = server ? capabilities?.fields?.[column.id] : undefined
    if (server && (!capabilities?.columns.includes(column.id) || !api)) return []
    const explicit = meta?.filterOptions
    if (api?.type === 'boolean') return [{ id: column.id, label, kind: 'select', options: explicit ?? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] }]
    if (api?.type === 'date' || !api && meta?.filterType === 'date') return [{ id: column.id, label, kind: 'date' }]
    if (api?.type === 'number' || !api && meta?.filterType === 'number') {
      return column.id === 'id' || /Id$/.test(column.id) ? [] : [{ id: column.id, label, kind: 'number' }]
    }
    if (explicit || api?.options) {
      return [{ id: column.id, label, kind: 'select', options: explicit ?? api!.options!.map((v) => ({ value: v, label: humanizeValue(v) })) }]
    }
    // Ids are not something people type in; free text is only offered where the page asked for a select or the
    // API has the column as plain text
    if (column.id === 'id' || /Id$/.test(column.id)) return []
    if (!server && meta?.filterType === 'select') {
      const values = Array.from(new Set(data.map((row, index) => column.accessorFn!(row, index))
        .filter((v) => v !== null && v !== undefined && v !== '').map(String))).sort().slice(0, 50)
      return values.length > 1 ? [{ id: column.id, label, kind: 'select', options: values.map((v) => ({ value: v, label: humanizeValue(v) })) }] : []
    }
    return api?.type === 'text' ? [{ id: column.id, label, kind: 'text' }] : []
  }), [leafColumns, server, capabilities, data])
  const goToPage = (nextPage: number) => {
    if (server && !serverQuery) onPageChange?.(nextPage)
    else changeQuery({ page: nextPage }, false)
  }
  const exportCsv = async () => {
    setExporting(true)
    try {
      const rows = server ? await onExport?.() : table.getSortedRowModel().rows.map((row) => row.original)
      if (!rows) throw new Error('Full-dataset export is not configured for this table.')
      const exportColumns = visibleColumns.filter((column) => !!column.accessorFn)
      const csv = createTableCsv(exportColumns.map(columnLabel), rows.map((row, index) => exportColumns.map((column) => {
        const value = column.accessorFn?.(row, index)
        return column.columnDef.meta?.csvValue ? column.columnDef.meta.csvValue(row, value) : value
      })))
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${tableId ?? 'table'}-${todayISO()}.csv`
      document.body.append(anchor)
      try { anchor.click() } finally { anchor.remove(); URL.revokeObjectURL(url) }
    } catch (e) {
      toast({ title: 'Could not export table', description: e instanceof Error ? e.message : 'Please try again.', variant: 'destructive' })
    } finally { setExporting(false) }
  }

  return (
    <div className={cn('dt-shell min-w-0 max-w-full space-y-4 rounded-xl border border-border/70 bg-card p-4 shadow-[0_1px_3px_hsl(var(--foreground)/0.06),0_4px_16px_hsl(var(--foreground)/0.04)] sm:p-5', className)} aria-busy={isLoading} data-table-id={tableId}>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
        {searchable && (
          <div className="relative w-full min-w-0 sm:w-80">
            <label htmlFor={searchId} className="sr-only">{searchPlaceholder}</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input id={searchId} placeholder={searchPlaceholder} value={searchValue} maxLength={server ? 200 : undefined} onChange={(e) => setSearchValue(e.target.value)}
              className="pl-9 pr-9" disabled={server && capabilities?.search === false} />
            {searchValue && !(server && capabilities?.search === false) && <button type="button" aria-label="Clear search" onClick={() => setSearchValue('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><X className="h-4 w-4" /></button>}
          </div>
        )}
        {/* One Filters button next to the search: a panel with the date range and a filter per column (and the
            page's own pickers); each list offers only the fields it can filter on */}
        <FiltersButton fields={filterFields} filters={query.filters} onChange={(filters) => changeQuery({ filters })}
          extra={pageFilters} extraCount={filtersCount} onClearExtra={onClearFilters} />
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {toolbar}
          {(query.search || query.filters.length > 0 || query.sorting.length > 0 || filtersCount > 0) && <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>Clear all</Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm"><Settings2 className="mr-1.5 h-4 w-4" />Columns</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto">
              <DropdownMenuLabel>Show, hide and reorder columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {movableColumns.map((column, index) => <div key={column.id} className="flex items-center gap-2 px-2 py-1">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={column.getIsVisible()}
                    disabled={column.getIsVisible() && visibleColumns.length === 1 || !column.getCanHide()}
                    onChange={column.getToggleVisibilityHandler()} />
                  <span className="truncate">{columnLabel(column)}</span>
                </label>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${columnLabel(column)} left`}
                  disabled={index === 0} onClick={() => moveColumn(column.id, -1)}><ArrowLeft className="h-3.5 w-3.5" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${columnLabel(column)} right`}
                  disabled={index === movableColumns.length - 1} onClick={() => moveColumn(column.id, 1)}><ArrowRight className="h-3.5 w-3.5" /></Button>
              </div>)}
              {rowActionsColumn && <label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={rowActionsColumn.getIsVisible()}
                  disabled={!rowActionsColumn.getCanHide()} onChange={rowActionsColumn.getToggleVisibilityHandler()} />
                <span className="min-w-0 flex-1 truncate">Row actions <span className="text-muted-foreground">(beside the pencil)</span></span>
              </label>}
              <DropdownMenuSeparator />
              <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => {
                setColumnVisibility({}); setColumnOrder([]); setColumnSizing({})
              }}>Reset columns</Button>
            </DropdownMenuContent>
          </DropdownMenu>
          {(!server || onExport) && <Button type="button" variant="outline" size="sm" disabled={exporting || isLoading || !!error || total === 0} onClick={() => void exportCsv()}>
            <Download className="mr-1.5 h-4 w-4" />{exporting ? 'Exporting…' : 'Export CSV'}
          </Button>}
        </div>
      </div>

      <ActiveFilterChips fields={filterFields} filters={query.filters} onChange={(filters) => changeQuery({ filters })} />
      {server && !capabilities && <p className="text-xs text-muted-foreground">Header sorting is unavailable for this data source.</p>}
      {/* Not shown on screen (the header arrows show the sort); read out to screen readers when the sort changes */}
      {query.sorting.length > 0 && <p className="sr-only" aria-live="polite">
        Sorted by {query.sorting.map((sort) => {
          const column = table.getColumn(sort.id)
          return `${column ? columnLabel(column) : sort.id} ${sort.desc ? 'descending' : 'ascending'}`
        }).join(', ')}. Shift-click a header to add another sort.
      </p>}
      {selectionEnabled && Object.values(rowSelection).some(Boolean) && <p className="text-xs text-muted-foreground" aria-live="polite">{Object.keys(rowSelection).filter((key) => rowSelection[key]).length} selected on this page</p>}
      <div ref={boxRef} className="min-w-0 max-w-full [container-type:inline-size]">
        {error ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
          <p className="text-sm text-destructive">{error}</p>{onRetry && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>Try again</Button>}
        </div> : loadingFirst ? <div className="flex min-h-48 items-center rounded-lg border border-border">
          <MachineLoader label="Loading records..." size="sm" />
        </div> : <div className="relative">
          {refreshing && <div role="progressbar" aria-label="Loading records" className="dt-progress pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden rounded-t-lg" />}
          <Table containerClassName={cn(stickyHeader && 'print:overflow-visible', 'transition-opacity duration-200', refreshing && 'opacity-60 [&_tbody]:pointer-events-none')}
          className="table-fixed" style={{ width: spread > 1 || shrink < 1 ? `${shownTableWidth}px` : `max(100%, ${tableWidth}px)` }}>
          <TableHeader className={cn('select-none bg-muted', stickyHeader && 'sticky top-0 z-10 shadow-sm')}>
            {table.getHeaderGroups().map((headerGroup) => <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {selectionEnabled && <TableHead className="w-12 px-3 align-middle" style={{ width: 48 }}>
                <input type="checkbox" className="block h-4 w-4 accent-primary" aria-label="Select all rows on this page" checked={table.getIsAllPageRowsSelected()}
                  ref={(el) => { if (el) el.indeterminate = table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected() }}
                  onChange={table.getToggleAllPageRowsSelectedHandler()} />
              </TableHead>}
              {headerGroup.headers.filter((header) => header.column !== mergedActions).map((header) => {
                const column = header.column, sorted = column.getIsSorted(), label = columnLabel(column)
                return <TableHead key={header.id} colSpan={header.colSpan}
                  style={{ width: shownWidth(column) }}
                  className="relative h-11 min-w-0 px-3 py-1.5 align-middle text-[13px] font-semibold normal-case leading-tight tracking-[0.01em] text-foreground/70"
                  aria-sort={sorted && column.getSortIndex() === 0 ? sorted === 'asc' ? 'ascending' : 'descending' : undefined}>
                  {!header.isPlaceholder && <div className="flex min-h-7 min-w-0 items-center pr-1">
                    {column.getCanSort() ? <button type="button" className="group inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm text-left font-semibold hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                      title={`Sort ${label}. Shift-click to sort multiple columns.`}
                      onClick={(e) => column.toggleSorting(undefined, e.shiftKey)}>
                      <span className="min-w-0 break-words">{flexRender(column.columnDef.header, header.getContext())}</span>
                      {/* ↑↓ pair: both soft when unsorted; the active direction bright, the other faded */}
                      <span aria-hidden="true" className="inline-flex shrink-0 items-center -space-x-1">
                        <ArrowUp data-sort-active={sorted === 'asc' || undefined} strokeWidth={2.25}
                          className={cn('h-3.5 w-3.5', !sorted ? 'opacity-60 group-hover:opacity-100' : sorted === 'asc' ? 'text-primary' : 'opacity-30')} />
                        <ArrowDown data-sort-active={sorted === 'desc' || undefined} strokeWidth={2.25}
                          className={cn('h-3.5 w-3.5', !sorted ? 'opacity-60 group-hover:opacity-100' : sorted === 'desc' ? 'text-primary' : 'opacity-30')} />
                      </span>
                      {sorted && query.sorting.length > 1 && <span aria-hidden="true">{column.getSortIndex() + 1}</span>}
                    </button> : flexRender(column.columnDef.header, header.getContext())}
                  </div>}
                  {column.getCanResize() && <div role="separator" aria-label={`Resize ${label}`} aria-orientation="vertical" aria-valuenow={columnWidth(column)}
                    aria-valuemin={Math.max(columnMinWidth(column), column.columnDef.minSize ?? 80)} aria-valuemax={column.columnDef.maxSize ?? 800}
                    tabIndex={0} onMouseDown={(e) => {
                      // Resizing is a drag: it must not start a text selection across the page (everything turning
                      // blue); the resize cursor stays on until the mouse is let go
                      e.preventDefault()
                      document.documentElement.setAttribute('data-column-resizing', '')
                      window.addEventListener('mouseup', () => document.documentElement.removeAttribute('data-column-resizing'), { once: true })
                      header.getResizeHandler()(e)
                    }} onTouchStart={header.getResizeHandler()}
                    onDoubleClick={() => column.resetSize()} onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                      e.preventDefault()
                      setColumnSizing((current) => ({ ...current, [column.id]: Math.max(columnMinWidth(column), column.columnDef.minSize ?? 80,
                        Math.min(column.columnDef.maxSize ?? 800, columnWidth(column) + (e.key === 'ArrowRight' ? 16 : -16))) }))
                    }} className="absolute bottom-0 right-0 top-0 w-2 cursor-col-resize touch-none bg-transparent hover:bg-primary/20 focus-visible:bg-primary/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring print:hidden" />}
                </TableHead>
              })}
              {/* The Action column is always the last one */}
              {onEdit && <TableHead className="px-3 align-middle text-[13px] font-semibold normal-case tracking-[0.01em] text-foreground/70" style={{ width: EDIT_COL }}>Action</TableHead>}
            </TableRow>)}
          </TableHeader>
          <TableBody className="[&_tr:nth-child(even)]:bg-transparent">
            {table.getRowModel().rows.length > 0 ? table.getRowModel().rows.map((row) => <TableRow key={row.id}
              data-state={row.getIsSelected() ? 'selected' : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => {
                if (e.target !== e.currentTarget || e.key !== 'Enter' && e.key !== ' ') return
                e.preventDefault()
                onRowClick(row.original)
              } : undefined}
              // Clicking / dragging across a row must not paint its text and badges blue (text selection); codes in
              // monospace stay selectable so they can still be copied, and fields inside cells work as usual
              className={cn('select-none data-[state=selected]:!bg-primary/10 [&_.font-mono]:select-text', onRowClick && 'cursor-pointer hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]')}
              onClick={onRowClick ? (e) => {
                const target = e.target
                if (target instanceof Element && target.closest('a,button,input,select,textarea,[role="button"],[role="checkbox"],[role^="menuitem"],[data-no-row-click]')) return
                onRowClick(row.original)
              } : undefined}>
              {selectionEnabled && <TableCell className="w-12 px-3 align-middle"><input type="checkbox" className="block h-4 w-4 accent-primary" aria-label={`Select row ${row.index + 1}`}
                checked={row.getIsSelected()} onChange={row.getToggleSelectedHandler()} /></TableCell>}
              {row.getVisibleCells().filter((cell) => cell.column !== mergedActions).map((cell) => <TableCell key={cell.id} className="break-words px-3 py-2 [&_img]:max-w-full"
                data-measure={columnSizing[cell.column.id] === undefined ? cell.column.id : undefined}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>)}
              {onEdit && <TableCell className="px-3 py-1.5 align-middle">
                {/* Icon buttons side by side; the focus outline only for keyboard use (not left behind after a click / menu) */}
                <div className="flex items-center gap-1 [&_button:focus:not(:focus-visible)]:ring-0 [&_button:focus:not(:focus-visible)]:ring-offset-0 [&_button]:shrink-0">
                  {(canEditRow?.(row.original) ?? true) && <Button type="button" variant="ghost" size="icon" aria-label="Edit" title="Edit"
                    className="h-8 w-8 text-primary hover:bg-primary/10 hover:text-primary" onClick={() => onEdit(row.original)}>
                    <SquarePen className="h-[18px] w-[18px]" />
                  </Button>}
                  {mergedActions && (() => {
                    const cell = row.getVisibleCells().find((c) => c.column === mergedActions)
                    return cell ? flexRender(cell.column.columnDef.cell, cell.getContext()) : null
                  })()}
                </div>
              </TableCell>}
            </TableRow>) : <TableRow><TableCell colSpan={Math.max(1, shownColumns.length + (selectionEnabled ? 1 : 0) + (onEdit ? 1 : 0))} className="h-32 text-center">
              {/* Stays in view when the (empty) table is wider than a phone screen */}
              <div className="sticky left-4 flex w-[min(100%,calc(100cqw-2rem))] flex-col items-center gap-2 text-muted-foreground"><Inbox className="h-8 w-8" /><p className="text-sm">{emptyMessage}</p></div>
            </TableCell></TableRow>}
          </TableBody>
        </Table></div>}
      </div>
      {!error && !loadingFirst && <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Showing {total ? Math.min((page - 1) * pageSize + 1, total) : 0} to {Math.min(page * pageSize, total)} of {total} records
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <TableSelect label="Rows per page" prefix="Records" value={String(pageSize)} disabled={server && !serverQuery}
            options={Array.from(new Set([...pageSizes, pageSize])).sort((a, b) => a - b).map((size) => ({ value: String(size), label: String(size) }))}
            onChange={(v) => changeQuery({ pageSize: Number(v) })} />
          <nav aria-label="Table pagination" className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="icon" className="border-primary/25 text-primary hover:bg-primary/5 disabled:border-border disabled:text-muted-foreground" aria-label="First page" title="First page"
              disabled={page <= 1 || isLoading} onClick={() => goToPage(1)}><ChevronFirst className="h-4 w-4" /></Button>
            <Button type="button" variant="outline" size="icon" className="border-primary/25 text-primary hover:bg-primary/5 disabled:border-border disabled:text-muted-foreground" aria-label="Previous page" title="Previous page"
              disabled={page <= 1 || isLoading} onClick={() => goToPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <span aria-current="page" aria-label={`Page ${page} of ${totalPages}`}
              className="inline-flex h-9 min-w-9 items-center justify-center rounded-md bg-primary px-2 text-sm font-medium text-primary-foreground">{page}</span>
            <Button type="button" variant="outline" size="icon" className="border-primary/25 text-primary hover:bg-primary/5 disabled:border-border disabled:text-muted-foreground" aria-label="Next page" title="Next page"
              disabled={page >= totalPages || isLoading} onClick={() => goToPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
            <Button type="button" variant="outline" size="icon" className="border-primary/25 text-primary hover:bg-primary/5 disabled:border-border disabled:text-muted-foreground" aria-label="Last page" title="Last page"
              disabled={page >= totalPages || isLoading} onClick={() => goToPage(totalPages)}><ChevronLast className="h-4 w-4" /></Button>
          </nav>
        </div>
      </div>}
    </div>
  )
}
