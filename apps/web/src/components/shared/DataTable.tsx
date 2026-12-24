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
import { cn, formatDate } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Calendar } from '@/components/ui/calendar'
import { format, isValid, parseISO } from 'date-fns'
import { MachineLoader } from './MachineLoader'
import {
  compareTableValues, createTableCsv, inferFilterType, initialTableQuery, matchesTableFilter,
  type TableCapabilities, type TableFilter, type TableQueryState,
} from './tableQuery'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Download, Inbox, Search, Settings2, X } from 'lucide-react'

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
  onRowClick?: (row: TData) => void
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

/** A date range on one of the table's date columns, with quick ranges (today, this week, this month…) */
function DateRangeBar({ columns, filters, onChange }: {
  columns: { id: string; label: string }[]; filters: TableFilter[]; onChange: (filters: TableFilter[]) => void
}) {
  const active = filters.find((f) => f.type === 'date' && columns.some((c) => c.id === f.id))
  const [colId, setColId] = React.useState<string | null>(null)
  if (!columns.length) return null
  const id = active?.id ?? colId ?? columns[0].id
  const day = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  const set = (from: string, to: string) => {
    const rest = filters.filter((f) => !(f.type === 'date' && columns.some((c) => c.id === f.id)))
    onChange(from || to ? [...rest, { id, type: 'date', value: from, to: to || undefined }] : rest)
  }
  const now = new Date()
  const quick: { key: string; label: string; range: () => [string, string] }[] = [
    { key: 'today', label: 'Today', range: () => [day(now), day(now)] },
    { key: 'week', label: 'This week', range: () => { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [day(d), day(now)] } },
    { key: 'month', label: 'This month', range: () => [day(new Date(now.getFullYear(), now.getMonth(), 1)), day(now)] },
    { key: 'lastMonth', label: 'Last month', range: () => [day(new Date(now.getFullYear(), now.getMonth() - 1, 1)), day(new Date(now.getFullYear(), now.getMonth(), 0))] },
    { key: 'days30', label: 'Last 30 days', range: () => { const d = new Date(now); d.setDate(d.getDate() - 29); return [day(d), day(now)] } },
    { key: 'year', label: 'This financial year', range: () => { const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; return [day(new Date(fy, 3, 1)), day(now)] } },
  ]
  const label = columns.find((c) => c.id === id)?.label ?? 'Date'
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Date filter">
      {columns.length > 1 && (
        <select aria-label="Which date" className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={id}
          onChange={(e) => { setColId(e.target.value); if (active) { const rest = filters.filter((f) => f !== active); onChange([...rest, { ...active, id: e.target.value }]) } }}>
          {columns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      )}
      <DateRangeField label={columns.length > 1 ? null : label} from={active?.value ?? ''} to={active?.to ?? ''} onChange={set} quick={quick} />
    </div>
  )
}

/** One field showing the date range. It opens quick ranges plus a From and a To calendar; Clear empties it. */
function DateRangeField({ label, from, to, onChange, quick }: {
  /** Which date the range is on (left out when a picker beside it says so) */
  label: string | null
  from: string; to: string; onChange: (from: string, to: string) => void
  quick: { key: string; label: string; range: () => [string, string] }[]
}) {
  const [open, setOpen] = React.useState(false)
  const toDate = (v: string) => { const d = v ? parseISO(v) : undefined; return d && isValid(d) ? d : undefined }
  const ymd = (d: Date | undefined) => (d ? format(d, 'yyyy-MM-dd') : '')
  const fromDate = toDate(from)
  const toDay = toDate(to)
  const set = !!(from || to)
  const picked = quick.find((q) => { const [f, t] = q.range(); return f === from && t === to })
  const value = picked ? picked.label : set ? `${from ? formatDate(from) : 'Any date'} – ${to ? formatDate(to) : 'Any date'}` : 'Any date'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('inline-flex h-9 items-center rounded-md border border-input bg-background shadow-sm', set && 'border-primary/50 bg-primary/5')}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`${label ?? 'Date'}: ${value}`}
            className="inline-flex h-full min-w-[11rem] items-center gap-1.5 rounded-md px-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {label && <span className="text-muted-foreground">{label}:</span>}
            <span className={cn('truncate', set ? 'font-medium text-foreground' : 'text-muted-foreground')}>{value}</span>
            <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
        {set && (
          <button type="button" aria-label="Clear the date filter" onClick={() => onChange('', '')}
            className="mr-1 grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <PopoverContent align="start" className="w-auto p-0">
        <div className="flex flex-col md:flex-row">
          <div className="flex flex-wrap gap-1 border-b p-2 md:w-44 md:flex-col md:flex-nowrap md:border-b-0 md:border-r" role="group" aria-label="Quick ranges">
            {quick.map((q) => (
              <button key={q.key} type="button" onClick={() => { onChange(...q.range()); setOpen(false) }}
                className={cn('rounded-md px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  picked?.key === q.key && 'bg-primary/10 font-medium text-primary')}>
                {q.label}
              </button>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row sm:divide-x">
            <div>
              <p className="px-4 pt-3 text-sm font-medium">From</p>
              <Calendar mode="single" selected={fromDate} defaultMonth={fromDate ?? toDay}
                disabled={toDay ? { after: toDay } : undefined}
                onSelect={(d) => onChange(ymd(d), to)} />
            </div>
            <div>
              <p className="px-4 pt-3 text-sm font-medium">To</p>
              <Calendar mode="single" selected={toDay} defaultMonth={toDay ?? fromDate}
                disabled={fromDate ? { before: fromDate } : undefined}
                onSelect={(d) => onChange(from, ymd(d))} />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <span className="text-xs text-muted-foreground">{set ? value : 'Pick a quick range or the From and To dates'}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={!set} onClick={() => onChange('', '')}>Clear</Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function columnLabel<T>(column: Column<T, unknown>): string {
  return column.columnDef.meta?.label
    ?? (typeof column.columnDef.header === 'string' && column.columnDef.header ? column.columnDef.header : column.id)
}

const DEFAULT_COLUMN_SIZE = 180

/** Narrowest a column may get before the table scrolls sideways: its header stays on whole words. */
function columnMinWidth<T>(column: Column<T, unknown>): number {
  const header = column.columnDef.header
  const label = typeof header === 'string' ? header : ''
  const longestWord = label.split(/\s+/).reduce((n, w) => Math.max(n, w.length), 0)
  // Uppercase 12px header ≈ 8px a letter, plus padding and the sort icon
  const fromHeader = label ? Math.min(220, Math.max(longestWord * 10, Math.ceil(label.length / 2) * 9) + 52) : 56
  return label ? Math.max(104, fromHeader) : 64
}

export function DataTable<TData, TValue = unknown>({
  tableId, columns, data, isLoading, error, onRetry, pagination, onPageChange,
  searchable = true, onSearch, searchPlaceholder = 'Search all columns…', emptyMessage = 'No records found.',
  toolbar, onRowClick, serverQuery, onQueryChange, capabilities, onExport,
  enableRowSelection = false, onSelectionChange, getRowId, stickyHeader = true, className,
}: DataTableProps<TData, TValue>) {
  const [localQuery, setLocalQuery] = React.useState(initialTableQuery)
  const query = serverQuery ?? localQuery
  const server = !!serverQuery || !!pagination && !!onPageChange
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
  // Opened from the top bar search (…?q=GRN-0012): the list starts searched for it
  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q')
    if (q) setSearchValue(q)
  }, [])
  React.useEffect(() => {
    if (searchValue === query.search) return
    const timer = setTimeout(() => {
      changeQuery({ search: searchValue })
      onSearch?.(searchValue)
    }, server || onSearch ? 300 : 0)
    return () => clearTimeout(timer)
  }, [searchValue, query.search, changeQuery, server, onSearch])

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
      return id.split('.').reduce<unknown>((current, key) => current && typeof current === 'object' ? Reflect.get(current, key) : undefined, row)
    })
    const type = column.meta?.filterType ?? inferFilterType(id, values)
    const allowed = !server || !!capabilities?.columns.includes(id)
    return {
      ...column,
      id,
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
  const columnWidth = (column: Column<TData, unknown>) => {
    // columnDef already carries the default size, so "sized by the page" = a size other than the default
    const pageSized = (column.columnDef.size ?? DEFAULT_COLUMN_SIZE) !== DEFAULT_COLUMN_SIZE
    const resized = columnSizing[column.id] !== undefined && columnSizing[column.id] !== (column.columnDef.size ?? DEFAULT_COLUMN_SIZE)
    return resized || pageSized ? Math.max(columnMinWidth(column), column.getSize()) : columnMinWidth(column)
  }
  const selectionEnabled = enableRowSelection && !!onSelectionChange
  const tableWidth = visibleColumns.reduce((sum, c) => sum + columnWidth(c), 0) + (selectionEnabled ? 48 : 0)

  React.useEffect(() => {
    if (!server && query.page > totalPages) setLocalQuery((current) => ({ ...current, page: totalPages }))
    else if (serverQuery && pagination?.page === serverQuery.page && !isLoading && !error && serverQuery.page > totalPages) {
      onQueryChange?.({ ...serverQuery, page: totalPages })
    }
  }, [server, query.page, totalPages, serverQuery, pagination?.page, isLoading, error, onQueryChange])

  React.useEffect(() => { setRowSelection({}) }, [query.page, query.pageSize, query.search, query.sorting, query.filters])
  React.useEffect(() => {
    const selected = data.map((row, index) => ({ row, id: rowId(row, index) })).filter(({ id }) => rowSelection[id])
    const ids = selected.map(({ id }) => id)
    if (ids.length === previousSelection.current.length
      && ids.every((id, index) => id === previousSelection.current[index])) return
    previousSelection.current = ids
    selectionCallback.current?.(selected.map(({ row }) => row))
  }, [rowSelection, data, rowId])

  const moveColumn = (id: string, direction: -1 | 1) => {
    const order = leafColumns.map((column) => column.id)
    const from = order.indexOf(id), to = from + direction
    if (to < 0 || to >= order.length) return
    ;[order[from], order[to]] = [order[to], order[from]]
    setColumnOrder(order)
  }
  const clearFilters = () => {
    setSearchValue('')
    changeQuery({ search: '', sorting: [], filters: [] })
    onSearch?.('')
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
      anchor.download = `${tableId ?? 'table'}-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.append(anchor)
      try { anchor.click() } finally { anchor.remove(); URL.revokeObjectURL(url) }
    } catch (e) {
      toast({ title: 'Could not export table', description: e instanceof Error ? e.message : 'Please try again.', variant: 'destructive' })
    } finally { setExporting(false) }
  }

  return (
    <div className={cn('min-w-0 max-w-full space-y-4', className)} aria-busy={isLoading} data-table-id={tableId}>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
        {searchable && (
          <div className="relative w-full min-w-0 sm:w-80">
            <label htmlFor={searchId} className="sr-only">{searchPlaceholder}</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input id={searchId} placeholder={searchPlaceholder} value={searchValue} onChange={(e) => setSearchValue(e.target.value)}
              className="pl-9 pr-9" disabled={server && capabilities?.search === false} />
            {searchValue && <button type="button" aria-label="Clear search" onClick={() => setSearchValue('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>}
          </div>
        )}
        {/* Date filter next to the search: every list with a date column (pick which date when it has several) */}
        <DateRangeBar
          columns={leafColumns.filter((c) => c.columnDef.meta?.filterType === 'date' && c.getCanFilter()).map((c) => ({ id: c.id, label: columnLabel(c) }))}
          filters={query.filters}
          onChange={(filters) => changeQuery({ filters })} />
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {toolbar}
          {(query.search || query.filters.length > 0 || query.sorting.length > 0) && <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>Clear all</Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm"><Settings2 className="mr-1.5 h-4 w-4" />Columns</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto">
              <DropdownMenuLabel>Show, hide and reorder columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {leafColumns.map((column, index) => <div key={column.id} className="flex items-center gap-2 px-2 py-1">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <input type="checkbox" checked={column.getIsVisible()}
                    disabled={column.getIsVisible() && visibleColumns.length === 1 || !column.getCanHide()}
                    onChange={column.getToggleVisibilityHandler()} />
                  <span className="truncate">{columnLabel(column)}</span>
                </label>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${columnLabel(column)} left`}
                  disabled={index === 0} onClick={() => moveColumn(column.id, -1)}><ArrowLeft className="h-3.5 w-3.5" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${columnLabel(column)} right`}
                  disabled={index === leafColumns.length - 1} onClick={() => moveColumn(column.id, 1)}><ArrowRight className="h-3.5 w-3.5" /></Button>
              </div>)}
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

      {server && !capabilities && <p className="text-xs text-muted-foreground">Header sorting is unavailable for this data source.</p>}
      {query.sorting.length > 0 && <p className="text-xs text-muted-foreground" aria-live="polite">
        Sorted by {query.sorting.map((sort) => {
          const column = table.getColumn(sort.id)
          return `${column ? columnLabel(column) : sort.id} ${sort.desc ? 'descending' : 'ascending'}`
        }).join(', ')}. Shift-click a header to add another sort.
      </p>}
      {selectionEnabled && Object.values(rowSelection).some(Boolean) && <p className="text-xs text-muted-foreground" aria-live="polite">{Object.keys(rowSelection).filter((key) => rowSelection[key]).length} selected on this page</p>}
      <div className="min-w-0 max-w-full [container-type:inline-size]">
        {error ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
          <p className="text-sm text-destructive">{error}</p>{onRetry && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>Try again</Button>}
        </div> : isLoading ? <div className="flex min-h-48 items-center rounded-lg border border-border">
          <MachineLoader label="Loading records..." size="sm" />
        </div> : <Table containerClassName={stickyHeader ? 'print:overflow-visible' : undefined}
          className="table-fixed" style={{ width: `max(100%, ${tableWidth}px)` }}>
          <TableHeader className={stickyHeader ? 'sticky top-0 z-10 bg-muted shadow-sm' : undefined}>
            {table.getHeaderGroups().map((headerGroup) => <TableRow key={headerGroup.id}>
              {selectionEnabled && <TableHead className="w-12" style={{ width: 48 }}>
                <input type="checkbox" aria-label="Select all rows on this page" checked={table.getIsAllPageRowsSelected()}
                  ref={(el) => { if (el) el.indeterminate = table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected() }}
                  onChange={table.getToggleAllPageRowsSelectedHandler()} />
              </TableHead>}
              {headerGroup.headers.map((header) => {
                const column = header.column, sorted = column.getIsSorted(), label = columnLabel(column)
                return <TableHead key={header.id} colSpan={header.colSpan}
                  style={{ width: columnWidth(column) }}
                  className="relative h-auto min-w-0 px-2 py-2 align-top"
                  aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}>
                  {!header.isPlaceholder && <div className="flex min-h-7 min-w-0 items-center pr-2">
                    {column.getCanSort() ? <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold uppercase tracking-wider hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                      title={`Sort ${label}. Shift-click to sort multiple columns.`}
                      onClick={(e) => column.toggleSorting(undefined, e.shiftKey)}>
                      <span className="min-w-0 flex-1 break-words">{flexRender(column.columnDef.header, header.getContext())}</span>
                      {sorted === 'asc' ? <ArrowUp className="h-3.5 w-3.5 shrink-0" /> : sorted === 'desc' ? <ArrowDown className="h-3.5 w-3.5 shrink-0" /> : <ArrowUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />}
                      {sorted && query.sorting.length > 1 && <span>{column.getSortIndex() + 1}</span>}
                    </button> : flexRender(column.columnDef.header, header.getContext())}
                  </div>}
                  {column.getCanResize() && <div role="separator" aria-label={`Resize ${label}`} aria-orientation="vertical" aria-valuenow={column.getSize()}
                    aria-valuemin={column.columnDef.minSize ?? 80} aria-valuemax={column.columnDef.maxSize ?? 800}
                    tabIndex={0} onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()}
                    onDoubleClick={() => column.resetSize()} onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                      e.preventDefault()
                      setColumnSizing((current) => ({ ...current, [column.id]: Math.max(column.columnDef.minSize ?? 80,
                        Math.min(column.columnDef.maxSize ?? 800, column.getSize() + (e.key === 'ArrowRight' ? 16 : -16))) }))
                    }} className="absolute bottom-0 right-0 top-0 w-1 cursor-col-resize touch-none bg-transparent hover:bg-primary/40 focus-visible:bg-primary/40 print:hidden" />}
                </TableHead>
              })}
            </TableRow>)}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length > 0 ? table.getRowModel().rows.map((row) => <TableRow key={row.id}
              data-state={row.getIsSelected() ? 'selected' : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => {
                if (e.target !== e.currentTarget || e.key !== 'Enter' && e.key !== ' ') return
                e.preventDefault()
                onRowClick(row.original)
              } : undefined}
              className={onRowClick ? 'cursor-pointer hover:bg-muted/50' : undefined}
              onClick={onRowClick ? (e) => {
                const target = e.target
                if (target instanceof Element && target.closest('a,button,input,select,textarea,[role="button"],[role="checkbox"],[role^="menuitem"],[data-no-row-click]')) return
                onRowClick(row.original)
              } : undefined}>
              {selectionEnabled && <TableCell className="w-12"><input type="checkbox" aria-label={`Select row ${row.index + 1}`}
                checked={row.getIsSelected()} onChange={row.getToggleSelectedHandler()} /></TableCell>}
              {row.getVisibleCells().map((cell) => <TableCell key={cell.id} className="break-words px-2 [&_img]:max-w-full">{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>)}
            </TableRow>) : <TableRow><TableCell colSpan={Math.max(1, visibleColumns.length + (selectionEnabled ? 1 : 0))} className="h-32 text-center">
              {/* Stays in view when the (empty) table is wider than a phone screen */}
              <div className="sticky left-4 flex w-[min(100%,calc(100cqw-2rem))] flex-col items-center gap-2 text-muted-foreground"><Inbox className="h-8 w-8" /><p className="text-sm">{emptyMessage}</p></div>
            </TableCell></TableRow>}
          </TableBody>
        </Table>}
      </div>
      {!error && <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Showing {total ? Math.min((page - 1) * pageSize + 1, total) : 0}–{Math.min(page * pageSize, total)} of {total} results
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">Rows
            <select aria-label="Rows per page" className="h-9 rounded-md border bg-card px-2 text-sm" value={pageSize}
              disabled={server && !serverQuery} onChange={(e) => changeQuery({ pageSize: Number(e.target.value) })}>
              {Array.from(new Set([...pageSizes, pageSize])).sort((a, b) => a - b).map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
          <Button type="button" variant="outline" size="sm" disabled={page <= 1 || isLoading} onClick={() => {
            if (server && !serverQuery) onPageChange?.(page - 1)
            else changeQuery({ page: page - 1 }, false)
          }}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
          <span className="text-sm font-medium">Page {page} of {Math.max(1, totalPages)}</span>
          <Button type="button" variant="outline" size="sm" disabled={page >= totalPages || isLoading} onClick={() => {
            if (server && !serverQuery) onPageChange?.(page + 1)
            else changeQuery({ page: page + 1 }, false)
          }}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
        </div>
      </div>}
    </div>
  )
}
