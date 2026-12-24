import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DataTable } from '../src/components/shared/DataTable'
import {
  collectTableExport, compareTableValues, createTableCsv, inferFilterType, initialTableQuery,
  matchesTableFilter, tableRequestParams,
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
    expect(markup).not.toContain('>Filters<')
    expect(markup).toContain('table-fixed')
    expect(markup).not.toContain('width:540px')
  })

  test('renders sortable headers, column controls, export and page sizes', () => {
    const markup = renderToStaticMarkup(<DataTable columns={[{ accessorKey: 'name', header: 'Part' }]} data={[{ name: 'Shaft' }]} />)
    expect(markup).toContain('aria-sort="none"')
    expect(markup).toContain('Shift-click')
    expect(markup).toContain('Resize Part')
    expect(markup).toContain('Columns')
    expect(markup).toContain('Export CSV')
    expect(markup).toContain('Rows per page')
    expect(markup).toContain('value="100"')
    expect(markup).toContain('sticky top-0')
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
    expect(markup).toContain('of 70 results')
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
