import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { Factory } from 'lucide-react'
import { DataTable } from '../src/components/shared/DataTable'
import { KPICard } from '../src/components/shared/KPICard'
import { PageHeader } from '../src/components/shared/PageHeader'
import { LoadingSpinner } from '../src/components/shared/LoadingSpinner'
import { Table } from '../src/components/ui/table'

describe('shared desktop layout and loading', () => {
  test('table loading stays outside the wide table and does not masquerade as an empty result', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Name' }, { accessorKey: 'code', header: 'Code' }]} data={[]} isLoading />,
    )
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('<table')
    expect(markup).toContain('aria-label="Loading records..."')
    expect(markup).not.toContain('No records found.')
  })

  test('loaded tables retain their records without a loading overlay', () => {
    const markup = renderToStaticMarkup(
      <DataTable columns={[{ accessorKey: 'name', header: 'Name' }]} data={[{ name: 'CNC Lathe' }]} />,
    )
    expect(markup).toContain('CNC Lathe')
    expect(markup).not.toContain('role="status"')
  })

  test('wide tables have a constrained scrolling container', () => {
    const markup = renderToStaticMarkup(<Table><tbody><tr><td>Long work order</td></tr></tbody></Table>)
    expect(markup).toContain('max-w-full overflow-auto')
    expect(markup).toContain('min-w-0')
  })

  test('KPI cards fill their row and wrap long currency values', () => {
    const markup = renderToStaticMarkup(<KPICard title="Pending Invoices" value="123456789012345.00" icon={Factory} />)
    expect(markup).toContain('h-full min-w-0')
    expect(markup).toContain('break-words')
    expect(markup).toContain('shrink-0')
    expect(markup).toContain('123456789012345.00')
  })

  test('page actions can wrap rather than push the title outside the page', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter><PageHeader title="Management Dashboard" actions={<button>Export report</button>} /></MemoryRouter>,
    )
    expect(markup).toContain('max-w-full flex-wrap')
    expect(markup).toContain('Management Dashboard')
    expect(markup).toContain('Export report')
  })

  test('legacy loading callers share the CNC loader and preserve sizing', () => {
    const markup = renderToStaticMarkup(<LoadingSpinner label="Loading schedule..." size="sm" />)
    expect(markup).toContain('aria-label="Loading schedule..."')
    expect(markup).toContain('h-12 w-12')
    expect(markup).not.toContain('animate-spin')
  })
})
