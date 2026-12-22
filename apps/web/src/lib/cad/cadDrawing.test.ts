// The drawing writer on its own (no kernel): reading path text, arcs in both directions, circles, DXF.
import { describe, expect, test } from 'bun:test'
import { buildDrawing, dropCovered, parsePath, scaleText, sizeText, toDxf, type Ent, type RawView } from './cadDrawing'

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol)

describe('reading path text', () => {
  test('lines are flipped to y up', () => {
    const p = parsePath('M 0 0 L 10 -5')
    expect(p).toEqual([{ k: 'line', a: [0, 0], b: [10, 5] }])
  })
  test('H, V and Z close a rectangle', () => {
    const p = parsePath('M 0 0 H 10 V -4 H 0 Z')
    expect(p.length).toBe(4)
    expect(p[3]).toMatchObject({ k: 'line', b: [0, 0] })
  })
  test('a quarter arc counter-clockwise as seen: from the right to the top', () => {
    // y-down text: (10,0) to (0,-10) is right -> top; sweep 0 = counter-clockwise as seen
    const [a] = parsePath('M 10 0 A 10 10 0 0 0 0 -10')
    expect(a.k).toBe('arc')
    if (a.k !== 'arc') return
    near(a.c[0], 0); near(a.c[1], 0); near(a.r, 10); near(a.a0, 0); near(a.a1, 90)
  })
  test('the same quarter arc drawn the other way round is the same arc', () => {
    const [a] = parsePath('M 0 -10 A 10 10 0 0 1 10 0')   // top -> right, clockwise as seen
    if (a.k !== 'arc') throw new Error('arc')
    near(a.c[0], 0); near(a.c[1], 0); near(a.a0, 0); near(a.a1, 90)
  })
  test('a large arc keeps its 270 degrees', () => {
    const [a] = parsePath('M 10 0 A 10 10 0 1 0 0 10')   // right -> bottom the long way, counter-clockwise as seen
    if (a.k !== 'arc') throw new Error('arc')
    near(a.c[0], 0); near(a.c[1], 0); near(a.a0, 0); near(a.a1, 270)
  })
  test('an arc about an off-centre point', () => {
    // centre (5, 5) up, radius 3, from its right point (8,5) to its top point (5,8): text y is negated
    const [a] = parsePath('M 8 -5 A 3 3 0 0 0 5 -8')
    if (a.k !== 'arc') throw new Error('arc')
    near(a.c[0], 5); near(a.c[1], 5); near(a.r, 3); near(a.a0, 0); near(a.a1, 90)
  })
  test('two half arcs make a circle', () => {
    const view: RawView[] = ['FRONT', 'TOP', 'SIDE'].map(name => ({ name: name as RawView['name'], visible: ['M 5 0 L -5 0 L -5 -10 L 5 -10 L 5 0 Z', 'M 2 -5 A 2 2 0 0 1 -2 -5 A 2 2 0 0 1 2 -5 Z'], hidden: [] }))
    const d = buildDrawing(view, { sheet: 'A3', dims: false })
    if ('error' in d) throw new Error(d.error)
    expect(d.entities.filter(e => e.k === 'circle' && e.layer === 'VISIBLE').length).toBe(3)
  })
  test('curves are cut into short lines and an unknown command does not hang', () => {
    expect(parsePath('M 0 0 C 0 -5 5 -10 10 -10').length).toBe(12)
    expect(parsePath('M 0 0 L 5 0 Z 7 7 L 1 1').length).toBeGreaterThan(0)
  })
  test('an empty or broken path gives nothing', () => {
    expect(parsePath('')).toEqual([])
    expect(parsePath('hello')).toEqual([])
  })
})

describe('hidden lines under visible ones', () => {
  test('a hidden line that coincides with a visible one is dropped, one elsewhere stays', () => {
    const vis = [{ k: 'line', a: [0, 0], b: [10, 0] }] as never
    const hid = [{ k: 'line', a: [2, 0], b: [8, 0] }, { k: 'line', a: [2, 1], b: [8, 1] }] as never
    expect(dropCovered(hid, vis)).toEqual([{ k: 'line', a: [2, 1], b: [8, 1] }])
  })
  test('a hidden circle under a visible one is dropped', () => {
    expect(dropCovered([{ k: 'circle', c: [0, 0], r: 3 }] as never, [{ k: 'circle', c: [0, 0], r: 3 }] as never)).toEqual([])
    expect(dropCovered([{ k: 'circle', c: [0, 0], r: 4 }] as never, [{ k: 'circle', c: [0, 0], r: 3 }] as never).length).toBe(1)
  })
})

describe('text', () => {
  test('sizes and scales read like a drawing', () => {
    expect(sizeText(40)).toBe('40'); expect(sizeText(12.504)).toBe('12.5'); expect(sizeText(0.755)).toBe('0.76')
    expect(scaleText(2)).toBe('2:1'); expect(scaleText(1)).toBe('1:1'); expect(scaleText(0.5)).toBe('1:2'); expect(scaleText(0.01)).toBe('1:100')
  })
})

describe('DXF', () => {
  const ents: Ent[] = [
    { k: 'line', a: [0, 0], b: [10, 5], layer: 'VISIBLE' }, { k: 'circle', c: [5, 5], r: 2, layer: 'VISIBLE' },
    { k: 'arc', c: [0, 0], r: 3, a0: 10, a1: 100, layer: 'HIDDEN' }, { k: 'text', p: [1, 1], h: 3.5, s: 'Ø10 ° é\nx', layer: 'TEXT', anchor: 'C', rot: 90 },
  ]
  const dxf = toDxf(ents)
  const pairs = dxf.trimEnd().split('\n')
  test('it is made of code / value pairs and ends properly', () => {
    expect(pairs.length % 2).toBe(0)
    expect(pairs.slice(-2)).toEqual(['0', 'EOF'])
    expect(pairs.slice(0, 2)).toEqual(['0', 'SECTION'])
  })
  test('lines, circles, arcs and text are written with their layer', () => {
    expect(dxf).toContain('0\nLINE\n8\nVISIBLE\n10\n0\n20\n0\n30\n0\n11\n10\n21\n5')
    expect(dxf).toContain('0\nCIRCLE\n8\nVISIBLE\n10\n5\n20\n5\n30\n0\n40\n2')
    expect(dxf).toContain('0\nARC\n8\nHIDDEN\n10\n0\n20\n0\n30\n0\n40\n3\n50\n10\n51\n100')
  })
  test('text is plain ASCII with the diameter and degree codes, rotated and centred', () => {
    expect(dxf).toContain('%%c10 %%d ? x')
    expect([...dxf].every(ch => ch.charCodeAt(0) < 128)).toBe(true)
    expect(dxf).toContain('50\n90')
    expect(dxf).toContain('72\n1')
  })
  test('every layer used is defined', () => {
    for (const l of ['VISIBLE', 'HIDDEN', 'DIM', 'TEXT', 'FRAME', 'CENTER']) expect(dxf).toContain(`0\nLAYER\n2\n${l}\n`)
  })
})

describe('building a sheet', () => {
  const rectView = (name: RawView['name'], w: number, h: number): RawView => ({ name, visible: [`M 0 0 H ${w} V ${-h} H 0 Z`], hidden: [] })
  const views = [rectView('FRONT', 60, 30), rectView('TOP', 60, 40), rectView('SIDE', 40, 30)]
  test('a missing view is reported', () => {
    expect(buildDrawing(views.slice(0, 2))).toEqual({ error: 'The side view is missing' })
  })
  test('no outline is reported', () => {
    const empty: RawView[] = ['FRONT', 'TOP', 'SIDE'].map(name => ({ name: name as RawView['name'], visible: [], hidden: [] }))
    expect(buildDrawing(empty)).toEqual({ error: 'The model has no outline to draw' })
  })
  test('a scale of zero or less is refused', () => {
    expect(buildDrawing(views, { scale: 0 })).toEqual({ error: 'The scale must be above 0' })
    expect(buildDrawing(views, { scale: -2 })).toEqual({ error: 'The scale must be above 0' })
  })
  test('the largest standard scale that fits is chosen: a small part is blown up', () => {
    const d = buildDrawing(views, { sheet: 'A3' })
    if ('error' in d) throw new Error(d.error)
    expect(d.scale).toBe(2)   // 100 mm wide, 70 high: 2:1 fits an A3, 5:1 does not
  })
  test('a larger sheet allows a larger scale', () => {
    const a4 = buildDrawing(views, { sheet: 'A4' }), a2 = buildDrawing(views, { sheet: 'A2' })
    if ('error' in a4 || 'error' in a2) throw new Error('drawing')
    expect(a2.scale).toBeGreaterThan(a4.scale)
  })
  test('a scale that does not fit is allowed but said', () => {
    const d = buildDrawing(views, { sheet: 'A4', scale: 5 })
    if ('error' in d) throw new Error(d.error)
    expect(d.notes[0]).toContain('do not fit')
  })
  test('the weight, tolerance note and projection are written', () => {
    const d = buildDrawing(views, { weightKg: 1.2345678, tolerance: 'ISO 2768-f', angle: 'THIRD' })
    if ('error' in d) throw new Error(d.error)
    const t = d.entities.filter(e => e.k === 'text').map(e => (e as { s: string }).s)
    expect(t).toContain('MASS: 1.235 kg'); expect(t).toContain('GENERAL TOLERANCE: ISO 2768-f'); expect(t).toContain('THIRD ANGLE PROJECTION')
  })
  test('text in the SVG is escaped', () => {
    const d = buildDrawing(views, { title: 'A <B> & "C"' })
    if ('error' in d) throw new Error(d.error)
    expect(d.svg).toContain('A &lt;B&gt; &amp; &quot;C&quot;')
    expect(d.svg).not.toContain('<B>')
  })
  test('a long title is cut to its cell', () => {
    const d = buildDrawing(views, { title: 'X'.repeat(200) })
    if ('error' in d) throw new Error(d.error)
    const title = d.entities.find(e => e.k === 'text' && e.h === 5) as { s: string }
    expect(title.s.length).toBeLessThanOrEqual(55)
  })
  test('dimensions can be switched off', () => {
    const on = buildDrawing(views), off = buildDrawing(views, { dims: false })
    if ('error' in on || 'error' in off) throw new Error('drawing')
    expect(on.entities.filter(e => e.layer === 'DIM').length).toBeGreaterThan(0)
    expect(off.entities.filter(e => e.layer === 'DIM').length).toBe(0)
  })
})
