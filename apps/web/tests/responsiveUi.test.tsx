import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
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
    expect(markup).toContain('break-words text-xs')
  })

  test('muted text meets normal-text contrast on common surfaces', () => {
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    const luminance = (name: string) => {
      const match = css.match(new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)%\\s+(\\d+)%`))
      if (!match) throw new Error(`Missing color token: ${name}`)
      const h = Number(match[1]) / 30
      const s = Number(match[2]) / 100
      const l = Number(match[3]) / 100
      const a = s * Math.min(l, 1 - l)
      const channel = (n: number) => {
        const k = (n + h) % 12
        const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4)
    }
    const text = luminance('muted-foreground')
    for (const surface of ['background', 'card', 'muted', 'accent']) {
      expect((luminance(surface) + 0.05) / (text + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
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
