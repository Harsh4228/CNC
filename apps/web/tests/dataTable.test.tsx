import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DataTable } from '../src/components/shared/DataTable'
import {
  collectTableExport, compareTableValues, createTableCsv, inferFilterType, initialTableQuery,
  matchesTableFilter, tableRequestParams, updateDateRange,
} from '../src/components/shared/tableQuery'

describe('global data table', () => {
  test('generates scalar columns and keeps one global search, not field-level search', () => {
    const markup = renderToStaticMarkup(<DataTable tableId="parts" data={[{ id: '1', partName: 'CNC fixture', qty: 12, nested: { hidden: true } }]} />)
    expect(markup).toContain('part Name')
    expect(markup).toContain('CNC fixture')
    expect(markup).not.toContain('nested')
    expect(markup.match(/type="text"/g) ?? []).toHaveLength(0)
    expect(markup).toContain('Search all columns')
    expect(markup).not.toContain('Filter part')
    // Fields live in the Filters panel (closed here), not in filter rows; the number column (qty) gives the button
    expect(markup).toContain('aria-label="Filters"')
    expect(markup).toContain('table-fixed')
    expect(markup).not.toContain('width:540px')
  })

  test('renders sortable headers, column controls, export and page sizes', () => {
    const markup = renderToStaticMarkup(<DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[{ name: 'Shaft' }]} />)
    expect(markup).not.toContain('aria-sort=')
    expect(markup).toContain('Shift-click')
    expect(markup).toContain('Resize Part')
    expect(markup).toContain('Columns')
    expect(markup).toContain('Export CSV')
    expect(markup).toContain('Rows per page')
    expect(markup).toContain('>Records<') // page sizes 10/20/50/100 render in the opened list (ui/select)
    expect(markup).toContain('sticky top-0')
    const headerWidth = markup.match(/<th[^>]*style="width:(\d+)px"/)?.[1]
    expect(headerWidth).toBeDefined()
    expect(markup).toContain(`aria-valuenow="${headerWidth}"`)
  })

  test('infers filter types from the accessor even when the column has a different id', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ id: 'madeAt', accessorKey: 'when', header: 'Made' }]}
        data={[{ when: '2026-12-01T10:00:00Z' }]} />,
    )
    // The date column gives the Filters button (its date range is inside the panel)
    expect(markup).toContain('aria-label="Filters"')
  })

  test('a local list with only free text has no Filters button (the search covers it)', () => {
    const markup = renderToStaticMarkup(<DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[{ name: 'Shaft' }]} />)
    expect(markup).not.toContain('aria-label="Filters')
  })

  test('a server list offers only the fields the API advertises, and page filters count on the button', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'status', header: 'Status' }, { accessorKey: 'name', header: 'Part' }]} data={[{ status: 'OPEN', name: 'Shaft' }]}
        serverQuery={{ ...initialTableQuery(), filters: [{ id: 'status', type: 'select', value: 'OPEN' }] }} onQueryChange={() => {}}
        capabilities={{ columns: ['status'], search: true, fields: { status: { type: 'text', options: ['OPEN', 'CLOSED'] } } }}
        filters={<span>vendor picker</span>} filtersCount={1}
        pagination={{ page: 1, limit: 20, total: 1, totalPages: 1 }} />,
    )
    expect(markup).toContain('aria-label="Filters (2 on)"')
    expect(markup).toContain('Status:') // the chip of the filter that is on
    expect(markup).toContain('Open')
    expect(markup).not.toContain('Part:')
  })

  test('does not pretend a server page can be sorted without server capabilities', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[{ name: 'Shaft' }]}
        serverQuery={initialTableQuery()} onQueryChange={() => {}}
        pagination={{ page: 1, limit: 20, total: 70, totalPages: 4 }} />,
    )
    expect(markup).toContain('Header sorting is unavailable')
    expect(markup).not.toContain('Sort Part.')
    expect(markup).not.toContain('Export CSV')
    expect(markup).toContain('of 70 records')
  })

  test('keeps legacy pagination server-side while its first page is loading', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[]}
        isLoading onPageChange={() => {}} />,
    )
    expect(markup).not.toContain('Sort Part.')
    expect(markup).not.toContain('Export CSV')
    expect(markup).not.toContain('0 records')
    expect(markup).toContain('maxLength="200"')
  })

  test('shows a pencil Edit button in the last column, only on rows that may be edited', () => {
    const rows = [{ id: 'a', name: 'Shaft', isActive: true }, { id: 'b', name: 'Old shaft', isActive: false }]
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={rows}
        onEdit={() => {}} canEditRow={(r) => r.isActive} />,
    )
    expect(markup).toContain('>Action<')
    expect(markup.match(/aria-label="Edit"/g)).toHaveLength(1)
    expect(markup.indexOf('>Action<')).toBeGreaterThan(markup.indexOf('Sort Part.'))
    const without = renderToStaticMarkup(<DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={rows} />)
    expect(without).not.toContain('>Action<')
  })

  test('puts the row menu in the same Action column as the pencil', () => {
    const markup = renderToStaticMarkup(
      <DataTable data={[{ id: 'a', name: 'Shaft' }]} onEdit={() => {}}
        columns={[{ accessorKey: 'name', header: 'Part' }, { id: 'actions', header: 'Actions', cell: () => <button type="button">Row menu</button> }]} />,
    )
    expect(markup).not.toContain('>Actions<')
    expect(markup.indexOf('Row menu')).toBeGreaterThan(markup.indexOf('Shaft'))
  })

  test('keeps the rows on screen while a new sort or page loads', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[{ name: 'Shaft' }]} isLoading
        serverQuery={initialTableQuery()} onQueryChange={() => {}} capabilities={{ columns: ['name'], search: true }}
        pagination={{ page: 1, limit: 20, total: 1, totalPages: 1 }} />,
    )
    expect(markup).toContain('Shaft')
    expect(markup).toContain('role="progressbar"')
    expect(markup).not.toContain('Loading records...')
  })

  test('shows explicit errors rather than an empty success state', () => {
    const markup = renderToStaticMarkup(<DataTable data={[]} error="Could not load parts" onRetry={() => {}} />)
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('Could not load parts')
    expect(markup).toContain('Try again')
    expect(markup).not.toContain('No records found.')
  })

  test('constrains an empty message to the visible table width', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[]} emptyMessage="No parts yet." />,
    )
    expect(markup).toContain('[container-type:inline-size]')
    expect(markup).toContain('w-[min(100%,calc(100cqw-2rem))]')
    expect(markup).toContain('No parts yet.')
  })

  test('row selection is opt-in and requires a consumer action callback', () => {
    const plain = renderToStaticMarkup(<DataTable data={[{ id: '1', name: 'Shaft' }]} enableRowSelection />)
    const enabled = renderToStaticMarkup(<DataTable data={[{ id: '1', name: 'Shaft' }]} enableRowSelection onSelectionChange={() => {}} />)
    expect(plain).not.toContain('Select all rows')
    expect(enabled).toContain('Select all rows on this page')
    expect(enabled).toContain('Select row 1')
  })

  test('keeps numeric-string and natural text sorting correct', () => {
    expect(compareTableValues('100', '20', 'number')).toBeGreaterThan(0)
    expect(compareTableValues('Part 2', 'Part 12', 'text')).toBeLessThan(0)
    expect(compareTableValues('2026-02-01', '2026-01-30', 'date')).toBeGreaterThan(0)
    expect(compareTableValues(null, -5, 'number')).toBeGreaterThan(0)
    expect(compareTableValues('', 0, 'number')).toBeGreaterThan(0)
    expect(compareTableValues(undefined, null, 'number')).toBe(0)
    expect(inferFilterType('totalAmount', ['120.25'])).toBe('number')
    expect(inferFilterType('createdAt', ['2026-11-03T10:00:00Z'])).toBe('date')
    expect(inferFilterType('isActive', [true])).toBe('select')
    expect(inferFilterType('issue', ['Noise'])).toBe('text')
  })

  test('CSV escapes quotes/newlines and prevents spreadsheet formula execution', () => {
    const csv = createTableCsv(['Part', 'Notes'], [['A"B', 'line one\nline two'], ['=SUM(A1)', '\t=CMD()']])
    expect(csv).toStartWith('\uFEFF')
    expect(csv).toContain('"A""B"')
    expect(csv).toContain('"line one\nline two"')
    expect(csv).toContain(`"'=SUM(A1)"`)
    expect(csv).toContain(`"'\t=CMD()"`)
  })

  test('serializes whole-dataset sort/search without altering paging', () => {
    const params = tableRequestParams({ ...initialTableQuery(), page: 3, search: 'shaft', sorting: [{ id: 'name', desc: false }, { id: 'qty', desc: true }] })
    expect(params.page).toBe(3)
    expect(params.pageSize).toBe(20)
    expect(params.search).toBe('shaft')
    expect(JSON.parse(params.tableQuery).sorting).toHaveLength(2)
  })

  test('range predicate retains inclusive boundaries and rejects null numeric values', () => {
    expect(matchesTableFilter(10, { id: 'qty', type: 'number', value: '10', to: '20' })).toBe(true)
    expect(matchesTableFilter(null, { id: 'qty', type: 'number', value: '0' })).toBe(false)
    expect(matchesTableFilter('2026-11-03T23:59:59Z', { id: 'date', type: 'date', value: '', to: '2026-11-03' })).toBe(true)
  })

  test('clears only the conflicting date bound when changing a range', () => {
    expect(updateDateRange('2026-12-10', '2026-12-01', 'from')).toEqual(['2026-12-10', ''])
    expect(updateDateRange('2026-12-10', '2026-12-01', 'to')).toEqual(['', '2026-12-01'])
    expect(updateDateRange('2026-12-01', '2026-12-10', 'to')).toEqual(['2026-12-01', '2026-12-10'])
    expect(updateDateRange('', '2026-12-10', 'from')).toEqual(['', '2026-12-10'])
  })

  test('announces only the primary sort column', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Part' }, { accessorKey: 'qty', header: 'Quantity' }]}
        data={[{ name: 'Shaft', qty: 1 }]}
        serverQuery={{ ...initialTableQuery(), sorting: [{ id: 'name', desc: false }, { id: 'qty', desc: true }] }}
        capabilities={{ columns: ['name', 'qty'], search: true }} />,
    )
    expect(markup.match(/aria-sort=/g)).toHaveLength(1)
    expect(markup).toContain('aria-sort="ascending"')
  })

  test('shows a clear indicator for each sortable header and its sort direction', () => {
    const columns = [{ accessorKey: 'name', header: 'Part' }, { accessorKey: 'qty', header: 'Quantity' }, { id: 'actions', header: 'Actions' }]
    const data = [{ name: 'Shaft', qty: 1 }]
    const unsorted = renderToStaticMarkup(<DataTable columns={columns} data={data} />)
    expect(unsorted.match(/lucide-arrow-up\b/g)).toHaveLength(2)
    expect(unsorted.match(/lucide-arrow-down\b/g)).toHaveLength(2)
    const sorted = renderToStaticMarkup(
      <DataTable columns={columns} data={data}
        serverQuery={{ ...initialTableQuery(), sorting: [{ id: 'name', desc: false }, { id: 'qty', desc: true }] }}
        capabilities={{ columns: ['name', 'qty'], search: true }} />,
    )
    expect(sorted.match(/lucide-arrow-up\b/g)).toHaveLength(2)
    expect(sorted.match(/lucide-arrow-down\b/g)).toHaveLength(2)
    expect(sorted.match(/data-sort-active="true"/g)).toHaveLength(2)
  })

  test('shows accessible first and last page controls with the current page', () => {
    const markup = renderToStaticMarkup(
      <DataTable data={[{ name: 'Shaft' }]} serverQuery={{ ...initialTableQuery(), page: 2 }}
        pagination={{ page: 2, limit: 20, total: 45, totalPages: 3 }} />,
    )
    expect(markup).toContain('aria-label="First page"')
    expect(markup).toContain('aria-label="Last page"')
    expect(markup).toContain('aria-label="Page 2 of 3"')
  })

  test('exports all matching server pages, not only the visible page', async () => {
    const calls: number[] = []
    const state = { ...initialTableQuery(), page: 4, search: 'part', sorting: [{ id: 'name', desc: true }] }
    const result = await collectTableExport(state, async (params) => {
      calls.push(params.page)
      expect(params.search).toBe('part')
      expect(JSON.parse(params.tableQuery).sorting[0].desc).toBe(true)
      return { items: Array.from({ length: params.page === 1 ? 500 : 1 }, (_, index) => ({ id: `${params.page}-${index}` })), total: 501, pageSize: 500 }
    })
    expect(calls).toEqual([1, 2])
    expect(result).toHaveLength(501)
  })

  test('cancels incomplete or changing server exports explicitly', async () => {
    await expect(collectTableExport(initialTableQuery(), async () => ({ items: [{ id: '1' }], total: 2, pageSize: 500 }))).rejects.toThrow('every matching record')
    await expect(collectTableExport(initialTableQuery(), async ({ page }) => ({ items: [{ id: String(page) }], total: page === 1 ? 2 : 3, pageSize: 1 }))).rejects.toThrow('Records changed')
    await expect(collectTableExport(initialTableQuery(), async () => ({ items: [{ id: '1' }, { id: '1' }], total: 2, pageSize: 500 }))).rejects.toThrow('duplicate records')
  })
})

describe('column widths from the data', () => {
  test('the longest word fits on one line, typical text gets room, empty columns need nothing', async () => {
    const { contentWidths } = await import('../src/components/shared/DataTable')
    const names = contentWidths(['Demo Administrator', 'Ravi Kumar'])
    expect(names.min).toBeGreaterThan(100)
    // ALL-CAPS text needs more room than the same words in small letters
    expect(contentWidths(['ASCOT TECHNOTECH']).preferred).toBeGreaterThan(contentWidths(['Ascot technotech']).preferred)
    // ids and ISO timestamps (shown as names / short dates) do not widen a column
    expect(contentWidths(['0f9b0957-561c-4846-9d9c-d7f82091244b', '2026-12-25T10:00:00.000Z'])).toEqual({ min: 0, preferred: 0 })
    expect(names.preferred).toBeGreaterThan(80)
    expect(contentWidths([null, '', undefined])).toEqual({ min: 0, preferred: 0 })
    expect(contentWidths(['x'.repeat(200)]).min).toBeLessThanOrEqual(224)
  })
})
