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
})
