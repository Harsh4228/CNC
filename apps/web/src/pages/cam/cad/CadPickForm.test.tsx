// Smoke tests (server-side render, no browser): the pick fields and the sketch-plane choices in a feature's form.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { EdgeRef, Feature } from '@/lib/cad/cadDoc'
import { FIELDS } from '@/lib/cad/cadFields'
import { FeatureForm } from './CadFeatureForm'
import { type PickApi, PickCtx } from './CadPickCtx'

const edge: EdgeRef = { kind: 'LINE', at: [20, 10, 5], u: [1, 1, 0.5], dir: [0, 0, 1], len: 10 }
const api = (over: Partial<PickApi> = {}): PickApi => ({ active: null, can: true, start: () => undefined, stop: () => undefined, datums: [], ...over })
const html = (f: Feature, pick: PickApi | null = api()) => renderToStaticMarkup(
  <PickCtx.Provider value={pick}><FeatureForm feature={f} fields={FIELDS[f.type]} earlier={[]} readOnly={false} onChange={() => undefined} /></PickCtx.Provider>,
)
const extrude = (profile: object = {}, type: 'EXTRUDE' | 'REVOLVE' = 'EXTRUDE'): Feature => ({
  id: 'e', type, profile: { plane: 'XY', offset: 0, outer: { kind: 'RECT', cx: 0, cy: 0, w: 4, h: 4 }, ...profile }, depth: 5, angle: 360, axis: 'Z', mode: 'ADD',
}) as Feature

describe('pick fields', () => {
  test('a fillet on picked edges says how many and offers to pick', () => {
    const out = html({ id: 'f', type: 'FILLET', radius: 2, edges: 'PICKED', picked: [edge, edge] })
    expect(out).toContain('2 edges picked')
    expect(out).toContain('Pick in the view')
    expect(out).toContain('Clear')
  })
  test('while picking, the same button ends it and says how', () => {
    const out = html({ id: 'f', type: 'FILLET', radius: 2, edges: 'PICKED' }, api({ active: 'picked' }))
    expect(out).toContain('Done picking')
    expect(out).toContain('Click edges in the view to add or remove them.')
    expect(out).not.toContain('Pick in the view')
    expect(out).toContain('0 edges picked')
  })
  test('the pick field shows only for "edges I click"', () => {
    expect(html({ id: 'f', type: 'FILLET', radius: 2, edges: 'TOP' })).not.toContain('Pick in the view')
  })
  test('the first feature has nothing to pick on', () => {
    const out = html({ id: 'd', type: 'DATUM', base: 'FACE', offset: 0 }, api({ can: false }))
    expect(out).toContain('Nothing to pick on yet')
    expect(out).toContain('No face picked yet')
  })
  test('read-only: the count shows, the buttons do not', () => {
    const out = renderToStaticMarkup(
      <PickCtx.Provider value={api()}><FeatureForm feature={{ id: 's', type: 'SHELL', thickness: 2, open: 'PICKED', faces: [] }} fields={FIELDS.SHELL} earlier={[]} readOnly onChange={() => undefined} /></PickCtx.Provider>,
    )
    expect(out).toContain('0 faces picked')
    expect(out).not.toContain('Pick in the view')
  })
})

describe('where a sketch goes', () => {
  test('an extrude can go on an earlier datum plane or a picked face', () => {
    const out = html(extrude(), api({ datums: [{ id: 'd1', label: 'Datum plane 1' }] }))
    expect(out).toContain('value="datum:d1"')
    expect(out).toContain('Datum plane 1')
    expect(out).toContain('A flat face I click')
  })
  test('on a picked face: the face field shows and the offset is along its normal', () => {
    const out = html(extrude({ face: { kind: 'PLANE', at: [0, 0, 10], u: [0.5, 0.5, 1], normal: [0, 0, 1] } }))
    expect(out).toContain('Face picked')
    expect(out).toContain('Offset along its normal (mm)')
    expect(out).toMatch(/<option value="FACE" selected="">/)
  })
  test('a revolve keeps to the named planes', () => {
    const out = html(extrude({}, 'REVOLVE'), api({ datums: [{ id: 'd1', label: 'Datum plane 1' }] }))
    expect(out).not.toContain('A flat face I click')
    expect(out).not.toContain('datum:d1')
  })
})
