import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { NumPad } from '../src/components/auth/NumPad'
import { LoadError } from '../src/components/shopfloor/LoadError'
import { FirstOffBadge, TaskStatusBadge } from '../src/components/shopfloor/task/TaskBadges'
import OperatorQuality from '../src/pages/shopfloor/OperatorQuality'
import OperatorMaintenance from '../src/pages/shopfloor/OperatorMaintenance'
import OperatorHome from '../src/pages/shopfloor/OperatorHome'
import OperatorMaterial from '../src/pages/shopfloor/OperatorMaterial'
import { quickPiece, recordPiece, targetPiecesPerHour } from '../src/components/shopfloor/task/taskUi'
import type { TaskPiece } from '../src/types/production'

describe('main operator panel and controls', () => {
  test('Jobs renders the main panel search, scan and employee-link guard', () => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false, gcTime: 0 } } })
    client.setQueryData(['my-queue'], { machines: [], canTake: [] })
    client.setQueryData(['my-jobs'], [])
    client.setQueryData(['available-jobs'], [])
    client.setQueryData(['my-history'], [])
    try {
      const markup = renderToStaticMarkup(
        <QueryClientProvider client={client}><MemoryRouter><OperatorHome /></MemoryRouter></QueryClientProvider>,
      )
      expect(markup).toContain('bg-background')
      expect(markup).not.toContain('bg-[#0f172a]')
      expect(markup).toContain('Search or scan batch, item, job')
      expect(markup).toContain('aria-label="Scan QR"')
      expect(markup).toContain('Account not linked')
      expect(markup).toContain('aria-label="Refresh"')
    } finally {
      client.clear()
    }
  })

  describe('responsive operator actions', () => {
    const piece = (id: string, state: TaskPiece['state'], lockedReason?: string): TaskPiece => ({
      id, state, lockedReason, serialNo: id, pieceNo: 1, lotId: 'lot',
      startedAt: null, completedAt: null, rejectReason: null,
    })

    test('+1 uses an unlocked in-process piece before starting another piece', () => {
      const current = piece('current', 'IN_PROCESS')
      expect(quickPiece([piece('ready', 'READY'), current])).toBe(current)
      expect(quickPiece([piece('locked', 'IN_PROCESS', 'QC approval needed'), piece('ready', 'READY')])?.id).toBe('ready')
      expect(quickPiece([piece('rework', 'REWORK')])?.id).toBe('rework')
      expect(quickPiece([piece('done', 'OK'), piece('waiting', 'WAITING'), piece('locked', 'READY', 'QC approval needed')])).toBeUndefined()
    })

    test('completion follows the start response immediately, without a fixed delay', async () => {
      let finishStart: () => void = () => { throw new Error('Start has not been called') }
      const started = new Promise<void>((resolve) => { finishStart = resolve })
      const calls: string[] = []
      const action = recordPiece(true,
        () => { calls.push('start'); return started },
        async () => { calls.push('complete'); return 'saved' },
      )
      expect(calls).toEqual(['start'])
      finishStart()
      await Promise.resolve()
      expect(calls).toEqual(['start', 'complete'])
      expect(await action).toBe('saved')
    })

    test('an in-process piece completes without the extra start request', async () => {
      let startCalls = 0
      expect(await recordPiece(false, async () => { startCalls++ }, async () => 'saved')).toBe('saved')
      expect(startCalls).toBe(0)
    })

    test('a failed start never submits a completion', async () => {
      let completed = false
      await expect(recordPiece(true,
        async () => { throw new Error('QC locked') },
        async () => { completed = true },
      )).rejects.toThrow('QC locked')
      expect(completed).toBe(false)
    })

    test('completion failures remain errors rather than false success', async () => {
      await expect(recordPiece(false, async () => {}, async () => { throw new Error('Connection lost') })).rejects.toThrow('Connection lost')
    })
  })

  test.each([
    ['Quality', OperatorQuality],
    ['Issues', OperatorMaintenance],
    ['Material', OperatorMaterial],
  ] as const)('%s keeps main controls with readable light-theme colors', (title, Page) => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false, gcTime: 0 } } })
    try {
      const markup = renderToStaticMarkup(<QueryClientProvider client={client}><Page /></QueryClientProvider>)
      expect(markup).toContain('bg-background')
      expect(markup).toContain(title)
      expect(markup).toContain(title === 'Quality' ? 'Request Inspection' : title === 'Material' ? 'Request' : 'Report Issue')
      expect(markup).toContain('text-foreground')
      expect(markup).toContain('bg-card')
      expect(markup).toContain('text-white')
      expect(markup).not.toContain('bg-[#0f172a]')
      expect(markup).not.toContain('border-white/10')
      expect(markup).not.toContain('text-slate-300')
    } finally {
      client.clear()
    }
  })

  test('PIN keypad keeps large controls, accessible deletion and disabled behavior', () => {
    const markup = renderToStaticMarkup(<NumPad onComplete={() => {}} loading error="Invalid PIN" />)
    // 10 digits + delete, plus the show / hide PIN button (stays usable while signing in)
    expect(markup.match(/type="button"/g)).toHaveLength(12)
    expect(markup.match(/disabled=""/g)).toHaveLength(11)
    expect(markup).toContain('aria-label="Show PIN"')
    expect(markup).toContain('aria-pressed="false"')
    expect(markup).toContain('h-16 w-16')
    expect(markup).toContain('operator-choice')
    expect(markup).toContain('aria-label="Delete last PIN digit"')
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('motion-reduce:transition-none')
  })

  test('errors retain retry and disabled behavior with readable light-theme colors', () => {
    const markup = renderToStaticMarkup(<LoadError what="your tickets" onRetry={() => {}} retrying />)
    expect(markup).toContain('Could not load your tickets')
    expect(markup).toContain('text-red-700')
    expect(markup).toContain('bg-red-50')
    expect(markup).toContain('disabled=""')
    expect(markup).toContain('Try again')
  })

  test('task and first-off state labels retain safety colors', () => {
    const running = renderToStaticMarkup(<TaskStatusBadge status="IN_PROGRESS" />)
    const rejected = renderToStaticMarkup(<FirstOffBadge status="REJECTED" />)
    expect(running).toContain('Running')
    expect(rejected).toContain('text-red-')
    expect(renderToStaticMarkup(<FirstOffBadge status="NOT_REQUIRED" />)).toBe('')
  })
})

describe('operator target speed', () => {
  test('counts cycle, load, unload and measuring time of one piece', () => {
    expect(targetPiecesPerHour({ cycleTimeMin: '2', loadUnloadTimeMin: '1', unloadTimeMin: '1', measureTimeMin: '1' })).toBe(12)
    expect(targetPiecesPerHour({ cycleTimeMin: '2', loadUnloadTimeMin: '1', unloadTimeMin: '1' })).toBe(15)
    expect(targetPiecesPerHour({ cycleTimeMin: '2' })).toBe(30)
  })
  test('is empty without a cycle time', () => {
    expect(targetPiecesPerHour({ loadUnloadTimeMin: '1' })).toBeNull()
    expect(targetPiecesPerHour(null)).toBeNull()
  })
})
