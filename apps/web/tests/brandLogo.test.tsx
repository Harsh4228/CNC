import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { BrandLogo } from '../src/components/shared/BrandLogo'
import { MachineLoader } from '../src/components/shared/MachineLoader'

describe('BrandLogo', () => {
  test('uses the full brand artwork with accessible text and bounded proportions', () => {
    const markup = renderToStaticMarkup(<BrandLogo />)
    expect(markup).toContain('src="/logo.png"')
    expect(markup).toContain('alt="Globe Overseas"')
    expect(markup).toContain('max-w-full')
    expect(markup).toContain('object-contain')
    expect(markup).toContain('draggable="false"')
    expect(markup).toContain('brand-logo-animated')
  })

  test('uses the mark in compact navigation', () => {
    const markup = renderToStaticMarkup(<BrandLogo variant="mark" className="h-9 w-9" />)
    expect(markup).toContain('src="/logo-mark.png"')
    expect(markup).toContain('h-9 w-9')
    expect(markup).not.toContain('h-10')
  })

  test('preserves configured tenant artwork and company name', () => {
    const markup = renderToStaticMarkup(<BrandLogo src="/uploads/company.png" name="Precision Works" />)
    expect(markup).toContain('src="/uploads/company.png"')
    expect(markup).toContain('alt="Precision Works"')
  })

  test('empty custom artwork retains the brand default', () => {
    expect(renderToStaticMarkup(<BrandLogo src="" variant="mark" />)).toContain('src="/logo-mark.png"')
  })

  test('document letterheads can explicitly disable animation', () => {
    const markup = renderToStaticMarkup(<BrandLogo animated={false} />)
    expect(markup).toContain('brand-logo')
    expect(markup).not.toContain('brand-logo-animated')
  })

  test('CNC loaders keep the logo upright inside the animated machine ring', () => {
    const markup = renderToStaticMarkup(<MachineLoader size="sm" />)
    expect(markup).toContain('src="/logo-mark.png"')
    expect(markup).toContain('-translate-x-1/2')
    expect(markup).not.toContain('brand-logo-animated')
  })
})
