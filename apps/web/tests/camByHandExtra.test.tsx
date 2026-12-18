import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ByHandExtra } from '../src/pages/cam/ByHandExtra'

const noop = () => {}
describe('By hand: more operations', () => {
  test('offers the four operations, the climb / conventional choice and tells what is missing', () => {
    const html = renderToStaticMarkup(<ByHandExtra chosen={[]} nextTool={4} onAdd={noop} conventional={false} onConventional={noop} />)
    for (const label of ['Thread milling', 'Deep-hole drilling', 'Rest milling', 'Engraving']) expect(html).toContain(label)
    expect(html).toContain('Conventional milling of pocket walls')
    expect(html).toContain('Give the thread mill diameter')
    expect(html).toContain('placeholder="4"')
    expect(html.match(/Add operation/g)?.length).toBe(1)
  })
  test('the conventional box shows its state', () => {
    const html = renderToStaticMarkup(<ByHandExtra chosen={['P0']} nextTool={1} onAdd={noop} conventional onConventional={noop} />)
    expect(html).toMatch(/type="checkbox" checked=""/)
  })
})
