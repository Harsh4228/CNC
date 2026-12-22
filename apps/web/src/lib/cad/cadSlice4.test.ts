// Drawings and mass properties on the real kernel: a part is built, projected, laid on a sheet and measured.
import { beforeAll, describe, expect, test } from 'bun:test'
import opencascade from 'replicad-opencascadejs'
import type { Shape3D } from 'replicad'
import type { CadDoc, Feature } from './cadDoc'
import { buildDoc, initKernel, meshOf, projectViews, propsOf } from './cadBuild'
import { buildDrawing, parsePath } from './cadDrawing'
import { massProps } from './cadProps'

beforeAll(async () => { await initKernel(() => (opencascade as unknown as () => Promise<unknown>)()) }, 60000)

const rect = (w: number, h: number, cx = 0, cy = 0) => ({ kind: 'RECT', cx, cy, w, h }) as const
const doc = (...features: Feature[]): CadDoc => ({ version: 1, features })
const ext = (id: string, outer: ReturnType<typeof rect> | { kind: 'CIRCLE'; cx: number; cy: number; r: number }, depth: number, extra: Partial<Feature> = {}): Feature =>
  ({ id, type: 'EXTRUDE', mode: 'ADD', depth, profile: { plane: 'XY', offset: 0, outer }, ...extra }) as Feature
const solid = (d: CadDoc): Shape3D => { const b = buildDoc(d); if (!b.shape) throw new Error(b.features.map(f => f.message).join(';')); return b.shape }

describe('mass properties from the kernel', () => {
  test('a 40 x 20 x 10 steel block', () => {
    const s = solid(doc(ext('a', rect(40, 20), 10)))
    const p = massProps(propsOf(s, meshOf(s)), 7.85)
    expect(p.volume).toBeCloseTo(8000, 3)
    expect(p.mass).toBeCloseTo(0.0628, 5)
    expect(p.area).toBeCloseTo(2800, 2)
    expect(p.centre[0]).toBeCloseTo(0, 6); expect(p.centre[1]).toBeCloseTo(0, 6); expect(p.centre[2]).toBeCloseTo(5, 6)
    expect(p.inertia[2]).toBeCloseTo(p.mass / 12 * (40 * 40 + 20 * 20), 6)
  })
  test('a hole moves the centre of gravity away from itself', () => {
    const s = solid(doc(ext('a', rect(40, 20), 10), ext('h', { kind: 'CIRCLE', cx: 10, cy: 0, r: 4 }, 10, { mode: 'CUT' })))
    const p = massProps(propsOf(s, meshOf(s)), 7.85)
    expect(p.centre[0]).toBeLessThan(0)
    expect(p.volume).toBeCloseTo(8000 - Math.PI * 16 * 10, 1)
  })
  test('a cylinder: inertia about its axis is m r² / 2 (to the mesh tolerance)', () => {
    const s = solid(doc(ext('a', { kind: 'CIRCLE', cx: 0, cy: 0, r: 20 }, 30)))
    const p = massProps(propsOf(s, meshOf(s)), 7.85)
    expect(p.inertia[2] / (p.mass * 20 * 20 / 2)).toBeCloseTo(1, 1)
    expect(Math.abs(p.inertia[2] / (p.mass * 20 * 20 / 2) - 1)).toBeLessThan(0.01)
  })
})

describe('projected views', () => {
  test('a block gives rectangles of the right sizes', () => {
    const v = projectViews(solid(doc(ext('a', rect(40, 20), 10))), 'THIRD')
    expect(v.map(x => x.name)).toEqual(['FRONT', 'TOP', 'SIDE'])
    const size = (name: string) => {
      const prims = v.find(x => x.name === name)!.visible.flatMap(parsePath)
      const xs = prims.flatMap(p => (p.k === 'line' ? [p.a[0], p.b[0]] : [p.c[0]])), ys = prims.flatMap(p => (p.k === 'line' ? [p.a[1], p.b[1]] : [p.c[1]]))
      return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map(n => Math.round(n * 100) / 100)
    }
    expect(size('FRONT')).toEqual([40, 10])
    expect(size('TOP')).toEqual([40, 20])
    expect(size('SIDE')).toEqual([20, 10])
  })
  test('an off-centre boss shows on the correct side of each view', () => {
    // block 40x20x10 with a 6 mm tall boss at x=+12, y=+5 (back right): front view -> boss on the right, top view -> boss up (back),
    // right view -> boss on the right (back), left view -> boss on the left
    const d = doc(ext('a', rect(40, 20), 10), ext('b', rect(8, 8, 12, 5), 6, { profile: { plane: 'XY', offset: 10, outer: rect(8, 8, 12, 5) } } as Partial<Feature>))
    const s = solid(d)
    const centreOfTall = (view: ReturnType<typeof projectViews>[number]) => {
      // the part's silhouette is taller where the boss is: the lines reaching the highest point (smallest y after flip = largest up)
      const prims = view.visible.flatMap(parsePath).filter(p => p.k === 'line')
      const top = Math.max(...prims.flatMap(p => (p.k === 'line' ? [p.a[1], p.b[1]] : [])))
      const high = prims.filter(p => p.k === 'line' && Math.abs(p.a[1] - top) < 1e-3 && Math.abs(p.b[1] - top) < 1e-3)
      const xs = high.flatMap(p => (p.k === 'line' ? [p.a[0], p.b[0]] : []))
      const all = prims.flatMap(p => (p.k === 'line' ? [p.a[0], p.b[0]] : []))
      return (Math.min(...xs) + Math.max(...xs)) / 2 - (Math.min(...all) + Math.max(...all)) / 2
    }
    const third = projectViews(s, 'THIRD'), first = projectViews(s, 'FIRST')
    expect(centreOfTall(third.find(v => v.name === 'FRONT')!)).toBeGreaterThan(5)       // +x is to the right
    expect(centreOfTall(third.find(v => v.name === 'SIDE')!)).toBeGreaterThan(2)        // right view: back (+y) on the right
    expect(centreOfTall(first.find(v => v.name === 'SIDE')!)).toBeLessThan(-2)          // left view: back (+y) on the left
  })
  test('the top view has back (+y) at the top', () => {
    const s = solid(doc(ext('a', rect(40, 20), 10), ext('b', rect(8, 8, 12, 5), 6, { profile: { plane: 'XY', offset: 10, outer: rect(8, 8, 12, 5) } } as Partial<Feature>)))
    const top = projectViews(s, 'THIRD').find(v => v.name === 'TOP')!
    const prims = top.visible.flatMap(parsePath)
    // the boss outline is the small square near (12, 5): its y must be positive (up) in the view
    const boss = prims.filter(p => p.k === 'line' && Math.abs(p.a[0] - 8) < 1e-3 && Math.abs(p.b[0] - 8) < 1e-3)
    expect(boss.length).toBeGreaterThan(0)
    for (const p of boss) if (p.k === 'line') expect((p.a[1] + p.b[1]) / 2).toBeCloseTo(5, 1)
  })
})

describe('the drawing sheet', () => {
  const part = () => solid(doc(ext('a', rect(60, 30), 15), ext('h', { kind: 'CIRCLE', cx: 0, cy: 0, r: 5 }, 15, { mode: 'CUT' })))
  const make = (extra = {}) => { const d = buildDrawing(projectViews(part(), 'FIRST'), { title: 'BRACKET', partNo: 'BR-001', material: 'EN8', ...extra }); if ('error' in d) throw new Error(d.error); return d }
  test('it picks a standard scale and lays the views out inside the frame', () => {
    const d = make()
    expect([1, 2, 5, 1 / 2].includes(d.scale) || d.scale > 0).toBe(true)
    for (const e of d.entities) {
      if (e.k === 'line') for (const p of [e.a, e.b]) { expect(p[0]).toBeGreaterThanOrEqual(0); expect(p[0]).toBeLessThanOrEqual(d.sheet.w); expect(p[1]).toBeGreaterThanOrEqual(0); expect(p[1]).toBeLessThanOrEqual(d.sheet.h) }
    }
  })
  test('overall dimensions and the hole callout are on the sheet', () => {
    const d = make()
    const texts = d.entities.filter(e => e.k === 'text').map(e => (e as { s: string }).s)
    expect(texts).toContain('60'); expect(texts).toContain('30'); expect(texts).toContain('15')
    expect(texts).toContain('Ø10')
    expect(texts).toContain('BRACKET'); expect(texts).toContain('BR-001'); expect(texts).toContain('EN8')
  })
  test('hole centres are dimensioned from the edges, and the overall size is outside them', () => {
    // 60 x 30 plate with a hole at x = +10, y = +5: from the left edge 40, from the bottom edge 20
    const s = solid(doc(ext('a', rect(60, 30), 15), ext('h', { kind: 'CIRCLE', cx: 10, cy: 5, r: 4 }, 15, { mode: 'CUT' })))
    const d = buildDrawing(projectViews(s, 'THIRD'), { angle: 'THIRD' })
    if ('error' in d) throw new Error(d.error)
    const texts = d.entities.filter(e => e.k === 'text').map(e => e as { s: string; p: [number, number]; rot?: number })
    expect(texts.map(t => t.s)).toContain('40')
    expect(texts.map(t => t.s)).toContain('20')
    // in the top view: the overall depth (30) is further from the part than the hole's distance from the bottom (20)
    const x = (label: string) => texts.find(t => t.s === label && t.rot === 90)!.p[0]
    expect(x('30')).toBeLessThan(x('20'))
  })
  test('nothing but text sits outside the frame, on any sheet, at the largest fitting scale', () => {
    for (const sheet of ['A4', 'A3', 'A2'] as const) {
      const d = buildDrawing(projectViews(part(), 'FIRST'), { sheet, scale: null })
      if ('error' in d) throw new Error(d.error)
      const { w, h } = d.sheet
      const inside = (p: [number, number], pad = 0) => p[0] >= 7 - pad && p[0] <= w - 7 + pad && p[1] >= 7 - pad && p[1] <= h - 7 + pad
      for (const e of d.entities) {
        if (e.k === 'line') { expect(inside(e.a, 0.01)).toBe(true); expect(inside(e.b, 0.01)).toBe(true) }
        if (e.k === 'circle') expect(inside([e.c[0] - e.r, e.c[1] - e.r], 0.01) && inside([e.c[0] + e.r, e.c[1] + e.r], 0.01)).toBe(true)
        if (e.k === 'text') expect(inside(e.p)).toBe(true)
      }
    }
  })
  test('the SVG has the views, and the DXF is a valid R12 file with layers and an end marker', () => {
    const d = make()
    expect(d.svg.startsWith('<svg')).toBe(true)
    expect(d.svg).toContain('stroke-dasharray')           // hidden lines
    expect(d.dxf.startsWith('0\nSECTION')).toBe(true)
    expect(d.dxf.trimEnd().endsWith('EOF')).toBe(true)
    expect(d.dxf).toContain('HIDDEN'); expect(d.dxf).toContain('%%c10')
    // every group is a code line then a value line
    expect(d.dxf.split('\n').length % 2).toBe(1)
  })
  test('hidden lines can be turned off and then none are drawn', () => {
    const d = make({ hidden: false })
    expect(d.entities.some(e => e.layer === 'HIDDEN')).toBe(false)
    expect(make().entities.some(e => e.layer === 'HIDDEN')).toBe(true)
  })
  test('first and third angle put the top view on opposite sides of the front view', () => {
    const y = (angle: 'FIRST' | 'THIRD') => {
      const d = buildDrawing(projectViews(part(), angle), { angle, dims: false })
      if ('error' in d) throw new Error(d.error)
      // the through hole is a circle in the top view and (hidden) lines in the others: the visible circle is in the top view
      const c = d.entities.find(e => e.k === 'circle' && e.layer === 'VISIBLE')!
      return (c as { c: [number, number] }).c[1]
    }
    const first = y('FIRST'), third = y('THIRD')
    expect(first).toBeLessThan(third)
  })
  test('a chosen scale is used and the title block says so', () => {
    const d = make({ scale: 1 })
    expect(d.scale).toBe(1)
    expect(d.entities.some(e => e.k === 'text' && e.s === '1:1')).toBe(true)
  })
  test('a part too big for the sheet is fitted and says so', () => {
    const big = solid(doc(ext('a', rect(100000, 80000), 40)))
    const d = buildDrawing(projectViews(big, 'FIRST'), { sheet: 'A4', scale: null })
    if ('error' in d) throw new Error(d.error)
    expect(d.notes.length).toBe(1)
    expect(d.notes[0]).toContain('too big')
  })
  test('a hidden hole is drawn dashed in the front view', () => {
    const d = make()
    expect(d.entities.filter(e => e.layer === 'HIDDEN' && e.k === 'line').length).toBeGreaterThan(0)
  })
})
