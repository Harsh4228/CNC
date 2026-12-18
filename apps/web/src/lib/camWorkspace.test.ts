import { describe, expect, test } from 'bun:test'
import { programExtension } from './camSettings'
import { applyPlan, buildOperation, EMPTY_OPERATION, fieldsFor, missingFor, operationSummary, planOf, rankNotes, type OperationForm } from './camWorkspace'

const form = (o: Partial<OperationForm>): OperationForm => ({ ...EMPTY_OPERATION, ...o })

describe('fields shown per operation kind', () => {
  test('a drill shows peck as an advanced value and no cutter diameter', () => {
    const g = fieldsFor('DRILL')
    expect(g.tool).toEqual(['toolNo'])
    expect(g.advanced).toEqual(['peck'])
    expect(g.cutting).toEqual(['rpm', 'feed'])
  })
  test('a tap asks for the thread and has no feed', () => {
    const g = fieldsFor('TAP')
    expect(g.tool).toContain('thread')
    expect(g.cutting).not.toContain('feed')
    expect(g.advanced).toEqual(['leftHand'])
  })
  test('face milling shows side and stock; milling the cutter and the contour choice', () => {
    expect(fieldsFor('FACE').cutting).toEqual(['side', 'stock', 'rpm', 'feed'])
    expect(fieldsFor('FACE').tool).toEqual(['toolNo', 'toolDia'])
    expect(fieldsFor('MILL').cutting).toContain('walls')
  })
  test('bore, countersink and ream share dwell; only bore has the shift', () => {
    expect(fieldsFor('BORE').advanced).toEqual(['shift', 'dwell'])
    expect(fieldsFor('CSINK').advanced).toEqual(['dwell'])
    expect(fieldsFor('CSINK').tool).toContain('csDia')
    expect(fieldsFor('REAM').advanced).toEqual(['dwell'])
    expect(fieldsFor('SPOT').advanced).toEqual([])
  })
})

describe('adding an operation', () => {
  test('says what is missing, in the order a person fixes it', () => {
    expect(missingFor(form({ kind: 'DRILL' }), 0, false)).toBe('Click a hole or pocket on the model first')
    expect(missingFor(form({ kind: 'MILL' }), 1, false)).toBe('Give the cutter diameter')
    expect(missingFor(form({ kind: 'CSINK' }), 1, false)).toBe('Give the countersink diameter')
    expect(missingFor(form({ kind: 'TAP' }), 1, false)).toBe('Choose the thread')
    expect(missingFor(form({ kind: 'FACE', toolDia: '63' }), 0, false)).toBeNull()
    expect(missingFor(form({ kind: 'DRILL' }), 2, false)).toBeNull()
  })
  test('sends only the values the kind uses', () => {
    const drill = buildOperation(form({ kind: 'DRILL', peck: '3', toolDia: '99', dwell: '2' }), ['H1'], 4)
    expect(drill).toEqual({ kind: 'DRILL', features: ['H1'], toolNo: 4, toolDia: undefined, rpm: undefined, feed: undefined, peck: 3 })
    const face = buildOperation(form({ kind: 'FACE', toolDia: '63', stock: '1.5', side: 'B', toolNo: '7' }), ['H1'], 4)
    expect(face).toMatchObject({ kind: 'FACE', features: [], toolNo: 7, toolDia: 63, side: 'B', stock: 1.5 })
    const tap = buildOperation(form({ kind: 'TAP', left: true }), ['H1'], 2, { name: 'M8x1.25', pitch: 1.25 })
    expect(tap).toMatchObject({ thread: { name: 'M8x1.25', pitch: 1.25 }, leftHand: true })
  })
  test('milling options are sent only when on, and compensation turns an arc lead into a line', () => {
    const plain = buildOperation(form({ kind: 'MILL', toolDia: '8' }), ['P1'], 3)
    expect(plain).not.toHaveProperty('entry')
    expect(plain).not.toHaveProperty('lead')
    expect(plain).not.toHaveProperty('comp')
    const all = buildOperation(form({ kind: 'MILL', toolDia: '8', entry: 'HELIX', helixDia: '5', lead: 'ARC', leadSize: '3', trochoidal: true }), ['P1'], 3)
    expect(all).toMatchObject({ entry: 'HELIX', helixDia: 5, lead: 'ARC', leadSize: 3, trochoidal: true })
    const comp = buildOperation(form({ kind: 'MILL', toolDia: '8', lead: 'ARC', comp: true, compNo: '12' }), ['P1'], 3)
    expect(comp).toMatchObject({ comp: true, compNo: 12, lead: 'LINE' })
    const arc = buildOperation(form({ kind: 'MILL', toolDia: '8', lead: 'ARC', comp: true, compArc: true, compArcAngle: '60', compClear: '1.5', leadSize: '4' }), ['P1'], 3)
    expect(arc).toMatchObject({ comp: true, lead: 'ARC', leadSize: 4, compArc: true, compArcAngle: 60, compClear: 1.5 })
    expect(buildOperation(form({ kind: 'DRILL', entry: 'HELIX', comp: true }), ['H1'], 3)).not.toHaveProperty('comp')
    expect(operationSummary(comp)).toContain('G41/G42')
  })
  test('the card line lists what was set', () => {
    expect(operationSummary({ kind: 'DRILL', features: [], toolNo: 1, peck: 3, rpm: 900, feed: 120 })).toBe('peck 3 · 900 rpm · F120')
    expect(operationSummary({ kind: 'SPOT', features: [], toolNo: 1 })).toBe('')
  })
})

describe('a saved lathe plan put back on the steps', () => {
  const rows = [
    { key: 'ROUGH_OD', title: 'a', on: true, tool: 'T0101', speed: '' },
    { key: 'FINISH_OD', title: 'b', on: true, tool: 'T0202', speed: '' },
    { key: 'GROOVE_OD', title: 'c', on: true, tool: 'T0505', speed: '' },
  ]
  test('plan order and values win; steps not in the plan stay, switched off', () => {
    const out = applyPlan(rows, [{ key: 'FINISH_OD', tool: 'T0909', speed: 200 }, { key: 'ROUGH_OD' }])
    expect(out.map(r => [r.key, r.on, r.tool, r.speed])).toEqual([
      ['FINISH_OD', true, 'T0909', '200'], ['ROUGH_OD', true, 'T0101', ''], ['GROOVE_OD', false, 'T0505', ''],
    ])
  })
  test('a step the model no longer has is dropped; no plan changes nothing', () => {
    expect(applyPlan(rows, [{ key: 'THREAD_OD' }]).every(r => !r.on)).toBe(true)
    expect(applyPlan(rows, undefined)).toBe(rows)
  })
  test('the plan sent is the switched-on steps in order', () => {
    const plan = planOf({ A: [{ ...rows[0], speed: '150' }, { ...rows[1], on: false }], B: [] })
    expect(plan).toEqual({ A: [{ key: 'ROUGH_OD', tool: 'T0101', speed: 150 }], B: [] })
  })
})

describe('notes', () => {
  test('problems come first, the rest keeps its order', () => {
    const r = rankNotes(['Tool 5 is a 10 mm end mill', 'The hole is too small for the thread', 'About 4 min', 'Pocket skipped: no tool fits'])
    expect(r.map(n => n.level)).toEqual(['problem', 'problem', 'info', 'info'])
    expect(r[0].text).toBe('The hole is too small for the thread')
  })
})

describe('download extension', () => {
  test('follows the control; Heidenhain is .i, lathe is .nc', () => {
    expect(programExtension('SIEMENS')).toBe('mpf')
    expect(programExtension('HEIDENHAIN_ISO')).toBe('i')
    expect(programExtension('FANUC')).toBe('nc')
    expect(programExtension('SIEMENS', true)).toBe('nc')
  })
})
