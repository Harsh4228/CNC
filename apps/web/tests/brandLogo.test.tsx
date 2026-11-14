import { beforeEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { BrandLogo } from '../src/components/shared/BrandLogo'
import { MachineLoader } from '../src/components/shared/MachineLoader'
import { useBrandStore, DEFAULT_PLATFORM_NAME } from '../src/lib/brand'

// Each test sets the brands it needs (lib/brand.ts store; BrandSync fills it in the app)
beforeEach(() => {
  useBrandStore.setState({ platform: { name: DEFAULT_PLATFORM_NAME, logoUrl: null }, company: null })
})

describe('BrandLogo', () => {
  test('without any logo it shows the product name — never another company\'s artwork', () => {
    const markup = renderToStaticMarkup(<BrandLogo />)
    expect(markup).not.toContain('<img')
    expect(markup).toContain(DEFAULT_PLATFORM_NAME)
    expect(markup).toContain('role="img"')
    expect(markup).toContain(`aria-label="${DEFAULT_PLATFORM_NAME}"`)
  })

  test('the product logo, with accessible text and bounded proportions', () => {
    useBrandStore.setState({ platform: { name: 'Cellbe MES', logoUrl: '/brand/cellbe.png' } })
    const markup = renderToStaticMarkup(<BrandLogo />)
    expect(markup).toContain('/brand/cellbe.png')
    expect(markup).toContain('alt="Cellbe MES"')
    expect(markup).toContain('max-w-full')
    expect(markup).toContain('object-contain')
    expect(markup).toContain('draggable="false"')
    expect(markup).toContain('brand-logo-animated')
  })

  test('inside a company its own logo and name win; the home page keeps the product brand', () => {
    useBrandStore.setState({
      platform: { name: 'Cellbe MES', logoUrl: '/brand/cellbe.png' },
      company: { code: 'acme', name: 'Acme Precision', logoUrl: '/api/v1/platform/public/company/logo?code=acme&v=1' },
    })
    const inside = renderToStaticMarkup(<BrandLogo />)
    expect(inside).toContain('company/logo?code=acme')
    expect(inside).toContain('alt="Acme Precision"')
    expect(renderToStaticMarkup(<BrandLogo scope="platform" />)).toContain('/brand/cellbe.png')
  })

  test('a company without a logo shows its name as a mark, not the product logo', () => {
    useBrandStore.setState({
      platform: { name: 'Cellbe MES', logoUrl: '/brand/cellbe.png' },
      company: { code: 'acme', name: 'Acme Precision', logoUrl: null },
    })
    const markup = renderToStaticMarkup(<BrandLogo variant="mark" className="h-9 w-9" />)
    expect(markup).not.toContain('<img')
    expect(markup).toContain('>A<')
    expect(markup).toContain('h-9 w-9')
  })

  test('a given image (letterhead) is used as is; null means "show the name"', () => {
    expect(renderToStaticMarkup(<BrandLogo src="/uploads/company.png" name="Precision Works" />)).toContain('/uploads/company.png')
    const none = renderToStaticMarkup(<BrandLogo src={null} name="Precision Works" />)
    expect(none).not.toContain('<img')
    expect(none).toContain('Precision Works')
  })

  test('document letterheads can explicitly disable animation', () => {
    useBrandStore.setState({ platform: { name: 'Cellbe MES', logoUrl: '/brand/cellbe.png' } })
    const markup = renderToStaticMarkup(<BrandLogo animated={false} />)
    expect(markup).toContain('brand-logo')
    expect(markup).not.toContain('brand-logo-animated')
  })

  test('CNC loaders keep the logo upright inside the animated machine ring', () => {
    useBrandStore.setState({ platform: { name: 'Cellbe MES', logoUrl: '/brand/cellbe.png' } })
    const markup = renderToStaticMarkup(<MachineLoader size="sm" />)
    expect(markup).toContain('/brand/cellbe.png')
    expect(markup).toContain('-translate-x-1/2')
    expect(markup).not.toContain('brand-logo-animated')
  })
})
