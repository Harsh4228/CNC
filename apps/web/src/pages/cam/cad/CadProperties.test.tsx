// Smoke tests for the weight panel: it renders on the server with real numbers and shows the weight as a big tile.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MATERIALS, shapeProps } from '@/lib/cad/cadProps'
import { CadProperties, DEFAULT_MATERIAL, loadMaterial } from './CadProperties'

const block = shapeProps(
  { volume: 8000, area: 2800, centre: [0, 0, 5] },
  { vertices: [-20, -10, 0, 20, -10, 0, 20, 10, 0, -20, 10, 0, -20, -10, 10, 20, -10, 10, 20, 10, 10, -20, 10, 10], triangles: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7] },
)
const html = (m = DEFAULT_MATERIAL, props: typeof block | null = block, readOnly = false) =>
  renderToStaticMarkup(<CadProperties props={props} material={m} onMaterial={() => undefined} readOnly={readOnly} />)

describe('weight panel', () => {
  test('a steel block weighs 62.8 g and says so in a big tile', () => {
    const out = html()
    expect(out).toContain('Weight')
    expect(out).toContain('62.80')
    expect(out).toContain('>g<')
    expect(out).toContain('text-2xl')
    expect(out).toContain('8.00 cm³')
    expect(out).toContain('28.00 cm²')
    expect(out).toContain('0, 0, 5.00 mm')
  })
  test('aluminium is lighter', () => {
    const al = MATERIALS.find(m => m.name.startsWith('Aluminium 6061'))!
    expect(html(al)).toContain('21.60')
  })
  test('a heavy part is shown in kg', () => {
    const big = shapeProps({ volume: 5e6, area: 1e5, centre: [0, 0, 0] }, { vertices: [], triangles: [] })
    const out = html(DEFAULT_MATERIAL, big)
    expect(out).toContain('>kg<')
    expect(out).toContain('39.25')
  })
  test('a custom density shows its own box', () => {
    const out = html({ name: 'Other (type the density)', density: 3.3 })
    expect(out).toContain('Density (g/cm³)')
    expect(out).toContain('value="3.3"')
  })
  test('no solid says so', () => {
    expect(html(DEFAULT_MATERIAL, null)).toContain('Build a solid to see its weight.')
  })
  test('read-only disables the choices', () => {
    expect(html(DEFAULT_MATERIAL, block, true)).toContain('disabled')
  })
  test('the remembered material falls back to the default when storage is missing', () => {
    expect(loadMaterial('nothing-saved')).toEqual(DEFAULT_MATERIAL)
  })
})
