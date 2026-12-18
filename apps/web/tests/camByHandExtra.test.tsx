import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ByHandExtra } from '../src/pages/cam/ByHandExtra'

const noop = () => {}
describe('By hand: more operations', () => {
  test('thread milling shows its own fields and tells what is missing', () => {
    const html = renderToStaticMarkup(<ByHandExtra kind="THREAD_MILL" chosen={[]} nextTool={4} onAdd={noop} />)
    for (const label of ['Thread Ø', 'Pitch', 'External thread']) expect(html).toContain(label)
    expect(html).not.toContain('Peck depth')
    expect(html).toContain('Give the thread mill diameter')
    expect(html).toContain('placeholder="4"')
    expect(html.match(/Add operation/g)?.length).toBe(1)
  })
  test('each kind shows only its fields; the kind is chosen in the editor, not here', () => {
    const deep = renderToStaticMarkup(<ByHandExtra kind="DEEP_DRILL" chosen={['H0']} nextTool={1} onAdd={noop} />)
    expect(deep).toContain('Peck depth')
    expect(deep).not.toContain('Pitch')
    expect(renderToStaticMarkup(<ByHandExtra kind="ENGRAVE" chosen={['P0']} nextTool={1} onAdd={noop} />)).toContain('Letter height')
    expect(renderToStaticMarkup(<ByHandExtra kind="REST" chosen={['P0']} nextTool={1} onAdd={noop} />)).toContain('Bigger cutter')
    expect(deep).not.toContain('More operation')
  })
})
