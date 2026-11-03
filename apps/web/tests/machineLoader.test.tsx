import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MachineLoader } from '../src/components/shared/MachineLoader'

describe('MachineLoader', () => {
  test('announces loading when no label is supplied', () => {
    const markup = renderToStaticMarkup(<MachineLoader />)
    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-label="Loading"')
    expect(markup).toContain('<svg')
  })

  test('shows and announces the requested label', () => {
    const markup = renderToStaticMarkup(<MachineLoader label="Loading task..." />)
    expect(markup).toContain('aria-label="Loading task..."')
    expect(markup).toContain('Loading task...</p>')
  })

  test('only covers the viewport when requested', () => {
    expect(renderToStaticMarkup(<MachineLoader />)).not.toContain('fixed inset-0')
    expect(renderToStaticMarkup(<MachineLoader fullScreen />)).toContain('fixed inset-0')
  })

  test('centers page loading in the content area and keeps panel loading compact', () => {
    expect(renderToStaticMarkup(<MachineLoader />)).toContain('min-h-[calc(100dvh-16rem)]')
    const compact = renderToStaticMarkup(<MachineLoader size="sm" />)
    expect(compact).toContain('min-h-32')
    expect(compact).toContain('h-12 w-12')
    expect(compact).not.toContain('fixed inset-0')
  })

  test('allows the route frame to set its available loading height', () => {
    const markup = renderToStaticMarkup(<MachineLoader className="min-h-96" />)
    expect(markup).toContain('min-h-96')
    expect(markup).not.toContain('min-h-[calc(100dvh-16rem)]')
  })
})
