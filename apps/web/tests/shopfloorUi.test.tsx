import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NumPad } from '../src/components/auth/NumPad'
import { LoadError } from '../src/components/shopfloor/LoadError'
import { FirstOffBadge, TaskStatusBadge } from '../src/components/shopfloor/task/TaskBadges'
import OperatorQuality from '../src/pages/shopfloor/OperatorQuality'
import OperatorMaintenance from '../src/pages/shopfloor/OperatorMaintenance'

describe('shop-floor theme and controls', () => {
  test.each([
    ['Quality', OperatorQuality],
    ['Issues', OperatorMaintenance],
  ] as const)('%s uses the shared light page theme without legacy dark styling', (title, Page) => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false, gcTime: 0 } } })
    try {
      const markup = renderToStaticMarkup(<QueryClientProvider client={client}><Page /></QueryClientProvider>)
      expect(markup).toContain('operator-page')
      expect(markup).toContain(`<h1 class="text-2xl font-bold text-foreground">${title}</h1>`)
      expect(markup).toContain('bg-card')
      expect(markup).not.toContain('bg-[#0f172a]')
      expect(markup).not.toContain('border-white/10')
      expect(markup).not.toContain('text-slate-300')
    } finally {
      client.clear()
    }
  })

  test('PIN keypad keeps large controls, accessible deletion and disabled behavior', () => {
    const markup = renderToStaticMarkup(<NumPad onComplete={() => {}} loading error="Invalid PIN" />)
    expect(markup.match(/type="button"/g)).toHaveLength(11)
    expect(markup.match(/disabled=""/g)).toHaveLength(11)
    expect(markup).toContain('h-16 w-16')
    expect(markup).toContain('operator-choice')
    expect(markup).toContain('aria-label="Delete last PIN digit"')
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('motion-reduce:transition-none')
  })

  test('errors stay explicit and readable on light shop-floor pages', () => {
    const markup = renderToStaticMarkup(<LoadError what="your tickets" onRetry={() => {}} retrying />)
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('Could not load your tickets')
    expect(markup).toContain('text-red-900')
    expect(markup).toContain('bg-red-50')
    expect(markup).toContain('disabled=""')
    expect(markup).not.toContain('text-red-300')
  })

  test('task and first-off state labels retain safety colors and shared animation', () => {
    const running = renderToStaticMarkup(<TaskStatusBadge status="IN_PROGRESS" />)
    const rejected = renderToStaticMarkup(<FirstOffBadge status="REJECTED" />)
    expect(running).toContain('app-state-enter')
    expect(running).toContain('Running')
    expect(rejected).toContain('app-state-enter')
    expect(rejected).toContain('text-red-')
    expect(renderToStaticMarkup(<FirstOffBadge status="NOT_REQUIRED" />)).toBe('')
  })
})
