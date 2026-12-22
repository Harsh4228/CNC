// Smoke tests: the editor renders (server-side, no browser) with a real sketch and shows what the solver found.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Feature } from '@/lib/cad/cadDoc'
import { FIELDS } from '@/lib/cad/cadFields'
import { resolveDoc } from '@/lib/cad/cadParams'
import { rectTemplate } from '@/lib/cad/cadSketchEdit'
import { FeatureForm } from './CadFeatureForm'

const extrude = (sketch = rectTemplate(), extra: Partial<Feature> = {}): Feature =>
  ({ id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, outer: { kind: 'RECT', cx: 0, cy: 0, w: 1, h: 1 }, sketch }, depth: 10, mode: 'ADD', ...extra }) as Feature

const html = (f: Feature) => renderToStaticMarkup(<FeatureForm feature={f} fields={FIELDS[f.type]} earlier={[]} readOnly={false} onChange={() => undefined} />)

describe('feature form with a sketch', () => {
  test('a fully constrained rectangle shows its status, points, shapes and constraints', () => {
    const out = html(resolveDoc({ version: 1, features: [extrude()] }).doc.features[0])
    expect(out).toContain('Fully constrained')
    expect(out).toContain('Points (X, Y in mm)')
    expect(out).toContain('line p1 → p2')
    expect(out).toContain('Line horizontal')
    expect(out).toContain('Distance between points')
    expect(out).toContain('aria-label="The sketch as solved"')
    expect(out).toContain('<svg')
  })
  test('without a sketch the ordinary loop editor is shown and the switch is off', () => {
    const f = extrude()
    delete (f as { profile: { sketch?: unknown } }).profile.sketch
    const out = html(f)
    expect(out).toContain('Constrained sketch (dimensions and rules)')
    expect(out).not.toContain('Points (X, Y in mm)')
    expect(out).toContain('Rectangle')
  })
  test('a sketch with a missing dimension says how many directions are free', () => {
    const s = rectTemplate()
    s.constraints = s.constraints.filter(c => c.id !== 'k6')
    const out = html(resolveDoc({ version: 1, features: [extrude(s)] }).doc.features[0])
    expect(out).toContain('1 free direction left')
  })
  test('conflicting constraints are shown in words and the picture still draws', () => {
    const s = rectTemplate()
    s.constraints.push({ id: 'k9', t: 'DISTANCE', p: 'p1', q: 'p2', value: 99 })
    const out = html(extrude(s))
    expect(out).toContain('cannot all be true together')
    expect(out).toContain('<svg')
  })
  test('an open outline is explained', () => {
    const s = rectTemplate()
    s.entities = s.entities.slice(0, 3)
    s.constraints = []
    const out = html(extrude(s))
    expect(out).toContain('The outline is open near')
  })
  test('an expression on a dimension shows as an expression with its value', () => {
    const f = extrude(rectTemplate(), { expr: { 'profile.sketch.constraints.4.value': 'width' } } as Partial<Feature>)
    const out = html(resolveDoc({ version: 1, params: [{ name: 'width', expr: '55' }], features: [f] }).doc.features[0])
    expect(out).toContain('value="=width"')
    expect(out).toContain('= 55')
    expect(out).toContain('Fully constrained')
  })
  test('arcs and circles render', () => {
    const s = rectTemplate()
    s.points.push({ id: 'p5', x: 20, y: 10 }, { id: 'p6', x: 5, y: 5 })
    s.entities.push({ id: 'c1', t: 'CIRCLE', c: 'p5', r: 4 }, { id: 'a1', t: 'ARC', a: 'p1', b: 'p6', c: 'p5', ccw: false })
    const out = html(extrude(s))
    expect(out).toContain('circle at p5, radius 4')
    expect(out).toContain('arc p1 → p6 about p5 (clockwise)')
    expect(out).toContain('turn round')
  })
  test('read-only shows no edit buttons', () => {
    const f = resolveDoc({ version: 1, features: [extrude()] }).doc.features[0]
    const out = renderToStaticMarkup(<FeatureForm feature={f} fields={FIELDS[f.type]} earlier={[]} readOnly onChange={() => undefined} />)
    expect(out).not.toContain('Add point')
    expect(out).not.toContain('Remove point')
  })
})
